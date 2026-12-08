// Bel Sekolah — aplikasi admin (PWA). Tanpa framework, tanpa build step.
const $ = (s, r = document) => r.querySelector(s);
const view = $('#view');
const sheet = $('#sheet');
const previewEl = $('#preview');

const DAY = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
const DAY_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const PROFILES = [['reguler', 'Reguler'], ['jumat', 'Jumat'], ['ujian', 'Ujian'], ['libur', 'Libur']];
const PROFILE_NAME = Object.fromEntries(PROFILES);
const DURATION_PRESETS = [[5, '5 dtk'], [10, '10 dtk'], [30, '30 dtk'], [60, '1 mnt'], [0, 'Sekali']];

const S = { shared: null, sharedLoading: false,
  token: null,
  role: null, // 'school' | 'platform'
  school: null,
  appVer: null,
  upd: null,
  tab: 'bel',
  data: null,
  offline: false,
  profileTab: 'reguler',
  ui: { track: '', duration: 10, ringing: false },
  upload: null, // { name, pct, stage }
  previewing: null,
  fastUntil: 0,
  sig: '',
};

/* ---------------------------------------------------------------- util */
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const store = {
  get: (k) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch { /* diabaikan */ } },
  del: (k) => { try { localStorage.removeItem(k); } catch { /* diabaikan */ } },
};

const ICON = {
  bell: '<path d="M6 17h12l-1.5-2V10a4.5 4.5 0 0 0-9 0v5L6 17Z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  music: '<path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/>',
  chip: '<rect x="7" y="7" width="10" height="10" rx="1.5"/><path d="M10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  pause: '<path d="M8 5v14M16 5v14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16v4Z"/>',
  trash: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  up: '<path d="M12 16V5M7 10l5-5 5 5M5 20h14"/>',
  swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  copy: '<rect x="8" y="8" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  school: '<path d="M3 10 12 5l9 5-9 5-9-5Z"/><path d="M7 12.5V17c0 1 2.2 2 5 2s5-1 5-2v-4.5"/>',
  logout: '<path d="M14 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 8l-4 4 4 4M6 12h10"/>',
  key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l8-8M16 7l3 3"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2"/><path d="M11 18h2"/>',
};
const ic = (name, cls = '') => `<svg class="i ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind ? 'toast--' + kind : ''}`;
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'bad' ? 5500 : 3000);
}

function fmtBytes(n) {
  if (n === null || n === undefined) return '–';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}
function fmtDur(sec) {
  if (sec === null || sec === undefined) return '';
  const s = Math.round(sec);
  return s >= 60 ? `${Math.floor(s / 60)}:${pad(s % 60)}` : `${s} dtk`;
}
function fmtDurationSetting(d) { return d === 0 ? 'Sekali putar' : d >= 60 && d % 60 === 0 ? `${d / 60} menit` : `${d} detik`; }

/** Waktu WIB saat ini, dari jam HP (cukup akurat untuk tampilan). */
function wibNow() {
  const d = new Date(Date.now() + 7 * 3600e3);
  return { date: d.toISOString().slice(0, 10), wday: d.getUTCDay(), min: d.getUTCHours() * 60 + d.getUTCMinutes(), sec: d.getUTCSeconds(), hhmm: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
}
function ago(iso) {
  if (!iso) return 'belum pernah';
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 10) return 'baru saja';
  if (s < 60) return `${s} detik lalu`;
  if (s < 3600) return `${Math.floor(s / 60)} menit lalu`;
  if (s < 86400) return `${Math.floor(s / 3600)} jam lalu`;
  return `${Math.floor(s / 86400)} hari lalu`;
}
function fmtClock(iso) {
  const d = new Date(new Date(iso).getTime() + 7 * 3600e3);
  const today = wibNow().date;
  const date = d.toISOString().slice(0, 10);
  const t = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
  return date === today ? t : `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)} ${t}`;
}
function fmtDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const wd = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DAY[wd]}, ${d}/${m}/${y}`;
}
function sha256Hex(buf) {
  return crypto.subtle.digest('SHA-256', buf).then((h) => [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join(''));
}

/* ---------------------------------------------------------------- API */
async function api(path, { method = 'POST', body } = {}) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: `Bearer ${S.token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('Tidak ada koneksi internet.');
  }
  let json = null;
  try { json = await res.json(); } catch { /* bukan JSON */ }
  if (res.status === 401 && S.token && path !== '/api/login') { logout(true); throw new Error('Sesi berakhir. Masukkan PIN lagi.'); }
  if (!res.ok || !json?.ok) throw new Error(json?.error || `Server membalas ${res.status}`);
  return json;
}

/* ---------------------------------------------------------------- login */
function showLogin(msg) {
  $('#app').hidden = true;
  $('#login').hidden = false;
  document.body.classList.remove('is-platform');
  const err = $('#loginError');
  err.hidden = !msg; err.textContent = msg || '';
  $('#school').value = store.get('bel_school') || 'sekolah-utama';
  $('#pin').value = '';
  setTimeout(() => $(store.get('bel_school') ? '#pin' : '#school').focus(), 50);
}
/** Id perangkat: tetap sama selama aplikasi/browser tidak dihapus datanya. Dipakai aturan "satu akun satu perangkat". */
function devId() {
  try { if (window.BelNative && typeof window.BelNative.deviceId === 'function') return window.BelNative.deviceId(); } catch {}
  let d = store.get('bel_dev');
  if (!d || !/^[A-Za-z0-9_-]{8,64}$/.test(d)) { d = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^A-Za-z0-9_-]/g, ''); store.set('bel_dev', d); }
  return d;
}
function logout(expired = false) {
  // lepaskan sesi di server supaya akun bisa dipakai perangkat lain (gagal pun tidak masalah)
  if (!expired && S.token && S.role === 'school') { try { fetch('/api/school', { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', authorization: `Bearer ${S.token}` }, body: JSON.stringify({ op: 'logout' }) }).catch(() => {}); } catch {} }
  store.del('bel_token');
  try { window.BelNative?.logout(); } catch {}
  S.token = null; S.data = null; S.sig = ''; S.role = null; S.school = null; local.on = false; store.set('bel_local', '0');
  previewEl.pause(); stopLocal();
  showLogin(expired ? 'Sesi berakhir. Masukkan PIN lagi.' : '');
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = e.submitter; btn.disabled = true;
  try {
    const slug = $('#school').value.trim().toLowerCase();
    const r = await api('/api/login', { body: { school: slug, pin: $('#pin').value, device: devId() } });
    S.token = r.token; store.set('bel_token', r.token); store.set('bel_school', slug);
    S.role = r.role; S.school = r.school; store.set('bel_role', r.role);
    if (r.role === 'school' && NAT) { try { typeof NAT.version === 'function' ? NAT.login(slug, $('#pin').value) : NAT.login($('#pin').value); } catch {} }
    await enterApp();
  } catch (err) {
    const el = $('#loginError'); el.hidden = false; el.textContent = err.message; $('#pin').select();
  } finally { btn.disabled = false; }
});

async function enterApp() {
  try { if (NAT && S.token && S.role !== 'platform') NAT.setToken(S.token); } catch {}
  $('#login').hidden = true;
  $('#app').hidden = false;
  const plat = S.role === 'platform';
  document.body.classList.toggle('is-platform', plat);
  $('#platformOut').hidden = !plat;
  S.tab = plat ? 'sekolah' : (TABS.some((x) => x[0] === store.get('bel_tab')) ? store.get('bel_tab') : 'bel');
  renderHeader();
  renderTabs();
  loadAppVersion();
  await refresh(true);
  schedulePoll();
}

/* ---------------------------------------------------------------- data */
async function refresh(force = false) {
  if (!S.token) return;
  if (S.role === 'platform') {
    try {
      const [d, sh] = await Promise.all([api('/api/platform', { body: { op: 'list' } }), api('/api/platform', { body: { op: 'audio_list' } })]);
      d.shared = sh.shared;
      S.offline = false; S.data = d;
      const sig = JSON.stringify(d);
      const typing = view.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
      if ((force || sig !== S.sig) && !typing && !sheet.open) { S.sig = sig; render(); }
      renderBanner();
    } catch (err) { if (S.token) { S.offline = true; renderBanner(err.message); } }
    return;
  }
  try {
    const d = await api('/api/state?logs=50', { method: 'GET' });
    if (d.school) { S.school = d.school; renderHeader(); }
    S.offline = false;
    S.data = d;
    if (NAT) { const nv = `${d.config?.version}|${d.audio?.length}`; if (nv !== S.natVer) { S.natVer = nv; try { NAT.sync(); } catch {} } }
    const { server_time, ...rest } = d;
    const dev = rest.device ? { ...rest.device, uptime_s: 0 } : null; // detak uptime tidak perlu render ulang
    const sig = JSON.stringify({ ...rest, device: dev });
    const typing = view.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName);
    if ((force || sig !== S.sig) && !(typing && !force) && !sheet.open) { S.sig = sig; render(); }
    else if (sig !== S.sig) S.sig = sig;
    renderPill(); renderBanner();
  } catch (err) {
    if (!S.token) return;
    S.offline = true;
    renderBanner(err.message);
  }
}
let pollTimer;
function schedulePoll() {
  clearTimeout(pollTimer);
  const fast = Date.now() < S.fastUntil;
  pollTimer = setTimeout(async () => { if (!document.hidden) await refresh(); schedulePoll(); }, fast ? 1500 : 6000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.token) { refresh(); schedulePoll(); } });
setInterval(tickNext, 15000);

function renderBanner(offlineMsg) {
  const b = $('#banner');
  const d = S.data?.device;
  if (S.role === 'platform' && !S.offline) { b.hidden = true; return; }
  if (S.offline) { b.hidden = false; b.className = 'banner banner--bad'; b.textContent = `${offlineMsg || 'Tidak ada koneksi.'} Data yang tampil mungkin belum terbaru.`; return; }
  if (!d) { b.hidden = false; b.className = 'banner'; b.textContent = 'ESP32 belum pernah terhubung. Nyalakan modul bel dan pastikan Wi-Fi sekolah tersedia.'; return; }
  if (!d.online) { b.hidden = false; b.className = 'banner banner--bad'; b.textContent = `ESP32 offline sejak ${ago(d.last_seen)}. Jadwal tetap berjalan dari memori modul, tetapi bel manual tidak bisa dikirim.`; return; }
  b.hidden = true;
}
function renderPill() {
  const d = S.data?.device;
  const p = $('#devicePill');
  const on = d?.online;
  p.innerHTML = `<span class="dot ${on ? 'dot--on' : d ? 'dot--off' : ''}"></span>${on ? 'ESP32 online' : d ? 'ESP32 offline' : 'Belum terhubung'}`;
}

/* ---------------------------------------------------------------- navigasi */
const TABS = [['bel', 'Bel', 'bell'], ['jadwal', 'Jadwal', 'cal'], ['suara', 'Suara', 'music'], ['status', 'Status', 'chip'], ['setelan', 'Setelan', 'gear']];
const PLATFORM_TABS = [['sekolah', 'Sekolah', 'school']];
function renderTabs() {
  const list = S.role === 'platform' ? PLATFORM_TABS : TABS;
  const nav = $('#tabs');
  nav.style.setProperty('--tab-count', list.length);
  nav.innerHTML = list.map(([id, label, icon]) => `<button type="button" data-action="tab" data-tab="${id}"${S.tab === id ? ' aria-current="page"' : ''}>${ic(icon)}<span>${label}</span></button>`).join('');
}
function renderHeader() {
  $('#schoolTitle').textContent = S.role === 'platform' ? 'Admin Bel Sekolah' : S.school?.name || 'Bel Sekolah';
  const sub = $('#schoolSub');
  const t = S.role === 'platform' ? 'Kelola semua sekolah' : [S.school?.city, S.school?.slug].filter(Boolean).join(' · ');
  sub.hidden = !t; sub.textContent = t;
  document.title = S.role === 'platform' ? 'Admin Bel Sekolah' : S.school?.name ? `${S.school.name} · Bel Sekolah` : 'Bel Sekolah';
  $('#appBtn').hidden = Boolean(NAT) || S.role === 'platform' || /iphone|ipad|ipod/i.test(navigator.userAgent);
}
function setTab(t) {
  if (!(S.role === 'platform' ? PLATFORM_TABS : TABS).some((x) => x[0] === t)) return;
  S.tab = t; store.set('bel_tab', t); renderTabs(); render(); window.scrollTo(0, 0); view.focus({ preventScroll: true });
}

/* ---------------------------------------------------------------- bel berikutnya */
function profileFor(date, wday) {
  const c = S.data?.config;
  return c?.overrides?.[date] || c?.profile_map?.[String(wday)] || 'reguler';
}
function nextBell() {
  if (!S.data) return null;
  const now = wibNow();
  for (let add = 0; add < 8; add++) {
    const t = new Date(Date.now() + 7 * 3600e3 + add * 86400e3);
    const date = t.toISOString().slice(0, 10);
    const wday = t.getUTCDay();
    const profile = profileFor(date, wday);
    const items = S.data.schedule
      .filter((e) => e.profile === profile && e.enabled && e.days.includes(wday))
      .map((e) => ({ e, m: Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3)) }))
      .filter((x) => add > 0 || x.m > now.min || (x.m === now.min && false))
      .sort((a, b) => a.m - b.m);
    if (items.length) return { ...items[0], add, profile, wday, until: add * 1440 + items[0].m - now.min };
  }
  return null;
}
function untilText(mins) {
  if (mins <= 0) return 'sebentar lagi';
  if (mins < 60) return `${mins} menit lagi`;
  if (mins < 1440) { const h = Math.floor(mins / 60), m = mins % 60; return `${h} jam${m ? ` ${m} menit` : ''} lagi`; }
  return null;
}
function nextHTML() {
  const n = nextBell();
  if (!n) return `<p class="next__none">Tidak ada bel terjadwal dalam 7 hari ke depan.</p><p class="next__meta muted">Tambahkan jadwal di tab Jadwal.</p>`;
  const when = n.add === 0 ? untilText(n.until) : n.add === 1 ? 'besok' : DAY[n.wday];
  const track = n.e.audio_id ? S.data.audio.find((a) => a.id === n.e.audio_id)?.name : null;
  return `<div class="next__time num">${esc(n.e.time)}</div>
    <p class="next__meta"><b>${esc(n.e.label || 'Bel')}</b> · ${esc(when)}</p>
    <p class="next__meta muted">Profil ${esc(PROFILE_NAME[n.profile])} · ${esc(track || 'Nada bawaan')}</p>`;
}
function tickNext() { const el = $('#next'); if (el && S.tab === 'bel' && S.data) el.innerHTML = nextHTML(); }

