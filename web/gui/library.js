// One library: its tabs, and everything about books. Podcasts and music have
// their own files; storage is the same for books and podcasts.
import { S, acts, ago, again, api, ask, back, banner, base, bytes, can, changes, empty, esc, field, go, hashOf, head, ic, inputs, kinds, length, lib, many, num, ok, page, picture, poll, provIcon, provName, put, render, rowButton, rows, screens, seg, sheet, closeSheets, st, submits, thread, toast, took, values, where } from './core.js';
import { amount, libState } from './home.js';
import { explain } from './connect.js';
import { folders as musicFolders, settings as musicSettings, scanAll } from './music.js';
import { activity as podActivity, shows } from './podcasts.js';

const TABS = { book: [['books', 'Books'], ['storage', 'Storage'], ['activity', 'Scans'], ['views', 'Views'], ['tools', 'Tools']], podcast: [['shows', 'Shows'], ['storage', 'Storage'], ['activity', 'Activity']], music: [['folders', 'Folders and scans'], ['settings', 'Settings']] };
const scanWords = { book: 'Scan now', podcast: 'Check feeds now', music: 'Scan now' };

screens.library = async (p, q) => {
  const l = lib(p[0]);
  if (!l) return page(`${back('#/libraries', 'Libraries')}${head('This library is not here')}<p class="note">It may have been removed, or it belongs to someone else.</p>`, true);
  const tabs = TABS[l.kind].filter(([id]) => id !== 'settings' || can.own), tab = tabs.some(([id]) => id === p[1]) ? p[1] : tabs[0][0];
  const body = await ({ books, storage, views, tools, shows, folders: musicFolders, settings: musicSettings, activity: l.kind === 'podcast' ? podActivity : scans })[tab](l, q);
  const { html, after } = typeof body === 'string' ? { html: body } : body;
  const mayScan = l.kind === 'podcast' || (l.kind === 'book' ? l.folders.length > 0 : can.own && l.folders.some((f) => f.scan));
  const facts = [amount(l), l.kind === 'book' && l.seconds ? length(l.seconds) : '', l.kind === 'book' && l.bytes ? bytes(l.bytes) : ''].filter(Boolean).join(' · ');
  const button = (cls) => (mayScan ? `<button type="button" class="btn ${cls}" data-act="scan" data-v="${esc(l.id)}">${scanWords[l.kind]}</button>` : '');
  return { after, html: page(`${back('#/libraries', 'Libraries')}
    <header class="head"><div><span class="kind">${ic[kinds[l.kind][0]]}${kinds[l.kind][1]}</span><h1 tabindex="-1">${esc(l.name)}</h1><p class="sub num" id="libfacts">${facts}</p></div><div class="acts only-narrow">${libState(l)}${button('quiet small')}</div></header>
    <nav class="tabs" aria-label="${esc(l.name)}">${tabs.map(([id, w]) => `<a href="#/library/${esc(l.id)}/${id}"${id === tab ? ' aria-current="page"' : ''}>${w}</a>`).join('')}</nav>
    <div class="cols"><div>${html}</div><aside class="only-wide"><div class="card"><h2>Status</h2>${libState(l) || st('ok', l.kind === 'podcast' ? 'Checked every hour' : 'Nothing to report')}
      <p class="muted small" data-pad>${l.kind === 'podcast' ? 'Each feed is checked every hour.' : l.kind === 'music' ? 'Each folder is looked at again every day.' : 'Scans are started by hand.'}</p>
      ${l.folders.length && (l.kind !== 'music' || can.own) ? `<ul class="rows" data-flush>${l.folders.map((f) => `<li><div class="row"><span class="ico">${provIcon(f)}</span><span class="w"><b>${esc(provName(f))}</b><span>${esc(where(f))}</span></span></div></li>`).join('')}</ul>` : ''}
      ${button('small wide') ? `<div class="acts" data-pad>${button('small wide')}</div>` : ''}</div></aside></div>`) };
};

