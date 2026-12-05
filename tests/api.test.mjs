import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.ADMIN_PIN = '246810';
process.env.SESSION_SECRET = 'rahasia-rahasia-rahasia-rahasia-123456';
process.env.DEVICE_KEY = 'kunci-perangkat-uji';

const { setDbForTests } = await import('../lib/db.js');
const { createFakeDb } = await import('./fakedb.mjs');
const { signToken, verifyToken } = await import('../lib/auth.js');
const { wibParts, resolveProfile, pruneOverrides } = await import('../lib/time.js');
const { pickTrackNo, cleanEntry, cleanAudioInit } = await import('../lib/validate.js');

const login = (await import('../api/login.js')).default;
const state = (await import('../api/state.js')).default;
const schedule = (await import('../api/schedule.js')).default;
const command = (await import('../api/command.js')).default;
const audio = (await import('../api/audio.js')).default;
const devSync = (await import('../api/device/sync.js')).default;
const devConfig = (await import('../api/device/config.js')).default;

let db;
beforeEach(() => { db = createFakeDb(); setDbForTests(db); });

async function call(handler, { method = 'POST', headers = {}, body, query } = {}) {
  const res = { headers: {}, code: 0, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  await handler({ method, headers, body, query, url: '/' }, res);
  return res;
}
const adminH = () => ({ authorization: `Bearer ${signToken().token}` });
const devH = (id = 'bel-utama') => ({ 'x-device-key': process.env.DEVICE_KEY, 'x-device-id': id });
const sha = 'a'.repeat(64);

async function uploadAudio(name, size = 5000, ext = 'mp3', extra = {}) {
  const init = await call(audio, { headers: adminH(), body: { op: 'init', file_name: `${name}.${ext}`, size, sha256: sha, name, ...extra } });
  assert.equal(init.code, 200, JSON.stringify(init.body));
  db.simulateUpload(`${init.body.id}.${ext}`, size);
  const conf = await call(audio, { headers: adminH(), body: { op: 'confirm', id: init.body.id } });
  assert.equal(conf.code, 200, JSON.stringify(conf.body));
  return conf.body.audio;
}

// ---------------------------------------------------------------- waktu & validasi
test('wibParts: konversi UTC -> WIB dan batas hari', () => {
  assert.deepEqual(wibParts(new Date('2026-11-19T06:07:00Z')), { date: '2026-11-19', hhmm: '13:07', wday: 4, minuteOfDay: 787 });
  const p = wibParts(new Date('2026-11-19T18:00:00Z')); // lewat tengah malam WIB
  assert.equal(p.date, '2026-11-20'); assert.equal(p.hhmm, '01:00'); assert.equal(p.wday, 5);
});

test('resolveProfile & pruneOverrides', () => {
  const map = { 0: 'libur', 1: 'reguler', 5: 'jumat' };
  assert.equal(resolveProfile(map, {}, '2026-11-20', 5), 'jumat');
  assert.equal(resolveProfile(map, { '2026-11-20': 'libur' }, '2026-11-20', 5), 'libur');
  assert.deepEqual(pruneOverrides({ '2026-11-01': 'libur', '2026-11-25': 'ujian', rusak: 'x' }, '2026-11-19'), { '2026-11-25': 'ujian' });
});

test('validasi jadwal & audio', () => {
  assert.throws(() => cleanEntry({ profile: 'reguler', time: '7:00', days: [1] }), /HH:MM/);
  assert.throws(() => cleanEntry({ profile: 'reguler', time: '25:00', days: [1] }), /HH:MM/);
  assert.throws(() => cleanEntry({ profile: 'x', time: '07:00', days: [1] }), /Profil/);
  assert.throws(() => cleanEntry({ profile: 'reguler', time: '07:00', days: [] }), /hari/);
  assert.throws(() => cleanEntry({ profile: 'reguler', time: '07:00', days: [1], duration_sec: 601 }), /Durasi/);
  const ok = cleanEntry({ profile: 'ujian', time: '23:59', days: [6, 1, 1], duration_sec: '0', label: '  Bel   akhir ' });
  assert.deepEqual([ok.days, ok.duration_sec, ok.label], [[1, 6], 0, 'Bel akhir']);
  assert.throws(() => cleanAudioInit({ file_name: 'a.ogg', size: 10, sha256: sha }), /mp3/);
  assert.throws(() => cleanAudioInit({ file_name: 'a.mp3', size: 99 * 1024 * 1024, sha256: sha }), /terlalu besar/);
  assert.throws(() => cleanAudioInit({ file_name: 'a.mp3', size: 10, sha256: 'xyz' }), /SHA-256/);
  assert.equal(pickTrackNo([1, 2, 4]), 3);
  assert.equal(pickTrackNo(Array.from({ length: 99 }, (_, i) => i + 1)), null);
});

// ---------------------------------------------------------------- autentikasi
test('token: valid, dirusak, kedaluwarsa, ganti PIN membatalkan', () => {
  const { token } = signToken(60);
  assert.equal(verifyToken(token), true);
  assert.equal(verifyToken(token.slice(0, -2) + 'xx'), false);
  assert.equal(verifyToken(token, Date.now() + 120_000), false);
  assert.equal(verifyToken('sampah'), false);
  const old = process.env.ADMIN_PIN; process.env.ADMIN_PIN = '999999';
  assert.equal(verifyToken(token), false);
  process.env.ADMIN_PIN = old;
});

test('login: PIN salah dibatasi, PIN benar memberi token', async () => {
  const h = { 'x-forwarded-for': '1.2.3.4' };
  for (let i = 4; i >= 1; i--) {
    const r = await call(login, { headers: h, body: { pin: '000000' } });
    assert.equal(r.code, 401); assert.match(r.body.error, new RegExp(`Sisa percobaan: ${i}`));
  }
  const last = await call(login, { headers: h, body: { pin: '000000' } });
  assert.equal(last.code, 401); assert.match(last.body.error, /dikunci/);
  const locked = await call(login, { headers: h, body: { pin: '246810' } }); // PIN benar pun ditolak saat terkunci
  assert.equal(locked.code, 429); assert.ok(locked.headers['Retry-After']);
  const other = await call(login, { headers: { 'x-forwarded-for': '9.9.9.9' }, body: { pin: '246810' } });
  assert.equal(other.code, 200); assert.ok(other.body.token);
  const check = await call(login, { method: 'GET', headers: { authorization: `Bearer ${other.body.token}` } });
  assert.equal(check.code, 200);
});

test('endpoint admin & perangkat menolak tanpa kredensial', async () => {
  assert.equal((await call(state, { method: 'GET' })).code, 401);
  assert.equal((await call(command, { body: { type: 'stop' } })).code, 401);
  assert.equal((await call(audio, { body: { op: 'init' } })).code, 401);
  assert.equal((await call(devSync, { body: {} })).code, 401);
  assert.equal((await call(devSync, { headers: { 'x-device-key': 'salah' }, body: {} })).code, 401);
  assert.equal((await call(devConfig, { method: 'GET' })).code, 401);
  assert.equal((await call(state, { method: 'POST', headers: adminH() })).code, 405);
});

// ---------------------------------------------------------------- audio
test('audio: unggah -> konfirmasi, nomor track berurutan, hapus', async () => {
  const a = await uploadAudio('Bel Masuk');
  const b = await uploadAudio('Bel Pulang');
  assert.equal(a.track_no, 1); assert.equal(b.track_no, 2);
  assert.equal(a.sync.status, 'pending');
  const prev = await call(audio, { headers: adminH(), body: { op: 'preview', id: a.id } });
  assert.match(prev.body.url, /^https:\/\//);
  const ren = await call(audio, { headers: adminH(), body: { op: 'rename', id: a.id, name: 'Masuk 2' } });
  assert.equal(ren.body.audio.name, 'Masuk 2');
  await call(audio, { headers: adminH(), body: { op: 'delete', id: a.id } });
  const c = await uploadAudio('Baru'); // nomor 1 dipakai ulang
  assert.equal(c.track_no, 1);
});

test('audio: konfirmasi ditolak bila file belum/salah ukuran diunggah', async () => {
  const init = await call(audio, { headers: adminH(), body: { op: 'init', file_name: 'x.mp3', size: 5000, sha256: sha } });
  let r = await call(audio, { headers: adminH(), body: { op: 'confirm', id: init.body.id } });
  assert.equal(r.code, 400); assert.match(r.body.error, /belum sampai/);
  db.simulateUpload(`${init.body.id}.mp3`, 4999);
  r = await call(audio, { headers: adminH(), body: { op: 'confirm', id: init.body.id } });
  assert.equal(r.code, 400); assert.match(r.body.error, /tidak cocok/);
  assert.equal(db.tables.audio_library.length, 0); // baris dibersihkan
});

test('audio: tolak bila melebihi kapasitas memori ESP32', async () => {
  await call(devSync, { headers: devH(), body: { storage: { kind: 'littlefs', total: 1_000_000, used: 0 } } });
  await uploadAudio('Muat', 600_000);
  const r = await call(audio, { headers: adminH(), body: { op: 'init', file_name: 'besar.mp3', size: 400_000, sha256: sha } });
  assert.equal(r.code, 400); assert.match(r.body.error, /Memori ESP32 tidak cukup/);
});

test('audio: ganti file mempertahankan track & referensi jadwal', async () => {
  const a = await uploadAudio('Lama');
  const e = await call(schedule, { headers: adminH(), body: { op: 'upsert', entry: { profile: 'reguler', time: '07:00', days: [1], audio_id: a.id } } });
  assert.equal(e.code, 200);
  const b = await uploadAudio('Baru', 7000, 'wav', { replace_id: a.id });
  assert.equal(b.track_no, a.track_no); assert.notEqual(b.id, a.id);
  assert.equal(db.tables.bell_schedule[0].audio_id, b.id);
  assert.equal(db.tables.audio_library.length, 1);
  assert.equal(db.objects.has(`${a.id}.mp3`), false);
});

// ---------------------------------------------------------------- jadwal
test('jadwal: tambah, ubah, hapus, salin profil, profil per hari, override, volume', async () => {
  const H = adminH();
  const bad = await call(schedule, { headers: H, body: { op: 'upsert', entry: { profile: 'reguler', time: '99:99', days: [1] } } });
  assert.equal(bad.code, 400);
  const noAudio = await call(schedule, { headers: H, body: { op: 'upsert', entry: { profile: 'reguler', time: '07:00', days: [1], audio_id: '11111111-1111-4111-8111-111111111111' } } });
  assert.equal(noAudio.code, 400);

  const v0 = db.tables.bell_config[0].version;
  const add = await call(schedule, { headers: H, body: { op: 'upsert', entry: { profile: 'reguler', label: 'Masuk', time: '07:00', days: [1, 2, 3, 4, 5, 6], duration_sec: 8 } } });
  assert.equal(add.code, 200); assert.ok(db.tables.bell_config[0].version > v0);
  const id = add.body.entry.id;
  const upd = await call(schedule, { headers: H, body: { op: 'upsert', entry: { id, profile: 'reguler', label: 'Masuk', time: '07:05', days: [1], enabled: false } } });
  assert.equal(upd.body.entry.time, '07:05'); assert.equal(upd.body.entry.enabled, false);

  const cp = await call(schedule, { headers: H, body: { op: 'copy_profile', from: 'reguler', to: 'ujian', replace: true } });
  assert.equal(cp.body.copied, 1); assert.equal(db.tables.bell_schedule.length, 2);
  assert.equal((await call(schedule, { headers: H, body: { op: 'copy_profile', from: 'ujian', to: 'ujian' } })).code, 400);

  const map = { 0: 'libur', 1: 'reguler', 2: 'reguler', 3: 'reguler', 4: 'reguler', 5: 'jumat', 6: 'libur' };
  const vm = db.tables.bell_config[0].version;
  assert.equal((await call(schedule, { headers: H, body: { op: 'set_profile_map', map } })).code, 200);
  assert.ok(db.tables.bell_config[0].version > vm);
  assert.equal((await call(schedule, { headers: H, body: { op: 'set_profile_map', map: { ...map, 3: 'xx' } } })).code, 400);

  const today = wibParts().date;
  assert.equal((await call(schedule, { headers: H, body: { op: 'set_override', date: '2000-01-01', profile: 'libur' } })).code, 400);
  const ov = await call(schedule, { headers: H, body: { op: 'set_override', date: today, profile: 'libur' } });
  assert.deepEqual(ov.body.overrides, { [today]: 'libur' });
  const ov2 = await call(schedule, { headers: H, body: { op: 'set_override', date: today, profile: null } });
  assert.deepEqual(ov2.body.overrides, {});

  assert.equal((await call(schedule, { headers: H, body: { op: 'set_settings', volume: 120 } })).code, 400);
  assert.equal((await call(schedule, { headers: H, body: { op: 'set_settings', volume: 55 } })).body.settings.volume, 55);

  // mode otomatis/manual: nilai tidak valid ditolak, volume tidak menghapus mode
  assert.equal((await call(schedule, { headers: H, body: { op: 'set_settings', mode: 'asal' } })).code, 400);
  assert.equal((await call(schedule, { headers: H, body: { op: 'set_settings' } })).code, 400);
  const m = await call(schedule, { headers: H, body: { op: 'set_settings', mode: 'manual' } });
  assert.equal(m.body.settings.mode, 'manual');
  assert.equal(m.body.settings.volume, 55);
  await call(schedule, { headers: H, body: { op: 'set_settings', volume: 60 } });
  assert.equal(db.tables.bell_config[0].settings.mode, 'manual');
  const cfgM = await call(devConfig, { method: 'GET', headers: devH() });
  assert.equal(cfgM.body.settings.mode, 'manual');
  await call(schedule, { headers: H, body: { op: 'set_settings', mode: 'auto' } });

  // ESP32 bisa dimatikan (suara hanya dari laptop/HP); nilai bukan boolean ditolak
  assert.equal((await call(schedule, { headers: H, body: { op: 'set_settings', esp_output: 'ya' } })).code, 400);
  assert.equal((await call(devConfig, { method: 'GET', headers: devH() })).body.settings.esp_output, true);
  const eo = await call(schedule, { headers: H, body: { op: 'set_settings', esp_output: false } });
  assert.equal(eo.body.settings.esp_output, false);
  assert.equal(eo.body.settings.mode, 'auto');
  assert.equal((await call(devConfig, { method: 'GET', headers: devH() })).body.settings.esp_output, false);
  assert.equal((await call(state, { method: 'GET', headers: H, query: {} })).body.config.settings.esp_output, false);
  await call(schedule, { headers: H, body: { op: 'set_settings', esp_output: true } });

  await call(schedule, { headers: H, body: { op: 'delete', id } });
  assert.equal(db.tables.bell_schedule.length, 1);
});

// ---------------------------------------------------------------- perintah manual & sinkronisasi
test('perintah manual: dikirim sekali, di-ack, tidak diulang, kedaluwarsa tidak dikirim', async () => {
  const H = adminH();
  const ring = await call(command, { headers: H, body: { type: 'ring', duration_sec: 12 } });
  assert.equal(ring.code, 200); assert.equal(ring.body.device_online, false);
  const cid = ring.body.command.command_id;

  let s = await call(devSync, { headers: devH(), body: { fw: '1.0.0', rssi: -60 } });
  assert.equal(s.code, 200);
  assert.deepEqual(s.body.commands.map((c) => c.command_id), [cid]);
  assert.equal(s.body.next_poll_ms, 2500);

  // ack hilang di jalan -> perintah dikirim lagi (perangkat yang menyaring lewat command_id)
  s = await call(devSync, { headers: devH(), body: {} });
  assert.equal(s.body.commands.length, 1);

  s = await call(devSync, { headers: devH(), body: { acks: [{ command_id: cid, status: 'received' }] } });
  assert.equal(s.body.commands.length, 0);
  await call(devSync, { headers: devH(), body: { acks: [{ command_id: cid, status: 'done' }] } });
  assert.equal(db.tables.manual_command[0].status, 'done');
  await call(devSync, { headers: devH(), body: { acks: [{ command_id: cid, status: 'received' }] } }); // tidak boleh mundur
  assert.equal(db.tables.manual_command[0].status, 'done');

  // kedaluwarsa
  const stop = await call(command, { headers: H, body: { type: 'stop' } });
  db.tables.manual_command.find((c) => c.command_id === stop.body.command.command_id).expires_at = new Date(Date.now() - 1000).toISOString();
  s = await call(devSync, { headers: devH(), body: {} });
  assert.equal(s.body.commands.length, 0);
  const st = await call(state, { method: 'GET', headers: H });
  // cari berdasarkan id, bukan posisi: created_at bisa sama dalam satu milidetik
  assert.equal(st.body.commands.find((c) => c.command_id === stop.body.command.command_id).status, 'expired');
});

test('perintah manual: validasi', async () => {
  const H = adminH();
  assert.equal((await call(command, { headers: H, body: { type: 'boom' } })).code, 400);
  assert.equal((await call(command, { headers: H, body: { type: 'ring', duration_sec: 9999 } })).code, 400);
  assert.equal((await call(command, { headers: H, body: { type: 'ring', audio_id: '11111111-1111-4111-8111-111111111111' } })).code, 400);
});

test('sinkronisasi perangkat: status, event, status audio, versi konfigurasi, config + URL unduhan', async () => {
  const H = adminH();
  const a = await uploadAudio('Masuk');
  await call(schedule, { headers: H, body: { op: 'upsert', entry: { profile: 'reguler', label: 'Masuk', time: '07:00', days: [1, 2], audio_id: a.id, duration_sec: 0 } } });

  const epoch = Math.floor(Date.now() / 1000) - 30;
  const s1 = await call(devSync, { headers: devH(), body: {
    fw: '1.0.0', ip: '192.168.1.50', ssid: 'Sekolah', rssi: -58, uptime_s: 99, config_version: 1,
    time: { epoch, synced: true, source: 'ntp' }, storage: { kind: 'sd', total: 8_000_000_000, used: 1000 }, player: { playing: false },
    events: [{ ts: epoch, source: 'schedule', event: 'ring_start', message: 'Masuk 07:00', ref: 'x' }, { ts: 5, source: 'hack', event: 'boot' }, 'sampah'],
    audio_status: [{ audio_id: a.id, status: 'downloading', progress: 10 }, { audio_id: '11111111-1111-4111-8111-111111111111', status: 'stored' }],
  } });
  assert.equal(s1.code, 200);
  assert.ok(s1.body.config_version > 1);
  assert.equal(db.tables.device_status[0].storage_kind, 'sd');
  const devLogs = db.tables.bell_log.filter((l) => l.device_id === 'bel-utama'); // log unggah audio tidak ikut dihitung
  assert.equal(devLogs.length, 2);
  assert.equal(devLogs[0].ts, new Date(epoch * 1000).toISOString()); // jam perangkat dipakai
  assert.equal(devLogs[1].source, 'system'); // sumber tak dikenal -> system; ts tak masuk akal -> waktu server
  assert.notEqual(devLogs[1].ts, new Date(5 * 1000).toISOString());
  assert.equal(db.tables.device_audio.length, 1); // audio_id yang tak ada diabaikan, sinkronisasi tetap sukses

  const cfg = await call(devConfig, { method: 'GET', headers: devH() });
  assert.equal(cfg.code, 200);
  assert.equal(cfg.body.config_version, s1.body.config_version);
  assert.equal(cfg.body.audio_library.length, 1);
  assert.match(cfg.body.audio_library[0].download_url, /^https:\/\/.*\.mp3/);
  assert.equal(cfg.body.audio_library[0].sha256, sha);
  const entry = cfg.body.bell_schedule.entries[0];
  assert.deepEqual([entry.time, entry.track_no, entry.duration_sec, entry.days], ['07:00', 1, 0, [1, 2]]);
  assert.equal(cfg.body.bell_schedule.profile_map['5'], 'jumat');

  // perangkat menerapkan config -> status tersinkron di aplikasi
  await call(devSync, { headers: devH(), body: { config_version: cfg.body.config_version, config_applied: true, audio_status: [{ audio_id: a.id, status: 'stored', progress: 100 }] } });
  const st = await call(state, { method: 'GET', headers: H, query: { logs: '10' } });
  assert.equal(st.body.device.online, true);
  assert.equal(st.body.device.config_synced, true);
  assert.equal(st.body.audio[0].sync.status, 'stored');
  assert.equal(st.body.schedule.length, 1);
  assert.ok(st.body.logs.length >= 2);
  assert.equal(st.body.today.date, wibParts().date);
  assert.equal('storage_path' in st.body.audio[0], false); // path internal tidak bocor ke klien
});

test('sinkronisasi parsial tidak menghapus data memori, Wi-Fi, dan jam', async () => {
  await call(devSync, { headers: devH(), body: { rssi: -60, ssid: 'Sekolah', time: { epoch: 1763605022, synced: true, source: 'ntp' }, storage: { kind: 'sd', total: 8_000_000_000, used: 5 }, player: { playing: true, label: 'Bel' } } });
  await call(devSync, { headers: devH(), body: { audio_status: [] } }); // laporan tanpa status
  const d = db.tables.device_status[0];
  assert.deepEqual([d.rssi, d.ssid, d.time_synced, d.storage_kind, Number(d.storage_total), d.playing, d.playing_label], [-60, 'Sekolah', true, 'sd', 8_000_000_000, true, 'Bel']);
  await call(devSync, { headers: devH(), body: { player: { playing: false } } }); // perangkat melapor berhenti
  assert.equal(db.tables.device_status[0].playing, false);
});
