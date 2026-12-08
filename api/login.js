import { api, clientIp } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { DEFAULT_SLUG, PLATFORM_SLUG, checkPlatformPin, checkSchoolPin, cleanDevice, requireSession, sessionActive, signToken } from '../lib/auth.js';

const MAX_FAILS = 5;
const LOCK_MIN = 5;
const WINDOW_MIN = 15;

const publicSchool = (s) => ({ name: s.name, city: s.city, slug: s.slug });

// GET  -> cek apakah token masih berlaku (+ identitas sekolah)
// POST -> { school: kode sekolah, pin } -> { token, expires_at, role, school }
//         kode "admin" = admin platform. Tanpa kode -> sekolah utama (kompatibel dengan aplikasi lama).
export default api({ methods: ['GET', 'POST'] }, async ({ req, body, raw }) => {
  if (req.method === 'GET') {
    try {
      const s = await requireSession(req, raw, 'school');
      return { valid: true, role: 'school', school: publicSchool(s.school) };
    } catch (e) {
      if (e.status !== 401) throw e;
      await requireSession(req, raw, 'platform');
      return { valid: true, role: 'platform', school: null };
    }
  }

  const ip = clientIp(req);
  const now = Date.now();
  const row = must(await raw.from('login_attempts').select('*').eq('ip', ip).maybeSingle());

  if (row?.locked_until && new Date(row.locked_until).getTime() > now) {
    const secs = Math.ceil((new Date(row.locked_until).getTime() - now) / 1000);
    throw new HttpError(429, `Terlalu banyak percobaan. Coba lagi dalam ${Math.ceil(secs / 60)} menit.`, { retryAfter: secs });
  }

  const slug = (typeof body.school === 'string' && body.school.trim() ? body.school : DEFAULT_SLUG).trim().toLowerCase().slice(0, 40);
  const pin = typeof body.pin === 'string' ? body.pin : '';
  let ok = false;
  let school = null;
  if (pin && pin.length <= 64) {
    if (slug === PLATFORM_SLUG) ok = checkPlatformPin(pin);
    else {
      school = must(await raw.from('schools').select('*').eq('slug', slug).maybeSingle());
      ok = Boolean(school) && checkSchoolPin(school, pin);
      if (ok && !school.active) throw new HttpError(403, 'Akun sekolah dinonaktifkan. Hubungi admin.');
    }
  }

  if (!ok) {
    const fresh = !row || now - new Date(row.first_at).getTime() > WINDOW_MIN * 60000;
    const fails = (fresh ? 0 : row.fails) + 1;
    const lock = fails >= MAX_FAILS;
    must(
      await raw.from('login_attempts').upsert(
        {
          ip,
          fails: lock ? 0 : fails,
          first_at: fresh ? new Date(now).toISOString() : row.first_at,
          locked_until: lock ? new Date(now + LOCK_MIN * 60000).toISOString() : null,
        },
        { onConflict: 'ip' },
      ),
    );
    throw new HttpError(401, lock ? `Kode sekolah atau PIN salah. Login dikunci ${LOCK_MIN} menit.` : `Kode sekolah atau PIN salah. Sisa percobaan: ${MAX_FAILS - fails}.`);
  }

  if (row) await raw.from('login_attempts').delete().eq('ip', ip);
  if (slug === PLATFORM_SLUG) {
    const { token, exp } = signToken('platform');
    return { token, expires_at: exp, role: 'platform', school: null };
  }
  // satu akun = satu perangkat: tolak bila perangkat lain masih memegang sesi
  const device = cleanDevice(body.device);
  if (sessionActive(school, now) && school.session_device !== device) {
    throw new HttpError(409, 'Akun sekolah ini sedang masuk di perangkat lain. Keluar dulu dari perangkat itu, atau minta admin platform melepas sesinya.');
  }
  const epoch = school.session_device === device ? (school.session_epoch ?? 0) : (school.session_epoch ?? 0) + 1;
  const fresh = must(await raw.from('schools').update({ session_device: device, session_epoch: epoch, session_seen_at: new Date(now).toISOString() }).eq('id', school.id).select().single());
  const { token, exp } = signToken('school', fresh, undefined, now, device);
  return { token, expires_at: exp, role: 'school', school: publicSchool(fresh) };
});
