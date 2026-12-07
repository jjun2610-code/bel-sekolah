import { api } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { storage } from '../lib/db.js';
import { cleanText, isUuid } from '../lib/validate.js';
import { DEFAULT_SCHOOL_ID, PLATFORM_SLUG, deviceKeyHash, hashPin, randomDeviceKey, randomPin } from '../lib/auth.js';
import { isOnline } from '../lib/config.js';

const RESERVED = new Set([PLATFORM_SLUG, 'api', 'www', 'app', 'login', 'platform']);

const slugify = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);

const view = (s, extra = {}) => ({ id: s.id, slug: s.slug, name: s.name, city: s.city, active: s.active, created_at: s.created_at, custom_pin: Boolean(s.pin_hash), ...extra });

// POST /api/platform { op }  (hanya admin platform: kode "admin")
//   list
//   create     { name, city?, slug?, pin? } -> sekolah baru + PIN + kunci perangkat (ditampilkan SEKALI)
//   reset_pin  { id, pin? }                 -> PIN baru (ditampilkan SEKALI)
//   set_active { id, active }
//   delete     { id, confirm: <kode sekolah> }
export default api({ methods: ['POST'], auth: 'platform' }, async ({ raw, body }) => {
  switch (body.op) {
    case 'list': {
      const [schools, devs, scheds, audios] = await Promise.all([
        raw.from('schools').select('*').order('created_at'),
        raw.from('device_status').select('school_id,last_seen'),
        raw.from('bell_schedule').select('school_id'),
        raw.from('audio_library').select('school_id').eq('ready', true),
      ]);
      const last = new Map();
      for (const d of must(devs)) if (!last.get(d.school_id) || d.last_seen > last.get(d.school_id)) last.set(d.school_id, d.last_seen);
      const count = (rows) => { const m = new Map(); for (const r of rows) m.set(r.school_id, (m.get(r.school_id) ?? 0) + 1); return m; };
      const sc = count(must(scheds));
      const ac = count(must(audios));
      return {
        schools: must(schools).map((s) => view(s, {
          device_online: isOnline({ last_seen: last.get(s.id) }),
          device_last_seen: last.get(s.id) ?? null,
          schedules: sc.get(s.id) ?? 0,
          audios: ac.get(s.id) ?? 0,
          is_default: s.id === DEFAULT_SCHOOL_ID,
        })),
      };
    }

    case 'create': {
      const name = cleanText(String(body.name ?? ''), 80, 'Nama sekolah');
      if (name.length < 2) throw new HttpError(400, 'Nama sekolah minimal 2 huruf');
      const city = cleanText(String(body.city ?? ''), 60, 'Kota');
      const slug = slugify(body.slug || name);
      if (slug.length < 3 || !/^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug)) throw new HttpError(400, 'Kode sekolah 3–40 huruf kecil/angka/strip');
      if (RESERVED.has(slug)) throw new HttpError(400, 'Kode sekolah itu dicadangkan, pilih yang lain');
      let pin = body.pin ? String(body.pin) : randomPin();
      if (!/^[0-9]{6,12}$/.test(pin)) throw new HttpError(400, 'PIN harus 6–12 angka');
      const key = randomDeviceKey();
      const { data, error } = await raw
        .from('schools')
        .insert({ slug, name, city, pin_hash: hashPin(pin), device_key_hash: deviceKeyHash(key) })
        .select()
        .single();
      if (error?.code === '23505') throw new HttpError(409, `Kode "${slug}" sudah dipakai sekolah lain`);
      if (error) throw new HttpError(500, `Kesalahan database: ${error.message}`);
      return { school: view(data), pin, device_key: key };
    }

    case 'reset_pin': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id sekolah tidak valid');
      const pin = body.pin ? String(body.pin) : randomPin();
      if (!/^[0-9]{6,12}$/.test(pin)) throw new HttpError(400, 'PIN harus 6–12 angka');
      const row = must(await raw.from('schools').update({ pin_hash: hashPin(pin), updated_at: new Date().toISOString() }).eq('id', body.id).select().maybeSingle());
      if (!row) throw new HttpError(404, 'Sekolah tidak ditemukan');
      return { school: view(row), pin };
    }

    case 'set_active': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id sekolah tidak valid');
      if (body.id === DEFAULT_SCHOOL_ID && body.active === false) throw new HttpError(400, 'Sekolah utama tidak bisa dinonaktifkan');
      const row = must(await raw.from('schools').update({ active: body.active === true, updated_at: new Date().toISOString() }).eq('id', body.id).select().maybeSingle());
      if (!row) throw new HttpError(404, 'Sekolah tidak ditemukan');
      return { school: view(row) };
    }

    case 'delete': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id sekolah tidak valid');
      if (body.id === DEFAULT_SCHOOL_ID) throw new HttpError(400, 'Sekolah utama tidak bisa dihapus');
      const s = must(await raw.from('schools').select('*').eq('id', body.id).maybeSingle());
      if (!s) throw new HttpError(404, 'Sekolah tidak ditemukan');
      if (body.confirm !== s.slug) throw new HttpError(400, 'Ketik kode sekolah untuk mengonfirmasi penghapusan');
      const files = must(await raw.from('audio_library').select('storage_path').eq('school_id', s.id));
      if (files.length) await storage(raw).remove(files.map((f) => f.storage_path));
      must(await raw.from('schools').delete().eq('id', s.id)); // semua data sekolah ikut terhapus (CASCADE)
      return {};
    }

    default:
      throw new HttpError(400, 'Operasi tidak dikenal');
  }
});
