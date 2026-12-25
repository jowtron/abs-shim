// Building and serving MP4 views through the real routes, in `wrangler dev`
// against a storage server that misbehaves on request. Tests 3, 5 and 8-13 in
// docs/OPUS_MP4.md, and the workerd half of 6.
//
//   npx tsx scripts/opus-mp4/server.test.ts            (add `memory` for test 6: a 342 MB file)
//
// Everything is made up and local: its own ports, its own state in a temporary
// folder that is deleted at the end. No cron ever runs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Mp4Index } from '../../src/lib/opus-mp4';
import { check, indexOf, make, makeFile, rng, verdict, wholeView, WORST, type Spec } from './fixtures';
import { addBook, addFolder, addLibrary, freePorts, HERE, Rhapsode, Storage, type FileRow } from './harness';

// The last commit without any of this, for "nothing else moved".
const BEFORE = '38a6d18';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opus-mp4-'));
const media = path.join(dir, 'media'), state = path.join(dir, 'state');
fs.mkdirSync(media);
// With an inspector only where it is needed (see dev.mjs).
const [port, inspectorPort, storagePort] = await freePorts(3) as [number, number, number];
const inspector = process.argv[2] === 'memory' ? inspectorPort : null;
const storage = new Storage(media, storagePort), s = new Rhapsode(port, inspector, state);
const S = `http://127.0.0.1:${storagePort}`;
const cleanUp = async () => { await s.stop(); storage.close(); fs.rmSync(dir, { recursive: true, force: true }); };
process.on('SIGINT', () => void cleanUp().then(() => process.exit(130)));

type Made = { row: FileRow; bytes: Uint8Array; index: Mp4Index; view: Buffer };
const make1 = (name: string, spec: Spec): Made => {
  const bytes = make(spec), index = indexOf(bytes);
  fs.writeFileSync(path.join(media, name), bytes);
  return { row: { name, size: bytes.length, seconds: index.meta.seconds }, bytes, index, view: Buffer.from(wholeView(bytes, index)) };
};
const PASSWORD = 'made-up-password';
let token = '', T = '';

try {
  await storage.listen();
  s.migrate();
  await s.start();
  await fetch(s.base + '/init', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newRoot: { username: 'ada', password: PASSWORD } }) });
  const ada = await s.user('ada', PASSWORD);
  token = ada.token;
  T = (await s.sql('SELECT tenant_id AS t FROM tenant_members WHERE user_id = ?', ada.id))[0].t;
  await addLibrary(s, T, 'lib');
  for (const p of ['public_url', 'webdav', 's3']) await addFolder(s, T, 'lib', p, p, S);
  if (process.argv[2] === 'memory') await memory();
  else {
    await serving();
    await ifRange();
    await failures();
    await nothingLeftOpen();
    await leaseAndAttempts();
    await rebuild();
    await tenancy();
    await sweep();
    await nothingElseMoved();
  }
} catch (e) {
  check('the tests ran to the end', false, e instanceof Error ? `${e.stack} ${String(e.cause ?? '')}` : String(e));
  console.log(s.output.slice(-3000));
} finally {
  const most = s.mostSockets();
  check('the run kept its sockets in the tens', most > 0 && most < 100, `${most} at most`);
  await cleanUp();
}
verdict();

// ─── helpers ───
async function drain(): Promise<string[]> { const out: string[] = []; for (;;) { const l = await s.tick(); if (!l.length) return out; out.push(...l); } }
async function open(book: string, track = 0): Promise<{ session: string; mp4: { contentUrl: string; size: number; version: string } | undefined; sessionUrl: string }> {
  const p = await s.json(`/api/items/${book}/play`, { body: {}, token });
  const t = p.audioTracks[track];
  return { session: p.id, mp4: t.mp4, sessionUrl: `/public/session/${p.id}/track/${t.index}/mp4/${t.mp4?.version}.m4a` };
}
function get(p: string, headers: Record<string, string> = {}, method = 'GET'): Promise<Response> { return fetch(s.base + p, { method, headers }); }
// For a request whose body nobody reads: it has to be given back all the same,
// or its connection stays taken.
async function statusOf(...a: Parameters<typeof get>): Promise<number> { const r = await get(...a); await r.body?.cancel(); return r.status; }
async function bodyOf(r: Response): Promise<Buffer> { return Buffer.from(await r.arrayBuffer()); }

