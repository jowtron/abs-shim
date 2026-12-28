// The frame of Rhapsode's page: asking the server, drawing a screen, sheets,
// toasts, and the one place clicks and forms go through. The screens are in
// the other files and register themselves in `screens` and `acts`.
//
// The page runs under a strict CSP (src/lib/gui-html.ts): no inline handler,
// no style attribute (a width goes through data-w), no eval. Everything put
// into HTML goes through esc().
import { ic } from './icons.js';
export { ic };

export const screens = {}, acts = {}, changes = {}, submits = {}, inputs = {};
export const S = { status: null, libs: [], me: null, badge: 0, at: 0 };
export const can = {
  get add() { return !!S.status?.canAdd; }, get own() { return S.status?.role === 'owner'; }, get root() { return !!S.status?.isInstanceOwner; },
  get music() { return !!S.status?.music?.ready; },
};
const PAGE = document.querySelector('meta[name=rhapsode-page]')?.content ?? 'app';

// ── Words ──
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const num = (n) => Number(n || 0).toLocaleString();
export const many = (n, one, more = one + 's') => `${num(n)} ${Number(n) === 1 ? one : more}`;
export function bytes(n) {
  if (!n) return '0 B';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'], i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024))), x = n / 1024 ** i;
  return `${x >= 100 || i === 0 ? Math.round(x) : x.toFixed(1)} ${u[i]}`;
}
export function length(sec) {
  sec = Math.round(Number(sec) || 0);
  const h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
  return h ? `${num(h)} h${h < 100 && m ? ` ${m} m` : ''}` : m ? `${m} m` : `${sec} s`;
}
export const day = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const clock = (ms) => new Date(ms).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
export function ago(ms) {
  if (!ms) return 'never';
  const min = Math.round((Date.now() - ms) / 60_000);
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : min < 1440 ? `${many(Math.round(min / 60), 'hour')} ago` : min < 1440 * 14 ? `${many(Math.round(min / 1440), 'day')} ago` : `on ${day(ms)}`;
}
export const when = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `at ${clock(ms)}` : `on ${day(ms)} at ${clock(ms)}`);
export const took = (ms) => (ms < 1000 ? 'under a second' : ms < 90_000 ? `${Math.round(ms / 1000)} s` : ms < 5_400_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);

// ── The server ──
export class ApiError extends Error { constructor(message, status, data) { super(message); this.status = status; this.data = data; } }
// body: an object (sent as JSON), or a Blob as it is. opts.open: a 401 is an answer, not the end of the session.
export async function api(path, { method, body, headers, signal, open } = {}) {
  const blob = body instanceof Blob;
  let res;
  try {
    res = await fetch(path, {
      method: method ?? (body === undefined ? 'GET' : 'POST'), credentials: 'same-origin', signal,
      headers: { ...(body === undefined || blob ? {} : { 'Content-Type': 'application/json' }), ...headers },
      ...(body === undefined ? {} : { body: blob ? body : JSON.stringify(body) }),
    });
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError('Can’t reach the server.', 0);
  }
  const type = res.headers.get('content-type') ?? '';
  const data = res.status === 204 ? null : type.includes('json') ? await res.json().catch(() => null) : await res.text().catch(() => '');
  // Something was changed: the next screen reads what there is again.
  if (res.ok && (method ?? (body === undefined ? 'GET' : 'POST')) !== 'GET') S.at = 0;
  if (res.ok) return data;
  if (res.status === 401 && !open) { signedOut(); throw new ApiError('You are signed out.', 401); }
  const said = data && typeof data === 'object' ? [data.error, data.detail].filter((x) => typeof x === 'string').join(': ') : '';
  throw new ApiError(said || (res.status === 403 ? 'You are not allowed to do that.' : `The server answered ${res.status}.`), res.status, data);
}
export const ok = (p, fallback = null) => p.catch((e) => { if (e.status === 401) throw e; return fallback; });

