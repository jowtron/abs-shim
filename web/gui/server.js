// The pages of the person who runs this server. The catalogue is also open to
// the owner of a library, as its routes are (src/routes/abb.ts).
import { S, acts, again, ago, api, ask, back, banner, bytes, can, changes, closeSheets, day, empty, esc, field, head, ic, kv, many, num, ok, page, poll, put, rowLink, rows, screens, seg, sheet, st, submits, thread, toast, values, when } from './core.js';
import { abbAllowed, abbRefused } from './abb.js';

const sub = (title, line, body, narrow = true) => page(`${back(can.root ? '#/server' : '#/add/abb', can.root ? 'This server' : 'AudioBookBay')}${head(title, line)}${body}`, narrow);
screens.server = async (p) => {
  if (p[0] === 'catalogue' && can.own) return can.root || await abbAllowed() ? catalogue() : abbRefused();
  if (!can.root) return page(`${head('This server')}${banner('hold', 'lock', 'Only the person who runs this server can open this.')}`, true);
  return (({ signups, users, space, pcloud })[p[0]] ?? overview)();
};

async function overview() {
  const [pending, all, r2, cat] = await Promise.all([ok(api('/api/admin/signup/pending')), ok(api('/api/admin/users')), ok(api('/api/admin/storage/r2-usage')), ok(api('/api/admin/abb/catalog/status'))]);
  const n = pending?.pending.length ?? 0, users = all?.users ?? [], locked = users.filter((u) => u.isLocked).length, used = r2?.stale ?? r2;
  S.badge = n;
  return page(`${head('This server', 'Only you see these pages. They are about the whole server, not one library.')}<div class="card flush">${rows([
    rowLink('#/server/signups', 'user', 'Requests for an account', S.status.signupMode === 'closed' ? 'Closed: none are taken' : 'Open: you approve each one', n ? `<span class="count">${n}</span>` : ''),
    rowLink('#/server/users', 'people', 'All accounts', `${many(users.length, 'account')} in ${many(new Set(users.map((u) => u.tenantId).filter(Boolean)).size, 'household')}${locked ? ` · ${num(locked)} locked` : ''}`),
    rowLink('#/server/space', 'server', 'Space used', used?.totalBytes != null ? `${bytes(used.totalBytes)} of 10 GB free` : 'Not counted yet'),
    rowLink('#/server/pcloud', 'cloud', 'pCloud app key', S.status.secrets.pcloudConfigured ? 'People can connect pCloud' : 'Needed before anyone can connect pCloud', S.status.secrets.pcloudConfigured ? st('ok', 'Ready') : st('hold', 'Not set up')),
    `<div class="row"><span class="ico">${ic.note}</span><span class="w"><b>Music service</b><span>The part of Rhapsode that answers music apps</span></span><span class="end">${!can.music ? st('idle', 'Not installed') : S.musicAway ? st('bad', 'Not answering') : st('ok', 'Connected')}</span></div>`,
    rowLink('#/server/catalogue', 'search', 'Catalogue <span class="tag private">Private</span>', cat ? `${many(cat.counts.total, 'listing')} · ${cat.stats.paused ? 'paused' : 'on'}` : ''),
  ])}</div>`, true);
}