// ─── 3 ───
async function serving(): Promise<void> {
  const books: Array<[string, string, Made]> = [
    ['b-split', 'webdav', make1('split.opus', { packets: 6000, size: (_, r) => 100 + r() % 900, maxSegs: 17 })],
    ['b-plain', 'public_url', make1('plain.opus', { packets: 9000, size: (_, r) => 40 + r() % 400, trim: 300 })],
    ['b-big', 's3', make1('big.opus', { packets: 120, size: (_, r) => 1 + r() % 60_000 })],
    ['b-same', 'public_url', make1('same.opus', { packets: 3000, size: () => 200, maxSegs: 50 })],
  ];
  for (const [id, folder, m] of books) await addBook(s, T, 'lib', folder, id, id, [m.row]);
  check('3 a track has no mp4 field before its view is built', (await open('b-plain')).mp4 === undefined);
  const lines = await drain();
  check('3 every backend builds', lines.length === books.length && lines.every((l) => l.startsWith('built ')), lines.join(' | '));
  for (const [id, , m] of books) {
    const { mp4, sessionUrl } = await open(id), size = m.view.length;
    const detail = await s.json(`/api/items/${id}`, { token });
    check(`3 ${id}: the field, the same in both answers`, !!mp4 && mp4.size === size && /^[0-9a-f]{16}$/.test(mp4.version)
      && mp4.contentUrl === `/api/items/${id}/file/ino-${id}-1/mp4/${mp4.version}.m4a` && JSON.stringify(detail.media.tracks[0].mp4) === JSON.stringify(mp4), JSON.stringify(mp4));
    const etag = `"${mp4!.version}"`;
    for (const url of [sessionUrl, `${mp4!.contentUrl}?token=${token}`]) {
      const where = url.startsWith('/public') ? 'session' : 'signed in';
      const whole = await get(url), b = await bodyOf(whole);
      storage.log = [];
      const head = await get(url, {}, 'HEAD');
      await head.body?.cancel();
      const h = (r: Response) => ['content-type', 'content-length', 'accept-ranges', 'etag'].map((k) => r.headers.get(k)).join(' ');
      check(`3 ${id}, ${where}: whole view`, whole.status === 200 && b.equals(m.view) && h(whole) === `audio/mp4 ${size} bytes ${etag}`);
      check(`3 ${id}, ${where}: HEAD is GET's headers, with no storage read`, head.status === 200 && h(head) === h(whole) && storage.log.length === 0, h(head));
    }
    // Ranges where things happen, then random ones.
    const P = m.index.meta.prefixLen, moves = new Float64Array(m.index.moves.slice().buffer), ranges: Array<[string, number, number]> = [];
    const add = (a: number, b: number) => ranges.push([`bytes=${a}-${b}`, a, Math.min(b, size - 1)]);
    add(0, 0); add(0, 1); add(P - 1, P - 1); add(P, P); add(P - 1, P); add(P - 300, P + 300); add(size - 1, size - 1); add(size - 1, size + 500); add(0, size * 2);
    for (const n of [1, 500, size - 1, size, size + 9]) ranges.push([`bytes=-${n}`, Math.max(0, size - n), size - 1]);
    for (const n of [0, P - 5, P + 5, size - 3]) ranges.push([`bytes=${n}-`, n, size - 1]);
    const r = rng(id.length * 31 + size);
    for (let i = 0; i < moves.length / 3 && i < 30; i++) { // starting and ending inside a swap, on either side of its middle
      const k = (r() % (moves.length / 3)) * 3, at = P + moves[k]!, len = moves[k + 1]! + moves[k + 2]!;
      const x = at + r() % len; add(x, x + r() % 3000); add(Math.max(0, at - r() % 3000), x); add(x, x);
    }
    while (ranges.length < 400) { const a = r() % size, n = r() % 3 ? r() % 4000 : r() % size; add(a, Math.min(size - 1, a + n)); }
    storage.log = [];
    const bad: string[] = [];
    let i = 0, withTail = 0;
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (i < ranges.length) {
        const [range, a, e] = ranges[i++]!;
        if (e >= P) withTail++;
        const x = await get(sessionUrl, { Range: range }), y = await bodyOf(x);
        if (x.status !== 206 || x.headers.get('content-range') !== `bytes ${a}-${e}/${size}` || x.headers.get('content-length') !== String(e - a + 1)
          || x.headers.get('etag') !== etag || !y.equals(m.view.subarray(a, e + 1))) bad.push(`${range}: ${x.status} ${x.headers.get('content-range')}`);
      }
    }));
    check(`3 ${id}: ${ranges.length} ranges`, bad.length === 0, bad.slice(0, 3).join('; ') || `${moves.length / 3} split packets`);
    check(`3 ${id}: one storage read for each range past the prefix`, storage.log.length === withTail, `${storage.log.length} reads for ${withTail}`);
    for (const range of [`bytes=${size}-`, `bytes=${size + 5}-${size + 9}`, 'bytes=-0']) {
      const x = await get(sessionUrl, { Range: range });
      await x.body?.cancel();
      check(`3 ${id}: 416 for ${range}`, x.status === 416 && x.headers.get('content-range') === `bytes */${size}`);
    }
    const several = await get(sessionUrl, { Range: 'bytes=0-1,5-9' });
    check(`3 ${id}: several ranges are the whole view`, several.status === 200 && (await bodyOf(several)).equals(m.view));
  }
  const { mp4, sessionUrl } = await open('b-plain');
  for (const u of [sessionUrl.replace(mp4!.version, '0123456789abcdef'), sessionUrl.replace('.m4a', ''), sessionUrl.replace('.m4a', '.mp4'), sessionUrl.replace('/track/1/', '/track/2/')]) {
    check(`3 404 for ${u.replace(/^.*track/, 'track')}`, (await statusOf(u)) === 404 && (await statusOf(u, {}, 'HEAD')) === 404);
  }
  check('3 no token, no file', (await statusOf(mp4!.contentUrl)) === 401);
  check('3 the token is not in the log', !s.output.includes(token));
  const plan = await s.json<string[]>('/__test/pick-plan');
  check('3 the cron\'s question uses the Ogg index', plan.some((l) => l.includes('idx_audio_files_ogg')) && !plan.some((l) => /^SCAN/.test(l) && !l.includes('idx_audio_files_ogg')), plan.join(' | '));
  // A book of several files, each with its own view and its own place.
  const parts = [1, 2, 3].map((n) => make1(`part${n}.opus`, { packets: 400 * n, size: (_, r) => 60 + r() % 500, maxSegs: 30, seed: n }));
  await addBook(s, T, 'lib', 'webdav', 'b-parts', 'Parts', parts.map((p) => p.row));
  await drain();
  for (const n of [0, 1, 2]) { const o = await open('b-parts', n); check(`3 file ${n + 1} of a book of three`, (await bodyOf(await get(o.sessionUrl))).equals(parts[n]!.view) && (await bodyOf(await get(o.mp4!.contentUrl + '?token=' + token))).equals(parts[n]!.view)); }
}

