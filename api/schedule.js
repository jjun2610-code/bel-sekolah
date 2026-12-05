import { api } from '../lib/http.js';
import { HttpError, must } from '../lib/errors.js';
import { wibParts, pruneOverrides } from '../lib/time.js';
import { checkDate, checkProfile, cleanEntry, cleanProfileMap, isUuid } from '../lib/validate.js';
import { entryToClient } from '../lib/config.js';

const MAX_ENTRIES = 300;
const MAX_OVERRIDES = 60;

async function assertAudioReady(db, id) {
  const row = must(await db.from('audio_library').select('id').eq('id', id).eq('ready', true).maybeSingle());
  if (!row) throw new HttpError(400, 'Nada yang dipilih tidak ditemukan. Pilih ulang.');
}

// POST /api/schedule  { op, ... }
//   upsert        { entry: { id?, profile, label, time, days, enabled, audio_id, duration_sec } }
//   delete        { id }
//   copy_profile  { from, to, replace }
//   set_profile_map { map: { "0": "libur", ..., "6": "reguler" } }
//   set_override  { date: "YYYY-MM-DD", profile: "libur" | null }
//   set_settings  { volume?: 0-100, mode?: 'auto' | 'manual' }
//                 auto   = ESP32 membunyikan bel sesuai jadwal
//                 manual = jadwal dimatikan; bel hanya berbunyi dari tombol di aplikasi
//                 esp_output?: boolean  false = ESP32 diam (jadwal & perintah diabaikan), suara hanya dari laptop/HP
export default api({ methods: ['POST'], auth: 'admin' }, async ({ db, body }) => {
  switch (body.op) {
    case 'upsert': {
      const e = cleanEntry(body.entry);
      if (e.audio_id) await assertAudioReady(db, e.audio_id);
      const id = body.entry?.id;
      if (id) {
        if (!isUuid(id)) throw new HttpError(400, 'id jadwal tidak valid');
        const row = must(await db.from('bell_schedule').update(e).eq('id', id).select().maybeSingle());
        if (!row) throw new HttpError(404, 'Jadwal tidak ditemukan');
        return { entry: entryToClient(row) };
      }
      const { count } = await db.from('bell_schedule').select('id', { count: 'exact', head: true });
      if ((count ?? 0) >= MAX_ENTRIES) throw new HttpError(400, `Maksimal ${MAX_ENTRIES} jadwal`);
      const row = must(await db.from('bell_schedule').insert(e).select().single());
      return { entry: entryToClient(row) };
    }

    case 'delete': {
      if (!isUuid(body.id)) throw new HttpError(400, 'id jadwal tidak valid');
      must(await db.from('bell_schedule').delete().eq('id', body.id));
      return {};
    }

    case 'copy_profile': {
      const from = checkProfile(body.from);
      const to = checkProfile(body.to);
      if (from === to) throw new HttpError(400, 'Profil asal dan tujuan harus berbeda');
      const src = must(await db.from('bell_schedule').select('*').eq('profile', from));
      if (!src.length) throw new HttpError(400, 'Profil asal belum punya jadwal');
      if (body.replace) must(await db.from('bell_schedule').delete().eq('profile', to));
      const rows = src.map((r) => ({
        profile: to, label: r.label, time_hhmm: r.time_hhmm, days: r.days,
        enabled: r.enabled, audio_id: r.audio_id, duration_sec: r.duration_sec,
      }));
      must(await db.from('bell_schedule').insert(rows));
      return { copied: rows.length };
    }

    case 'set_profile_map': {
      const map = cleanProfileMap(body.map);
      must(await db.from('bell_config').update({ profile_map: map }).eq('id', 1));
      return { profile_map: map };
    }

    case 'set_override': {
      const date = checkDate(body.date);
      const today = wibParts().date;
      if (date < today) throw new HttpError(400, 'Tanggal sudah lewat');
      const cfg = must(await db.from('bell_config').select('overrides').eq('id', 1).single());
      const next = pruneOverrides(cfg.overrides, today);
      if (body.profile) next[date] = checkProfile(body.profile);
      else delete next[date];
      if (Object.keys(next).length > MAX_OVERRIDES) throw new HttpError(400, `Maksimal ${MAX_OVERRIDES} tanggal khusus`);
      must(await db.from('bell_config').update({ overrides: next }).eq('id', 1));
      return { overrides: next };
    }

    case 'set_settings': {
      const hasVol = body.volume !== undefined;
      const hasMode = body.mode !== undefined;
      const hasEsp = body.esp_output !== undefined;
      if (!hasVol && !hasMode && !hasEsp) throw new HttpError(400, 'Tidak ada pengaturan yang diubah');
      const next = {};
      if (hasVol) {
        const vol = Number(body.volume);
        if (!Number.isInteger(vol) || vol < 0 || vol > 100) throw new HttpError(400, 'Volume harus 0–100');
        next.volume = vol;
      }
      if (hasMode) {
        if (body.mode !== 'auto' && body.mode !== 'manual') throw new HttpError(400, 'Mode harus "auto" atau "manual"');
        next.mode = body.mode;
      }
      if (hasEsp) {
        if (typeof body.esp_output !== 'boolean') throw new HttpError(400, 'esp_output harus true atau false');
        next.esp_output = body.esp_output;
      }
      const cfg = must(await db.from('bell_config').select('settings').eq('id', 1).single());
      const settings = { ...cfg.settings, ...next };
      must(await db.from('bell_config').update({ settings }).eq('id', 1));
      return { settings };
    }

    default:
      throw new HttpError(400, 'Operasi tidak dikenal');
  }
});