// ── Scanning ──
// A book scan is one request that lives as long as the page that made it. So
// it is held here, outside any screen, and the screen shows how it is going.
const runs = {};
export function startScan(id) {
  if (runs[id]?.busy) return;
  const l = lib(id), r = runs[id] = { busy: true, at: Date.now(), had: l?.count ?? 0 };
  r.done = api(`/api/admin/libraries/${encodeURIComponent(id)}/scan`, { method: 'POST' })
    .then((report) => { r.report = report; }, (e) => { r.error = e.message; })
    .finally(async () => { r.busy = false; await ok(base()).catch(() => {}); if (location.hash.startsWith(`#/library/${id}`) && !document.querySelector('dialog[open]')) await render({ quiet: true, maxAge: 5000 }); else toast(r.error ? 'The scan failed' : 'The scan is done', !!r.error); });
}
window.addEventListener('beforeunload', (e) => { if (Object.values(runs).some((r) => r.busy) || job?.busy) e.preventDefault(); });
acts.scan = async (el) => {
  const l = lib(el.dataset.v);
  if (l.kind === 'music') { await scanAll(l); return; }
  if (l.kind === 'podcast') {
    toast('Checking the feeds you follow…');
    const r = await api(`/api/admin/libraries/${encodeURIComponent(l.id)}/scan`, { method: 'POST' });
    toast(r.feedsChecked ? `Checked ${many(r.feedsChecked, 'feed')}: ${many(r.added, 'new episode')}${r.errors.length ? `, ${num(r.errors.length)} not answering` : ''}` : 'Nothing to check: every feed was checked in the last five minutes');
    await again();
    return;
  }
  startScan(l.id);
  if (location.hash === `#/library/${l.id}/activity`) await again(); else go(`/library/${l.id}/activity`);
};

const plain = (reason) => (/listing not supported/i.test(reason) ? 'This storage can’t be listed, so it can’t be scanned. Name a file by its path under Add, or connect the storage another way.' : /moov/i.test(reason) ? `The file stops before its index (the “moov” part). It may still be uploading. (${reason})` : reason);
function report(r, at) {
  const errs = r.errors ?? [], n = r.errorCount ?? errs.length;
  const of = (f) => errs.filter((e) => e.folderId === f.folderId);
  const bad = (e) => `<div class="row"><span class="ico tone-bad">${ic.alert}</span><span class="w"><b>Could not be read</b><span class="mono">${esc(e.relPath || 'The folder itself')}</span><span>${esc(plain(e.reason))}</span></span></div>`;
  return `${banner(n ? 'bad' : 'ok', n ? 'alert' : 'check', `Last scan: finished ${ago(at)}${n ? ` with ${many(n, 'problem')}` : ''}.`, `Took ${took(r.durationMs)}. ${r.added ? `${many(r.added, 'book')} added` : 'Nothing new'}, ${num(r.skipped)} already in the library${n ? `, ${num(n)} could not be read` : ''}.`)}
    ${(r.folders ?? []).map((f) => `<div class="card"><h3>${esc(f.label)}</h3><p class="muted small num">${num(f.added)} added · ${num(f.skipped)} already in the library · ${many(f.errors, 'problem')}</p>${f.addedPaths.length || of(f).length ? `<ul class="rows" data-flush>${f.addedPaths.map((x) => `<li><div class="row">${ic.check}<span class="w"><b>${esc(x.split('/').filter(Boolean).at(-1))}</b><span class="mono">${esc(x)}</span></span></div></li>`).join('')}${f.added > f.addedPaths.length ? `<li><div class="here muted" data-herepad>and ${num(f.added - f.addedPaths.length)} more</div></li>` : ''}${of(f).map((e) => `<li>${bad(e)}</li>`).join('')}</ul>` : ''}</div>`).join('')}
    ${errs.filter((e) => !e.folderId).length ? `<div class="card flush">${rows(errs.filter((e) => !e.folderId).map(bad))}</div>` : ''}${n > errs.length ? `<p class="note">${num(n - errs.length)} more problems are not listed.</p>` : ''}`;
}
const running = (l, since, had, mine) => `<div class="banner work" role="status">${ic.thread}<div><b>Scanning, started ${ago(since)}.</b><p>${mine ? `${had != null && l.count > had ? `${many(l.count - had, 'book')} added so far. ` : ''}Keep this page open until it is done: closing it can stop the scan. What was added stays.` : 'Somebody started it on another page. The report appears here when it is done.'}</p></div></div>`;
async function scans(l) {
  const mine = runs[l.id], last = mine?.busy ? null : (await ok(api(`/api/admin/libraries/${encodeURIComponent(l.id)}/last-scan`)))?.scan;
  const busy = mine?.busy || last?.running;
  const top = mine?.busy ? running(l, mine.at, mine.had, true) : last?.running ? running(l, last.startedAt)
    : mine?.error || last?.error ? banner('bad', 'alert', 'The last scan failed.', esc(mine?.error ?? last.error))
      : last && !last.finishedAt ? banner('hold', 'clock', `The scan started ${ago(last.startedAt)} was cut off.`, 'The page that started it was closed, or the server stopped it. Books it had read are in the library; the next scan goes on with the rest.') : '';
  const rep = mine?.report ?? last?.report;
  return { html: `<div id="scanning">${top}</div>${rep && !busy ? report(rep, mine?.report ? mine.at + (mine.report.durationMs || 0) : last.reportAt) : ''}
      ${!rep && !top ? `<div class="card">${empty('search', 'No scan has been kept yet', l.folders.length ? 'The report of the next scan stays here.' : 'Connect storage first.')}</div>` : ''}
      <p class="note">A scan looks through each connected folder for audio files it does not know yet, and reads each new one. Each book shows up in apps as soon as it has been read. Books already in the library are not read again: for that, use Tools.</p>`,
  after: () => { if (busy) poll(async () => {
    await base();
    const now = lib(l.id);
    if (!now) return false;
    put('libfacts', [amount(now), length(now.seconds), bytes(now.bytes)].join(' · '));
    if (mine?.busy) put('scanning', running(now, mine.at, mine.had, true));
    else { const s = (await api(`/api/admin/libraries/${encodeURIComponent(l.id)}/last-scan`)).scan; if (!s?.running) { void again(); return false; } }
    return 5000;
  }, 4000); } };
}