// ─── 10 ───
async function ifRange(): Promise<void> {
  const { mp4, sessionUrl } = await open('b-plain'), whole = await bodyOf(await get(sessionUrl));
  const right = await get(sessionUrl, { Range: 'bytes=5000-5999', 'If-Range': `"${mp4!.version}"` });
  check('10 the right ETag gives the range', right.status === 206 && (await bodyOf(right)).equals(whole.subarray(5000, 6000)));
  for (const tag of ['"0123456789abcdef"', mp4!.version, `W/"${mp4!.version}"`, 'Wed, 21 Oct 2026 07:28:00 GMT']) {
    const r = await get(sessionUrl, { Range: 'bytes=5000-5999', 'If-Range': tag });
    check(`10 If-Range ${tag} gives the whole view`, r.status === 200 && r.headers.get('content-range') === null && (await bodyOf(r)).equals(whole));
  }
}

// ─── 5 ───
async function failures(): Promise<void> {
  const m = make1('flaky.opus', { packets: 8000, size: (_, r) => 60 + r() % 500, maxSegs: 40 }), f = m.row.name, id = 'b-flaky-1';
  await addBook(s, T, 'lib', 'webdav', 'b-flaky', 'Flaky', [m.row]);
  let n = 0;
  for (const [fault, reason] of [['cut', /kept ending early/], ['whole-200', /answered 200/], ['other-range', /another range/], ['fail', /answered 503/], ['hang', /did not answer/]] as const) {
    storage.faults.set(f, fault);
    const t = Date.now(), [line] = await s.tick(), v = await s.view(id);
    n++;
    const pause = Math.min(10 * 4 ** (n - 1), 1440) * 60_000;
    check(`5 build, storage: ${fault}`, !!line?.startsWith('failed ') && v.state === 'failed' && v.version === null && reason.test(v.reason) && v.attempts === n && Math.abs(v.next_try_at - t - pause) < 5000,
      `${line}; try ${v.attempts}, next in ${Math.round((v.next_try_at - t) / 60_000)} min`);
    check(`5 not tried again before its time (${fault})`, (await s.tick()).length === 0);
    await s.sql('UPDATE mp4_views SET next_try_at = 0 WHERE audio_file_id = ?', id);
  }
  storage.faults.set(f, 'cut');
  storage.log = [];
  await s.tick();
  check('5 a build that keeps breaking off is opened four times, each from where it got to', storage.log.length === 4 && new Set(storage.log.map((l) => l.range)).size === 4, storage.log.map((l) => l.range).join(' '));
  storage.faults.set(f, 'slow');
  await s.sql('UPDATE mp4_views SET next_try_at = 0 WHERE audio_file_id = ?', id);
  const [late] = await s.tick({ limitMs: 700 });
  check('5 a build that takes too long', /^failed .*ran out of time/.test(late ?? ''), late);
  await s.sql('UPDATE mp4_views SET next_try_at = 0, attempts = 9 WHERE audio_file_id = ?', id);
  storage.faults.set(f, 'fail');
  await s.tick();
  const v9 = await s.view(id);
  check('5 the pause grows to a day and no more', Math.abs(v9.next_try_at - Date.now() - 86_400_000) < 60_000 && v9.attempts === 10);
  await s.sql('UPDATE mp4_views SET next_try_at = 0 WHERE audio_file_id = ?', id);
  storage.faults.set(f, 'cut-once');
  const [line] = await s.tick(), v = await s.view(id);
  check('5 a dropped connection is taken up again, and a later tick builds the view', !!line?.startsWith('built ') && v.state === 'ready' && v.attempts === 0 && v.next_try_at === 0, line);

  // The same while serving. The range takes in the prefix, so a head that is
  // ready early must not get our headers out before the storage has answered.
  const { sessionUrl } = await open('b-flaky'), P = m.index.meta.prefixLen, range = { Range: `bytes=${P - 100}-` };
  check('5 the view is right', (await bodyOf(await get(sessionUrl))).equals(m.view));
  for (const fault of ['whole-200', 'other-range', 'fail', 'hang'] as const) {
    storage.faults.set(f, fault);
    const r = await get(sessionUrl, range);
    check(`5 serving, storage: ${fault}: 502, and the view stays`, r.status === 502 && (await s.view(id)).state === 'ready', String(r.status));
    await r.body?.cancel();
  }
  storage.faults.set(f, 'fail-once');
  check('5 serving: one 5xx is tried again', (await bodyOf(await get(sessionUrl, range))).equals(m.view.subarray(P - 100)));
  // Broken off, once through the swapping path and once through the plain one.
  const plain = (await open('b-plain')).sessionUrl, plainView = await bodyOf(await get(plain));
  for (const [name, file, url, want] of [['with split packets', f, sessionUrl, m.view], ['without', 'plain.opus', plain, plainView]] as const) {
    storage.faults.set(file, 'cut');
    const r = await get(url), got: Buffer[] = [];
    let broke = false;
    try { for await (const c of r.body!) got.push(Buffer.from(c)); } catch { broke = true; }
    const b = Buffer.concat(got);
    check(`5 serving, storage breaks off, ${name}: the body does too, and what came was right`, broke && b.length < want.length && b.equals(want.subarray(0, b.length)), `${b.length} of ${want.length}`);
    storage.faults.delete(file);
  }

  // The file on the storage was replaced by one of another size.
  storage.faults.set(f, 'wrong-total');
  const r = await get(sessionUrl, range);
  await r.body?.cancel();
  const after = await s.view(id);
  check('5 another total: 502, and the view is up for a rebuild', r.status === 502 && after.state === 'failed' && after.next_try_at <= Date.now(), after.reason);
  check('5 then the address is gone at once', (await statusOf(sessionUrl)) === 404 && (await open('b-flaky')).mp4 === undefined);
  const [refused] = await s.tick();
  check('5 and the rebuild refuses it', /^refused .*not the size the scan recorded/.test(refused ?? '') && (await s.view(id)).state === 'refused', refused);
  storage.faults.delete(f);
  await s.sql('UPDATE mp4_views SET next_try_at = 0 WHERE audio_file_id = ?', id);
  check('5 a refused file is left alone', (await s.tick()).length === 0);

  // Refusals through the whole path.
  const cut = m.bytes.subarray(0, m.bytes.length - 60);
  fs.writeFileSync(path.join(media, 'short.opus'), cut);
  await addBook(s, T, 'lib', 'public_url', 'b-short', 'Short', [{ name: 'short.opus', size: cut.length, seconds: m.row.seconds }]);
  check('5 a file cut short is refused, not failed', /^refused .*ends inside a page/.test((await s.tick())[0] ?? ''));
  await addBook(s, T, 'lib', 'public_url', 'b-length', 'Length', [{ ...m.row, seconds: m.row.seconds + 0.06 }]);
  check('5 a length that is not the scan\'s is refused', /^refused .*length differs/.test((await s.tick())[0] ?? ''));

  // Re-probe is the manual retry. The scan's length was made wrong by less
  // than it corrects, so set it right first.
  await s.sql('UPDATE audio_files SET duration_seconds = ? WHERE id = ?', m.row.seconds, 'b-length-1');
  check('5 a refusal stays although the row was put right', (await s.tick()).length === 0);
  await s.json('/api/admin/items/b-length/reprobe', { body: {}, token });
  check('5 "Re-probe" has it tried again', !(await s.view('b-length-1')) && !!(await s.tick())[0]?.startsWith('built '));

  // The index went missing from R2.
  const o = await open('b-length'), key = (await s.objects()).find((k) => k.includes('/b-length-1/') && k.endsWith('.head'))!;
  await get('/__test/r2?key=' + encodeURIComponent(key), {}, 'DELETE');
  check('5 a missing index: 404, and it is rebuilt under the same address', (await statusOf(o.sessionUrl, { Range: 'bytes=0-99' })) === 404
    && !!(await s.tick())[0]?.startsWith('built ') && (await bodyOf(await get(o.sessionUrl))).equals(m.view));
}

