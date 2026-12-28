// A podcast library: its shows, what is being copied and analysed, and adding
// a show. A show is stored once per library and each person follows it or not.
import { S, acts, again, ago, api, ask, back, banner, can, changes, empty, esc, field, hashOf, head, ic, inputs, lib, many, num, ok, page, picture, put, rows, sheet, st, submits, thread, toast, values } from './core.js';

const D = { lib: '', list: [], q: '' };
const money = (n) => (Number(n) ? `$${n < 0.01 ? Number(n).toFixed(3) : Number(n).toFixed(2)}` : '$0');
const load = async (l) => { D.lib = l.id; D.list = (await api(`/api/admin/libraries/${encodeURIComponent(l.id)}/podcasts`)).podcasts; return D.list; };
const hasCloud = () => !!lib(D.lib)?.folders.some((f) => f.provider === 'pcloud_oauth' && f.profileId);
const cover = (p) => picture(`/api/items/${encodeURIComponent(p.library_item_id)}/cover`, p.title || p.feed_url, hashOf(p.library_item_id), true);
function followed(p) {
  const n = Number(p.followers) || 0;
  if (!n) return p.previewed_at ? 'Nobody follows it: only looked at. It goes by itself 30 days after it was last opened.' : 'Nobody follows it, so its feed is not checked';
  const others = (p.follower_names ?? []).filter((x) => x !== S.me.username);
  return `${p.following ? 'You follow it' : 'You don’t follow it'}${can.own ? (others.length ? ` · followed by ${others.map(esc).join(', ')}` : '') : ` · ${many(n, 'follower')}`}`;
}
const matches = () => { const q = D.q.trim().toLowerCase(); return D.list.filter((p) => !q || `${p.title} ${p.author}`.toLowerCase().includes(q)); };
const list = () => (matches().length ? `<div class="card flush">${rows(matches().map((p) => `<button type="button" class="row" data-act="show" data-v="${esc(p.library_item_id)}">${cover(p)}<span class="w"><b>${esc(p.title || p.feed_url)}</b>${p.author ? `<span>${esc(p.author)}</span>` : ''}<span class="num">${many(p.on_show, 'episode')}${p.archived ? ` · ${many(p.archived, 'copy', 'copies')} kept` : ''} · checked ${ago(p.last_episode_check)}</span><span>${followed(p)}${p.private ? ' <span class="tag">Private</span>' : ''}</span>${p.last_error ? st('bad', 'Feed not answering') : ''}</span><span class="end">${ic.more}</span></button>`))}</div>` : `<div class="card">${empty('search', 'No show matches')}</div>`);

