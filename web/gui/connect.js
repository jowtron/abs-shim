// Connecting storage to a library: Where · Sign in · Folder · Finish.
//
// What is typed (a NAS password, an S3 key) stays in this module's memory
// until it is sent; it is never written to the browser's storage. Only which
// step to come back to is, for the trip to pCloud and back.
import { S, acts, api, back, banner, base, can, changes, day, esc, field, go, head, ic, kinds, lib, page, put, rows, screens, secret, submits, toast, values, where } from './core.js';
import { startScan } from './library.js';

const NAMES = ['Where', 'Sign in', 'Folder', 'Finish'];
const WORD = { pcloud: 'pCloud', webdav: 'NAS or WebDAV server', s3: 'S3 bucket' }, PROVIDER = { pcloud: 'pcloud_oauth', webdav: 'webdav', s3: 's3' };
const SERVICES = { r2: ['Cloudflare R2', 'https://<account id>.r2.cloudflarestorage.com', 'auto', 'The “S3 API” address on the bucket’s settings page.'], b2: ['Backblaze B2', 'https://s3.us-west-002.backblazeb2.com', 'us-west-002', 'The endpoint on the bucket’s page, with https:// in front.'], aws: ['Amazon S3', 'https://s3.us-east-1.amazonaws.com', 'us-east-1', 'With the region your bucket is in.'], wasabi: ['Wasabi', 'https://s3.us-east-1.wasabisys.com', 'us-east-1', 'With the region your bucket is in.'], other: ['Another S3-compatible service', 'https://', 'us-east-1', 'Its own help page calls this the S3 endpoint.'] };
let W = {}; // {lib, kind, config, profileId, path, list, tested, folderId, service}
let fresh = null; // the pCloud account just signed in to

const keep = { get: (k) => { try { return JSON.parse(sessionStorage.getItem(k)); } catch { return null; } }, set: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* then the steps start over */ } }, drop: (k) => { try { sessionStorage.removeItem(k); } catch { /* */ } } };
const steps = (now) => `<ol class="steps" aria-label="Steps">${NAMES.map((n, i) => `<li class="${i < now ? 'done' : i === now ? 'now' : ''}"${i === now ? ' aria-current="step"' : ''}>${i + 1}. ${n}</li>`).join('')}</ol>`;
// "new-book" and "new-podcast" stand for a library that is made at the last step.
function target(id) {
  if (!id?.startsWith('new-')) return lib(id);
  const kind = id.slice(4), n = keep.get('rhapsode_newlib');
  return kinds[kind] ? { id, name: n?.kind === kind && n.name ? n.name : kinds[kind][1], kind, folders: [], fresh: true } : null;
}
const files = (l) => (l.kind === 'music' ? 'music' : l.kind === 'podcast' ? 'episode' : 'audiobook');

// After pCloud sent the browser back (?pcloud=connected&profile_id=…).
export function returned() {
  const q = new URLSearchParams(location.search);
  if (q.get('pcloud') !== 'connected') return;
  fresh = q.get('profile_id');
  const k = keep.get('rhapsode_connect'); keep.drop('rhapsode_connect');
  if (k?.folderId) W = { lib: k.lib, kind: 'pcloud', folderId: k.folderId, path: k.path ?? '' };
  history.replaceState(null, '', location.pathname + '#' + (k?.lib ? `/connect/${k.lib}/pcloud` : '/libraries'));
}