/* ---------------------------------------------------------------- render */
function render() {
  if (!S.data) { view.innerHTML = '<p class="muted">Memuat…</p>'; return; }
  view.innerHTML = { bel: vBel, jadwal: vJadwal, suara: vSuara, status: vStatus, setelan: vSetelan, sekolah: vPlatform }[S.tab]();
  renderPill(); renderBanner();
}

/* ---- tab Bel ---- */
function trackOptions(selected) {
  const opts = S.data.audio.map((a) => `<option value="${a.id}" ${a.id === selected ? 'selected' : ''}>${esc(a.name)} (track ${a.track_no})</option>`);
  return `<option value="">Nada bawaan (bunyi beep)</option>${opts.join('')}`;
}
const CMD_TEXT = {
  pending: ['Menunggu ESP32 mengambil perintah…', 'warn'],
  received: ['ESP32 menerima perintah.', 'ok'],
  done: ['Selesai dijalankan.', 'ok'],
  failed: ['ESP32 gagal menjalankan perintah.', 'bad'],
  expired: ['Tidak diambil ESP32 (offline). Bel TIDAK akan berbunyi.', 'bad'],
  ignored: ['Diabaikan ESP32.', 'warn'],
};
function vBel() {
  if (!S.data.audio.some((a) => a.id === S.ui.track)) S.ui.track = '';
  const c = S.data.commands[0];
  const ct = c && CMD_TEXT[c.status];
  const playing = S.data.device?.playing;
  const online = S.data.device?.online;
  return `<div class="view v-bel">
    <section aria-label="Tempat bunyi">
      <h2 class="sub" style="margin-bottom:8px">Bel berbunyi di</h2>
      <div class="chips" role="group" aria-label="Tempat bunyi">
        <button type="button" class="chip" data-action="outesp" aria-pressed="${espOn()}">ESP32 (speaker sekolah)</button>
        <button type="button" class="chip" data-action="outlocal" aria-pressed="${local.on}">Laptop/HP ini</button>
      </div>
      <p class="sub" style="margin-top:8px">${!espOn() && !local.on ? 'Belum ada tempat bunyi yang dipilih. Bel tidak akan berbunyi.' : local.on && NAT ? 'HP ini siaga. Bel berbunyi seperti alarm walau aplikasi ditutup atau layar mati.' : local.on ? `Siaga di perangkat ini. Boleh pindah ke aplikasi lain, tetapi jangan tutup aplikasi ini dari daftar aplikasi. ${wake ? 'Layar ditahan menyala, colokkan charger.' : 'Colokkan charger dan atur layar agar tidak mati sendiri.'}` : espOn() ? 'Bel berbunyi lewat speaker ESP32.' : 'Suara hanya keluar dari perangkat ini.'}</p>
      ${natStatus()}
    </section>

    <section aria-label="Bel berikutnya">
      <h2 class="sub" style="margin-bottom:6px">Bel berikutnya</h2>
      <div id="next">${nextHTML()}</div>
    </section>

    <section class="control" aria-label="Bel manual">
      <div class="head"><div><h2 class="h2">Bunyikan sekarang</h2><p class="sub">${!espOn() ? 'ESP32 dimatikan. Suara hanya dari perangkat ini.' : online ? 'Perintah dikirim lewat internet ke ESP32.' : 'ESP32 sedang offline, perintah tidak akan terkirim.'}</p></div></div>
      <div class="fields">
        <label class="field"><span class="field__label">Suara</span><select id="uiTrack">${trackOptions(S.ui.track)}</select></label>
        <div class="field"><span class="field__label" id="durLabel">Lama berbunyi</span>
          <div class="stepper" role="group" aria-labelledby="durLabel">
            <button type="button" data-action="dur" data-d="-5" aria-label="Kurangi 5 detik">−</button>
            <output id="durOut" aria-live="polite">${S.ui.duration === 0 ? 'Sekali putar' : S.ui.duration}<small>${S.ui.duration === 0 ? 'sampai lagu selesai' : 'detik'}</small></output>
            <button type="button" data-action="dur" data-d="5" aria-label="Tambah 5 detik">+</button>
          </div>
          <div class="chips dur" style="margin-top:8px">${DURATION_PRESETS.map(([v, l]) => `<button type="button" class="chip" data-action="durset" data-v="${v}" aria-pressed="${S.ui.duration === v}">${l}</button>`).join('')}</div>
        </div>
      </div>
      ${c ? `<div class="cmd" aria-live="polite"><span class="dot ${ct?.[1] === 'ok' ? 'dot--on' : ct?.[1] === 'bad' ? 'dot--off' : ''}" style="margin-top:6px"></span><span><b>${c.type === 'stop' ? 'Perintah STOP' : 'Bunyikan'}</b> · ${fmtClock(c.created_at)}<br>${esc(ct?.[0] || c.status)}${playing ? '<br><b>Sedang berbunyi: ' + esc(S.data.device.playing_label || 'bel') + '</b>' : ''}</span></div>` : ''}
      <div class="actionbar">
        <button id="ringBtn" class="ring" type="button" data-action="ring"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON.bell}</svg><span>Bunyikan sekarang</span></button>
        <button class="stop ${playing ? 'live' : ''}" type="button" data-action="stop">${ic('stop', 'fill')} STOP</button>
      </div>
    </section>
    ${NAT ? '' : vApp()}
  </div>`;
}