// ── Requests ──
async function signups() {
  const { pending } = await api('/api/admin/signup/pending');
  S.badge = pending.length;
  return sub('Requests for an account', 'Each approved person gets an empty library of their own, separate from yours. To share your own libraries with someone, invite them from People.', `<div class="card"><div class="field"><span>New requests</span>${seg('sm', 'New requests', [['approval', 'Open: I approve each'], ['closed', 'Closed']], S.status.signupMode === 'closed' ? 'closed' : 'approval', 'signupmode')}<small>Closed: the “Ask for an account” page says requests are not being taken. Invitations still work.</small></div></div>
    <h2>Waiting</h2><div class="card flush">${pending.length ? rows(pending.map((u) => `<div class="row wrap"><span class="face" aria-hidden="true">${esc(u.username[0]?.toUpperCase())}</span><span class="w"><b>${esc(u.username)}</b><span>${esc(u.email || 'No email')}</span><span>Asked ${ago(u.created_at)}</span></span><span class="end"><button type="button" class="btn small" data-act="approve" data-v="${esc(u.id)}" data-name="${esc(u.username)}" aria-label="Approve ${esc(u.username)}">Approve</button><button type="button" class="btn danger small" data-act="reject" data-v="${esc(u.id)}" data-name="${esc(u.username)}" aria-label="Reject ${esc(u.username)}">Reject</button></span></div>`)) : empty('user', 'Nobody is waiting')}</div>`);
}
changes.signupmode = async (el) => { await api('/api/admin/signup/mode', { body: { mode: el.value } }); toast(el.value === 'closed' ? 'Requests are closed' : 'Requests are open'); await again(); };
const user = (id, what, o) => api(`/api/admin/users/${encodeURIComponent(id)}/${what}`, { method: 'POST', ...o });
acts.approve = async (el) => { await user(el.dataset.v, 'approve'); toast(`${el.dataset.name} is approved`); await again(); };
acts.reject = async (el) => { if (!await ask(`Reject ${el.dataset.name}?`, '<p>The request is deleted. They are not told.</p>', 'Reject')) return; await user(el.dataset.v, 'reject'); toast('Rejected'); await again(); };

