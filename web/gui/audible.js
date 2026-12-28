// Backing up Audible books (docs/AUDIBLE.md). The work runs on another
// machine, so a backup goes on when this page is closed.
import { S, acts, again, ago, api, ask, back, banner, changes, clock, day, empty, esc, field, hashOf, head, ic, inputs, length, many, num, ok, page, picture, poll, provName, put, rows, st, submits, toast, values, where } from './core.js';

const A = { accounts: [], who: '', items: [], asOf: 0, picked: new Set(), q: '', into: '', jobs: [], logs: {}, link: null, live: false, seen: {} };
const base = '/api/admin/audible/';
const enc = encodeURIComponent;
const MARKETS = { au: 'Audible Australia', us: 'Audible US', uk: 'Audible UK', ca: 'Canada', de: 'Germany', fr: 'France', it: 'Italy', es: 'Spain', jp: 'Japan', in: 'India', br: 'Brazil' };
const RANK = { pcloud_oauth: 0, s3: 1, webdav: 2 };
const folders = () => S.libs.filter((l) => l.kind === 'book').flatMap((l) => l.folders.filter((f) => f.provider in RANK && !(f.provider === 'pcloud_oauth' && !f.profileId)).map((f) => ({ ...f, library: l }))).sort((a, b) => RANK[a.provider] - RANK[b.provider]);

// Whether to offer it: refused (403) where the server's owner has not allowed
// it, 503 where there is no machine to do it.
let allowed = null;
export async function audibleAllowed() {
  if (allowed && Date.now() - allowed.at < 300_000 && allowed.who === S.status.userId) return allowed.yes;
  let yes = true;
  try { await api(base + 'accounts'); } catch (e) { if (e.status === 401) throw e; yes = e.status !== 403 && e.status !== 503; }
  allowed = { at: Date.now(), who: S.status.userId, yes };
  return yes;
}
const none = (i) => i.downloadable === false || i.content_type === 'Podcast';
const todo = () => A.items.filter((i) => !i.synced && !none(i));

const frame = (body) => page(`${back('#/add', 'Add')}${head('From Audible', 'Backs up books you bought on Audible into a library.')}${body}`, true);
export async function audible() {
  if (!folders().length) return frame(`<div class="card">${empty('cloud', 'This needs a book library with storage', 'The books are copied to pCloud, an S3 bucket or a NAS.', S.status.role === 'owner' ? '<a class="btn" href="#/libraries">Libraries</a>' : '')}</div>`);
  let r;
  // The kept list is a step behind right after linking or unlinking one.
  try { r = await api(`${base}accounts${A.live ? '?live=1' : ''}`); A.live = false; } catch (e) {
    if (e.status === 403 || e.status === 503) return frame(banner('hold', 'lock', 'Audible import is not on for this library.', e.status === 403 ? 'The person who runs this server can allow it.' : 'This server has no machine to do it.'));
    if (e.status === 401) throw e;
    return frame(banner('bad', 'nowifi', 'The Audible service is not answering.', esc(e.message), '<button type="button" class="btn quiet small" data-act="reload">Try again</button>'));
  }
  A.accounts = r.accounts;
  if (!A.accounts.some((a) => a.account === A.who)) { A.who = A.accounts[0]?.account ?? ''; A.items = []; }
  return { html: frame(`<h2>Audible accounts</h2><div class="card flush" id="audaccounts">${accounts()}</div>
    <details class="more"${A.accounts.length && !A.link ? '' : ' open'}><summary>Add an Audible account</summary>${adding()}</details>
    <div id="audtitles">${A.accounts.length ? '<div class="card" data-gap role="status" aria-label="Loading"><div class="skel block"></div><div class="skel block"></div></div>' : ''}</div><div id="audjobs">${jobs()}</div>`),
  after: () => {
    if (A.who) void titles().catch(failed);
    if (r.cached) void api(base + 'accounts?live=1').then((x) => { const same = names(x.accounts) === names(A.accounts); A.accounts = x.accounts; if (same) put('audaccounts', accounts()); else { A.live = true; void again(); } }, () => {});
    poll(loadJobs);
  } };
}
const names = (l) => l.map((a) => a.account).sort().join();
const accounts = () => (A.accounts.length ? rows(A.accounts.map((a) => `<div class="row wrap"><span class="ico">${ic.user}</span><span class="w"><b>${esc(a.account)}${a.customer_name ? ` · ${esc(a.customer_name)}` : ''}</b><span class="num">${esc(MARKETS[a.marketplace] ?? String(a.marketplace ?? '').toUpperCase())} · ${a.library_count ? many(a.library_count, 'title') : 'titles not fetched yet'} · ${num(a.synced_count)} backed up</span></span><span class="end"><button type="button" class="btn danger small" data-act="unlink" data-v="${esc(a.account)}" aria-label="Unlink ${esc(a.account)}">Unlink</button></span></div>`)) : empty('user', 'No Audible account yet', 'Add one below.'));
acts.unlink = async (el) => { if (!await ask(`Unlink the Audible account “${el.dataset.v}”?`, '<p>Books already backed up stay in the library. The sign-in kept for this account is removed from the server.</p>', 'Unlink')) return; await api(`${base}accounts/${enc(el.dataset.v)}`, { method: 'DELETE' }); A.live = true; toast('Unlinked'); await again(); };

