// LibriVox books, against an invented archive.org.   npx tsx scripts/librivox/server.test.ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { languageName, searchQuery, seconds } from '../../src/lib/librivox';
import { check, verdict } from '../opus-mp4/fixtures';
import { freePorts, Rhapsode } from '../opus-mp4/harness';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rhapsode-librivox-'));
const [port] = await freePorts(1, 13_640) as [number];
const s = new Rhapsode(port, null, path.join(dir, 'state'), HERE);
const same = (name: string, got: unknown, want: unknown) => check(name, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got)?.slice(0, 400));
const SIZE = 9_000_000, CHUNK = 4 * 1024 * 1024, DAY = 86_400_000;
const byte = (i: number) => (i * 31 + (i >> 12)) & 255;
const until = async (f: () => Promise<boolean>) => { for (let i = 0; i < 60; i++) { if (await f()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };

same('lengths', ['1487.39', '24:47', '10:17:59', '', undefined].map(seconds), [1487.39, 1487, 37079, 0, 0]);
same('languages', ['eng', 'fre', 'English', ''].map(languageName), ['English', 'French', 'English', '']);
const odd = searchQuery('The "Odd) OR collection:x')!;
check('typed punctuation and operators never reach the query', odd.startsWith('collection:librivoxaudio AND (title:(odd) OR creator:(odd)) AND ') && !/["\\]/.test(odd) && odd.split('collection:').length === 2, odd);
same('nothing to look for', [searchQuery('  '), searchQuery('!!')], [null, null]);

try {
  s.migrate(); await s.start();
  const T = 1_700_000_000_000, q = s.sql;
  for (const [i, [who, t, role]] of ([['ada', 'a', 'owner'], ['ben', 'a', 'member'], ['cy', 'b', 'owner']] as const).entries()) {
    await q(`INSERT INTO users (id, username, email, type, password_hash, is_active, is_locked, signup_status, created_at) VALUES (?, ?, ?, 'user', 'x', 1, 0, 'active', ?)`, who, who, `${who}@example.invalid`, T + i);
    if (role === 'owner') await q('INSERT INTO tenants VALUES (?, ?, ?, ?, ?)', t, t, who, T, T);
    await q('INSERT INTO tenant_members VALUES (?, ?, ?, 1, ?)', t, who, role, T);
  }
  for (const t of ['a', 'b']) {
    await q(`INSERT INTO libraries (id, name, display_order, media_type, provider, created_at, updated_at, tenant_id) VALUES (?, 'Books', 1, 'book', 'audible', ?, ?, ?)`, `lib-${t}`, T, T, t);
    await q(`INSERT INTO library_folders (id, library_id, filedn_base_url, provider, added_at, tenant_id) VALUES (?, ?, 'http://127.0.0.1:1/', 'public_url', ?, ?)`, `f-${t}`, `lib-${t}`, T, t);
  }
  const tok = {} as Record<string, string>;
  for (const id of ['ada', 'ben', 'cy']) tok[id] = (await s.json('/__test/token', { body: { id } })).token;
  const as = (who: string) => ({ token: tok[who]! });
  const status = async (p: string, who: string, method = 'GET', body?: unknown) => (await fetch(s.base + p, { method, headers: { Authorization: `Bearer ${tok[who]}`, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })).status;
  const before = await s.json('/api/libraries', as('ada'));

  // Search
  const found = await s.json('/api/librivox/search?q=odd%20book', as('ben'));
  same('search', found.results, [{ identifier: 'odd_book', title: 'The Odd Book', author: 'Ann Author, Bo Second', language: 'English', duration: 2100, cover: 'https://archive.org/services/img/odd_book' }]);
  await s.json('/__test/seen'); await s.json('/api/librivox/search?q=odd%20book', as('ada'));
  same('the same search again asks nobody', await s.json('/__test/seen'), []);
  check('signed out: refused', (await fetch(s.base + '/api/librivox/search?q=odd')).status === 401);

  // Open
  const open = (who: string, identifier: string) => s.json<{ id: string }>('/api/librivox/open', { ...as(who), body: { identifier } });
  const [one, two] = await Promise.all([open('ben', 'odd_book'), open('ada', 'odd_book')]);
  check('opened twice at once: one book', one.id === two.id && (await q('SELECT id FROM library_items')).length === 1);
  const id = one.id, item = await s.json(`/api/items/${id}?expanded=1`, as('ben'));
  same('chapters in order, titled, laid end to end', item.media.chapters.map((c: any) => [c.title, c.start, c.end]), [['The First', 0, 600.5], ['The Second', 600.5, 1800.5], ['Chapter 3', 1800.5, 2100.5]]);
  same('its facts', [item.media.metadata.title, item.media.metadata.authors[0].name, item.media.metadata.narrators[0], item.media.metadata.language, item.media.metadata.publishedYear, item.media.metadata.description],
    ['The Odd Book', 'Ann Author', 'Rita Reader', 'English', '2009', 'LibriVox recording of The Odd Book by Ann Author.\nA tale & more.']);
  same('what Pholia needs (a member who may not add)', item.librivox, { identifier: 'odd_book', kept: false, pageUrl: 'https://archive.org/details/odd_book', canKeep: false });
  same('said to be on LibriVox', item.media.audioFiles[0].storage, { provider: 'librivox', name: 'LibriVox', detail: '' });
  same('bad, foreign and empty recordings', await Promise.all(['../x', 'other', 'empty'].map((x) => status('/api/librivox/open', 'ada', 'POST', { identifier: x }))), [400, 404, 404]);
  check('another household cannot see it', await status(`/api/items/${id}`, 'cy') === 404 && await status(`/api/librivox/${id}/keep`, 'cy', 'PUT', {}) === 404);

  // Nowhere until asked for
  same('the list of libraries is as before', await s.json('/api/libraries', as('ada')), before);
  const shelfIds = async (who: string, lib = 'lib-a') => Object.fromEntries((await s.json<any[]>(`/api/libraries/${lib}/personalized`, as(who))).map((x) => [x.id, x.entities.map((e: any) => e.id)]).filter(([, l]) => l.length));
  same('on no shelf', await shelfIds('ben'), {});
  const st = await s.json('/api/admin/storage/status', as('ada'));
  same('not in the storage list', st.folders.map((f: any) => f.id), ['f-a']);

  // Playing
  const get = async (range?: string, file = 0, method = 'GET') => { const r = await fetch(`${s.base}/api/items/${id}/file/${item.media.audioFiles[file].ino}`, { method, headers: { Authorization: `Bearer ${tok['ben']}`, ...(range ? { Range: range } : {}) } }); return { r, b: new Uint8Array(await r.arrayBuffer()) }; };
  const right = (b: Uint8Array, at: number) => b.length > 0 && b.every((x, i) => x === byte(at + i));
  const whole = await get('bytes=0-');
  check('from the start, through us', whole.r.status === 206 && whole.r.headers.get('content-range') === `bytes 0-${SIZE - 1}/${SIZE}` && whole.b.length === SIZE && right(whole.b, 0));
  const r2 = (p: string) => s.json<string[]>(`/__test/r2?p=${encodeURIComponent(p)}`);
  check('what was asked for is copied', await until(async () => (await r2('audio/a/')).length >= 2));
  await s.json('/__test/seen');
  const again = await get('bytes=5000-9999');
  check('then answered without archive.org', right(again.b, 5000) && again.b.length === 5000 && (await s.json<string[]>('/__test/seen')).length === 0);
  const end = await get(`bytes=${SIZE - 1000}-`);
  check('the end', end.b.length === 1000 && right(end.b, SIZE - 1000));
  const second = `audio/a/${(await q('SELECT id FROM audio_files WHERE index_no = 2'))[0].id}/0`;
  check('near the end the next chapter is fetched ahead', await until(async () => (await r2(second)).length === 1));
  const head = await get(undefined, 0, 'HEAD');
  check('HEAD', head.r.status === 200 && head.r.headers.get('content-length') === String(SIZE));
  const play = await s.json(`/api/items/${id}/play`, { ...as('ben'), body: { deviceInfo: {} } });
  const tr = await fetch(`${s.base}/public/session/${play.id}/track/2`, { headers: { Range: 'bytes=10-19' }, redirect: 'manual' });
  check('the session address streams too, and never redirects', play.audioTracks.length === 3 && tr.status === 206 && right(new Uint8Array(await tr.arrayBuffer()), 10), String(tr.status));
  const cover = await fetch(`${s.base}/api/items/${id}/cover`);
  check('the cover', cover.headers.get('content-type') === 'image/jpeg' && (await cover.arrayBuffer()).byteLength === 4);

  // Continue Listening: the one who started it, in the first audiobook library only
  await s.json(`/api/me/progress/${id}`, { ...as('ben'), method: 'PATCH', body: { currentTime: 700, duration: 2100.5, progress: 0.33 } }).catch(() => null);
  same('started: on Continue Listening and nowhere else', await shelfIds('ben'), { 'continue-listening': [id] });
  same('and not on anybody else’s', await shelfIds('ada'), {});

  // Into the library and out again
  check('a member who may not add', await status(`/api/librivox/${id}/keep`, 'ben', 'PUT', { libraryId: 'lib-a' }) === 403);
  same('kept, also when the library named is not theirs', await s.json(`/api/librivox/${id}/keep`, { ...as('ada'), method: 'PUT', body: { libraryId: 'lib-b' } }), { kept: true, libraryId: 'lib-a' });
  const listed = await s.json('/api/libraries/lib-a/items?limit=10&page=0', as('ben'));
  same('in the library', listed.results.map((x: any) => x.id), [id]);
  const shelves = await shelfIds('ben');
  same('on its shelves, once', [shelves['continue-listening'], shelves['recently-added']], [[id], [id]]);
  const hit = await s.json('/api/libraries/lib-a/search?q=odd', as('ben'));
  check('found by the library’s own search', hit.book.length === 1);
  const author = (await s.json(`/api/items/${id}?expanded=1`, as('ada'))).media.metadata.authors[0].id;
  check('its author’s page opens', await status(`/api/authors/${author}`, 'ada') === 200);
  same('opening it again finds the kept one', (await open('ben', 'odd_book')).id, id);
  same('“re-probe” leaves it alone', (await s.json('/api/admin/libraries/lib-a/reprobe', { ...as('ada'), body: {} })).total, 0);
  same('and says why for one', await status(`/api/admin/items/${id}/reprobe`, 'ada', 'POST'), 502);
  same('taken out', await s.json(`/api/librivox/${id}/keep`, { ...as('ada'), method: 'DELETE' }), { kept: false });
  same('off the shelves, still where Ben was', await shelfIds('ben'), { 'continue-listening': [id] });

  // Clearing out
  const looked = (await open('ada', 'looked_at')).id;
  same('nothing is old yet', await s.json('/__test/prune', { body: Date.now() + 29 * DAY }), []);
  await s.json('/__test/prune', { body: Date.now() + 31 * DAY });
  same('after 30 days a book only looked at goes, a started one stays', (await q('SELECT id FROM library_items')).map((r) => r.id), [id]);
  same('its rows too', await q('SELECT library_item_id FROM audio_files WHERE library_item_id = ? UNION SELECT library_item_id FROM librivox_books WHERE library_item_id = ?', looked, looked), []);
  same('and every copied piece', await r2('audio/a/'), []);
  same('which is not looked for again', await s.json('/__test/prune', { body: Date.now() + 31 * DAY }), []);
  check('it still plays', right((await get(`bytes=${CHUNK}-${CHUNK + 99}`)).b, CHUNK));

  // archive.org away
  await s.json('/__test/down', { body: true });
  const away = await fetch(`${s.base}/api/librivox/search?q=something+else`, { headers: { Authorization: `Bearer ${tok['ada']}` } });
  check('archive.org away: said plainly', away.status === 502 && /not answering/.test(((await away.json()) as any).error));
  // The author's page looks for a photo, as for any author.
  same('nothing went anywhere else', [...new Set(await s.json<string[]>('/__test/refused'))].filter((h) => h !== 'api.audnex.us'), []);
} catch (e) { check('ran to the end', false, String(e)); console.log(s.output.slice(-2500)); } finally { await s.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
verdict();