// Every answer of the storage that isn't passed on whole has to be given back,
// or the Worker keeps its connection. Big enough not to fit in the sockets'
// buffers, so that one left open shows as an answer that never ends.
async function nothingLeftOpen(): Promise<void> {
  const m = make1('open.opus', { packets: 20_000, size: (_, r) => 300 + r() % 500, maxSegs: 40 }), f = m.row.name, id = 'b-open-1';
  await addBook(s, T, 'lib', 'webdav', 'b-open', 'Open', [m.row]);
  const again = () => s.sql('UPDATE mp4_views SET next_try_at = 0 WHERE audio_file_id = ?', id);
  const settled = async () => { for (let i = 0; i < 40 && storage.busy; i++) await new Promise((r) => setTimeout(r, 50)); return storage.busy; };
  for (const fault of ['whole-200', 'other-range', 'cut', 'wrong-total'] as const) {
    storage.faults.set(f, fault);
    for (let i = 0; i < 5; i++) { await s.tick(); await s.sql("UPDATE mp4_views SET next_try_at = 0, state = 'failed' WHERE audio_file_id = ?", id); }
    check(`5 a build gives every answer back: ${fault}`, (await settled()) === 0, `${storage.busy} left open`);
  }
  storage.faults.delete(f);
  await again();
  await s.tick();
  const { sessionUrl } = await open('b-open'), P = m.index.meta.prefixLen, range = { Range: `bytes=${P - 10}-` };
  check('5 the big one is served', (await bodyOf(await get(sessionUrl))).equals(m.view), `${(m.view.length / 1e6).toFixed(1)} MB`);
  for (const fault of ['whole-200', 'other-range', 'fail'] as const) {
    storage.faults.set(f, fault);
    for (let i = 0; i < 20; i++) await statusOf(sessionUrl, range);
    check(`5 serving gives every answer back: ${fault}`, (await settled()) === 0, `${storage.busy} left open`);
  }
  storage.faults.delete(f);
  for (let i = 0; i < 10; i++) await statusOf(sessionUrl, {}, 'HEAD');
  // A listener that goes away: at once, part-way through a body that swaps, in
  // the prefix, and part-way through one that is only passed on.
  await addBook(s, T, 'lib', 'webdav', 'b-pass', 'Pass', [make1('pass.opus', { packets: 14_000, size: () => 1000, packetsPerPage: 40 }).row]);
  await s.tick();
  const pass = (await open('b-pass')).sessionUrl;
  for (const [name, url, headers, bytes] of [['at once', sessionUrl, range, 0], ['part-way, swapping', sessionUrl, range, 300_000], ['in the prefix', sessionUrl, {}, 1000], ['part-way, passing on', pass, {}, 300_000]] as Array<[string, string, Record<string, string>, number]>) {
    for (let i = 0; i < 10; i++) {
      const stop = new AbortController(), r = await fetch(s.base + url, { headers, signal: stop.signal }), reader = r.body!.getReader();
      try { for (let got = 0; got < bytes;) { const { value, done } = await reader.read(); if (done) break; got += value.length; } } catch { /* it is about to go anyway */ }
      stop.abort();
      await reader.cancel().catch(() => undefined);
    }
    check(`5 a listener that goes away ${name} lets go of the storage`, (await settled()) === 0, `${storage.busy} left open`);
  }
}

