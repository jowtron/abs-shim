// Home and the list of libraries, and making a new one.
import { S, acts, ago, api, ask, base, can, changes, day, empty, esc, field, go, head, ic, kinds, many, num, ok, page, poll, provName, put, rowLink, rows, screens, seg, st, submits, toast, values, again, back } from './core.js';
import { folderState, isBusy } from './music.js';
import { openLuciola, openPholia } from './apps.js';

export const roleWord = () => (can.root ? 'owner, and you run this server' : can.own ? 'owner of these libraries' : can.add ? 'member, may add books' : 'member');

// What a library is doing, in a word.
export function libState(l) {
  if (l.kind === 'music') {
    if (S.musicAway) return st('hold', 'Music service not answering');
    const f = l.folders.filter((x) => x.scan);
    const worst = f.map(folderState).sort((a, b) => ['idle', 'ok', 'work', 'hold', 'bad'].indexOf(b[0]) - ['idle', 'ok', 'work', 'hold', 'bad'].indexOf(a[0]))[0];
    if (worst) return st(...worst);
    return l.folders.length ? '' : st('idle', 'No storage yet');
  }
  if (l.missing) return st('bad', `${num(l.missing)} missing`);
  if (!l.folders.length) return st('idle', 'No storage yet');
  if (l.folders.some((f) => f.provider === 'pcloud_oauth' && !f.profileId)) return st('hold', 'pCloud disconnected');
  return '';
}
export const amount = (l) => (l.kind === 'music' ? `${many(l.count, 'album')}, ${many(l.songs, 'song')}` : l.kind === 'podcast' ? many(l.count, 'show') : many(l.count, 'book'));
const line = (l) => [esc(amount(l)), ...new Set(l.folders.filter((f) => f.provider !== 'remote').map((f) => esc(provName(f).replace(' (WebDAV)', ''))))].join(' · ');
const libRow = (l) => `<a class="row" href="#/library/${esc(l.id)}"><span class="ico">${ic[kinds[l.kind][0]]}</span><span class="w"><b>${esc(l.name)}</b><span class="num">${line(l)}</span>${libState(l)}</span><span class="end">${ic.chev}</span></a>`;
const radioRow = () => rowLink('#/radio', 'radio', 'Radio', 'Internet stations. This list is yours alone.');
const libList = () => `<div class="card flush">${rows([...S.libs.map(libRow), ...(can.music ? [radioRow()] : [])])}</div>`;