const adding = () => `<ol class="steps-list"><li><div><b>Name it and get a sign-in link</b><form data-submit="audstart"><div class="cols even">${field('Short name', `<input type="text" name="account" required pattern="[a-zA-Z0-9][a-zA-Z0-9\\-]{0,31}" autocapitalize="none" spellcheck="false" maxlength="32" value="${esc(A.link?.account)}">`, 'Letters, digits and dashes.')}${field('Store', `<select name="marketplace">${Object.entries(MARKETS).map(([k, w]) => `<option value="${k}"${A.link?.marketplace === k ? ' selected' : ''}>${w}</option>`).join('')}</select>`, 'Where the account buys its books.')}</div><div class="acts" data-pad><button class="btn quiet small">Get the sign-in link</button></div></form></div></li>
  <li><div><b>Open the link and sign in at Amazon</b><p class="muted small">Use the account whose books you want. Your Amazon password goes only to Amazon.</p>${A.link ? `<div class="acts" data-pad><a class="btn small" href="${esc(A.link.url)}" target="_blank" rel="noopener noreferrer">Sign in at Amazon${ic.out}</a></div><p class="note">The link works until ${clock(A.link.until)}.</p>` : ''}</div></li>
  <li><div><b>You end on an Amazon error page. That is expected.</b><p class="muted small">Copy that page’s whole address from the address bar and paste it here.</p><form data-submit="audfinish">${field('Address of the error page', '<input type="url" name="url" required autocapitalize="none" spellcheck="false" placeholder="https://www.amazon…/ap/maplanding?…">')}<div class="acts" data-pad><button class="btn small"${A.link ? '' : ' disabled'}>Link the account</button></div></form></div></li></ol>`;