// ── Books ──
const B = { id: '', items: [], q: '', show: 'all', n: 60, folders: [] };
const trouble = (b) => (b.is_missing ? ['bad', 'Not found in storage'] : b.chapter_count === 0 ? ['hold', 'No chapters'] : null);
const found = () => { const q = B.q.trim().toLowerCase(); return B.items.filter((b) => (B.show === 'all' || trouble(b)) && (!q || `${b.title} ${b.author_name} ${b.series_name} ${b.rel_path}`.toLowerCase().includes(q))); };
const nameOf = (b) => b.title || b.rel_path || 'Untitled';
const lvx = (b) => String(b.folder_id ?? '').startsWith('lvxf-'); // plays from LibriVox: no file of ours
const on = (b) => { if (lvx(b)) return ' · LibriVox'; const f = B.folders.find((x) => x.id === b.folder_id); return f && B.folders.length > 1 ? ` · ${esc(provName(f).replace(' (WebDAV)', ''))}` : ''; };
function bookList() {
  const list = found();
  return `${list.length ? `<div class="card flush">${rows(list.slice(0, B.n).map((b) => { const t = trouble(b); return `<button type="button" class="row" data-act="book" data-v="${esc(b.id)}">${picture(`/api/items/${encodeURIComponent(b.id)}/cover`, nameOf(b), hashOf(b.id))}<span class="w"><b>${esc(nameOf(b))}</b><span>${esc([b.author_name, b.series_name].filter(Boolean).join(' · '))}</span><span class="num">${many(b.chapter_count, 'chapter')} · ${length(b.duration_seconds)}${on(b)}</span>${t ? st(...t) : ''}</span><span class="end">${ic.more}</span></button>`; }))}</div>` : `<div class="card">${empty('search', B.show === 'all' ? 'Nothing matches' : 'No problems', B.show === 'all' ? '' : 'Every book was found in storage and has chapters.')}</div>`}
    <p class="note num" role="status">Showing ${num(Math.min(B.n, list.length))} of ${num(list.length)}${list.length !== B.items.length ? ` (${num(B.items.length)} in all)` : ''}.</p>
    ${list.length > B.n ? '<div class="acts"><button type="button" class="btn quiet small" data-act="morebooks">Show more</button></div>' : ''}`;
}
async function books(l, q) {
  const { items } = await api(`/api/admin/libraries/${encodeURIComponent(l.id)}/items?storage=1`);
  if (B.id !== l.id || q.get('show')) Object.assign(B, { id: l.id, q: '', show: q.get('show') === 'problems' ? 'problems' : 'all', n: 60 });
  B.items = items; B.folders = l.folders;
  if (!items.length) return `<div class="card">${empty('book', 'No books in this library yet', l.folders.length ? 'Books appear here after a scan finds them in the connected storage.' : 'Connect the storage your books are in.', l.folders.length ? (can.add ? '<a class="btn" href="#/add">Add books</a>' : '') : can.own ? `<a class="btn" href="#/connect/${esc(l.id)}">Connect storage</a>` : '')}</div>`;
  const bad = items.filter(trouble).length;
  return `<div class="searchbar"><input type="search" data-input="findbook" placeholder="Search title, author or series" aria-label="Search this library" value="${esc(B.q)}">${bad ? seg('show', 'Show', [['all', 'All'], ['problems', `Problems (${num(bad)})`]], B.show, 'showbooks') : ''}</div><div id="books">${bookList()}</div>`;
}
inputs.findbook = (el) => { B.q = el.value; B.n = 60; put('books', bookList()); };
changes.showbooks = (el) => { B.show = el.value; B.n = 60; put('books', bookList()); };
acts.morebooks = () => { B.n += 120; put('books', bookList()); };
const book = (id) => B.items.find((b) => b.id === id);
acts.book = (el) => {
  const b = book(el.dataset.v), n = b.file_ids.length, t = trouble(b), f = B.folders.find((x) => x.id === b.folder_id);
  sheet(`<h2>${esc(nameOf(b))}</h2><p class="muted">${esc(b.author_name ?? '')}</p>${t ? `<p data-pad>${st(...t)}</p>` : ''}
    <dl class="facts"><div><dt>Length</dt><dd>${length(b.duration_seconds)}<small>${many(b.chapter_count, 'chapter')}</small></dd></div><div><dt>${n === 1 ? 'File' : 'Files'}</dt><dd>${num(n)}<small>${bytes(b.size_bytes)}</small></dd></div>${f ? `<div><dt>Kept on</dt><dd>${esc(provName(f))}</dd></div>` : lvx(b) ? '<div><dt>Plays from</dt><dd>LibriVox</dd></div>' : ''}</dl><p class="note mono">${esc(b.rel_path)}</p>
    ${rows([...(n ? [rowButton('download', b.id, 'upload', 'Download', n > 1 ? `Saves all ${num(n)} files, one after another` : 'Saves the file to this device')] : []), ...(lvx(b) ? [] : [rowButton('reread', b.id, 'search', 'Read the file again', 'Chapters, length, title and cover are taken from the file once more')]),
    ...(can.own ? [rowButton('cover', b.id, 'book', 'Find a cover', 'For a book whose file has no picture in it'), rowButton('removebook', b.id, 'trash', lvx(b) ? 'Remove…' : 'Remove or delete…', lvx(b) ? 'Take it off the shelf' : 'Take it off the shelf, or delete its files as well')] : [])])}
    <div class="acts"><button type="button" class="btn quiet" data-act="close">Close</button></div>`);
};
acts.download = async (el) => {
  const b = book(el.dataset.v);
  closeSheets();
  for (const [i, f] of b.file_ids.entries()) {
    const a = document.createElement('a');
    a.href = `/api/items/${encodeURIComponent(b.id)}/file/${encodeURIComponent(f)}?download=1`; a.download = '';
    document.body.append(a); a.click(); a.remove();
    toast(b.file_ids.length > 1 ? `Download ${i + 1} of ${b.file_ids.length} started. Your browser may ask to allow several.` : 'Download started');
    if (i < b.file_ids.length - 1) await new Promise((r) => setTimeout(r, 800));
  }
};
acts.reread = async (el) => {
  const b = book(el.dataset.v);
  toast('Reading the file again…');
  const r = await api(`/api/admin/items/${encodeURIComponent(b.id)}/reprobe`, { method: 'POST' });
  closeSheets(); toast(`${nameOf(b)}: ${many(r.chapters, 'chapter')}${r.coverRefreshed ? ', new cover' : ''}`);
  await again();
};
acts.cover = async (el) => {
  const b = book(el.dataset.v);
  try { await api(`/api/admin/items/${encodeURIComponent(b.id)}/cover`, { body: {} }); closeSheets(); toast('Cover saved'); await again(); } catch (e) {
    if (e.status === 401) throw e;
    sheet(`<h2>Find a cover</h2>${banner('hold', 'alert', 'No cover was found for this book.', 'Paste the address of a picture to use instead.')}<form data-submit="coverurl" data-v="${esc(b.id)}">${field('Picture address', '<input type="url" name="url" required placeholder="https://">')}<div class="acts"><button type="button" class="btn quiet" data-act="close">Cancel</button><button class="btn">Use this picture</button></div></form>`);
  }
};
submits.coverurl = async (form) => { await api(`/api/admin/items/${encodeURIComponent(form.dataset.v)}/cover`, { body: { url: values(form).url.trim() } }); closeSheets(); toast('Cover saved'); await again(); };
acts.removebook = async (el) => {
  const b = book(el.dataset.v), f = B.folders.find((x) => x.id === b.folder_id), n = b.file_ids.length, mayDelete = f?.provider === 'pcloud_oauth' && f.profileId;
  const a = await ask(`Remove “${nameOf(b)}”?`, `<label class="check"><input type="radio" name="how" value="shelf" checked><span><b>Take it off the shelf</b><small>${lvx(b) ? 'It can be found again in Pholia’s search.' : `The files stay on ${esc(f ? provName(f) : 'the storage')}. The next scan puts the book back.`} Everyone’s place in it is lost.</small></span></label>
    ${mayDelete ? `<label class="check"><input type="radio" name="how" value="files"><span><b>Delete its files too</b><small>Deletes ${many(n, 'file')} (${bytes(b.size_bytes)}) from pCloud. This can’t be undone. If anything else is in the folder, the folder stays and Rhapsode says so.</small></span></label>` : lvx(b) ? '' : `<p class="note">Rhapsode can delete files on pCloud only. To delete these, do it on ${esc(f ? provName(f) : 'the storage')} itself, or the next scan brings the book back.</p>`}`, 'Remove');
  if (!a) return;
  const files = a.how === 'files';
  const r = await api(`/api/admin/items/${encodeURIComponent(b.id)}${files ? '?deleteFiles=1' : ''}`, { method: 'DELETE' });
  await again();
  if (files && r?.reason) toast(`Removed, but its ${r.reason}`, true);
  else if (files && !r?.folderDeleted && b.rel_path.includes('/')) toast(`Deleted ${many(r?.filesDeleted, 'file')}. Something else is still in its folder on pCloud, so the folder stays: the next scan may list it as a book.`, true);
  else toast(files ? 'Book and files deleted' : 'Taken off the shelf');
};

