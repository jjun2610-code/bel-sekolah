// Supabase tiruan di memori: cukup untuk menguji handler API dengan logika yang sama
// seperti di produksi (filter, upsert, unique, FK set-null, trigger versi konfigurasi).
import { randomUUID } from 'node:crypto';

const now = () => new Date().toISOString();
let logId = 0;

const DEFAULT_SCHOOL = '00000000-0000-0000-0000-000000000001';
const DEFAULTS = {
  schools: () => ({ id: randomUUID(), city: '', pin_hash: null, device_key_hash: null, audio_quota_mb: 50, session_device: null, session_epoch: 0, session_seen_at: null, active: true, created_at: now(), updated_at: now() }),
  shared_audio: () => ({ id: randomUUID(), ready: false, duration_sec: null, created_at: now(), updated_at: now() }),
  audio_library: () => ({ id: randomUUID(), ready: false, track_no: null, replaces: null, shared_id: null, duration_sec: null, created_at: now(), updated_at: now() }),
  bell_schedule: () => ({ id: randomUUID(), label: '', days: [1, 2, 3, 4, 5, 6], enabled: true, audio_id: null, duration_sec: 10, created_at: now() }),
  manual_command: () => ({ command_id: randomUUID(), device_id: 'bel-utama', audio_id: null, status: 'pending', message: null, created_at: now(), expires_at: new Date(Date.now() + 60000).toISOString(), acked_at: null }),
  bell_log: () => ({ id: ++logId, ts: now(), device_id: null, source: 'system', ref: null, message: null }),
  device_audio: () => ({ error: null, progress: 0, updated_at: now() }),
  login_attempts: () => ({ fails: 0, locked_until: null }),
  device_status: () => ({ config_version: 0, last_config_at: null }),
};
const UNIQUE = { audio_library: [['school_id', 'track_no']], schools: [['slug'], ['device_key_hash']] };
const TENANT = ['bell_config', 'audio_library', 'bell_schedule', 'manual_command', 'device_audio', 'device_status', 'bell_log'];

