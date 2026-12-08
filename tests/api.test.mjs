import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.ADMIN_PIN = '246810';
process.env.SESSION_SECRET = 'rahasia-rahasia-rahasia-rahasia-123456';
process.env.DEVICE_KEY = 'kunci-perangkat-uji';

const { setDbForTests } = await import('../lib/db.js');
const { createFakeDb } = await import('./fakedb.mjs');
const { signToken, hashPin, DEFAULT_SCHOOL_ID } = await import('../lib/auth.js');
const { wibParts, resolveProfile, pruneOverrides } = await import('../lib/time.js');
const { pickTrackNo, cleanEntry, cleanAudioInit } = await import('../lib/validate.js');

const login = (await import('../api/login.js')).default;
const state = (await import('../api/state.js')).default;
const schedule = (await import('../api/schedule.js')).default;
const command = (await import('../api/command.js')).default;
const audio = (await import('../api/audio.js')).default;
const devSync = (await import('../api/device/sync.js')).default;
const devConfig = (await import('../api/device/config.js')).default;
const platform = (await import('../api/platform.js')).default;
const schoolApi = (await import('../api/school.js')).default;

let db;
beforeEach(() => { db = createFakeDb(); setDbForTests(db); });

async function call(handler, { method = 'POST', headers = {}, body, query } = {}) {
  const res = { headers: {}, code: 0, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; } };
  await handler({ method, headers, body, query, url: '/' }, res);
  return res;
}
const schoolRow = (sid = DEFAULT_SCHOOL_ID) => db.tables.schools.find((x) => x.id === sid);
const adminH = (sid) => ({ authorization: `Bearer ${signToken('school', schoolRow(sid)).token}` });
const devH = (id = 'bel-utama') => ({ 'x-device-key': process.env.DEVICE_KEY, 'x-device-id': id });
const sha = 'a'.repeat(64);

