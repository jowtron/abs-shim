// Music libraries in Rhapsode, against the code from before they existed.
//
//   npx tsx scripts/music/server.test.ts
//
// 1. The same requests, by three people of two households, to the old code
//    with no music and to this code with music libraries there: every answer
//    must be the same bytes. Every GET route in the source has to be asked or
//    be on a list saying why not.
// 2. Every route that takes a library or folder id answers a music one as it
//    answers one that doesn't exist, whoever asks.
// 3. The cron's parts never touch music storage.
// 4. /admin's music calls, by role and household.
// 5. The bridge, through a real service binding.
// 6. A lock or a password reset with a music Worker that is absent, broken or
//    silent.
// 7. The page's own routes: its shell and headers, testing saved storage,
//    renaming, the kept scan report, by role and household.
// Everything is made up and local, in a temporary folder deleted at the end.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { derivedId } from '../../src/lib/ids';
import { collectAudioFiles } from '../../src/scanner/scan';
import { check, verdict } from '../opus-mp4/fixtures';
import { DAV, freePorts, Rhapsode, Storage } from '../opus-mp4/harness';

const HERE = path.dirname(new URL(import.meta.url).pathname), ROOT = path.resolve(HERE, '../..');
const BEFORE = '9008701'; // the last commit without any of this
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhapsode-music-'));
const [port, storagePort, musicPort, listPort] = await freePorts(4, 13_560) as [number, number, number, number];
fs.mkdirSync(path.join(dir, 'media'));
const storage = new Storage(path.join(dir, 'media'), storagePort), musicStorage = new Storage(path.join(dir, 'media'), musicPort);
const S = `http://127.0.0.1:${storagePort}`, M = `http://127.0.0.1:${musicPort}`;
let running: Rhapsode | null = null;
const cleanUp = async () => { await running?.stop(); storage.close(); musicStorage.close(); fs.rmSync(dir, { recursive: true, force: true }); };
process.on('SIGINT', () => void cleanUp().then(() => process.exit(130)));