screens.connect = async (p, q) => {
  const l = target(p[0]), kind = WORD[p[1]] ? p[1] : '', step = p[2] ?? '';
  if (!l || !can.own) return page(`${back('#/libraries', 'Libraries')}${head('Connect storage')}<p class="note">${l ? 'Only the owner can connect storage.' : 'This library is not here any more.'}</p>`, true);
  const at = `#/connect/${encodeURIComponent(l.id)}`;
  const wrap = (n, title, sub, body, prev) => page(`${back(prev ?? (l.fresh ? '#/libraries/new' : `#/library/${l.id}`), prev ? 'Back' : l.fresh ? 'New library' : l.name)}${head(title, sub)}${steps(n)}${body}`, true);
  if (W.lib !== l.id || (kind && W.kind !== kind)) W = { lib: l.id, kind, path: '' };
  if (kind === 'pcloud' && q.get('folder')) { const f = l.folders.find((x) => x.id === q.get('folder')); if (f) { W.folderId = f.id; W.path = String(f.config?.rootPath ?? '').replace(/^\/+|\/+$/g, ''); } }

  if (!kind) {
    const pc = S.status.secrets.pcloudConfigured;
    const pick = (to, icon, t, s) => `<a class="row" href="${at}/${to}"><span class="ico">${ic[icon]}</span><span class="w"><b>${t}</b><span>${s}</span></span><span class="end">${ic.chev}</span></a>`;
    return wrap(0, `Connect storage to ${l.name}`, 'Where are the files?', `<div class="choice">${pick('pcloud', 'cloud', 'pCloud', pc ? 'You sign in at pCloud and allow Rhapsode in. No password is typed here.' : 'Not set up on this server yet.')}
      ${l.kind === 'podcast' ? '' : pick('webdav', 'drive', 'A NAS or WebDAV server', 'Synology, QNAP, Nextcloud and others. It must be reachable from the internet.') + pick('s3', 'bucket', 'An S3 bucket', 'Cloudflare R2, Backblaze B2, Amazon S3, Wasabi and the like.')}</div>
      <p class="note">${l.kind === 'podcast' ? 'Podcasts need storage only to keep copies of episodes, and only pCloud can do that. Without it every episode plays from its publisher.' : `Rhapsode reads the files where they are. ${l.kind === 'music' ? 'It never writes to a music folder.' : 'It writes only when you upload or import a book.'}`}</p>`);
  }
  const mine = `${at}/${kind}`;
  if (step === 'folder' || step === 'finish') {
    if (kind === 'pcloud' ? !W.profileId : !W.config) { go(mine.slice(1)); return undefined; }
  }
  if (step === 'folder') {
    return { html: wrap(2, 'Choose the folder', l.kind === 'podcast' ? 'Copies of episodes are kept in this folder.' : `The folder your ${files(l)} files are in. Everything inside it is included.`, `<div id="picker"></div>
      <div class="acts end" data-pad><a class="btn quiet" href="${mine}">Back</a><a class="btn" id="usethis" href="${mine}/finish">Use this folder</a></div>`, mine), after: () => browse(W.path) };
  }
  if (step === 'finish') return wrap(3, 'Ready to connect', '', finish(l), `${mine}/folder`);

  if (kind === 'pcloud') {
    if (!S.status.secrets.pcloudConfigured) return wrap(1, 'pCloud', '', `${banner('hold', 'lock', 'This server can’t connect to pCloud yet.', `It needs an app key from pCloud, which the person who runs the server sets up once.${can.root ? '' : ' Ask them, or use a NAS or an S3 bucket.'}`, can.root ? '<a class="btn small" href="#/server/pcloud">Set it up</a>' : '')}`, at);
    const accounts = S.status.profiles.filter((x) => x.provider === 'pcloud').sort((a, b) => (b.id === fresh) - (a.id === fresh)), was = accounts.find((x) => x.id === fresh);
    return wrap(1, 'pCloud', was ? '' : 'Which pCloud account are the files in?', `${was ? banner('ok', 'check', 'pCloud is connected.', `Signed in${was.account_label ? ` as ${esc(was.account_label)}` : ''}. Now choose the folder.`) : ''}
      <div class="choice">${accounts.map((x) => `<button type="button" class="row" data-act="useaccount" data-v="${esc(x.id)}"><span class="ico">${ic.cloud}</span><span class="w"><b>${esc(x.account_label || 'pCloud account')}</b><span>${x.id === fresh ? 'Connected just now' : `Connected ${day(x.created_at)}`}</span></span><span class="end">${ic.chev}</span></button>`).join('')}
      <a class="row" href="/api/admin/storage/pcloud/start" data-act="topcloudfor" data-v="${esc(l.id)}"><span class="ico">${ic.out}</span><span class="w"><b>Sign in to ${accounts.length ? 'another pCloud account' : 'pCloud'}</b><span>Takes you to pCloud, then brings you back here.</span></span><span class="end">${ic.chev}</span></a></div>`, at);
  }
  const c = W.typed ?? {}, svc = SERVICES[W.service ?? 'r2'];
  const form = kind === 'webdav'
    ? `${field('Address', `<input type="text" name="baseUrl" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="https://nas.example.com/dav/" value="${esc(c.baseUrl)}">`, 'The WebDAV address of the server. It must open from the internet, not only at home.')}
       ${field('User name', `<input type="text" name="username" autocomplete="off" autocapitalize="none" spellcheck="false" required value="${esc(c.username)}">`, l.kind === 'music' ? 'An account that can only read this share is enough, and safest.' : '')}
       ${secret('Password', 'password', 'Kept on the server so it can read the files. It is never shown again, here or in any app.', 'off', c.password)}`
    : `${field('Service', `<select name="service" data-change="service">${Object.entries(SERVICES).map(([k, [n]]) => `<option value="${k}"${k === (W.service ?? 'r2') ? ' selected' : ''}>${n}</option>`).join('')}</select>`)}
       ${field('Endpoint', `<input type="text" name="endpoint" inputmode="url" autocomplete="off" autocapitalize="none" spellcheck="false" required placeholder="${esc(svc[1])}" value="${esc(c.endpoint)}">`, esc(svc[3]))}
       <div class="cols even">${field('Bucket', `<input type="text" name="bucket" autocomplete="off" autocapitalize="none" spellcheck="false" required value="${esc(c.bucket)}">`)}${field('Region', `<input type="text" name="region" autocomplete="off" autocapitalize="none" spellcheck="false" required value="${esc(c.region ?? svc[2])}">`, 'R2 is “auto”. Amazon is like “us-east-1”.')}</div>
       ${field('Access key ID', `<input type="text" name="accessKeyId" autocomplete="off" autocapitalize="none" spellcheck="false" required value="${esc(c.accessKeyId)}">`)}${secret('Secret access key', 'secretAccessKey', l.kind === 'music' ? 'A key that can only read this bucket is enough for music.' : 'Kept on the server so it can read the files. It is never shown again.', 'off', c.secretAccessKey)}`;
  return wrap(1, kind === 'webdav' ? 'Your NAS or WebDAV server' : 'Your S3 bucket', 'Type its details once, test them, then choose the folder.', `<form data-submit="testconn" autocomplete="off"><div class="card">${form}</div><div id="result" data-pad>${W.config ? W.result : ''}</div>
    <div class="acts end" data-pad id="connacts">${testActs(mine)}</div></form>`, at);
};
const testActs = (mine) => `<a class="btn quiet" href="#/connect/${encodeURIComponent(W.lib)}">Back</a>${W.config ? `<button class="btn quiet">Test again</button><a class="btn" href="${mine}/folder">Choose the folder</a>` : '<button class="btn">Test connection</button>'}`;
changes.service = (el) => { const f = el.form, was = SERVICES[W.service ?? 'r2'], now = SERVICES[el.value]; W.service = el.value;
  f.endpoint.placeholder = now[1]; document.getElementById(f.endpoint.id + '-h').textContent = now[3]; if (!f.region.value || f.region.value === was[2]) f.region.value = now[2]; };

const ask = (path) => api('/api/admin/storage/browse', { body: { provider: PROVIDER[W.kind], config: W.config ?? {}, path, ...(W.profileId ? { profileId: W.profileId } : {}), purpose: lib(W.lib)?.kind === 'music' ? 'music' : 'books' } });
const host = (u) => String(u ?? '').replace(/^https?:\/\//i, '').split('/')[0];
// What went wrong, and what the person can do about it.
export function explain(message, status, who) {
  const m = String(message ?? ''), code = status || Number(/\b(?:HTTP |status )?([45]\d\d)\b/.exec(m)?.[1] ?? 0);
  if (/not a URL|Invalid URL/i.test(m)) return ['That address is not a web address.', 'It looks like https://nas.example.com/dav/'];
  if (code === 401) return ['It answered, but refused the user name and password (401).', 'Check both. Some NAS systems want an app password here in place of your usual one.'];
  if (/InvalidAccessKeyId/.test(m)) return ['It does not know that access key ID.', 'Check it, and that it belongs to this service.'];
  if (/SignatureDoesNotMatch/.test(m)) return ['The secret access key does not match the access key ID.', 'Copy the secret again. Some services show it only once: then make a new key.'];
  if (/NoSuchBucket/.test(m)) return ['There is no bucket with that name there.', 'Check the bucket’s name, its region and the endpoint.'];
  if (code === 403) return ['It answered, but does not allow this (403).', 'The account or key needs permission to list and read these files.'];
  if (code === 404) return ['It answered, but there is nothing at that address (404).', 'Check the path in the address. The WebDAV address often ends in /dav/ or /webdav/.'];
  if (code === 405) return ['It answered, but not as a WebDAV server (405).', 'Check that WebDAV is turned on there, and the path in the address.'];
  if (code >= 520 || code === 502 || code === 503 || code === 504 || /within \d+ seconds|network|fetch failed|connect/i.test(m)) return [`No proper answer from ${who || 'the storage'}${code ? ` (${code})` : ''}.`, 'Rhapsode connects from the internet, not from your home network. An address that only works on your Wi-Fi (192.168…, .local) can’t be used. Check that it is on, and that its public address or tunnel is working.'];
  return ['It could not be read.', esc(m)];
}
submits.testconn = async (form) => {
  const v = values(form); delete v.service;
  W.typed = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, /password|secret/i.test(k) ? x : x.trim()]));
  if (W.typed.endpoint && !/^https?:\/\//i.test(W.typed.endpoint)) W.typed.endpoint = 'https://' + W.typed.endpoint;
  if (W.typed.endpoint) W.typed.endpoint = W.typed.endpoint.replace(/\/+$/, '');
  W.config = W.typed;
  const who = host(W.typed.baseUrl ?? W.typed.endpoint);
  put('result', banner('work', 'thread', 'Testing…', `Asking ${esc(who)} for its top folder.`));
  const mine = `#/connect/${encodeURIComponent(W.lib)}/${W.kind}`, t0 = performance.now(), mineIs = W;
  try {
    const slow = new Promise((_, no) => setTimeout(() => no(Object.assign(new Error('No answer within 25 seconds'), { status: -1 })), 25_000));
    const r = await Promise.race([ask(''), slow]);
    if (W !== mineIs) return;
    W.list = { path: '', ...r };
    W.result = banner('ok', 'check', `Connected. It answered in ${((performance.now() - t0) / 1000).toFixed(1)} s.`, `${r.dirs.length === 1 ? '1 folder' : `${r.dirs.length} folders`} at the top.${W.kind === 'webdav' && !/^https?:/i.test(W.typed.baseUrl) ? ' “https://” was added to the address.' : ''}`);
  } catch (e) {
    if (e.status === 401) throw e;
    if (W !== mineIs) return;
    W.config = null;
    const [title, body] = e.status === 0 ? [e.message, 'This page could not reach Rhapsode itself. Check your connection.'] : explain(e.message, 0, who);
    W.result = banner('bad', 'alert', title, body);
  }
  put('result', W.result); put('connacts', testActs(mine));
  document.getElementById('result').scrollIntoView({ block: 'nearest' });
};
acts.useaccount = (el) => { W.profileId = el.dataset.v; W.list = null; go(`/connect/${encodeURIComponent(W.lib)}/pcloud/folder`); };
acts.topcloudfor = (el) => keep.set('rhapsode_connect', { lib: el.dataset.v, folderId: W.folderId, path: W.path });