// ── Accounts ──
let U = { users: [], selfId: '' };
const state = (u) => (u.isLocked ? ['hold', 'Locked'] : u.signupStatus === 'pending' ? ['work', 'Waiting'] : u.isActive === false ? ['idle', 'Off'] : ['ok', 'Active']);
async function users() {
  U = await api('/api/admin/users');
  const you = (u) => (u.id === U.selfId ? ' <span class="tag">You</span>' : '') + (u.type === 'root' || u.type === 'admin' ? ' <span class="tag">Runs the server</span>' : '');
  return sub('All accounts', 'Every account on this server, in every household.', `<div class="card flush only-wide"><div class="scrollx"><table class="t"><thead><tr><th>Account</th><th>Household</th><th>Storage</th><th class="r">Books</th><th>State</th><th><span class="vh">Manage</span></th></tr></thead><tbody>${U.users.map((u) => `<tr><td><b>${esc(u.username)}</b>${you(u)}<br><span class="muted small">${esc(u.email || 'No email')}${u.lastSeen ? ` · seen ${ago(u.lastSeen)}` : ''}</span></td><td>${esc(u.tenantName ?? 'None')}<br><span class="muted small">${esc(u.role ?? '')}</span></td><td class="small">${u.servers.map((s) => esc(s.label)).join('<br>') || '<span class="muted">None</span>'}</td><td class="r num">${num(u.bookCount)}</td><td>${st(...state(u))}</td><td class="r"><button type="button" class="btn quiet small" data-act="user" data-v="${esc(u.id)}" aria-label="Manage ${esc(u.username)}">Manage</button></td></tr>`).join('')}</tbody></table></div></div>
    <div class="card flush only-narrow">${rows(U.users.map((u) => `<button type="button" class="row" data-act="user" data-v="${esc(u.id)}"><span class="face" aria-hidden="true">${esc(u.username[0]?.toUpperCase())}</span><span class="w"><b>${esc(u.username)}${you(u)}</b><span>${esc(u.tenantName ?? 'No household')}${u.role ? ` · ${esc(u.role)}` : ''} · ${many(u.bookCount, 'book')}</span>${st(...state(u))}</span><span class="end">${ic.more}</span></button>`))}</div>`, false);
}
const one = (id) => U.users.find((u) => u.id === id);
acts.user = (el) => {
  const u = one(el.dataset.v), self = u.id === U.selfId, admin = u.type === 'root' || u.type === 'admin', pending = u.signupStatus === 'pending';
  const row = (act, icon, t, s) => `<button type="button" class="row" data-act="${act}" data-v="${esc(u.id)}">${ic[icon]}<span class="w"><b>${t}</b><span>${s}</span></span></button>`;
  const items = [
    ...(pending ? [row('gosignups', 'user', 'Approve or reject', 'Their request is still waiting.')] : []),
    ...(pending || u.isLocked ? [] : [row('resetlink', 'link', 'Make a password reset link', u.email ? 'They can also use “Forgot password?” themselves.' : 'They have no email, so this is their only way back in.')]),
    ...(u.role === 'owner' && u.tenantId && !admin && !pending ? [`<label class="row"><span class="ico">${ic.book}</span><span class="w"><b>May import from Audible</b><span>Their Audible sign-in is then kept on your import machine.</span></span><span class="end switch"><input type="checkbox" role="switch" data-change="audibleok" data-v="${esc(u.tenantId)}"${u.audibleAllowed ? ' checked' : ''}></span></label>`, `<label class="row"><span class="ico">${ic.search}</span><span class="w"><b>May use AudioBookBay</b><span>Search it, and fetch books with their own torrent service key.</span></span><span class="end switch"><input type="checkbox" role="switch" data-change="abbok" data-v="${esc(u.tenantId)}"${u.abbAllowed ? ' checked' : ''}></span></label>`] : []),
    ...(self ? [] : u.isLocked ? [row('unlock', 'lock', 'Unlock this account', 'They can sign in and listen again.')] : [row('lock', 'lock', 'Lock this account', 'They can’t sign in or listen until you unlock it. Nothing is deleted.')]),
  ];
  sheet(`<h2>${esc(u.username)}</h2><p class="muted">${esc(u.email || 'No email on this account')} · ${esc(u.tenantName ?? 'no household')}${u.role ? `, ${esc(u.role)}` : ''}${u.lastSeen ? ` · seen ${ago(u.lastSeen)}` : ''}</p><p data-pad>${st(...state(u))}</p>${items.length ? rows(items) : ''}<div class="acts"><button type="button" class="btn quiet" data-act="close">Close</button></div>`);
};
acts.gosignups = () => { location.hash = '#/server/signups'; };
acts.lock = async (el) => { const u = one(el.dataset.v); if (!await ask(`Lock ${u.username}?`, '<p>They can’t sign in or listen, in any app, until you unlock them. Nothing is deleted.</p>', 'Lock account')) return; await user(u.id, 'lock'); toast(`${u.username} is locked`); await again(); };
acts.unlock = async (el) => { const u = one(el.dataset.v); await user(u.id, 'unlock'); closeSheets(); toast(`${u.username} is unlocked`); await again(); };
changes.audibleok = async (el) => { await api(`/api/admin/tenants/${encodeURIComponent(el.dataset.v)}/audible`, { body: { enabled: el.checked } }); const u = U.users.find((x) => x.tenantId === el.dataset.v && x.role === 'owner'); if (u) u.audibleAllowed = el.checked; toast(el.checked ? 'They may import from Audible' : 'Audible import is off for them. Accounts they linked stay until removed.'); };
changes.abbok = async (el) => { await api(`/api/admin/tenants/${encodeURIComponent(el.dataset.v)}/abb`, { body: { enabled: el.checked } }); const u = U.users.find((x) => x.tenantId === el.dataset.v && x.role === 'owner'); if (u) u.abbAllowed = el.checked; toast(el.checked ? 'They may use AudioBookBay' : 'AudioBookBay is off for them. Keys they saved are kept, unused.'); };
acts.resetlink = async (el) => {
  const u = one(el.dataset.v), r = await user(u.id, 'reset-link');
  sheet(`<h2>Reset link for ${esc(u.username)}</h2><p class="muted">Whoever opens it chooses a new password for ${esc(u.username)}. It works once, until ${when(r.expiresAt).replace(/^(at|on) /, '')}, and signs them out everywhere when used.</p><div class="card flush" data-pad><dl>${kv('Reset link', r.url)}</dl></div><p class="note">Send it only to them. Throwing it away cancels it.</p><div class="acts"><button type="button" class="btn quiet" data-act="droplink" data-v="${esc(u.id)}">Throw it away</button><button type="button" class="btn" data-act="close">Keep it</button></div>`);
};
acts.droplink = async (el) => { await api(`/api/admin/users/${encodeURIComponent(el.dataset.v)}/reset-link`, { method: 'DELETE' }); closeSheets(); toast('Link cancelled'); };