// ─── 8 ───
async function leaseAndAttempts(): Promise<void> {
  const a = make1('two-a.opus', { packets: 2000, size: (_, r) => 60 + r() % 500 }), b = make1('two-b.opus', { packets: 2000, size: (_, r) => 60 + r() % 500, seed: 3 });
  await addBook(s, T, 'lib', 'public_url', 'b-two-a', 'A', [a.row]);
  await addBook(s, T, 'lib', 'public_url', 'b-two-b', 'B', [b.row]);
  storage.log = [];
  const both = await Promise.all([s.tick(), s.tick()]);
  check('8 two ticks at once build one file between them', both.flat().length === 1 && storage.log.length === 1 && both.flat()[0]!.includes('b-two-b-1'), JSON.stringify(both));
  storage.faults.set('two-a.opus', 'slow');
  const t = Date.now(), going = s.tick();
  await new Promise((r) => setTimeout(r, 200));
  const during = await s.view('b-two-a-1'), lease = Number((await s.sql("SELECT value FROM server_settings WHERE key = 'mp4_build_lease'"))[0].value);
  check('8 the attempt is written before the read is done', during?.state === 'failed' && during.attempts === 1 && during.next_try_at >= t + 590_000 && /did not finish/.test(during.reason), JSON.stringify(during));
  check('8 the lease is held for 12 minutes', Math.abs(lease - t - 720_000) < 3000);
  await going;
  storage.faults.delete('two-a.opus');
  check('8 and given back', (await s.sql("SELECT value FROM server_settings WHERE key = 'mp4_build_lease'"))[0].value === '0' && (await s.view('b-two-a-1')).state === 'ready');
  await s.sql("UPDATE server_settings SET value = ? WHERE key = 'mp4_build_lease'", String(Date.now() + 60_000));
  await s.sql("DELETE FROM mp4_views WHERE audio_file_id = 'b-two-a-1'");
  check('8 a lease somebody holds is respected', (await s.tick()).length === 0);
  await s.sql("UPDATE server_settings SET value = ? WHERE key = 'mp4_build_lease'", String(Date.now() - 1));
  check('8 one that ran out is taken over', !!(await s.tick())[0]?.startsWith('built '));

  // The file changed size, or got a new ino.
  const o = await open('b-two-a'), longer = make1('two-a.opus', { packets: 2100, size: (_, r) => 60 + r() % 500, seed: 11 });
  await s.sql("UPDATE audio_files SET size_bytes = ?, duration_seconds = ? WHERE id = 'b-two-a-1'", longer.row.size, longer.row.seconds);
  check('8 changed size: the old address is gone at once', (await statusOf(o.sessionUrl)) === 404 && (await open('b-two-a')).mp4 === undefined);
  storage.faults.set('two-a.opus', 'fail');
  await s.tick();
  const reset = await s.view('b-two-a-1');
  check('8 changed size: the row is reset', reset.state === 'failed' && reset.version === null && reset.source_size === longer.row.size);
  storage.faults.delete('two-a.opus');
  await s.sql("UPDATE mp4_views SET next_try_at = 0 WHERE audio_file_id = 'b-two-a-1'");
  await s.tick();
  const fresh = await open('b-two-a');
  check('8 changed size: a new view at a new address', !!fresh.mp4 && fresh.mp4.version !== o.mp4!.version && (await bodyOf(await get(fresh.sessionUrl))).equals(longer.view));
  await s.sql("UPDATE audio_files SET ino = 'ino-swapped' WHERE id = 'b-two-a-1'");
  check('8 a fresh ino retires the view as well', (await statusOf(fresh.sessionUrl)) === 404 && !!(await s.tick())[0]?.startsWith('built ') && (await statusOf(fresh.sessionUrl)) === 200);
}

// ─── 9, the server's side ───
async function rebuild(): Promise<void> {
  const id = 'b-two-b-1', now = await open('b-two-b'), old = 'aaaaaaaaaaaaaaaa';
  await s.json('/__test/age', { body: { audioFileId: id, version: old } });
  const url = now.sessionUrl.replace(now.mp4!.version, old), serves = async () => (await statusOf(url, { Range: 'bytes=100-9000' })) === 206;
  check('9 a view of older code still counts', (await open('b-two-b')).mp4?.version === old && await serves());
  storage.faults.set('two-b.opus', 'fail');
  const [failed] = await s.tick();
  storage.faults.delete('two-b.opus');
  check('9 a rebuild that fails leaves it serving', !!failed?.startsWith('failed ') && (await s.view(id)).state === 'ready' && await serves(), failed);
  storage.faults.set('two-b.opus', 'slow');
  await s.sql('UPDATE mp4_views SET next_try_at = 0 WHERE audio_file_id = ?', id);
  const going = s.tick();
  await new Promise((r) => setTimeout(r, 200));
  check('9 it serves while the rebuild runs', await serves());
  await going;
  storage.faults.delete('two-b.opus');
  check('9 then the old address is gone and the new one answers', (await statusOf(url)) === 404 && (await open('b-two-b')).mp4?.version === now.mp4!.version && (await statusOf(now.sessionUrl)) === 200);
  check('9 the old objects went with it', !(await s.objects()).some((k) => k.includes(old)));
  // New code that says the file isn't fit takes the view away.
  await s.sql("UPDATE mp4_views SET index_version = 0 WHERE audio_file_id = ?", id);
  await s.sql('UPDATE audio_files SET duration_seconds = duration_seconds + 1 WHERE id = ?', id);
  check('9 a rebuild that refuses replaces it', !!(await s.tick())[0]?.startsWith('refused ') && (await statusOf(now.sessionUrl)) === 404 && !(await s.objects()).some((k) => k.includes(`/${id}/`)));
}

