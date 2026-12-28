// Radio: each person's own list of internet stations, kept by the music
// Worker. Any music app signed in as that person shows the same list. It is
// not a library: it has no files, no storage and no scans.
import { acts, again, api, ask, banner, can, closeSheets, empty, esc, field, hashOf, head, ic, many, num, page, picture, poll, put, rowButton, rows, screens, sheet, submits, toast, values } from './core.js';

const A = '/music/api/radio/';
const radio = (path, o) => api(A + path, { open: true, ...o }).catch((e) => { throw e.status === 401 ? Object.assign(e, { message: 'The music service does not know you yet. Sign out and in again.', status: 403 }) : e; });
const R = { list: [], order: false, q: '', found: null, away: '', tries: 0 };
const CODEC = { mp3: 'MP3', aac: 'AAC', opus: 'Opus', flac: 'FLAC', vorbis: 'Vorbis', ogg: 'Ogg' };
const codec = (c) => String(c ?? '').split(/( or )/).map((x) => CODEC[x.toLowerCase()] ?? x).join('');
// A station in several qualities is picked by the player, so its number is a ceiling. Nothing where nothing is known.
export const sound = (s) => [s.codec && codec(s.codec), s.kbps && `${s.hls ? 'up to ' : ''}${num(s.kbps)} kb/s`].filter(Boolean).join(' · ');
const canHls = () => !!document.createElement('audio').canPlayType('application/vnd.apple.mpegurl');

function list() {
  if (!R.list.length) return `<div class="card">${empty('radio', 'No stations yet', 'Find one below by its name, or add it by its address.')}</div>`;
  const row = (s, i) => `<div class="row${P.id === s.id ? ' on' : ''}">${picture(s.picture, s.name, hashOf(s.name), true)}<span class="w"><b>${esc(s.name)}</b><span class="num">${esc(sound(s))}</span></span><span class="end">${R.order
    ? `<button type="button" class="btn quiet small sq" data-act="up" data-v="${esc(s.id)}" aria-label="Move ${esc(s.name)} up"${i ? '' : ' disabled'}>${ic.up}</button><button type="button" class="btn quiet small sq" data-act="down" data-v="${esc(s.id)}" aria-label="Move ${esc(s.name)} down"${i < R.list.length - 1 ? '' : ' disabled'}>${ic.down}</button>`
    : `<button type="button" class="btn ${P.id === s.id ? '' : 'quiet '}small sq" data-act="listen" data-v="${esc(s.id)}" aria-label="${P.id === s.id ? 'Stop' : 'Listen to'} ${esc(s.name)}">${P.id === s.id ? ic.stop : ic.play}</button><button type="button" class="btn plain small sq" data-act="station" data-v="${esc(s.id)}" aria-label="Change ${esc(s.name)}">${ic.more}</button>`}</span></div>`;
  return `<div class="card flush">${rows(R.list.map(row))}</div>${R.list.length > 1 ? `<div class="acts" data-pad><button type="button" class="btn quiet small" data-act="order">${R.order ? 'Done' : 'Change the order'}</button></div>` : ''}`;
}
const have = (s) => R.list.some((x) => (s.uuid && x.uuid === s.uuid) || x.streamUrl === s.streamUrl);
function results() {
  if (R.away) return banner('hold', 'alert', 'No answer from the directory.', esc(R.away));
  if (!R.found) return '';
  if (!R.found.length) return `<div class="card">${empty('search', 'Nothing found', 'Try fewer words, or add the station by its address.')}</div>`;
  return `<div class="card flush">${rows(R.found.map((s, i) => `<div class="row">${picture(s.logo && `${A}logo?u=${encodeURIComponent(s.logo)}&sig=${encodeURIComponent(s.logoSig)}`, s.name, hashOf(s.name), true)}<span class="w"><b>${esc(s.name)}</b><span class="num">${esc([s.country, sound(s)].filter(Boolean).join(' · '))}</span></span><span class="end">${have(s) ? '<span class="st ok">In your list</span>' : `<button type="button" class="btn small" data-act="addfound" data-v="${i}" aria-label="Add ${esc(s.name)}">Add</button>`}</span></div>`))}</div>
    <p class="note" role="status">${many(R.found.length, 'station')} from the public Radio Browser directory. Codec and bitrate are what the directory says.</p>`;
}
const load = async () => { const d = await radio('stations'); R.list = d.stations; return d; };

