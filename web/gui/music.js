// A music library's folders and how their scans are going. The music Worker
// scans by itself (its own clock, once a minute), so everything here can be
// closed at any time.
import { S, acts, ago, again, api, ask, banner, base, can, clock, closeSheets, empty, esc, field, go, ic, lib, many, num, poll, provIcon, provName, put, st, submits, thread, toast, took, values, when, where } from './core.js';
import { storageActs } from './library.js';

export const isBusy = (s) => !!s && (s.phase !== 'idle' || !s.finishedAt);
const waiting = (s) => s.phase !== 'idle' && !!s.error && (s.retryAt ?? 0) > Date.now() - 90_000;
// errors could not be read; notes were read and are not music (an audiobook, a podcast, 90 minutes long).
const left = (s) => s.result?.errors?.length ?? 0;
const place = (f) => (f.provider === 'webdav' ? 'the NAS' : f.provider === 's3' ? 'the bucket' : 'pCloud');
export function folderState(f) {
  const s = f.scan;
  if (!s) return ['idle', f.known ? 'Scanned where the files are' : 'Not picked up yet'];
  if (waiting(s)) return ['hold', `Waiting for ${place(f)}`];
  if (s.phase !== 'idle') return ['work', 'Scanning'];
  if (!s.finishedAt) return ['work', 'First scan is about to start'];
  if (s.error) return ['bad', 'The last scan stopped'];
  return left(s) ? ['bad', `${many(left(s), 'file')} could not be read`] : ['ok', 'Up to date'];
}

const STAGES = [['list', 'Looking through the folder'], ['compare', 'Finding what changed'], ['probe', 'Reading the files'], ['send', 'Sorting into albums'], ['apply', 'Putting them in the library']];
function stages(s, held) {
  const now = STAGES.findIndex(([p]) => p === s.phase);
  const note = { list: s.listed ? `${many(s.listed, 'file')} found${s.phase === 'list' ? ' so far' : ''}` : '', compare: now > 1 ? `${many(s.toRead, 'file')} new or changed` : '', probe: s.toRead ? `${num(s.read)} of ${num(s.toRead)} read` : '', send: '', apply: now >= 2 ? 'Finished albums go in along the way, not only at the end' : '' };
  return `<ol class="stages">${STAGES.map(([p, w], i) => `<li class="${i < now ? 'done' : i === now ? `now${held ? ' hold' : ''}` : ''}"${i === now ? ' aria-current="step"' : ''}><span class="n" aria-hidden="true">${i < now ? '✓' : i + 1}</span><span>${w}${note[p] ? `<small class="num">${note[p]}</small>` : ''}</span></li>`).join('')}</ol>`;
}
// Songs already playable from a scan that is still going.
const shown = (s) => (s.shown?.songs ? `<dd class="num">${many(s.shown.songs, 'song')}<small>added ${ago(s.shown.at)}, more follow</small></dd>` : '<dd class="num">None yet<small>the first albums after about a minute of reading</small></dd>');
const inLibrary = (s) => `<div><dt>From this scan, in the library</dt>${shown(s)}</div>`;