export function createFakeDb() {
  const tables = {
    schools: [{ id: DEFAULT_SCHOOL, slug: 'sekolah-utama', name: 'Sekolah Saya', city: '', audio_quota_mb: 50, pin_hash: null, device_key_hash: null, active: true, created_at: now(), updated_at: now() }],
    bell_config: [{ school_id: DEFAULT_SCHOOL, version: 1, profile_map: { 0: 'libur', 1: 'reguler', 2: 'reguler', 3: 'reguler', 4: 'reguler', 5: 'jumat', 6: 'reguler' }, overrides: {}, settings: { volume: 80 }, admin_seen_at: null }],
    shared_audio: [], audio_library: [], bell_schedule: [], manual_command: [], device_audio: [], device_status: [], bell_log: [], login_attempts: [],
  };
  const objects = new Map(); // path -> size

  const bump = (sid) => { const c = tables.bell_config.find((x) => x.school_id === sid); if (c) c.version += 1; };
  const clone = (x) => JSON.parse(JSON.stringify(x));

  function violatesUnique(table, row, ignore) {
    for (const cols of UNIQUE[table] ?? []) {
      if (cols.some((c) => row[c] === null || row[c] === undefined)) continue;
      if (tables[table].some((r) => r !== ignore && cols.every((c) => r[c] === row[c]))) return true;
    }
    return false;
  }

  function afterChange(table, before, after) {
    if (table === 'bell_schedule') bump((after ?? before).school_id);
    if (table === 'audio_library' && ((before?.ready) || (after?.ready))) bump((after ?? before).school_id);
    if (table === 'schools' && !before && after) tables.bell_config.push({ school_id: after.id, version: 1, profile_map: { 0: 'libur', 1: 'reguler', 2: 'reguler', 3: 'reguler', 4: 'reguler', 5: 'jumat', 6: 'reguler' }, overrides: {}, settings: { volume: 80 }, admin_seen_at: null });
    if (table === 'bell_config' && before && after &&
        JSON.stringify([before.profile_map, before.overrides, before.settings]) !== JSON.stringify([after.profile_map, after.overrides, after.settings])) {
      after.version = before.version + 1;
    }
  }

  class Q {
    constructor(table) { this.table = table; this.op = 'select'; this.filters = []; this.ord = null; this.lim = null; this.mode = 'many'; this.opts = {}; }
    select(_cols, opts = {}) { this.opts = opts; this.wantRows = true; return this; }
    insert(rows) { this.op = 'insert'; this.payload = Array.isArray(rows) ? rows : [rows]; return this; }
    update(p) { this.op = 'update'; this.payload = p; return this; }
    delete() { this.op = 'delete'; return this; }
    upsert(rows, o = {}) { this.op = 'upsert'; this.payload = Array.isArray(rows) ? rows : [rows]; this.onConflict = (o.onConflict || '').split(',').map((s) => s.trim()).filter(Boolean); return this; }
    eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
    in(c, vs) { this.filters.push((r) => vs.includes(r[c])); return this; }
    gt(c, v) { this.filters.push((r) => r[c] > v); return this; }
    lt(c, v) { this.filters.push((r) => r[c] < v); return this; }
    not(c, _op, v) { this.filters.push((r) => r[c] !== v); return this; }
    order(c, o = {}) { this.ord = [c, o.ascending !== false]; return this; }
    limit(n) { this.lim = n; return this; }
    single() { this.mode = 'single'; return this; }
    maybeSingle() { this.mode = 'maybe'; return this; }
    then(res, rej) { return Promise.resolve(this.run()).then(res, rej); }

    run() {
      const t = tables[this.table];
      const match = (r) => this.filters.every((f) => f(r));
      let out = [];
      let error = null;

      if (this.op === 'select') {
        out = t.filter(match);
      } else if (this.op === 'insert') {
        for (const p of this.payload) {
          const row = { ...(DEFAULTS[this.table]?.() ?? {}), ...clone(p) };
          if (violatesUnique(this.table, row)) { error = { code: '23505', message: 'duplicate key' }; break; }
          t.push(row); out.push(row); afterChange(this.table, null, row);
        }
      } else if (this.op === 'update') {
        for (const row of t.filter(match)) {
          const next = { ...row, ...clone(this.payload) };
          if (violatesUnique(this.table, next, row)) { error = { code: '23505', message: 'duplicate key' }; break; }
          const before = { ...row };
          Object.assign(row, next);
          afterChange(this.table, before, row);
          out.push(row);
        }
      } else if (this.op === 'upsert') {
        for (const p of this.payload) {
          const ex = t.find((r) => this.onConflict.every((c) => r[c] === p[c]));
          if (ex) { Object.assign(ex, clone(p)); out.push(ex); }
          else {
            if (this.table === 'device_audio' && !tables.audio_library.some((a) => a.id === p.audio_id && a.school_id === p.school_id)) { error = { code: '23503', message: 'FK violation' }; break; }
            const row = { ...(DEFAULTS[this.table]?.() ?? {}), ...clone(p) }; t.push(row); out.push(row);
          }
        }
      } else if (this.op === 'delete') {
        const gone = t.filter(match);
        tables[this.table] = t.filter((r) => !gone.includes(r));
        for (const g of gone) {
          if (this.table === 'audio_library') {
            tables.bell_schedule.forEach((s) => { if (s.audio_id === g.id && s.school_id === g.school_id) s.audio_id = null; });
            tables.manual_command.forEach((s) => { if (s.audio_id === g.id && s.school_id === g.school_id) s.audio_id = null; });
            tables.device_audio = tables.device_audio.filter((d) => !(d.audio_id === g.id && d.school_id === g.school_id));
          }
          if (this.table === 'shared_audio') {
            const kids = tables.audio_library.filter((a) => a.shared_id === g.id);
            tables.audio_library = tables.audio_library.filter((a) => a.shared_id !== g.id);
            for (const k of kids) {
              tables.bell_schedule.forEach((s) => { if (s.audio_id === k.id) s.audio_id = null; });
              tables.device_audio = tables.device_audio.filter((d) => d.audio_id !== k.id);
              afterChange('audio_library', k, null);
            }
          }
          if (this.table === 'schools') for (const tt of TENANT) tables[tt] = tables[tt].filter((r) => r.school_id !== g.id);
          afterChange(this.table, g, null);
        }
        out = gone;
      }

      if (this.ord) { const [c, asc] = this.ord; out = [...out].sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); }
      if (this.lim !== null) out = out.slice(0, this.lim);
      if (error) return { data: null, error };
      if (this.opts.head) return { data: null, error: null, count: out.length };
      if (this.op !== 'select' && !this.wantRows) return { data: null, error: null };
      out = clone(out);
      if (this.mode === 'single') return out.length === 1 ? { data: out[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
      if (this.mode === 'maybe') return { data: out[0] ?? null, error: null };
      return { data: out, error: null, count: out.length };
    }
  }

  const bucket = {
    async createSignedUploadUrl(path) { return { data: { signedUrl: `https://fake.supabase.co/upload/${path}?token=t`, token: 't', path }, error: null }; },
    async createSignedUrl(path, ttl) { return { data: { signedUrl: `https://fake.supabase.co/dl/${path}?ttl=${ttl}` }, error: null }; },
    async createSignedUrls(paths, ttl) { return { data: paths.map((p) => ({ path: p, signedUrl: `https://fake.supabase.co/dl/${p}?ttl=${ttl}`, error: null })), error: null }; },
    async list(dir, { search = '' } = {}) {
      const rows = [...objects].map(([p, size]) => { const i = p.lastIndexOf('/'); return { dir: i < 0 ? '' : p.slice(0, i), name: p.slice(i + 1), size }; });
      return { data: rows.filter((r) => r.dir === dir && r.name.includes(search)).map((r) => ({ name: r.name, metadata: { size: r.size } })), error: null };
    },
    async remove(paths) { paths.forEach((p) => objects.delete(p)); return { data: [], error: null }; },
  };

  return {
    from: (t) => new Q(t),
    storage: { from: () => bucket },
    // pembantu pengujian
    tables, objects,
    simulateUpload(path, size) { objects.set(path, size); },
  };
}
