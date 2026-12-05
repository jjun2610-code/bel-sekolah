import { api, clientIp } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { checkPin, requireAdmin, signToken } from '../lib/auth.js';

const MAX_FAILS = 5;
const LOCK_MIN = 5;
const WINDOW_MIN = 15;

// GET  -> cek apakah token masih berlaku
// POST -> { pin } -> { token, expires_at }
export default api({ methods: ['GET', 'POST'] }, async ({ req, body, db }) => {
  if (req.method === 'GET') {
    requireAdmin(req);
    return { valid: true };
  }

  const ip = clientIp(req);
  const now = Date.now();
  const row = must(await db.from('login_attempts').select('*').eq('ip', ip).maybeSingle());

  if (row?.locked_until && new Date(row.locked_until).getTime() > now) {
    const secs = Math.ceil((new Date(row.locked_until).getTime() - now) / 1000);
    throw new HttpError(429, `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(secs / 60)} menit.`, { retryAfter: secs });
  }

  const pin = typeof body.pin === 'string' ? body.pin : '';
  if (!pin || pin.length > 64 || !checkPin(pin)) {
    const fresh = !row || now - new Date(row.first_at).getTime() > WINDOW_MIN * 60000;
    const fails = (fresh ? 0 : row.fails) + 1;
    const lock = fails >= MAX_FAILS;
    must(
      await db.from('login_attempts').upsert(
        {
          ip,
          fails: lock ? 0 : fails,
          first_at: fresh ? new Date(now).toISOString() : row.first_at,
          locked_until: lock ? new Date(now + LOCK_MIN * 60000).toISOString() : null,
        },
        { onConflict: 'ip' },
      ),
    );
    throw new HttpError(401, lock ? `PIN salah. Login dikunci ${LOCK_MIN} menit.` : `PIN salah. Sisa percobaan: ${MAX_FAILS - fails}.`);
  }

  if (row) await db.from('login_attempts').delete().eq('ip', ip);
  const { token, exp } = signToken();
  return { token, expires_at: exp };
});