async function uploadAudio(name, size = 5000, ext = 'mp3', extra = {}) {
  const init = await call(audio, { headers: adminH(), body: { op: 'init', file_name: `${name}.${ext}`, size, sha256: sha, name, ...extra } });
  assert.equal(init.code, 200, JSON.stringify(init.body));
  assert.equal(init.body.upload_url, undefined); assert.equal(init.body.on_phone, true); // file disimpan di HP, bukan di server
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
test('token: sekolah & platform, dirusak, kedaluwarsa, ganti PIN membatalkan', async () => {
  const req = (t) => ({ headers: { authorization: `Bearer ${t}` } });
  const { requireSession } = await import('../lib/auth.js');
  const school = schoolRow();
  const { token } = signToken('school', school, 60);
  assert.equal((await requireSession(req(token), db, 'school')).school.id, school.id);
  await assert.rejects(() => requireSession(req(token.slice(0, -2) + 'xx'), db, 'school'), /Sesi berakhir/);
  await assert.rejects(() => requireSession(req('sampah'), db, 'school'), /Sesi berakhir/);
  await assert.rejects(() => requireSession(req(token), db, 'platform'), /Sesi berakhir/); // token sekolah bukan admin platform
  const plat = signToken('platform').token;
  assert.equal((await requireSession(req(plat), db, 'platform')).role, 'platform');
  await assert.rejects(() => requireSession(req(plat), db, 'school'), /Sesi berakhir/);
  const expired = signToken('school', school, 60, Date.now() - 120_000).token;
  await assert.rejects(() => requireSession(req(expired), db, 'school'), /Sesi berakhir/);
  school.pin_hash = hashPin('135790'); // PIN berganti -> token lama tak berlaku
  await assert.rejects(() => requireSession(req(token), db, 'school'), /Sesi berakhir/);
  school.active = false;
  await assert.rejects(() => requireSession(req(signToken('school', school).token), db, 'school'), /dinonaktifkan/);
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
  assert.equal(prev.code, 400); assert.match(prev.body.error, /HP sekolah/); // server tidak punya filenya
  const ren = await call(audio, { headers: adminH(), body: { op: 'rename', id: a.id, name: 'Masuk 2' } });
  assert.equal(ren.body.audio.name, 'Masuk 2');
  await call(audio, { headers: adminH(), body: { op: 'delete', id: a.id } });
  const c = await uploadAudio('Baru'); // nomor 1 dipakai ulang
  assert.equal(c.track_no, 1);
});

test('audio di HP: server tidak menyimpan file; alamat HP dipakai ESP32 mengambil file', async () => {
  const a = await uploadAudio('Di HP', 5000);
  assert.equal(db.objects.size, 0);
  assert.equal(db.tables.audio_library[0].storage_path, `phone:${a.id}`);
  // belum ada alamat HP -> ESP32 menunggu
  let cfg = await call(devConfig, { method: 'GET', headers: devH() });
  assert.equal(cfg.body.audio_library[0].download_url, null);
  const v0 = cfg.body.config_version;
  // alamat HP harus alamat jaringan lokal
  for (const host of ['8.8.8.8', 'evil.example.com', '192.168.1.300']) {
    assert.equal((await call(audio, { headers: adminH(), body: { op: 'phone_register', host, port: 8765, key: 'ab'.repeat(16) } })).code, 400, host);
  }
  assert.equal((await call(audio, { headers: adminH(), body: { op: 'phone_register', host: '192.168.1.20', port: 80, key: 'ab'.repeat(16) } })).code, 400);
  const key = 'ab'.repeat(16);
  const reg = await call(audio, { headers: adminH(), body: { op: 'phone_register', host: '192.168.1.20', port: 8765, key } });
  assert.equal(reg.code, 200); assert.equal(reg.body.changed, true);
  cfg = await call(devConfig, { method: 'GET', headers: devH() });
  assert.equal(cfg.body.audio_library[0].download_url, `http://192.168.1.20:8765/a/${a.id}?k=${key}`);
  assert.ok(cfg.body.config_version > v0); // ESP32 mengambil konfigurasi baru
  assert.equal((await call(audio, { headers: adminH(), body: { op: 'phone_register', host: '192.168.1.20', port: 8765, key } })).body.changed, false);
  // kunci HP tidak muncul di tampilan admin
  const st = await call(state, { method: 'GET', headers: adminH() });
  assert.ok(!JSON.stringify(st.body).includes(key));
  // hapus tidak menyentuh storage server
  db.simulateUpload('shared/x.mp3', 1);
  assert.equal((await call(audio, { headers: adminH(), body: { op: 'delete', id: a.id } })).code, 200);
  assert.equal(db.objects.size, 1);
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
  assert.equal(cfg.body.audio_library[0].download_url, null); // file di HP sekolah; alamat HP belum didaftarkan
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

// ---------------------------------------------------------------- multi-sekolah
const platH = () => ({ authorization: `Bearer ${signToken('platform').token}` });
async function newSchool(name, extra = {}) {
  const r = await call(platform, { headers: platH(), body: { op: 'create', name, ...extra } });
  assert.equal(r.code, 200, JSON.stringify(r.body));
  return r.body; // { school, pin, device_key }
}
const schH = (school) => ({ authorization: `Bearer ${signToken('school', db.tables.schools.find((x) => x.id === school.id)).token}` });
const devKeyH = (key, id = 'bel-utama') => ({ 'x-device-key': key, 'x-device-id': id });

test('platform: buat sekolah, login kode+PIN, kode salah ditolak, kode admin = platform', async () => {
  const a = await newSchool('SMP Negeri 1 Contoh', { city: 'Bandung' });
  assert.equal(a.school.slug, 'smp-negeri-1-contoh'); assert.match(a.pin, /^\d{6}$/); assert.equal(a.device_key.length, 32);
  assert.ok(!JSON.stringify(db.tables.schools).includes(a.pin)); // PIN hanya tersimpan sebagai hash
  const ok = await call(login, { headers: { 'x-forwarded-for': '5.5.5.5' }, body: { school: 'smp-negeri-1-contoh', pin: a.pin } });
  assert.equal(ok.code, 200); assert.equal(ok.body.role, 'school'); assert.equal(ok.body.school.name, 'SMP Negeri 1 Contoh');
  const st = await call(state, { method: 'GET', headers: { authorization: `Bearer ${ok.body.token}` } });
  assert.equal(st.body.school.slug, 'smp-negeri-1-contoh'); assert.equal(st.body.schedule.length, 0);
  // PIN sekolah A tidak berlaku di sekolah utama (dan sebaliknya)
  assert.equal((await call(login, { headers: { 'x-forwarded-for': '6.6.6.6' }, body: { school: 'sekolah-utama', pin: a.pin } })).code, 401);
  assert.equal((await call(login, { headers: { 'x-forwarded-for': '7.7.7.7' }, body: { school: 'smp-negeri-1-contoh', pin: '246810' } })).code, 401);
  assert.equal((await call(login, { headers: { 'x-forwarded-for': '8.8.8.8' }, body: { school: 'tidak-ada', pin: '246810' } })).code, 401);
  const p = await call(login, { headers: { 'x-forwarded-for': '9.1.1.1' }, body: { school: 'admin', pin: '246810' } });
  assert.equal(p.code, 200); assert.equal(p.body.role, 'platform');
  // kode ganda / dicadangkan / PIN buruk
  assert.equal((await call(platform, { headers: platH(), body: { op: 'create', name: 'SMP Negeri 1 Contoh' } })).code, 409);
  assert.equal((await call(platform, { headers: platH(), body: { op: 'create', name: 'X Sekolah', slug: 'admin' } })).code, 400);
  assert.equal((await call(platform, { headers: platH(), body: { op: 'create', name: 'Sekolah Baru', pin: '12' } })).code, 400);
});

test('isolasi: sekolah B tidak bisa melihat atau mengubah data sekolah A', async () => {
  const A = (await newSchool('Sekolah A')).school;
  const B = (await newSchool('Sekolah B')).school;
  // A: audio, jadwal, perintah, pengaturan
  const prevDefault = db.tables.audio_library.length;
  const initA = await call(audio, { headers: schH(A), body: { op: 'init', file_name: 'a.mp3', size: 5000, sha256: sha, name: 'Nada A' } });
  assert.equal(initA.code, 200);
  assert.equal(initA.body.on_phone, true);
  const audA = (await call(audio, { headers: schH(A), body: { op: 'confirm', id: initA.body.id } })).body.audio;
  const entA = (await call(schedule, { headers: schH(A), body: { op: 'upsert', entry: { profile: 'reguler', time: '07:00', days: [1], audio_id: audA.id } } })).body.entry;
  await call(schedule, { headers: schH(A), body: { op: 'set_settings', volume: 33 } });
  await call(command, { headers: schH(A), body: { type: 'ring', duration_sec: 5 } });

  // B tidak melihat apa pun milik A
  const stB = (await call(state, { method: 'GET', headers: schH(B) })).body;
  assert.equal(stB.schedule.length, 0); assert.equal(stB.audio.length, 0); assert.equal(stB.commands.length, 0);
  assert.notEqual(stB.config.settings.volume, 33);
  assert.equal(stB.school.name, 'Sekolah B');

  // B mencoba mengakses id milik A
  assert.equal((await call(audio, { headers: schH(B), body: { op: 'preview', id: audA.id } })).code, 404);
  assert.equal((await call(audio, { headers: schH(B), body: { op: 'rename', id: audA.id, name: 'dibajak' } })).code, 404);
  assert.equal((await call(audio, { headers: schH(B), body: { op: 'delete', id: audA.id } })).code, 404);
  assert.equal((await call(audio, { headers: schH(B), body: { op: 'confirm', id: audA.id } })).code, 404);
  assert.equal((await call(schedule, { headers: schH(B), body: { op: 'upsert', entry: { profile: 'reguler', time: '08:00', days: [1], audio_id: audA.id } } })).code, 400); // audio sekolah lain
  assert.equal((await call(schedule, { headers: schH(B), body: { op: 'upsert', entry: { id: entA.id, profile: 'reguler', time: '09:00', days: [1] } } })).code, 404);
  await call(schedule, { headers: schH(B), body: { op: 'delete', id: entA.id } });
  assert.equal((await call(command, { headers: schH(B), body: { type: 'ring', audio_id: audA.id } })).code, 400);

  // data A utuh
  const stA = (await call(state, { method: 'GET', headers: schH(A) })).body;
  assert.equal(stA.schedule.length, 1); assert.equal(stA.schedule[0].time, '07:00');
  assert.equal(stA.audio.length, 1); assert.equal(stA.audio[0].name, 'Nada A'); assert.equal(stA.config.settings.volume, 33);
  assert.equal(db.tables.audio_library.length, prevDefault + 1);

  // pengaturan B tidak memengaruhi A; versi konfigurasi terpisah
  const vA = db.tables.bell_config.find((c) => c.school_id === A.id).version;
  await call(schedule, { headers: schH(B), body: { op: 'upsert', entry: { profile: 'ujian', time: '10:00', days: [2] } } });
  await call(schedule, { headers: schH(B), body: { op: 'set_settings', volume: 11 } });
  assert.equal(db.tables.bell_config.find((c) => c.school_id === A.id).version, vA);
  assert.equal((await call(state, { method: 'GET', headers: schH(A) })).body.config.settings.volume, 33);

  // token sekolah tidak bisa membuka API platform, dan sebaliknya
  assert.equal((await call(platform, { headers: schH(A), body: { op: 'list' } })).code, 401);
  assert.equal((await call(state, { method: 'GET', headers: platH() })).code, 401);
  assert.equal((await call(schoolApi, { headers: platH(), body: { op: 'get' } })).code, 401);
});

test('perangkat ESP32: kunci menentukan sekolah, data tidak bercampur', async () => {
  const A = await newSchool('Sekolah A'); const B = await newSchool('Sekolah B');
  await call(devSync, { headers: devKeyH(A.device_key, 'modul-a'), body: { ip: '10.0.0.1', config_version: 0 } });
  await call(devSync, { headers: devKeyH(B.device_key, 'modul-b'), body: { ip: '10.0.0.2', config_version: 0 } });
  assert.equal(db.tables.device_status.length, 2);
  assert.equal(db.tables.device_status.find((d) => d.device_id === 'modul-a').school_id, A.school.id);
  assert.equal((await call(state, { method: 'GET', headers: schH(A.school) })).body.device.device_id, 'modul-a');
  assert.equal((await call(state, { method: 'GET', headers: schH(B.school) })).body.device.device_id, 'modul-b');
  // perintah A hanya diterima modul A
  await call(command, { headers: schH(A.school), body: { type: 'ring', duration_sec: 5 } });
  assert.equal((await call(devSync, { headers: devKeyH(B.device_key, 'modul-a'), body: {} })).body.commands.length, 0);
  assert.equal((await call(devSync, { headers: devKeyH(A.device_key, 'modul-a'), body: {} })).body.commands.length, 1);
  // kunci lama (env) tetap milik sekolah utama, kunci salah ditolak, sekolah nonaktif ditolak
  await call(devSync, { headers: devH(), body: { ip: '10.0.0.9' } });
  assert.equal(db.tables.device_status.find((d) => d.ip === '10.0.0.9').school_id, DEFAULT_SCHOOL_ID);
  assert.equal((await call(devSync, { headers: devKeyH('salah'), body: {} })).code, 401);
  await call(platform, { headers: platH(), body: { op: 'set_active', id: B.school.id, active: false } });
  assert.equal((await call(devSync, { headers: devKeyH(B.device_key), body: {} })).code, 403);
  assert.equal((await call(state, { method: 'GET', headers: schH(B.school) })).code, 403);
  // putar kunci sekolah utama: kunci env lama tak berlaku lagi
  const rot = await call(schoolApi, { headers: adminH(), body: { op: 'rotate_device_key' } });
  assert.equal((await call(devSync, { headers: devH(), body: {} })).code, 401);
  assert.equal((await call(devSync, { headers: devKeyH(rot.body.device_key), body: {} })).code, 200);
});

test('sekolah: ganti nama, ganti PIN (token lama batal), hapus sekolah menghapus datanya', async () => {
  const A = await newSchool('Sekolah A');
  const h = schH(A.school);
  assert.equal((await call(schoolApi, { headers: h, body: { op: 'update', name: 'SMA Baru', city: 'Solo' } })).body.school.name, 'SMA Baru');
  assert.equal((await call(schoolApi, { headers: h, body: { op: 'change_pin', old_pin: 'salah1', new_pin: '654321' } })).code, 401);
  assert.equal((await call(schoolApi, { headers: h, body: { op: 'change_pin', old_pin: A.pin, new_pin: '12' } })).code, 400);
  const ch = await call(schoolApi, { headers: h, body: { op: 'change_pin', old_pin: A.pin, new_pin: '654321' } });
  assert.equal(ch.code, 200); assert.ok(ch.body.token);
  assert.equal((await call(state, { method: 'GET', headers: h })).code, 401); // token lama batal
  assert.equal((await call(state, { method: 'GET', headers: { authorization: `Bearer ${ch.body.token}` } })).code, 200);
  assert.equal((await call(login, { headers: { 'x-forwarded-for': '3.3.3.3' }, body: { school: A.school.slug, pin: '654321' } })).code, 200);
  // hapus: butuh konfirmasi kode; sekolah utama dilindungi
  await call(schedule, { headers: { authorization: `Bearer ${ch.body.token}` }, body: { op: 'upsert', entry: { profile: 'reguler', time: '07:00', days: [1] } } });
  assert.equal((await call(platform, { headers: platH(), body: { op: 'delete', id: A.school.id, confirm: 'salah' } })).code, 400);
  assert.equal((await call(platform, { headers: platH(), body: { op: 'delete', id: DEFAULT_SCHOOL_ID, confirm: 'sekolah-utama' } })).code, 400);
  assert.equal((await call(platform, { headers: platH(), body: { op: 'delete', id: A.school.id, confirm: A.school.slug } })).code, 200);
  assert.equal(db.tables.bell_schedule.filter((x) => x.school_id === A.school.id).length, 0);
  assert.equal(db.tables.bell_config.filter((x) => x.school_id === A.school.id).length, 0);
  const lst = await call(platform, { headers: platH(), body: { op: 'list' } });
  assert.equal(lst.body.schools.length, 1);
});

test('CI keystore: hanya token OIDC GitHub yang sah dari repo+main+workflow ini', async () => {
  const { generateKeyPairSync, createSign } = await import('node:crypto');
  const { verifyGithubOidc } = await import('../api/ci/keystore.js');
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
  const b = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const mk = (over = {}, key = privateKey) => {
    const now = Math.floor(Date.now() / 1000);
    const claims = { iss: 'https://token.actions.githubusercontent.com', aud: 'bel-sekolah-keystore', repository: 'jjun2610-code/bel-sekolah', ref: 'refs/heads/main', event_name: 'push', job_workflow_ref: 'jjun2610-code/bel-sekolah/.github/workflows/android.yml@refs/heads/main', exp: now + 300, nbf: now - 10, ...over };
    const head = b({ alg: 'RS256', kid: 'k1' }); const body = b(claims);
    return `${head}.${body}.${createSign('RSA-SHA256').update(`${head}.${body}`).sign(key).toString('base64url')}`;
  };
  assert.equal((await verifyGithubOidc(mk(), Date.now(), [jwk])).repository, 'jjun2610-code/bel-sekolah');
  const bad = async (t, re) => assert.rejects(() => verifyGithubOidc(t, Date.now(), [jwk]), re);
  await bad(mk({ repository: 'penyerang/bel-sekolah' }), /cabang main/);
  await bad(mk({ ref: 'refs/heads/dev' }), /cabang main/);
  await bad(mk({ event_name: 'pull_request' }), /pemicu/);
  await bad(mk({ aud: 'lain' }), /bukan untuk/);
  await bad(mk({ job_workflow_ref: 'jjun2610-code/bel-sekolah/.github/workflows/jahat.yml@refs/heads/main' }), /Workflow/);
  await bad(mk({ exp: Math.floor(Date.now() / 1000) - 5 }), /kedaluwarsa/);
  await bad(mk({}, generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey), /Tanda tangan/);
  await bad('bukan.token', /tidak valid/);
});

// ---------------------------------------------------------------- suara contoh & kuota
async function sharedSample(name, size = 4000) {
  const init = await call(platform, { headers: platH(), body: { op: 'audio_init', file_name: `${name}.mp3`, size, sha256: sha, name } });
  assert.equal(init.code, 200, JSON.stringify(init.body));
  db.simulateUpload(`shared/${init.body.id}.mp3`, size);
  const conf = await call(platform, { headers: platH(), body: { op: 'audio_confirm', id: init.body.id } });
  assert.equal(conf.code, 200, JSON.stringify(conf.body));
  return conf.body.audio;
}
const newSchoolId = async (slug) => (await newSchool(`Sekolah ${slug}`, { slug })).school.id;

test('suara contoh: hanya admin platform yang mengunggah; sekolah menolak', async () => {
  const r = await call(platform, { headers: adminH(), body: { op: 'audio_init', file_name: 'a.mp3', size: 100, sha256: sha } });
  assert.equal(r.code, 401);
});

test('suara contoh: dua sekolah memakai file yang sama, file tidak digandakan', async () => {
  const sample = await sharedSample('Bel Klasik');
  const a = DEFAULT_SCHOOL_ID; const b = await newSchoolId('sekolah-b');
  for (const sid of [a, b]) {
    const list = await call(audio, { headers: adminH(sid), body: { op: 'shared_list' } });
    assert.equal(list.body.shared.length, 1); assert.equal(list.body.shared[0].added, false);
    const add = await call(audio, { headers: adminH(sid), body: { op: 'shared_add', id: sample.id } });
    assert.equal(add.code, 200, JSON.stringify(add.body));
    assert.equal(add.body.audio.shared, true); assert.equal(add.body.audio.track_no, 1);
    const again = await call(audio, { headers: adminH(sid), body: { op: 'shared_add', id: sample.id } });
    assert.equal(again.body.audio.id, add.body.audio.id); // idempoten
  }
  assert.equal(db.tables.audio_library.length, 2);
  assert.equal(db.objects.size, 1);
  // sekolah A menghapus salinannya: file tetap ada untuk B
  const rowA = db.tables.audio_library.find((x) => x.school_id === a);
  const del = await call(audio, { headers: adminH(a), body: { op: 'delete', id: rowA.id } });
  assert.equal(del.code, 200);
  assert.equal(db.objects.size, 1);
  const listA = await call(audio, { headers: adminH(a), body: { op: 'shared_list' } });
  assert.equal(listA.body.shared[0].added, false);
});

test('suara contoh: salinan tidak bisa diganti filenya', async () => {
  const sample = await sharedSample('Bel Besar', 10 * 1024 * 1024);
  await call(audio, { headers: adminH(), body: { op: 'shared_add', id: sample.id } });
  const added = db.tables.audio_library[0];
  const rep = await call(audio, { headers: adminH(), body: { op: 'init', file_name: 'x.mp3', size: 100, sha256: sha, replace_id: added.id } });
  assert.equal(rep.code, 400);
});

test('suara contoh: sekolah lain tidak bisa mengakses suara pribadi; hapus contoh menghapus salinan & file', async () => {
  const mine = await uploadAudio('Rahasia A');
  const b = await newSchoolId('sekolah-c');
  const prev = await call(audio, { headers: adminH(b), body: { op: 'preview', id: mine.id } });
  assert.equal(prev.code, 404);
  const del = await call(audio, { headers: adminH(b), body: { op: 'delete', id: mine.id } });
  assert.equal(del.code, 404);
  const listB = await call(state, { method: 'GET', headers: adminH(b) });
  assert.equal(listB.body.audio.length, 0);
  // hapus contoh
  const sample = await sharedSample('Contoh');
  await call(audio, { headers: adminH(b), body: { op: 'shared_add', id: sample.id } });
  const rm = await call(platform, { headers: platH(), body: { op: 'audio_delete', id: sample.id } });
  assert.equal(rm.code, 200);
  assert.equal(db.tables.audio_library.filter((x) => x.shared_id).length, 0);
  assert.ok(![...db.objects.keys()].some((p) => p.startsWith('shared/')));
  assert.equal(db.tables.audio_library.length, 1); // milik A utuh
});

test('platform: atur kuota sekolah', async () => {
  assert.equal((await call(platform, { headers: platH(), body: { op: 'set_quota', id: DEFAULT_SCHOOL_ID, mb: 80 } })).code, 200); // id sekolah utama bukan UUID v4
  const sid = await newSchoolId('sekolah-q');
  const r = await call(platform, { headers: platH(), body: { op: 'set_quota', id: sid, mb: 120 } });
  assert.equal(r.code, 200); assert.equal(schoolRow(sid).audio_quota_mb, 120);
  assert.equal((await call(platform, { headers: platH(), body: { op: 'set_quota', id: sid, mb: 0 } })).code, 400);
});

// ---------------------------------------------------------------- satu akun satu perangkat
const DEV_A = 'perangkat-A-0001'; const DEV_B = 'perangkat-B-0002';
const loginAs = (slug, pin, device, ip = '1.2.3.4') => call(login, { headers: { 'x-forwarded-for': ip }, body: { school: slug, pin, device } });

test('sesi: perangkat kedua ditolak selama perangkat pertama aktif; logout melepas', async () => {
  const s = await newSchool('Sekolah Sesi', { slug: 'sesi-satu', pin: '654321' });
  const a = await loginAs('sesi-satu', '654321', DEV_A);
  assert.equal(a.code, 200);
  const b = await loginAs('sesi-satu', '654321', DEV_B);
  assert.equal(b.code, 409); assert.match(b.body.error, /perangkat lain/);
  // perangkat yang sama boleh masuk lagi (token lama tetap berlaku, mis. aplikasi + WebView)
  const a2 = await loginAs('sesi-satu', '654321', DEV_A);
  assert.equal(a2.code, 200);
  const auth = (t) => ({ authorization: `Bearer ${t}` });
  assert.equal((await call(state, { method: 'GET', headers: auth(a.body.token) })).code, 200);
  assert.equal((await call(state, { method: 'GET', headers: auth(a2.body.token) })).code, 200);
  // logout melepas, perangkat B kini bisa masuk dan token A mati
  assert.equal((await call(schoolApi, { headers: auth(a.body.token), body: { op: 'logout' } })).code, 200);
  assert.equal((await call(state, { method: 'GET', headers: auth(a.body.token) })).code, 401);
  const b2 = await loginAs('sesi-satu', '654321', DEV_B);
  assert.equal(b2.code, 200);
  assert.equal((await call(state, { method: 'GET', headers: auth(a2.body.token) })).code, 401);
  assert.equal((await call(state, { method: 'GET', headers: auth(b2.body.token) })).code, 200);
});

test('sesi: lepas otomatis bila lama tidak aktif; sekolah lain tidak terpengaruh', async () => {
  await newSchool('Sekolah Idle', { slug: 'sesi-idle', pin: '654321' });
  await newSchool('Sekolah Lain', { slug: 'sesi-lain', pin: '654321' });
  assert.equal((await loginAs('sesi-idle', '654321', DEV_A)).code, 200);
  assert.equal((await loginAs('sesi-lain', '654321', DEV_B)).code, 200); // akun lain, perangkat B bebas
  const row = db.tables.schools.find((x) => x.slug === 'sesi-idle');
  assert.equal((await loginAs('sesi-idle', '654321', DEV_B)).code, 409);
  row.session_seen_at = new Date(Date.now() - 13 * 3600 * 1000).toISOString(); // 13 jam tanpa aktivitas
  assert.equal((await loginAs('sesi-idle', '654321', DEV_B)).code, 200);
});

test('sesi: admin platform bisa melepas sesi; reset PIN juga; tanpa id perangkat dianggap perangkat terpisah', async () => {
  const s = await newSchool('Sekolah Lepas', { slug: 'sesi-lepas', pin: '654321' });
  const a = await loginAs('sesi-lepas', '654321', DEV_A);
  assert.equal(a.code, 200);
  assert.equal((await loginAs('sesi-lepas', '654321', undefined)).code, 409); // klien lama tanpa id perangkat
  const list = await call(platform, { headers: platH(), body: { op: 'list' } });
  assert.equal(list.body.schools.find((x) => x.slug === 'sesi-lepas').session_active, true);
  assert.equal((await call(schoolApi, { headers: adminH(), body: { op: 'logout' } })).code, 200); // sekolah utama: tidak mempengaruhi
  const rel = await call(platform, { headers: platH(), body: { op: 'release_session', id: s.school.id } });
  assert.equal(rel.code, 200); assert.equal(rel.body.school.session_active, false);
  assert.equal((await call(state, { method: 'GET', headers: { authorization: `Bearer ${a.body.token}` } })).code, 401);
  assert.equal((await loginAs('sesi-lepas', '654321', DEV_B)).code, 200);
  const rp = await call(platform, { headers: platH(), body: { op: 'reset_pin', id: s.school.id, pin: '111222' } });
  assert.equal(rp.code, 200);
  assert.equal((await loginAs('sesi-lepas', '111222', DEV_A)).code, 200); // reset PIN melepas sesi B
});
