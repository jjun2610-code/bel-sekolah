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