function working(f) {
  const s = f.scan, held = waiting(s), who = place(f), pct = s.toRead ? 100 * s.read / s.toRead : 0, slow = (s.answerMs ?? 0) >= 2000;
  const reading = s.phase === 'probe', eta = reading && s.fileMs && s.read ? (s.toRead - s.read) * s.fileMs : 0;
  const bar = s.toRead ? thread(pct, held ? 'hold' : 'moving', 'Files read') : '';
  if (held) return `<div data-pad>${banner('hold', 'clock', `Waiting for ${who}.${s.answeredAt ? ` Its last answer was ${ago(s.answeredAt)}.` : ' It has not answered yet.'}`,
    `${s.retryAt > Date.now() ? `Trying again at ${clock(s.retryAt)}` : 'Trying again now'}${s.failures ? ` (try ${s.failures + 1} of ${s.maxFailures ?? 8}, then it stops until tomorrow)` : ''}. ${s.read ? `The ${many(s.read, 'file')} already read ${s.read === 1 ? 'is' : 'are'} kept, and the scan carries on from there.` : 'Nothing is lost by waiting.'}`,
    `<button type="button" class="btn small" data-act="scanfolder" data-v="${esc(f.id)}">Try now</button><button type="button" class="btn quiet small" data-act="testsaved" data-v="${esc(f.id)}">Test connection</button>`)}</div>
    ${bar}${s.toRead ? `<p class="muted small num">${num(s.read)} of ${many(s.toRead, 'file')} read${s.shown?.songs ? ` · ${many(s.shown.songs, 'song')} from this scan in the library` : ''}</p>` : ''}
    <h3 data-pad>What you can check</h3><ul class="muted small" data-list>${f.provider === 'webdav' ? `<li>Is the NAS switched on and awake?</li><li>Does <span class="mono">${esc(where(f).split('/')[0])}</span> open from outside your home? Rhapsode reaches it over the internet, not over your Wi-Fi.</li>` : f.provider === 's3' ? '<li>Is the access key still valid, and may it list and read this bucket?</li>' : '<li>pCloud is sometimes busy for a few minutes. If it goes on, disconnect the account under Libraries and connect it again.</li>'}
    <li>What went wrong: <span class="mono">${esc(s.error)}</span>${s.lastStatus ? ` (last answer: ${esc(s.lastStatus)})` : ''}</li></ul>${stages(s, true)}`;
  return `<p data-pad><b class="num">${reading ? `Reading files: ${num(s.read)} of ${num(s.toRead)}` : esc(STAGES.find(([p]) => p === s.phase)?.[1] ?? 'First scan is about to start')}</b>${s.startedAt && s.phase !== 'idle' ? ` <span class="muted">· started ${ago(s.startedAt)}</span>` : ''}</p>${bar}
    ${eta > 45_000 ? `<p class="muted small num">About ${took(eta)} left at this pace.</p>` : ''}
    ${reading ? `<dl class="facts">${s.fileMs ? `<div><dt>Pace</dt><dd class="num">1 file every ${s.fileMs < 950 ? 'second or less' : took(s.fileMs)}</dd></div>` : ''}${s.answerMs ? `<div><dt>${who === 'the NAS' ? 'The NAS answers in' : who === 'pCloud' ? 'pCloud answers in' : 'The bucket answers in'}</dt><dd class="num">${(s.answerMs / 1000).toFixed(1)} s${slow ? `<small>${st('hold', 'Slow')}</small>` : ''}</dd></div>` : ''}${inLibrary(s)}</dl>` : s.shown?.songs ? `<dl class="facts">${inLibrary(s)}</dl>` : ''}
    ${reading && slow ? `<div data-pad>${banner('hold', 'clock', `Why it is slow: ${who} takes ${Math.round(s.answerMs / 1000)} seconds to begin each answer.`, 'Each file needs a few requests to read its tags and length. Nothing is wrong, and whole files are not downloaded. Only a faster connection to it speeds this up.')}</div>` : ''}
    ${s.phase === 'idle' ? '<p class="muted small">It starts within a minute.</p>' : stages(s)}<p class="note">You can close this page. The scan runs on the server and picks up where it was if it is interrupted.</p>`;
}
function rested(f) {
  const s = f.scan, r = s.result, c = r?.counts, n = left(s);
  const change = c ? [[c.added, 'added'], [c.changed, 'changed'], [c.moved, 'moved'], [c.gone, 'gone']].filter(([x]) => x).map(([x, w]) => `${num(x)} ${w}`).join(', ') : '';
  const kinds = Object.entries(r?.unread ?? {}).map(([k, x]) => `${num(x)} .${esc(k)}`).join(', ');
  const again_ = `<button type="button" class="btn${n || s.error ? '' : ' quiet'} small" data-act="scanfolder" data-v="${esc(f.id)}">Scan now</button>`;
  const rowsOf = (list, tone) => `<ul class="rows" data-flush>${list.map((x) => `<li><div class="row"><span class="ico${tone}">${tone ? ic.alert : ic.note}</span><span class="w"><b class="mono">${esc(x.path)}</b><span>${esc(x.reason)}</span></span></div></li>`).join('')}</ul>`, notes = r?.notes ?? [];
  return `${s.error ? `<div data-pad>${banner('bad', 'alert', `The last scan stopped ${when(s.finishedAt)}.`, `${esc(s.error)}. ${s.nextAt ? `It is tried again by itself ${when(s.nextAt)}.` : ''}`, again_ + `<button type="button" class="btn quiet small" data-act="testsaved" data-v="${esc(f.id)}">Test connection</button>`)}</div>`
    : n ? `<div data-pad>${banner('bad', 'alert', `Finished ${when(s.finishedAt)} with ${many(n, 'file')} that could not be read.`, `${change ? `${change}. ` : ''}The rest can be played.`, again_)}</div>`
      : `<p class="muted small num" data-pad>Scanned ${ago(s.finishedAt)}${change ? ` · last change: ${change}` : ''} · looked at again every day</p><div class="acts" data-pad>${again_}</div>`}
    ${n ? `<details class="more" open><summary>Could not be read (${num(n)})</summary>${rowsOf(r.errors, ' tone-bad')}<p class="note">They are tried again on the next scan.</p></details>` : ''}
    ${notes.length ? `<details class="more"><summary>Not music, so left out (${num(notes.length)})</summary>${rowsOf(notes, '')}<p class="note">Files marked as audiobooks, speech or podcasts, and single files over 90 minutes, stay out of a music library.</p></details>` : ''}
    ${kinds ? `<p class="note num">Can’t be read from cloud storage yet, so not played: ${kinds}.</p>` : ''}`;
}
function card(l, f) {
  const s = f.scan, state = folderState(f);
  return `<div class="card"><div class="row wrap" data-bare><span class="ico">${provIcon(f)}</span><span class="w"><b>${esc(provName(f))}</b><span class="mono">${esc(where(f))}</span></span><span class="end">${st(...state)}</span></div>
    ${!s ? `<p class="muted small" data-pad>${f.known ? 'This folder is scanned by a program on the computer that holds it.' : 'The music service looks for new folders by itself, within a minute or so.'}</p>` : isBusy(s) ? working(f) : rested(f)}
    <div id="test-${esc(f.id)}"></div>${can.own ? `<details class="more"><summary>More</summary>${s && !isBusy(s) ? `<p class="muted small">Reading every file again is only needed when something looks wrong. Stars and playlists stay.</p>` : ''}<div class="acts" data-pad>${s && !isBusy(s) ? `<button type="button" class="btn quiet small" data-act="readall" data-v="${esc(f.id)}">Read every file again</button>` : ''}${storageActs(l, f)}</div></details>${second(f)}` : ''}</div>`;
}
const cards = (l) => `${S.musicStale ? banner('hold', 'clock', 'This may be out of date.', 'The music service could not ask Rhapsode what is connected. It tries again by itself.') : ''}${S.musicAway ? banner('bad', 'nowifi', 'The music service is not answering.', 'What is connected is listed below; songs and scans can’t be shown right now.') : ''}${l.folders.map((f) => card(l, f)).join('')}`;