async function browse(path) {
  const l = target(W.lib), root = W.kind === 'pcloud' ? 'pCloud' : W.kind === 's3' ? W.config.bucket : host(W.config.baseUrl), parts = path.split('/').filter(Boolean), of = W;
  W.path = path;
  const crumbs = `<div class="crumbs" role="group" aria-label="You are in"><button type="button" data-act="browse" data-v=""${parts.length ? '' : ' aria-current="true"'}>${esc(root)}</button>${parts.map((x, i) => `<span aria-hidden="true">/</span><button type="button" data-act="browse" data-v="${esc(parts.slice(0, i + 1).join('/'))}"${i === parts.length - 1 ? ' aria-current="true"' : ''}>${esc(x)}</button>`).join('')}</div>`;
  const use = document.getElementById('usethis');
  if (use) use.textContent = parts.length ? `Use “${parts.at(-1)}”` : 'Use the top folder';
  if (W.list?.path !== path) {
    put('picker', `<div class="picker" aria-busy="true">${crumbs}<div class="here" role="status">Opening…</div></div>`);
    try { const r = await ask(path); if (of !== W || W.path !== path) return; W.list = { ...r, path }; } catch (e) {
      if (e.status === 401 || of !== W || W.path !== path) return;
      const [t, b] = explain(e.message, 0, root);
      put('picker', `<div class="picker">${crumbs}<div class="here">${banner('bad', 'alert', t, b, `<button type="button" class="btn quiet small" data-act="browse" data-v="${esc(path)}">Try again</button>`)}</div></div>`);
      return;
    }
  }
  const { dirs, audioFiles: n } = W.list, w = files(l);
  put('picker', `<div class="picker">${crumbs}${dirs.length ? rows(dirs.map((d) => `<button type="button" class="row" data-act="browse" data-v="${esc((path ? path + '/' : '') + d)}">${ic.folder}<span class="w"><b>${esc(d)}</b></span><span class="end">${ic.chev}</span></button>`)) : '<div class="here">No folders inside this one.</div>'}
    <div class="here num" role="status">${l.kind === 'podcast' ? 'A folder is made in here for each show.' : n ? `${n.toLocaleString()} ${w} ${n === 1 ? 'file' : 'files'} directly in this folder.` : `No ${w} files directly in this folder.${dirs.length ? ' Folders inside it are still included.' : ''}`}</div></div>`);
}
acts.browse = (el) => { if (W.list?.path === el.dataset.v && el.closest('.banner')) W.list = null; return browse(el.dataset.v); };