// ── Space ──
const PARTS = { audio: ['a', 'Audio kept close, so playback starts fast'], abbcovers: ['b', 'Catalogue covers <span class="tag private">Private</span>'], covers: ['c', 'Book covers'], authors: ['c', 'Author pictures'], moov: ['d', 'File indexes'], mp4index: ['d', 'Indexes for the iPhone app'], held: ['a', 'Episodes held to play without ads'] };
const FREE = 10 * 1024 ** 3;
function spaceHtml(r) {
  const u = r.scanning ? r.stale : r, counting = r.scanning ? `<p role="status"><b>Counting…</b> <span class="muted num">${many(r.objectsSoFar, 'file')} so far</span></p>${thread(r.stale?.totalCount ? 100 * (r.objectsSoFar || 0) / r.stale.totalCount : 30, 'moving', 'Counting')}<p class="note">There is no quick total to ask for, so the files are counted. This page keeps going by itself.</p>` : '';
  if (!u) return `<div class="card">${counting}</div>`;
  const parts = Object.entries(u.prefixes ?? {}).sort((a, b) => b[1].bytes - a[1].bytes);
  return `<div class="card">${counting}<p><b class="num">${bytes(u.totalBytes)} of 10 GB</b> <span class="muted num">· ${many(u.totalCount, 'file')} · counted ${ago(u.scannedAt)}</span></p>
    <div class="bar" role="img" aria-label="${bytes(u.totalBytes)} of 10 gigabytes used">${parts.map(([k, x]) => `<i class="${PARTS[k]?.[0] ?? 'd'}" data-w="${Math.min(100, 100 * x.bytes / FREE).toFixed(1)}%"></i>`).join('')}</div>
    <div class="scrollx"><table class="t num"><thead><tr><th>What</th><th class="r">Files</th><th class="r">Size</th></tr></thead><tbody>${parts.map(([k, x]) => `<tr><td><span class="sw ${PARTS[k]?.[0] ?? 'd'}"></span>${PARTS[k]?.[1] ?? esc(k)}</td><td class="r">${num(x.count)}</td><td class="r">${bytes(x.bytes)}</td></tr>`).join('')}</tbody></table></div>
    ${r.scanning ? '' : '<div class="acts" data-pad><button type="button" class="btn quiet small" data-act="recount">Count again</button></div>'}</div>`;
}
const count = () => poll(async () => { const r = await api('/api/admin/storage/r2-usage'); put('space', spaceHtml(r)); return r.scanning ? 500 : false; }, 500);
async function space() {
  const r = await api('/api/admin/storage/r2-usage');
  return { html: sub('Space used', 'What Rhapsode itself keeps, in its own Cloudflare R2 bucket, to be fast: never your audio library. The free allowance is 10 GB. Music covers and Audible’s waiting room are in buckets of their own, not counted here.', `<div id="space">${spaceHtml(r)}</div>`), after: () => { if (r.scanning) count(); } };
}
acts.recount = async () => { put('space', spaceHtml(await api('/api/admin/storage/r2-usage?refresh=1'))); count(); };

