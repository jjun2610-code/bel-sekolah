import { HttpError } from './errors.js';
import { requireAdmin, requireDevice } from './auth.js';
import { getDb } from './db.js';

/**
 * Pembungkus handler:
 *   api({ methods: ['POST'], auth: 'admin' | 'device' | null }, async ({ db, body, query, deviceId, req }) => objek)
 * Hasil objek dikirim sebagai JSON 200; HttpError menjadi { ok:false, error } dengan status-nya.
 */
export function api({ methods, auth = null }, handler) {
  return async function route(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    try {
      if (!methods.includes(req.method)) {
        res.setHeader('Allow', methods.join(', '));
        throw new HttpError(405, 'Metode tidak diizinkan');
      }
      let deviceId;
      if (auth === 'admin') requireAdmin(req);
      else if (auth === 'device') deviceId = requireDevice(req);

      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = body ? JSON.parse(body) : {};
        } catch {
          throw new HttpError(400, 'Body bukan JSON yang valid');
        }
      }
      const out = await handler({ req, res, body: body ?? {}, query: req.query ?? {}, db: await getDb(), deviceId });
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