screens.radio = async () => {
  const title = head('Radio', 'Internet stations. This list is yours alone: every music app you are signed in to shows it.');
  if (!can.music) return page(`${title}<p class="note">This server has no music service, which is what keeps stations.</p>`, true);
  let d;
  try { d = await load(); } catch (e) {
    if (e.status === 401) throw e;
    return page(`${title}${e.status === 404 ? banner('hold', 'clock', 'Radio is not ready on this server yet.', 'The music service has to be updated first.') : banner('bad', 'nowifi', 'The music service is not answering.', esc(e.message), '<button type="button" class="btn quiet small" data-act="reload">Try again</button>')}`, true);
  }
  R.tries = 0;
  return { html: page(`${title}<div id="stations">${list()}</div>
    <h2>Find a station</h2><form data-submit="findradio" role="search"><div class="searchbar"><input type="search" name="q" maxlength="100" placeholder="Name of a station, or a kind of music" aria-label="Search for a station" value="${esc(R.q)}"><button class="btn">Search</button></div></form><div id="found">${results()}</div>
    <details class="more"><summary>Add a station by its address</summary><form data-submit="addradio">${stationFields({})}<div class="acts" data-pad><button class="btn">Add station</button></div></form></details>`, true),
  // Codec and bitrate of a station that has none are looked up on the server; ask again while it does.
  after: () => { if (d.looking) poll(async () => { const n = await load(); put('stations', list()); return n.looking && ++R.tries < 6 ? 5000 : false; }, 3000); } };
};
const stationFields = (s) => `${field('Name', `<input type="text" name="name" maxlength="200" required value="${esc(s.name)}">`)}${field('Address of the stream', `<input type="text" name="streamUrl" inputmode="url" autocapitalize="none" spellcheck="false" required placeholder="https://" value="${esc(s.streamUrl)}">`, 'The sound itself, not the station’s web page. It often ends in .mp3, .aac, .pls or .m3u8.')}${field('Web page (optional)', `<input type="text" name="homepage" inputmode="url" autocapitalize="none" spellcheck="false" placeholder="https://" value="${esc(s.homepage)}">`)}`;
const redraw = async () => { const d = await load(); put('stations', list()); put('found', results()); if (d.looking) await again(); };

submits.findradio = async (form) => {
  R.q = values(form).q.trim(); R.away = '';
  if (R.q.length < 2) { R.found = null; put('found', ''); return; }
  put('found', '<div class="card" role="status" aria-label="Searching"><div class="skel block"></div><div class="skel block"></div></div>');
  try { R.found = (await radio(`directory?q=${encodeURIComponent(R.q)}${canHls() ? '&hls=1' : ''}`)).stations; } catch (e) { R.found = null; R.away = e.message; }
  put('found', results());
};
const added = (r, name) => toast(`${name} is in your list${r.https ? '' : '. It has no secure address, so here it plays through this server'}`);
acts.addfound = async (el) => { const s = R.found[Number(el.dataset.v)]; const r = await radio('stations', { body: { name: s.name, streamUrl: s.streamUrl, homepage: s.homepage, uuid: s.uuid, logo: s.logo, logoSig: s.logoSig } }); added(r, s.name); await redraw(); };
submits.addradio = async (form) => { const v = values(form); const r = await radio('stations', { body: v }); form.reset(); form.closest('details').open = false; added(r, v.name.trim()); await redraw(); };

