// AudioBookBay, through a torrent service (docs/ABB.md holds the rules this
// keeps: nothing on the service is deleted by itself, a second pass goes to
// the same folder as the first, and a folder is named from the release).
// Shown only to people who may add books.
import { acts, again, api, ask, back, banner, bytes, can, day, empty, esc, field, hashOf, head, length, many, num, ok, page, picture, put, rows, secret, sheet, st, submits, toast, values } from './core.js';
import { fetchLink, intoOptions, job, jobBox, libraryOf, scan, target } from './upload.js';

const A = { set: null, facets: null, q: '', lang: null, cat: '', fmt: '', mode: '', found: [], note: '', more: false, pageNo: 1, open: {}, busy: {}, rd: null, video: false };
let SERVICE = 'the torrent service';
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Whether to offer it: the server's owner allows it for each household. The
// routes refuse by themselves; this only decides what is shown.
export async function abbAllowed() {
  try { return (await api('/api/admin/abb/settings')).abbAllowed !== false; } catch (e) { if (e.status === 401) throw e; return true; }
}
export const abbRefused = () => page(`${back('#/add', 'Add')}${head('AudioBookBay')}${banner('hold', 'lock', 'This is not on for this library.', 'The person who runs this server can allow it.')}`, true);

export async function abb() {
  const [set, facets] = await Promise.all([api('/api/admin/abb/settings'), ok(api('/api/admin/abb/catalog/categories'))]);
  A.set = set; A.facets = facets?.total ? facets : null; SERVICE = set.debrid ? set.debridName : 'the torrent service';
  // Nearly every listing is English, and another language's copy of a well-known title would come first.
  A.lang ??= A.facets?.languages.some((l) => l.name === 'English') ? 'English' : '';
  const opts = (list, none, value, word = (x) => x) => `<option value="">${none}</option>${(list ?? []).map((x) => `<option value="${esc(x.name)}"${x.name === value ? ' selected' : ''}>${esc(word(x.name))} (${num(x.count)})</option>`).join('')}`;
  return { html: page(`${back('#/add', 'Add')}${head('AudioBookBay', '<span class="tag private">Private</span> Shown only to people who may add books here.')}
    ${set.debrid ? '' : banner('hold', 'key', 'No torrent service is set up.', set.canEdit ? 'Search works. To fetch a book, add a TorBox or Real-Debrid key under “Torrent service keys” below.' : 'Search works. The owner has to add a key before a book can be fetched.')}
    <form data-submit="abbsearch" role="search"><div class="card">${field('Into', `<select data-change="into">${intoOptions()}</select>`)}
      <div class="cols even" data-pad>${field('Search', `<input type="search" name="q" placeholder="Title or author, or a magnet link" value="${esc(A.q)}">`)}${field('Language', `<select name="lang">${opts(A.facets?.languages, 'Any language', A.lang)}</select>`)}</div>
      ${A.facets ? `<details class="more"><summary>Browse instead</summary><div class="cols even">${field('Category', `<select name="cat">${opts(A.facets.categories, `Latest of all (${num(A.facets.total)})`, A.cat)}</select>`)}${field('Format', `<select name="fmt">${opts(A.facets.formats, 'Any format', A.fmt, (x) => x.toUpperCase())}</select>`)}</div><div class="acts" data-pad><button type="button" class="btn quiet" data-act="abbbrowse">Browse the latest</button></div></details>` : ''}
      <div class="acts" data-pad><button class="btn">Search</button></div></div></form>
    <div id="abbfound">${results()}</div>${jobBox('abb', 'In progress')}
    <p class="note">This runs in this browser tab. If the tab closes, the download stays with ${esc(SERVICE)}: finish it from the list below.</p>
    ${set.debrid ? `<details class="more" id="rdbox"><summary>On ${esc(SERVICE)}</summary><div id="rd"><p class="muted small" role="status">Loading…</p></div><p class="muted small">Nothing here is ever deleted by itself: it is the only way to try a failed download again.</p></details>` : ''}
    ${set.canEdit ? `<details class="more"><summary>Torrent service keys</summary>${set.encryptionConfigured ? '' : banner('hold', 'lock', 'Keys can’t be kept yet.', 'The server has no SETTINGS_KEY secret to lock them with. On the computer that deploys Rhapsode: <span class="mono">openssl rand -base64 32 | npx wrangler secret put SETTINGS_KEY</span>')}
      <form data-submit="abbkeys">${secret('TorBox API key', 'tbToken', `From torbox.app/settings. ${set.tbTokenSet ? 'One is saved, and used: leave empty to keep it.' : 'Used when there is one.'}`, 'off')}${secret('Real-Debrid API token', 'rdToken', `From real-debrid.com/apitoken. ${set.rdTokenSet ? `One is saved${set.tbTokenSet ? ', used only without a TorBox key' : ''}: leave empty to keep it.` : ''}`, 'off')}<div class="acts" data-pad><button class="btn small">Save</button><button type="button" class="btn quiet small" data-act="abbtest">Test</button></div></form><div id="abbtest" data-pad></div></details>` : ''}
    ${can.own ? '<div class="acts" data-pad><a class="btn plain small" href="#/server/catalogue">The catalogue behind this search</a></div>' : ''}`, true), after: () => { if (set.debrid) void loadRd().catch(() => {}); } };
}