/* ---- tab Jadwal ---- */
function vJadwal() {
  const p = S.profileTab;
  const list = S.data.schedule.filter((e) => e.profile === p).sort((a, b) => a.time.localeCompare(b.time));
  const cfg = S.data.config;
  const today = wibNow();
  const overrides = Object.entries(cfg.overrides || {}).sort(([a], [b]) => a.localeCompare(b));
  const rows = list.map((e) => {
    const track = e.audio_id ? S.data.audio.find((a) => a.id === e.audio_id) : null;
    const days = [...e.days].length === 6 && !e.days.includes(0) ? 'Senin–Sabtu' : DAY_ORDER.filter((d) => e.days.includes(d)).map((d) => DAY_SHORT[d]).join(' ');
    return `<li class="row ${e.enabled ? '' : 'row--off'}">
      <button type="button" class="row__main btn-ghost" style="border:0;background:none;text-align:left;padding:0" data-action="edit" data-id="${e.id}" aria-label="Ubah jadwal ${esc(e.time)} ${esc(e.label)}">
        <span class="row__time num">${esc(e.time)}</span>
        <span class="row__title">${esc(e.label || 'Bel')}</span>
        <span class="row__sub" style="display:block">${esc(days)} · ${esc(track?.name || 'Nada bawaan')} · ${fmtDurationSetting(e.duration_sec)}</span>
      </button>
      <label class="switch" title="${e.enabled ? 'Aktif' : 'Nonaktif'}"><input type="checkbox" data-action="toggle" data-id="${e.id}" ${e.enabled ? 'checked' : ''} aria-label="Aktifkan jadwal ${esc(e.time)} ${esc(e.label)}"><span></span></label>
    </li>`;
  }).join('');

  return `<div class="view wide">
    <section>
      <div class="head"><div><h2 class="h2">Jadwal bel</h2><p class="sub">Jam memakai waktu WIB, format 24 jam.</p></div></div>
      <div class="seg" role="group" aria-label="Pilih profil hari">${PROFILES.map(([id, l]) => `<button type="button" data-action="profile" data-p="${id}" aria-pressed="${p === id}">${l}</button>`).join('')}</div>
      <p class="sub" style="margin:10px 0 4px">${profileUsage(p)}</p>
      ${list.length ? `<ul class="list">${rows}</ul>` : `<div class="empty"><b>Profil ${esc(PROFILE_NAME[p])} belum punya jadwal.</b>${p === 'libur' ? 'Profil Libur biasanya dibiarkan kosong supaya bel tidak berbunyi.' : 'Tekan "Tambah jadwal" atau salin dari profil lain.'}</div>`}
      <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
        <button class="btn btn-primary" type="button" data-action="add">${ic('plus')} Tambah jadwal</button>
        <button class="btn" type="button" data-action="copyprofile">${ic('copy')} Salin dari profil lain</button>
      </div>
    </section>

    <section>
      <div class="head"><div><h2 class="h2">Profil tiap hari</h2><p class="sub">Pilih jadwal yang dipakai pada setiap hari.</p></div></div>
      <div class="daymap">${DAY_ORDER.map((d) => `<label class="field"><span class="field__label">${DAY[d]}</span><select data-action="daymap" data-d="${d}">${PROFILES.map(([id, l]) => `<option value="${id}" ${cfg.profile_map[String(d)] === id ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`).join('')}</div>
    </section>

    <section>
      <div class="head"><div><h2 class="h2">Tanggal khusus</h2><p class="sub">Timpa profil pada satu tanggal, misalnya libur nasional atau ujian.</p></div></div>
      <form id="ovForm" class="fields" style="grid-template-columns:1fr 1fr auto;align-items:end">
        <label class="field"><span class="field__label">Tanggal</span><input type="date" id="ovDate" min="${today.date}" value="${today.date}" required></label>
        <label class="field"><span class="field__label">Profil</span><select id="ovProfile">${PROFILES.map(([id, l]) => `<option value="${id}" ${id === 'libur' ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
        <button class="btn btn-primary" type="submit" style="min-height:48px">Simpan</button>
      </form>
      ${overrides.length ? `<ul class="list" style="margin-top:12px">${overrides.map(([d, pr]) => `<li class="row"><div class="row__main"><div class="row__title">${esc(fmtDate(d))}</div><div class="row__sub">Profil ${esc(PROFILE_NAME[pr] || pr)}${d === today.date ? ' · hari ini' : ''}</div></div><button class="icon-btn icon-btn--danger" type="button" data-action="delover" data-date="${d}" aria-label="Hapus tanggal khusus ${esc(d)}">${ic('trash')}</button></li>`).join('')}</ul>` : ''}
    </section>
  </div>`;
}
function profileUsage(p) {
  const days = DAY_ORDER.filter((d) => S.data.config.profile_map[String(d)] === p).map((d) => DAY[d]);
  return days.length ? `Dipakai pada: ${days.join(', ')}.` : 'Belum dipakai pada hari mana pun (kecuali tanggal khusus).';
}

/* ---- tab Suara ---- */
function syncBadge(a) {
  const s = a.sync; const off = !S.data.device?.online;
  if (s.status === 'stored') return '<span class="badge badge--ok">Tersimpan di ESP32</span>';
  if (s.status === 'downloading') return `<span class="badge badge--warn">Mengunduh ${s.progress}%</span>`;
  if (s.status === 'failed') return `<span class="badge badge--bad" title="${esc(s.error || '')}">Gagal${s.error ? ': ' + esc(s.error) : ''}</span>`;
  return `<span class="badge">${off ? 'Menunggu — ESP32 offline' : 'Menunggu ESP32'}</span>`;
}
function vSuara() {
  const d = S.data.device; const lim = S.data.limits;
  const libBytes = S.data.audio.reduce((s, a) => s + a.size_bytes, 0);
  const total = d?.storage_total || 0;
  const pct = total ? Math.min(100, Math.round((libBytes / total) * 100)) : 0;
  const rows = S.data.audio.map((a) => `<li class="row">
      <div class="row__main">
        <div class="row__title">${esc(a.name)} ${a.shared ? '<span class="badge">Contoh</span>' : ''} ${NAT && typeof NAT.audioHas === 'function' && !NAT.audioHas(a.id) ? '<span class="badge badge--warn">Belum ada di HP ini</span>' : ''}</div>
        <div class="row__sub">Track ${a.track_no} · ${a.ext.toUpperCase()} · ${fmtBytes(a.size_bytes)}${a.duration_sec ? ' · ' + fmtDur(a.duration_sec) : ''}</div>
        <div style="margin-top:6px">${syncBadge(a)}</div>
        ${a.sync.status === 'downloading' ? `<div class="meter upbar" role="progressbar" aria-valuenow="${a.sync.progress}" aria-valuemin="0" aria-valuemax="100"><i style="width:${a.sync.progress}%"></i></div>` : ''}
      </div>
      <div class="row__actions" style="flex-wrap:wrap;justify-content:flex-end">
        <button class="icon-btn" type="button" data-action="preview" data-id="${a.id}" aria-label="${S.previewing === a.id ? 'Hentikan' : 'Putar'} pratinjau ${esc(a.name)}">${ic(S.previewing === a.id ? 'pause' : 'play', S.previewing === a.id ? '' : 'fill')}</button>
        <button class="icon-btn" type="button" data-action="rename" data-id="${a.id}" aria-label="Ganti nama ${esc(a.name)}">${ic('edit')}</button>
        ${a.shared ? '' : `<button class="icon-btn" type="button" data-action="replace" data-id="${a.id}" aria-label="Ganti file ${esc(a.name)}">${ic('swap')}</button>`}
        <button class="icon-btn icon-btn--danger" type="button" data-action="delaudio" data-id="${a.id}" aria-label="Hapus ${esc(a.name)}">${ic('trash')}</button>
      </div>
    </li>`).join('');
  const up = S.upload;
  if (S.shared === null && !S.sharedLoading) loadShared();
  const qb = lim.audio_quota_bytes || 0; const ub = lim.audio_used_bytes || 0;
  const sharedRows = (S.shared || []).map((x) => {
    const added = S.data.audio.some((a) => a.shared_id === x.id);
    return `<li class="row"><div class="row__main"><div class="row__title">${esc(x.name)}</div><div class="row__sub">${x.ext.toUpperCase()} · ${fmtBytes(x.size_bytes)}${x.duration_sec ? ' · ' + fmtDur(x.duration_sec) : ''}</div></div>
      <div class="row__actions"><button class="icon-btn" type="button" data-action="sharedprev" data-id="${x.id}" aria-label="${S.previewing === x.id ? 'Hentikan' : 'Putar'} pratinjau ${esc(x.name)}">${ic(S.previewing === x.id ? 'pause' : 'play', S.previewing === x.id ? '' : 'fill')}</button>
      ${added ? '<span class="badge badge--ok">Sudah ditambahkan</span>' : `<button class="btn btn-sm" type="button" data-action="sharedadd" data-id="${x.id}">${ic('plus')} Tambah</button>`}</div></li>`;
  }).join('');
  return `<div class="view wide">
    <section>
      <div class="head"><div><h2 class="h2">Unggah suara atau musik</h2><p class="sub">File .mp3 atau .wav, maksimal ${lim.max_audio_bytes / 1024 / 1024} MB. Suara disimpan di HP ini, bukan di server. ESP32 mengambilnya lewat Wi-Fi sekolah, jadi HP dan ESP32 harus di Wi-Fi yang sama dan aplikasi dibuka sampai status berubah menjadi tersimpan.</p></div></div>
      ${canSaveOnPhone() ? '' : `<div class="empty"><b>${NAT ? 'Perbarui Aplikasi HP.' : 'Unggah lewat Aplikasi HP.'}</b>${NAT ? 'Buka Setelan lalu tekan Update Sekarang agar suara bisa disimpan di HP.' : 'Suara sekolah disimpan di HP sekolah, jadi hanya bisa diunggah dari Aplikasi HP. Di sini Anda tetap bisa mengatur jadwal dan memakai suara contoh.'}</div>`}
      <form id="upForm" ${canSaveOnPhone() ? '' : 'hidden'} class="drop">
        <label class="field"><span class="field__label">File</span><input id="upFile" type="file" accept=".mp3,.wav,audio/mpeg,audio/wav,audio/x-wav" required ${up ? 'disabled' : ''}></label>
        <label class="field"><span class="field__label">Nama nada</span><input id="upName" type="text" maxlength="60" placeholder="contoh: Bel masuk" ${up ? 'disabled' : ''}></label>
        <button class="btn btn-primary" type="submit" ${up ? 'disabled' : ''}>${ic('up')} Unggah</button>
        ${up ? `<div aria-live="polite"><div class="row__sub">${esc(up.stage)}${up.pct != null ? ' ' + up.pct + '%' : ''}</div><div class="meter upbar"><i style="width:${up.pct ?? 5}%"></i></div></div>` : ''}
      </form>
      <input id="replaceInput" type="file" accept=".mp3,.wav,audio/mpeg,audio/wav,audio/x-wav" hidden>
    </section>

    <section>
      <div class="head"><div><h2 class="h2">Suara contoh</h2><p class="sub">Disediakan admin untuk semua sekolah. Tidak memakai kuota penyimpanan sekolah Anda.</p></div></div>
      ${S.shared === null ? '<p class="row__sub">Memuat…</p>' : sharedRows ? `<ul class="list">${sharedRows}</ul>` : '<div class="empty"><b>Belum ada suara contoh.</b>Admin belum menyediakan suara contoh.</div>'}
    </section>

    <section>
      <div class="head"><div><h2 class="h2">Pustaka suara</h2><p class="sub">${S.data.audio.length} dari ${lim.max_tracks} nada</p></div></div>
      <p class="row__sub" style="margin-bottom:10px">Suara yang Anda unggah (${fmtBytes(ub)}) tersimpan di HP sekolah, tidak memakai penyimpanan server.</p>
      ${total ? `<div style="margin-bottom:6px" class="row__sub">Memori ESP32 (${d.storage_kind === 'sd' ? 'kartu microSD' : 'memori internal'}): ${fmtBytes(libBytes)} dipakai pustaka dari ${fmtBytes(total)}</div><div class="meter ${pct > 90 ? 'meter--bad' : pct > 70 ? 'meter--warn' : ''}" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100"><i style="width:${pct}%"></i></div>` : '<p class="row__sub">Kapasitas memori akan tampil setelah ESP32 terhubung.</p>'}
      ${S.data.audio.length ? `<ul class="list" style="margin-top:12px">${rows}</ul>` : '<div class="empty"><b>Belum ada nada.</b>Unggah file di atas. Selama kosong, bel memakai nada beep bawaan.</div>'}
    </section>
  </div>`;
}

/* ---- tab Status ---- */
function bars(rssi) {
  const lvl = rssi >= -55 ? 4 : rssi >= -67 ? 3 : rssi >= -78 ? 2 : rssi >= -88 ? 1 : 0;
  return `<span class="bars" aria-hidden="true">${[5, 8, 12, 16].map((h, i) => `<i class="${i < lvl ? 'on' : ''}" style="height:${h}px"></i>`).join('')}</span>`;
}
const SRC = { schedule: 'Jadwal', manual: 'Manual', system: 'Sistem', audio: 'Suara' };
function vStatus() {
  const d = S.data.device;
  const logs = S.data.logs.map((l) => `<div class="log"><time>${esc(fmtClock(l.ts))}</time><div>${esc(l.message || l.event)}<small>${esc(SRC[l.source] || l.source)}</small></div></div>`).join('');
  const vol = S.data.config.settings.volume;
  let dev = '<div class="empty"><b>ESP32 belum pernah terhubung.</b>Nyalakan modul, pastikan Wi-Fi dan kunci perangkat sudah benar, lalu tunggu beberapa detik.</div>';
  if (d) {
    const drift = d.device_epoch ? Math.round((d.device_epoch - new Date(d.last_seen).getTime() / 1000)) : null;
    dev = `<dl class="kv">
      <div><dt>Koneksi</dt><dd><span class="badge ${d.online ? 'badge--ok' : 'badge--bad'}">${d.online ? 'Online' : 'Offline'}</span></dd></div>
      <div><dt>Terakhir terlihat</dt><dd>${esc(ago(d.last_seen))}</dd></div>
      <div><dt>Sinyal Wi-Fi</dt><dd>${d.rssi === null ? '–' : bars(d.rssi) + esc(d.ssid || '') + ' (' + d.rssi + ' dBm)'}</dd></div>
      <div><dt>Alamat IP</dt><dd class="num">${esc(d.ip || '–')}</dd></div>
      <div><dt>Sinkron jadwal terakhir</dt><dd>${d.last_config_at ? esc(fmtClock(d.last_config_at)) : '–'} ${d.config_synced ? '<span class="badge badge--ok">Terbaru</span>' : '<span class="badge badge--warn">Menunggu</span>'}</dd></div>
      <div><dt>Jam modul</dt><dd>${d.time_synced ? 'Tersinkron (' + esc((d.time_source || 'ntp').toUpperCase()) + ')' : '<span class="badge badge--bad">Belum tersinkron</span>'}${drift !== null && Math.abs(drift) > 5 && d.online ? ' <span class="badge badge--warn">selisih ' + drift + ' dtk</span>' : ''}</dd></div>
      <div><dt>Memori</dt><dd>${d.storage_total ? fmtBytes(d.storage_used) + ' / ' + fmtBytes(d.storage_total) + ' (' + (d.storage_kind === 'sd' ? 'microSD' : 'internal') + ')' : '–'}</dd></div>
      <div><dt>Firmware</dt><dd>${esc(d.fw || '–')}</dd></div>
      <div><dt>Menyala sejak</dt><dd>${d.uptime_s === null ? '–' : fmtUptime(d.uptime_s)}</dd></div>
      <div><dt>Pemutar</dt><dd>${d.playing ? '<span class="badge badge--warn">Berbunyi: ' + esc(d.playing_label || '') + '</span>' : 'Diam'}</dd></div>
    </dl>`;
  }
  return `<div class="view v-status">
    <section><div class="head"><div><h2 class="h2">Perangkat ESP32</h2></div></div>${dev}</section>
    <section>
      <div class="head"><div><h2 class="h2">Volume</h2><p class="sub">Berlaku untuk semua bel. Disimpan di modul setelah sinkronisasi.</p></div><b class="num" id="volOut">${vol}%</b></div>
      <input id="vol" type="range" min="0" max="100" step="5" value="${vol}" aria-labelledby="volOut" style="width:100%;accent-color:var(--brass-deep);height:32px">
    </section>
    <section>
      <div class="head"><div><h2 class="h2">Riwayat bel</h2><p class="sub">50 kejadian terakhir (waktu WIB).</p></div></div>
      ${logs ? `<div style="border-top:1px solid var(--line)">${logs}</div>` : '<div class="empty"><b>Belum ada riwayat.</b>Kejadian bel dan unggahan suara akan muncul di sini.</div>'}
    </section>
  </div>`;
}

/* ---- Aplikasi HP (APK Android) & pembaruan ---- */
const APK_URL = 'https://github.com/jjun2610-code/bel-sekolah/releases/download/apk-latest/bel-sekolah.apk';
const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
function curVersion() { try { return NAT && typeof NAT.version === 'function' ? JSON.parse(NAT.version()) : null; } catch { return null; } }
async function loadAppVersion() {
  try {
    const r = await fetch('/app-version.json', { cache: 'no-store' });
    if (r.ok) { S.appVer = await r.json(); renderUpdateBar(); if (S.data && ['setelan', 'bel'].includes(S.tab)) render(); }
  } catch { /* offline: abaikan */ }
}
setInterval(loadAppVersion, 30 * 60 * 1000);
const updateAvailable = () => { const c = curVersion(); return Boolean(c && S.appVer && Number(S.appVer.versionCode) > Number(c.code)); };
function updateButton(cls = 'btn btn-primary') {
  const u = S.upd;
  if (u?.busy) return `<button class="${cls}" type="button" disabled>Mengunduh ${u.pct ?? 0}%</button>`;
  return `<button class="${cls}" type="button" data-action="update">Update Sekarang</button>`;
}
function renderUpdateBar() {
  const bar = $('#updateBar');
  if (!bar) return;
  if (!updateAvailable() || S.role === 'platform') { bar.hidden = true; return; }
  bar.hidden = false;
  bar.innerHTML = `<span><b>Versi ${esc(S.appVer.versionName)} tersedia.</b> Login dan pengaturan tetap aman.</span>${updateButton('btn btn-sm btn-primary')}`;
}
function vApp() {
  const v = S.appVer;
  if (NAT) {
    const c = curVersion();
    if (!c) return '';
    return `<section><div class="head"><div><h2 class="h2">Aplikasi HP</h2><p class="sub">Versi terpasang ${esc(c.name)}${v ? `, versi terbaru ${esc(v.versionName)}` : ''}.</p></div></div>
      ${updateAvailable() ? `<p class="sub" style="margin-bottom:12px">${esc(v.notes || 'Ada pembaruan. Tekan tombol di bawah, lalu ikuti pemasangan Android. Aplikasi lama tidak perlu dihapus.')}</p>${updateButton('btn btn-primary btn-block')}` : '<span class="badge badge--ok">Sudah versi terbaru</span>'}</section>`;
  }
  if (isIos()) return `<section><div class="head"><div><h2 class="h2">Aplikasi HP</h2><p class="sub">Aplikasi Android (APK) belum tersedia untuk iPhone. Di Safari, ketuk Bagikan lalu <b>Tambah ke Layar Utama</b>.</p></div></div></section>`;
  return `<section><div class="head"><div><h2 class="h2">Aplikasi HP</h2><p class="sub">Aplikasi Android (APK). Bel berbunyi seperti alarm walau aplikasi ditutup${v ? `. Versi ${esc(v.versionName)}` : ''}.</p></div></div>
    <a class="btn btn-primary btn-block btn-link" href="${APK_URL}" download>${ic('phone')} Aplikasi HP</a>
    <p class="sub" style="margin-top:10px">Buka file yang terunduh, lalu izinkan <b>Pasang dari sumber tidak dikenal</b> bila Android menanyakannya. Pembaruan berikutnya cukup lewat tombol <b>Update Sekarang</b> di dalam aplikasi, tanpa menghapus yang lama.</p></section>`;
}
async function doUpdate() {
  if (!NAT || S.upd?.busy) return;
  const st = () => { try { return JSON.parse(NAT.updateStatus()); } catch { return { state: 'error', error: 'Gagal membaca status' }; } };
  const install = () => {
    let r = 'belum_siap'; try { r = NAT.updateInstall(); } catch {}
    if (r === 'perlu_izin') toast('Izinkan "Pasang aplikasi dari sumber ini", kembali ke sini, lalu tekan Update Sekarang lagi.', 'warn');
    else if (r !== 'ok') toast('Berkas pembaruan belum siap. Coba lagi.', 'bad');
  };
  if (st().state === 'ready') return install();
  S.upd = { busy: true, pct: 0 };
  try { NAT.updateStart(); } catch { S.upd = null; return toast('Pembaruan tidak tersedia di aplikasi ini. Pasang ulang dari tombol Aplikasi HP.', 'bad'); }
  const refreshUi = () => { renderUpdateBar(); if (S.data && ['setelan', 'bel'].includes(S.tab)) render(); };
  const tick = () => {
    const x = st();
    if (x.state === 'downloading') { S.upd.pct = x.pct; refreshUi(); return setTimeout(tick, 400); }
    S.upd = null; refreshUi();
    if (x.state === 'ready') return install();
    toast(`Gagal mengunduh pembaruan: ${x.error || 'periksa internet'}`, 'bad');
  };
  refreshUi(); tick();
}

/* ---- tab Setelan (sekolah) ---- */
function vSetelan() {
  const sc = S.school || {};
  return `<div class="view v-setelan">
    <section>
      <div class="head"><div><h2 class="h2">Identitas sekolah</h2><p class="sub">Tampil di judul aplikasi.</p></div></div>
      <dl class="kv">
        <div><dt>Nama sekolah</dt><dd>${esc(sc.name || '–')}</dd></div>
        <div><dt>Kota</dt><dd>${esc(sc.city || '–')}</dd></div>
        <div><dt>Kode sekolah</dt><dd class="num">${esc(sc.slug || '–')}</dd></div>
      </dl>
      <div style="margin-top:14px"><button class="btn" type="button" data-action="editschool">${ic('edit')} Ubah identitas</button></div>
    </section>
    <section>
      <div class="head"><div><h2 class="h2">Keamanan</h2><p class="sub">Ganti PIN secara berkala. Semua perangkat yang sedang masuk harus masuk lagi dengan PIN baru.</p></div></div>
      <button class="btn" type="button" data-action="changepin">${ic('key')} Ganti PIN</button>
    </section>
    <section>
      <div class="head"><div><h2 class="h2">Kunci perangkat ESP32</h2><p class="sub">ESP32 memakai kunci ini untuk terhubung ke data sekolah Anda saja. Membuat kunci baru memutus ESP32 lama sampai firmware-nya diisi kunci baru.</p></div></div>
      <button class="btn" type="button" data-action="rotatekey">${ic('chip')} Buat kunci baru</button>
    </section>
    ${vApp()}
    <section class="full flat"><button class="btn btn-block" type="button" data-action="logout">Keluar</button></section>
  </div>`;
}
function copyBox(label, text) {
  return `<div class="field"><span class="field__label">${esc(label)}</span><div class="codebox"><span>${esc(text)}</span><button class="btn btn-sm" type="button" data-action="copy" data-text="${esc(text)}">${ic('copy')} Salin</button></div></div>`;
}
function editSchoolSheet() {
  const sc = S.school || {};
  openSheet(`<h2>Ubah identitas sekolah</h2>
    <form id="schoolForm" class="fields">
      <label class="field"><span class="field__label">Nama sekolah</span><input id="scName" type="text" maxlength="80" value="${esc(sc.name || '')}" required></label>
      <label class="field"><span class="field__label">Kota (boleh kosong)</span><input id="scCity" type="text" maxlength="60" value="${esc(sc.city || '')}"></label>
      <p id="scErr" class="error" role="alert" hidden></p>
      <div class="sheet__actions"><button class="btn" type="button" data-close>Batal</button><button class="btn btn-primary" type="submit">Simpan</button></div>
    </form>`);
}
function changePinSheet() {
  openSheet(`<h2>Ganti PIN</h2>
    <form id="pinForm" class="fields" autocomplete="off">
      <label class="field"><span class="field__label">PIN lama</span><input id="pinOld" type="password" inputmode="numeric" class="plain" maxlength="64" required></label>
      <label class="field"><span class="field__label">PIN baru (6–12 angka)</span><input id="pinNew" type="password" inputmode="numeric" class="plain" pattern="[0-9]{6,12}" maxlength="12" required></label>
      <label class="field"><span class="field__label">Ulangi PIN baru</span><input id="pinNew2" type="password" inputmode="numeric" class="plain" maxlength="12" required></label>
      <p id="pinErr" class="error" role="alert" hidden></p>
      <div class="sheet__actions"><button class="btn" type="button" data-close>Batal</button><button class="btn btn-primary" type="submit">Simpan PIN</button></div>
    </form>`);
}
function secretSheet(title, note, boxes) {
  openSheet(`<h2>${esc(title)}</h2><p class="sub">${esc(note)}</p>${boxes.map(([l, t]) => copyBox(l, t)).join('')}<div class="sheet__actions"><button class="btn btn-primary" type="button" data-close>Sudah saya simpan</button></div>`);
}

/* ---- admin platform: kelola sekolah ---- */
function vPlatform() {
  const list = S.data?.schools || [];
  const rows = list.map((x) => `<div class="schoolrow">
      <div class="row__main">
        <div class="row__title">${esc(x.name)} ${x.active ? '' : '<span class="badge badge--bad">Nonaktif</span>'}</div>
        <div class="row__sub">Kode: <b class="num">${esc(x.slug)}</b>${x.city ? ' · ' + esc(x.city) : ''}</div>
        <div class="schoolrow__meta">
          <span class="badge ${x.device_online ? 'badge--ok' : ''}">ESP32 ${x.device_online ? 'online' : x.device_last_seen ? 'offline ' + esc(ago(x.device_last_seen)) : 'belum terhubung'}</span>
          <span class="badge">${x.schedules} jadwal</span><span class="badge">${x.audios} nada</span><span class="badge ${x.session_active ? 'badge--ok' : ''}">${x.session_active ? 'Sedang masuk di 1 perangkat' : 'Belum ada yang masuk'}</span>
          ${x.custom_pin || !x.is_default ? '' : '<span class="badge badge--warn">Memakai PIN awal</span>'}
        </div>
      </div>
      <div class="row__actions">
        ${x.session_active ? `<button class="icon-btn" type="button" data-action="pschrelease" data-id="${x.id}" aria-label="Lepas sesi login ${esc(x.name)}" title="Lepas sesi login">${ic('logout')}</button>` : ''}
        <button class="icon-btn" type="button" data-action="pschreset" data-id="${x.id}" aria-label="Reset PIN ${esc(x.name)}" title="Reset PIN">${ic('key')}</button>
        ${x.is_default ? '' : `<button class="btn btn-sm" type="button" data-action="pschactive" data-id="${x.id}" data-on="${x.active ? '0' : '1'}">${x.active ? 'Nonaktifkan' : 'Aktifkan'}</button>
        <button class="icon-btn icon-btn--danger" type="button" data-action="pschdel" data-id="${x.id}" aria-label="Hapus ${esc(x.name)}" title="Hapus">${ic('trash')}</button>`}
      </div>
    </div>`).join('');
  const up = S.upload;
  const shRows = (S.data?.shared || []).map((x) => `<li class="row"><div class="row__main"><div class="row__title">${esc(x.name)}</div><div class="row__sub">${x.ext.toUpperCase()} · ${fmtBytes(x.size_bytes)}${x.duration_sec ? ' · ' + fmtDur(x.duration_sec) : ''} · dipakai ${x.used_by} sekolah</div></div>
      <div class="row__actions"><button class="icon-btn" type="button" data-action="pshprev" data-id="${x.id}" aria-label="${S.previewing === x.id ? 'Hentikan' : 'Putar'} pratinjau ${esc(x.name)}">${ic(S.previewing === x.id ? 'pause' : 'play', S.previewing === x.id ? '' : 'fill')}</button>
      <button class="icon-btn" type="button" data-action="pshrename" data-id="${x.id}" aria-label="Ganti nama ${esc(x.name)}">${ic('edit')}</button>
      <button class="icon-btn icon-btn--danger" type="button" data-action="pshdel" data-id="${x.id}" aria-label="Hapus ${esc(x.name)}">${ic('trash')}</button></div></li>`).join('');
  return `<div class="view v-sekolah">
    <section class="full">
      <div class="head"><div><h2 class="h2">Suara contoh (${(S.data?.shared || []).length})</h2><p class="sub">Diunggah sekali di sini, bisa ditambahkan oleh semua sekolah tanpa memakai kuota mereka. Sekolah tidak bisa melihat suara milik sekolah lain.</p></div></div>
      <form id="shUpForm" class="drop">
        <label class="field"><span class="field__label">File (.mp3 atau .wav)</span><input id="shFile" type="file" accept=".mp3,.wav,audio/mpeg,audio/wav,audio/x-wav" required ${up ? 'disabled' : ''}></label>
        <label class="field"><span class="field__label">Nama suara contoh</span><input id="shName" type="text" maxlength="60" placeholder="contoh: Bel klasik" ${up ? 'disabled' : ''}></label>
        <button class="btn btn-primary" type="submit" ${up ? 'disabled' : ''}>${ic('up')} Unggah contoh</button>
        ${up ? `<div aria-live="polite"><div class="row__sub">${esc(up.stage)}${up.pct != null ? ' ' + up.pct + '%' : ''}</div><div class="meter upbar"><i style="width:${up.pct ?? 5}%"></i></div></div>` : ''}
      </form>
      ${shRows ? `<ul class="list" style="margin-top:12px">${shRows}</ul>` : ''}
    </section>
    <section class="full">
      <div class="head"><div><h2 class="h2">Sekolah terdaftar (${list.length})</h2><p class="sub">Setiap sekolah punya akun, jadwal, nada, dan perangkat ESP32 sendiri. Data antar sekolah terpisah.</p></div><button class="btn btn-primary" type="button" data-action="pschnew">${ic('plus')} Tambah sekolah</button></div>
      ${rows ? `<div style="border-top:1px solid var(--line)">${rows}</div>` : '<div class="empty"><b>Belum ada sekolah.</b></div>'}
    </section>
  </div>`;
}
function newSchoolSheet() {
  openSheet(`<h2>Tambah sekolah</h2>
    <form id="newSchoolForm" class="fields" autocomplete="off">
      <label class="field"><span class="field__label">Nama sekolah</span><input id="nsName" type="text" maxlength="80" placeholder="contoh: SMP Negeri 1 Contoh" required></label>
      <label class="field"><span class="field__label">Kota (boleh kosong)</span><input id="nsCity" type="text" maxlength="60"></label>
      <label class="field"><span class="field__label">Kode sekolah (boleh kosong, dibuat otomatis dari nama)</span><input id="nsSlug" type="text" class="plain" maxlength="40" autocapitalize="none" placeholder="contoh: smpn1-contoh"></label>
      <label class="field"><span class="field__label">PIN awal (boleh kosong, dibuat otomatis 6 angka)</span><input id="nsPin" type="text" inputmode="numeric" class="plain" maxlength="12" pattern="[0-9]{6,12}"></label>
      <p id="nsErr" class="error" role="alert" hidden></p>
      <div class="sheet__actions"><button class="btn" type="button" data-close>Batal</button><button class="btn btn-primary" type="submit">Buat sekolah</button></div>
    </form>`);
}

function fmtUptime(s) { const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60); return d ? `${d} hari ${h} jam` : h ? `${h} jam ${m} menit` : `${m} menit`; }

/* ---------------------------------------------------------------- dialog */
function openSheet(html) { sheet.innerHTML = `<div class="sheet__body">${html}</div>`; if (!sheet.open) sheet.showModal(); const f = sheet.querySelector('input,select,button'); f?.focus({ preventScroll: true }); }
function closeSheet() { if (sheet.open) sheet.close(); }
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
sheet.addEventListener('close', () => { sheet.innerHTML = ''; if (S.data) refresh(true); });

function confirmSheet(title, text, okLabel) {
  return new Promise((resolve) => {
    openSheet(`<h2>${esc(title)}</h2><p>${esc(text)}</p><div class="sheet__actions"><button class="btn" type="button" value="no">Batal</button><button class="btn btn-danger" type="button" value="yes">${esc(okLabel)}</button></div>`);
    const done = (v) => { sheet.onclick = null; closeSheet(); resolve(v); };
    sheet.querySelector('[value="no"]').onclick = () => done(false);
    sheet.querySelector('[value="yes"]').onclick = () => done(true);
    sheet.addEventListener('close', () => resolve(false), { once: true });
  });
}

function entrySheet(entry) {
  const e = entry || { profile: S.profileTab, label: '', time: '07:00', days: [1, 2, 3, 4, 5, 6], enabled: true, audio_id: null, duration_sec: 10 };
  const [hh, mm] = e.time.split(':');
  const hours = Array.from({ length: 24 }, (_, i) => `<option ${pad(i) === hh ? 'selected' : ''}>${pad(i)}</option>`).join('');
  const mins = Array.from({ length: 60 }, (_, i) => `<option ${pad(i) === mm ? 'selected' : ''}>${pad(i)}</option>`).join('');
  openSheet(`<h2>${entry ? 'Ubah jadwal' : 'Tambah jadwal'} · ${esc(PROFILE_NAME[e.profile])}</h2>
    <form id="entryForm" class="fields">
      <div class="field"><span class="field__label" id="tLabel">Jam (WIB, 24 jam)</span><div class="timepick" role="group" aria-labelledby="tLabel"><select id="eH" aria-label="Jam">${hours}</select><b>:</b><select id="eM" aria-label="Menit">${mins}</select></div></div>
      <label class="field"><span class="field__label">Keterangan</span><input id="eLabel" type="text" maxlength="40" placeholder="contoh: Bel masuk" value="${esc(e.label)}"></label>
      <div class="field"><span class="field__label" id="dLabel">Hari berlaku</span><div class="chips" role="group" aria-labelledby="dLabel">${DAY_ORDER.map((d) => `<button type="button" class="chip" role="checkbox" data-day="${d}" aria-checked="${e.days.includes(d)}">${DAY_SHORT[d]}</button>`).join('')}</div></div>
      <label class="field"><span class="field__label">Suara</span><select id="eTrack">${trackOptions(e.audio_id)}</select></label>
      <div class="field"><span class="field__label" id="eDurL">Lama berbunyi</span>
        <div class="stepper" role="group" aria-labelledby="eDurL"><button type="button" id="eDm" aria-label="Kurangi 5 detik">−</button><output id="eDur" data-v="${e.duration_sec}">${e.duration_sec === 0 ? 'Sekali putar' : e.duration_sec}<small>${e.duration_sec === 0 ? 'sampai lagu selesai' : 'detik'}</small></output><button type="button" id="eDp" aria-label="Tambah 5 detik">+</button></div>
        <div class="chips" style="margin-top:8px">${DURATION_PRESETS.map(([v, l]) => `<button type="button" class="chip" data-dv="${v}">${l}</button>`).join('')}</div></div>
      <label style="display:flex;align-items:center;gap:12px"><span class="switch"><input id="eOn" type="checkbox" ${e.enabled ? 'checked' : ''}><span></span></span><b>Aktif</b></label>
      <p id="eErr" class="error" role="alert" hidden></p>
      <div class="sheet__actions">${entry ? `<button class="btn btn-ghost grow" type="button" id="eDel" style="color:var(--red)">${ic('trash')} Hapus</button>` : ''}<button class="btn" type="button" id="eCancel">Batal</button><button class="btn btn-primary" type="submit">Simpan</button></div>
    </form>`);
  const dur = $('#eDur', sheet);
  const setDur = (v) => { v = Math.max(0, Math.min(600, v)); dur.dataset.v = v; dur.innerHTML = `${v === 0 ? 'Sekali putar' : v}<small>${v === 0 ? 'sampai lagu selesai' : 'detik'}</small>`; };
  $('#eDm', sheet).onclick = () => setDur(Number(dur.dataset.v) - 5);
  $('#eDp', sheet).onclick = () => setDur(Number(dur.dataset.v) + 5);
  sheet.querySelectorAll('[data-dv]').forEach((b) => (b.onclick = () => setDur(Number(b.dataset.dv))));
  sheet.querySelectorAll('[data-day]').forEach((b) => (b.onclick = () => b.setAttribute('aria-checked', b.getAttribute('aria-checked') !== 'true')));
  $('#eCancel', sheet).onclick = closeSheet;
  if (entry) $('#eDel', sheet).onclick = async () => {
    if (!(await confirmSheet('Hapus jadwal?', `Jadwal ${e.time} ${e.label || ''} akan dihapus.`, 'Hapus'))) return;
    try { await api('/api/schedule', { body: { op: 'delete', id: entry.id } }); toast('Jadwal dihapus'); } catch (err) { toast(err.message, 'bad'); }
  };
  $('#entryForm', sheet).onsubmit = async (ev) => {
    ev.preventDefault();
    const days = [...sheet.querySelectorAll('[data-day][aria-checked="true"]')].map((b) => Number(b.dataset.day));
    const err = $('#eErr', sheet);
    if (!days.length) { err.hidden = false; err.textContent = 'Pilih minimal satu hari.'; return; }
    const payload = { id: entry?.id, profile: e.profile, label: $('#eLabel', sheet).value, time: `${$('#eH', sheet).value}:${$('#eM', sheet).value}`, days, enabled: $('#eOn', sheet).checked, audio_id: $('#eTrack', sheet).value || null, duration_sec: Number(dur.dataset.v) };
    try { await api('/api/schedule', { body: { op: 'upsert', entry: payload } }); closeSheet(); toast('Jadwal disimpan'); } catch (e2) { err.hidden = false; err.textContent = e2.message; }
  };
}

function copySheet() {
  const others = PROFILES.filter(([id]) => id !== S.profileTab);
  openSheet(`<h2>Salin jadwal ke profil ${esc(PROFILE_NAME[S.profileTab])}</h2>
    <form id="copyForm" class="fields">
      <label class="field"><span class="field__label">Salin dari</span><select id="cFrom">${others.map(([id, l]) => `<option value="${id}">${l}</option>`).join('')}</select></label>
      <label style="display:flex;align-items:center;gap:12px"><span class="switch"><input id="cReplace" type="checkbox" checked><span></span></span><b>Ganti jadwal yang ada</b></label>
      <p class="sub">Bila dimatikan, hasil salinan ditambahkan ke jadwal yang sudah ada.</p>
      <p id="cErr" class="error" role="alert" hidden></p>
      <div class="sheet__actions"><button class="btn" type="button" id="cCancel">Batal</button><button class="btn btn-primary" type="submit">Salin</button></div>
    </form>`);
  $('#cCancel', sheet).onclick = closeSheet;
  $('#copyForm', sheet).onsubmit = async (ev) => {
    ev.preventDefault();
    try { const r = await api('/api/schedule', { body: { op: 'copy_profile', from: $('#cFrom', sheet).value, to: S.profileTab, replace: $('#cReplace', sheet).checked } }); closeSheet(); toast(`${r.copied} jadwal disalin`); }
    catch (err) { const el = $('#cErr', sheet); el.hidden = false; el.textContent = err.message; }
  };
}

function renameSheet(a) {
  openSheet(`<h2>Ganti nama nada</h2><form id="rnForm" class="fields"><label class="field"><span class="field__label">Nama nada</span><input id="rnName" type="text" maxlength="60" value="${esc(a.name)}" required></label><p id="rnErr" class="error" role="alert" hidden></p><div class="sheet__actions"><button class="btn" type="button" id="rnCancel">Batal</button><button class="btn btn-primary" type="submit">Simpan</button></div></form>`);
  $('#rnCancel', sheet).onclick = closeSheet;
  $('#rnForm', sheet).onsubmit = async (ev) => {
    ev.preventDefault();
    try { await api('/api/audio', { body: { op: 'rename', id: a.id, name: $('#rnName', sheet).value } }); closeSheet(); toast('Nama disimpan'); }
    catch (err) { const el = $('#rnErr', sheet); el.hidden = false; el.textContent = err.message; }
  };
}

/* ---------------------------------------------------------------- unggah audio */
function probeDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file); const a = new Audio();
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    a.preload = 'metadata'; a.onloadedmetadata = () => done(Number.isFinite(a.duration) ? a.duration : null); a.onerror = () => done(null);
    setTimeout(() => done(null), 6000); a.src = url;
  });
}
function putToSignedUrl(url, file, onPct) {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    form.append('cacheControl', '3600');
    form.append('', file); // format yang dipakai Supabase Storage untuk signed upload
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => e.lengthComputable && onPct(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Unggahan ditolak penyimpanan (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Koneksi terputus saat mengunggah.'));
    xhr.send(form);
  });
}
async function loadShared() {
  if (S.sharedLoading) return; S.sharedLoading = true;
  try { S.shared = (await api('/api/audio', { body: { op: 'shared_list' } })).shared; }
  catch { S.shared = []; }
  finally { S.sharedLoading = false; if (S.tab === 'suara' && S.role !== 'platform' && !sheet.open) render(); }
}
/** Simpan file ke pustaka suara di HP (aplikasi Android), potongan demi potongan lewat jembatan native. */
async function saveToPhone(id, file, hash, onPct) {
  if (!NAT.audioBegin(id)) throw new Error('Tidak bisa menyimpan di HP. Cek ruang penyimpanan HP.');
  const CH = 196608;
  for (let o = 0; o < file.size; o += CH) {
    const buf = new Uint8Array(await file.slice(o, o + CH).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    if (!NAT.audioChunk(btoa(bin))) { NAT.audioAbort(); throw new Error('Gagal menulis file ke HP. Cek ruang penyimpanan HP.'); }
    onPct(Math.round((Math.min(o + CH, file.size) / file.size) * 100));
    await new Promise((r) => setTimeout(r));
  }
  const r = NAT.audioEnd(id, hash, file.size);
  if (r !== 'ok') throw new Error(r);
}
const canSaveOnPhone = () => Boolean(NAT && typeof NAT.audioBegin === 'function');

async function uploadAudio(file, name, replaceId, shared = false) {
  const max = S.data.limits?.max_audio_bytes || 12 * 1024 * 1024;
  const ep = shared ? '/api/platform' : '/api/audio'; const opInit = shared ? 'audio_init' : 'init'; const opConf = shared ? 'audio_confirm' : 'confirm';
  if (!shared && !canSaveOnPhone()) return toast(NAT ? 'Perbarui Aplikasi HP dulu (Setelan, lalu Update Sekarang).' : 'Suara sekolah disimpan di HP. Unggah lewat Aplikasi HP.', 'warn');
  if (!/\.(mp3|wav)$/i.test(file.name)) return toast('Hanya file .mp3 atau .wav', 'bad');
  if (file.size > max) return toast(`File terlalu besar (maks ${max / 1024 / 1024} MB)`, 'bad');
  if (!file.size) return toast('File kosong', 'bad');
  const set = (stage, pct = null) => { S.upload = { stage, pct }; if (S.tab === 'suara' || S.role === 'platform') render(); };
  const bar = (p) => { S.upload = { stage: S.upload?.stage || '', pct: p }; const el = view.querySelector('.upbar i'); if (el) el.style.width = p + '%'; };
  try {
    set('Memeriksa file…');
    const [hash, duration] = await Promise.all([file.arrayBuffer().then(sha256Hex), probeDuration(file)]);
    set('Menyiapkan…');
    const init = await api(ep, { body: { op: opInit, file_name: file.name, size: file.size, sha256: hash, name: name || undefined, duration_sec: duration ?? undefined, replace_id: replaceId || undefined } });
    if (shared) {
      set('Mengunggah', 0);
      await putToSignedUrl(init.upload_url, file, (p) => { S.upload = { stage: 'Mengunggah', pct: p }; const el = view.querySelector('.upbar i'); if (el) el.style.width = p + '%'; });
    } else {
      set('Menyimpan di HP', 0);
      try { await saveToPhone(init.id, file, hash, bar); }
      catch (e) { try { await api('/api/audio', { body: { op: 'delete', id: init.id } }); } catch {} throw e; }
    }
    set('Menyimpan…');
    await api(ep, { body: { op: opConf, id: init.id } });
    if (shared) toast('Suara contoh tersedia untuk semua sekolah.');
    else {
      if (replaceId) { try { NAT.audioDelete(replaceId); } catch {} }
      try { NAT.phoneRegister(); } catch {}
      toast('Tersimpan di HP. ESP32 mengambilnya lewat Wi-Fi sekolah.');
      S.fastUntil = Date.now() + 180000; schedulePoll();
    }
  } catch (err) { toast(err.message, 'bad'); }
  finally { S.upload = null; await refresh(true); }
}

/* ---------------------------------------------------------------- suara di perangkat ini (laptop/HP) */
const bellEl = new Audio();
bellEl.preload = 'auto';
const NAT = window.BelNative || null; // ada bila dibuka dari aplikasi Android
const local = { on: NAT ? !!NAT.armed() : store.get('bel_local') === '1', ctx: null, timer: null, beepTimer: null };
function natStatus() {
  if (!NAT || !local.on) return '';
  let st; try { st = JSON.parse(NAT.status()); } catch { return ''; }
  const bad = [];
  if (!st.logged_in) bad.push('belum masuk di aplikasi HP, keluar lalu masuk lagi dengan PIN');
  else if (!st.has_state) bad.push('jadwal belum terunduh dari server' + (st.error ? ` (${esc(st.error)})` : ''));
  if (!st.notif_ok) bad.push('izin notifikasi belum diberikan');
  if (!st.battery_ok) bad.push('penghemat baterai belum dimatikan untuk aplikasi ini');
  const nxt = st.next_time ? `Bel berikutnya di HP: ${st.next_time} WIB.` : 'Belum ada bel terjadwal di HP.';
  return `<p class="sub" style="margin-top:8px">${nxt}${bad.length ? ` <b>Perlu diperbaiki:</b> ${bad.join('; ')}.` : ' Semua izin sudah siap.'}</p>${st.notif_ok && st.battery_ok ? '' : '<button type="button" class="chip" data-action="natfix">Perbaiki izin</button>'}`;
}
const espOn = () => S.data?.config?.settings?.esp_output !== false;

function getCtx() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  local.ctx = local.ctx || new AC();
  if (local.ctx.state === 'suspended') local.ctx.resume().catch(() => {});
  return local.ctx;
}
function beepOnce() { // "ding-dong" bawaan
  const c = getCtx(); if (!c) return;
  const vol = (S.data?.config?.settings?.volume ?? 80) / 100;
  const t = c.currentTime;
  [[880, 0], [660, 0.7]].forEach(([f, d]) => {
    const o = c.createOscillator(), g = c.createGain();
    o.type = 'sine'; o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t + d);
    g.gain.exponentialRampToValueAtTime(Math.max(0.001, 0.6 * vol), t + d + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + d + 0.65);
    o.connect(g).connect(c.destination); o.start(t + d); o.stop(t + d + 0.7);
  });
}
function stopLocal() {
  clearTimeout(local.timer); clearInterval(local.beepTimer);
  bellEl.pause(); bellEl.loop = false;
  try { NAT?.stop(); } catch {}
}
async function playLocal(audioId, duration) {
  stopLocal();
  if (NAT) { try { NAT.ring(audioId || '', duration, 'Bel manual'); } catch {} return; }
  getCtx();
  if (audioId) {
    try {
      const r = await api('/api/audio', { body: { op: 'preview', id: audioId } });
      bellEl.src = r.url;
      bellEl.volume = Math.min(1, Math.max(0, (S.data?.config?.settings?.volume ?? 80) / 100));
      bellEl.loop = duration > 0;
      await bellEl.play();
    } catch (err) {
      toast('Suara gagal diputar di perangkat ini, dipakai nada bawaan.', 'warn');
      audioId = null;
    }
  }
  if (!audioId) {
    beepOnce();
    if (duration > 0) local.beepTimer = setInterval(beepOnce, 1600);
  }
  if (duration > 0) local.timer = setTimeout(stopLocal, duration * 1000);
  else if (!audioId) local.timer = setTimeout(stopLocal, 1500);
}

// Jadwal di perangkat ini: hanya berjalan selama halaman terbuka, mode Otomatis, dan "perangkat ini" aktif.
const firedLocal = new Set();
let localReady = false;
function localSchedule() {
  if (NAT) return; // di aplikasi Android, jadwal dijalankan oleh alarm Android
  if (!local.on || !S.token || !S.data) { localReady = false; return; }
  const now = wibNow();
  const profile = profileFor(now.date, now.wday);
  const due = [];
  for (const e of S.data.schedule) {
    if (e.profile !== profile || !e.enabled || !e.days.includes(now.wday)) continue;
    const m = Number(e.time.slice(0, 2)) * 60 + Number(e.time.slice(3));
    const elapsed = (now.min - m) * 60 + now.sec;
    if (elapsed < 0 || elapsed > 45) continue; // tepat waktu, atau telat paling lama 45 detik (tab di latar belakang)
    const key = `${now.date}|${e.id}|${e.time}`;
    if (firedLocal.has(key)) continue;
    firedLocal.add(key);
    due.push({ e, m });
  }
  if (firedLocal.size > 200) firedLocal.clear();
  if (!localReady) { localReady = true; return; } // pembukaan halaman di tengah menit: jangan membunyikan bel terlambat
  if (!due.length) return;
  due.sort((a, b) => a.m - b.m);
  const { e } = due[0]; // satu bel per menit, sama seperti ESP32
  toast(`Bel ${e.time}${e.label ? ' · ' + e.label : ''} berbunyi di perangkat ini`);
  playLocal(e.audio_id, e.duration_sec);
}
setInterval(localSchedule, 1000);

// Suara senyap berulang + notifikasi media: membuat browser menganggap halaman sedang memutar audio,
// sehingga lebih jarang ditidurkan saat berpindah tab/aplikasi atau layar mati.
const keepEl = new Audio('/silence.wav');
keepEl.loop = true;
function startKeepAlive() {
  if (NAT) return;
  keepEl.play().then(() => {
    if ('mediaSession' in navigator) {
      navigator.mediaSession.metadata = new MediaMetadata({ title: 'Bel Sekolah siaga', artist: 'Jadwal bel berjalan di perangkat ini', artwork: [{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' }] });
      navigator.mediaSession.playbackState = 'playing';
      for (const a of ['pause', 'stop']) { try { navigator.mediaSession.setActionHandler(a, () => keepEl.play()); } catch {} }
    }
  }).catch(() => {});
}
function stopKeepAlive() { keepEl.pause(); if ('mediaSession' in navigator) { navigator.mediaSession.playbackState = 'none'; navigator.mediaSession.metadata = null; } }
setInterval(() => { if (local.on && keepEl.paused && S.token) startKeepAlive(); }, 10000);

// Tahan layar tetap menyala selama HP dipakai sebagai bel, supaya halaman tidak ditidurkan Android.
let wake = null, wakeTried = 0;
async function holdAwake() {
  if (NAT) return;
  if (!local.on || wake || !('wakeLock' in navigator) || document.visibilityState !== 'visible') return;
  if (Date.now() - wakeTried < 20000) return;
  wakeTried = Date.now();
  try {
    wake = await navigator.wakeLock.request('screen');
    wake.addEventListener('release', () => { wake = null; });
    if (S.data && S.tab === 'bel') render();
  } catch { wake = null; }
}
function releaseAwake() { try { wake?.release(); } catch {} wake = null; }
setInterval(holdAwake, 5000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { wakeTried = 0; holdAwake(); } });

/* ---------------------------------------------------------------- aksi */
async function sendCommand(body, okMsg) {
  try {
    const r = await api('/api/command', { body });
    toast(r.device_online ? okMsg : 'Perintah terkirim, tetapi ESP32 offline. Bel tidak akan berbunyi.', r.device_online ? '' : 'warn');
    S.fastUntil = Date.now() + 25000; schedulePoll(); await refresh(true);
  } catch (err) { toast(err.message, 'bad'); }
}

document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-close]')) return closeSheet();
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'SELECT' || el.type === 'checkbox') return;
  const a = el.dataset.action; const id = el.dataset.id;
  switch (a) {
    case 'tab': return setTab(el.dataset.tab);
    case 'dur': S.ui.duration = Math.max(0, Math.min(600, S.ui.duration + Number(el.dataset.d))); return render();
    case 'durset': S.ui.duration = Number(el.dataset.v); return render();
    case 'ring': {
      el.classList.add('go'); setTimeout(() => el.classList.remove('go'), 900);
      const name = S.ui.track ? S.data.audio.find((x) => x.id === S.ui.track)?.name : 'nada bawaan';
      if (!espOn() && !local.on) return toast('Pilih tempat bunyi dulu: ESP32 atau perangkat ini.', 'warn');
      if (local.on) { await playLocal(S.ui.track || null, S.ui.duration); if (!espOn()) toast(`Berbunyi di perangkat ini: ${name}`); }
      if (espOn()) return sendCommand({ type: 'ring', audio_id: S.ui.track || null, duration_sec: S.ui.duration }, `Perintah dikirim: ${name}`);
      return;
    }
    case 'stop':
      stopLocal();
      if (espOn()) return sendCommand({ type: 'stop' }, 'Perintah STOP dikirim');
      return toast('Dihentikan');
    case 'update': return doUpdate();
    case 'copy': {
      try { await navigator.clipboard.writeText(el.dataset.text); toast('Disalin'); }
      catch { toast('Tidak bisa menyalin. Salin manual dari kotak.', 'warn'); }
      return;
    }
    case 'editschool': return editSchoolSheet();
    case 'changepin': return changePinSheet();
    case 'rotatekey': {
      if (!(await confirmSheet('Buat kunci perangkat baru?', 'ESP32 yang sekarang berhenti terhubung sampai Anda mengisi kunci baru ini di firmware dan mengunggahnya ulang.', 'Buat kunci baru'))) return;
      try { const r = await api('/api/school', { body: { op: 'rotate_device_key' } }); secretSheet('Kunci perangkat baru', 'Simpan sekarang. Kunci ini hanya ditampilkan sekali.', [['DEVICE_KEY', r.device_key]]); } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    case 'pschnew': return newSchoolSheet();
    case 'sharedprev': case 'pshprev': {
      if (S.previewing === id) { previewEl.pause(); S.previewing = null; return render(); }
      try { const r = await api(a === 'pshprev' ? '/api/platform' : '/api/audio', { body: { op: a === 'pshprev' ? 'audio_preview' : 'shared_preview', id } }); previewEl.src = r.url; await previewEl.play(); S.previewing = id; render(); }
      catch (err) { toast(err.message || 'Tidak bisa memutar pratinjau', 'bad'); }
      return;
    }
    case 'sharedadd': {
      try { el.disabled = true; await api('/api/audio', { body: { op: 'shared_add', id } }); try { NAT?.sync?.(); } catch {} toast('Ditambahkan ke pustaka. HP mengunduhnya, lalu ESP32 mengambil dari HP.'); S.fastUntil = Date.now() + 120000; schedulePoll(); } catch (err) { toast(err.message, 'bad'); }
      return refresh(true);
    }
    case 'pshrename': {
      const x = S.data.shared.find((q) => q.id === id);
      openSheet(`<h2>Ganti nama suara contoh</h2><form id="pshRnForm" class="fields" data-id="${id}"><label class="field"><span class="field__label">Nama</span><input id="pshRnName" type="text" maxlength="60" value="${esc(x.name)}" required></label><p id="pshRnErr" class="error" role="alert" hidden></p><div class="sheet__actions"><button class="btn" type="button" data-close>Batal</button><button class="btn btn-primary" type="submit">Simpan</button></div></form>`);
      return;
    }
    case 'pshdel': {
      const x = S.data.shared.find((q) => q.id === id);
      if (!(await confirmSheet(`Hapus "${x.name}"?`, x.used_by ? `${x.used_by} sekolah memakai suara ini. Salinannya di sekolah ikut terhapus dan jadwal yang memakainya beralih ke nada bawaan.` : 'Suara contoh dihapus dari semua sekolah.', 'Hapus'))) return;
      try { await api('/api/platform', { body: { op: 'audio_delete', id } }); if (S.previewing === id) { previewEl.pause(); S.previewing = null; } toast('Suara contoh dihapus'); } catch (err) { toast(err.message, 'bad'); }
      return refresh(true);
    }
    case 'pschreset': {
      const x = S.data.schools.find((q) => q.id === id);
      if (!(await confirmSheet(`Reset PIN ${x.name}?`, 'PIN lama tidak berlaku lagi dan semua perangkat sekolah itu harus masuk ulang.', 'Reset PIN'))) return;
      try { const r = await api('/api/platform', { body: { op: 'reset_pin', id } }); secretSheet(`PIN baru ${x.name}`, 'Berikan ke admin sekolah. PIN hanya ditampilkan sekali.', [['Kode sekolah', x.slug], ['PIN', r.pin]]); await refresh(true); } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    case 'pschrelease': {
      const x = S.data.schools.find((q) => q.id === id);
      if (!(await confirmSheet(`Lepas sesi ${x.name}?`, 'Perangkat yang sedang masuk akan keluar. Setelah itu akun bisa dipakai masuk dari perangkat lain. Gunakan bila HP lama hilang atau rusak.', 'Lepas sesi'))) return;
      try { await api('/api/platform', { body: { op: 'release_session', id } }); toast('Sesi dilepas'); } catch (err) { toast(err.message, 'bad'); }
      return refresh(true);
    }
    case 'pschactive': {
      try { await api('/api/platform', { body: { op: 'set_active', id, active: el.dataset.on === '1' } }); toast(el.dataset.on === '1' ? 'Sekolah diaktifkan' : 'Sekolah dinonaktifkan'); await refresh(true); } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    case 'pschdel': {
      const x = S.data.schools.find((q) => q.id === id);
      openSheet(`<h2>Hapus ${esc(x.name)}?</h2><p>Semua jadwal, nada, dan riwayat sekolah ini ikut terhapus dan tidak bisa dikembalikan. Ketik kode sekolah <b>${esc(x.slug)}</b> untuk melanjutkan.</p>
        <form id="delSchoolForm" class="fields" data-id="${x.id}" data-slug="${esc(x.slug)}"><input id="dsConfirm" type="text" class="plain" autocomplete="off" autocapitalize="none" placeholder="${esc(x.slug)}" required>
        <p id="dsErr" class="error" role="alert" hidden></p>
        <div class="sheet__actions"><button class="btn" type="button" data-close>Batal</button><button class="btn btn-danger" type="submit">Hapus permanen</button></div></form>`);
      return;
    }
    case 'outesp': {
      try {
        await api('/api/schedule', { body: { op: 'set_settings', esp_output: !espOn() } });
        toast(espOn() ? 'ESP32 dimatikan: suara hanya dari perangkat ini' : 'ESP32 aktif kembali');
      } catch (err) { toast(err.message, 'bad'); }
      return refresh(true);
    }
    case 'natfix': try { NAT.fixPermissions(); } catch {} setTimeout(render, 4000); return;
    case 'outlocal': {
      local.on = !local.on; store.set('bel_local', local.on ? '1' : '0');
      if (NAT) { try { NAT.setArmed(local.on); } catch {} toast(local.on ? 'HP ini siaga: bel berbunyi walau aplikasi ditutup' : 'Suara HP ini dimatikan'); return render(); }
      if (local.on) { getCtx(); beepOnce(); wakeTried = 0; holdAwake(); startKeepAlive(); toast('Suara perangkat ini aktif. Jaga halaman ini tetap terbuka.'); }
      else { stopLocal(); releaseAwake(); stopKeepAlive(); toast('Suara perangkat ini dimatikan'); }
      return render();
    }
    case 'profile': S.profileTab = el.dataset.p; return render();
    case 'add': return entrySheet(null);
    case 'edit': return entrySheet(S.data.schedule.find((x) => x.id === id));
    case 'copyprofile': return copySheet();
    case 'delover':
      try { await api('/api/schedule', { body: { op: 'set_override', date: el.dataset.date, profile: null } }); toast('Tanggal khusus dihapus'); await refresh(true); } catch (err) { toast(err.message, 'bad'); }
      return;
    case 'rename': return renameSheet(S.data.audio.find((x) => x.id === id));
    case 'replace': S.replaceId = id; return $('#replaceInput').click();
    case 'delaudio': {
      const au = S.data.audio.find((x) => x.id === id);
      const used = S.data.schedule.filter((s) => s.audio_id === id).length;
      if (!(await confirmSheet(`Hapus "${au.name}"?`, au.shared ? 'Hanya salinan di sekolah Anda yang dihapus. Suara contoh tetap tersedia dan bisa ditambahkan lagi.' : used ? `${used} jadwal yang memakai nada ini akan beralih ke nada bawaan. File juga dihapus dari HP dan memori ESP32.` : 'File juga akan dihapus dari HP dan memori ESP32.', 'Hapus'))) return;
      try { await api('/api/audio', { body: { op: 'delete', id } }); try { NAT?.audioDelete?.(id); } catch {} if (S.previewing === id) { previewEl.pause(); try { NAT?.audioPreviewStop?.(); } catch {} S.previewing = null; } toast('Nada dihapus'); await refresh(true); } catch (err) { toast(err.message, 'bad'); }
      return;
    }
    case 'preview': {
      if (S.previewing === id) { previewEl.pause(); try { NAT?.audioPreviewStop?.(); } catch {} S.previewing = null; return render(); }
      if (NAT && typeof NAT.audioHas === 'function' && NAT.audioHas(id)) {  // file ada di HP ini: putar dari HP
        previewEl.pause();
        const err = NAT.audioPreview(id);
        if (err) return toast(err, 'bad');
        S.previewing = id; render();
        const t = setInterval(() => { let on = false; try { on = NAT.audioPlaying(); } catch {} if (!on || S.previewing !== id) { clearInterval(t); if (S.previewing === id) { S.previewing = null; render(); } } }, 1000);
        return;
      }
      try { const r = await api('/api/audio', { body: { op: 'preview', id } }); previewEl.src = r.url; await previewEl.play(); S.previewing = id; render(); }
      catch (err) { toast(err.message || 'Tidak bisa memutar pratinjau', 'bad'); }
      return;
    }
    case 'logout': return logout();
  }
});
previewEl.addEventListener('ended', () => { S.previewing = null; if (S.tab === 'suara') render(); });

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'uiTrack') { S.ui.track = el.value; return; }
  if (el.id === 'replaceInput') {
    const f = el.files[0]; el.value = '';
    if (f && S.replaceId) { const old = S.data.audio.find((x) => x.id === S.replaceId); S.fastUntil = 0; await uploadAudio(f, old?.name, S.replaceId); }
    return;
  }
  if (el.dataset.action === 'toggle') {
    const row = S.data.schedule.find((x) => x.id === el.dataset.id);
    try { await api('/api/schedule', { body: { op: 'upsert', entry: { ...row, enabled: el.checked } } }); toast(el.checked ? 'Jadwal aktif' : 'Jadwal dinonaktifkan'); }
    catch (err) { toast(err.message, 'bad'); el.checked = !el.checked; }
    return refresh(true);
  }
  if (el.dataset.action === 'daymap') {
    const map = { ...S.data.config.profile_map, [el.dataset.d]: el.value };
    try { await api('/api/schedule', { body: { op: 'set_profile_map', map } }); toast(`${DAY[el.dataset.d]}: profil ${PROFILE_NAME[el.value]}`); } catch (err) { toast(err.message, 'bad'); }
    return refresh(true);
  }
  if (el.id === 'vol') {
    try { await api('/api/schedule', { body: { op: 'set_settings', volume: Number(el.value) } }); toast(`Volume ${el.value}%`); } catch (err) { toast(err.message, 'bad'); }
    return refresh(true);
  }
});
document.addEventListener('input', (e) => { if (e.target.id === 'vol') $('#volOut').textContent = e.target.value + '%'; });

document.addEventListener('submit', async (e) => {
  if (e.target.id === 'upForm') {
    e.preventDefault();
    const f = $('#upFile').files[0]; if (!f) return;
    await uploadAudio(f, $('#upName').value.trim());
  } else if (e.target.id === 'shUpForm') {
    e.preventDefault();
    const f = $('#shFile').files[0]; if (!f) return;
    await uploadAudio(f, $('#shName').value.trim(), null, true);
  } else if (e.target.id === 'pshRnForm') {
    e.preventDefault();
    try { await api('/api/platform', { body: { op: 'audio_rename', id: e.target.dataset.id, name: $('#pshRnName').value } }); closeSheet(); toast('Nama disimpan'); }
    catch (err) { const el = $('#pshRnErr'); el.hidden = false; el.textContent = err.message; }
  } else if (e.target.id === 'schoolForm') {
    e.preventDefault();
    try { const r = await api('/api/school', { body: { op: 'update', name: $('#scName').value, city: $('#scCity').value } }); S.school = { ...S.school, ...r.school }; renderHeader(); closeSheet(); toast('Identitas disimpan'); render(); }
    catch (err) { const el = $('#scErr'); el.hidden = false; el.textContent = err.message; }
  } else if (e.target.id === 'pinForm') {
    e.preventDefault();
    const err = (m) => { const el = $('#pinErr'); el.hidden = false; el.textContent = m; };
    if ($('#pinNew').value !== $('#pinNew2').value) return err('PIN baru dan ulangannya tidak sama');
    try {
      const r = await api('/api/school', { body: { op: 'change_pin', old_pin: $('#pinOld').value, new_pin: $('#pinNew').value } });
      S.token = r.token; store.set('bel_token', r.token);
      try { if (NAT) { NAT.setToken(r.token); if (typeof NAT.version === 'function') NAT.login(S.school.slug, $('#pinNew').value); } } catch {}
      closeSheet(); toast('PIN diganti');
    } catch (e2) { err(e2.message); }
  } else if (e.target.id === 'newSchoolForm') {
    e.preventDefault();
    try {
      const r = await api('/api/platform', { body: { op: 'create', name: $('#nsName').value, city: $('#nsCity').value, slug: $('#nsSlug').value, pin: $('#nsPin').value } });
      secretSheet(`Sekolah ${r.school.name} dibuat`, 'Berikan ke admin sekolah. PIN dan kunci perangkat hanya ditampilkan sekali.', [['Kode sekolah', r.school.slug], ['PIN', r.pin], ['DEVICE_KEY (untuk ESP32)', r.device_key]]);
      refresh(true);
    } catch (err) { const el = $('#nsErr'); el.hidden = false; el.textContent = err.message; }
  } else if (e.target.id === 'delSchoolForm') {
    e.preventDefault();
    const f = e.target;
    try { await api('/api/platform', { body: { op: 'delete', id: f.dataset.id, confirm: $('#dsConfirm').value.trim() } }); closeSheet(); toast('Sekolah dihapus'); await refresh(true); }
    catch (err) { const el = $('#dsErr'); el.hidden = false; el.textContent = err.message; }
  } else if (e.target.id === 'ovForm') {
    e.preventDefault();
    try { await api('/api/schedule', { body: { op: 'set_override', date: $('#ovDate').value, profile: $('#ovProfile').value } }); toast('Tanggal khusus disimpan'); await refresh(true); } catch (err) { toast(err.message, 'bad'); }
  }
});

/* ---------------------------------------------------------------- mulai */
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
(async function boot() {
  S.token = store.get('bel_token');
  if (!S.token) return showLogin();
  S.role = store.get('bel_role');
  try { const r = await api('/api/login', { method: 'GET' }); S.role = r.role; S.school = r.school; store.set('bel_role', r.role); await enterApp(); }
  catch (err) { if (S.token) { /* jaringan mati: tetap buka dengan token tersimpan */ S.role = S.role || 'school'; await enterApp(); } else showLogin(); }
})();
