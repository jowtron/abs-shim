// The switch for AudioBookBay and the torrent services (src/lib/acquire.ts),
// against the code from before it.   npx tsx scripts/acquire/server.test.ts
//
// 1. Every route under /api/admin/abb, asked by the instance owner, a member
//    of that household and a catalogue node: the same bytes as the old code.
// 2. Another household, its owner and a member, with keys saved: refused on
//    every one but the settings probe, and nothing is asked of anybody.
// 3. Who may work the switch. Switched on: the same bytes as the old code.
// 4. Covers borrowed from the listings follow the switch too.
// 5. Switched off again: refused, and what was saved is still there.
// The old code is also put through 2, to see that the test can fail.
// Everything is made up and local, in a temporary folder deleted at the end.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { check, verdict } from '../opus-mp4/fixtures';
import { freePorts, Rhapsode, Storage } from '../opus-mp4/harness';

const HERE = path.dirname(new URL(import.meta.url).pathname), ROOT = path.resolve(HERE, '../..');
const BEFORE = 'f1074e1'; // the last commit without the switch
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhapsode-acquire-'));
const [port, storagePort] = await freePorts(2, 13_720) as [number, number];
fs.mkdirSync(path.join(dir, 'media'));
// An mp3 with a title and no picture.
fs.writeFileSync(path.join(dir, 'media/plain.mp3'), Buffer.concat([Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 14, 0x54, 0x49, 0x54, 0x32, 0, 0, 0, 4, 0, 0, 0, 0x4f, 0x64, 0x64]), Buffer.alloc(9000)]));
const storage = new Storage(path.join(dir, 'media'), storagePort);
let running: Rhapsode | null = null;
const cleanUp = async () => { await running?.stop(); storage.close(); fs.rmSync(dir, { recursive: true, force: true }); };
process.on('SIGINT', () => void cleanUp().then(() => process.exit(130)));

function oldTree(): string {
  const at = path.join(dir, 'before');
  fs.mkdirSync(at);
  execFileSync('tar', ['-x', '-C', at], { input: execFileSync('git', ['-C', ROOT, 'archive', BEFORE, 'src', 'migrations', 'web', 'package.json', 'tsconfig.json'], { maxBuffer: 1 << 28 }) });
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(at, 'node_modules'));
  for (const f of ['music/doors.ts', 'acquire/dev-worker.ts', 'acquire/wrangler.toml']) { fs.mkdirSync(path.dirname(path.join(at, 'scripts', f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(at, 'scripts', f)); }
  return path.join(at, 'scripts/acquire');
}
async function withServer<T>(code: string, state: string, f: (s: Rhapsode) => Promise<T>): Promise<T> {
  const s = running = new Rhapsode(port, null, path.join(dir, state), code);
  try { await s.start(); return await f(s); } catch (e) { console.log(s.output.slice(-3000)); throw e; } finally { await s.stop(); running = null; }
}
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got)?.slice(0, 500));

// ── People: ada runs the server and owns A, ben is her member; cy owns B, dee is a member ──
type Who = 'ada' | 'ben' | 'cy' | 'dee';
const PEOPLE: Array<[Who, string, string]> = [['ada', 'tnt_a', 'owner'], ['ben', 'tnt_a', 'member'], ['cy', 'tnt_b', 'owner'], ['dee', 'tnt_b', 'member']];
const T0 = 1_700_000_000_000, NOW = Date.now() + 60_000;
const HASH = 'ab'.repeat(20), MAGNET = `magnet:?xt=urn:btih:${HASH}&dn=The+Glass+Orchard`, LISTING = 'https://audiobookbay.lu/abss/the-glass-orchard/';
const tokens = {} as Record<Who, string>;
let nodeKey = '';
const WEBP = Buffer.concat([Buffer.from('RIFF\x04\0\0\0WEBP', 'latin1'), Buffer.from('made up')]);

