import { HttpError } from './errors.js';
import { isDateStr } from './time.js';

export const PROFILES = ['reguler', 'jumat', 'ujian', 'libur'];
export const MAX_AUDIO_BYTES = 12 * 1024 * 1024; // 12 MB per file
export const MAX_TRACKS = 99;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const bad = (msg) => new HttpError(400, msg);

export const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

export function cleanText(v, max, field) {
  if (typeof v !== 'string') throw bad(`${field} harus berupa teks`);
  // buang karakter kontrol; rapikan spasi
  const t = v.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length > max) throw bad(`${field} maksimal ${max} karakter`);
  return t;
}

export function checkProfile(p) {
  if (!PROFILES.includes(p)) throw bad(`Profil tidak dikenal (pilih: ${PROFILES.join(', ')})`);
  return p;
}

export function checkDuration(v, def = 10) {
  if (v === undefined || v === null || v === '') return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0 || n > 600) throw bad('Durasi harus bilangan bulat 0–600 detik (0 = putar sekali sampai selesai)');
  return n;
}

export function checkTime(v) {
  if (typeof v !== 'string' || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(v)) throw bad('Jam harus format 24 jam HH:MM, contoh 07:30');
  return v;
}

export function checkDays(v) {
  if (!Array.isArray(v) || v.length === 0) throw bad('Pilih minimal satu hari');
  const set = new Set();
  for (const d of v) {
    const n = Number(d);
    if (!Number.isInteger(n) || n < 0 || n > 6) throw bad('Hari harus 0 (Minggu) sampai 6 (Sabtu)');
    set.add(n);
  }
  return [...set].sort((a, b) => a - b);
}

/** Validasi satu baris jadwal dari klien. */
export function cleanEntry(input) {
  if (!input || typeof input !== 'object') throw bad('Data jadwal kosong');
  const out = {
    profile: checkProfile(input.profile),
    label: input.label ? cleanText(input.label, 40, 'Label') : '',
    time_hhmm: checkTime(input.time),
    days: checkDays(input.days ?? [1, 2, 3, 4, 5, 6]),
    enabled: input.enabled === undefined ? true : Boolean(input.enabled),
    audio_id: null,
    duration_sec: checkDuration(input.duration_sec, 10),
  };
  if (input.audio_id) {
    if (!isUuid(input.audio_id)) throw bad('audio_id tidak valid');
    out.audio_id = input.audio_id;
  }
  return out;
}

export function cleanProfileMap(map) {
  if (!map || typeof map !== 'object') throw bad('Pemetaan hari kosong');
  const out = {};
  for (let d = 0; d <= 6; d++) out[String(d)] = checkProfile(map[String(d)]);
  return out;
}

export function checkDate(d) {
  if (!isDateStr(d)) throw bad('Tanggal harus format YYYY-MM-DD');
  return d;
}

export function cleanCommand(input) {
  const type = input?.type;
  if (type !== 'ring' && type !== 'stop') throw bad('Perintah harus "ring" atau "stop"');
  if (type === 'stop') return { type, audio_id: null, duration_sec: 0 };
  if (input.audio_id && !isUuid(input.audio_id)) throw bad('audio_id tidak valid');
  return { type, audio_id: input.audio_id || null, duration_sec: checkDuration(input.duration_sec, 10) };
}

/** Validasi permintaan unggah audio. */
export function cleanAudioInit(input) {
  if (!input || typeof input !== 'object') throw bad('Data audio kosong');
  const fileName = cleanText(String(input.file_name ?? ''), 120, 'Nama file');
  const m = /\.(mp3|wav)$/i.exec(fileName);
  if (!m) throw bad('Hanya file .mp3 atau .wav yang didukung');
  const size = Number(input.size);
  if (!Number.isInteger(size) || size <= 0) throw bad('Ukuran file tidak valid');
  if (size > MAX_AUDIO_BYTES) throw bad(`File terlalu besar (maks ${MAX_AUDIO_BYTES / 1024 / 1024} MB)`);
  const sha256 = String(input.sha256 ?? '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256)) throw bad('Checksum SHA-256 tidak valid');
  const name = cleanText(input.name || fileName.replace(/\.[^.]+$/, ''), 60, 'Nama nada');
  if (!name) throw bad('Nama nada wajib diisi');
  let duration = null;
  if (input.duration_sec !== undefined && input.duration_sec !== null) {
    const d = Number(input.duration_sec);
    if (Number.isFinite(d) && d > 0 && d < 36000) duration = Math.round(d * 100) / 100;
  }
  if (input.replace_id && !isUuid(input.replace_id)) throw bad('replace_id tidak valid');
  return { file_name: fileName, ext: m[1].toLowerCase(), size_bytes: size, sha256, name, duration_sec: duration, replace_id: input.replace_id || null };
}

/** Pilih nomor track kosong terkecil 1..99, atau null jika penuh. */
export function pickTrackNo(used) {
  const taken = new Set(used);
  for (let i = 1; i <= MAX_TRACKS; i++) if (!taken.has(i)) return i;
  return null;
}