// Everything that wants a person: [tone, icon, title, line, href].
async function attention() {
  const a = [];
  if (S.musicStale) a.push(['hold', 'clock', 'Music may be out of date here', 'The music service could not ask Rhapsode what is connected. It tries again by itself.', '#/libraries']);
  for (const l of S.libs) {
    const to = `#/library/${l.id}`;
    if (l.kind === 'music') {
      for (const f of l.folders.filter((x) => x.scan)) {
        const s = f.scan, [tone, word] = folderState(f);
        if (isBusy(s)) a.push([tone, tone === 'work' ? 'thread' : 'clock', `${l.name}: ${s.phase === 'probe' ? `reading ${num(s.read)} of ${many(s.toRead, 'new file')}` : word.toLowerCase()}`, tone === 'work' ? (s.shown?.songs ? `${many(s.shown.songs, 'song')} in the library so far.` : 'Albums go into the library as they are finished.') : 'Rhapsode keeps trying. Open it to see what can be checked.', to]);
        else if (tone === 'bad') a.push(['bad', 'alert', `${l.name}: ${word.toLowerCase()}`, s.error || 'Open it to see which ones, and why.', to]);
      }
    } else if (l.missing) a.push(['bad', 'alert', `${l.name}: ${many(l.missing, 'book')} can’t be found in storage`, 'They stay listed but won’t play.', `${to}/books?show=problems`]);
    if (can.own) for (const f of l.folders) if (f.provider === 'pcloud_oauth' && !f.profileId) a.push(['bad', 'cloud', `${l.name}: its pCloud account is disconnected`, 'Nothing on it plays until an account is connected again.', `${to}/${l.kind === 'music' ? 'folders' : 'storage'}`]);
  }
  const [pods, scans, pws, pending] = await Promise.all([
    Promise.all(S.libs.filter((l) => l.kind === 'podcast').map((l) => ok(api(`/api/admin/libraries/${l.id}/podcasts`)).then((d) => [l, d?.podcasts ?? []]))),
    Promise.all(S.libs.filter((l) => l.kind === 'book').map((l) => ok(api(`/api/admin/libraries/${l.id}/last-scan`)).then((d) => [l, d?.scan]))),
    can.music ? ok(api('/music/api/app-passwords', { open: true })) : null,
    can.root ? ok(api('/api/admin/signup/pending')) : null,
  ]);
  for (const [l, list] of pods) {
    const bad = list.filter((p) => p.last_error && (p.following || can.own));
    if (bad.length) a.push(['bad', 'alert', `${l.name}: ${many(bad.length, 'feed is', 'feeds are')} not answering`, bad.slice(0, 3).map((p) => p.title || 'A show').join(', ') + (bad.length > 3 ? ' and others' : ''), `#/library/${l.id}`]);
  }
  for (const [l, s] of scans) {
    if (s?.running) a.push(['work', 'thread', `${l.name}: a scan is on`, `Started ${ago(s.startedAt)}.`, `#/library/${l.id}/activity`]);
    else if (s?.error) a.push(['bad', 'alert', `${l.name}: the last scan failed`, s.error, `#/library/${l.id}/activity`]);
    else if (s?.report?.errorCount) a.push(['bad', 'alert', `${l.name}: ${many(s.report.errorCount, 'file')} could not be read in the last scan`, `Scanned ${ago(s.finishedAt)}.`, `#/library/${l.id}/activity`]);
  }
  for (const p of (pws?.appPasswords ?? []).filter((x) => x.paused)) a.push(['hold', 'key', 'A music app password is paused', `“${p.label}”. Turn it on again if it is yours.`, '#/apps']);
  const waiting = pending?.pending ?? [];
  S.badge = waiting.length;
  if (waiting.length) a.push(['hold', 'user', `${many(waiting.length, 'person is', 'people are')} waiting for an account`, waiting.slice(0, 3).map((x) => x.username).join(', '), '#/server/signups']);
  if (!S.me.email) a.push(['hold', 'user', 'Your account has no email address', 'Without one, a forgotten password can only be reset by the person who runs this server.', '#/account']);
  return a;
}
const needs = (a) => (a.length ? `<h2>Needs attention</h2><div class="card flush">${rows(a.map(([tone, icon, t, s, href]) => rowLink(href, icon, esc(t), esc(s), '', tone)))}</div>` : `<p class="muted allwell">${ic.check} Nothing needs your attention.</p>`);