// ── Search and browse ──
function results() {
  if (!A.mode) return '';
  const row = (r, i) => {
    const facts = r.magnet ? 'Magnet link' : [r.format?.toUpperCase(), r.bitrate, r.sizeBytes && bytes(r.sizeBytes), r.language, r.posted && `posted ${r.posted}`, r.infoHash ? 'ready to fetch' : ''].filter(Boolean).join(' · ');
    const cover = r.cover && /^https?:/.test(r.cover) ? (r.coverCached ? r.cover : r.cover.replace(/^http:/, 'https:')) : '';
    return `<div class="row wrap">${picture(cover, r.title, hashOf(r.title))}<span class="w"><b>${esc(r.title)}</b><span class="num">${esc(facts)}</span>${r.inLibrary ? st('ok', 'In your library') : ''}</span><span class="end">${A.set?.debrid && can.add ? `<button type="button" class="btn ${r.inLibrary ? 'quiet ' : ''}small" data-act="abbget" data-v="${i}"${A.busy[i] ? ' disabled' : ''} aria-label="Get ${esc(r.title)}">${A.busy[i] ? 'Getting it' : r.inLibrary ? 'Get again' : 'Get'}</button>` : ''}${r.url ? `<button type="button" class="btn plain small" data-act="abbabout" data-v="${i}" aria-label="About ${esc(r.title)}">About</button>` : ''}</span></div>`;
  };
  return `<h2>${A.mode === 'search' ? 'Results' : 'Latest listings'}</h2>${A.note ? `<p class="note" data-padb>${A.note}</p>` : ''}${A.found.length ? `<div class="card flush">${rows(A.found.map(row))}</div>` : `<div class="card">${empty('search', 'Nothing found', A.lang ? `Only ${esc(A.lang)} was searched. Choose “Any language” to search everything.` : 'Try fewer words.')}</div>`}
    ${A.more ? '<div class="acts" data-pad><button type="button" class="btn quiet small" data-act="abbmore">Show more</button></div>' : ''}`;
}
const searching = () => put('abbfound', '<div class="card" data-pad role="status" aria-label="Searching"><div class="skel block"></div><div class="skel block"></div></div>');
const read = (form) => { const v = values(form); Object.assign(A, { q: v.q.trim(), lang: v.lang, cat: v.cat ?? '', fmt: v.fmt ?? '' }); };
const failed = (e) => { if (e.status === 401) throw e; A.mode = ''; put('abbfound', `<div data-pad>${banner('bad', 'alert', 'The search failed.', esc(e.message))}</div>`); };
submits.abbsearch = async (form) => {
  read(form);
  if (!A.q) return;
  searching(); A.busy = {}; A.more = false;
  if (/^magnet:\?/i.test(A.q)) {
    let title = ''; try { title = new URL(A.q).searchParams.get('dn')?.replace(/\+/g, ' ').trim() ?? ''; } catch { /* no name in it */ }
    Object.assign(A, { mode: 'search', note: '', found: [{ title: title || 'Magnet link', magnet: A.q }] });
  } else try {
    const r = await api(`/api/admin/abb/search?q=${encodeURIComponent(A.q)}&lang=${encodeURIComponent(A.lang)}`);
    Object.assign(A, { mode: 'search', found: r.results, note: [r.liveError && `AudioBookBay did not answer (${esc(r.liveError)}), so these come only from the listings kept here.`, r.filteredOut && `${many(r.filteredOut, 'result')} in other languages ${r.filteredOut === 1 ? 'is' : 'are'} not shown.`].filter(Boolean).join(' ') });
  } catch (e) { failed(e); return; }
  put('abbfound', results());
};
async function browse(n) {
  const r = await api(`/api/admin/abb/catalog/browse?${new URLSearchParams({ page: n, limit: 30, ...(A.cat ? { cat: A.cat } : {}), ...(A.lang ? { language: A.lang } : {}), ...(A.fmt ? { format: A.fmt } : {}) })}`);
  Object.assign(A, { mode: 'browse', note: '', pageNo: n, more: r.hasMore, found: n === 1 ? r.results : [...A.found, ...r.results] });
  put('abbfound', results());
}
acts.abbbrowse = async (el) => { read(el.form); A.busy = {}; searching(); try { await browse(1); } catch (e) { failed(e); } };
acts.abbmore = () => browse(A.pageNo + 1);
acts.abbabout = async (el) => {
  const r = A.found[Number(el.dataset.v)], d = await api(`/api/admin/abb/details?url=${encodeURIComponent(r.url)}`), big = r.coverOrig || r.cover;
  const facts = [d.author && `Written by ${d.author}`, d.narrators?.length && `Read by ${d.narrators.join(', ')}`, d.format, d.bitrate, d.length, d.abridged === true ? 'Abridged' : d.abridged === false ? 'Unabridged' : ''].filter(Boolean).join(' · ');
  sheet(`<h2>${esc(r.title)}</h2><p class="muted">${esc(facts)}</p>${big && /^https:/i.test(big) ? `<img class="bigcover" src="${esc(big)}" alt="" referrerpolicy="no-referrer">` : ''}${(d.description ?? '').split(/\n\n+/).filter(Boolean).map((x) => `<p data-pad>${esc(x)}</p>`).join('') || '<p class="note">The listing has no description.</p>'}
    <div class="acts">${/^https?:\/\//i.test(r.url) ? `<a class="btn quiet" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">Open the listing</a>` : ''}<button type="button" class="btn" data-act="close">Close</button></div>`);
};

// ── Keys ──
submits.abbkeys = async (form) => { const v = values(form); if (!v.tbToken && !v.rdToken) { toast('Type a key first.', true); return; } await api('/api/admin/abb/settings', { method: 'PUT', body: v }); toast('Saved'); await again(); };
acts.abbtest = async () => {
  const r = await api('/api/admin/abb/settings/test', { method: 'POST' });
  const say = (name, x, none, good) => (!x ? '' : !x.configured ? `<li>${name}: ${none}</li>` : `<li>${name}: ${x.ok ? good : 'it does not work'}${x.error ? `. ${esc(x.error)}` : ''}</li>`), until = (x) => (x?.premiumUntil ? `works, paid until ${day(x.premiumUntil)}` : 'works');
  put('abbtest', `<ul class="muted small" data-list role="status">${say('TorBox', r.tb, 'no key', until(r.tb))}${say('Real-Debrid', r.rd, 'no token', until(r.rd))}${say('AudioBookBay', r.abb, 'searched without an account, which is enough', 'signed in')}</ul>`);
};

// ── Choosing files ── resolves to the chosen files, or null.
function pick(name, files, asIs) {
  return new Promise((done) => {
    let answer = null;
    const groups = new Map();
    files.forEach((f, i) => { const parts = f.path.split('/').filter(Boolean), dir = parts.slice(0, -1).join('/') || '/'; groups.set(dir, [...(groups.get(dir) ?? []), { f, i, name: parts.at(-1) }]); });
    const on = (f) => (asIs ? !!f.selected : true);
    const d = sheet(`<h2>${esc(name)}</h2><p class="muted">Choose what to get. Each folder becomes one book; mp3 files in a folder are its chapters.</p><form>
      ${[...groups].map(([dir, list], g) => `<fieldset class="pickgroup"><legend><label class="check"><input type="checkbox" data-group="${g}"><span><b>${esc(dir)}</b><small class="num">${many(list.length, 'file')}, ${bytes(list.reduce((n, x) => n + (x.f.bytes || 0), 0))}</small></span></label></legend>${list.map((x) => `<label class="check"><input type="checkbox" name="f" value="${x.i}" data-in="${g}"${on(x.f) ? ' checked' : ''}><span>${esc(x.name)}<small class="num">${bytes(x.f.bytes)}${x.f.isArchive ? ' · archive' : ''}</small></span></label>`).join('')}</fieldset>`).join('')}
      <div class="acts"><button type="button" class="btn quiet" data-act="close">Cancel</button><button class="btn"></button></div></form>`, { onClose: () => done(answer) });
    const form = d.querySelector('form'), go = form.querySelector('.acts button:last-child'), chosen = () => [...form.querySelectorAll('[name=f]:checked')].map((b) => files[Number(b.value)]);
    const upd = () => {
      for (const g of form.querySelectorAll('[data-group]')) { const b = [...form.querySelectorAll(`[data-in="${g.dataset.group}"]`)], n = b.filter((x) => x.checked).length; g.checked = n === b.length; g.indeterminate = n > 0 && n < b.length; }
      const c = chosen(); go.disabled = !c.length; go.textContent = c.length ? `Get ${many(c.length, 'file')}, ${bytes(c.reduce((n, f) => n + (f.bytes || 0), 0))}` : 'Nothing chosen';
    };
    form.addEventListener('change', (e) => { const g = e.target.dataset.group; if (g !== undefined) form.querySelectorAll(`[data-in="${g}"]`).forEach((b) => { b.checked = e.target.checked; }); upd(); });
    form.addEventListener('submit', (e) => { e.preventDefault(); answer = chosen(); d.close(); });
    upd();
  });
}

// Where each chosen file goes, under the library's folder. The folders every
// chosen file shares are folded into the deepest of them; folders below that
// stay, so a pack becomes one folder per book; two m4b files side by side
// would be read as one broken book, so each gets a folder of its own. The
// same rule is in Pholia: change both.
export function plan(folderName, files) {
  const san = (s) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const split = files.map((f) => f.path.split('/').filter(Boolean));
  let depth = 0;
  while (split.every((p) => p.length > depth + 1 && p[depth] === split[0][depth])) depth++;
  const top = depth > 0 ? san(split[0][depth - 1]) : san(folderName), rels = split.map((p) => [top, ...p.slice(depth)].map(san)), dirOf = (r) => r.slice(0, -1).join('/');
  return files.map((f, i) => {
    const r = rels[i], name = r.at(-1), beside = rels.some((o, j) => j !== i && dirOf(o) === dirOf(r) && /\.(m4b|m4a|aac|mp3|flac|ogg|opus)$/i.test(o.at(-1)));
    return { id: f.id, dest: /\.(m4b|m4a|aac)$/i.test(name) && beside ? [...r.slice(0, -1), name.replace(/\.[^.]+$/, ''), name].join('/') : r.join('/'), bytes: f.bytes };
  });
}

// ── Getting ──
const call = async (path, body) => { const r = await api('/api/admin/abb/' + path, body === undefined ? {} : { body }); if (r?.error) throw new Error(r.error); return r; };
// The service allows about one request a second and one add spends several, so
// adds go one at a time, and a refusal for haste waits by itself.
const PACE = 1200, WAITS = [15, 30, 60, 60, 120];
async function add(magnet, fileId, j, word) {
  for (let n = 0; ; n++) {
    try { return await call('torrents', { magnet, fileId }); } catch (e) {
      if (!/429|too_many/i.test(e.message) || WAITS[n] === undefined) throw e;
      for (let left = WAITS[n]; left > 0; left--) { j.at(`${word}: ${SERVICE} asks for patience, trying again in ${left} s`); await wait(1000); }
    }
  }
}
acts.abbget = (el) => {
  const i = Number(el.dataset.v), r = A.found[i], list = A.found;
  A.busy[i] = true; put('abbfound', results());
  document.getElementById('jobs-abb-w')?.scrollIntoView({ block: 'nearest' });
  void get(r, target().id).catch(() => false).then(() => { if (A.found === list) { delete A.busy[i]; put('abbfound', results()); } void loadRd().catch(() => {}); });
};
async function get(r, folderId) {
  const j = job('abb', r.title, r.magnet ? 'Reading the magnet link' : 'Looking it up on AudioBookBay', false);
  try {
    const m = await call('resolve', r.magnet ? { magnet: r.magnet } : { url: r.url });
    j.at(`Asking ${SERVICE} what is in it`);
    const peek = await call('torrents', { magnet: m.magnet, inspect: true });
    let chosen = (peek.files ?? []).filter((f) => f.isAudio || f.isArchive);
    if (!chosen.length) throw new Error('There are no audio files in it.');
    if (chosen.length > 1) { j.at('Choose which files to get'); chosen = await pick(peek.name || m.title, chosen); if (!chosen) { j.done('Nothing was fetched', 'idle', 'Cancelled'); return false; } }
    const hash = /btih:([0-9a-f]{40})/i.exec(m.magnet ?? '')?.[1].toLowerCase() ?? '';
    const prior = await ok(api(`/api/admin/abb/grabs?${new URLSearchParams({ hash, title: m.title ?? '', folderName: m.folderName ?? '' })}`));
    let dest = m.folderName;
    if (prior?.previous?.dest) { dest = prior.previous.dest; j.at(`Fetched before: this goes into the same folder, “${dest}”`); } else if (prior?.matches?.length) {
      if (!await ask('You may have this book already', `<ul data-list>${prior.matches.map((x) => `<li><b>${esc(x.topFolder)}</b>: ${many(x.files, 'file')}, ${length(x.seconds)}. ${esc(x.reason)}</li>`).join('')}</ul><p data-pad>Getting it again puts a second copy on pCloud.</p>`, 'Get it anyway', { danger: false })) { j.done('It is in the library already', 'idle', 'Cancelled'); return false; }
    }
    const want = plan(dest, chosen), torrents = [];
    for (const [i, p] of want.entries()) {
      const word = `Adding file ${i + 1} of ${want.length}`;
      j.at(word);
      try { torrents.push({ id: (await add(m.magnet, p.id, j, word)).id, dest: p.dest }); } catch (e) { retryLater(p, m, hash, folderId, e); }
      if (i + 1 < want.length) await wait(PACE);
    }
    if (!torrents.length) throw new Error(`Nothing could be added to ${SERVICE}.`);
    return await track(torrents, folderId, j, { hash, title: m.title });
  } catch (e) { j.fail(e.message); return false; }
}
function retryLater(p, m, hash, folderId, err) {
  const j = job('abb', p.dest, '', false);
  j.fail(`Could not be added to ${SERVICE}: ${err.message}`);
  j.button('Try again', () => { j.again(); void add(m.magnet, p.id, j, 'Adding it').then((a) => track([{ id: a.id, dest: p.dest }], folderId, j, { hash, title: m.title })).catch((e) => retryLater(p, m, hash, folderId, e)); });
}
// Waits for the service, hands each finished file to pCloud, and scans once
// at the end when something still needs it. Never deletes on the service.
async function track(torrents, folderId, j, source) {
  const pending = new Map(torrents.map((t) => [t.id, { ...t, pct: 0, seen: -1, at: Date.now(), said: '' }])), fetches = [], every = Math.max(4000, torrents.length * 600);
  let needsScan = false, off = false, gaveUp = 0, ready = 0;
  const drop = j.button('Cancel', () => { off = true; j.at('Cancelling'); });
  const say = () => { const p = [...pending.values()], pct = (ready * 100 + p.reduce((n, x) => n + x.pct, 0)) / torrents.length, one = p[0]; j.at(torrents.length === 1 ? `On ${SERVICE}: ${one?.said ?? 'ready'}` : `On ${SERVICE}: ${num(ready)} of ${num(torrents.length)} files ready${one?.said ? ` · ${one.said}` : ''}`, pct, 'Downloading'); };
  say();
  while (pending.size) {
    await wait(every);
    if (off) { drop(); j.done(`It stays on ${SERVICE}: finish it from the list below`, 'idle', 'Cancelled'); return false; }
    for (const [id, p] of [...pending]) {
      let s;
      try { s = await api(`/api/admin/abb/torrents/${encodeURIComponent(id)}`); } catch (e) { if (e.status === 401) throw e; p.said = 'no answer just now, asking again'; continue; }
      if (s.error && !s.downloads) { pending.delete(id); gaveUp++; job('abb', p.dest, '', false).fail(s.error); continue; }
      if (s.progress !== p.seen) { p.seen = s.progress; p.at = Date.now(); }
      else if (s.status !== 'downloaded' && Date.now() - p.at > 20 * 60_000) { pending.delete(id); gaveUp++; job('abb', p.dest, '', false).fail(`No progress for 20 minutes (${many(s.seeders || 0, 'seeder')}). It is still on ${SERVICE}, to try again later.`); continue; }
      p.pct = s.progress || 0;
      p.said = `${Math.round(p.pct)}%${s.seeders != null ? ` · ${many(s.seeders, 'seeder')}` : ''}${s.speed ? ` · ${bytes(s.speed)}/s` : ''}`;
      if (s.status !== 'downloaded' || !s.downloads) continue;
      pending.delete(id); ready++;
      fetches.push((async () => {
        for (const d of s.downloads) {
          if (!d.isAudio && !d.isArchive) continue;
          if (d.ext === 'rar' || d.ext === '7z') { job('abb', d.filename, '', false).fail(`${SERVICE} made a ${d.ext} of it, which the server can’t unpack. Download it yourself and use “Upload from this device”.`); continue; }
          if (!await fetchLink('abb', folderId, d.download, p.dest, source)) needsScan = true;
        }
      })());
    }
    if (pending.size) say();
  }
  drop();
  if (!fetches.length) { j.fail(`Nothing came down. It is still on ${SERVICE}.`); return false; }
  j.at('pCloud is fetching it', 100, 'Copying');
  await Promise.all(fetches);
  if (needsScan && libraryOf(folderId)) await scan(folderId, j); else j.done(gaveUp ? `${num(gaveUp)} of ${many(torrents.length, 'file')} did not come down` : 'All of it is in the library', gaveUp ? 'hold' : 'ok');
  return !gaveUp;
}

// ── What is on the service ──
const VIDEO = /\b(2160p|1080[pi]|720p|480p|4k|uhd|x26[45]|h\.?26[45]|hevc|av1|xvid|divx|blu-?ray|bdrip|brrip|web-?dl|webrip|hdtv|hdrip|dvdrip|remux|hdr(10\+?)?|dolby[\s.]?vision|sdr|s\d{1,2}e\d{1,3}|season\s?\d+|complete series|yify|yts|rarbg|dts(-hd)?|truehd|atmos|ddp?\s?[57]\.1|aac\s?[57]\.1)\b|\.(mkv|mp4|avi|m2ts|ts)$/i, SPOKEN = /\b(audiobook|unabridged|abridged|narrated|m4b|mp3)\b/i;
async function loadRd() {
  let list;
  try { list = (await call('torrents')).torrents ?? []; } catch (e) { put('rd', `<p class="note">It could not be listed: ${esc(e.message)}</p>`); return; }
  // One torrent per file is added, so a book is all torrents of one release.
  const by = new Map();
  for (const t of list) { const k = t.hash || t.id; if (!by.has(k)) by.set(k, { key: k, hash: t.hash, name: t.filename, all: [], bytes: 0 }); const g = by.get(k); g.all.push(t); g.bytes += t.bytes || 0; }
  A.rd = [...by.values()].map((g) => { const live = g.all.filter((t) => !t.error), done = live.filter((t) => t.status === 'downloaded'); return { ...g, live, ready: done.length, video: VIDEO.test(g.name) && !SPOKEN.test(g.name), going: live.filter((t) => t.status !== 'downloaded') }; });
  drawRd();
}
function drawRd() {
  const shown = A.rd.filter((g) => A.video || !g.video), hidden = A.rd.length - shown.length;
  const sub = (g) => [g.going.length ? `Downloading, ${Math.round(g.going.reduce((n, t) => n + (t.progress || 0), 0) / g.going.length)}%` : g.live.length ? 'Finished' : 'Failed', `${num(g.ready)} of ${many(g.all.length, 'file')}`, g.bytes && bytes(g.bytes), g.going.length && many(Math.max(...g.going.map((t) => t.seeders || 0)), 'seeder'), g.all.length - g.live.length && `${num(g.all.length - g.live.length)} failed`].filter(Boolean).join(' · ');
  const b = (act, g, w, cls = 'quiet') => `<button type="button" class="btn ${cls} small" data-act="${act}" data-v="${esc(g.key)}">${w}</button>`;
  put('rd', `${shown.length ? `<ul class="rows">${shown.map((g) => `<li><div class="row wrap"><span class="w"><b>${esc(g.name)}</b><span class="num">${sub(g)}</span></span><span class="end">${g.live.length ? b('rdfinish', g, g.going.length ? 'Watch' : 'Finish') + b('rdpick', g, 'Choose files…') : ''}${b('rddelete', g, 'Delete', 'danger')}</span></div></li>`).join('')}</ul>` : `<p class="muted small">Nothing${A.rd.length ? ' that looks like an audiobook' : ''}.</p>`}${hidden || A.video ? `<div class="acts" data-pad><button type="button" class="btn plain small" data-act="rdvideo">${A.video ? 'Hide films and series' : `Show ${many(hidden, 'film or series', 'films and series')}`}</button></div>` : ''}`);
}
const group = (el) => A.rd.find((g) => g.key === el.dataset.v);
acts.rdvideo = () => { A.video = !A.video; drawRd(); };
acts.rddelete = async (el) => { const g = group(el); if (!await ask(`Delete “${g.name}” from ${SERVICE}?`, '<p>Then it can’t be finished from here any more. What is on pCloud already stays.</p>', 'Delete')) return; await Promise.all(g.all.map((t) => ok(api(`/api/admin/abb/torrents/${encodeURIComponent(t.id)}`, { method: 'DELETE' })))); toast(`Deleted from ${SERVICE}`); await loadRd(); };
acts.rdfinish = (el) => { void resume(group(el), target().id, false); };
acts.rdpick = (el) => { void resume(group(el), target().id, true); };
// Goes on with a release no tab is watching. With choose, files can be taken
// out (their torrents are deleted: the one deletion besides Delete) or added.
async function resume(g, folderId, choose) {
  const j = job('abb', g.name, `Checking on ${SERVICE}`, false);
  document.getElementById('jobs-abb-w')?.scrollIntoView({ block: 'nearest' });
  try {
    const infos = [];
    for (const t of g.live) { const s = await api(`/api/admin/abb/torrents/${encodeURIComponent(t.id)}`); if (!s.error || s.downloads) infos.push(s); }
    if (!infos.length) throw new Error('None of it can be used any more.');
    const all = infos[0].files ?? [], by = new Map();
    for (const s of infos) for (const f of s.selectedFiles ?? []) by.set(f.id, s.id);
    let chosen = all.filter((f) => by.has(f.id));
    if (choose) {
      const may = all.filter((f) => f.isAudio || f.isArchive).map((f) => ({ ...f, selected: by.has(f.id) }));
      if (!may.length) throw new Error('There are no audio files in it.');
      j.at('Choose which files to keep');
      chosen = await pick(g.name, may, true);
      if (!chosen) { j.done('Nothing was changed', 'idle', 'Cancelled'); return; }
    }
    if (!chosen.length) throw new Error('No file is chosen in it.');
    const want = new Set(chosen.map((f) => f.id)), hash = (infos[0].hash || g.hash || '').toLowerCase();
    if (choose) for (const s of infos) { const has = (s.selectedFiles ?? []).map((f) => f.id); if (has.length && !has.some((id) => want.has(id))) { await ok(api(`/api/admin/abb/torrents/${encodeURIComponent(s.id)}`, { method: 'DELETE' })); has.forEach((id) => by.delete(id)); } }
    const missing = chosen.filter((f) => !by.has(f.id)), magnet = `magnet:?xt=urn:btih:${hash}&dn=${encodeURIComponent(g.name)}`;
    for (const [i, f] of missing.entries()) {
      const word = `Adding file ${i + 1} of ${missing.length}`; j.at(word);
      try { by.set(f.id, (await add(magnet, f.id, j, word)).id); } catch (e) { job('abb', f.path, '', false).fail(`Could not be added: ${e.message}`); }
      if (i + 1 < missing.length) await wait(PACE);
    }
    // The torrent's own name, not the name of the one file it was cut down to:
    // that once scattered a book over three folders. And the folder it went to before wins.
    let name = (infos[0].originalFilename || g.name).replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'audiobook';
    const prior = await ok(api(`/api/admin/abb/grabs?hash=${encodeURIComponent(hash)}`));
    if (prior?.previous?.dest) name = prior.previous.dest;
    const torrents = new Map();
    for (const p of plan(name, chosen.filter((f) => by.has(f.id)))) if (!torrents.has(by.get(p.id))) torrents.set(by.get(p.id), p.dest);
    if (!torrents.size) throw new Error('There is nothing to wait for.');
    await track([...torrents].map(([id, dest]) => ({ id, dest })), folderId, j, { hash, title: name });
  } catch (e) { j.fail(e.message); }
  void loadRd().catch(() => {});
}