// ─── 11 ───
async function tenancy(): Promise<void> {
  await s.sql("INSERT INTO users (id, username, type, password_hash, is_active, is_locked, permissions, libraries_accessible, item_tags_selected, created_at) SELECT 'user-b', 'bea', 'user', password_hash, 1, 0, permissions, '[]', '[]', 1 FROM users WHERE username = 'ada'");
  await s.sql("INSERT INTO tenants (id, name, owner_user_id, created_at, updated_at) VALUES ('tnt-b', 'B', 'user-b', 1, 1)");
  await s.sql("INSERT INTO tenant_members (tenant_id, user_id, role, is_default, created_at) VALUES ('tnt-b', 'user-b', 'owner', 1, 1)");
  const bea = await s.user('bea', PASSWORD);
  await addLibrary(s, 'tnt-b', 'lib-b');
  await addFolder(s, 'tnt-b', 'lib-b', 'folder-b', 'public_url', S);
  const mine = make1('bea.opus', { packets: 700, size: (_, r) => 60 + r() % 500, seed: 21 });
  await addBook(s, 'tnt-b', 'lib-b', 'folder-b', 'b-bea', 'Bea', [mine.row]);
  await drain();
  const a = await open('b-plain'), b = await s.json('/api/items/b-bea/play', { body: {}, token: bea.token }), bv = b.audioTracks[0].mp4.version;
  const as = (t: string) => ({ Authorization: `Bearer ${t}` });
  check('11 each opens their own', (await statusOf(a.mp4!.contentUrl, as(token))) === 200 && (await statusOf(b.audioTracks[0].mp4.contentUrl, as(bea.token))) === 200);
  const wrong: Array<[string, string, Record<string, string>]> = [
    ["B, signed in, A's address", a.mp4!.contentUrl, as(bea.token)],
    ["A, signed in, B's address", b.audioTracks[0].mp4.contentUrl, as(token)],
    ["B asks for A's tenant", a.mp4!.contentUrl + `?tenant=${T}`, as(bea.token)],
    ["B's item with A's file", `/api/items/b-bea/file/ino-b-plain-1/mp4/${a.mp4!.version}.m4a`, as(bea.token)],
    ["B's file with A's version", `/api/items/b-bea/file/ino-b-bea-1/mp4/${a.mp4!.version}.m4a`, as(bea.token)],
    ["A's session with B's version", `/public/session/${a.session}/track/1/mp4/${bv}.m4a`, {}],
    ["B's session with A's version", `/public/session/${b.id}/track/1/mp4/${a.mp4!.version}.m4a`, {}],
    ['a made-up session', `/public/session/${crypto.randomUUID()}/track/1/mp4/${a.mp4!.version}.m4a`, {}],
    ['a wrong file id with the real version', `/api/items/b-plain/file/nonsense/mp4/${a.mp4!.version}.m4a`, as(token)],
  ];
  for (const [name, url, headers] of wrong) { const st = await statusOf(url, headers); check(`11 404: ${name}`, st === 404, String(st)); }

  // A session whose item was moved to another tenant finds neither file nor folder.
  await s.sql("UPDATE library_items SET tenant_id = 'tnt-b' WHERE id = 'b-plain'");
  check('11 404: rows whose tenants disagree', (await statusOf(a.sessionUrl)) === 404 && (await statusOf(a.mp4!.contentUrl, as(bea.token))) === 404);
  await s.sql('UPDATE library_items SET tenant_id = ? WHERE id = ?', T, 'b-plain');

  // An episode's session, and a podcast that (wrongly) has a file with a view.
  await s.sql('UPDATE listening_sessions SET episode_id = ? WHERE id = ?', 'ep-1', a.session);
  check('11 404: an episode session', (await statusOf(a.sessionUrl)) === 404);
  await s.sql("UPDATE library_items SET media_type = 'podcast' WHERE id = 'b-plain'");
  await s.sql('UPDATE listening_sessions SET episode_id = NULL WHERE id = ?', a.session);
  check('11 404: a podcast item, both ways', (await statusOf(a.sessionUrl)) === 404 && (await statusOf(a.mp4!.contentUrl, as(token))) === 404);
  await s.sql("UPDATE library_items SET media_type = 'book' WHERE id = 'b-plain'");
}

// ─── 13 ───
async function sweep(): Promise<void> {
  await drain();
  // What has to stay, by the rows. Views reset earlier on have left objects
  // of their own, which are the sweep's to find too.
  const ready = async () => (await s.sql("SELECT tenant_id AS t, audio_file_id AS a, version AS v, meta_json AS m FROM mp4_views WHERE state = 'ready'"))
    .flatMap((x) => [`mp4index/${x.t}/${x.a}/${x.v}.head`, ...(JSON.parse(x.m).moves ? [`mp4index/${x.t}/${x.a}/${x.v}.moves`] : [])]).sort();
  const there = (await s.objects()).length;
  const strays = [`mp4index/${T}/b-plain-1/0000000000000000.head`, `mp4index/${T}/b-plain-1/0000000000000000.moves`, `mp4index/${T}/no-such-file/1111111111111111.head`, 'mp4index/tnt-b/b-plain-1/2222222222222222.head'];
  for (const k of strays) await fetch(s.base + '/__test/r2?key=' + encodeURIComponent(k), { method: 'PUT', body: 'x' });
  await fetch(s.base + '/__test/r2?key=covers/keep-me', { method: 'PUT', body: 'x' });
  check('13 at most once a day', (await s.tick()).length === 0 && (await s.objects()).length === there + strays.length);
  // A deleted book leaves its objects to the sweep.
  await get('/api/admin/items/b-same', { Authorization: `Bearer ${token}` }, 'DELETE');
  check('13 a deleted book takes its row with it', !(await s.view('b-same-1')) && (await s.objects()).some((k) => k.includes('/b-same-1/')));
  await s.sql("UPDATE server_settings SET value = '0' WHERE key = 'mp4_sweep_at'");
  const [line] = await s.tick(), left = (await s.objects()).sort();
  check('13 strays go, views with a row stay', left.length > 5 && JSON.stringify(left) === JSON.stringify(await ready()), `${line}; ${left.length} kept`);
  check('13 nothing outside mp4index/ is touched', (await statusOf('/__test/r2?key=covers/keep-me')) === 200);
}