screens.home = async () => {
  const sub = `Signed in as <b>${esc(S.me.username)}</b> · ${roleWord()}`;
  if (!S.libs.length) {
    return page(`${head('Home', sub)}${can.own ? `<div class="card"><h2>Nothing is set up yet</h2><p class="muted">Rhapsode plays files you already keep somewhere. Three steps:</p>
      <ol class="steps-list"><li><div><b>Make a library</b><p class="muted small">Audiobooks, podcasts${can.music ? ' or music' : ''}.</p></div></li><li><div><b>Connect the storage your files are in</b><p class="muted small">pCloud, an S3 bucket, or a NAS over WebDAV.</p></div></li><li><div><b>Connect an app to listen with</b><p class="muted small">Rhapsode tells you what to type into it.</p></div></li></ol>
      <div class="acts" data-pad><a class="btn" href="#/libraries/new">Make your first library</a></div></div>` : `<div class="card">${empty('shelves', 'Nothing to listen to yet', 'The owner of this library has not connected any storage.')}</div>`}${can.music ? `<h2>Radio</h2><div class="card flush">${radioRow()}</div>` : ''}`, true);
  }
  const people = ok(Promise.all([api('/api/admin/members'), can.own ? api('/api/admin/invites') : null]));
  const html = page(`${head('Home', sub)}<div class="cols"><div>
      <div id="needs">${S.needs ? needs(S.needs) : '<div class="skel block" role="status" aria-label="Looking for anything that needs attention"></div>'}</div>
      <h2>Libraries</h2><div id="libs">${libList()}</div>${can.own ? `<div class="acts" data-pad><a class="btn quiet small" href="#/libraries/new">${ic.plus}New library</a></div>` : ''}
    </div><aside><h2>Listen</h2><div class="card"><p class="muted">Pholia plays your books and podcasts in the browser. Other apps can connect too.</p>
      <div class="acts" data-pad>${openPholia('Open Pholia, signed in', 'wide')}</div>
      <div class="acts" data-pad><a class="btn quiet small" href="#/apps">${ic.apps}Connect another app</a>${can.music ? openLuciola('quiet small') : ''}</div></div>
      <h2>People</h2><div class="card flush" id="people">${rowLink('#/people', 'people', 'People', 'Who shares these libraries')}</div>
      ${can.root ? `<h2>This server</h2><div class="card flush" id="server">${rowLink('#/server', 'server', 'This server', 'Requests, accounts and space used')}</div>` : ''}
    </aside></div>`);
  return { html, after: () => {
    poll(async () => {
      if (S.at < Date.now() - 2000) await base();
      S.needs = await attention();
      put('needs', needs(S.needs)); put('libs', libList());
      if (can.root) put('server', rowLink('#/server', 'server', S.badge ? `${many(S.badge, 'request')} for an account` : 'This server', 'Requests, accounts and space used', S.badge ? `<span class="count">${S.badge}</span>` : ''));
      return S.libs.some((l) => l.kind === 'music' && l.folders.some((f) => isBusy(f.scan))) ? 5000 : 60_000;
    });
    void people.then((r) => { if (!r) return; const n = r[0].members.length, i = r[1]?.invites.length ?? 0;
      put('people', rowLink('#/people', 'people', n === 1 ? 'Only you so far' : `${num(n)} people share these libraries`, i ? `${many(i, 'invitation')} not used yet` : n === 1 ? (can.own ? 'Invite someone to share them' : '') : 'Each keeps their own place')); }, () => {});
  } };
};

