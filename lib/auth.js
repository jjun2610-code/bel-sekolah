import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.js';

export const DEFAULT_SCHOOL_ID = '00000000-0000-0000-0000-000000000001';
export const DEFAULT_SLUG = 'sekolah-utama';
export const PLATFORM_SLUG = 'admin'; // kode untuk masuk sebagai admin platform (pengelola semua sekolah)

const b64u = (x) => Buffer.from(x).toString('base64url');
const sha256 = (s) => createHash('sha256').update(String(s ?? '')).digest('hex');

/** Perbandingan waktu-konstan (hash dulu supaya panjang string tidak bocor). */
export function safeEqual(a, b) {
  const ha = createHash('sha256').update(String(a ?? '')).digest();
  const hb = createHash('sha256').update(String(b ?? '')).digest();
  return timingSafeEqual(ha, hb);
}

function secret() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 16) throw new HttpError(500, 'SESSION_SECRET belum diatur di Vercel');
  return s;
}

/* ------------------------------------------------------------------ PIN */
export function hashPin(pin) {
  const salt = randomBytes(16).toString('hex');
  const h = scryptSync(String(pin), salt, 32).toString('hex');
  return `scrypt$${salt}$${h}`;
}

function verifyPinHash(pin, stored) {
  const [alg, salt, h] = String(stored).split('$');
  if (alg !== 'scrypt' || !salt || !h) return false;
  const got = scryptSync(String(pin), salt, 32);
  const want = Buffer.from(h, 'hex');
  return got.length === want.length && timingSafeEqual(got, want);
}

/** PIN sekolah. Sekolah utama yang belum punya PIN sendiri memakai ADMIN_PIN dari Vercel. */
export function checkSchoolPin(school, pin) {
  if (school.pin_hash) return verifyPinHash(pin, school.pin_hash);
  if (school.id === DEFAULT_SCHOOL_ID) {
    const real = process.env.ADMIN_PIN;
    if (!real) throw new HttpError(500, 'ADMIN_PIN belum diatur di Vercel');
    return safeEqual(pin, real);
  }
  return false;
}

export function checkPlatformPin(pin) {
  const real = process.env.PLATFORM_PIN || process.env.ADMIN_PIN;
  if (!real) throw new HttpError(500, 'ADMIN_PIN belum diatur di Vercel');
  return safeEqual(pin, real);
}

export const randomPin = () => String(100000 + (randomBytes(4).readUInt32BE() % 900000));
export const randomDeviceKey = () => randomBytes(16).toString('hex');
export const deviceKeyHash = (key) => sha256(key);

/* ---------------------------------------------------------------- token */
/** Sidik jari kredensial: mengganti PIN membatalkan semua token lama sekolah itu. */
function fingerprint(role, school) {
  const base = role === 'platform' ? `platform|${process.env.PLATFORM_PIN || process.env.ADMIN_PIN || ''}` : `${school.pin_hash || `env:${process.env.ADMIN_PIN ?? ''}`}|${school.id}`;
  return sha256(`${base}|${secret()}`).slice(0, 12);
}

/** Sesi tidak aktif lebih dari ini dianggap lepas (HP hilang/rusak), akun boleh dipakai perangkat lain. */
export const SESSION_IDLE_MS = 12 * 3600 * 1000;
export const cleanDevice = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : 'legacy');

/** Sesi masih dipegang suatu perangkat? */
export function sessionActive(school, nowMs = Date.now()) {
  return Boolean(school?.session_device) && Boolean(school.session_seen_at) && nowMs - new Date(school.session_seen_at).getTime() < SESSION_IDLE_MS;
}

/** role: 'school' (butuh school) atau 'platform'. `device` = id perangkat pemegang sesi sekolah. */
export function signToken(role, school = null, ttlSec = 7 * 24 * 3600, nowMs = Date.now(), device = null) {
  const exp = Math.floor(nowMs / 1000) + ttlSec;
  const sess = role === 'school' ? { d: device ?? school?.session_device ?? null, e: school?.session_epoch ?? 0 } : {};
  const body = b64u(JSON.stringify({ exp, r: role, s: school?.id ?? null, k: fingerprint(role, school), ...sess }));
  const sig = b64u(createHmac('sha256', secret()).update(body).digest());
  return { token: `${body}.${sig}`, exp };
}

function parseToken(token, nowMs = Date.now()) {
  if (typeof token !== 'string') return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const expected = b64u(createHmac('sha256', secret()).update(body).digest());
  if (!safeEqual(sig, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!Number.isFinite(p.exp) || p.exp * 1000 <= nowMs) return null;
    return p;
  } catch {
    return null;
  }
}

const bearer = (req) => /^Bearer\s+(.+)$/i.exec(req.headers['authorization'] || '')?.[1];
const expired = () => new HttpError(401, 'Sesi berakhir. Masukkan PIN lagi.');

export async function loadSchool(raw, id) {
  const { data, error } = await raw.from('schools').select('*').eq('id', id).maybeSingle();
  if (error) throw new HttpError(500, `Kesalahan database: ${error.message}`);
  return data;
}

/** Mengembalikan { role, school } atau melempar 401. `want`: 'school' | 'platform'. */
export async function requireSession(req, raw, want) {
  const p = parseToken(bearer(req));
  if (!p || p.r !== want) throw expired();
  if (want === 'platform') {
    if (p.k !== fingerprint('platform')) throw expired();
    return { role: 'platform', school: null };
  }
  const school = p.s ? await loadSchool(raw, p.s) : null;
  if (!school || p.k !== fingerprint('school', school)) throw expired();
  if (!school.active) throw new HttpError(403, 'Akun sekolah dinonaktifkan. Hubungi admin.');
  // satu perangkat per akun: token harus dari sesi yang sekarang (epoch sama, perangkat sama)
  if (p.e !== (school.session_epoch ?? 0) || (school.session_device && p.d !== school.session_device)) {
    throw new HttpError(401, 'Sesi berakhir. Masukkan PIN lagi.');
  }
  // catat aktivitas (maks sekali per menit)
  if (school.session_device && (!school.session_seen_at || Date.now() - new Date(school.session_seen_at).getTime() > 60000)) {
    const at = new Date().toISOString();
    await raw.from('schools').update({ session_seen_at: at }).eq('id', school.id);
    school.session_seen_at = at;
  }
  return { role: 'school', school };
}

/** ESP32: kunci perangkat menentukan sekolahnya. Mengembalikan { school, deviceId }. */
export async function requireDevice(req, raw) {
  const key = String(req.headers['x-device-key'] || '');
  if (!key) throw new HttpError(401, 'Kunci perangkat salah');
  let school = null;
  const { data, error } = await raw.from('schools').select('*').eq('device_key_hash', deviceKeyHash(key)).maybeSingle();
  if (error) throw new HttpError(500, `Kesalahan database: ${error.message}`);
  school = data;
  if (!school) {
    // kompatibel dengan modul lama: DEVICE_KEY dari Vercel milik sekolah utama (selama belum membuat kunci baru)
    const legacy = process.env.DEVICE_KEY;
    if (legacy && safeEqual(key, legacy)) {
      const d = await loadSchool(raw, DEFAULT_SCHOOL_ID);
      if (d && !d.device_key_hash) school = d;
    }
  }
  if (!school) throw new HttpError(401, 'Kunci perangkat salah');
  if (!school.active) throw new HttpError(403, 'Akun sekolah dinonaktifkan');
  const id = String(req.headers['x-device-id'] || 'bel-utama').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40) || 'bel-utama';
  return { school, deviceId: id };
}
