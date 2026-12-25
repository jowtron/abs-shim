import type { Env } from '../types';
import type { AudioFileRow, LibraryFolderRow } from '../db/library';
import { retireView, usableView, type JoinedView, type Mp4View, type Mp4ViewRow } from '../db/mp4-views';
import { getSetting, setSetting } from '../db/settings';
import { fetchWithHeaderTimeout, resolveProbeUrl, UPSTREAM_HEADER_TIMEOUT_MS } from '../storage/resolve';
import { fetchLink } from '../storage/link-fetch';
import { INDEX_VERSION, MAX_PAGE, Mover, OpusIndexer, planRead, Refused, type Mp4Index } from './opus-mp4';

// Opus books served as MP4 to the iPhone app: the cron job that builds the
// indexes, and the answer to a request for one. docs/OPUS_MP4.md is the
// design and says why each choice was made.

const MIN = 60_000, DAY = 24 * 60 * MIN;
const LEASE_KEY = 'mp4_build_lease';
const LEASE_MS = 12 * MIN;
const BUILD_LIMIT_MS = 8 * MIN;
const SWEEP_KEY = 'mp4_sweep_at';
const R2_PREFIX = 'mp4index/';
const REOPENS = 3;
const OUT_OF_TIME = 'the build ran out of time';
// How far the view's length may be from what the scan recorded. The app keeps
// the server's numbers for its timeline, so the two have to agree.
const LENGTH_TOLERANCE_S = 0.05;

const objectKey = (tenantId: string, audioId: string, version: string, part: 'head' | 'moves') =>
  `${R2_PREFIX}${tenantId}/${audioId}/${version}.${part}`;

// ─── The cron job ────────────────────────────────────────────────────────────

export type TickOptions = { indexVersion?: number; limitMs?: number }; // only the tests set these

// One tick: build at most one view, or with nothing to build, once a day,
// clear out R2. One at a time on the whole instance, because a build shares
// the isolate's 128 MB with every request and the other cron jobs, and a
// build can outlast the two minutes between ticks.
export async function runMp4Tick(env: Env, opts: TickOptions = {}): Promise<string[]> {
  const lease = await takeLease(env);
  if (lease === null) return [];
  try {
    const next = await pickFile(env, opts.indexVersion ?? INDEX_VERSION);
    if (next) return [await buildOne(env, next, opts)];
    return await sweepIfDue(env);
  } finally {
    // Only our own lease: one that ran out may be somebody else's by now.
    await env.DB.prepare("UPDATE server_settings SET value = '0' WHERE key = ? AND value = ?").bind(LEASE_KEY, lease).run();
  }
}

async function takeLease(env: Env): Promise<string | null> {
  const now = Date.now(), value = String(now + LEASE_MS);
  const r = await env.DB.prepare(
    `INSERT INTO server_settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(server_settings.value AS INTEGER) < ?`,
  ).bind(LEASE_KEY, value, now).run();
  return r.meta.changes ? value : null;
}

type Picked = AudioFileRow & { v_state: Mp4ViewRow['state'] | null; v_version: string | null; v_size: number | null; v_ino: string | null; v_attempts: number | null };

// `af.format = 'ogg'` is written out so that SQLite can use the partial index
// (idx_audio_files_ogg); a bound parameter would mean reading every file.
export const PICK_SQL = `
  SELECT af.*, v.state AS v_state, v.version AS v_version, v.source_size AS v_size, v.source_ino AS v_ino, v.attempts AS v_attempts
    FROM audio_files af LEFT JOIN mp4_views v ON v.audio_file_id = af.id
   WHERE af.format = 'ogg' AND af.codec = 'opus' AND af.size_bytes > 0
     AND (v.audio_file_id IS NULL OR v.index_version <> ? OR v.source_size <> af.size_bytes
          OR v.source_ino IS NOT af.ino OR v.state = 'failed')
     AND COALESCE(v.next_try_at, 0) <= ?
   ORDER BY af.added_at DESC LIMIT 1`;

function pickFile(env: Env, indexVersion: number): Promise<Picked | null> {
  return env.DB.prepare(PICK_SQL).bind(indexVersion, Date.now()).first<Picked>();
}