// The old code, with the same doors.
function oldTree(): string {
  const at = path.join(dir, 'before');
  fs.mkdirSync(at);
  execFileSync('tar', ['-x', '-C', at], { input: execFileSync('git', ['-C', ROOT, 'archive', BEFORE, 'src', 'migrations', 'web', 'package.json', 'tsconfig.json'], { maxBuffer: 1 << 28 }) });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(at, 'node_modules'));
  const to = path.join(at, 'scripts/music');
  fs.mkdirSync(to, { recursive: true });
  fs.copyFileSync(path.join(HERE, 'doors.ts'), path.join(to, 'doors.ts'));
  fs.writeFileSync(path.join(to, 'wrangler.toml'), fs.readFileSync(path.join(HERE, 'wrangler.toml'), 'utf8').replace('dev-worker.ts', 'doors.ts').replace(/\[\[services\]\][\s\S]*?(?=\[\[d1)/, ''));
  return to;
}
async function withServer<T>(code: string, state: string, f: (s: Rhapsode) => Promise<T>): Promise<T> {
  const s = running = new Rhapsode(port, null, path.join(dir, state), code);
  try { await s.start(); return await f(s); } catch (e) { console.log(s.output.slice(-3000)); throw e; } finally { await s.stop(); running = null; }
}

// ── The people and what they have ──
const T0 = 1_700_000_000_000;
type Who = 'ada' | 'ben' | 'cy'; // owner and member of household A (ada also runs the server), owner of B
const tenantOf: Record<Who, string> = { ada: 'tnt_a', ben: 'tnt_a', cy: 'tnt_b' };
const PASSWORD = 'made-up-password', NOW = Date.now() + 60_000;
let tokens = {} as Record<Who, string>, opsToken = '';

async function seed(s: Rhapsode): Promise<void> {
  const hash = await s.json<string>('/__test/hash', { body: { password: PASSWORD } });
  const q = (sql: string, ...b: unknown[]) => s.sql(sql, ...b);
  for (const [i, who] of (['ada', 'ben', 'cy'] as Who[]).entries()) {
    await q(`INSERT INTO users (id, username, email, type, password_hash, is_active, is_locked, signup_status, created_at) VALUES (?, ?, ?, ?, ?, 1, 0, 'active', ?)`,
      who, who, `${who}@example.invalid`, who === 'ada' ? 'root' : 'user', hash, T0 + i);
  }
  for (const [t, o] of [['tnt_a', 'ada'], ['tnt_b', 'cy']]) await q('INSERT INTO tenants VALUES (?, ?, ?, ?, ?)', t, t, o, T0, T0);
  for (const [i, who] of (['ada', 'ben', 'cy'] as Who[]).entries()) await q(`INSERT INTO tenant_members VALUES (?, ?, ?, 1, ?)`, tenantOf[who], who, who === 'ben' ? 'member' : 'owner', T0 + i);
  await q(`INSERT INTO tenant_settings (tenant_id, key, value, updated_at) VALUES ('tnt_a', 'members_can_add', '1', ?)`, T0).catch(() => q(`INSERT INTO tenant_settings (tenant_id, key, value) VALUES ('tnt_a', 'members_can_add', '1')`));
  await q(`INSERT INTO oauth_profiles (id, provider, access_token, api_host, account_label, created_at, tenant_id) VALUES ('pc', 'pcloud', 'pcloud-secret', '127.0.0.1:1', 'a@example.invalid', ?, 'tnt_a')`, T0);
  await q(`INSERT INTO audible_accounts VALUES ('ada', 'tnt_a', 'ada', 'ada', ?)`, T0);
  const lib = (id: string, t: string, type: string, order: number) => q(`INSERT INTO libraries (id, name, display_order, media_type, icon, provider, settings, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, 'audiobookshelf', 'audible', '{}', ?, ?, ?)`, id, id, order, type, T0, T0, t);
  await lib('books', 'tnt_a', 'book', 1); await lib('pods', 'tnt_a', 'podcast', 2); await lib('cybooks', 'tnt_b', 'book', 1);
  const folder = (id: string, l: string, t: string, provider: string, config: unknown, profile: string | null = null) =>
    q(`INSERT INTO library_folders (id, library_id, filedn_base_url, added_at, provider, config_json, profile_id, tenant_id) VALUES (?, ?, '', ?, ?, ?, ?, ?)`, id, l, T0, provider, JSON.stringify(config), profile, t);
  await folder('f-dav', 'books', 'tnt_a', 'webdav', { baseUrl: S + '/dav/', rootPath: '', ...DAV });
  await folder('f-pc', 'books', 'tnt_a', 'pcloud_oauth', { rootPath: '/Audiobooks' }, 'pc');
  await folder('f-pod', 'pods', 'tnt_a', 'remote', {});
  await folder('f-cy', 'cybooks', 'tnt_b', 's3', { endpoint: S, bucket: 'b', region: 'auto', prefix: '', accessKeyId: 'k', secretAccessKey: 's' });
  await q(`INSERT INTO library_views VALUES ('view-1', 'tnt_a', 'books', 'Some', NULL, 'Shelf/', NULL, 0, ?)`, T0);
  let at = T0;
  const authors = new Map<string, string[]>();
  const book = async (id: string, l: string, f: string, t: string, title: string, author: string, series: string | null) => {
    at += 60_000;
    await q(`INSERT INTO library_items (id, library_id, folder_id, ino, rel_path, is_file, media_type, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, 0, 'book', ?, ?, ?)`, id, l, f, 'ino-' + id, `${id === 'b1' ? '' : 'Shelf/'}${id}`, at, at, t);
    await q(`INSERT INTO book_metadata (library_item_id, tenant_id, title, author_name, narrator_name, series_name, series_sequence, publish_year) VALUES (?, ?, ?, ?, 'Una Voce', ?, ?, 1999)`, id, t, title, author, series, series && '1')
      .catch(() => q(`INSERT INTO book_metadata (library_item_id, tenant_id, title, author_name, series_name, series_sequence, publish_year) VALUES (?, ?, ?, ?, ?, ?, 1999)`, id, t, title, author, series, series && '1'));
    await q(`INSERT INTO audio_files (id, library_item_id, tenant_id, index_no, filedn_url, ino, duration_seconds, size_bytes, mime_type, format, codec, added_at, rel_path) VALUES (?, ?, ?, 1, '', ?, 3600, 1000, 'audio/mp4', 'm4b', 'aac', ?, ?)`, id + '-1', id, t, `ino-${id}-1`, at, id + '.m4b');
    await q('INSERT INTO chapters (library_item_id, chapter_index, title, start_seconds, end_seconds) VALUES (?, 0, ?, 0, 3600)', id, 'All of it');
    authors.set(l + '|' + author, [l, t, author]);
  };
  await book('b1', 'books', 'f-dav', 'tnt_a', 'Music for Chameleons', 'Ann Author', null);
  await book('b2', 'books', 'f-dav', 'tnt_a', 'A Second Book', 'Ann Author', 'Things');
  await book('b3', 'books', 'f-pc', 'tnt_a', 'A Second Book', 'Ann Author', 'Things');
  await book('c1', 'cybooks', 'f-cy', 'tnt_b', 'Someone Else’s', 'Bob Writer', null);
  for (const [l, t, name] of authors.values()) await q(`INSERT INTO author_meta (author_id, tenant_id, library_id, name, checked_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`, await derivedId(l!, 'author', name!), t, l, name, Date.now(), T0);
  await q(`INSERT INTO library_items (id, library_id, folder_id, ino, rel_path, is_file, media_type, created_at, updated_at, tenant_id) VALUES ('show', 'pods', 'f-pod', 'ino-show', 'Show', 0, 'podcast', ?, ?, 'tnt_a')`, T0, T0);
  await q(`INSERT INTO podcasts (library_item_id, tenant_id, feed_url, title, author, last_episode_check, next_check_at, parse_version, created_at, updated_at) VALUES ('show', 'tnt_a', ?, 'A Show', 'Host', ?, ?, 99, ?, ?)`, S + '/f/feed.xml', Date.now(), Date.now() + 864e5, T0, T0);
  for (const n of [1, 2]) await q(`INSERT INTO podcast_episodes (id, library_item_id, tenant_id, ino, guid, idx, title, published_at, enclosure_url, duration_seconds, size_bytes, in_library, created_at, updated_at) VALUES (?, 'show', 'tnt_a', ?, ?, ?, ?, ?, ?, 600, 1000, 1, ?, ?)`, 'ep' + n, 'ino-ep' + n, 'g' + n, n, 'Episode ' + n, T0 + n * 1000, `${S}/f/ep${n}.mp3`, T0, T0);
  for (const u of ['ada', 'ben']) await q(`INSERT INTO podcast_follows VALUES (?, 'show', 'tnt_a', ?)`, u, T0);
  await q(`INSERT INTO playlists (id, tenant_id, user_id, library_id, name, rules, created_at, updated_at) VALUES ('pl', 'tnt_a', 'ada', 'books', 'Mine', NULL, ?, ?)`, T0, T0);
  await q(`INSERT INTO playlist_items (playlist_id, position, library_item_id, added_at) VALUES ('pl', 0, 'b1', ?)`, T0);
  for (const who of ['ada', 'ben', 'cy'] as Who[]) tokens[who] = (await s.json('/__test/token', { body: { id: who } })).token;
  await s.json('/api/me/progress/b1', { method: 'PATCH', token: tokens.ada, body: { currentTime: 1800, duration: 3600, progress: 0.5 } }).catch(() => fetch(s.base + '/api/me/progress/b1', { method: 'PATCH', headers: { Authorization: `Bearer ${tokens.ada}`, 'Content-Type': 'application/json' }, body: '{"currentTime":1800,"duration":3600,"progress":0.5}' }));
}

// ── 1. What is asked ──
const libs = ['books', 'pods', 'view-1', 'cybooks', 'nonesuch'];
const author = await derivedId('books', 'author', 'Ann Author'), series = await derivedId('books', 'series', 'Things');
const PATHS: string[] = [
  '/status', '/ping', '/healthcheck', '/audiobookshelf/library/books',
  '/api/me', '/api/me/account', '/api/me/progress/b1', '/api/me/progress/show/ep1', '/api/me/listening-stats', '/api/me/stats/year/2023', '/api/me/item/listening-sessions/b1', '/api/me/listening-sessions',
  '/api/tags', '/api/tasks', '/api/stats/year/2023', '/api/notifications', '/api/capabilities', '/api/no-such-route', '/api/auth/passkey/list', '/api/push/status', '/api/analysis/runs', '/api/analysis/hosts?libraryId=pods',
  '/api/libraries', '/api/playlists', '/api/playlists/pl', `/api/authors/${author}`, `/api/authors/${author}?include=items,series`, `/api/authors/${author}/image`, `/api/series/${series}`,
  ...libs.flatMap((l) => ['', '?include=filterdata', '/personalized', '/items', '/items?limit=2&page=0', '/items?filter=issues', '/stats', '/search?q=music', '/search?q=ann', '/authors', '/authors?limit=10&page=0', '/series', '/series?limit=10&page=0', '/playlists', '/collections', '/recent-episodes', '/podcast-titles', '/episode-downloads', '/opml'].map((x) => `/api/libraries/${l}${x}`)),
  ...libs.flatMap((l) => ['podcasts', 'views', 'items', 'duplicates'].map((x) => `/api/admin/libraries/${l}/${x}`)),
  ...libs.map((l) => `/api/podcasts/shows?libraryId=${l}`),
  '/api/items/b1', '/api/items/b1?expanded=1&include=progress', '/api/items/show?expanded=1', '/api/items/c1', '/api/items/b1/cover', '/api/items/b1/file/ino-b1-1', '/api/items/b1/file/ino-b1-1/mp4/x.m4a', '/metadata/items/b1/cover.jpg',
  '/api/podcasts/show/episode/ep1', '/api/podcasts/show/all-episodes', '/api/podcasts/show/downloads', '/api/podcasts/show/clear-queue', '/api/podcasts/show/search-episode?title=episode', '/api/podcasts/show/archive', '/api/podcasts/show/episode/ep1/transcript', '/api/podcasts/show/episode/ep1/analysis', '/api/podcasts/show/episode/ep1/video/0',
  '/api/admin/storage/status', '/api/admin/storage/r2-usage', '/api/admin/members', '/api/admin/invites', '/api/admin/users', '/api/admin/signup/pending', '/api/admin/signup/mode', '/api/admin/node-keys',
  '/api/admin/storage/folder/f-pc/extract/status', '/api/admin/storage/folder/f-dav/fetch-url/progress?relPath=x', '/api/admin/abb/settings', '/api/admin/abb/grabs', '/api/admin/abb/catalog/status', '/api/admin/abb/catalog/categories', '/api/admin/abb/catalog/browse',
  '/public/proxy/f-dav/x.m4b?exp=1&sig=x', '/public/session/nope/track/1', '/public/session/nope/track/1/mp4/x.m4a', '/public/abb-cover/x.jpg', '/ops', '/api/ops/stats', '/rest/ping', '/music/admin',
];
const NOT_ASKED: Record<string, string> = {
  '/admin': 'the page itself, changed on purpose', '/admin/': 'as /admin', '/account': 'as /admin', '/account/': 'as /admin', '/signup': 'as /admin', '/signup/': 'as /admin', '/reset': 'as /admin', '/reset/': 'as /admin',
  '/': 'the landing page, changed on purpose', '/api/admin/libraries/:id/last-scan': 'new, see 7', '/api/librivox/search': 'asks archive.org; scripts/librivox/server.test.ts', '/api/librivox/browse': 'new, as search', '/api/librivox/titles': 'new, as search', '/ops/': 'as /ops',
  '/socket.io/*': 'a stub that reads no table', '/api/search/podcast': "asks Apple's directory", '/api/podcasts/:id/checknew': 'fetches a feed; reads one show',
  '/api/admin/storage/pcloud/start': 'makes a random state; reads no library', '/api/admin/storage/pcloud/callback': 'asks pCloud', '/api/admin/abb/search': 'asks AudioBookBay', '/api/admin/abb/details': 'asks AudioBookBay',
  '/api/admin/abb/torrents': 'asks the torrent service', '/api/admin/abb/torrents/:id': 'asks the torrent service', '/api/admin/abb/catalog/covers/pending': "a node's work list, no library in it",
  '/api/admin/audible/accounts': 'asks the wharf node', '/api/admin/audible/library': 'asks the wharf node', '/api/admin/audible/jobs': 'asks the wharf node', '/api/admin/audible/jobs/:id': 'asks the wharf node', '/api/admin/audible/jobs/:id/log': 'asks the wharf node',
};
// Every GET route in the source is asked or excused.
function coverage(): void {
  const index = fs.readFileSync(path.join(ROOT, 'src/index.ts'), 'utf8'), missing: string[] = [];
  const mount = new Map([...index.matchAll(/app\.route\('([^']+)', (\w+)\)/g)].map((m) => [m[2]!, m[1]!]));
  const routes: string[] = [];
  for (const f of ['index.ts', ...fs.readdirSync(path.join(ROOT, 'src/routes')).map((x) => 'routes/' + x)]) {
    for (const m of fs.readFileSync(path.join(ROOT, 'src', f), 'utf8').matchAll(/^(\w+)\.(?:get|all)\('([^']+)'/gm)) {
      if (m[1] !== 'app' && !mount.has(m[1]!)) continue;
      routes.push(((mount.get(m[1]!) ?? '') + m[2]).replace(/(.)\/$/, m[1] === 'app' ? '$1/' : '$1'));
    }
  }
  const asked = PATHS.map((p) => p.split('?')[0]!);
  for (const r of routes) {
    const re = new RegExp('^' + r.replace(/[.]/g, '\\.').replace(/:\w+/g, '[^/]+').replace(/\*/g, '.*') + '$');
    if (!(r in NOT_ASKED) && !asked.some((p) => re.test(p))) missing.push(r);
  }
  check(`1 every one of the ${routes.length} GET routes is compared or excused`, routes.length > 80 && !missing.length, missing.join(' '));
}
type Answer = { status: number; type: string; body: string };
async function ask(s: Rhapsode, p: string, who: Who | null, init: RequestInit = {}): Promise<Answer> {
  const r = await fetch(s.base + p, { redirect: 'manual', ...init, headers: { ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}), ...(p.startsWith('/api/ops') ? { 'Cf-Access-Jwt-Assertion': opsToken } : {}), ...init.headers as object } });
  return { status: r.status, type: `${r.headers.get('content-type')} ${r.headers.get('content-length') ?? ''}`, body: Buffer.from(await r.arrayBuffer()).toString('latin1') };
}
async function askAll(s: Rhapsode): Promise<Map<string, Answer>> {
  opsToken = await s.json('/__test/ops-token');
  await s.json('/__test/freeze', { body: NOW });
  const out = new Map<string, Answer>();
  for (const who of [null, 'ada', 'ben', 'cy'] as const) for (const p of PATHS) out.set(`${who} ${p}`, await ask(s, p, who));
  for (const who of ['ada', 'ben', 'cy'] as const) {
    // Signing in. The refresh token is random bytes; all else is compared, the access token included.
    const r = await ask(s, '/login', null, { method: 'POST', body: JSON.stringify({ username: who, password: PASSWORD }), headers: { 'Content-Type': 'application/json' } });
    out.set(who + ' login', { ...r, body: r.body.replace(/"refreshToken":"[^"]+"/g, '') });
    out.set(who + ' authorize', await ask(s, '/api/authorize', who, { method: 'POST' }));
  }
  await s.json('/__test/freeze', { body: null });
  return out;
}
const differing = (a: Map<string, Answer>, b: Map<string, Answer>) => [...a].filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(b.get(k))).map(([k]) => k);

const music = {} as { dav: string; empty: string; pc: string; cy: string; fDav: string; fS3: string; fPc: string; fCy: string };
const jsonInit = (method: string, body?: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

try {
  coverage();
  await storage.listen(); await musicStorage.listen();
  const before = oldTree();
  new Rhapsode(port, null, path.join(dir, 'plain'), HERE).migrate();
  await withServer(before, 'plain', seed);
  fs.cpSync(path.join(dir, 'plain'), path.join(dir, 'music'), { recursive: true });
  fs.cpSync(path.join(dir, 'plain'), path.join(dir, 'again'), { recursive: true });
  const old = await withServer(before, 'plain', askAll);
  const twice = await withServer(before, 'again', askAll);
  check('1 the comparison itself is steady: the old code twice', differing(old, twice).length === 0, differing(old, twice).join(' | '));
  const good = [...old.values()].filter((a) => a.status === 200).length;
  check('1 and it compares real answers', good > 250 && old.get('ada /api/libraries/books/items')!.body.includes('Chameleons') && old.get('ada /api/ops/stats')!.status === 200, `${good} of ${old.size} were 200`);

  await withServer(HERE, 'music', async (s) => {
    await makeMusic(s);
    fs.mkdirSync(path.join(dir, 'x'));
    // Household B with the AudioBookBay switch on, as every household was
    // before it (scripts/acquire has it off).
    await s.sql(`INSERT INTO tenant_settings (tenant_id, key, value, updated_at) VALUES ('tnt_b', 'abb_allowed', '1', ?)`, T0);
    const now = await askAll(s);
    // Added since, and meant to be there: /api/librivox (scripts/librivox).
    for (const who of ['ada', 'ben', 'cy']) { const x = now.get(`${who} /api/admin/abb/settings`)!; x.body = x.body.replace('"canLibrivox":true,', ''); const y = now.get(`${who} /api/capabilities`)!; y.body = y.body.replace('"librivox":{"search":true,"browse":true},', ''); }
    { const x = now.get('ada /api/admin/users')!; x.body = x.body.replace(/,"abbAllowed":(true|false)/g, ''); x.type = old.get('ada /api/admin/users')!.type; }
    const d = differing(old, now);
    for (const k of d.slice(0, 5)) console.log(`--- ${k}\nold ${JSON.stringify(old.get(k)).slice(0, 600)}\nnew ${JSON.stringify(now.get(k)).slice(0, 600)}`);
    check(`1 with music there, ${old.size} answers are the same bytes as before`, d.length === 0, d.join(' | '));
    check('1 none of them names it', ![...now.values()].some((a) => /Hidden Music|m-secret/.test(a.body)));
    await strangers(s);
    await cron(s);
    await admin(s);
    await page(s);
    await recordings();
    await bridge(s);
    await accountChanges(s);
    check('nothing was asked of the outside world', (await s.json<string[]>('/__test/refused')).filter((h) => h !== '127.0.0.1').length === 0, JSON.stringify(await s.json('/__test/refused')));
  });
  // The test can fail: the old code, given the same rows, shows them.
  fs.cpSync(path.join(dir, 'music'), path.join(dir, 'leak'), { recursive: true });
  const leak = await withServer(before, 'leak', askAll);
  check('1 the old code would have shown music (so the comparison would notice)', differing(old, leak).some((k) => k === 'ada /api/libraries') && leak.get('ada /api/libraries')!.body.includes('Hidden Music'), '');
} catch (e) {
  check('the tests ran to the end', false, e instanceof Error ? `${e.stack} ${String(e.cause ?? '')}` : String(e));
} finally {
  await cleanUp();
}
verdict();

async function makeMusic(s: Rhapsode): Promise<void> {
  const make = (who: Who, name: string, storageArg: unknown) => s.json('/api/admin/libraries', { token: tokens[who], body: { name, mediaType: 'music', storage: storageArg } });
  music.dav = (await make('ada', 'Hidden Music', 'none')).libraryId;
  music.empty = (await make('ada', 'Hidden Music, empty', 'none')).libraryId;
  const pc = await make('ada', 'Hidden Music on pCloud', { profileId: 'pc', rootPath: 'Music' });
  [music.pc, music.fPc] = [pc.libraryId, pc.folderId];
  music.cy = (await make('cy', 'Hidden Music of Cy', 'none')).libraryId;
  const dav = (l: string, who: Who) => s.json('/api/admin/storage/folder/webdav', { token: tokens[who], body: { libraryId: l, baseUrl: M + '/dav/', ...DAV, password: 'm-secret', rootPath: 'music' } });
  music.fDav = (await dav(music.dav, 'ada')).folderId;
  music.fCy = (await dav(music.cy, 'cy')).folderId;
  music.fS3 = (await s.json('/api/admin/storage/folder/s3', { token: tokens.ada, body: { libraryId: music.dav, endpoint: M, bucket: 'm', region: 'auto', prefix: 'p', accessKeyId: 'm-key', secretAccessKey: 'm-secret' } })).folderId;
  const rows = await s.sql(`SELECT l.media_type AS m, COUNT(f.id) AS n FROM libraries l LEFT JOIN library_folders f ON f.library_id = l.id GROUP BY l.id ORDER BY l.created_at`);
  check('4 music libraries are made and storage attached to them', rows.filter((r) => r.m === 'music').map((r) => r.n).sort().join() === '0,1,1,2', JSON.stringify(rows));
}

// ── 2 ──
async function strangers(s: Rhapsode): Promise<void> {
  const lib = (l: string): Array<[string, string, unknown?]> => [
    ...['', '?include=filterdata', '/personalized', '/items', '/stats', '/search?q=a', '/authors', '/authors?limit=5&page=0', '/series', '/playlists', '/collections', '/recent-episodes', '/podcast-titles', '/episode-downloads', '/opml'].map((x): [string, string] => ['GET', `/api/libraries/${l}${x}`]),
    ['PATCH', `/api/libraries/${l}`, { settings: { markAsFinishedTimeRemaining: 5 } }], ['POST', `/api/libraries/${l}/scan`],
    ...['podcasts', 'views', 'items', 'duplicates'].map((x): [string, string] => ['GET', `/api/admin/libraries/${l}/${x}`]),
    ['POST', `/api/admin/libraries/${l}/scan`], ['POST', `/api/admin/libraries/${l}/reprobe`], ['POST', `/api/admin/libraries/${l}/views`, { name: 'v', includePrefix: 'a' }],
    ['POST', '/api/admin/books/add-by-path', { libraryId: l, relPath: 'a.m4b' }],
    ['GET', `/api/podcasts/shows?libraryId=${l}`], ['POST', '/api/podcasts', { libraryId: l, media: { metadata: { feedUrl: S + '/f/feed.xml', title: 'x' } } }], ['POST', '/api/podcasts/opml/create', { libraryId: l, feeds: [{ url: S + '/f/feed.xml', title: 'x' }] }],
    ['POST', '/api/playlists', { libraryId: l, name: 'p', items: [] }], ['POST', '/api/admin/audible/sync', { account: 'ada', asins: ['B000000000'], libraryId: l }],
    ['DELETE', `/api/items/${l}`], ['DELETE', `/api/libraries/${l}`],
  ];
  const folder = (f: string): Array<[string, string, unknown?]> => [
    ...['upload/init', 'fetch-url/start', 'fetch-url/finish', 'extract/start'].map((x): [string, string, unknown] => ['POST', `/api/admin/storage/folder/${f}/${x}`, { relPath: 'a.m4b', url: 'https://example.invalid/a.m4b', size: 5 }]),
    ['POST', `/api/admin/storage/folder/${f}/upload/chunk?uploadId=1&offset=0`, 'x'], ['POST', `/api/admin/storage/folder/${f}/upload/save`, { uploadId: 1, relPath: 'a.m4b' }],
    ['GET', `/api/admin/storage/folder/${f}/fetch-url/progress?relPath=a.m4b&uploadId=1`], ['GET', `/api/admin/storage/folder/${f}/extract/status`],
    ['POST', '/api/admin/libraries/books/views', { name: 'v', folderId: f }], ['GET', `/public/proxy/${f}/a.m4b?exp=9999999999999&sig=x`],
    ['POST', '/api/admin/audible/sync', { account: 'ada', asins: ['B000000000'], libraryId: 'books', folderId: f }],
  ];
  const items = async () => JSON.stringify(await s.sql('SELECT (SELECT COUNT(*) FROM library_items) a, (SELECT COUNT(*) FROM library_views) b, (SELECT COUNT(*) FROM playlists) c, (SELECT COUNT(*) FROM audible_syncs) d'));
  const was = await items();
  let n = 0;
  const wrong: string[] = [];
  const compare = async (real: string, list: (id: string) => Array<[string, string, unknown?]>, who: Who) => {
    const [a, b] = [list(real), list('nonesuch')];
    for (const [i, [method, p, body]] of a.entries()) {
      const [, p2, body2] = b[i]!;
      const x = await ask(s, p, who, jsonInit(method, body)), y = await ask(s, p2, who, jsonInit(method, body2));
      n++;
      if (x.status !== y.status || x.body.replaceAll(real, 'nonesuch') !== y.body.replaceAll(real, 'nonesuch')) wrong.push(`${who} ${method} ${p}: ${x.status} ${x.body.slice(0, 120)} / ${y.status} ${y.body.slice(0, 120)}`);
    }
  };
  for (const who of ['ada', 'ben', 'cy'] as Who[]) {
    for (const l of [music.dav, music.empty, music.pc, music.cy]) await compare(l, lib, who);
    for (const f of [music.fDav, music.fS3, music.fPc, music.fCy]) await compare(f, folder, who);
  }
  check(`2 ${n} requests about music answer as for an id that doesn't exist`, wrong.length === 0, wrong.slice(0, 12).join('\n     '));
  check('2 and none of them stored anything', await items() === was, `${was} → ${await items()}`);
  // A view row put over a music library by hand is still nothing to an app.
  await s.sql(`INSERT INTO library_views VALUES ('view-m', 'tnt_a', ?, 'Hidden Music view', NULL, 'a/', NULL, 0, 1)`, music.dav);
  const list = await ask(s, '/api/libraries', 'ada'), one = await ask(s, '/api/libraries/view-m/items', 'ada');
  check('2 a view over a music library is hidden as well', !list.body.includes('view-m') && one.status === 404);
  await s.sql(`DELETE FROM library_views WHERE id = 'view-m'`);
  // The number an app is sent for the next book library isn't moved by music.
  const { libraryId } = await s.json('/api/admin/libraries', { token: tokens.ada, body: { name: 'More', mediaType: 'podcast', storage: 'none' } });
  check('2 display order counts audiobook libraries only', (await s.sql('SELECT display_order AS d FROM libraries WHERE id = ?', libraryId))[0].d === 12);
  await s.sql('DELETE FROM library_folders WHERE library_id = ?', libraryId); await s.sql('DELETE FROM libraries WHERE id = ?', libraryId);
}

// ── 3 ──
async function cron(s: Rhapsode): Promise<void> {
  await s.sql('UPDATE podcasts SET next_check_at = 0, last_episode_check = 0');
  await s.json('/__test/cron', { body: {} });
  const n = (await s.sql(`SELECT COUNT(*) AS n FROM library_items li JOIN libraries l ON l.id = li.library_id WHERE l.media_type = 'music'`))[0].n;
  check('3 the cron runs, asks nothing of music storage, files nothing under music', n === 0 && musicStorage.log.length === 0 && storage.log.length >= 0, JSON.stringify(musicStorage.log));
}

// ── 4 ──
async function admin(s: Rhapsode): Promise<void> {
  const status = (who: Who) => s.json('/api/admin/storage/status?music=1', { token: tokens[who] });
  const [ada, ben, cy] = [await status('ada'), await status('ben'), await status('cy')];
  check('4 /admin gets music under a key of its own', ada.music.libraries.length === 3 && ada.music.ready === false && !JSON.stringify(ada.folders).includes('Hidden'), JSON.stringify(ada.music));
  check('4 with no secrets in it', !/m-secret|made-up/.test(JSON.stringify([ada, ben, cy])));
  check("4 each household sees its own", JSON.stringify(ben.music) === JSON.stringify(ada.music) && cy.music.libraries.length === 1 && cy.music.libraries[0].id === music.cy);
  const ready = await (await fetch(s.base + '/api/admin/storage/status?music=1', { headers: { Authorization: `Bearer ${tokens.ben}`, 'X-Test-Music': 'ok' } })).json() as any;
  check('4 and is told when there is a music Worker', ready.music.ready === true);
  const code = async (who: Who, method: string, p: string, body?: unknown) => (await ask(s, p, who, jsonInit(method, body))).status;
  check('4 a member makes, connects and removes nothing', [
    await code('ben', 'POST', '/api/admin/libraries', { name: 'x', mediaType: 'music', storage: 'none' }), await code('ben', 'DELETE', `/api/admin/music/libraries/${music.empty}`),
    await code('ben', 'POST', '/api/admin/storage/folder/webdav', { libraryId: music.dav, baseUrl: M, username: 'u' }), await code('ben', 'DELETE', `/api/admin/storage/folder/${music.fDav}`)].join() === '403,403,403,403');
  check('4 nor does the owner of another household', [
    await code('cy', 'DELETE', `/api/admin/music/libraries/${music.empty}`), await code('cy', 'POST', '/api/admin/storage/folder/s3', { libraryId: music.dav, endpoint: M, bucket: 'b', accessKeyId: 'a', secretAccessKey: 'b' }),
    await code('cy', 'DELETE', `/api/admin/storage/folder/${music.fDav}`), await code('cy', 'POST', '/api/admin/storage/folder/pcloud', { libraryId: music.cy, profileId: 'pc', rootPath: '/' })].join() === '404,404,404,404');
  check('4 a book library cannot be removed this way', await code('ada', 'DELETE', '/api/admin/music/libraries/books') === 404 && (await s.sql(`SELECT id FROM libraries WHERE id = 'books'`)).length === 1);
  const { folderId } = await s.json('/api/admin/storage/folder/pcloud', { token: tokens.ada, body: { libraryId: music.pc, profileId: 'pc', rootPath: '/More' } });
  check('4 a second pCloud folder is added, not swapped for the first', folderId !== music.fPc && (await s.sql('SELECT id FROM library_folders WHERE library_id = ?', music.pc)).length === 2);
  check('4 storage and an empty library are removed again', await code('ada', 'DELETE', `/api/admin/storage/folder/${folderId}`) === 200 && await code('ada', 'DELETE', `/api/admin/music/libraries/${music.empty}`) === 204
    && (await s.sql('SELECT id FROM libraries WHERE id = ?', music.empty)).length === 0);
}

// ── 7 ──
async function page(s: Rhapsode): Promise<void> {
  const get = async (p: string) => { const r = await fetch(s.base + p, { redirect: 'manual' }); return { r, csp: r.headers.get('content-security-policy') ?? '', text: await r.text() }; };
  for (const p of ['/admin', '/admin/', '/account', '/signup', '/reset']) {
    const { r, csp, text } = await get(p);
    const script = /script-src ([^;]*)/.exec(csp)?.[1] ?? '';
    check(`7 ${p} is the page, with a strict policy`, r.status === 200 && text.includes('/gui/main.js') && script.startsWith("'self'") && !/unsafe|\*/.test(csp) && csp.includes("frame-ancestors 'none'")
      && script.includes('challenges.cloudflare.com') === (p === '/signup' || p === '/reset') && !/<script(?![^>]*src=)/.test(text) && !/ style=| on\w+=/.test(text), csp);
  }
  const shell = await get('/admin'), files = [...shell.text.matchAll(/(?:href|src)="(\/[^"]+)"/g)].map((m) => m[1]!).filter((f) => f.startsWith('/gui/'));
  const bad: string[] = [];
  for (const f of new Set(files)) { const { r, text } = await get(f); if (r.status !== 200 || !text.length || !/javascript|css/.test(r.headers.get('content-type') ?? '')) bad.push(f); }
  check(`7 its ${new Set(files).size} files are all served`, files.length > 15 && !bad.length, bad.join(' '));
  check('7 every module file is named in the shell', fs.readdirSync(path.join(ROOT, 'web/gui')).filter((f) => f.endsWith('.js')).every((f) => files.includes('/gui/' + f)));
  const land = await get('/'), words = /audiobookbay|\babb\b|debrid|torbox|torrent|magnet/i;
  check('7 the landing page: strict policy, the card’s data, nothing about where books come from', land.csp.includes("default-src 'none'") && !/script-src/.test(land.csp) && /portfolio:category" content="product"/.test(land.text) && /og:image/.test(land.text) && !words.test(land.text));
  check('7 nor in what the server says it can do', !words.test((await ask(s, '/api/capabilities', 'ada')).body));

  // Storage that lists: one folder that answers, one that refuses the way S3 does, one that never answers fully.
  const lists = http.createServer((q, a) => {
    if (q.url!.startsWith('/bucket')) return void a.writeHead(403).end('<Error><Code>SignatureDoesNotMatch</Code><Message>It does not match</Message><AWSAccessKeyId>made-up-key-id</AWSAccessKeyId><StringToSign>made-up-signing</StringToSign></Error>');
    if (q.headers.authorization !== 'Basic ' + Buffer.from('u:made-up-word').toString('base64')) return void a.writeHead(401).end();
    if (q.headers.depth === 'infinity') return void a.writeHead(403).end('<propfind-finite-depth/>');
    const row = (href: string, dir: boolean) => `<D:response><D:href>${href}</D:href><D:propstat><D:prop><D:resourcetype>${dir ? '<D:collection xmlns:D="DAV:"/>' : ''}</D:resourcetype></D:prop></D:propstat></D:response>`;
    a.writeHead(207).end(`<D:multistatus xmlns:D="DAV:">${row('/d/', true)}${q.url === '/d/' ? row('/d/A%20folder/', true) + row('/d/notes.txt', false) : ''}</D:multistatus>`);
  });
  await new Promise<void>((ok) => lists.listen(listPort, '127.0.0.1', ok));
  const L = `http://127.0.0.1:${listPort}`;
  const call = async (who: Who | null, method: string, p: string, body?: unknown) => { const x = await ask(s, p, who, jsonInit(method, body)); return { status: x.status, text: x.body, json: (() => { try { return JSON.parse(x.body); } catch { return null; } })() }; };
  try {
    const make = await call('ada', 'POST', '/api/admin/libraries', { name: 'Fresh', mediaType: 'book', storage: 'none' }), lib = make.json.libraryId;
    check('7 a book library may be made first and connected after', make.status < 300 && !!lib && (await s.sql('SELECT id FROM library_folders WHERE library_id = ?', lib)).length === 0, make.text);
    const dav = await call('ada', 'POST', '/api/admin/storage/folder/webdav', { libraryId: lib, baseUrl: L + '/d/', username: 'u', password: 'made-up-word', rootPath: '' });
    const s3 = await call('ada', 'POST', '/api/admin/storage/folder/s3', { libraryId: lib, endpoint: L, bucket: 'bucket', region: 'auto', prefix: '', accessKeyId: 'made-up-key-id', secretAccessKey: 'made-up-secret' });
    const test = (who: Who | null, f: string) => call(who, 'POST', `/api/admin/storage/folder/${f}/test`);
    const good = await test('ada', dav.json.folderId), no = await test('ada', s3.json.folderId);
    check('7 saved storage that answers: how fast, and what is there', good.status === 200 && good.json.ok === true && good.json.dirs === 1 && good.json.files === 1 && good.json.ms >= 0, good.text);
    check('7 one that refuses: its reason and status, no key and no signature', no.status === 200 && no.json.ok === false && no.json.status === 403 && /SignatureDoesNotMatch/.test(no.json.error) && !/made-up/.test(no.text), no.text);
    check('7 only the owner of that household may ask', [(await test('ben', dav.json.folderId)).status, (await test('cy', dav.json.folderId)).status, (await test(null, dav.json.folderId)).status, (await test('ada', music.fCy)).status].join() === '403,404,401,404');
    const m = await test('ada', music.fDav);
    check('7 music storage can be tested too', m.status === 200 && m.json.ok === false && !/m-secret|m-key/.test(m.text), m.text);
    check('7 a library with no storage says so', (await test('ada', 'f-pod')).status === 400);

    const last = (who: Who | null, l: string) => call(who, 'GET', `/api/admin/libraries/${l}/last-scan`);
    check('7 no scan yet', (await last('ada', lib)).text === '{"scan":null}');
    const scan = await call('ben', 'POST', `/api/admin/libraries/${lib}/scan`), kept = await last('ben', lib);
    check('7 a member scans, and the report is kept', scan.status === 200 && kept.json.scan.running === false && kept.json.scan.finishedAt >= kept.json.scan.startedAt && kept.json.scan.report.folders.length === 2 && kept.json.scan.report.errorCount >= 1, kept.text);
    check('7 with nothing secret in it', !/made-up/.test(kept.text), kept.text);
    check('7 for this household only, and never for music', [(await last('cy', lib)).status, (await last(null, lib)).status, (await last('ada', music.dav)).status, (await last('ada', 'nonesuch')).status].join() === '404,401,404,404');
    await s.sql('UPDATE library_scans SET finished_at = NULL, started_at = ? WHERE library_id = ?', Date.now() - 1000, lib);
    const on = await last('ada', lib);
    await s.sql('UPDATE library_scans SET started_at = ? WHERE library_id = ?', Date.now() - 3_600_000, lib);
    check('7 one that is running, and one that was cut off', on.json.scan.running === true && (await last('ada', lib)).json.scan.running === false);

    const name = (who: Who | null, l: string, n: unknown) => call(who, 'PATCH', `/api/admin/music/libraries/${l}`, { name: n });
    check('7 renaming music: the owner', (await name('ada', music.dav, '  Hidden Music <b>II</b> ')).json?.name === 'Hidden Music <b>II</b>' && (await s.sql('SELECT name FROM libraries WHERE id = ?', music.dav))[0].name === 'Hidden Music <b>II</b>');
    check('7 nobody else, no empty name, no book library', [(await name('ben', music.dav, 'x')).status, (await name('cy', music.dav, 'x')).status, (await name(null, music.dav, 'x')).status, (await name('ada', music.dav, '  ')).status, (await name('ada', 'books', 'x')).status].join() === '403,404,401,400,404'
      && (await s.sql(`SELECT name FROM libraries WHERE id = 'books'`))[0].name === 'books');

    const items = async (q: string) => (await call('ada', 'GET', `/api/admin/libraries/books/items${q}`)).json.items as Array<Record<string, unknown>>;
    check('7 which storage a book is on, only when asked', (await items('?storage=1')).find((i) => i['id'] === 'b3')?.['folder_id'] === 'f-pc' && (await items('')).every((i) => !('folder_id' in i)));

    const pc = (who: Who, body: object) => call(who, 'POST', '/api/admin/storage/folder/pcloud', { libraryId: lib, profileId: 'pc', rootPath: '/One', ...body });
    const one = await pc('ada', { add: true }), folders = async () => (await s.sql('SELECT id, config_json AS c FROM library_folders WHERE library_id = ? AND provider = ?', lib, 'pcloud_oauth')) as Array<{ id: string; c: string }>;
    check('7 a pCloud folder is added beside the others', one.status < 300 && (await folders()).length === 1 && (await s.sql('SELECT id FROM library_folders WHERE library_id = ?', lib)).length === 3, one.text);
    const f = (await folders())[0]!.id, again = await pc('ada', { folderId: f, rootPath: '/Two' });
    check('7 and pointed elsewhere in place', again.json?.folderId === f && (await folders()).length === 1 && (await folders())[0]!.c.includes('/Two'), again.text);
    check('7 but not another library’s, nor by a member', [(await pc('ada', { folderId: 'f-pc', rootPath: '/X' })).status, (await pc('ben', { folderId: f, rootPath: '/X' })).status].join() === '404,403' && (await s.sql(`SELECT config_json AS c FROM library_folders WHERE id = 'f-pc'`))[0].c.includes('/Audiobooks'));
    // Away again: what follows counts what was here before.
    await s.sql('DELETE FROM library_scans WHERE library_id = ?', lib); await s.sql('DELETE FROM library_folders WHERE library_id = ?', lib); await s.sql('DELETE FROM libraries WHERE id = ?', lib);
  } finally { lists.closeAllConnections(); lists.close(); }
}

// ── 3, the scan ──
async function recordings(): Promise<void> {
  const names = ['Radio recordings/Eastside/2027-01-05 19.00 Jazz.m4a', 'Shelf/Radio recordings/x/a.mp3', 'A Book/Radio recordings.mp3', 'Radio recordings of old/one.mp3', 'B.m4b'];
  const files = names.map((relPath) => ({ relPath, isDir: false }));
  const walk = { async *walkAudiobookFiles() { yield* files; }, listFolder: async () => [] }, list = { listFolder: async (at: string) => (at ? [] : files) };
  const got = await Promise.all([collectAudioFiles(walk, ''), collectAudioFiles(list, '')]);
  check('3 a scan passes over what the radio recorder keeps in the same storage, and over nothing else', got.every((g) => g.map((e) => e.relPath).join() === names.slice(2).join()), JSON.stringify(got));
}

// ── 5 ──
async function bridge(s: Rhapsode): Promise<void> {
  const call = async (fn: string, ...args: unknown[]) => s.json('/__test/bridge', { body: { fn, args } });
  const v = async (fn: string, ...args: unknown[]) => (await call(fn, ...args)).value;
  const ada = { userId: 'ada', username: 'ada', tenantId: 'tnt_a', role: 'owner', active: true, stamp: 0 };
  check('5 verifyToken says who', JSON.stringify(await v('verifyToken', tokens.ada)) === JSON.stringify(ada) && (await v('verifyToken', tokens.ben)).role === 'member');
  check('5 and refuses anything else', await v('verifyToken', tokens.ada.slice(0, -3) + 'AAA') === null && await v('verifyToken', '') === null && await v('verifyToken', null) === null);
  check('5 getAccount', JSON.stringify(await v('getAccount', 'ada')) === JSON.stringify(ada) && await v('getAccount', 'nobody') === null);
  check('5 canAdmin is the owner of that household', [await v('canAdmin', 'ada', 'tnt_a'), await v('canAdmin', 'ben', 'tnt_a'), await v('canAdmin', 'ada', 'tnt_b'), await v('canAdmin', 'cy', 'tnt_b')].join() === 'true,false,false,true');
  check('5 isInstanceOwner is who runs the instance, and not every household\'s owner', [await v('isInstanceOwner', 'ada'), await v('isInstanceOwner', 'ben'), await v('isInstanceOwner', 'cy'), await v('isInstanceOwner', 'nobody')].join() === 'true,false,false,false');
  const a = await v('listMusicFolders', 'tnt_a'), b = await v('listMusicFolders', 'tnt_b');
  check('5 listMusicFolders is one household, music only, no credentials', a.length === 3 && b.length === 1 && b[0].folderId === music.fCy && !/secret|m-key|f-dav|books/.test(JSON.stringify([a, b])), JSON.stringify(a));
  const dav = await v('getFolderConfig', music.fDav, 'tnt_a'), pc = await v('getFolderConfig', music.fPc, 'tnt_a');
  check('5 getFolderConfig has what an adapter needs', dav.provider === 'webdav' && dav.config.password === 'm-secret' && pc.provider === 'pcloud_oauth' && pc.accessToken === 'pcloud-secret' && pc.apiHost === '127.0.0.1:1' && pc.config.rootPath === '/Music', JSON.stringify([Object.keys(dav), Object.keys(pc)]));
  check('5 never for another household, nor for audiobook storage', (await Promise.all([v('getFolderConfig', music.fDav, 'tnt_b'), v('getFolderConfig', music.fCy, 'tnt_a'), v('getFolderConfig', 'f-dav', 'tnt_a'), v('getFolderConfig', 'f-pc', 'tnt_a')])).every((x) => x === null));
  // Where the radio recordings go: any storage that can be written to.
  const w = await v('listWritableFolders', 'tnt_a'), w2 = await v('listWritableFolders', 'tnt_b');
  check('5 listWritableFolders: every kind of library, pCloud first, then S3, then WebDAV, oldest first, no credentials', w.map((f: { folderId: string }) => f.folderId).join() === ['f-pc', music.fPc, music.fS3, 'f-dav', music.fDav].join()
    && w.map((f: { kind: string }) => f.kind).join() === 'book,music,music,book,music' && !/secret|m-key|f-pod/.test(JSON.stringify(w)), JSON.stringify(w));
  check('5 and one household only', w2.map((f: { folderId: string }) => f.folderId).join() === ['f-cy', music.fCy].join(), JSON.stringify(w2));
  const wd = await v('getWritableFolderConfig', 'f-dav', 'tnt_a'), wp = await v('getWritableFolderConfig', 'f-pc', 'tnt_a');
  check('5 getWritableFolderConfig has what an adapter needs', wd.provider === 'webdav' && wd.config.password === DAV.password && wp.accessToken === 'pcloud-secret' && wp.config.rootPath === '/Audiobooks', JSON.stringify([Object.keys(wd), Object.keys(wp)]));
  check('5 never for another household, nor for storage that can\'t be written to', (await Promise.all([v('getWritableFolderConfig', 'f-dav', 'tnt_b'), v('getWritableFolderConfig', 'f-cy', 'tnt_a'), v('getWritableFolderConfig', 'f-pod', 'tnt_a'), v('getWritableFolderConfig', '', 'tnt_a')])).every((x) => x === null));
  await s.sql(`UPDATE oauth_profiles SET tenant_id = 'tnt_b' WHERE id = 'pc'`);
  const without = await v('listWritableFolders', 'tnt_a');
  check('5 a pCloud folder without its connection is no such storage', without.length === 3 && await v('getWritableFolderConfig', 'f-pc', 'tnt_a') === null, JSON.stringify(without));
  await s.sql(`UPDATE oauth_profiles SET tenant_id = 'tnt_a' WHERE id = 'pc'`);
  const inner = await call('folderConfig', { provider: 's3' }).catch(() => ({ error: 'refused' }));
  check('5 the part that trusts a row can\'t be called', !!inner.error, JSON.stringify(inner));
  const proto = await call('env').catch(() => ({ error: 'refused' })), direct = await s.json('/__test/bridge-fetch');
  check('5 it answers no requests, and hands out nothing but these seven calls', !!proto.error && !!direct.error, JSON.stringify([proto, direct]));
}

// ── 6 ──
async function accountChanges(s: Rhapsode): Promise<void> {
  const told = () => s.json<string[]>('/__test/told');
  const post = async (p: string, mode: string, body?: unknown, who: Who | null = 'ada', method = 'POST') => {
    const t = Date.now(), r = await fetch(s.base + p, { ...jsonInit(method, body), headers: { 'Content-Type': 'application/json', 'X-Test-Music': mode, ...(who ? { Authorization: `Bearer ${tokens[who]}` } : {}) } });
    return { status: r.status, body: await r.json().catch(() => null) as any, ms: Date.now() - t };
  };
  await told();
  for (const mode of ['absent', 'ok', 'rejects', 'throws', 'silent']) {
    const link = await post('/api/admin/users/ben/reset-link', mode), secret = String(link.body.url).split('#t=')[1];
    const lock = await post('/api/admin/users/ben/lock', mode), unlock = await post('/api/admin/users/ben/unlock', mode);
    const reset = await post('/api/password-reset/complete', mode, { token: secret, password: 'another-made-up-' + mode }, null);
    const signIn = await ask(s, '/login', null, jsonInit('POST', { username: 'ben', password: 'another-made-up-' + mode }));
    const out = [lock, unlock, reset];
    check(`6 music Worker ${mode}: lock, unlock and reset go through at once`, out.every((r) => r.status === 200) && lock.body.isLocked === true && signIn.status === 200 && Math.max(...out.map((r) => r.ms)) < 3000, out.map((r) => `${r.status} ${r.ms}ms`).join(', '));
    const heard = await told();
    check(`6 ... and it is told ${mode === 'ok' ? 'each time' : 'nothing'}`, heard.join() === (mode === 'ok' ? 'ben,ben,ben' : ''), heard.join());
  }
  const benToken = (await s.json('/__test/token', { body: { id: 'ben' } })).token, ghost = await s.json('/__test/bridge', { body: { fn: 'verifyToken', args: [tokens.ben] } });
  check('6 the bridge refuses a token from before the reset, and takes a new one', ghost.value === null && (await s.json('/__test/bridge', { body: { fn: 'verifyToken', args: [benToken] } })).value?.stamp > 0);
  tokens.ben = benToken;
  await post('/api/admin/users/ben/lock', 'absent');
  const locked = await s.json('/__test/bridge', { body: { fn: 'getAccount', args: ['ben'] } }), vt = await s.json('/__test/bridge', { body: { fn: 'verifyToken', args: [benToken] } });
  check('6 and a locked account: not active, no token', locked.value.active === false && vt.value === null);
  await post('/api/admin/users/ben/unlock', 'absent');
  const change = await post('/api/me/account', 'ok', { currentPassword: PASSWORD, newPassword: 'cys-new-made-up', signOutOthers: true }, 'cy', 'PATCH');
  check('6 signing out everywhere by hand tells it too', change.status === 200 && (await told()).join() === 'cy', JSON.stringify(change.body).slice(0, 80));
  await s.json('/api/admin/tenant/settings', { token: tokens.ada, body: { membersCanAdd: true } }).catch(() => null);
  const removed = await post('/api/admin/members/ben', 'ok', undefined, 'ada', 'DELETE');
  check('6 and so does removing a member, who is then nobody here', removed.status === 204 && (await told()).join() === 'ben' && (await s.json('/__test/bridge', { body: { fn: 'getAccount', args: ['ben'] } })).value === null);
}
