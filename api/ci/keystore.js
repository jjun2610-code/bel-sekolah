import { createPublicKey, createVerify } from 'node:crypto';
import { api } from '../../lib/http.js';
import { HttpError, must } from '../../lib/errors.js';

const ISS = 'https://token.actions.githubusercontent.com';
const AUD = 'bel-sekolah-keystore';
const REPO = 'jjun2610-code/bel-sekolah';
const WORKFLOW = `${REPO}/.github/workflows/android.yml@refs/heads/main`;

let jwks; let jwksAt = 0;
async function getJwks() {
  if (jwks && Date.now() - jwksAt < 3600e3) return jwks;
  const r = await fetch(`${ISS}/.well-known/jwks`);
  if (!r.ok) throw new HttpError(502, 'Gagal mengambil kunci verifikasi GitHub');
  jwks = (await r.json()).keys;
  jwksAt = Date.now();
  return jwks;
}

/** Verifikasi token OIDC GitHub Actions (RS256). */
export async function verifyGithubOidc(token, nowMs = Date.now(), keys = null) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) throw new HttpError(401, 'Token tidak valid');
  let header; let claims;
  try {
    header = JSON.parse(Buffer.from(parts[0], 'base64url').toString());
    claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString());
  } catch {
    throw new HttpError(401, 'Token tidak valid');
  }
  if (header.alg !== 'RS256') throw new HttpError(401, 'Token tidak valid');
  const jwk = (keys ?? (await getJwks())).find((k) => k.kid === header.kid);
  if (!jwk) throw new HttpError(401, 'Token tidak valid');
  const v = createVerify('RSA-SHA256').update(`${parts[0]}.${parts[1]}`);
  if (!v.verify(createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(parts[2], 'base64url'))) throw new HttpError(401, 'Tanda tangan token salah');
  if (claims.iss !== ISS || claims.aud !== AUD) throw new HttpError(403, 'Token bukan untuk layanan ini');
  if (!(claims.exp * 1000 > nowMs) || claims.nbf * 1000 > nowMs + 60e3) throw new HttpError(401, 'Token kedaluwarsa');
  if (claims.repository !== REPO || claims.ref !== 'refs/heads/main') throw new HttpError(403, 'Hanya build resmi dari cabang main');
  if (!['push', 'workflow_dispatch'].includes(claims.event_name)) throw new HttpError(403, 'Jenis pemicu tidak diizinkan');
  if (claims.job_workflow_ref !== WORKFLOW) throw new HttpError(403, 'Workflow tidak dikenal');
  return claims;
}

// POST /api/ci/keystore { token, create? }  -> dipanggil GitHub Actions saat membangun APK.
// Kunci tanda tangan APK disimpan di Supabase (bukan di repo publik); hanya build resmi
// repo ini di cabang main yang bisa mengambilnya (diverifikasi lewat OIDC GitHub, tanpa rahasia tambahan).
// Pertama kali (belum ada kunci): build membuat kunci sendiri dan mengirimnya lewat `create`;
// kunci yang sudah ada TIDAK PERNAH ditimpa, supaya APK selalu bisa diperbarui tanpa uninstall.
export default api({ methods: ['POST'] }, async ({ body, raw }) => {
  await verifyGithubOidc(body.token);
  const get = async () => must(await raw.from('app_secrets').select('value').eq('name', 'android_keystore').maybeSingle());
  let row = await get();
  if (!row && body.create) {
    const c = body.create;
    const ok = ['keystore_b64', 'store_pass', 'key_pass', 'alias'].every((k) => typeof c[k] === 'string' && c[k].length > 0 && c[k].length < 20000);
    if (!ok) throw new HttpError(400, 'Data kunci tidak lengkap');
    // insert biasa: bila dua build berlomba, yang kedua gagal (kunci primer) dan memakai yang pertama
    await raw.from('app_secrets').insert({ name: 'android_keystore', value: { keystore_b64: c.keystore_b64, store_pass: c.store_pass, key_pass: c.key_pass, alias: c.alias } });
    row = await get();
  }
  if (!row) throw new HttpError(404, 'Kunci tanda tangan belum dibuat');
  return row.value;
});
