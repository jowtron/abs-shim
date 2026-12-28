// Bringing files in: from this device, from a link, out of a zip. Each file is
// a row under "This session"; the rows live here, so they go on (and stay)
// while other pages of this site are opened.
import { S, acts, api, bytes, esc, lib, many, num, pcloudFolders, put, st, thread, where } from './core.js';

const jobs = new Map();
let n = 0;
const PAGE = { upload: 'jobs-upload', link: 'jobs-link', abb: 'jobs-abb' };
const row = (j) => `<li><div class="row job"><div class="w"><b>${esc(j.title)}</b>${j.sub ? `<span class="num">${esc(j.sub)}</span>` : ''}${j.busy && j.pct != null ? thread(j.pct, 'moving', j.title) : ''}<div class="tail">${st(...j.state)}${j.buttons.map((b, i) => `<button type="button" class="btn quiet small" data-act="jobdo" data-v="${j.id} ${i}">${esc(b.word)}</button>`).join('')}</div></div></div></li>`;
export const jobList = (kind) => { const l = [...jobs.values()].filter((j) => j.kind === kind); return l.length ? `<ul class="rows">${l.map(row).join('')}</ul>` : ''; };
let drawn = 0;
const draw = () => { if (drawn) return; drawn = setTimeout(() => { drawn = 0; for (const [k, id] of Object.entries(PAGE)) { put(id, jobList(k)); const w = document.getElementById(id + '-w'); if (w) w.hidden = !jobList(k); } }, 100); };
export const jobBox = (kind, title = 'This session') => `<div id="${PAGE[kind]}-w"${jobList(kind) ? '' : ' hidden'}><h2>${title}</h2><div class="card flush" id="${PAGE[kind]}" aria-live="off">${jobList(kind)}</div></div>`;
// page: whether closing the page would cut it off.
export function job(kind, title, sub = '', page = true) {
  const j = { id: ++n, kind, title, sub, pct: null, state: ['work', 'Working'], busy: true, page, buttons: [] };
  jobs.set(j.id, j);
  const set = (x) => { Object.assign(j, x); draw(); };
  draw();
  return {
    at: (said, pct, word) => set({ sub: said, ...(pct === undefined ? {} : { pct }), ...(word ? { state: ['work', word] } : {}) }),
    done: (said, tone = 'ok', word = 'Done') => set({ sub: said, busy: false, state: [tone, word], buttons: j.buttons.filter((b) => b.keep) }),
    fail: (said) => set({ sub: said, busy: false, state: ['bad', 'Failed'], buttons: j.buttons.filter((b) => b.keep) }),
    title: (t) => set({ title: t }),
    page: (p) => { j.page = p; },
    button: (word, fn, keep) => { const b = { word, fn, keep }; j.buttons.push(b); draw(); return () => { j.buttons = j.buttons.filter((x) => x !== b); draw(); }; },
    again: () => set({ busy: true, state: ['work', 'Working'], buttons: [] }),
  };
}
acts.jobdo = async (el) => { const [id, i] = el.dataset.v.split(' ').map(Number); await jobs.get(id)?.buttons[i]?.fn(); };
window.addEventListener('beforeunload', (e) => { if ([...jobs.values()].some((j) => j.busy && j.page)) e.preventDefault(); });

