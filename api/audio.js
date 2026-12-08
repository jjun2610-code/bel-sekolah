import { randomUUID } from 'node:crypto';
import { api } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { storage } from '../lib/db.js';
import { schoolFolder } from '../lib/db.js';
import { MAX_TRACKS, cleanAudioInit, cleanText, isUuid, pickTrackNo } from '../lib/validate.js';
import { audioToClient, latestDevice } from '../lib/config.js';

const RESERVE_BYTES = 64 * 1024; // sisakan ruang di memori ESP32
const STALE_MS = 60 * 60 * 1000; // unggahan yang tak pernah dikonfirmasi dibersihkan setelah 1 jam
const mb = (n) => (n / 1024 / 1024).toFixed(1);

async function getAudio(db, id) {
  if (!isUuid(id)) throw new HttpError(400, 'id audio tidak valid');
  const row = must(await db.from('audio_library').select('*').eq('id', id).maybeSingle());
  if (!row) throw new HttpError(404, 'Audio tidak ditemukan');
  return row;
}

/** Suara unggahan sekolah disimpan di HP sekolah, bukan di server (storage_path hanya penanda 'phone:<id>'). */
export const onPhone = (row) => !row.shared_id && String(row.storage_path).startsWith('phone:');
const hasServerFile = (row) => !row.shared_id && !onPhone(row);

async function discard(db, row) {
  if (hasServerFile(row)) await storage(db).remove([row.storage_path]); // suara contoh dipakai bersama & file di HP: bukan urusan server
  await db.from('audio_library').delete().eq('id', row.id);
}

/** Beri nomor track kosong terkecil (ulangi bila bentrok dengan unggahan lain). */
async function assignTrack(db, id, preferred) {
  for (let attempt = 0; attempt < 4; attempt++) {
    let n = preferred;
    if (!n) {
      const used = must(await db.from('audio_library').select('track_no').not('track_no', 'is', null));
      n = pickTrackNo(used.map((r) => r.track_no));
      if (!n) throw new HttpError(400, `Semua ${MAX_TRACKS} nomor track sudah terpakai. Hapus nada yang tidak dipakai.`);
    }
    const { data, error } = await db
      .from('audio_library')
      .update({ ready: true, track_no: n, updated_at: new Date().toISOString() })
      .eq('id', id)
      .select()
      .single();
    if (!error) return data;
    if (error.code !== '23505') throw new HttpError(500, `Kesalahan database: ${error.message}`);
    preferred = null; // bentrok -> cari nomor lain
  }
  throw new HttpError(500, 'Gagal memberi nomor track. Coba lagi.');
}

const MB = 1024 * 1024;

/** Pastikan file muat di memori ESP32 (berdasarkan laporan terakhir perangkat). */
async function checkEspCapacity(db, ready, sizeBytes, replaced) {
  const dev = await latestDevice(db);
  const total = Number(dev?.storage_total || 0);
  if (total > 0) {
    const used = ready.reduce((s, r) => s + Number(r.size_bytes), 0) - (replaced ? Number(replaced.size_bytes) : 0);
    const free = total - used - RESERVE_BYTES;
    if (sizeBytes > free) {
      throw new HttpError(400, `Memori ESP32 tidak cukup: sisa sekitar ${mb(Math.max(free, 0))} MB, file ini ${mb(sizeBytes)} MB. Hapus nada lain atau pasang kartu microSD.`);
    }
  }
}