export async function shows(l) {
  await load(l);
  if (!D.list.length) return `<div class="card">${empty('mic', 'No shows yet', 'Search for a podcast, paste a feed address, or bring a list from another app.', '<a class="btn" href="#/add/podcast">Add a show</a>')}</div>`;
  return `<div class="acts" data-padb><a class="btn small" href="#/add/podcast">${ic.plus}Add a show</a><a class="btn quiet small" href="/api/libraries/${encodeURIComponent(l.id)}/opml" download="${esc(l.name)}.opml">Export the list (OPML)</a></div>
    ${D.list.length > 8 ? `<div class="searchbar"><input type="search" data-input="findshow" placeholder="Search shows" aria-label="Search shows" value="${esc(D.q)}"></div>` : ''}<div id="shows">${list()}</div>
    <p class="note">A show is kept once for the whole library, and each person follows it or not. Your lists in apps show only what you follow.</p>`;
}
inputs.findshow = (el) => { D.q = el.value; put('shows', list()); };
const show = (id) => D.list.find((p) => p.library_item_id === id);
const toggle = (act, id, on, title, sub) => `<label class="switch"><span><b>${title}</b><br><span class="muted small">${sub}</span></span><input type="checkbox" role="switch" data-change="${act}" data-v="${esc(id)}"${on ? ' checked' : ''}></label>`;
acts.show = (el) => {
  const p = show(el.dataset.v), id = p.library_item_id, cloud = hasCloud();
  const runs = [`${num(p.analysed)} done`, p.analysing && `${num(p.analysing)} waiting or running`, p.analysis_errors && `${num(p.analysis_errors)} failed`, p.analysis_runs && `${many(p.analysis_runs, 'run')}, ${money(p.analysis_cost)}`, p.analysis_island && `running on ${esc(p.analysis_island)}`].filter(Boolean).join(' · ');
  sheet(`<h2>${esc(p.title || p.feed_url)}</h2><p class="muted num">${p.author ? `${esc(p.author)} · ` : ''}${many(p.on_show, 'episode')} listed, ${num(p.in_feed)} in the feed</p>
    ${p.last_error ? `<div data-pad>${banner('bad', 'alert', 'The feed is not answering.', `${esc(p.last_error)}. It is tried again by itself.`)}</div>` : ''}
    ${toggle('follow', id, p.following, 'Follow', 'It is in your lists, and its new episodes are yours to play. Your place is kept if you stop.')}
    ${can.own || p.following ? toggle('private', id, p.private, 'Private', 'Only people who follow it see it. Other members don’t.') : ''}
    ${can.add && cloud ? toggle('keepcopy', id, p.archive, 'Keep a copy of new episodes', `Copied to pCloud as they come out${p.archive ? `: ${num(p.archived)} kept${p.archiving ? `, ${num(p.archiving)} being copied` : ''}${p.archive_errors ? `, ${num(p.archive_errors)} failed` : ''}` : ''}.`) + (p.archive ? `<div class="acts"><button type="button" class="btn quiet small" data-act="copyall" data-v="${esc(id)}">Copy every earlier episode too…</button></div>` : '') : ''}
    ${can.add ? `${field('Find chapters and inserted ads', `<select data-change="analyse" data-v="${esc(id)}">${[['', 'Automatic'], ['on', 'Always'], ['off', 'Never']].map(([v, w]) => `<option value="${v}"${(p.analyse || '') === v ? ' selected' : ''}>${w}</option>`).join('')}</select>`, `New episodes are transcribed on the server’s own machine. ${runs}.`)}${p.analysis_last_error ? `<p class="note">Last failure: ${esc(p.analysis_last_error)}</p>` : ''}` : ''}
    <div class="acts">${can.add ? `<button type="button" class="btn quiet" data-act="checkshow" data-v="${esc(id)}">Check for new episodes</button>` : ''}<button type="button" class="btn" data-act="close">Done</button></div>
    ${can.own ? `<details class="danger-zone"><summary>Delete this show for everyone</summary><form data-submit="rmshow" data-v="${esc(id)}"><p class="muted small">It leaves every member’s list, and everyone’s place in it goes with it. To take it off only your own list, turn off Follow.</p>${p.archived ? `<label class="check"><input type="checkbox" name="files"><span>Also delete its ${many(p.archived, 'kept copy', 'kept copies')} from pCloud</span></label>` : ''}<button class="btn danger fill">Delete show</button></form></details>` : ''}`, { onClose: () => { if (D.touched) { D.touched = false; void again(); } } });
};
const media = (el, body) => api(`/api/items/${encodeURIComponent(el.dataset.v)}/media`, { method: 'PATCH', body });
changes.follow = async (el) => { await api(`/api/podcasts/${encodeURIComponent(el.dataset.v)}/follow`, { method: 'PUT', body: { follow: el.checked } }); D.touched = true; toast(el.checked ? 'You follow it' : 'It left your lists'); };
changes.private = async (el) => { await api(`/api/podcasts/${encodeURIComponent(el.dataset.v)}/private`, { method: 'PUT', body: { private: el.checked } }); D.touched = true; toast(el.checked ? 'Only its followers see it' : 'Everyone in the library sees it'); };
changes.keepcopy = async (el) => { await media(el, { archive: el.checked }); D.touched = true; toast(el.checked ? 'New episodes will be copied to pCloud' : 'No more copies. The ones kept stay.'); };
changes.analyse = async (el) => { await media(el, { analyse: el.value || null }); D.touched = true; toast('Saved'); };
acts.checkshow = async (el) => { const r = await api(`/api/podcasts/${encodeURIComponent(el.dataset.v)}/checknew`); D.touched = true; toast(r.episodes.length ? many(r.episodes.length, 'new episode') : 'Nothing new'); };
acts.copyall = async (el) => {
  const id = encodeURIComponent(el.dataset.v), a = await api(`/api/podcasts/${id}/archive`);
  if (!a.toCopy) { toast('Every episode is there already'); return; }
  const mins = Math.ceil((a.queueAhead + a.toCopy) / 3) * 2 + 4;
  if (!await ask(`Copy ${many(a.toCopy, 'earlier episode')} to pCloud?`, `<p>Every episode in the feed that is not there yet. 3 are copied every 2 minutes, so this takes about ${mins < 60 ? `${mins} minutes` : `${(mins / 60).toFixed(1)} hours`}. If you allow notifications in Pholia, you get one when it is done.</p>`, 'Copy them all', { danger: false })) return;
  const r = await api(`/api/podcasts/${id}/archive`, { body: {} });
  toast(`${many(r.queued, 'episode')} waiting to be copied`); await again();
};
submits.rmshow = async (form) => {
  const p = show(form.dataset.v), files = !!values(form).files;
  if (!await ask(`Delete “${p.title || 'this show'}” for everyone?`, `<p>${files ? `Its ${many(p.archived, 'kept copy', 'kept copies')} on pCloud ${p.archived === 1 ? 'is' : 'are'} deleted too. This can’t be undone.` : 'Everyone’s place in it is lost. Copies on pCloud stay.'}</p>`, 'Delete show')) return;
  await api(`/api/admin/items/${encodeURIComponent(p.library_item_id)}${files ? '?deleteFiles=1' : ''}`, { method: 'DELETE' });
  toast('Show deleted'); await again();
};