acts.station = (el) => {
  const s = R.list.find((x) => x.id === el.dataset.v);
  sheet(`<h2>${esc(s.name)}</h2>${sound(s) ? `<p class="muted num">${esc(sound(s))}</p>` : ''}<form data-submit="savestation" data-v="${esc(s.id)}">${stationFields(s)}<div class="acts"><button type="button" class="btn quiet" data-act="close">Cancel</button><button class="btn">Save</button></div></form>
    ${rows([rowButton('rmstation', s.id, 'trash', 'Remove from my list', 'It leaves your music apps too')])}`);
};
submits.savestation = async (form) => { await radio(`stations/${encodeURIComponent(form.dataset.v)}`, { method: 'PATCH', body: values(form) }); closeSheets(); toast('Saved'); await redraw(); };
acts.rmstation = async (el) => {
  const s = R.list.find((x) => x.id === el.dataset.v);
  if (!await ask(`Remove “${s.name}”?`, '<p>It leaves this list and your music apps.</p>', 'Remove')) return;
  await radio(`stations/${encodeURIComponent(s.id)}`, { method: 'DELETE' });
  if (P.id === s.id) stop();
  toast('Removed'); await redraw();
};
acts.order = () => { R.order = !R.order; put('stations', list()); };
let saving = Promise.resolve();
const move = async (id, by) => {
  const i = R.list.findIndex((s) => s.id === id), j = i + by;
  if (j < 0 || j >= R.list.length) return;
  [R.list[i], R.list[j]] = [R.list[j], R.list[i]];
  put('stations', list());
  const b = document.querySelector(`[data-act=${by < 0 ? 'up' : 'down'}][data-v="${CSS.escape(id)}"]`);
  (b?.disabled ? b.parentElement.querySelector('button:not([disabled])') : b)?.focus();
  document.getElementById('toast').textContent = `${R.list[j].name}: place ${j + 1} of ${R.list.length}`;
  // One after another, or two quick presses could be saved in the wrong order.
  const ids = R.list.map((s) => s.id);
  saving = saving.catch(() => {}).then(() => radio('order', { method: 'PUT', body: { ids } }));
  await saving;
};
acts.up = (el) => { void move(el.dataset.v, -1).catch(failed); };
acts.down = (el) => { void move(el.dataset.v, 1).catch(failed); };
const failed = async (e) => { toast(e.message, true); await redraw(); };

// ── Listening ── goes on while other pages of this site are opened.
const P = { id: null, name: '', now: '', state: '', audio: null, timer: 0 };
const bar = () => {
  let el = document.getElementById('player');
  if (!P.id) { el?.remove(); document.body.classList.remove('playing'); return; }
  if (!el) { el = document.createElement('section'); el.id = 'player'; el.setAttribute('aria-label', 'Now playing'); document.body.append(el); document.body.classList.add('playing'); }
  const html = `<span class="ico">${ic.radio}</span><span class="w"><b>${esc(P.name)}</b><span>${esc(P.state || P.now || 'Playing')}</span></span><button type="button" class="btn quiet small" data-act="stopradio">${ic.stop}Stop</button>`;
  if (el.drawn !== html) { el.innerHTML = html; el.drawn = html; }
};
function stop() {
  clearInterval(P.timer);
  if (P.audio) { P.audio.onerror = P.audio.onplaying = P.audio.onwaiting = null; P.audio.pause(); P.audio.removeAttribute('src'); P.audio.load(); }
  Object.assign(P, { id: null, name: '', now: '', state: '' });
  bar(); put('stations', list());
}
acts.stopradio = () => stop();
acts.listen = async (el) => {
  const s = R.list.find((x) => x.id === el.dataset.v);
  if (P.id === s.id) { stop(); return; }
  stop();
  if (s.hls && !canHls()) { toast(`This browser can’t play ${s.name} (an HLS station). Safari can, and so can many music apps.`, true); return; }
  const a = P.audio ??= new Audio();
  Object.assign(P, { id: s.id, name: s.name, state: 'Connecting…' });
  bar(); put('stations', list());
  // Started inside the press, or a phone refuses it: the address comes a moment later.
  a.play().catch(() => {});
  const { url } = await radio(`stations/${encodeURIComponent(s.id)}/address`).catch((e) => { stop(); throw e; });
  if (P.id !== s.id) return;
  const broke = () => { if (P.id !== s.id) return; stop(); toast(`${s.name} can’t be played right now. The station may be off the air, or its address may have changed.`, true); };
  a.onplaying = () => { P.state = ''; bar(); };
  a.onwaiting = () => { P.state = 'Waiting for the station…'; bar(); };
  a.onerror = broke;
  a.src = url;
  a.play().catch((e) => { if (e.name !== 'AbortError') broke(); });
  const now = async () => { if (document.hidden) return; const n = await radio(`stations/${encodeURIComponent(s.id)}/now`).catch(() => null); if (P.id === s.id && n) { P.now = n.title ?? ''; bar(); } };
  void now(); P.timer = setInterval(now, 30_000);
};

