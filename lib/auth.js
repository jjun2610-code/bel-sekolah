import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from './errors.js';

const b64u = (x) => Buffer.from(x).toString('base64url');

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

/** Sidik jari PIN+secret: mengganti PIN membatalkan semua token lama. */
function fingerprint() {
  return createHash('sha256').update(`${process.env.ADMIN_PIN ?? ''}|${secret()}`).digest('hex').slice(0, 12);
}

export function signToken(ttlSec = 7 * 24 * 3600, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + ttlSec;
  const body = b64u(JSON.stringify({ exp, k: fingerprint() }));
  const sig = b64u(createHmac('sha256', secret()).update(body).digest());
  return { token: `${body}.${sig}`, exp };
}

export function verifyToken(token, nowMs = Date.now()) {
  if (typeof token !== 'string') return false;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return false;
  const expected = b64u(createHmac('sha256', secret()).update(body).digest());
  if (!safeEqual(sig, expected)) return false;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    return p.k === fingerprint() && Number.isFinite(p.exp) && p.exp * 1000 > nowMs;
  } catch {
    return false;
  }
}

export function checkPin(pin) {
  const real = process.env.ADMIN_PIN;
  if (!real) throw new HttpError(500, 'ADMIN_PIN belum diatur di Vercel');
  return safeEqual(pin, real);
}

export function requireAdmin(req) {
  const h = req.headers['authorization'] || '';
  const m = /^Bearer\s+(.+)$/i.exec(h);
  if (!m || !verifyToken(m[1])) throw new HttpError(401, 'Sesi berakhir. Masukkan PIN lagi.');
}

/** Mengembalikan device_id jika kunci valid. */
export function requireDevice(req) {
  const real = process.env.DEVICE_KEY;
  if (!real) throw new HttpError(500, 'DEVICE_KEY belum diatur di Vercel');
  if (!safeEqual(req.headers['x-device-key'], real)) throw new HttpError(401, 'Kunci perangkat salah');
  const id = String(req.headers['x-device-id'] || 'bel-utama').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40);
  return id || 'bel-utama';
}