export async function activity(l) {
  await load(l);
  const [runs, hosts] = can.add ? await Promise.all([ok(api(`/api/analysis/runs?limit=0&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC')}`)), ok(api('/api/analysis/hosts'))]) : [];
  const bad = D.list.filter((p) => p.last_error), mine = D.list.filter((p) => p.following), last = Math.max(0, ...mine.map((p) => p.last_episode_check || 0));
  const sum = (k) => D.list.reduce((n, p) => n + (Number(p[k]) || 0), 0), kept = sum('archived'), doing = sum('archiving'), failed = sum('archive_errors');
  const now = new Date(), month = runs?.months.find((m) => m.month === `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`), t = runs?.totals, going = runs?.active.filter((a) => a.state === 'running').length ?? 0;
  const via = { worker: 'Rhapsode', pcloud: 'pCloud', home: 'Home' };
  return `${bad.length ? `${banner('bad', 'alert', `${many(bad.length, 'feed is', 'feeds are')} not answering.`, 'Each is tried again by itself, less often the longer it fails.')}<div class="card flush" data-gap>${rows(bad.map((p) => `<button type="button" class="row" data-act="show" data-v="${esc(p.library_item_id)}">${cover(p)}<span class="w"><b>${esc(p.title || p.feed_url)}</b><span>${esc(p.last_error)}</span></span><span class="end">${ic.more}</span></button>`))}</div>` : banner('ok', 'check', 'Every feed answered.', last ? `The shows you follow were last checked ${ago(last)}.` : '')}
    ${kept || doing || failed || hasCloud() ? `<div class="card"><h3>Copies being kept</h3><p class="muted small num">${many(kept, 'episode')} on pCloud · ${num(doing)} being copied · ${num(failed)} failed</p>${doing ? `${thread(100 * kept / (kept + doing), 'moving', 'Copying episodes')}<p class="muted small">3 episodes every 2 minutes.</p>` : ''}</div>` : ''}
    ${t ? `<div class="card"><h3>Chapters and inserted ads</h3><p class="muted small">Episodes are transcribed to line up chapters and find ads a host inserts.</p>${t.runs || runs.active.length ? `<dl class="facts"><div><dt>All shows</dt><dd class="num">${many(t.runs, 'run')}${t.failed ? `<small>${num(t.failed)} failed</small>` : ''}</dd></div><div><dt>Audio</dt><dd class="num">${(t.audioSeconds / 3600).toFixed(1)} h</dd></div><div><dt>Cost</dt><dd class="num">${money(t.costUsd)}<small>${month ? `this month ${money(month.costUsd)}, ${many(month.runs, 'run')}` : 'none this month'}${t.costUnknownRuns ? `, ${num(t.costUnknownRuns)} not recorded` : ''}</small></dd></div><div><dt>Now</dt><dd class="num">${num(going)} running<small>${num(runs.active.length - going)} waiting</small></dd></div></dl>` : '<p class="muted small" data-pad>None has been done yet.</p>'}
      ${hosts?.hosts.length ? `<details class="more"><summary>Ads by host</summary><div class="scrollx" tabindex="0" role="region" aria-label="Ads by host"><table class="t num"><thead><tr><th>Host</th><th>Fetched by</th><th class="r">Seen</th><th class="r">Analysed</th><th class="r">With ads</th><th class="r">Average ad time</th></tr></thead><tbody>${hosts.hosts.map((h) => `<tr><td>${esc(h.name)}</td><td>${esc(via[h.via] ?? h.via)}</td><td class="r">${num(h.seen)}</td><td class="r">${num(h.analysed)}</td><td class="r">${h.analysed ? `${num(h.withInserted)} (${Math.round(100 * h.withInserted / h.analysed)}%)` : ''}</td><td class="r">${h.analysed ? `${Math.round(h.avgInsertedSeconds)} s` : ''}</td></tr>`).join('')}</tbody></table></div></details>` : ''}</div>` : ''}`;
}

