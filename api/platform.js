import { api } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { storage } from '../lib/db.js';
import { randomUUID } from 'node:crypto';
import { cleanAudioInit, cleanText, isUuid, MAX_TRACKS } from '../lib/validate.js';
import { DEFAULT_SCHOOL_ID, PLATFORM_SLUG, deviceKeyHash, hashPin, randomDeviceKey, randomPin, sessionActive } from '../lib/auth.js';
import { isOnline } from '../lib/config.js';

const RESERVED = new Set([PLATFORM_SLUG, 'api', 'www', 'app', 'login', 'platform']);

const slugify = (s) =>
  String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36);

const MAX_SHARED = 60;
const STALE_MS = 60 * 60 * 1000;
const sharedView = (x, uses = 0) => ({ id: x.id, name: x.name, ext: x.ext, size_bytes: Number(x.size_bytes), duration_sec: x.duration_sec === null ? null : Number(x.duration_sec), ready: x.ready, used_by: uses });
const view = (s, extra = {}) => ({ session_active: sessionActive(s), session_seen_at: s.session_seen_at ?? null, audio_quota_mb: s.audio_quota_mb, id: s.id, slug: s.slug, name: s.name, city: s.city, active: s.active, created_at: s.created_at, custom_pin: Boolean(s.pin_hash), ...extra });

