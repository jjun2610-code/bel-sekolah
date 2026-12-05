import { api } from '../../lib/http.js';
import { must } from '../../lib/errors.js';
import { isUuid } from '../../lib/validate.js';
import { ADMIN_ACTIVE_S, POLL_FAST_MS, POLL_IDLE_MS } from '../../lib/config.js';

const str = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max) : null);
const num = (v, lo = -Infinity, hi = Infinity) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.trunc(n))) : null;
};

const SOURCES = new Set(['schedule', 'manual', 'system', 'audio']);
const AUDIO_STATUSES = new Set(['pending', 'downloading', 'stored', 'failed']);
// status baru -> status lama yang boleh diganti (tidak pernah mundur)
const ACK_FROM = { received: ['pending'], done: ['pending', 'received'], failed: ['pending', 'received'], ignored: ['pending', 'received'] };

// POST /api/device/sync  - dipanggil ESP32 berkala (heartbeat + perintah + laporan).
// Body  : status perangkat, config_version yang dipakai, acks[], audio_status[], events[]
// Balasan: config_version terbaru, next_poll_ms, commands[] yang belum di-ack.
export default api({ methods: ['POST'], auth: 'device' }, async ({ db, body, deviceId }) => {
  const now = new Date();
  const iso = now.toISOString();
  const nowEpoch = Math.floor(now.getTime() / 1000);
  const tm = body.time ?? {};
  const st = body.storage ?? {};
  const pl = body.player ?? {};

  const status = {
    device_id: deviceId,
    last_seen: iso,
    ip: str(body.ip, 45),
    ssid: str(body.ssid, 40),
    rssi: num(body.rssi, -127, 0),
    fw: str(body.fw, 20),
    uptime_s: num(body.uptime_s, 0),
    device_epoch: num(tm.epoch, 0),
    time_synced: body.time ? tm.synced === true : null,
    time_source: str(tm.source, 12),
    storage_kind: st.kind === 'sd' || st.kind === 'littlefs' ? st.kind : null,
    storage_total: num(st.total, 0),
    storage_used: num(st.used, 0),
    playing: body.player ? pl.playing === true : null,
    playing_label: body.player ? str(pl.label, 60) ?? '' : null,
    config_version: num(body.config_version, 0) ?? 0,
    updated_at: iso,
  };
  if (body.config_applied === true) status.last_config_at = iso;
  // upsert hanya menimpa kolom yang dikirim: buang null supaya laporan parsial (mis. hanya status audio)
  // tidak menghapus data memori / Wi-Fi / jam yang sudah diketahui
  for (const k of Object.keys(status)) if (status[k] === null) delete status[k];

  // --- 1. tulis laporan dari perangkat (gagal sebagian tidak boleh menggagalkan sinkronisasi)
  const acks = (Array.isArray(body.acks) ? body.acks : []).slice(0, 20);
  const audioStatus = (Array.isArray(body.audio_status) ? body.audio_status : []).slice(0, 40);
  const events = (Array.isArray(body.events) ? body.events : []).slice(0, 30);

  const logRows = events
    .filter((e) => e && typeof e === 'object' && typeof e.event === 'string')
    .map((e) => {
      const ep = num(e.ts, 0);
      const plausible = ep && ep > 1_700_000_000 && ep < nowEpoch + 86400;
      return {
        device_id: deviceId,
        ts: plausible ? new Date(ep * 1000).toISOString() : iso,
        source: SOURCES.has(e.source) ? e.source : 'system',
        event: str(e.event, 40),
        message: str(e.message, 160),
        ref: str(e.ref, 60),
      };
    });

  const writes = [
    db.from('device_status').upsert(status, { onConflict: 'device_id' }),
    ...acks
      .filter((a) => isUuid(a?.command_id) && ACK_FROM[a?.status])
      .map((a) =>
        db.from('manual_command')
          .update({ status: a.status, message: str(a.message, 120), acked_at: iso })
          .eq('command_id', a.command_id)
          .eq('device_id', deviceId)
          .in('status', ACK_FROM[a.status]),
      ),
    ...audioStatus
      .filter((a) => isUuid(a?.audio_id) && AUDIO_STATUSES.has(a?.status))
      .map((a) =>
        db.from('device_audio').upsert(
          { device_id: deviceId, audio_id: a.audio_id, status: a.status, progress: num(a.progress, 0, 100) ?? 0, error: str(a.error, 120), updated_at: iso },
          { onConflict: 'device_id,audio_id' },
        ),
      ),
  ];
  if (logRows.length) writes.push(db.from('bell_log').insert(logRows));
  const results = await Promise.all(writes);
  results.forEach((r) => r?.error && console.error('[sync write]', r.error.code, r.error.message)); // mis. audio sudah dihapus (FK)

  // --- 2. baca versi konfigurasi + perintah yang menunggu
  const [cfgR, cmdR] = await Promise.all([
    db.from('bell_config').select('version,admin_seen_at').eq('id', 1).single(),
    db
      .from('manual_command')
      .select('command_id,type,audio_id,duration_sec,created_at,expires_at')
      .eq('device_id', deviceId)
      .eq('status', 'pending')
      .gt('expires_at', iso)
      .order('created_at', { ascending: true })
      .limit(5),
  ]);
  const cfg = must(cfgR);
  const commands = must(cmdR);

  const adminActive = cfg.admin_seen_at && now.getTime() - new Date(cfg.admin_seen_at).getTime() < ADMIN_ACTIVE_S * 1000;
  if (Math.random() < 0.005) {
    // pembersihan riwayat > 60 hari (sesekali saja)
    await db.from('bell_log').delete().lt('ts', new Date(now.getTime() - 60 * 86400e3).toISOString());
  }

  return {
    server_time: iso,
    server_epoch: nowEpoch,
    config_version: Number(cfg.version),
    next_poll_ms: adminActive || commands.length ? POLL_FAST_MS : POLL_IDLE_MS,
    commands,
  };
});