// ── pCloud ──
const MAIL = `Subject: OAuth app request (manual: "New App" is unavailable)

Hi,

I'd like to register an OAuth application against my pCloud account. The "New App" button under My Applications returns "Temporary unavailable, please contact support team", so I'm requesting one manually as your support team has previously suggested for cases like this.

App details:

  App name: rhapsode-<your name>
  Folder access: All Folders
  Write access: Yes
  Redirect address: ${location.origin}/api/admin/storage/pcloud/callback
  Description: Personal audiobook server hosted on Cloudflare Workers. It reads audio files from my own pCloud account so that audiobook apps can play them, and writes the ones I upload through it. Strictly personal use, no third-party redistribution.

Could you send me the client id and client secret?

Thanks,
<your name>`;
function pcloud() {
  const ready = S.status.secrets.pcloudConfigured;
  return sub('pCloud app key', 'pCloud lets a server sign people in only with an app key. It is set up once for the whole server.', `${ready ? banner('ok', 'check', 'Set up.', 'People can connect pCloud from any library.') : banner('hold', 'lock', 'Not set up yet.', 'Nobody can connect pCloud until it is. A NAS or an S3 bucket needs none of this.')}
    <details class="more"${ready ? '' : ' open'}><summary>How to set it up on a new server</summary><ol class="steps-list"><li><div><b>Ask pCloud for an app key</b><p class="muted small">Their “New App” button is switched off, so it is done by email to <a href="mailto:support@pcloud.com">support@pcloud.com</a>. Wording like this has worked; put your own name in.</p><div class="card" data-pad><p class="mono small pre">${esc(MAIL)}</p><div class="acts" data-pad><button type="button" class="btn quiet small" data-act="copy" data-v="${esc(MAIL)}">Copy the email</button></div></div><p class="muted small">They answer in about a working day with a client id and a client secret.</p></div></li>
    <li><div><b>Make sure this address is among the app’s redirect addresses</b><dl class="card flush" data-pad>${kv('Redirect address', `${location.origin}/api/admin/storage/pcloud/callback`)}</dl></div></li>
    <li><div><b>Store both values as secrets of the Worker</b><p class="muted small">On the computer that deploys Rhapsode, in its folder. Each command asks for the value.</p><dl class="card flush" data-pad>${kv('Command 1', 'npx wrangler secret put PCLOUD_CLIENT_ID')}${kv('Command 2', 'npx wrangler secret put PCLOUD_CLIENT_SECRET')}</dl></div></li><li><div><b>Open this page again.</b> It says “Set up”.</div></li></ol></details>`);
}