async function seed(s: Rhapsode): Promise<void> {
  const q = s.sql;
  for (const [i, [who, t, role]] of PEOPLE.entries()) {
    await q(`INSERT INTO users (id, username, email, type, password_hash, is_active, is_locked, signup_status, created_at) VALUES (?, ?, ?, ?, 'x', 1, 0, 'active', ?)`, who, who, `${who}@example.invalid`, who === 'ada' ? 'root' : 'user', T0 + i);
    if (role === 'owner') await q('INSERT INTO tenants VALUES (?, ?, ?, ?, ?)', t, t, who, T0, T0);
    await q('INSERT INTO tenant_members VALUES (?, ?, ?, 1, ?)', t, who, role, T0 + i);
    tokens[who] = (await s.json('/__test/token', { body: { id: who } })).token;
  }
  for (const [t, who] of [['tnt_a', 'ada'], ['tnt_b', 'cy']] as Array<[string, Who]>) {
    await q(`INSERT INTO tenant_settings (tenant_id, key, value, updated_at) VALUES (?, 'members_can_add', '1', ?)`, t, T0);
    await q(`INSERT INTO libraries (id, name, display_order, media_type, provider, created_at, updated_at, tenant_id) VALUES (?, 'Books', 1, 'book', 'audible', ?, ?, ?)`, `lib-${t}`, T0, T0, t);
    await q(`INSERT INTO library_folders (id, library_id, filedn_base_url, provider, config_json, added_at, tenant_id) VALUES (?, ?, '', 'public_url', ?, ?, ?)`, `f-${t}`, `lib-${t}`, JSON.stringify({ baseUrl: `http://127.0.0.1:${storagePort}/f/` }), T0, t);
    for (const n of [1, 2]) {
      const id = `${t}-${n}`;
      await q(`INSERT INTO library_items (id, library_id, folder_id, ino, rel_path, is_file, media_type, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, 0, 'book', ?, ?, ?)`, id, `lib-${t}`, `f-${t}`, 'ino-' + id, id, T0, T0, t);
      await q(`INSERT INTO book_metadata (library_item_id, tenant_id, title, author_name) VALUES (?, ?, 'The Glass Orchard', 'Lena Sorrel')`, id, t);
      await q(`INSERT INTO audio_files (id, library_item_id, tenant_id, index_no, filedn_url, ino, duration_seconds, size_bytes, mime_type, format, codec, added_at, rel_path) VALUES (?, ?, ?, 1, '', ?, 60, 9024, 'audio/mpeg', 'mp3', 'mp3', ?, 'plain.mp3')`, id + '-1', id, t, `ino-${id}-1`, T0);
    }
    await s.json('/api/admin/abb/settings', { method: 'PUT', token: tokens[who], body: { abbUsername: 'reader', abbPassword: 'made-up', tbToken: 'made-up-tb', rdToken: 'made-up-rd' } });
  }
  for (const [id, url, title, hash] of [[1, LISTING, 'Lena Sorrel - The Glass Orchard', HASH], [2, 'https://audiobookbay.lu/abss/second/', 'Second Listing', null], [3, 'https://audiobookbay.lu/abss/third/', 'Third Listing', null]] as const) {
    await q(`INSERT INTO abb_posts (id, url, title, cover, language, format, posted_ts, info_hash, author, description, first_seen, last_seen, detail_fetched_at) VALUES (?, ?, ?, 'https://covers.example/x.jpg', 'English', 'mp3', ?, ?, 'Lena Sorrel', 'A tale.', ?, ?, ?)`, id, url, title, T0 + id, hash, T0, T0, hash ? T0 : null);
    await q(`INSERT INTO abb_post_cats VALUES (?, 'Fantasy', ?)`, id, T0 + id);
  }
  nodeKey = (await s.json('/api/admin/node-keys', { token: tokens.ada, body: { name: 'node-one' } })).key;
}

