import { api } from '../lib/http.js';
import { must } from '../lib/errors.js';
import { wibParts } from '../lib/time.js';
import { MAX_AUDIO_BYTES, MAX_TRACKS } from '../lib/validate.js';
import { audioToClient, entryToClient, isOnline, ONLINE_WINDOW_S } from '../lib/config.js';

// GET /api/state?logs=30  -> semua data yang dibutuhkan aplikasi dalam satu panggilan.
// Sekaligus menandai "admin sedang aktif" supaya ESP32 polling lebih sering.
export default api({ methods: ['GET'], auth: 'admin' }, async ({ db, query, school }) => {
  const now = new Date();
  const iso = now.toISOString();
  const logLimit = Math.min(Math.max(parseInt(query.logs ?? '30', 10) || 0, 0), 200);

  await db.from('bell_config').update({ admin_seen_at: iso });

  const [cfgR, schedR, audioR, devR, cmdR, daR, logR] = await Promise.all([
    db.from('bell_config').select('*').single(),
    db.from('bell_schedule').select('*').order('time_hhmm'),
    db.from('audio_library').select('*').eq('ready', true).order('track_no'),
    db.from('device_status').select('*').order('last_seen', { ascending: false }).limit(1),
    db.from('manual_command').select('*').order('created_at', { ascending: false }).limit(5),
    db.from('device_audio').select('*'),
    logLimit
      ? db.from('bell_log').select('*').order('ts', { ascending: false }).limit(logLimit)
      : Promise.resolve({ data: [], error: null }),
  ]);
  const cfg = must(cfgR);
  const dev = must(devR)[0] ?? null;
  const syncByAudio = new Map(must(daR).filter((r) => r.device_id === dev?.device_id).map((r) => [r.audio_id, r]));

  const device = dev && {
    device_id: dev.device_id,
    online: isOnline(dev, now.getTime()),
    last_seen: dev.last_seen,
    ip: dev.ip,
    ssid: dev.ssid,
    rssi: dev.rssi,
    fw: dev.fw,
    uptime_s: dev.uptime_s === null ? null : Number(dev.uptime_s),
    device_epoch: dev.device_epoch === null ? null : Number(dev.device_epoch),
    time_synced: dev.time_synced,
    time_source: dev.time_source,
    storage_kind: dev.storage_kind,
    storage_total: dev.storage_total === null ? null : Number(dev.storage_total),
    storage_used: dev.storage_used === null ? null : Number(dev.storage_used),
    playing: dev.playing,
    playing_label: dev.playing_label,
    config_version: Number(dev.config_version),
    last_config_at: dev.last_config_at,
    config_synced: Number(dev.config_version) === Number(cfg.version),
  };

  return {
    server_time: iso,
    school: { name: school.name, city: school.city, slug: school.slug },
    today: wibParts(now),
    limits: {
      max_audio_bytes: MAX_AUDIO_BYTES, max_tracks: MAX_TRACKS, online_window_s: ONLINE_WINDOW_S,
      audio_quota_bytes: Number(school.audio_quota_mb ?? 50) * 1048576,
      audio_used_bytes: must(audioR).filter((a) => !a.shared_id).reduce((t, a) => t + Number(a.size_bytes), 0),
    },
    config: { version: Number(cfg.version), profile_map: cfg.profile_map, overrides: cfg.overrides, settings: { ...cfg.settings, phone: undefined, mode: cfg.settings?.mode === 'manual' ? 'manual' : 'auto', esp_output: cfg.settings?.esp_output !== false } },
    schedule: must(schedR).map(entryToClient),
    audio: must(audioR).map((a) => audioToClient(a, syncByAudio.get(a.id))),
    device,
    commands: must(cmdR).map((c) => ({
      command_id: c.command_id,
      type: c.type,
      audio_id: c.audio_id,
      duration_sec: c.duration_sec,
      // perintah yang tidak diambil perangkat sampai kedaluwarsa tampil "expired"
      status: c.status === 'pending' && new Date(c.expires_at).getTime() < now.getTime() ? 'expired' : c.status,
      message: c.message,
      created_at: c.created_at,
    })),
    logs: must(logR).map((l) => ({ id: l.id, ts: l.ts, source: l.source, event: l.event, message: l.message })),
  };
});