export async function folders(l) {
  if (!l.folders.length) return `<div class="card">${empty('note', 'No music yet', can.own ? 'Connect the folder your music is in. Its scan starts within a minute.' : 'The owner of this library can connect a folder.', can.own ? `<a class="btn" href="#/connect/${esc(l.id)}">Connect storage</a>` : '')}</div>`;
  if (!can.own) return `<div class="card"><p class="num"><b>${l.count ? `${many(l.count, 'album')}, ${many(l.songs, 'song')}` : 'Nothing in it yet'}</b></p><p class="muted">Where the music is kept, and how its scans go, is shown to the owner.</p></div><p class="note">To listen, <a href="#/apps">connect a music app</a>.</p>`;
  return { html: `<div id="folders">${cards(l)}</div><div class="acts" data-pad><a class="btn" href="#/connect/${esc(l.id)}">${ic.plus}Connect more storage</a></div>
    <p class="note">To add music, put the files in a connected folder. It is looked at every day, or press Scan now. To listen, <a href="#/apps">connect a music app</a>.</p>`,
  after: () => poll(async () => {
    await base();
    const now = lib(l.id);
    if (!now) return false;
    put('folders', cards(now)); put('libfacts', `${many(now.count, 'album')}, ${many(now.songs, 'song')}`);
    return now.folders.some((f) => isBusy(f.scan) || !f.known) ? 4000 : 60_000;
  }, 4000) };
}
const ask4scan = (id, full = false) => api(`/music/api/sources/${encodeURIComponent(id)}/scan`, { body: full ? { full: true } : {}, open: true });
acts.scanfolder = async (el) => { await ask4scan(el.dataset.v); toast('The scan starts now'); await new Promise((r) => setTimeout(r, 700)); await again(); };
acts.readall = async (el) => {
  if (!await ask('Read every file again?', '<p>Only needed when something looks wrong. It takes as long as a first scan. Stars and playlists stay.</p>', 'Read every file again', { danger: false })) return;
  await ask4scan(el.dataset.v, true); toast('Reading every file again'); await again();
};
export async function scanAll(l) {
  const f = l.folders.filter((x) => x.scan);
  await Promise.all(f.map((x) => ask4scan(x.id)));
  toast(f.length ? 'The scan starts now' : 'This library has no folder to scan yet');
  if (location.hash === `#/library/${l.id}/folders` || location.hash === `#/library/${l.id}`) { await new Promise((r) => setTimeout(r, 700)); await again(); } else go(`/library/${l.id}/folders`);
}