// ── The catalogue ──
let first = null;
const rate = (d, ms) => (!d || ms < 45_000 ? '' : ` · ${(Math.abs(d) / (ms / 60_000)).toFixed(1)} a minute`);
function catHtml(d) {
  const c = d.counts, s = d.stats, cov = d.covers ?? { withCover: 0, cached: 0, failed: 0 }, now = d.now || Date.now(), nodes = d.nodes ?? [];
  first ??= { t: now, total: c.total, withHash: c.withHash, pending: c.pending, cached: cov.cached };
  const ms = now - first.t, diff = (k, v) => { const x = v - first[k]; return x ? `<small class="num">${x > 0 ? '+' : '−'}${num(Math.abs(x))}${rate(x, ms)}</small>` : ''; };
  const tile = (v, w, extra = '') => `<div><b class="num">${num(v)}</b><span>${w}</span>${extra}</div>`, off = s.backoffUntil > Date.now(), walked = d.listings.filter((l) => l.done).length;
  const status = off ? banner('bad', 'alert', `Holding back until ${when(s.backoffUntil).replace(/^(at|on) /, '')}.`, 'AudioBookBay stopped answering, so nothing is fetched until then. Searching it directly may fail too; the listings kept here still answer.')
    : s.paused ? banner('hold', 'clock', 'Paused.', 'New listings are not picked up until you resume.')
      : !c.pending && walked === d.listings.length ? banner('ok', 'check', 'Up to date.', `Every listing has been walked. New ones are picked up as they appear. Last run ${ago(s.lastTick)}.`) : banner('work', 'thread', 'Working.', `${many(c.pending, 'listing')} still to be opened for what the torrent service needs. Until then, getting one takes a visit to AudioBookBay first. Last run ${ago(s.lastTick)}.`);
  return `<div class="tiles">${tile(c.total, 'listings', diff('total', c.total))}${tile(c.withHash, 'ready to fetch', diff('withHash', c.withHash))}${tile(c.pending, 'still to open', diff('pending', c.pending))}${tile(cov.cached, 'covers kept', diff('cached', cov.cached))}</div>
    <div data-pad>${status}${s.zeroParsePages ? banner('bad', 'alert', `${many(s.zeroParsePages, 'page')} came back with no listings where there should have been some.`, 'AudioBookBay’s layout may have changed. Once explained, clear the alarms under Controls.') : ''}</div>
    ${c.errors ? `<p class="note num">${many(c.errors, 'listing')} could not be opened. “Retry failed listings” puts them back in the queue.</p>` : ''}${s.lastError ? `<p class="note">Last error, ${ago(s.lastErrorAt)}: <span class="mono">${esc(s.lastError)}</span></p>` : ''}
    <p class="note num">${num(walked)} of ${num(d.listings.length)} sections walked to the end · ${many(s.pagesFetched, 'page')} fetched · check-in report ${s.reportSentAt ? `sent ${ago(s.reportSentAt)}` : `due ${day(d.reportDueAt)}`}</p>
    <h2>Who does the work</h2><div class="card flush">${rows([`<div class="row"><span class="ico">${ic.cloud}</span><span class="w"><b>Rhapsode itself</b><span class="num">New listings, ${num(s.budget || 6)} fetches each run · last run ${ago(s.lastTick)}</span></span></div>`, ...nodes.map((n) => { const age = now - n.lastSeen; return `<div class="row"><span class="ico">${ic.server}</span><span class="w"><b>${esc(n.node)}</b><span class="num">${[many(n.fetched, 'listing'), n.covers && many(n.covers, 'cover'), n.noHash && `${num(n.noHash)} with nothing to fetch`, n.errors && many(n.errors, 'error')].filter(Boolean).join(' · ')}</span><span>Last seen ${ago(n.lastSeen)}${n.note ? ` · ${esc(n.note)}` : ''}</span>${st(age < 120_000 ? 'ok' : 'idle', age < 120_000 ? 'Working' : 'Idle')}</span></div>`; })])}</div>`;
}
const controls = (s) => `${field('Fetches per run', `<input type="number" id="budget" min="1" max="30" value="${num(s.budget || 6)}" data-change="budget">`)}<div class="acts" data-pad>${[['run', 'Run once now'], s.paused ? ['resume', 'Resume'] : ['pause', 'Pause'], ...(s.backoffUntil > Date.now() ? [['clear-backoff', 'Stop holding back']] : []), ['retry-errors', 'Retry failed listings'], ['retry-cover-errors', 'Retry failed covers'], ['clear-parser-alarms', 'Clear layout alarms'], ['send-report', 'Send the check-in report now']].map(([a, w]) => `<button type="button" class="btn quiet small" data-act="cat" data-v="${a}">${w}</button>`).join('')}<button type="button" class="btn danger small" data-act="cat" data-v="restart-backfill">Walk every listing again…</button></div>`;
const sections = (d) => `<p class="muted small">AudioBookBay shows its posts through these sections. Each is walked back until the site stops answering for older pages. Most posts are in several.</p><ul class="muted small" data-list>${d.listings.map((l) => `<li>${esc(l.name)}: ${l.done ? 'walked to the end' : l.page ? `at page ${num(l.page)}` : 'not started'}${l.posts ? `, ${many(l.posts, 'post')} seen` : ''}${l.error ? ` · <span class="tone-bad">${esc(l.error)}</span>` : ''}</li>`).join('')}</ul>`;
async function catalogue() {
  const [d, k] = await Promise.all([api('/api/admin/abb/catalog/status'), can.root ? ok(api('/api/admin/node-keys')) : null]);
  first = null;
  return { html: sub('Catalogue', '<span class="tag private">Private</span> The copy of AudioBookBay’s listings that search answers from.', `<div id="cat">${catHtml(d)}</div>
    ${can.root ? `<h2>Keys of the nodes</h2><div class="card flush">${k?.keys.length ? rows(k.keys.map((x) => `<div class="row wrap"><span class="ico">${ic.key}</span><span class="w"><b>${esc(x.name)}</b><span>Made ${day(x.created_at)} · last used ${ago(x.last_used_at)}</span></span><span class="end"><button type="button" class="btn danger small" data-act="rmnode" data-v="${esc(x.id)}" data-name="${esc(x.name)}">Revoke key</button></span></div>`)) : empty('key', 'No keys yet')}</div>
    <details class="more"><summary>Make a key for a new node</summary><p class="muted small">Each node signs in with its own key, never with your password. A key opens only the catalogue’s node routes. The node has to be able to reach AudioBookBay.</p><form data-submit="nodekey">${field('Node name', '<input type="text" name="name" required autocapitalize="none" spellcheck="false" maxlength="40" placeholder="node-south">')}<div class="acts" data-pad><button class="btn small">Make a key</button></div></form></details>` : ''}
    <details class="more"><summary>Controls</summary><p class="muted small">AudioBookBay blocks an address that fetches in bursts, for days. Keep the pace low.</p><div id="controls">${controls(d.stats)}</div></details>
    <details class="more"><summary>Sections</summary><div id="sections">${sections(d)}</div></details>`),
  after: () => poll(async () => { await refresh(); return 10_000; }, 10_000) };
}
async function refresh() { const d = await api('/api/admin/abb/catalog/status'); put('cat', catHtml(d)); put('sections', sections(d)); if (document.activeElement?.id !== 'budget') put('controls', controls(d.stats)); }
const control = (action, value) => api('/api/admin/abb/catalog/control', { body: value === undefined ? { action } : { action, value } });
acts.cat = async (el) => {
  const a = el.dataset.v;
  if (a === 'restart-backfill' && !await ask('Walk every listing again from page 1?', '<p>Listings already kept are refreshed, not lost. At a low pace this takes weeks.</p>', 'Start again', { danger: false })) return;
  if (a === 'run') { await api('/api/admin/abb/catalog/run', { method: 'POST' }); toast('A run has started'); } else toast((await control(a)).message || (a === 'send-report' ? 'Report sent' : 'Done'));
  await refresh();
};
changes.budget = async (el) => { toast((await control('set-budget', Number(el.value))).message || 'Saved'); };
acts.rmnode = async (el) => { if (!await ask(`Revoke the key for ${el.dataset.name}?`, '<p>That node stops working for the catalogue at once.</p>', 'Revoke key')) return; await api(`/api/admin/node-keys/${encodeURIComponent(el.dataset.v)}`, { method: 'DELETE' }); toast('Revoked'); await again(); };
submits.nodekey = async (form) => {
  const k = await api('/api/admin/node-keys', { body: { name: values(form).name.trim() } }), o = location.origin;
  sheet(`<h2>Key for ${esc(k.name)}</h2><p class="muted">Shown this once. Put these lines in the node’s two .env files, then deploy both projects to it.</p><div class="card flush" data-pad><dl>${kv('For abbcrawl/.env', `SHIM_URL=${o}\nSHIM_NODE_KEY=${k.key}\nNODE_NAME=${k.name}`)}${kv('For abbcovers/.env', `ABS_SHIM_URL=${o}\nABS_SHIM_NODE_KEY=${k.key}\nNODE_NAME=${k.name}`)}</dl></div><p class="note">abbcovers also needs its ABS_SHIM_SHARD and ABS_SHIM_SHARDS lines.</p><div class="acts"><button type="button" class="btn" data-act="close">Done</button></div>`, { onClose: () => { void again(); } });
};