async function buildOne(env: Env, file: Picked, opts: TickOptions): Promise<string> {
  const t0 = Date.now(), indexVersion = opts.indexVersion ?? INDEX_VERSION;
  const attempts = file.v_attempts ?? 0;
  const nextTry = t0 + Math.min(10 * MIN * 4 ** attempts, DAY);
  const changed = file.v_state !== null && (file.v_size !== file.size_bytes || (file.v_ino ?? null) !== (file.ino ?? null));
  // Written before a byte is read: a build that takes the isolate down with it
  // must not be picked again two minutes later, for ever.
  const unfinished = 'a build started and did not finish';
  await env.DB.prepare(
    `INSERT INTO mp4_views (audio_file_id, tenant_id, state, version, index_version, source_size, source_ino, reason, attempts, next_try_at, updated_at)
       VALUES (?, ?, 'failed', NULL, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(audio_file_id) DO UPDATE SET
       attempts = excluded.attempts, next_try_at = excluded.next_try_at, updated_at = excluded.updated_at, reason = excluded.reason${
  // Another file than the index was made from: nothing of the row holds any
  // more. With only the code's version different, the ready view goes on.
  changed ? ", state = 'failed', version = NULL, meta_json = NULL, index_version = excluded.index_version, source_size = excluded.source_size, source_ino = excluded.source_ino" : ''}`,
  ).bind(file.id, file.tenant_id, indexVersion, file.size_bytes, file.ino ?? null, unfinished, attempts + 1, nextTry, t0).run();

  const read = { bytes: 0 };
  let outcome: 'built' | 'refused' | 'failed', reason = '';
  try {
    const index = await buildIndex(env, file, read, t0 + (opts.limitMs ?? BUILD_LIMIT_MS));
    if (Math.abs(index.meta.seconds - file.duration_seconds) > LENGTH_TOLERANCE_S) {
      throw new Refused(`length differs from the scan (${index.meta.seconds.toFixed(2)} s, scan ${file.duration_seconds.toFixed(2)} s)`);
    }
    const version = await versionOf(index.data);
    await env.COVERS.put(objectKey(file.tenant_id, file.id, version, 'head'), index.prefix);
    if (index.meta.moves) await env.COVERS.put(objectKey(file.tenant_id, file.id, version, 'moves'), index.moves);
    // UPDATE, not an upsert: if the book was deleted or re-probed meanwhile
    // its row is gone, and the objects just written go with the next sweep.
    await env.DB.prepare(
      `UPDATE mp4_views SET state = 'ready', version = ?, index_version = ?, source_size = ?, source_ino = ?, meta_json = ?,
              reason = NULL, attempts = 0, next_try_at = 0, updated_at = ? WHERE audio_file_id = ?`,
    ).bind(version, indexVersion, file.size_bytes, file.ino ?? null, JSON.stringify(index.meta), Date.now(), file.id).run();
    if (file.v_version && file.v_version !== version) await deleteObjects(env, file, file.v_version);
    outcome = 'built';
  } catch (e) {
    // Kept and logged, so never with an address in it: a storage link is a
    // pass to the file, and a fetch error can quote it.
    reason = (e instanceof Error ? e.message : String(e)).replace(/https?:\/\/\S+/gi, '(address)').slice(0, 300);
    if (e instanceof Refused) {
      outcome = 'refused';
      await env.DB.prepare(
        `UPDATE mp4_views SET state = 'refused', version = NULL, meta_json = NULL, index_version = ?, source_size = ?, source_ino = ?,
                reason = ?, attempts = 0, next_try_at = 0, updated_at = ? WHERE audio_file_id = ?`,
      ).bind(indexVersion, file.size_bytes, file.ino ?? null, reason, Date.now(), file.id).run();
      if (file.v_version) await deleteObjects(env, file, file.v_version);
    } else {
      // The state stays what it is: 'failed', or a ready view that goes on
      // serving although its rebuild didn't work this time.
      outcome = 'failed';
      await env.DB.prepare('UPDATE mp4_views SET reason = ?, updated_at = ? WHERE audio_file_id = ?').bind(reason, Date.now(), file.id).run();
    }
  }
  return `${outcome} ${file.id}${reason ? ' ' + reason : ''} ${Date.now() - t0} ms ${(read.bytes / 1e6).toFixed(1)} MB read`;
}

function deleteObjects(env: Env, file: AudioFileRow, version: string): Promise<void> {
  return env.COVERS.delete([objectKey(file.tenant_id, file.id, version, 'head'), objectKey(file.tenant_id, file.id, version, 'moves')]);
}