// ── Storage ──
const tests = {};
async function storage(l) {
  if (!l.folders.length) return `<div class="card">${empty('cloud', 'No storage connected', 'A library reads its files from storage you connect.', can.own ? `<a class="btn" href="#/connect/${esc(l.id)}">Connect storage</a>` : '')}</div>`;
  const remote = l.kind === 'podcast' && l.folders.every((f) => f.provider === 'remote');
  return `${l.folders.map((f) => folderCard(l, f)).join('')}
    ${!can.own ? '<p class="note">Only the owner can connect or remove storage.</p>' : l.kind === 'podcast' ? (remote ? `<div class="acts" data-pad><a class="btn" href="#/connect/${esc(l.id)}/pcloud">${ic.plus}Keep copies on pCloud</a></div><p class="note">Nothing changes for shows until you turn on “Keep a copy” for each.</p>` : '')
    : `<div class="acts" data-pad><a class="btn" href="#/connect/${esc(l.id)}">${ic.plus}Connect more storage</a></div><p class="note">A library can read from several places at once. The same book on two of them is listed twice, on purpose: each copy has its own place.</p>`}`;
}
export function storageActs(l, f) {
  const gone = f.provider === 'pcloud_oauth' && !f.profileId;
  return `${gone ? `<a class="btn small" href="#/connect/${esc(l.id)}/pcloud?folder=${encodeURIComponent(f.id)}">Connect it again</a>` : ''}${gone || ['remote', 'public_url'].includes(f.provider) ? '' : `<button type="button" class="btn quiet small" data-act="testsaved" data-v="${esc(f.id)}">Test connection</button>`}${l.kind === 'podcast' ? '' : `<button type="button" class="btn danger small" data-act="detach" data-v="${esc(f.id)}">Remove…</button>`}`;
}
function folderCard(l, f) {
  const account = S.status.profiles.find((x) => x.id === f.profileId)?.account_label, gone = f.provider === 'pcloud_oauth' && !f.profileId, t = tests[f.id];
  return `<div class="card"><div class="row wrap" data-bare><span class="ico">${provIcon(f)}</span><span class="w"><b>${esc(provName(f))}</b><span class="mono">${esc(where(f))}</span>${l.kind === 'book' ? `<span class="num">${many(f.stats?.bookCount, 'book')}${f.stats?.missingCount ? ` · ${num(f.stats.missingCount)} missing` : ''}${account ? ` · ${esc(account)}` : ''}</span>` : account ? `<span>${esc(account)}</span>` : ''}</span>
    <span class="end">${gone ? st('bad', 'Account disconnected') : ''}</span></div><div id="test-${esc(f.id)}">${t ?? ''}</div>
    ${can.own ? `<div class="acts" data-pad>${storageActs(l, f)}</div>` : ''}
    ${l.kind === 'podcast' && f.provider === 'pcloud_oauth' ? '<p class="note">New episodes of shows set to “Keep a copy” are copied here as they come out. Only pCloud can do this.</p>' : ''}</div>`;
}
const folderOf = (id) => { for (const l of S.libs) { const f = l.folders.find((x) => x.id === id); if (f) return { l, f }; } return {}; };
acts.testsaved = async (el) => {
  const { f } = folderOf(el.dataset.v), at = `test-${f.id}`;
  put(at, `<div data-pad>${banner('work', 'thread', 'Testing…', 'Asking for the folder’s contents.')}</div>`);
  try {
    const r = await api(`/api/admin/storage/folder/${encodeURIComponent(f.id)}/test`, { method: 'POST' });
    const [title, body] = r.ok ? [`${provName(f)} answered in ${(r.ms / 1000).toFixed(1)} s.`, `Signed in, and the folder can be listed: ${many(r.dirs, 'folder')} and ${many(r.files, 'file')} at its top.`] : explain(r.error, r.status, where(f).split('/')[0]);
    tests[f.id] = `<div data-pad>${banner(r.ok ? 'ok' : 'bad', r.ok ? 'check' : 'alert', title, r.ok ? esc(body) : body)}</div>`;
  } catch (e) { tests[f.id] = undefined; put(at, ''); throw e; }
  put(at, tests[f.id]);
  setTimeout(() => { delete tests[f.id]; }, 60_000);
};
acts.detach = async (el) => {
  const { l, f } = folderOf(el.dataset.v), n = (f.stats?.bookCount ?? 0) + (f.stats?.missingCount ?? 0), music = l.kind === 'music';
  const a = await ask(music ? 'Remove this folder?' : 'Remove this storage?', music ? '<p>Its songs disappear from apps at once. <b>No file is deleted.</b> Connect it again within 30 days and they come back with their stars and playlists.</p>'
    : n ? `<p>Its ${many(n, 'book')} ${n === 1 ? 'leaves' : 'leave'} the library, and everyone’s place in them is lost. <b>No file is deleted</b>: connect it again and scan, and the books come back.</p>` : '<p>It holds no books. No file is deleted.</p>', music ? 'Remove folder' : n ? `Remove storage and its ${many(n, 'book')}` : 'Remove storage');
  if (!a) return;
  await api(`/api/admin/storage/folder/${encodeURIComponent(f.id)}${n ? '?removeItems=1' : ''}`, { method: 'DELETE' });
  toast('Removed'); await again();
};