const KIND = { book: 'book', podcast: 'podcast', music: 'music' };
export const PROV = { pcloud_oauth: ['cloud', 'pCloud'], webdav: ['drive', 'NAS (WebDAV)'], s3: ['bucket', 'S3 bucket'], public_url: ['link', 'Public link'], remote: ['globe', 'No storage'] };
export const provName = (f) => PROV[f.provider]?.[1] ?? f.provider;
export const provIcon = (f) => ic[PROV[f.provider]?.[0] ?? 'folder'];
export function where(f) {
  const c = f.config ?? {}, trim = (x) => String(x ?? '').replace(/^\/+|\/+$/g, '');
  if (f.provider === 'pcloud_oauth') return '/' + trim(c.rootPath);
  if (f.provider === 'webdav') return [trim(String(c.baseUrl ?? '').replace(/^https?:\/\//i, '')), trim(c.rootPath)].filter(Boolean).join('/');
  if (f.provider === 's3') return [c.bucket, trim(c.prefix)].filter(Boolean).join(' / ') + (c.prefix ? '/' : '');
  if (f.provider === 'public_url') return String(f.legacyBaseUrl || c.baseUrl || '');
  return f.provider === 'remote' ? 'Episodes play from their publishers' : '';
}

// Who is asking and what they have. Read again when older than `maxAge`.
export async function base(maxAge = 0) {
  if (S.status && Date.now() - S.at < maxAge) return;
  const [status, libs, me] = await Promise.all([api('/api/admin/storage/status?music=1'), api('/api/libraries'), S.me && maxAge ? S.me : api('/api/me/account')]);
  const music = status.music?.ready ? await ok(api('/music/api/sources', { open: true })) : null;
  S.status = status; S.me = me; S.at = Date.now();
  S.musicStale = !!status.music?.ready && music?.upToDate === false;
  S.musicAway = !!status.music?.ready && !music;
  const list = (libs?.libraries ?? []).filter((l) => !String(l.id).startsWith('view-')).map((l) => {
    const st = status.stats[l.id] ?? {};
    return { id: l.id, name: l.name, kind: l.mediaType === 'podcast' ? KIND.podcast : KIND.book, folders: status.folders.filter((f) => f.libraryId === l.id),
      count: st.bookCount ?? 0, missing: st.missingCount ?? 0, seconds: st.totalDurationSeconds ?? 0, bytes: st.totalSizeBytes ?? 0 };
  });
  for (const m of status.music?.libraries ?? []) {
    // An older music Worker sends no Rhapsode id: go by the name then.
    const s = music?.libraries.find((x) => x.id === m.id) ?? music?.libraries.find((x) => x.id === undefined && x.name === m.name);
    list.push({ id: m.id, name: m.name, kind: KIND.music, count: s?.albums ?? 0, songs: s?.tracks ?? 0, missing: 0,
      folders: m.folders.map((f) => { const x = s?.folders.find((y) => y.id === f.id); return { ...f, scan: x?.scan ?? null, known: !!x, direct: x?.direct, directWorks: x?.directWorks }; }) });
  }
  S.libs = list;
}
export const lib = (id) => S.libs.find((l) => l.id === id);
export const kinds = { book: ['book', 'Audiobooks'], podcast: ['mic', 'Podcasts'], music: ['note', 'Music'] };
export const pcloudFolders = (kind = 'book') => S.libs.filter((l) => l.kind === kind).flatMap((l) => l.folders.filter((f) => f.provider === 'pcloud_oauth').map((f) => ({ ...f, library: l })));

// ── Pieces ──
export const st = (kind, word) => `<span class="st ${kind}">${esc(word)}</span>`;
export const letter = (title, i = 0, sq = false) => `<span class="cover c${i % 8}${sq ? ' sq' : ''}" aria-hidden="true">${esc(String(title ?? '').replace(/^(The|A|An) /, '').slice(0, 1).toUpperCase() || '?')}</span>`;
// A picture over a letter: if the picture doesn't load, the letter stays.
export const picture = (src, title, i, sq) => (src ? `<span class="pic">${letter(title, i, sq)}<img src="${esc(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>` : letter(title, i, sq));
export const hashOf = (s) => [...String(s ?? '')].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
export const back = (href, word) => `<a class="back" href="${esc(href)}">${ic.chevl}${esc(word)}</a>`;
export const head = (title, sub, right) => `<header class="head"><div><h1 tabindex="-1">${esc(title)}</h1>${sub ? `<p class="sub">${sub}</p>` : ''}</div>${right ? `<div class="acts">${right}</div>` : ''}</header>`;
export const kv = (label, value) => `<div class="kv"><dt>${esc(label)}</dt><dd>${esc(value)}</dd><button type="button" class="btn quiet small" data-act="copy" data-v="${esc(value)}" aria-label="Copy ${esc(label.toLowerCase())}">Copy</button></div>`;
let ids = 0;
// input: the HTML of one control; its label, hint and error are tied to it.
export function field(label, input, hint, err) {
  const id = /\sid="([^"]+)"/.exec(input)?.[1] ?? `f${++ids}`;
  const by = [err && `${id}-e`, hint && `${id}-h`].filter(Boolean).join(' ');
  const tied = input.replace(/^<(\w+)/, `<$1${/\sid="/.test(input) ? '' : ` id="${id}"`}${by ? ` aria-describedby="${by}"` : ''}${err ? ' aria-invalid="true"' : ''}`);
  return `<div class="field"><label for="${id}">${esc(label)}</label>${tied}${err ? `<small class="err" id="${id}-e" role="alert">${esc(err)}</small>` : ''}${hint ? `<small id="${id}-h">${hint}</small>` : ''}</div>`;
}
export function secret(label, name, hint, autocomplete = 'current-password', value = '') {
  const id = `p${++ids}`;
  return `<div class="field"><label for="${id}">${esc(label)}</label><div class="pw"><input id="${id}" name="${name}" type="password" autocomplete="${autocomplete}"${hint ? ` aria-describedby="${id}-h"` : ''} value="${esc(value)}"><button type="button" data-act="showpw" aria-label="Show ${esc(label.toLowerCase())}">Show</button></div>${hint ? `<small id="${id}-h">${hint}</small>` : ''}</div>`;
}
export const seg = (name, label, options, value, change) => `<div class="seg" role="radiogroup" aria-label="${esc(label)}">${options.map(([v, w]) => `<label><input type="radio" name="${name}" value="${esc(v)}"${v === value ? ' checked' : ''}${change ? ` data-change="${change}"` : ''}><span>${esc(w)}</span></label>`).join('')}</div>`;
export const empty = (icon, line, sub, extra) => `<div class="empty">${ic[icon]}<b>${esc(line)}</b>${sub ? `<p>${sub}</p>` : ''}${extra ? `<div class="acts">${extra}</div>` : ''}</div>`;
export const banner = (kind, icon, title, body = '', extra = '') => `<div class="banner ${kind}"${kind === 'bad' ? ' role="alert"' : kind ? ' role="status"' : ''}>${ic[icon]}<div><b>${esc(title)}</b>${body ? `<p>${body}</p>` : ''}</div>${extra ? `<div class="acts">${extra}</div>` : ''}</div>`;
export const loading = (n = 3) => `<div class="card" role="status" aria-label="Loading">${'<div class="skel block"></div>'.repeat(n)}<div class="skel line"></div><div class="skel line s"></div></div>`;
export const thread = (pct, cls = '', label = 'Progress') => { const p = Math.max(0, Math.min(100, Math.round(pct))); return `<div class="thread ${cls}" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p}" aria-label="${esc(label)}"><i data-w="${p}%"></i></div>`; };
export const page = (body, narrow) => `<div class="page${narrow ? ' narrow' : ''}">${top()}${body}</div>`;
export const rowLink = (href, icon, title, sub, end = '', tone = '') => `<a class="row" href="${esc(href)}"><span class="ico${tone ? ` tone-${tone}` : ''}">${ic[icon]}</span><span class="w"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</span><span class="end">${end}${ic.chev}</span></a>`;
export const rowButton = (act, v, icon, title, sub) => `<button type="button" class="row" data-act="${act}" data-v="${esc(v)}">${ic[icon]}<span class="w"><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</span></button>`;
export const rows = (list) => `<ul class="rows">${list.map((x) => `<li>${x}</li>`).join('')}</ul>`;
const mark = '<img src="/icon-192.png" alt="" width="30" height="30">Rhapsode';
const top = () => (S.me ? `<div class="top"><a class="wordmark" href="#/home">${mark}</a><a class="who" href="#/account" aria-label="Your account, ${esc(S.me.username)}"><span class="face" aria-hidden="true">${esc(S.me.username[0]?.toUpperCase())}</span><span>Account</span></a></div>` : '');
export const wordmark = `<a class="wordmark" href="/">${mark}</a>`;

function rail(at, id) {
  const on = { library: 'libraries', connect: 'libraries' }[at] ?? at;
  const tab = (name, icon, word, count) => `<a class="tab" href="#/${name}"${on === name ? ' aria-current="page"' : ''}>${ic[icon]}<span>${word}</span>${count ? `<span class="count" aria-label="${count} waiting">${count}</span>` : ''}</a>`;
  const sub = (href, icon, word, here) => `<a href="${esc(href)}"${here ? ' aria-current="page"' : ''}>${ic[icon]}<span>${esc(word)}</span></a>`;
  return `<a class="wordmark brand" href="#/home">${mark}</a>${tab('home', 'home', 'Home')}${tab('libraries', 'shelves', 'Libraries')}
    <div class="rail-libs">${S.libs.map((l) => sub(`#/library/${l.id}`, kinds[l.kind][0], l.name, at === 'library' && id === l.id)).join('')}${can.music ? sub('#/radio', 'radio', 'Radio', at === 'radio') : ''}</div>
    ${can.add ? tab('add', 'plus', 'Add') : ''}${tab('apps', 'apps', 'Apps')}${tab('people', 'people', 'People')}
    <span class="rail-sep"></span><div class="rail-foot">${can.root ? tab('server', 'server', 'Server', S.badge) : ''}${tab('account', 'user', 'Account')}</div>`;
}

// ── Drawing ──
const main = () => document.getElementById('main');
let gen = 0, lastPath = null, timers = [];
// Puts HTML in place, unless it is what is there. Open details, typed text and the focus survive.
export function setHTML(el, html) {
  if (!el || el.drawn === html) return;
  const open = new Set([...el.querySelectorAll('details[open] > summary')].map((x) => x.textContent));
  const f = document.activeElement, had = f && f !== el && el.contains(f), key = had && (f.id || f.dataset.k || (f.dataset.act && `${f.dataset.act} ${f.dataset.v ?? ''}`) || f.getAttribute('href'));
  el.innerHTML = html; el.drawn = html;
  el.querySelectorAll('details > summary').forEach((x) => { if (open.has(x.textContent)) x.parentElement.open = true; });
  widths(el);
  if (had && key) [...el.querySelectorAll('[id],[data-k],[data-act],a[href]')].find((x) => (x.id || x.dataset.k || (x.dataset.act && `${x.dataset.act} ${x.dataset.v ?? ''}`) || x.getAttribute('href')) === key)?.focus({ preventScroll: true });
}
const widths = (el) => el.querySelectorAll('[data-w]').forEach((n) => n.style.setProperty('--w', n.dataset.w));
export const put = (id, html) => setHTML(document.getElementById(id), html);
// Runs fn now and then for as long as this screen is up and seen. fn returns the next wait in ms, or false to stop.
export function poll(fn, first = 0) {
  const g = gen; let t = 0;
  const go = async () => {
    if (g !== gen) return;
    if (document.hidden) { document.addEventListener('visibilitychange', go, { once: true }); return; }
    let next; try { next = await fn(); } catch (e) { next = e.status === 401 ? false : 15_000; }
    if (g === gen && next !== false) { t = setTimeout(go, next); timers.push(() => clearTimeout(t)); }
  };
  t = setTimeout(go, first); timers.push(() => clearTimeout(t));
}
export const onLeave = (fn) => timers.push(fn);
export const go = (path) => { if (location.hash === '#' + path) render(); else location.hash = path; };
export function here() {
  const [path, q = ''] = (location.hash.slice(1) || '/home').split('?');
  const parts = path.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  return { path, parts, q: new URLSearchParams(q) };
}
let out = PAGE !== 'app';
export function signedOut() { if (out) return; out = true; S.status = S.me = null; S.libs = []; closeSheets(); render(); }
export function signedIn() { out = false; S.at = 0; render(); }

export async function render({ quiet = false, maxAge = 0 } = {}) {
  const g = ++gen;
  timers.splice(0).forEach((f) => f());
  const { path, parts, q } = here();
  const el = main(), moved = path !== lastPath;
  const slow = quiet ? 0 : setTimeout(() => { if (g === gen) { frame(parts); setHTML(el, page(`<div class="head"><div><h1 tabindex="-1" class="skel line">&nbsp;</h1></div></div>${loading()}`)); } }, S.status && !out ? 250 : 0);
  let html, after;
  try {
    if (!out) await base(maxAge);
    const r = await (out ? screens.gate(parts, q) : (screens[parts[0]] ?? screens.home)(parts.slice(1), q));
    if (typeof r === 'string') html = r; else if (r) ({ html, after } = r);
  } catch (e) {
    if (g !== gen) return;
    if (e.status === 401) { clearTimeout(slow); return; }
    if (e.status !== 0) console.error(e);
    html = e.status === 0
      ? page(banner('bad', 'nowifi', 'Can’t reach the server.', 'Nothing on this page could be loaded. Your libraries and apps are not affected by this page failing.', '<button type="button" class="btn quiet small" data-act="reload">Try again</button>'))
      : page(`${head('This page could not be opened')}${banner('bad', 'alert', 'Something went wrong.', esc(e.message), '<button type="button" class="btn quiet small" data-act="reload">Try again</button><a class="btn quiet small" href="#/home">Home</a>')}`);
  }
  clearTimeout(slow);
  if (g !== gen || html === undefined) return;
  frame(parts);
  el.drawn = null;
  setHTML(el, html);
  const h1 = el.querySelector('h1');
  document.title = `${h1 ? h1.textContent + ' · ' : ''}Rhapsode`;
  if (moved) { window.scrollTo(0, 0); if (lastPath !== null) h1?.focus({ preventScroll: true }); lastPath = path; }
  after?.();
}
function frame(parts) {
  document.body.classList.toggle('signed-out', out || !S.me);
  document.getElementById('rail').innerHTML = out || !S.me ? '' : rail(parts[0] ?? 'home', parts[1]);
}
export const again = () => render({ quiet: true });

// ── Sheets and toasts ──
export function sheet(html, { onClose } = {}) {
  closeSheets();
  const d = document.createElement('dialog');
  d.className = 'sheet';
  d.innerHTML = `<div class="in">${html}</div>`;
  const h = d.querySelector('h2'); if (h) { h.id = 'sheet-title'; d.setAttribute('aria-labelledby', 'sheet-title'); }
  widths(d);
  document.body.append(d);
  d.addEventListener('close', () => { const t = document.getElementById('toast'); if (d.contains(t)) document.body.append(t); d.remove(); onClose?.(); });
  d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
  d.showModal();
  return d;
}
export const closeSheets = () => document.querySelectorAll('dialog.sheet').forEach((d) => d.close());
// A question before something that matters. body is HTML. Resolves to false, or to the form's values.
export function ask(title, body, yes, { danger = true } = {}) {
  return new Promise((done) => {
    let answer = false;
    const d = sheet(`<h2>${esc(title)}</h2><form method="dialog"><div class="muted">${body}</div><div class="acts"><button type="button" class="btn quiet" data-act="close">Cancel</button><button class="btn${danger ? ' danger fill' : ''}">${esc(yes)}</button></div></form>`, { onClose: () => done(answer) });
    d.querySelector('form').addEventListener('submit', (e) => { answer = Object.fromEntries(new FormData(e.target)); });
    if (danger) d.querySelector('[data-act=close]').focus();
  });
}
let tt = 0;
export function toast(msg, bad = false) {
  const t = document.getElementById('toast'), open = document.querySelector('dialog.sheet[open]');
  // Inside a dialog's own layer, or it would be drawn (and read) behind it.
  if (open) { if (t.parentElement !== open) open.append(t); } else if (t.parentElement !== document.body) document.body.append(t);
  t.classList.toggle('bad', bad);
  t.setAttribute('role', bad ? 'alert' : 'status');
  t.textContent = msg; clearTimeout(tt); tt = setTimeout(() => { t.textContent = ''; }, bad ? 9000 : 3200);
}

// ── Clicks, forms, changes ──
async function run(table, name, el, ev) {
  const fn = table[name];
  if (!fn) return;
  const b = el.tagName === 'FORM' ? ev.submitter ?? el.querySelector('button:not([type=button])') : el.tagName === 'BUTTON' ? el : null;
  if (b?.getAttribute('aria-busy') === 'true') return;
  try {
    const p = fn(el, ev);
    if (p instanceof Promise && b) { b.setAttribute('aria-busy', 'true'); try { await p; } finally { b.removeAttribute('aria-busy'); } } else await p;
  } catch (e) {
    if (e?.name === 'AbortError' || e?.status === 401) return;
    if (!(e instanceof ApiError)) console.error(e);
    if (el.type === 'checkbox') el.checked = !el.checked;
    toast(e.message || 'That did not work.', true);
  }
}
export const values = (form) => Object.fromEntries(new FormData(form));
document.addEventListener('click', (ev) => {
  const el = ev.target.closest?.('[data-act]');
  if (el) { if (el.tagName !== 'A' || !el.hasAttribute('href')) ev.preventDefault(); run(acts, el.dataset.act, el, ev); }
});
document.addEventListener('submit', (ev) => { const n = ev.target.dataset.submit; if (n) { ev.preventDefault(); run(submits, n, ev.target, ev); } });
document.addEventListener('change', (ev) => { const el = ev.target.closest?.('[data-change]'); if (el) run(changes, el.dataset.change, el, ev); });
document.addEventListener('input', (ev) => { const el = ev.target.closest?.('[data-input]'); if (el) run(inputs, el.dataset.input, el, ev); });
// A picture that fails leaves its letter. ('error' does not bubble.)
document.addEventListener('error', (ev) => { if (ev.target instanceof HTMLImageElement && ev.target.closest('.pic')) ev.target.remove(); }, true);
window.addEventListener('hashchange', () => { closeSheets(); render({ maxAge: 10_000 }); });

export async function copy(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
Object.assign(acts, {
  close: () => closeSheets(),
  reload: () => render(),
  skip: (el, ev) => { ev.preventDefault(); main().focus(); },
  copy: async (el) => {
    if (!await copy(el.dataset.v)) { toast('This browser does not allow copying. Select the text instead.', true); return; }
    const was = el.textContent; el.textContent = 'Copied'; setTimeout(() => { el.textContent = was; }, 1500);
  },
  showpw: (el) => {
    const i = el.previousElementSibling, show = i.type === 'password';
    i.type = show ? 'text' : 'password'; el.textContent = show ? 'Hide' : 'Show';
    el.setAttribute('aria-label', el.getAttribute('aria-label').replace(/^\w+/, show ? 'Hide' : 'Show'));
  },
});
