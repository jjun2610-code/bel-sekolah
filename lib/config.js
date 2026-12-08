import { must } from './errors.js';
import { storage } from './db.js';

export const SIGNED_URL_TTL = 2 * 3600; // detik; perangkat meminta ulang tiap sinkronisasi
export const ONLINE_WINDOW_S = 60;
export const POLL_FAST_MS = 2500;
export const POLL_IDLE_MS = 10000;
export const ADMIN_ACTIVE_S = 180;

export const defaultDeviceId = 'bel-utama';

/** Baris bell_schedule -> bentuk yang dipakai aplikasi. */
export function entryToClient(e) {
  return {
    id: e.id,
    profile: e.profile,
    label: e.label,
    time: e.time_hhmm,
    days: e.days,
    enabled: e.enabled,
    audio_id: e.audio_id,
    duration_sec: e.duration_sec,
  };
}

/** Baris audio_library -> bentuk aplikasi (tanpa storage_path). `sync` = baris device_audio atau null. */
export function audioToClient(a, sync = null) {
  return {
    id: a.id,
    track_no: a.track_no,
    name: a.name,
    file_name: a.file_name,
    ext: a.ext,
    size_bytes: Number(a.size_bytes),
    duration_sec: a.duration_sec === null ? null : Number(a.duration_sec),
    created_at: a.created_at,
    shared: Boolean(a.shared_id), shared_id: a.shared_id ?? null, // salinan dari suara contoh (file bersama, tidak dihitung kuota)
    sync: sync
      ? { status: sync.status, progress: sync.progress, error: sync.error, updated_at: sync.updated_at }
      : { status: 'pending', progress: 0, error: null, updated_at: null },
  };
}

/** Perangkat yang terakhir terlihat (sistem ini mengasumsikan 1 sekolah = 1 modul utama). */
export async function latestDevice(db) {
  const rows = must(await db.from('device_status').select('*').order('last_seen', { ascending: false }).limit(1));
  return rows[0] ?? null;
}

export const isOnline = (dev, nowMs = Date.now()) =>
  Boolean(dev?.last_seen) && nowMs - new Date(dev.last_seen).getTime() < ONLINE_WINDOW_S * 1000;

/**
 * Susun JSON konfigurasi yang dibaca ESP32 (GET /api/device/config).
 * Berisi bell_schedule, audio_library (+ download_url bertanda tangan), dan pengaturan.
 */
export async function buildDeviceConfig(db) {
  const [cfg, sched, audio] = await Promise.all([
    db.from('bell_config').select('*').single(),
    db.from('bell_schedule').select('*').order('time_hhmm'),
    db.from('audio_library').select('*').eq('ready', true).order('track_no'),
  ]);
  const c = must(cfg);
  const entries = must(sched);
  const lib = must(audio);

  const trackById = new Map(lib.map((a) => [a.id, a.track_no]));
  let signed = new Map();
  const onServer = lib.filter((a) => !String(a.storage_path).startsWith('phone:'));
  const ph = c.settings?.phone;
  const phoneUrl = (a) => (ph ? `http://${ph.host}:${ph.port}/a/${a.id}?k=${ph.key}` : null); // ESP32 mengambil file dari HP sekolah lewat Wi-Fi
  if (onServer.length) {
    const res = must(await storage(db).createSignedUrls(onServer.map((a) => a.storage_path), SIGNED_URL_TTL));
    signed = new Map(res.map((r) => [r.path, r.signedUrl]));
  }

  return {
    config_version: Number(c.version),
    settings: { volume: Number(c.settings?.volume ?? 80), mode: c.settings?.mode === 'manual' ? 'manual' : 'auto', esp_output: c.settings?.esp_output !== false },
    bell_schedule: {
      profile_map: c.profile_map,
      overrides: c.overrides || {},
      entries: entries.map((e) => ({
        id: e.id,
        profile: e.profile,
        label: e.label,
        time: e.time_hhmm,
        days: e.days,
        enabled: e.enabled,
        audio_id: e.audio_id && trackById.has(e.audio_id) ? e.audio_id : null,
        track_no: e.audio_id ? trackById.get(e.audio_id) ?? null : null,
        duration_sec: e.duration_sec,
      })),
    },
    audio_library: lib.map((a) => ({
      id: a.id,
      track_no: a.track_no,
      name: a.name,
      ext: a.ext,
      size_bytes: Number(a.size_bytes),
      sha256: a.sha256,
      download_url: String(a.storage_path).startsWith('phone:') ? phoneUrl(a) : signed.get(a.storage_path) ?? null,
      url_expires_in: SIGNED_URL_TTL,
    })),
  };
}