export function settings(l) {
  return `<form class="card" data-submit="renamemusic" data-v="${esc(l.id)}">${field('Name', `<input type="text" name="name" maxlength="80" required value="${esc(l.name)}">`, 'Music apps show this name.')}<div class="acts" data-pad><button class="btn">Save</button></div></form>
    <details class="danger-zone"><summary>Remove this library</summary><p class="muted small">The library${l.folders.length ? ` and its ${many(l.folders.length, 'folder')} are` : ' is'} disconnected, and its music leaves every app. No file is deleted from your storage. Stars, ratings and playlists are forgotten after 30 days.</p><div class="acts" data-pad><button type="button" class="btn danger fill" data-act="rmmusic" data-v="${esc(l.id)}">Remove library</button></div></details>`;
}
// A second address of the same storage, for devices that reach it by themselves.
// Only a music Worker that knows of it sends `direct`, and only for WebDAV.
const second = (f) => (f.direct === undefined ? '' : `<details class="more"><summary>At home or over Tailscale</summary><form data-submit="directaddress" data-v="${esc(f.id)}">${field('Second address of this storage', `<input type="text" inputmode="url" name="address" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="https://nas.your-tailnet.ts.net" value="${esc(f.direct ?? '')}">`, 'A device that can reach it plays from there. Any other goes on playing through this server. Leave it empty to take it off.')}<div class="acts" data-pad><button class="btn small">Save</button></div></form></details>${f.directWorks === false ? `<p class="muted small">This storage can’t give out addresses for single songs (dufs can), so everything goes on coming through this server.</p>` : ''}`);
submits.directaddress = async (form) => {
  await api(`/music/api/sources/${encodeURIComponent(form.dataset.v)}/direct`, { method: 'PUT', body: values(form) });
  form.closest('details').open = false; toast('Saved'); await again();
};
submits.renamemusic = async (form) => {
  await api(`/api/admin/music/libraries/${encodeURIComponent(form.dataset.v)}`, { method: 'PATCH', body: { name: values(form).name.trim() } });
  toast('Saved'); await again();
};
acts.rmmusic = async (el) => {
  const l = lib(el.dataset.v);
  if (!await ask(`Remove “${l.name}”?`, '<p>Its music leaves every app at once. No file is deleted from your storage.</p>', 'Remove library')) return;
  await api(`/api/admin/music/libraries/${encodeURIComponent(l.id)}`, { method: 'DELETE' });
  closeSheets(); toast('Library removed'); go('/libraries');
};