// ── Views ──
async function views(l) {
  const d = await api(`/api/admin/libraries/${encodeURIComponent(l.id)}/views`);
  const rule = (v) => [v.include_prefix && `Books under ${v.include_prefix}`, v.exclude_prefix && `Leaving out ${v.exclude_prefix}`, v.folder_id && 'One storage only'].filter(Boolean).join(', ') || 'Everything';
  const options = (none) => `<option value="">${none}</option>${d.suggestions.map((s) => `<option value="${esc(s.prefix)}">${esc(s.prefix)} (${num(s.count)})</option>`).join('')}`;
  return `<p class="muted">A view is part of this library shown to apps as a library of its own, for example one person’s Audible books. Nothing is moved, and this library still shows everything.</p>
    <div class="card flush" data-gap>${d.views.length ? rows(d.views.map((v) => `<div class="row"><span class="ico">${ic.shelves}</span><span class="w"><b>${esc(v.name)}</b><span class="num">${esc(rule(v))} · ${many(v.bookCount, 'book')}</span></span><span class="end">${can.own ? `<button type="button" class="btn danger small" data-act="rmview" data-v="${esc(v.id)}" aria-label="Remove ${esc(v.name)}">Remove</button>` : ''}</span></div>`)) : empty('shelves', 'No views yet', '')}</div>
    ${can.own ? `<form class="card" data-submit="addview" data-v="${esc(l.id)}"><h3>New view</h3>${field('Name', '<input type="text" name="name" maxlength="80" required placeholder="Shown in apps as a library">')}
      <div class="cols even" data-pad>${field('Only books under', `<select name="includePrefix" data-change="viewname">${options('(anything)')}</select>`)}${field('Leave out', `<select name="excludePrefix">${options('(nothing)')}</select>`)}</div><div class="acts" data-pad><button class="btn">Add view</button></div></form>` : ''}`;
}
changes.viewname = (el) => { const m = /^Audible\/([^/]+)\/$/.exec(el.value), n = el.form.elements.name; if (m && !n.value) n.value = `${m[1][0].toUpperCase()}${m[1].slice(1)}’s Audible`; };
submits.addview = async (form) => { const v = values(form); await api(`/api/admin/libraries/${encodeURIComponent(form.dataset.v)}/views`, { body: { ...v, name: v.name.trim() } }); toast('View added'); await again(); };
acts.rmview = async (el) => { if (!await ask('Remove this view?', '<p>Apps stop listing it. No book is touched.</p>', 'Remove view')) return; await api(`/api/admin/views/${encodeURIComponent(el.dataset.v)}`, { method: 'DELETE' }); toast('View removed'); await again(); };