function finish(l) {
  const folder = { provider: PROVIDER[W.kind], config: W.kind === 'pcloud' ? { rootPath: W.path } : W.kind === 's3' ? { ...W.config, prefix: W.path } : { ...W.config, rootPath: W.path } };
  const row = (k, v) => `<div class="kv one"><dt>${k}</dt><dd>${esc(v)}</dd></div>`;
  const next = l.kind === 'podcast' ? ['New episodes of shows set to “Keep a copy” are copied into this folder as they come out.', 'Episodes keep playing from their publisher until a copy is there.']
    : l.kind === 'music' ? ['The folder is scanned, starting within a minute. You can watch it, or close the page.', 'Albums go into the library as they are finished, the first after about a minute. A large folder on a slow connection can take hours: the page tells you the pace.', 'Nothing in the folder is changed.']
      : W.folderId ? ['The books of this connection are read from the folder again. Everyone’s place in them is kept.', 'A scan then looks for new ones.']
        : ['The folder is scanned now: keep the next page open until it says it is done.', 'Each book shows up in apps as soon as it has been read.', 'Nothing in the folder is changed.'];
  return `<div class="card flush"><dl>${row('Library', l.name)}${row('Storage', WORD[W.kind])}${row('Folder', where(folder))}</dl></div><h2>What happens next</h2><ol class="steps-list">${next.map((x) => `<li><div>${x}</div></li>`).join('')}</ol>
    <div class="acts end" data-pad><a class="btn quiet" href="#/connect/${encodeURIComponent(l.id)}/${W.kind}/folder">Back</a><button type="button" class="btn" data-act="connectgo">${l.kind === 'podcast' ? 'Connect' : 'Connect and scan'}</button></div>`;
}
acts.connectgo = async () => {
  const l = target(W.lib), rootPath = '/' + W.path;
  let id = l.id, folderId = null;
  if (l.fresh && W.kind === 'pcloud') {
    ({ libraryId: id, folderId } = await api('/api/admin/libraries', { body: { name: l.name, mediaType: l.kind, storage: { profileId: W.profileId, rootPath } } }));
  } else {
    if (l.fresh) { W.made ??= (await api('/api/admin/libraries', { body: { name: l.name, mediaType: l.kind, storage: 'none' } })).libraryId; id = W.made; }
    const old = W.folderId ?? (l.kind === 'podcast' ? l.folders.find((f) => f.provider === 'pcloud_oauth')?.id : undefined);
    const body = W.kind === 'pcloud' ? { profileId: W.profileId, rootPath, ...(old ? { folderId: old } : { add: true }) } : W.kind === 's3' ? { ...W.config, prefix: W.path } : { ...W.config, rootPath: W.path };
    ({ folderId } = await api(`/api/admin/storage/folder/${W.kind}`, { body: { libraryId: id, ...body } }));
  }
  keep.drop('rhapsode_newlib');
  W = {}; fresh = null;
  await base();
  if (l.kind === 'music') { await api(`/music/api/sources/${encodeURIComponent(folderId)}/scan`, { body: {}, open: true }).catch(() => { /* its own clock starts it within a minute */ }); toast('Connected. The scan starts within a minute.'); go(`/library/${id}/folders`); }
  else if (l.kind === 'podcast') { toast('Connected'); go(`/library/${id}/shows`); }
  else { startScan(id); go(`/library/${id}/activity`); }
};