// ── Adding a show ──
const F = { q: '', found: null, err: '', done: {}, into: '', opml: '' };
const podLibs = () => S.libs.filter((l) => l.kind === 'podcast');
const target = () => lib(F.into) ?? podLibs()[0];
// Apple refuses the Worker's shared addresses, so its directory is asked from
// here, by each person's own. A feed address, or Apple failing, goes to the server.
async function search(term) {
  const country = (/-([A-Za-z]{2})\b/.exec(navigator.language)?.[1] ?? 'au').toLowerCase();
  if (!/^https?:\/\//i.test(term)) try {
    const r = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term, entity: 'podcast', media: 'podcast', country, limit: '25' })}`, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (r.ok) {
      const seen = new Set();
      return ((await r.json()).results ?? []).filter((x) => { const k = x.feedUrl?.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, ''); return k && !seen.has(k) && seen.add(k); })
        .map((x) => ({ id: x.collectionId, artistId: x.artistId, title: x.collectionName, artistName: x.artistName, genres: x.genres ?? [], cover: x.artworkUrl600 || x.artworkUrl100 || '', trackCount: x.trackCount, feedUrl: x.feedUrl, pageUrl: x.collectionViewUrl }));
    }
  } catch { /* the server asks another directory */ }
  return api(`/api/search/podcast?term=${encodeURIComponent(term)}&country=${country}`);
}
const key = (u) => String(u ?? '').toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');
function found() {
  if (F.err) return banner('bad', 'alert', 'The search failed.', esc(F.err));
  if (!F.found) return `<div class="card">${empty('search', 'Search, or paste a feed address', 'Results come from Apple’s podcast directory. A private feed address works too: mark the show Private afterwards, so other members don’t see it.')}</div>`;
  if (!F.found.length) return `<div class="card">${empty('search', 'Nothing found', 'Try fewer words, or paste the address of its feed.')}</div>`;
  const mine = new Set(D.list.filter((p) => p.following).map((p) => key(p.feed_url)));
  return `<div class="card flush">${rows(F.found.map((r, i) => `<div class="row">${picture(/^https:/i.test(r.cover ?? '') && r.cover, r.title, hashOf(r.title), true)}<span class="w"><b>${esc(r.title)}</b><span class="num">${esc([r.artistName, r.trackCount && many(r.trackCount, 'episode'), r.genres?.[0]].filter(Boolean).join(' · '))}</span></span><span class="end">${F.done[r.feedUrl] || mine.has(key(r.feedUrl)) ? st('ok', F.done[r.feedUrl] ?? 'Following') : `<button type="button" class="btn small" data-act="followfound" data-v="${i}" aria-label="Follow ${esc(r.title)}">Follow</button>`}</span></div>`))}</div>`;
}
export async function addShow() {
  const libs = podLibs(), l = target();
  if (!l) return page(`${back('#/add', 'Add')}${head('Add a show')}<div class="card">${empty('mic', 'No podcast library yet', can.own ? 'Make one first. It needs no storage.' : 'The owner has not made one.', can.own ? '<a class="btn" href="#/libraries/new">Make a library</a>' : '')}</div>`, true);
  await load(l);
  return page(`${back(can.add ? '#/add' : `#/library/${l.id}`, can.add ? 'Add' : l.name)}${head('Add a show')}
    ${libs.length > 1 ? `<div data-padb>${field('Into', `<select data-change="podlib">${libs.map((x) => `<option value="${esc(x.id)}"${x === l ? ' selected' : ''}>${esc(x.name)}</option>`).join('')}</select>`)}</div>` : ''}
    <form data-submit="podsearch" role="search"><div class="searchbar"><input type="search" name="q" placeholder="Name of a podcast, or its feed address" aria-label="Search for a podcast" value="${esc(F.q)}"><button class="btn">Search</button></div></form>
    ${can.add && hasCloud() ? '<label class="check"><input type="checkbox" id="podkeep"><span>Keep a copy of new episodes on pCloud<small>Otherwise episodes play from their publisher and nothing is kept.</small></span></label>' : ''}
    <div id="podfound">${found()}</div>
    <h2>Bring a list from another app</h2><div class="card"><p class="muted">Most podcast apps can export your subscriptions as an OPML file.</p><div class="acts" data-pad><label class="btn quiet file">${ic.upload}Choose an OPML file<input type="file" accept=".opml,.xml,text/xml,text/x-opml" data-change="opml"></label></div><div id="opml">${F.opml}</div></div>`, true);
}
changes.podlib = async (el) => { F.into = el.value; await again(); };
submits.podsearch = async (form) => {
  F.q = values(form).q.trim(); F.err = ''; F.found = null;
  if (!F.q) { put('podfound', found()); return; }
  put('podfound', '<div class="card" role="status" aria-label="Searching"><div class="skel block"></div><div class="skel block"></div></div>');
  try { F.found = await search(F.q); } catch (e) { if (e.status === 401) throw e; F.err = e.message; }
  put('podfound', found());
};
acts.followfound = async (el) => {
  const r = F.found[Number(el.dataset.v)], s = (x) => (x ? String(x) : null);
  const item = await api('/api/podcasts', { body: { libraryId: target().id, media: { metadata: { feedUrl: r.feedUrl, title: r.title, author: r.artistName, imageUrl: r.cover || null, genres: r.genres ?? [], itunesId: s(r.id), itunesArtistId: s(r.artistId), itunesPageUrl: r.pageUrl || null }, autoDownloadEpisodes: true, archive: !!document.getElementById('podkeep')?.checked } } });
  F.done[r.feedUrl] = 'Following';
  toast(item.followedExisting ? 'You follow it now. The library had it already.' : `Following: ${many(item.media.numEpisodes, 'episode')}`);
  put('podfound', found());
};
changes.opml = async (el) => {
  const file = el.files[0]; if (!file) return;
  try {
    const { feeds } = await api('/api/podcasts/opml/parse', { body: { opmlText: await file.text() } });
    if (!feeds.length) { toast('There are no podcasts in that file.', true); return; }
    if (!await ask(`Follow ${many(feeds.length, 'podcast')} from “${file.name}”?`, '<p>Shows the library already has are simply followed. The rest are added; their episodes arrive over the next few minutes, as each feed is read.</p>', feeds.length === 1 ? 'Follow it' : `Follow all ${num(feeds.length)}`, { danger: false })) return;
    put('opml', `<div data-pad>${banner('work', 'thread', 'Adding them…', 'Keep this page open.')}</div>`);
    const r = await api('/api/podcasts/opml/create', { body: { libraryId: target().id, feeds } });
    F.opml = `<div data-pad>${banner('ok', 'check', `${many(r.created, 'show')} added${r.followed ? `, ${num(r.followed)} the library had already` : ''}.`, `Episodes arrive over the next few minutes.${r.skipped.length ? ` Skipped ${num(r.skipped.length)}: ${esc([...new Set(r.skipped.map((x) => x.reason))].join('; '))}.` : ''}`)}</div>`;
  } finally { el.value = ''; put('opml', F.opml); }
};