// ── Tools ──
let job = null; // reading books again: {lib, busy, stop, done, total, now, rows}
const jobHtml = () => (!job ? '' : `<div class="card"><h3>Reading ${many(job.total, 'book')} again</h3><p class="muted small num" role="status">${job.busy ? `${num(job.done)} of ${num(job.total)} · ${esc(job.now)}` : `${job.stop ? 'Stopped' : 'Done'}: ${many(job.done, 'book')} read, ${num(job.good)} with chapters${job.bad ? `, ${num(job.bad)} failed` : ''}.`}</p>
  ${thread(job.total ? 100 * job.done / job.total : 100, job.busy ? 'moving' : '', 'Books read')}${job.busy ? '<p class="note">Keep this page open.</p><div class="acts" data-pad><button type="button" class="btn quiet small" data-act="stopjob">Stop</button></div>' : ''}
  ${job.rows.length ? `<details class="more"><summary>Book by book</summary><ul class="rows" data-flush>${job.rows.slice(-200).reverse().map(([good, t, w]) => `<li><div class="row"><span class="w"><b>${esc(t)}</b><span class="num">${esc(w)}</span>${good ? '' : st('bad', 'Failed')}</span></div></li>`).join('')}</ul></details>` : ''}</div>`);
async function tools(l) {
  const { items } = await api(`/api/admin/libraries/${encodeURIComponent(l.id)}/items?storage=1`);
  B.id = l.id; B.items = items; B.folders = l.folders;
  const few = items.filter((b) => b.chapter_count <= 1).length;
  const t = (title, sub, word, act, v = '') => `<div class="row wrap"><span class="w"><b>${title}</b><span>${sub}</span></span><span class="end"><button type="button" class="btn quiet small" data-act="${act}" data-v="${esc(v)}">${word}</button></span></div>`;
  return `<div id="job">${job?.lib === l.id ? jobHtml() : ''}</div><div class="card flush">${rows([
    t('Books listed twice', 'The same title and author more than once. Two copies on one storage is usually a mistake; one copy on each of two is usually meant.', 'Find duplicates', 'dupes', l.id),
    ...(few ? [t(`Books with one chapter or none (${num(few)})`, 'Reads those files again, in case chapters were missed.', 'Read them again', 'rereadmany', 'few')] : []),
    t('Missing covers', 'Takes the picture out of each book’s file and keeps it ready, so covers load at once. This does every library.', 'Fetch covers now', 'warm'),
    ...(items.length ? [t('Every book', `Reads all ${num(items.length)} books again. Only needed when something looks wrong everywhere: it takes several minutes and downloads a few megabytes of each book.`, 'Read every book again', 'rereadmany', 'all')] : [])])}</div><p class="note">None of these change a file. They only refresh what Rhapsode knows about it.</p>`;
}
acts.stopjob = () => { if (job) job.stop = true; };
acts.rereadmany = async (el) => {
  if (job?.busy) { toast('Books are being read already'); return; }
  const list = B.items.filter((b) => el.dataset.v === 'all' || b.chapter_count <= 1);
  if (el.dataset.v === 'all' && !await ask(`Read all ${num(list.length)} books again?`, `<p>Several minutes, and roughly ${bytes(list.length * 5 * 1024 ** 2)} read from your storage. Progress shows here, book by book. Nobody’s place is affected.</p>`, 'Read every book again', { danger: false })) return;
  const j = job = { lib: B.id, busy: true, stop: false, done: 0, good: 0, bad: 0, total: list.length, now: '', rows: [] };
  void (async () => {
    for (const b of list) {
      if (j.stop) break;
      j.now = nameOf(b); put('job', jobHtml());
      try {
        const r = await api(`/api/admin/items/${encodeURIComponent(b.id)}/reprobe`, { method: 'POST' });
        if (r.chapters > 1) j.good++;
        j.rows.push([true, nameOf(b), [many(r.chapters, 'chapter'), r.chapters <= 1 && 'none are written in the file', r.series && `series: ${r.series}`, r.coverRefreshed && 'cover refreshed'].filter(Boolean).join(' · ')]);
      } catch (e) { if (e.status === 401) { j.stop = true; break; } j.bad++; j.rows.push([false, nameOf(b), e.message]); }
      j.done++;
    }
    j.busy = false; put('job', jobHtml()); toast('Finished reading books again');
  })();
};
acts.warm = async () => {
  toast('Fetching covers…');
  const r = await api('/api/admin/covers/warm', { method: 'POST' });
  toast(`${many(r.warmed, 'cover')} fetched, ${num(r.skipped)} already kept${r.failed ? `, ${num(r.failed)} books have none` : ''}`);
};
acts.dupes = async (el) => {
  const { groups } = await api(`/api/admin/libraries/${encodeURIComponent(el.dataset.v)}/duplicates`);
  sheet(`<h2>Books listed twice</h2>${groups.length ? `<p class="muted">${num(groups.length)} found. Keep the longest copy: a shorter one is probably a download that was cut off.</p>` : `<div data-pad>${banner('ok', 'check', 'No title is listed more than once.')}</div>`}
    ${groups.map((g) => { const long = Math.max(...g.items.map((i) => i.duration_seconds)); return `<div class="card"><b>${esc(g.title || 'Untitled')}</b><p class="muted small">${esc(g.author ?? '')}${g.acrossBackends ? ' · on different storage, usually on purpose' : ' · on the same storage'}</p>${g.items.map((i) => `<div class="row wrap"><span class="w"><b class="num">${esc(i.backend)} · ${many(i.file_count, 'file')} · ${length(i.duration_seconds)} · ${bytes(i.size_bytes)}</b><span class="mono">${esc(i.rel_path)}</span></span><span class="end">${i.duration_seconds < long * .98 ? st('hold', 'Shorter') : ''}${B.items.some((b) => b.id === i.id) ? `<button type="button" class="btn quiet small" data-act="book" data-v="${esc(i.id)}">Open</button>` : ''}</span></div>`).join('')}</div>`; }).join('')}
    <div class="acts"><button type="button" class="btn" data-act="close">Done</button></div>`);
};
