import { HttpError } from './errors.js';
import { requireDevice, requireSession } from './auth.js';
import { getDb, scopedDb } from './db.js';

/**
 * Pembungkus handler:
 *   api({ methods, auth: 'school' | 'platform' | 'device' | null }, async ({ db, raw, school, body, query, deviceId, req }) => objek)
 *  - auth 'school' / 'device': `db` = db TERISOLASI untuk sekolah itu (tidak bisa menyentuh sekolah lain)
 *  - auth 'platform' / null  : `db` = klien penuh (hanya admin platform / login)
 * Hasil objek dikirim sebagai JSON 200; HttpError menjadi { ok:false, error } dengan status-nya.
 */
export function api({ methods, auth = null }, handler) {
  if (auth === 'admin') auth = 'school';
  return async function route(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!methods.includes(req.method)) {
        res.setHeader('Allow', methods.join(', '));
        throw new HttpError(405, 'Metode tidak diizinkan');
      }
      const raw = await getDb();
      let db = raw;
      let school = null;
      let deviceId;
      if (auth === 'school') {
        ({ school } = await requireSession(req, raw, 'school'));
        db = scopedDb(raw, school.id);
      } else if (auth === 'platform') {
        await requireSession(req, raw, 'platform');
      } else if (auth === 'device') {
        ({ school, deviceId } = await requireDevice(req, raw));
        db = scopedDb(raw, school.id);
      }

      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = body ? JSON.parse(body) : {};
        } catch {
          throw new HttpError(400, 'Body bukan JSON yang valid');
        }
      }
      const out = await handler({ req, res, body: body ?? {}, query: req.query ?? {}, db, raw, school, deviceId });
      res.status(200).json({ ok: true, ...(out ?? {}) });
    } catch (e) {
      if (e instanceof HttpError) {
        if (e.extra?.retryAfter) res.setHeader('Retry-After', String(e.extra.retryAfter));
        return res.status(e.status).json({ ok: false, error: e.message, ...e.extra });
      }
      console.error('[api]', e);
      res.status(500).json({ ok: false, error: 'Terjadi kesalahan di server' });
    }
  };
}

export const clientIp = (req) =>
  String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'unknown').split(',')[0].trim().slice(0, 64);
