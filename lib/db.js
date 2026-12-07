import { HttpError } from './errors.js';

export const BUCKET = 'audio';
let client; // dipakai ulang selama instance serverless hangat
let override; // untuk pengujian

export function setDbForTests(fake) {
  override = fake;
}

export async function getDb() {
  if (override) return override;
  if (client) return client;
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new HttpError(500, 'SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY belum diatur di Vercel');
  const { createClient } = await import('@supabase/supabase-js');
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

export const storage = (db) => db.storage.from(BUCKET);

/** Folder file audio sebuah sekolah di Storage. */
export const schoolFolder = (schoolId) => schoolId;

const withSchool = (sid) => (r) => ({ ...r, school_id: sid });
const noSchool = ({ school_id, ...rest }) => rest; // eslint-disable-line no-unused-vars

/**
 * Lapisan db terisolasi: SEMUA query otomatis dibatasi school_id sekolah yang login.
 *  - select/update/delete  -> .eq('school_id', id)
 *  - insert/upsert         -> school_id diisi paksa (nilai dari klien ditimpa)
 *  - update                -> school_id tidak bisa diubah
 * Handler tidak pernah memegang klien mentah, jadi tidak mungkin lupa menyaring.
 */
export function scopedDb(db, schoolId) {
  if (!schoolId) throw new Error('scopedDb butuh schoolId');
  const table = (t) => {
    const b = () => db.from(t);
    return {
      select: (...a) => b().select(...a).eq('school_id', schoolId),
      insert: (rows, o) => b().insert(Array.isArray(rows) ? rows.map(withSchool(schoolId)) : withSchool(schoolId)(rows), o),
      update: (v) => b().update(noSchool(v)).eq('school_id', schoolId),
      delete: () => b().delete().eq('school_id', schoolId),
      upsert: (rows, o = {}) => {
        const cols = String(o.onConflict || '').split(',').map((s) => s.trim()).filter(Boolean);
        if (!cols.includes('school_id')) cols.unshift('school_id');
        return b().upsert(Array.isArray(rows) ? rows.map(withSchool(schoolId)) : withSchool(schoolId)(rows), { ...o, onConflict: cols.join(',') });
      },
    };
  };
  return { from: table, storage: db.storage, schoolId };
}