// ── What is asked ── the route it covers, and the request
type Ask = [route: string, method: string, path: string, body?: unknown];
const NODE: Ask[] = [
  ['post /catalog/details/claim', 'POST', 'catalog/details/claim', { node: 'mine', limit: 1 }],
  ['post /catalog/details/submit', 'POST', 'catalog/details/submit', { node: 'mine', url: 'https://audiobookbay.lu/abss/third/', release: true }],
  ['get /catalog/covers/pending', 'GET', 'catalog/covers/pending'],
  ['put /catalog/covers/:id', 'PUT', 'catalog/covers/1', WEBP],
  ['post /catalog/covers/:id/error', 'POST', 'catalog/covers/2/error', { error: 'HTTP 404' }],
];
const REST: Ask[] = [
  ['put /settings', 'PUT', 'settings', { tbToken: 'made-up-tb-2' }],
  ['post /settings/test', 'POST', 'settings/test'],
  ['get /search', 'GET', 'search?q=orchard'],
  ['get /catalog/status', 'GET', 'catalog/status'],
  ['get /catalog/categories', 'GET', 'catalog/categories'],
  ['get /catalog/browse', 'GET', 'catalog/browse?cat=Fantasy'],
  ['post /catalog/control', 'POST', 'catalog/control', { action: 'set-budget', value: 5 }],
  ['get /details', 'GET', `details?url=${encodeURIComponent(LISTING)}`],
  ['get /grabs', 'GET', `grabs?hash=${HASH}&title=The+Glass+Orchard`],
  ['post /resolve', 'POST', 'resolve', { url: LISTING }],
  ['post /resolve', 'POST', 'resolve', { magnet: MAGNET }],
  ['post /torrents', 'POST', 'torrents', { magnet: MAGNET, inspect: true }],
  ['post /torrents', 'POST', 'torrents', { magnet: MAGNET, fileId: 1 }],
  ['get /torrents', 'GET', 'torrents'],
  ['get /torrents/:id', 'GET', 'torrents/71:1'],
  ['delete /torrents/:id', 'DELETE', 'torrents/71:1'],
];
const PROBE: Ask = ['get /settings', 'GET', 'settings'];
const RUN: Ask = ['post /catalog/run', 'POST', 'catalog/run']; // a real crawl: only asked where it is refused
type Answer = { status: number; type: string; body: string };
async function ask(s: Rhapsode, p: string, who: Who | 'node', method = 'GET', body?: unknown): Promise<Answer> {
  const raw = Buffer.isBuffer(body);
  const r = await fetch(s.base + p, { method, headers: { ...(who === 'node' ? { 'X-Node-Key': nodeKey } : { Authorization: `Bearer ${tokens[who]}` }), ...(body === undefined || raw ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: raw ? new Uint8Array(body) : JSON.stringify(body) }) });
  return { status: r.status, type: r.headers.get('content-type') ?? '', body: Buffer.from(await r.arrayBuffer()).toString('latin1') };
}
async function askAll(s: Rhapsode, people: Array<Who | 'node'>, out = new Map<string, Answer>()): Promise<Map<string, Answer>> {
  await s.json('/__test/freeze', { body: NOW });
  for (const who of people) {
    for (const [, method, p, body] of who === 'node' ? NODE : [PROBE, ...NODE, ...REST, PROBE]) out.set(`${who} ${method} ${p} ${JSON.stringify(body) ?? ''}`, await ask(s, '/api/admin/abb/' + p, who, method, body));
    if (who !== 'node') for (const p of ['/api/capabilities', '/api/admin/storage/status']) out.set(`${who} ${p}`, await ask(s, p, who));
  }
  await s.json('/__test/freeze', { body: null });
  return out;
}
const differing = (a: Map<string, Answer>, b: Map<string, Answer>) => [...b].filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(a.get(k))).map(([k]) => k);
function report(name: string, old: Map<string, Answer>, now: Map<string, Answer>): void {
  const d = differing(old, now);
  for (const k of d.slice(0, 4)) console.log(`--- ${k}\nold ${JSON.stringify(old.get(k)).slice(0, 500)}\nnew ${JSON.stringify(now.get(k)).slice(0, 500)}`);
  check(`${name}: ${now.size} answers are the same bytes as before`, now.size > 0 && !d.length, d.join(' | '));
}

// Every route but the probe refuses both people of household B. Returns what did not.
const REFUSAL = JSON.stringify({ error: "This isn't turned on for this library" });
async function notRefused(s: Rhapsode): Promise<string[]> {
  const out: string[] = [];
  for (const who of ['cy', 'dee'] as const) for (const [, method, p, body] of [...NODE, ...REST]) {
    const a = await ask(s, '/api/admin/abb/' + p, who, method, body);
    if (a.status !== 403 || a.body !== REFUSAL) out.push(`${who} ${method} ${p}: ${a.status}`);
  }
  return out;
}
const saved = (s: Rhapsode) => s.sql(`SELECT key, value FROM tenant_settings WHERE tenant_id = 'tnt_b' AND key NOT IN ('abb_allowed', 'abb_cookie') ORDER BY key`);