screens.libraries = async (p) => {
  if (p[0] === 'new') return newLibrary();
  const uses = (id) => S.libs.filter((l) => l.folders.some((f) => f.profileId === id)).map((l) => esc(l.name));
  const accounts = S.status.profiles.filter((x) => x.provider === 'pcloud');
  const signIn = S.status.secrets.pcloudConfigured ? `<a class="row" href="/api/admin/storage/pcloud/start" data-act="topcloud"><span class="ico">${ic.plus}</span><span class="w"><b>Sign in to ${accounts.length ? 'another pCloud account' : 'pCloud'}</b><span>S3 buckets and WebDAV servers have no account here: each is connected inside a library.</span></span><span class="end">${ic.chev}</span></a>`
    : `<div class="row"><span class="ico">${ic.cloud}</span><span class="w"><b>pCloud can’t be connected yet</b><span>${can.root ? '<a href="#/server/pcloud">Set up the app key</a> first.' : 'The person who runs this server has to set it up. A NAS or an S3 bucket can be connected inside a library.'}</span></span></div>`;
  return page(`${head('Libraries', 'Each library is one kind of thing to listen to, read from one or more places.', can.own ? `<a class="btn small" href="#/libraries/new">${ic.plus}New library</a>` : '')}
    <div class="cols"><div>${S.libs.length || can.music ? libList() : ''}${S.libs.length ? '' : `<div class="card">${empty('shelves', 'No libraries yet', can.own ? 'Make one, then connect the storage your files are in.' : 'The owner has not made one yet.', can.own ? '<a class="btn" href="#/libraries/new">Make a library</a>' : '')}</div>`}</div>
    <aside>${can.own ? `<h2>Storage accounts</h2><div class="card flush">${rows([...accounts.map((x) => `<div class="row wrap"><span class="ico">${ic.cloud}</span><span class="w"><b>pCloud</b><span>${esc(x.account_label || 'Account')} · connected ${day(x.created_at)}${uses(x.id).length ? ` · used by ${uses(x.id).join(', ')}` : ' · not used by a library'}</span></span><span class="end"><button type="button" class="btn danger small" data-act="disconnect" data-v="${esc(x.id)}">Disconnect</button></span></div>`), signIn])}</div>` : '<p class="note">Only the owner can connect or remove storage.</p>'}</aside></div>`);
};
acts.topcloud = () => { try { sessionStorage.removeItem('rhapsode_connect'); } catch { /* the default lands on Libraries */ } };
acts.disconnect = async (el) => {
  const used = S.libs.flatMap((l) => l.folders.filter((f) => f.profileId === el.dataset.v).map((f) => `<b>${esc(l.name)}</b>${l.kind === 'music' ? '' : ` (${esc(l.kind === 'podcast' ? 'its kept episodes' : many(f.stats?.bookCount ?? 0, 'book'))})`}`));
  if (!await ask('Disconnect this pCloud account?', `<p>${used.length ? `${used.join(' and ')} ${used.length > 1 ? 'are' : 'is'} read through it. What is on it stops playing until an account is connected again.` : 'No library uses it.'} No file on pCloud is touched.</p>`, 'Disconnect')) return;
  await api(`/api/admin/storage/pcloud/disconnect/${encodeURIComponent(el.dataset.v)}`, { method: 'POST' });
  toast('Disconnected'); await again();
};

function newLibrary() {
  if (!can.own) return page(`${back('#/libraries', 'Libraries')}${head('New library')}<p class="note">Only the owner can make a library.</p>`, true);
  const kindList = Object.entries(kinds).filter(([k]) => k !== 'music' || can.music).map(([k, [, w]]) => [k, w]);
  return page(`${back('#/libraries', 'Libraries')}${head('New library')}
    <form data-submit="newlib"><div class="card"><div class="field"><span>What is it for?</span>${seg('kind', 'What is it for?', kindList, 'book', 'libkind')}
      ${can.music ? '<small>Audiobook and podcast apps see audiobook and podcast libraries. Music apps see music libraries. Neither sees the other’s.</small>' : ''}</div>
      ${field('Name', '<input type="text" name="name" id="libname" maxlength="80" required value="Audiobooks">', 'Apps show this name.')}
      <div id="podnone" hidden><label class="check"><input type="checkbox" name="none"><span>No storage: play every episode from its publisher<small>Nothing is kept. Storage can be connected later.</small></span></label></div>
    </div><p class="note">Next you choose where its files are.</p>
    <div class="acts"><a class="btn quiet" href="#/libraries">Cancel</a><button class="btn">Continue</button></div></form>`, true);
}
changes.libkind = (el) => {
  const n = document.getElementById('libname');
  if (Object.values(kinds).some(([, w]) => w === n.value.trim())) n.value = kinds[el.value][1];
  document.getElementById('podnone').hidden = el.value !== 'podcast';
};
// A book library has to be made with storage, and so does a podcast library
// that keeps copies: their connection makes them. So the choice is carried
// into the connecting steps, and nothing exists until the last one.
submits.newlib = async (form) => {
  const { kind, name, none } = values(form);
  if (kind === 'music' || (kind === 'podcast' && none)) {
    const r = await api('/api/admin/libraries', { body: { name, mediaType: kind, storage: 'none' } });
    toast(`${name} is made`);
    go(kind === 'music' ? `/connect/${r.libraryId}` : `/library/${r.libraryId}`);
    return;
  }
  try { sessionStorage.setItem('rhapsode_newlib', JSON.stringify({ kind, name })); } catch { /* the steps ask again */ }
  go(`/connect/new-${kind}`);
};