// ─── 12 ───
// The same requests to this code and to the code from before it, on the same
// data and the same port (signed proxy links carry the origin).
async function nothingElseMoved(): Promise<void> {
  const mp3 = Buffer.alloc(50_000, 7);
  fs.writeFileSync(path.join(media, 'plain.mp3'), mp3);
  await addBook(s, T, 'lib', 'public_url', 'b-mp3', 'No Ogg here', [{ name: 'plain.mp3', size: mp3.length, seconds: 10, format: 'mp3', codec: 'mp3', mime: 'audio/mpeg' }]);
  const ogg = fs.readFileSync(path.join(media, 'split.opus')), sessions = { 'b-split': (await open('b-split')).session, 'b-plain': (await open('b-plain')).session, 'b-mp3': (await s.json('/api/items/b-mp3/play', { body: {}, token })).id };
  const unsigned = (u: string | null) => u?.replace(/([?&](?:exp|sig|X-Amz-[A-Za-z]+)=)[^&]*/g, '$1') ?? '';
  const began = Date.now() - 1000;
  const strip = (x: unknown): unknown => Array.isArray(x) ? x.map(strip)
    : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).filter(([k]) => k !== 'mp4').map(([k, v]) => [k, strip(v)]))
    : typeof x === 'number' && x >= began ? 'now' : x; // some answers carry the time they were given
  const ask = async () => {
    const out: Record<string, string> = {}, d1: Record<string, number> = {};
    for (const [book, session] of Object.entries(sessions)) {
      for (const url of [`/api/items/${book}/file/ino-${book}-1`, `/api/items/${book}/file/1?download=1`, `/api/items/${book}/file/unknown`, `/public/session/${session}/track/1`, `/public/session/${session}/track/9`]) {
        for (const [method, range] of [['GET', ''], ['HEAD', ''], ['GET', 'bytes=0-1'], ['GET', 'bytes=1000-9999'], ['GET', 'bytes=-500'], ['GET', 'bytes=99999999-']] as const) {
          // The byte cache decides what the file route answers, and fills in
          // the background: every request starts once it is empty and quiet.
          for (let quiet = 0; quiet < 3;) {
            const cached = await s.json<string[]>('/__test/r2?prefix=audio/');
            quiet = cached.length ? 0 : quiet + 1;
            for (const k of cached) await get('/__test/r2?key=' + encodeURIComponent(k), {}, 'DELETE');
            await new Promise((r) => setTimeout(r, 15));
          }
          const headers = { Authorization: `Bearer ${token}`, ...(range ? { Range: range } : {}) };
          const r = await fetch(s.base + url, { method, headers, redirect: 'manual' });
          const h = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'content-disposition'].map((k) => r.headers.get(k)).join('|');
          const to = r.headers.get('location');
          if (to) await r.body?.cancel();
          const end = to ? await fetch(to, { method, headers: range ? { Range: range } : {} }) : r;
          out[`${method} ${url.replace(session, '<session>')} ${range}`] = `${r.status} ${h} ${unsigned(to)} → ${end.status} ${end.headers.get('content-range')} ${Buffer.from(await end.arrayBuffer()).toString('latin1')}`;
        }
      }
    }
    for (const url of ['/api/items/b-split', '/api/items/b-mp3', '/api/items/b-parts', '/api/libraries/lib/items', '/api/libraries/lib/personalized', '/api/libraries/lib/series', '/api/libraries/lib/search?q=b']) {
      const r = await fetch(s.base + url, { headers: { Authorization: `Bearer ${token}`, 'X-Count-D1': '1' } });
      out[url] = `${r.status} ${JSON.stringify(strip(await r.json()))}`;
      d1[url] = Number(r.headers.get('x-d1-statements'));
    }
    for (const book of ['b-split', 'b-mp3']) {
      const r = await fetch(`${s.base}/api/items/${book}/play`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'X-Count-D1': '1' }, body: '{}' });
      const p = strip(await r.json()) as Record<string, unknown>;
      for (const k of ['id', 'startedAt', 'updatedAt', 'date', 'dayOfWeek']) delete p[k];
      out['play ' + book] = JSON.stringify(p);
      d1['play ' + book] = Number(r.headers.get('x-d1-statements'));
    }
    return { out, d1 };
  };
  const now = await ask(), detail = await s.json('/api/items/b-split', { token });
  check('12 the detail has the one new key, on the track', 'mp4' in detail.media.tracks[0] && !('mp4' in detail.media.audioFiles[0]) && Object.keys(detail.media.tracks[0]).at(-1) === 'mp4');
  await s.stop();

  const old = path.join(dir, 'old'), root = path.resolve(HERE, '../..');
  fs.mkdirSync(path.join(old, 'scripts/opus-mp4'), { recursive: true });
  execFileSync('/bin/sh', ['-c', `git -C "$1" archive ${BEFORE} src | tar -x -C "$2"`, 'sh', root, old]);
  for (const f of ['node_modules', 'web', 'migrations']) fs.symlinkSync(path.join(root, f), path.join(old, f));
  for (const f of ['wrangler.toml', 'dev.mjs']) fs.copyFileSync(path.join(HERE, f), path.join(old, 'scripts/opus-mp4', f));
  fs.writeFileSync(path.join(old, 'scripts/opus-mp4/dev-worker.ts'), fs.readFileSync(path.join(HERE, 'dev-worker.ts'), 'utf8')
    .replace(/^import \{ PICK_SQL.*$/m, "const PICK_SQL = '', runMp4Tick = async (..._: unknown[]): Promise<string[]> => [];"));
  const before = new Rhapsode(port, inspector, state, path.join(old, 'scripts/opus-mp4'));
  await before.start();
  let then: Awaited<ReturnType<typeof ask>>;
  try { then = await ask(); } finally { await before.stop(); }
  const differ = Object.keys(now.out).filter((k) => now.out[k] !== then.out[k]);
  check(`12 ${Object.keys(now.out).length} answers are what the code before gave`, differ.length === 0 && Object.keys(then.out).length === Object.keys(now.out).length,
    differ.slice(0, 3).map((k) => {
      const x = now.out[k]!, y = then.out[k] ?? '';
      let i = 0;
      while (x[i] === y[i] && i < x.length) i++;
      return `${k}, from ${i}: ${JSON.stringify(x.slice(Math.max(0, i - 80), i + 120))} / before: ${JSON.stringify(y.slice(Math.max(0, i - 80), i + 120))}`;
    }).join('\n'));
  check('12 and the bytes behind them are the file\'s', now.out['GET /public/session/<session>/track/1 bytes=1000-9999']!.length > 0
    && now.out['GET /api/items/b-split/file/ino-b-split-1 bytes=1000-9999']!.endsWith(' ' + ogg.subarray(1000, 10_000).toString('latin1')));
  check('12 a book with no Ogg file costs no extra statement', ['/api/items/b-mp3', 'play b-mp3'].every((k) => now.d1[k] === then.d1[k] && now.d1[k]! > 0), JSON.stringify({ now: now.d1, before: then.d1 }));
  check('12 an Ogg book costs one more', now.d1['/api/items/b-split'] === then.d1['/api/items/b-split']! + 1);
}