try {
  const source = fs.readFileSync(path.join(ROOT, 'src/routes/abb.ts'), 'utf8'), covered = new Set([PROBE, RUN, ...NODE, ...REST].map((x) => x[0]));
  const routes = [...source.matchAll(/^abbRoutes\.(\w+)\('([^'*]+)'/gm)].map((m) => `${m[1]} ${m[2]}`);
  same(`every one of the ${routes.length} routes is asked`, routes.filter((r) => !covered.has(r)), []);
  check('and they were found', routes.length >= 20, String(routes.length));

  await storage.listen();
  const before = oldTree();
  new Rhapsode(port, null, path.join(dir, 'seed'), HERE).migrate();
  await withServer(before, 'seed', seed);
  for (const c of ['old', 'again', 'fails', 'new']) fs.cpSync(path.join(dir, 'seed'), path.join(dir, c), { recursive: true });
  const everyone = ['ada', 'ben', 'node', 'cy', 'dee'] as Array<Who | 'node'>;
  const old = await withServer(before, 'old', (s) => askAll(s, everyone));
  const twice = await withServer(before, 'again', (s) => askAll(s, everyone));
  same('the comparison is steady: the old code twice', differing(old, twice), []);
  const good = [...old.values()].filter((a) => a.status === 200).length;
  check('and it compares real answers', good > 75, `${good} of ${old.size} were 200: ${[...old].filter(([, a]) => a.status !== 200).map(([k, a]) => `${k.slice(0, 60)} ${a.status}`).join(' | ')}`);
  const open = await withServer(before, 'fails', notRefused);
  check('the old code refuses none of it (so 2 can fail)', open.length === 2 * (NODE.length + REST.length), `${open.length}`);

  await withServer(HERE, 'new', async (s) => {
    // 1
    report('1 the instance owner, a member of theirs, a node', old, await askAll(s, ['ada', 'ben', 'node']));

    // 2
    await s.json('/__test/asked');
    const was = await saved(s), torrents = await s.sql('SELECT * FROM rd_torrents');
    same('2 the other household is refused everywhere, owner and member', await notRefused(s), []);
    same('2 the crawl button too', [(await ask(s, '/api/admin/abb/catalog/run', 'cy', 'POST')).status, (await ask(s, '/api/admin/abb/catalog/run', 'dee', 'POST')).status], [403, 403]);
    same('2 nothing was asked of anybody for them', await s.json('/__test/asked'), []);
    same('2 and nothing was written', [await saved(s), await s.sql('SELECT * FROM rd_torrents')], [was, torrents]);
    const off = { abbUsername: '', abbPasswordSet: false, rdTokenSet: false, tbTokenSet: false, debrid: null, debridName: 'Real-Debrid', canEdit: false };
    for (const who of ['cy', 'dee'] as const) {
      const a = await ask(s, '/api/admin/abb/settings', who), then = JSON.parse(old.get(`${who} GET settings `)!.body);
      same(`2 ${who}: settings answers, nothing set up, the rest as before`, [a.status, a.body], [200, JSON.stringify({ ...then, ...off, abbAllowed: false })]);
      check(`2 ${who}: and there was something to hide`, then.tbTokenSet && then.debrid === 'torbox' && then.canGrab && then.canPreview && then.canLibrivox);
      same(`2 ${who}: capabilities as before`, await ask(s, '/api/capabilities', who), old.get(`${who} /api/capabilities`));
    }
    const anonymous = await Promise.all(['settings', 'torrents'].map(async (p) => (await fetch(`${s.base}/api/admin/abb/${p}`)).status));
    same('2 signed out is still 401, a wrong node key too', [...anonymous, (await fetch(`${s.base}/api/admin/abb/catalog/covers/pending`, { headers: { 'X-Node-Key': 'rnk_no' } })).status], [401, 401, 401]);
    same('2 a node key still opens nothing else', (await ask(s, '/api/admin/abb/settings', 'node')).status, 403);

    // 4, switched off. The listing's cover is in R2: the node put it there above.
    const cover = async (id: string) => { const a = await ask(s, `/api/items/${id}/cover`, 'cy'); return [a.status, a.type]; };
    same('4 off: the cover is the placeholder', await cover('tnt_b-1'), [200, 'image/png']);
    const warm = (who: Who) => s.json('/api/admin/covers/warm', { method: 'POST', token: tokens[who] });
    same('4 off: “warm covers” borrows nothing', await warm('cy'), { totalItems: 2, warmed: 0, fromCatalog: 0, skipped: 0, failed: 2, errors: [1, 2].map((n) => ({ id: `tnt_b-${n}`, reason: 'no embedded cover' })) });
    same('4 off: none is kept, none was asked for', [await s.json('/__test/r2?p=covers/tnt_b'), await s.json('/__test/asked')], [[], []]);
    same('4 the instance owner’s household still borrows', (await warm('ada')).fromCatalog, 2);

    // 3
    const flip = (who: Who, enabled: unknown, tenant = 'tnt_b') => ask(s, `/api/admin/tenants/${tenant}/abb`, who, 'POST', { enabled });
    same('3 only the instance owner works the switch', [(await flip('cy', true)).status, (await flip('dee', true)).status, (await flip('ben', true)).status, (await flip('ada', true, 'nobody')).status], [403, 403, 403, 404]);
    same('3 still off', (await ask(s, '/api/admin/abb/catalog/categories', 'cy')).status, 403);
    same('3 only true is on', [JSON.parse((await flip('ada', 'yes')).body), (await ask(s, '/api/admin/abb/catalog/categories', 'cy')).status], [{ ok: true, enabled: false }, 403]);
    const listed = async () => (await s.json('/api/admin/users', { token: tokens.ada })).users.map((u: any) => `${u.username} ${u.abbAllowed} ${u.audibleAllowed}`);
    same('3 the list of accounts says off', await listed(), ['ada false false', 'ben false false', 'cy false false', 'dee false false']);
    same('3 switched on', JSON.parse((await flip('ada', true)).body), { ok: true, enabled: true });
    same('3 the list says so, and Audible’s switch is its own', await listed(), ['ada false false', 'ben false false', 'cy true false', 'dee true false']);
    report('3 on: the other household', old, await askAll(s, ['cy', 'dee']));

    // 4, switched on
    // The cover route borrows by itself. The old code answered 500 here: it
    // looked the book up in the household of a caller it doesn't know.
    same('4 on: a book nobody warmed gets the listing’s cover when it is asked for', await cover('tnt_b-1'), [200, 'image/webp']);
    let kept1: unknown[] = [];
    for (let i = 0; i < 50 && !kept1.length; i++) { kept1 = await s.json('/__test/r2?p=covers/tnt_b'); if (!kept1.length) await new Promise((r) => setTimeout(r, 100)); }
    same('4 on: and it is kept', kept1.length, 1);
    same('4 on: “warm covers” borrows only the other', (await warm('cy')).fromCatalog, 1);
    same('4 on: and that is the cover', await cover('tnt_b-2'), [200, 'image/webp']);

    // 5
    const kept = await saved(s);
    await flip('ada', false);
    same('5 off again: refused again', await notRefused(s), []);
    check('5 and what they saved is still there, sealed', JSON.stringify(await saved(s)) === JSON.stringify(kept) && kept.some((r) => r.key === 'torbox_token') && !/made-up/.test(JSON.stringify(kept)));
    await flip('ada', true);
    same('5 on again: it works without typing a key again', JSON.parse((await ask(s, '/api/admin/abb/settings', 'cy')).body).debrid, 'torbox');
    same('nobody but the invented ones was asked', await s.json('/__test/refused'), []);
  });
} catch (e) {
  check('the tests ran to the end', false, e instanceof Error ? `${e.stack} ${String(e.cause ?? '')}` : String(e));
} finally {
  await cleanUp();
}
verdict();