// POST /api/platform { op }  (hanya admin platform: kode "admin")
//   list
//   create     { name, city?, slug?, pin? } -> sekolah baru + PIN + kunci perangkat (ditampilkan SEKALI)
//   reset_pin  { id, pin? }                 -> PIN baru (ditampilkan SEKALI)
//   release_session { id }                  -> lepaskan sesi login sekolah (HP hilang/rusak)
//   set_active { id, active }
//   delete     { id, confirm: <kode sekolah> }
//   set_quota  { id, mb }                   -> kuota penyimpanan suara milik sendiri (MB)
//   audio_list | audio_init | audio_confirm | audio_rename | audio_delete   -> suara contoh untuk semua sekolah
export default api({ methods: ['POST'], auth: 'platform' }, async ({ raw, body }) => {
  switch (body.op) {
    case 'list': {
      const [schools, devs, scheds, audios] = await Promise.all([
        raw.from('schools').select('*').order('created_at'),
        raw.from('device_status').select('school_id,last_seen'),
        raw.from('bell_schedule').select('school_id'),
        raw.from('audio_library').select('school_id,size_bytes,shared_id').eq('ready', true),
      ]);
      const last = new Map();
      for (const d of must(devs)) if (!last.get(d.school_id) || d.last_seen > last.get(d.school_id)) last.set(d.school_id, d.last_seen);
      const count = (rows) => { const m = new Map(); for (const r of rows) m.set(r.school_id, (m.get(r.school_id) ?? 0) + 1); return m; };
      const sc = count(must(scheds));
      const ac = count(must(audios));
      const used = new Map();
      for (const r of must(audios)) if (!r.shared_id) used.set(r.school_id, (used.get(r.school_id) ?? 0) + Number(r.size_bytes));
      return {
        schools: must(schools).map((s) => view(s, {
          device_online: isOnline({ last_seen: last.get(s.id) }),
          device_last_seen: last.get(s.id) ?? null,
          schedules: sc.get(s.id) ?? 0,
          audios: ac.get(s.id) ?? 0,
          audio_used_bytes: used.get(s.id) ?? 0,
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
      const cur = must(await raw.from('schools').select('session_epoch').eq('id', body.id).maybeSingle());
      if (!cur) throw new HttpError(404, 'Sekolah tidak ditemukan');
      const row = must(await raw.from('schools').update({ pin_hash: hashPin(pin), session_device: null, session_seen_at: null, session_epoch: (cur.session_epoch ?? 0) + 1, updated_at: new Date().toISOString() }).eq('id', body.id).select().maybeSingle());
      return { school: view(row), pin };
    }

    case 'release_session': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id sekolah tidak valid');
      const cur = must(await raw.from('schools').select('session_epoch').eq('id', body.id).maybeSingle());
      if (!cur) throw new HttpError(404, 'Sekolah tidak ditemukan');
      const row = must(await raw.from('schools').update({ session_device: null, session_seen_at: null, session_epoch: (cur.session_epoch ?? 0) + 1 }).eq('id', body.id).select().single());
      return { school: view(row) };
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

    case 'set_quota': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id sekolah tidak valid');
      const mb = Number(body.mb);
      if (!Number.isInteger(mb) || mb < 1 || mb > 2000) throw new HttpError(400, 'Kuota harus 1–2000 MB');
      const row = must(await raw.from('schools').update({ audio_quota_mb: mb, updated_at: new Date().toISOString() }).eq('id', body.id).select().maybeSingle());
      if (!row) throw new HttpError(404, 'Sekolah tidak ditemukan');
      return { school: view(row) };
    }

    case 'audio_list': {
      const [rows, uses] = await Promise.all([raw.from('shared_audio').select('*').order('created_at'), raw.from('audio_library').select('shared_id').not('shared_id', 'is', null)]);
      const n = new Map();
      for (const u of must(uses)) n.set(u.shared_id, (n.get(u.shared_id) ?? 0) + 1);
      return { shared: must(rows).filter((x) => x.ready).map((x) => sharedView(x, n.get(x.id) ?? 0)) };
    }

    case 'audio_init': {
      const meta = cleanAudioInit(body);
      const stale = must(await raw.from('shared_audio').select('id,storage_path').eq('ready', false).lt('created_at', new Date(Date.now() - STALE_MS).toISOString()));
      for (const s of stale) { await storage(raw).remove([s.storage_path]); await raw.from('shared_audio').delete().eq('id', s.id); }
      const ready = must(await raw.from('shared_audio').select('id').eq('ready', true));
      if (ready.length >= MAX_SHARED) throw new HttpError(400, `Maksimal ${MAX_SHARED} suara contoh`);
      const id = randomUUID();
      const path = `shared/${id}.${meta.ext}`;
      must(await raw.from('shared_audio').insert({ id, name: meta.name, file_name: meta.file_name, ext: meta.ext, storage_path: path, size_bytes: meta.size_bytes, sha256: meta.sha256, duration_sec: meta.duration_sec, ready: false }));
      const up = must(await storage(raw).createSignedUploadUrl(path));
      return { id, upload_url: up.signedUrl };
    }

    case 'audio_confirm': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id suara tidak valid');
      const row = must(await raw.from('shared_audio').select('*').eq('id', body.id).maybeSingle());
      if (!row) throw new HttpError(404, 'Suara tidak ditemukan');
      if (row.ready) return { audio: sharedView(row) };
      const base = row.storage_path.slice(row.storage_path.lastIndexOf('/') + 1);
      const found = must(await storage(raw).list('shared', { search: base, limit: 5 }));
      const obj = found.find((o) => o.name === base);
      if (!obj) throw new HttpError(400, 'File belum sampai ke penyimpanan. Coba unggah lagi.');
      if (Number(obj.metadata?.size) !== Number(row.size_bytes)) {
        await storage(raw).remove([row.storage_path]);
        await raw.from('shared_audio').delete().eq('id', row.id);
        throw new HttpError(400, 'Ukuran file di penyimpanan tidak cocok. Unggah ulang.');
      }
      const done = must(await raw.from('shared_audio').update({ ready: true, updated_at: new Date().toISOString() }).eq('id', row.id).select().single());
      return { audio: sharedView(done) };
    }

    case 'audio_rename': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id suara tidak valid');
      const name = cleanText(String(body.name ?? ''), 60, 'Nama suara');
      if (!name) throw new HttpError(400, 'Nama suara wajib diisi');
      const row = must(await raw.from('shared_audio').update({ name, updated_at: new Date().toISOString() }).eq('id', body.id).select().maybeSingle());
      if (!row) throw new HttpError(404, 'Suara tidak ditemukan');
      return { audio: sharedView(row) };
    }

    case 'audio_delete': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id suara tidak valid');
      const row = must(await raw.from('shared_audio').select('*').eq('id', body.id).maybeSingle());
      if (!row) throw new HttpError(404, 'Suara tidak ditemukan');
      await storage(raw).remove([row.storage_path]);
      must(await raw.from('shared_audio').delete().eq('id', row.id)); // salinan di sekolah ikut terhapus, jadwal beralih ke nada bawaan
      return {};
    }

    case 'audio_preview': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id suara tidak valid');
      const row = must(await raw.from('shared_audio').select('storage_path').eq('id', body.id).maybeSingle());
      if (!row) throw new HttpError(404, 'Suara tidak ditemukan');
      return { url: must(await storage(raw).createSignedUrl(row.storage_path, 600)).signedUrl };
    }

    default:
      throw new HttpError(400, 'Operasi tidak dikenal');
  }
});