// ─── 6 in workerd ───
async function memory(): Promise<void> {
  const file = path.join(media, 'worst.opus'), made = makeFile(WORST, file);
  await addBook(s, T, 'lib', 'webdav', 'b-worst', 'Worst', [{ name: 'worst.opus', size: made.bytes, seconds: (made.samples - 312) / 48000 }]);
  await s.tick({ limitMs: 1 }); // the code is loaded and warm before the first reading
  await s.sql('UPDATE mp4_views SET next_try_at = 0');
  // What the Worker itself holds, from the inspector: resident memory of the
  // local workerd also has the simulated R2 and D1 in it.
  const probe = await heapProbe(await s.runtimeInspector()), before = await probe.now(), t = Date.now();
  const [line] = await s.tick();
  const ms = Date.now() - t, peak = probe.stop();
  check('6 the worst file builds in workerd', !!line?.startsWith('built '), `${line}; ${ms} ms`);
  check('6 and the Worker holds under 64 MB more', peak.total - before.total < 64, JSON.stringify({ before, peak, samples: peak.samples }));
  const { mp4, sessionUrl } = await open('b-worst'), t2 = Date.now();
  const r = await get(sessionUrl, { Range: `bytes=${mp4!.size - 1_000_000}-` }), b = await bodyOf(r);
  check('6 and its end is served', r.status === 206 && b.length === 1_000_000, `${Date.now() - t2} ms`);
}

type Heap = { heap: number; buffers: number; total: number };
// Asks workerd's own inspector, one connection, nothing else opened.
// Never through wrangler's inspector port: its proxy makes several local HTTP
// requests for every message, and polling through it once used up the Mac's
// ports (27,000 sockets in two minutes).
async function heapProbe(url: string): Promise<{ now: () => Promise<Heap>; stop: () => Heap & { samples: number } }> {
  const ws = new WebSocket(url), waiting = new Map<number, (r: any) => void>();
  await new Promise((ok, no) => { ws.onopen = ok; ws.onerror = () => no(new Error('no connection to the inspector')); });
  ws.onmessage = (m) => { const d = JSON.parse(String(m.data)); waiting.get(d.id)?.(d); waiting.delete(d.id); };
  let id = 0;
  const call = (method: string) => new Promise<any>((ok, no) => {
    waiting.set(++id, ok);
    ws.send(JSON.stringify({ id, method }));
    setTimeout(() => no(new Error('the inspector did not answer')), 60_000).unref();
  });
  const read = async (): Promise<Heap> => {
    const u = (await call('Runtime.getHeapUsage')).result, MB = 2 ** 20;
    if (u?.backingStorageSize === undefined) throw new Error('this workerd does not report its buffers: ' + JSON.stringify(u));
    return { heap: u.usedSize / MB, buffers: u.backingStorageSize / MB, total: (u.usedSize + u.backingStorageSize) / MB };
  };
  let peak: Heap = { heap: 0, buffers: 0, total: 0 }, samples = 0, going = true;
  void (async () => {
    while (going) { const h = await read(); samples++; if (h.total > peak.total) peak = h; await new Promise((r) => setTimeout(r, 10)); }
  })().catch(() => undefined);
  return { now: read, stop: () => { going = false; ws.close(); return { ...peak, samples }; } };
}
