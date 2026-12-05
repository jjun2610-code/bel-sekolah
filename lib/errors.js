export class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

/** Lempar HttpError 500 jika query Supabase gagal; kembalikan data jika sukses. */
export function must({ data, error }, fallback = 'Kesalahan database') {
  if (error) {
    console.error('[db]', error.code, error.message);
    throw new HttpError(500, `${fallback}: ${error.message}`);
  }
  return data;
}