// ── Where to: a pCloud folder of a book library ──
let into = '';
export const targets = () => pcloudFolders('book').filter((f) => f.profileId);
export const target = () => targets().find((f) => f.id === into) ?? targets()[0];
export const intoOptions = () => targets().map((f) => `<option value="${esc(f.id)}"${f.id === target().id ? ' selected' : ''}>${esc(f.library.name)} · pCloud ${esc(where(f))}</option>`).join('');
export const setInto = (id) => { into = id; };
export const libraryOf = (folderId) => targets().find((f) => f.id === folderId)?.library.id;
const at = (id, what) => `/api/admin/storage/folder/${encodeURIComponent(id)}/${what}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const join = (dir, name) => { const d = (dir || '').replace(/^\/+|\/+$/g, ''); return d ? `${d}/${name}` : name; };
const intoName = (id) => S.libs.flatMap((l) => l.folders).some((f) => f.id === id) ? lib(libraryOf(id))?.name ?? 'the library' : 'the library';
function landed(j, r, id, relPath) {
  if (r.alreadyInLibrary) j.done('It was in the library already', 'ok', 'In the library');
  else if (r.itemId) j.done(`Added to ${intoName(id)}`, 'ok', 'In the library');
  else if (r.registerError) j.done(`Saved to pCloud, but no book was made from it: ${r.registerError}`, 'hold', 'Not a book');
  else j.done(/\.mp3$/i.test(relPath) ? 'Saved to pCloud. Scan the library once all its files are there.' : 'Saved to pCloud', 'ok', 'Saved');
  return !!(r.itemId || r.alreadyInLibrary);
}

// ── From this device ──
const AUDIO = /\.(m4b|m4a|aac|mp3|opus|ogg)$/i;
let waiting = 0, queue = Promise.resolve();
export function uploadAll(id, files, dir) {
  waiting += files.length;
  // One after another: side by side they only slow each other down.
  for (const f of files) { const j = job('upload', f.name, 'Waiting for its turn'); queue = queue.then(() => upload(id, f, dir, j).catch((e) => j.fail(e.message))).then(() => { waiting--; return scanFor(id, []); }); }
}
async function upload(id, file, dir, j) {
  if (/\.(zip|rar)$/i.test(file.name)) { await archive(id, file, dir, j); return; }
  if (!AUDIO.test(file.name)) { j.fail('Not an audio file that audiobooks come in (m4b, m4a, mp3, opus) and not a zip or rar. Nothing was sent.'); return; }
  if (await send(id, file, join(dir, file.name), j) !== null) await scanFor(id, [file.name]);
}
// Loose mp3 files are chapters of one book, so a scan makes the book, once they are all there.
let mp3 = new Set();
async function scanFor(id, names) {
  if (names.some((x) => /\.mp3$/i.test(x))) mp3.add(id);
  if (waiting || !mp3.has(id)) return;
  mp3.delete(id);
  await scan(id, job('upload', 'Looking for new books'));
}
export async function scan(id, j) {
  j.at('Scanning the library, so that mp3 files become a book', null, 'Scanning');
  try { const r = await api(`/api/admin/libraries/${encodeURIComponent(libraryOf(id))}/scan`, { method: 'POST' }); j.done(r.added ? `${many(r.added, 'book')} added to ${intoName(id)}` : `Nothing new was found${r.errors?.length ? `; ${many(r.errors.length, 'file')} could not be read` : ''}`, r.errors?.length ? 'hold' : 'ok'); } catch (e) { j.fail(`The scan failed: ${e.message}. Scan the library again from its own page.`); }
}
async function send(id, blob, relPath, j) {
  const t0 = Date.now();
  try {
    j.at('Starting', 0, 'Uploading');
    const { uploadId, chunkSize } = await api(at(id, 'upload/init'), { body: { relPath } });
    const size = chunkSize || 8 * 1024 * 1024;
    for (let off = 0; off < blob.size; off += size) {
      const piece = blob.slice(off, off + size);
      // One bad moment of the connection must not lose an hour of upload: the same piece may be sent again.
      for (let tries = 0; ; tries++) {
        try { await api(`${at(id, 'upload/chunk')}?${new URLSearchParams({ uploadId, offset: off })}`, { method: 'POST', body: piece, headers: { 'Content-Type': 'application/octet-stream' } }); break; } catch (e) {
          if (tries >= 3 || (e.status && e.status < 500 && e.status !== 429)) throw e;
          j.at(`Trying a piece again: ${e.message}`); await wait(3000 * (tries + 1));
        }
      }
      const sent = Math.min(off + size, blob.size), speed = sent / ((Date.now() - t0) / 1000), left = (blob.size - sent) / speed;
      j.at(`${bytes(sent)} of ${bytes(blob.size)} · ${bytes(speed)}/s${left > 5 ? ` · about ${left < 90 ? `${Math.round(left)} s` : `${Math.round(left / 60)} min`} left` : ''}`, 100 * sent / blob.size);
    }
    j.at('Saving', 100, 'Saving');
    return landed(j, await api(at(id, 'upload/save'), { body: { uploadId, relPath, registerAsBook: true } }), id, relPath);
  } catch (e) {
    j.fail(`${e.message} Nothing was added.`);
    j.button('Try again', () => { j.again(); void send(id, blob, relPath, j).then((r) => (r === null ? null : scanFor(id, [relPath]))); });
    return null;
  }
}
// zip and rar are unpacked here, in a worker (vendor/libarchive).
let unpacker;
async function archive(id, file, dir, j) {
  let entries;
  try {
    j.at('Reading what is in it', null, 'Unpacking');
    unpacker ??= import('/gui/vendor/libarchive/libarchive.js').then((m) => { m.Archive.init(); return m.Archive; });
    const a = await (await unpacker).open(file);
    entries = (await a.getFilesArray()).filter((x) => AUDIO.test(x.file.name) && !/^__MACOSX/.test(x.path ?? ''));
  } catch (e) { unpacker = undefined; j.fail(`It could not be opened: ${e?.message ?? e}`); return; }
  if (!entries.length) { j.fail('There are no audio files in it. Nothing was sent.'); return; }
  const names = [], base = file.name.replace(/\.[^.]+$/, '');
  // Loose chapters in the zip need a folder of their own to be one book.
  if (!dir && entries.some((x) => !x.path && /\.mp3$/i.test(x.file.name))) dir = base;
  for (const [i, x] of entries.entries()) {
    const inner = join((x.path ?? '').replace(/^\/+|\/+$/g, ''), x.file.name);
    j.at(`Unpacking: file ${i + 1} of ${num(entries.length)}`, 100 * i / entries.length, 'Unpacking');
    const e = job('upload', inner);
    // One at a time, so only one unpacked file is in memory.
    try { if (await send(id, await x.file.extract(), join(dir, inner), e) !== null) names.push(inner); } catch (err) { e.fail(`Could not be unpacked: ${err?.message ?? err}`); }
  }
  j.done(`${many(entries.length, 'audio file')} taken out of it`);
  await scanFor(id, names);
}

// ── pCloud fetches it itself ── true when a book was made (or was there).
export function nameIn(url) { try { const s = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() || ''); return /\.[a-z0-9]{2,4}$/i.test(s) ? s : ''; } catch { return ''; } }
export async function fetchLink(kind, id, url, relPath, source) {
  const j = job(kind, relPath, 'Asking pCloud to fetch it'), t0 = Date.now(), secs = () => { const s = Math.round((Date.now() - t0) / 1000); return s < 90 ? `${s} s` : `${Math.round(s / 60)} min`; };
  try {
    // This can take a minute: pCloud is slow to answer while it is busy writing.
    const tick = setInterval(() => j.at(`Asking pCloud to fetch it · ${secs()}`), 3000);
    let s;
    try { s = await api(at(id, 'fetch-url/start'), { body: { url, relPath, sourceHash: source?.hash, sourceTitle: source?.title } }); } finally { clearInterval(tick); }
    let last = 0, bad = 0;
    j.at(s.resumed ? 'pCloud had part of it and goes on' : 'pCloud is fetching it', null, 'Downloading');
    while (!s.alreadyComplete) {
      await wait(3000);
      const q = new URLSearchParams({ relPath: s.relPath, lastSize: last, ...(s.expectedSize ? { expectedSize: s.expectedSize } : {}) });
      let p;
      try { p = await api(`${at(id, 'fetch-url/progress')}?${q}`); if (p.error) throw new Error(p.error); bad = 0; } catch (e) {
        if (e.status === 401 || ++bad >= 6) throw new Error(`pCloud stopped saying how it is going: ${e.message}`);
        j.at(`No answer about it just now (${bad} of 6), asking again`); continue;
      }
      if (p.finished) break;
      if (Date.now() - t0 > 3_600_000) throw new Error('After an hour pCloud had not finished. Is the address a direct link to the file?');
      if (p.status === 'pending') j.at(`Waiting for pCloud · ${secs()}${s.expectedSize ? ` · ${bytes(s.expectedSize)}` : ''}`);
      else j.at(p.size ? `pCloud has ${bytes(p.downloaded)} of ${bytes(p.size)}` : `pCloud has ${bytes(p.downloaded)} so far`, p.size ? 100 * p.downloaded / p.size : null);
      last = p.downloaded || 0;
    }
    j.at('Making a book of it', 100, 'Saving');
    const r = await api(at(id, 'fetch-url/finish'), { body: { relPath: s.relPath, registerAsBook: true } });
    if (!r.itemId && !r.registerError && /\.zip$/i.test(s.relPath)) { j.page(false); return await unzip(j, id, s.relPath); }
    return landed(j, r, id, s.relPath);
  } catch (e) { j.fail(e.message); return false; }
}
// On the server, so it goes on if the page is closed.
async function unzip(j, id, relPath) {
  await api(at(id, 'extract/start'), { body: { relPath, deleteArchive: true } });
  let bad = 0;
  for (;;) {
    let x;
    try { x = await api(`${at(id, 'extract/status')}?relPath=${encodeURIComponent(relPath)}`); bad = 0; } catch (e) { if (++bad >= 6) throw e; await wait(2500); continue; }
    const all = x.entries ?? [], now = all.find((e) => e.status === 'running'), failed = all.filter((e) => e.status === 'error');
    if (x.status === 'done') {
      const books = all.filter((e) => e.itemId).length;
      j.done(`${many(all.length - failed.length, 'file')} unpacked${books ? `, ${many(books, 'book')} added` : ''}${failed.length ? `. ${num(failed.length)} failed: ${failed[0].error ?? ''}` : ''}${x.error ? `. ${x.error}` : ''}`, failed.length ? 'hold' : 'ok');
      return all.length > 0 && all.every((e) => e.itemId);
    }
    if (x.status === 'error' || (x.error && !all.length)) throw new Error(x.error || 'It could not be unpacked.');
    j.at(all.length ? `Unpacking on the server: file ${Math.min(all.length, (x.next || 0) + 1)} of ${num(all.length)}${now?.size ? ` · ${Math.round(100 * now.uploaded / now.size)}%` : ''}` : 'Reading what is in the zip', all.length ? 100 * (x.next || 0) / all.length : null, 'Unpacking');
    await wait(2500);
  }
}
