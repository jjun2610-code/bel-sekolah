import { api } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { cleanText } from '../lib/validate.js';
import { checkSchoolPin, deviceKeyHash, hashPin, randomDeviceKey, signToken } from '../lib/auth.js';

// POST /api/school { op }  (login sekolah)
//   get                         -> identitas sekolah
//   update       { name, city } -> ubah nama / kota
//   change_pin   { old_pin, new_pin }  -> PIN baru (token baru dikembalikan, token lama tidak berlaku)
//   logout                      -> lepaskan sesi perangkat ini agar akun bisa dipakai perangkat lain
//   rotate_device_key           -> kunci ESP32 baru (ditampilkan SEKALI; ESP32 harus diisi ulang)
export default api({ methods: ['POST'], auth: 'school' }, async ({ raw, school, body }) => {
  const view = (s) => ({ name: s.name, city: s.city, slug: s.slug, custom_pin: Boolean(s.pin_hash), device_key_set: Boolean(s.device_key_hash) });
  switch (body.op) {
    case 'get':
      return { school: view(school) };

    case 'update': {
      const name = cleanText(String(body.name ?? ''), 80, 'Nama sekolah');
      const city = cleanText(String(body.city ?? ''), 60, 'Kota');
      if (name.length < 2) throw new HttpError(400, 'Nama sekolah minimal 2 huruf');
      const row = must(await raw.from('schools').update({ name, city, updated_at: new Date().toISOString() }).eq('id', school.id).select().single());
      return { school: view(row) };
    }

    case 'change_pin': {
      const next = String(body.new_pin ?? '');
      if (!/^[0-9]{6,12}$/.test(next)) throw new HttpError(400, 'PIN baru harus 6–12 angka');
      if (!checkSchoolPin(school, String(body.old_pin ?? ''))) throw new HttpError(401, 'PIN lama salah');
      const row = must(await raw.from('schools').update({ pin_hash: hashPin(next), updated_at: new Date().toISOString() }).eq('id', school.id).select().single());
      const { token, exp } = signToken('school', row, undefined, undefined, row.session_device);
      return { school: view(row), token, expires_at: exp };
    }

    case 'logout': {
      must(await raw.from('schools').update({ session_device: null, session_epoch: (school.session_epoch ?? 0) + 1, session_seen_at: null }).eq('id', school.id));
      return {};
    }

    case 'rotate_device_key': {
      const key = randomDeviceKey();
      const row = must(await raw.from('schools').update({ device_key_hash: deviceKeyHash(key), updated_at: new Date().toISOString() }).eq('id', school.id).select().single());
      return { school: view(row), device_key: key };
    }

    default:
      throw new HttpError(400, 'Operasi tidak dikenal');
  }
});