submits.audstart = async (form) => {
  const v = values(form), account = v.account.trim().toLowerCase(), r = await api(base + 'accounts/start', { body: { account, marketplace: v.marketplace } });
  if (!/^https:\/\//i.test(r.login_url ?? '')) throw new Error('No sign-in link came back.');
  A.link = { account, marketplace: v.marketplace, url: r.login_url, until: Date.now() + 15 * 60_000 };
  await again();
};
submits.audfinish = async (form) => {
  const r = await api(base + 'accounts/finish', { body: { account: A.link.account, response_url: values(form).url.trim() } });
  A.link = null; A.live = true; A.who = r.account; A.items = [];
  form.closest('details').open = false;
  toast(`${r.account} is linked. Fetching its titles…`); await again();
};

// ── Titles ──
const failed = (e) => { if (e.status !== 401) put('audtitles', `<div data-gap>${banner('bad', 'alert', 'The titles could not be loaded.', esc(e.message), '<button type="button" class="btn quiet small" data-act="audrefresh">Ask Audible again</button>')}</div>`); };
async function titles(how = '') {
  const who = A.who, r = await api(`${base}library?account=${enc(who)}${how}`);
  if (who !== A.who) return;
  A.items = r.items ?? []; A.asOf = r.fetched_at ? new Date(r.fetched_at).getTime() : 0;
  if (!A.items.length && !how) { put('audtitles', `<div data-gap>${banner('work', 'thread', 'Asking Audible for the titles…', 'A large library can take a minute.')}</div>`); await titles('&refresh=1'); return; }
  draw();
  // What was shown was kept from last time: look for changes behind it.
  if (r.cached && !how) void titles('&live=1').catch(() => {});
}
const badge = (i) => (i.synced ? (i.delivering ? st('work', 'Copying to storage') : st('ok', 'Backed up')) : none(i) ? st('idle', i.content_type === 'Podcast' ? 'A podcast' : 'Can’t be downloaded') : i.deliveryError ? st('bad', 'Copy failed: choose it again') : '');
function title(i) {
  const can = !i.synced && !none(i), sub = [(i.authors ?? []).join(', '), (i.narrators ?? []).length && `read by ${i.narrators.join(', ')}`, i.series && `${i.series}${i.series_sequence ? ` #${i.series_sequence}` : ''}`, i.runtime_min && length(i.runtime_min * 60)].filter(Boolean).join(' · ');
  return `<label class="row"><input type="checkbox" data-change="audpick" data-v="${esc(i.asin)}"${can ? '' : ' disabled'}${A.picked.has(i.asin) ? ' checked' : ''}><span class="w withpic">${picture(/^https:/i.test(i.cover ?? '') && i.cover, i.title, hashOf(i.asin))}<span><b>${esc(i.title)}${i.subtitle ? `: ${esc(i.subtitle)}` : ''}</b><span class="num">${esc(sub)}</span>${badge(i)}</span></span></label>`;
}
function lists() {
  const q = A.q.trim().toLowerCase(), list = A.items.filter((i) => !q || `${i.title} ${(i.authors ?? []).join(' ')} ${i.series ?? ''}`.toLowerCase().includes(q));
  const groups = [['Not backed up yet', list.filter((i) => !i.synced && !none(i)), true], ['Backed up', list.filter((i) => i.synced)], ['Can’t be downloaded', list.filter((i) => !i.synced && none(i))]].filter(([, x]) => x.length);
  return groups.map(([w, x, open]) => `<details class="more"${open || q ? ' open' : ''}><summary>${w} (${num(x.length)})</summary>${w.startsWith('Can') ? '<p class="muted small">Audible lets these be played only in its own app.</p>' : ''}<div class="card flush">${rows(x.map(title))}</div></details>`).join('') || `<div class="card">${empty('search', 'No title matches')}</div>`;
}
const buttons = () => { const n = A.picked.size, all = todo().length; return `<button type="button" class="btn" data-act="audsync" data-v="picked"${n ? '' : ' disabled'}>${n ? `Back up the ${num(n)} chosen` : 'Choose titles to back up'}</button>${all ? `<button type="button" class="btn quiet" data-act="audsync" data-v="all">Back up everything not backed up yet (${num(all)})</button>` : ''}`; };
function draw() {
  const f = folders(), done = A.items.filter((i) => i.synced).length;
  put('audtitles', `<h2>Titles of ${esc(A.who)}</h2>${A.accounts.length > 1 ? `<div data-padb>${field('Account', `<select data-change="audwho">${A.accounts.map((a) => `<option${a.account === A.who ? ' selected' : ''}>${esc(a.account)}</option>`).join('')}</select>`)}</div>` : ''}
    ${field('Copy the books into', `<select data-change="audinto">${f.map((x) => `<option value="${esc(x.id)}"${x.id === A.into ? ' selected' : ''}>${esc(x.library.name)} · ${esc(provName(x))} ${esc(where(x))}</option>`).join('')}</select>`)}
    <p class="note num" data-padb>${many(A.items.length, 'title')}, ${num(done)} backed up${A.asOf ? ` · as Audible listed them ${ago(A.asOf)}` : ''}</p>
    <div class="searchbar"><input type="search" data-input="audfind" placeholder="Filter titles" aria-label="Filter titles" value="${esc(A.q)}"><button type="button" class="btn quiet small" data-act="audrefresh">Ask Audible again</button></div>
    <div id="audlists">${lists()}</div><div class="acts" data-pad id="audbuttons">${buttons()}</div>`);
}
inputs.audfind = (el) => { A.q = el.value; put('audlists', lists()); };
changes.audpick = (el) => { if (el.checked) A.picked.add(el.dataset.v); else A.picked.delete(el.dataset.v); put('audbuttons', buttons()); };
changes.audwho = async (el) => { A.who = el.value; A.items = []; A.picked.clear(); await titles().catch(failed); };
changes.audinto = (el) => { A.into = el.value; };
acts.audrefresh = async () => { toast('Asking Audible. A large library can take a minute.'); await titles('&refresh=1').catch(failed); };
acts.audsync = async (el) => {
  const asins = el.dataset.v === 'all' ? todo().map((i) => i.asin) : [...A.picked], f = folders().find((x) => x.id === A.into) ?? folders()[0];
  if (!asins.length) return;
  await api(base + 'sync', { body: { account: A.who, asins, libraryId: f.library.id, folderId: f.id } });
  A.picked.clear(); draw(); toast(`Backing up ${many(asins.length, 'title')}`);
  await loadJobs();
  document.getElementById('audjobs').scrollIntoView({ block: 'nearest' });
};

// ── Backups running ──
const on = (j) => j.state === 'running' || j.state === 'pending', copying = (j) => !!(j.delivery && (j.delivery.queued || j.delivery.fetching));
function said(j) {
  const d = j.delivery, r = j.result ?? {}, parts = [];
  if (on(j)) parts.push(j.state === 'pending' ? 'Waiting for its turn' : 'Downloading from Audible, then copying to your storage');
  if (!on(j) && r.done) parts.push(`${many(r.done.length, 'title')} ${d ? 'downloaded' : 'backed up'}${r.skipped?.length ? `, ${num(r.skipped.length)} there already` : ''}${r.failed?.length ? `, ${num(r.failed.length)} failed` : ''}`);
  if (r.stopped) parts.push(`stopped early: ${String(r.stopped).slice(0, 200)}`);
  if (d) parts.push([d.done && `${num(d.done)} in the library`, d.fetching && `${num(d.fetching)} being copied`, d.queued && `${num(d.queued)} waiting to be copied`, d.error && `${num(d.error)} could not be copied (${(d.errors ?? []).map((e) => `${e.title || e.asin}: ${e.error || 'no reason given'}`).join('; ').slice(0, 300)})`].filter(Boolean).join(', '));
  if (['failed', 'cancelled', 'interrupted'].includes(j.state)) parts.push(String(r.error || j.error || '').split('\n')[0].slice(0, 200));
  return parts.filter(Boolean).join(' · ');
}
const word = (j) => (on(j) ? ['work', j.state === 'pending' ? 'Waiting' : 'Running'] : copying(j) ? ['work', 'Copying'] : j.state === 'failed' || j.state === 'interrupted' ? ['bad', 'Failed'] : j.state === 'cancelled' ? ['idle', 'Cancelled'] : j.state === 'unknown' ? ['idle', 'Not known any more'] : j.result?.stopped || j.result?.failed?.length || j.delivery?.error ? ['hold', 'Done, with problems'] : ['ok', 'Done']);
function jobs() {
  if (!A.jobs.length) return '';
  return `<h2>Backups</h2><div class="card flush">${rows(A.jobs.map((j) => `<div class="row job"><div class="w"><b>${j.count === 'all' ? 'Everything' : many(j.count, 'title')} from ${esc(j.account)}</b><span>Started ${day(j.startedAt)} at ${clock(j.startedAt)}</span><span class="num">${esc(said(j))}</span><div class="tail">${st(...word(j))}${on(j) ? `<button type="button" class="btn quiet small" data-act="audcancel" data-v="${esc(j.id)}">Cancel</button>` : ''}${j.delivery?.error ? `<button type="button" class="btn quiet small" data-act="audretry" data-v="${esc(j.id)}">Try the failed ones again</button>` : ''}<button type="button" class="btn plain small" data-act="audlog" data-v="${esc(j.id)}" aria-expanded="${j.id in A.logs}">${j.id in A.logs ? 'Hide the log' : 'Log'}</button></div>${j.id in A.logs ? `<pre class="log" tabindex="0" aria-label="Log">${esc(A.logs[j.id])}</pre>` : ''}</div></div>`))}</div><p class="note">Backups run on another machine: this page can be closed.</p>`;
}
const drawJobs = () => { const at = document.querySelector('#audjobs pre.log')?.scrollTop; put('audjobs', jobs()); document.querySelectorAll('#audjobs pre.log').forEach((p) => { p.scrollTop = at && at < p.scrollHeight - p.clientHeight - 40 ? at : p.scrollHeight; }); };
async function log(id) { const r = await api(`${base}jobs/${enc(id)}/log?tail=4000`); return (r.content ?? '').replace(/^ERR: /gm, '').trim() || 'Nothing has been written yet.'; }
async function loadJobs() {
  A.jobs = (await api(base + 'jobs')).jobs;
  for (const id of Object.keys(A.logs)) A.logs[id] = await log(id).catch((e) => `The log can’t be read: ${e.message}`);
  drawJobs();
  let news = false;
  for (const j of A.jobs) {
    if (j.delivery) { if (A.seen[j.id] !== undefined && j.delivery.done > A.seen[j.id]) news = true; A.seen[j.id] = j.delivery.done; } else if (j.state === 'succeeded' && !j.scanned) {
      // Backups from before books were delivered one by one need a scan to appear.
      j.scanned = true;
      await api(`${base}jobs/${enc(j.id)}/scanned`, { method: 'POST' });
      if (j.result?.done?.length) { const r = await ok(api(`/api/admin/libraries/${enc(j.libraryId)}/scan`, { method: 'POST' })); if (r?.added) toast(`${many(r.added, 'book')} added`); news = true; }
    }
  }
  if (news && A.who) void titles('&live=1').catch(() => {});
  return A.jobs.some((j) => on(j) || copying(j)) ? (Object.keys(A.logs).length ? 5000 : 15_000) : false;
}
acts.audlog = async (el) => { const id = el.dataset.v; if (id in A.logs) delete A.logs[id]; else A.logs[id] = await log(id); drawJobs(); };
acts.audcancel = async (el) => { await api(`${base}jobs/${enc(el.dataset.v)}/cancel`, { method: 'POST' }); toast('Cancelled'); await loadJobs(); };
acts.audretry = async (el) => { const r = await api(`${base}jobs/${enc(el.dataset.v)}/redeliver`, { method: 'POST' }); toast(r.requeued ? `${many(r.requeued, 'book')} will be copied again` : 'Their downloaded copies are gone. Choose those titles again.', !r.requeued); await loadJobs(); };