// POST /api/audio  { op, ... }
//   phone_register { host, port, key }       -> alamat HP di Wi-Fi sekolah, tempat ESP32 mengambil file suara
//   shared_list                              -> daftar suara contoh dari admin (dipakai semua sekolah)
//   shared_preview { id }                    -> { url } pratinjau suara contoh
//   shared_add     { id }                    -> salin suara contoh ke pustaka sekolah (file tidak digandakan)
//   init     { file_name, size, sha256, name?, duration_sec?, replace_id? } -> { id, upload_url }
//   confirm  { id }                          setelah browser selesai mengunggah ke upload_url
//   rename   { id, name }
//   delete   { id }
//   preview  { id }                          -> { url } (berlaku 10 menit)
export default api({ methods: ['POST'], auth: 'admin' }, async ({ db, raw, school, body }) => {
  switch (body.op) {
    case 'shared_list': {
      const rows = must(await raw.from('shared_audio').select('id,name,ext,size_bytes,duration_sec').eq('ready', true).order('created_at'));
      const mine = must(await db.from('audio_library').select('shared_id').not('shared_id', 'is', null));
      const added = new Set(mine.map((m) => m.shared_id));
      return { shared: rows.map((x) => ({ id: x.id, name: x.name, ext: x.ext, size_bytes: Number(x.size_bytes), duration_sec: x.duration_sec === null ? null : Number(x.duration_sec), added: added.has(x.id) })) };
    }

    case 'shared_preview': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id suara tidak valid');
      const x = must(await raw.from('shared_audio').select('storage_path').eq('id', body.id).eq('ready', true).maybeSingle());
      if (!x) throw new HttpError(404, 'Suara contoh tidak ditemukan');
      return { url: must(await storage(raw).createSignedUrl(x.storage_path, 600)).signedUrl };
    }

    case 'shared_add': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id suara tidak valid');
      const sh = must(await raw.from('shared_audio').select('*').eq('id', body.id).eq('ready', true).maybeSingle());
      if (!sh) throw new HttpError(404, 'Suara contoh tidak ditemukan');
      const have = must(await db.from('audio_library').select('*').eq('shared_id', sh.id).maybeSingle());
      if (have) return { audio: audioToClient(have) };
      const ready = must(await db.from('audio_library').select('id,size_bytes').eq('ready', true));
      if (ready.length >= MAX_TRACKS) throw new HttpError(400, `Maksimal ${MAX_TRACKS} nada`);
      await checkEspCapacity(db, ready, Number(sh.size_bytes), null);
      const id = randomUUID();
      must(await db.from('audio_library').insert({
        id, name: sh.name, file_name: sh.file_name, ext: sh.ext, storage_path: sh.storage_path,
        size_bytes: sh.size_bytes, sha256: sh.sha256, duration_sec: sh.duration_sec, ready: false, shared_id: sh.id,
      }));
      let done;
      try { done = await assignTrack(db, id, null); } catch (e) { await db.from('audio_library').delete().eq('id', id); throw e; }
      await db.from('bell_log').insert({ source: 'audio', event: 'uploaded', message: `Suara contoh "${done.name}" ditambahkan (track ${done.track_no})`, ref: done.id });
      return { audio: audioToClient(done) };
    }

    case 'phone_register': {
      const host = String(body.host ?? ''); const port = Number(body.port); const key = String(body.key ?? '');
      const priv = /^(10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})$/.test(host) && host.split('.').every((p) => Number(p) <= 255);
      if (!priv) throw new HttpError(400, 'Alamat HP harus alamat jaringan lokal (Wi-Fi sekolah)');
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new HttpError(400, 'Port tidak valid');
      if (!/^[0-9a-f]{16,64}$/i.test(key)) throw new HttpError(400, 'Kunci tidak valid');
      const cfg = must(await db.from('bell_config').select('settings').single());
      const cur = cfg.settings?.phone;
      if (!cur || cur.host !== host || cur.port !== port || cur.key !== key) {
        must(await db.from('bell_config').update({ settings: { ...(cfg.settings || {}), phone: { host, port, key } } }));
      }
      return { changed: !cur || cur.host !== host || cur.port !== port || cur.key !== key };
    }

    case 'init': {
      const meta = cleanAudioInit(body);

      // bersihkan unggahan menggantung
      const stale = must(
        await db.from('audio_library').select('id,storage_path,shared_id').eq('ready', false).lt('created_at', new Date(Date.now() - STALE_MS).toISOString()),
      );
      for (const s of stale) await discard(db, s);

      const ready = must(await db.from('audio_library').select('id,size_bytes,shared_id').eq('ready', true));
      let replaced = null;
      if (meta.replace_id) {
        replaced = ready.find((r) => r.id === meta.replace_id);
        if (!replaced) throw new HttpError(404, 'Audio yang mau diganti tidak ditemukan');
        if (replaced.shared_id) throw new HttpError(400, 'Suara contoh tidak bisa diganti filenya. Hapus lalu unggah suara sendiri.');
      } else if (ready.length >= MAX_TRACKS) {
        throw new HttpError(400, `Maksimal ${MAX_TRACKS} nada`);
      }

      await checkEspCapacity(db, ready, meta.size_bytes, replaced);

      const id = randomUUID();
      const path = `phone:${id}`; // file disimpan di HP sekolah; server hanya mencatat nama, ukuran, checksum
      must(
        await db.from('audio_library').insert({
          id, name: meta.name, file_name: meta.file_name, ext: meta.ext, storage_path: path,
          size_bytes: meta.size_bytes, sha256: meta.sha256, duration_sec: meta.duration_sec,
          ready: false, replaces: meta.replace_id,
        }),
      );
      return { id, on_phone: true };
    }

    case 'confirm': {
      const row = await getAudio(db, body.id);
      if (row.ready) return { audio: audioToClient(row) }; // sudah dikonfirmasi (idempoten)

      if (hasServerFile(row)) {  // berkas lama di storage (sebelum suara disimpan di HP)
        const cut = row.storage_path.lastIndexOf('/');
        const dir = cut < 0 ? '' : row.storage_path.slice(0, cut);
        const base = row.storage_path.slice(cut + 1);
        const found = must(await storage(db).list(dir, { search: base, limit: 5 }));
        const obj = found.find((o) => o.name === base);
        if (!obj) throw new HttpError(400, 'File belum sampai ke penyimpanan. Coba unggah lagi.');
        if (Number(obj.metadata?.size) !== Number(row.size_bytes)) {
          await discard(db, row);
          throw new HttpError(400, 'Ukuran file di penyimpanan tidak cocok. Unggah ulang.');
        }
      }

      let preferred = null;
      if (row.replaces) {
        const old = must(await db.from('audio_library').select('*').eq('id', row.replaces).maybeSingle());
        if (old) {
          // pindahkan referensi jadwal ke file baru, lalu hapus yang lama; nomor track dipertahankan
          must(await db.from('bell_schedule').update({ audio_id: row.id }).eq('audio_id', old.id));
          must(await db.from('audio_library').delete().eq('id', old.id));
          if (hasServerFile(old)) await storage(db).remove([old.storage_path]);
          preferred = old.track_no;
        }
      }
      const done = await assignTrack(db, row.id, preferred);
      await db.from('bell_log').insert({ source: 'audio', event: 'uploaded', message: `Nada "${done.name}" diunggah (track ${done.track_no})`, ref: done.id });
      return { audio: audioToClient(done) };
    }

    case 'rename': {
      const row = await getAudio(db, body.id);
      const name = cleanText(String(body.name ?? ''), 60, 'Nama nada');
      if (!name) throw new HttpError(400, 'Nama nada wajib diisi');
      const done = must(await db.from('audio_library').update({ name, updated_at: new Date().toISOString() }).eq('id', row.id).select().single());
      return { audio: audioToClient(done) };
    }

    case 'delete': {
      const row = await getAudio(db, body.id);
      if (hasServerFile(row)) await storage(db).remove([row.storage_path]); // suara contoh: milik platform; suara sekolah: ada di HP
      must(await db.from('audio_library').delete().eq('id', row.id)); // jadwal terkait -> nada bawaan
      await db.from('bell_log').insert({ source: 'audio', event: 'deleted', message: `Nada "${row.name}" dihapus`, ref: row.id });
      return {};
    }

    case 'preview': {
      const row = await getAudio(db, body.id);
      if (onPhone(row)) throw new HttpError(400, 'Suara ini tersimpan di HP sekolah. Putar lewat Aplikasi HP.');
      const res = must(await storage(db).createSignedUrl(row.storage_path, 600));
      return { url: res.signedUrl };
    }

    default:
      throw new HttpError(400, 'Operasi tidak dikenal');
  }
});
