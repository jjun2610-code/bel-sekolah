// Indonesia (WIB) = UTC+7 tanpa DST, jadi offset tetap sudah benar.
export const WIB_OFFSET_MS = 7 * 3600 * 1000;

/** Bagian waktu WIB dari sebuah Date: { date:'YYYY-MM-DD', hhmm:'HH:MM', wday:0-6, minuteOfDay } */
export function wibParts(date = new Date()) {
  const d = new Date(date.getTime() + WIB_OFFSET_MS);
  const iso = d.toISOString();
  const hh = d.getUTCHours();
  const mm = d.getUTCMinutes();
  return { date: iso.slice(0, 10), hhmm: iso.slice(11, 16), wday: d.getUTCDay(), minuteOfDay: hh * 60 + mm };
}

export function isDateStr(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/** Buang override untuk tanggal yang sudah lewat. */
export function pruneOverrides(overrides, todayStr) {
  const out = {};
  for (const [date, profile] of Object.entries(overrides || {})) {
    if (isDateStr(date) && date >= todayStr) out[date] = profile;
  }
  return out;
}

/** Profil yang berlaku pada tanggal/hari tertentu. */
export function resolveProfile(profileMap, overrides, dateStr, wday) {
  return overrides?.[dateStr] || profileMap?.[String(wday)] || 'reguler';
}