// The first 16 hex characters of the SHA-256 of the prefix followed by the
// moves: the same name always means the same bytes.
async function versionOf(data: Uint8Array): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return [...d.subarray(0, 8)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

const contentRange = (r: Response) => {
  const m = /^bytes (?:(\d+)-(\d+)|\*)\/(\d+)$/.exec(r.headers.get('Content-Range') ?? '');
  return m ? { from: Number(m[1] ?? -1), to: Number(m[2] ?? -1), total: Number(m[3]) } : null;
};

// Reads the whole file once, in order, through one buffer. Throws Refused for
// what is wrong with the file, and anything else for what is wrong with the
// storage: a dropped connection must not cost a book its view for good.
async function buildIndex(env: Env, file: AudioFileRow, read: { bytes: number }, deadline: number): Promise<Mp4Index> {
  const size = file.size_bytes;
  const indexer = new OpusIndexer(size);
  const folder = await env.DB.prepare(
    'SELECT lf.* FROM library_folders lf JOIN library_items li ON li.folder_id = lf.id WHERE li.id = ? AND lf.tenant_id = ?',
  ).bind(file.library_item_id, file.tenant_id).first<LibraryFolderRow>();
  if (!folder) throw new Error('the storage folder is gone');

  let buf = new ArrayBuffer(MAX_PAGE + (1 << 20));
  for (let opened = 0; ; opened++) {
    const from = indexer.pos; // whole pages only: a page the last read broke off in is read again
    const stop = new AbortController();
    let late = false;
    const outOfTime = setTimeout(() => { late = true; stop.abort(new Error(OUT_OF_TIME)); }, Math.max(0, deadline - Date.now()));
    let got = 0, broke = '';
    try {
      const res = await openFrom(env, folder, file, from, stop);
      const reader = res.body!.getReader({ mode: 'byob' });
      let keep = 0;
      try {
        for (;;) {
          const { value, done } = await reader.readAtLeast(256 * 1024, new Uint8Array(buf, keep));
          if (value) buf = value.buffer as ArrayBuffer;
          if (value?.length) {
            got += value.length; read.bytes += value.length;
            keep = indexer.feed(new Uint8Array(buf, 0, keep + value.length));
          }
          if (done) break;
        }
      } catch (e) {
        await reader.cancel().catch(() => undefined);
        if (e instanceof Refused) throw e;
        broke = e instanceof Error ? e.message : String(e);
        buf = new ArrayBuffer(MAX_PAGE + (1 << 20)); // the broken read kept the old one
      }
    } finally {
      clearTimeout(outOfTime);
    }
    if (got === size - from) return indexer.finish();
    if (late) throw new Error(OUT_OF_TIME);
    if (got > size - from) throw new Error('the storage sent more than was asked for');
    if (opened >= REOPENS) throw new Error(`the read kept ending early${broke ? ` (${broke})` : ''}`);
  }
}

async function openFrom(env: Env, folder: LibraryFolderRow, file: AudioFileRow, from: number, stop: AbortController): Promise<Response> {
  const link = await resolveProbeUrl(env, folder, file);
  const slow = setTimeout(() => stop.abort(new Error('the storage did not answer')), UPSTREAM_HEADER_TIMEOUT_MS);
  let res: Response;
  try {
    res = await fetchLink(link.url, { headers: { ...link.headers, Range: `bytes=${from}-${file.size_bytes - 1}` }, signal: stop.signal });
  } finally {
    clearTimeout(slow);
  }
  const range = contentRange(res);
  if (res.status === 206 && range && range.from === from && range.to === file.size_bytes - 1 && range.total === file.size_bytes && res.body) return res;
  await res.body?.cancel().catch(() => undefined);
  if (res.status === 206 && range && range.total !== file.size_bytes) throw new Refused('not the size the scan recorded');
  throw new Error(res.status === 206 ? 'the storage answered with another range' : `the storage answered ${res.status}`);
}

// ─── Clearing out R2 ─────────────────────────────────────────────────────────

// The only cleanup there is. Deleting a book, detaching a folder and the rest
// take the row with them by cascade, and this takes the objects no ready row
// names. It runs under the lease, so it never meets a build between its R2
// put and its row.
async function sweepIfDue(env: Env): Promise<string[]> {
  const now = Date.now();
  if (Number((await getSetting(env, SWEEP_KEY)) ?? 0) > now - DAY) return [];
  await setSetting(env, SWEEP_KEY, String(now));
  const rows = await env.DB.prepare("SELECT tenant_id, audio_file_id, version FROM mp4_views WHERE state = 'ready'")
    .all<{ tenant_id: string; audio_file_id: string; version: string }>();
  const wanted = new Set(rows.results.map((r) => `${R2_PREFIX}${r.tenant_id}/${r.audio_file_id}/${r.version}`));
  let gone = 0, cursor: string | undefined;
  do {
    const page: R2Objects = await env.COVERS.list({ prefix: R2_PREFIX, ...(cursor ? { cursor } : {}) });
    const stale = page.objects.map((o) => o.key).filter((k) => !wanted.has(k.replace(/\.[^./]+$/, '')));
    if (stale.length) await env.COVERS.delete(stale);
    gone += stale.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return gone ? [`swept ${gone} objects`] : [];
}

// ─── Answering a request ─────────────────────────────────────────────────────

// The moves of recently served views: a player asks for many ranges of one
// book, and a version's moves never change.
const MEMO_ENTRIES = 8, MEMO_BYTES = 8 * 1024 * 1024;
const movesMemo = new Map<string, Float64Array>();
const NO_MOVES = new Float64Array(0);

async function loadMoves(env: Env, audio: AudioFileRow, view: Mp4View): Promise<Float64Array | null> {
  if (!view.meta.moves) return NO_MOVES;
  const known = movesMemo.get(view.version);
  if (known) return known;
  const o = await env.COVERS.get(objectKey(audio.tenant_id, audio.id, view.version, 'moves'));
  if (!o) return null;
  const moves = new Float64Array(await o.arrayBuffer());
  if (moves.length !== view.meta.moves * 3) return null;
  if (moves.byteLength <= MEMO_BYTES) {
    movesMemo.set(view.version, moves);
    let bytes = 0;
    for (const m of movesMemo.values()) bytes += m.byteLength;
    for (const [k, m] of movesMemo) {
      if (movesMemo.size <= MEMO_ENTRIES && bytes <= MEMO_BYTES) break;
      movesMemo.delete(k); bytes -= m.byteLength;
    }
  }
  return moves;
}

const notFound = () => Response.json({ error: 'No such view' }, { status: 404 });

// 'whole' covers no Range, one we can't read, and several in one header.
function askedRange(header: string | null, size: number): 'whole' | 'beyond' | { a: number; b: number } {
  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return 'whole';
  if (!m[1]) {
    const n = Number(m[2]);
    return n === 0 ? 'beyond' : { a: Math.max(0, size - n), b: size - 1 };
  }
  const a = Number(m[1]);
  if (m[2] && Number(m[2]) < a) return 'whole';
  if (a >= size) return 'beyond';
  return { a, b: m[2] ? Math.min(size - 1, Number(m[2])) : size - 1 };
}

// `file` is the last part of the address, '<version>.m4a'. Every caller has
// already settled that this person may have this file.
export async function serveMp4View(
  env: Env, ctx: { waitUntil(p: Promise<unknown>): void }, req: Request,
  audio: AudioFileRow & JoinedView, folder: LibraryFolderRow, file: string,
): Promise<Response> {
  const view = usableView(audio, audio);
  if (!view || file !== `${view.version}.m4a`) return notFound();
  const { size, prefixLen, audioStart } = view.meta, etag = `"${view.version}"`;
  const headers: Record<string, string> = { 'Content-Type': 'audio/mp4', 'Accept-Ranges': 'bytes', ETag: etag };
  if (req.method === 'HEAD') return new Response(null, { headers: { ...headers, 'Content-Length': String(size) } });

  // A Range that goes with another version's ETag belongs to other bytes.
  const ifRange = req.headers.get('If-Range');
  const asked = ifRange !== null && ifRange !== etag ? 'whole' : askedRange(req.headers.get('Range'), size);
  if (asked === 'beyond') return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
  const { a, b } = asked === 'whole' ? { a: 0, b: size - 1 } : asked;

  // Everything that can go wrong is found out before our own headers go.
  const lost = async () => {
    await retireView(env, audio.id, view.version, 'the stored index was missing');
    return notFound();
  };
  let head: R2ObjectBody | null = null;
  if (a < prefixLen) {
    head = await env.COVERS.get(objectKey(audio.tenant_id, audio.id, view.version, 'head'), { range: { offset: a, length: Math.min(b + 1, prefixLen) - a } });
    if (!head || head.size !== prefixLen) { await head?.body.cancel().catch(() => undefined); return lost(); }
  }
  let tail: { body: ReadableStream; mover: Mover | null } | null = null;
  if (b >= prefixLen) {
    const ra = Math.max(a, prefixLen) - prefixLen, rb = b - prefixLen;
    const moves = await loadMoves(env, audio, view);
    if (!moves) { await head?.body.cancel().catch(() => undefined); return lost(); }
    const plan = planRead(moves, ra, rb);
    const got = await openOriginal(env, folder, audio, audioStart + plan.from, audioStart + plan.to, view.sourceSize);
    if (typeof got === 'string') {
      await head?.body.cancel().catch(() => undefined);
      console.warn(`[mp4] ${audio.id} not served: ${got}`);
      if (got === REPLACED) await retireView(env, audio.id, view.version, got);
      return Response.json({ error: 'The storage did not answer as expected' }, { status: 502 });
    }
    tail = { body: got.body!, mover: plan.hi > plan.lo ? new Mover(moves, plan, ra, rb) : null };
  }

  const { readable, writable } = new FixedLengthStream(b - a + 1);
  ctx.waitUntil(send(head, tail, writable));
  if (asked !== 'whole') headers['Content-Range'] = `bytes ${a}-${b}/${size}`;
  headers['Content-Length'] = String(b - a + 1);
  return new Response(readable, { status: asked === 'whole' ? 200 : 206, headers });
}

const REPLACED = 'the file on the storage is another size now';

// One Range read of the original: the response with exactly the range asked
// for, or why not. The storage's own address, never our proxy's, so this is
// the same for every backend.
async function openOriginal(env: Env, folder: LibraryFolderRow, audio: AudioFileRow, from: number, to: number, total: number): Promise<Response | string> {
  let res: Response;
  try {
    const link = await resolveProbeUrl(env, folder, audio);
    const headers = { ...link.headers, Range: `bytes=${from}-${to}` };
    try {
      res = await fetchWithHeaderTimeout(link.url, headers);
      if (res.status >= 500) {
        await res.body?.cancel().catch(() => undefined);
        throw new Error(`the storage answered ${res.status}`);
      }
    } catch {
      res = await fetchWithHeaderTimeout(link.url, headers);
    }
  } catch (e) {
    // Not the message: a fetch error can quote the link, which is a pass to the file.
    return `the storage read failed (${e instanceof Error ? e.name : 'error'})`;
  }
  const range = contentRange(res);
  if (res.status === 206 && range && range.from === from && range.to === to && range.total === total && res.body) return res;
  await res.body?.cancel().catch(() => undefined);
  if ((res.status === 206 || res.status === 416) && range && range.total !== total) return REPLACED;
  return res.status === 206 ? 'the storage answered with another range' : `the storage answered ${res.status}`;
}

// The body: the part in the prefix, then the original. A source that ends
// short leaves the fixed length unmet, which breaks the response off; the
// player sees that and asks again.
async function send(head: R2ObjectBody | null, tail: { body: ReadableStream; mover: Mover | null } | null, writable: WritableStream): Promise<void> {
  try {
    if (head) await head.body.pipeTo(writable, { preventClose: tail !== null });
    if (!tail) return;
    if (!tail.mover) return await tail.body.pipeTo(writable);
    const reader = tail.body.getReader({ mode: 'byob' }), writer = writable.getWriter();
    try {
      let buf = new ArrayBuffer(65536);
      for (;;) {
        const { value, done } = await reader.read(new Uint8Array(buf));
        if (done) break;
        // Each write is waited for: the pieces are views of `buf`.
        for (const piece of tail.mover.push(value)) await writer.write(piece);
        buf = value.buffer as ArrayBuffer;
      }
      await writer.close();
    } catch (e) {
      await reader.cancel().catch(() => undefined);
      await writer.abort(e).catch(() => undefined);
    }
  } catch (e) {
    // The listener went away, or a source broke off: nothing to answer any more.
    await tail?.body.cancel().catch(() => undefined);
    await writable.abort(e).catch(() => undefined);
  }
}
