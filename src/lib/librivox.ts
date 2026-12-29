import type { Env } from '../types';
import { itemDeleteStatements, listLibraries, loadItemBundles, type AudioFileRow, type LibraryItemRow } from '../db/library';
import { CHUNK_SIZE, chunkKey, tryServeByteRange, warmByteChunk } from '../storage/byte-cache';
import { headFromRow, streamRemoteAudio } from '../storage/resolve';
import type { LibraryFolderRow } from '../db/library';
import { EPISODE_AUDIO_UA } from './podcast-shapes';
import { coverOf, peopleOf, type LibrivoxPerson, type LibrivoxResult } from './librivox-catalogue';

// LibriVox: free public-domain audiobooks, held at archive.org. Searching asks
// archive.org; opening a result stores it as an ordinary book whose files are
// archive.org addresses, so progress, chapters, offline copies and every ABS
// app work as with any other. See docs/LIBRIVOX.md.
//
// The chapter MP3s are used and not the M4B: archive.org's own record gives
// each one's title, length and exact size, so nothing has to be read to store
// a book, and a player needs no multi-megabyte index before the first sound.

export const LIBRIVOX = 'librivox';
export const hiddenLibraryId = (tenantId: string): string => `lvx-${tenantId}`;
export const librivoxFolderId = (tenantId: string): string => `lvxf-${tenantId}`;
export const isLibrivox = (folder: { provider?: string | null }): boolean => folder.provider === LIBRIVOX;

export class LibrivoxError extends Error {
  constructor(public status: 400 | 404 | 502, message: string) { super(message); }
}

async function ask<T>(url: string, ttl: number): Promise<T> {
  const key = new Request(`https://librivox.internal/${encodeURIComponent(url)}`);
  const hit = await caches.default.match(key);
  if (hit) return hit.json<T>();
  let text: string;
  try {
    const r = await fetch(url, { headers: { 'User-Agent': EPISODE_AUDIO_UA }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error(`status ${r.status}`);
    text = await r.text();
    JSON.parse(text);       // it answers some errors as a page, with a 200
  } catch (e) {
    console.warn(`[librivox] archive.org: ${(e as Error).message}`);
    throw new LibrivoxError(502, 'archive.org, where LibriVox keeps its books, is not answering. Try again in a minute.');
  }
  await caches.default.put(key, new Response(text, { headers: { 'Cache-Control': `max-age=${ttl}` } }));
  return JSON.parse(text) as T;
}

const first = (v: unknown): string => String((Array.isArray(v) ? v[0] : v) ?? '').trim();
const all = (v: unknown): string => (Array.isArray(v) ? v : [v]).map((x) => String(x ?? '').trim()).filter(Boolean).join(', ');

// '1487.39', '24:47' or '10:17:59' (once '16:31.09') in seconds.
export function seconds(v: unknown): number {
  const s = String(v ?? '').trim();
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(/[:.]/).map(Number);
  return parts.length >= 2 && parts.length <= 3 && parts.every(Number.isFinite) ? parts.reduce((a, b) => a * 60 + b, 0) : 0;
}

export function languageName(v: unknown): string {
  const s = first(v);
  if (!/^[a-z]{2,3}$/i.test(s)) return s;
  // archive.org uses the older three-letter codes for some.
  const code = ({ fre: 'fr', ger: 'de', dut: 'nl', chi: 'zh', gre: 'el', cze: 'cs' } as Record<string, string>)[s.toLowerCase()] ?? s.toLowerCase();
  try { return new Intl.DisplayNames(['en'], { type: 'language' }).of(code) ?? s; } catch { return s; }
}

// archive.org's own search: for what LibriVox's catalogue doesn't have, and
// until it has been read the first time (librivox-catalogue.ts).
// Every word has to be in the title or the author; the last may be unfinished.
export function searchQuery(q: string): string | null {
  const words = q.toLowerCase().normalize('NFC').split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 10);
  const real = words.filter((w) => w.length > 1 && !['the', 'of', 'and', 'an', 'to', 'in', 'by', 'or', 'not'].includes(w));
  const use = real.length ? real : words;
  if (!use.length) return null;
  const has = (w: string) => `title:(${w}) OR creator:(${w})`;
  return ['collection:librivoxaudio', ...use.map((w, i) => `(${has(w)}${i === use.length - 1 && w.length > 2 ? ` OR ${has(w + '*')}` : ''})`)].join(' AND ');
}

export async function searchArchive(q: string): Promise<LibrivoxResult[]> {
  const query = searchQuery(q);
  if (!query) return [];
  const u = new URL('https://archive.org/advancedsearch.php');
  u.searchParams.set('q', query);
  for (const f of ['identifier', 'title', 'creator', 'language', 'runtime']) u.searchParams.append('fl[]', f);
  u.searchParams.append('sort[]', 'downloads desc');
  u.searchParams.set('rows', '40');
  u.searchParams.set('output', 'json');
  const d = await ask<{ response?: { docs?: Record<string, unknown>[] } }>(u.toString(), 86_400);
  // No running time: a collection of cover pictures, or of other files.
  return (d.response?.docs ?? []).filter((x) => seconds(x['runtime']) > 0).map((x) => ({
    identifier: first(x['identifier']), title: first(x['title']) || 'Untitled', author: all(x['creator']), reader: '',
    language: languageName(x['language']), duration: seconds(x['runtime']),
    cover: coverOf(first(x['identifier'])),
  }));
}

type IaFile = { name: string; format?: string; size?: string; length?: string; title?: string; track?: string };
type IaRecord = { metadata?: Record<string, unknown>; files?: IaFile[] };
export type Recording = {
  title: string; author: string; narrator: string; description: string; language: string; year: number | null; cover: string;
  files: { name: string; title: string; seconds: number; bytes: number }[];
};

const plain = (html: string): string => html
  .replace(/<br\s*\/?>|<\/p>/gi, '\n').replace(/<[^>]+>/g, '')
  .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');

export function readRecord(rec: IaRecord): Recording | null {
  const m = rec.metadata ?? {}, files = rec.files ?? [];
  const inLibrivox = (Array.isArray(m['collection']) ? m['collection'] : [m['collection']]).includes('librivoxaudio');
  if (!inLibrivox) return null;
  const mp3 = ['64Kbps MP3', '128Kbps MP3', 'VBR MP3'].map((f) => files.filter((x) => x.format === f)).find((l) => l.length);
  if (!mp3) return null;
  // The same chapter in another quality sometimes has the exact length.
  const stem = (n: string) => n.replace(/(_(64|128)kb)?\.mp3$/i, '');
  const exact = new Map(files.filter((f) => /^\d+\.\d+$/.test(f.length ?? '')).map((f) => [stem(f.name), Number(f.length)]));
  const track = (f: IaFile) => parseInt(f.track ?? '', 10);
  const numbered = mp3.every((f) => track(f) > 0) && new Set(mp3.map(track)).size === mp3.length;
  const sorted = [...mp3].sort((a, b) => (numbered ? track(a) - track(b) : 0) || a.name.localeCompare(b.name, 'en', { numeric: true }));
  const chapters = sorted.map((f, i) => {
    const t = (f.title ?? '').trim().replace(/^\d+\s*[-–:.]\s+(?=\S)/, '');
    return { name: f.name, title: t && !/^\S*_\S*$/.test(t) ? t : `Chapter ${i + 1}`, seconds: exact.get(stem(f.name)) ?? seconds(f.length), bytes: Number(f.size) || 0 };
  });
  if (chapters.some((f) => !f.seconds || !f.bytes)) return null;

  const text = plain((Array.isArray(m['description']) ? m['description'] : [m['description']]).map((x) => String(x ?? '')).join('\n'));
  const reader = /\bRead(?: in [\p{L} ]+?)? by (?:the )?([^\n]{2,80}?)(?=\.?\s*(?:\n|$)|\. )/u.exec(text)?.[1]?.trim();
  const description = text.split(/\n|(?<=\.)\s+(?=For (?:further|more) )/).map((l) => l.trim())
    .filter((l) => l && !/^(For (further|more) |Read (in [\p{L} ]+ )?by |M4B Audiobook|Download M4B)/iu.test(l)).join('\n');
  const pics = files.filter((f) => /^(JPEG|Item Image)$/.test(f.format ?? '') && !/thumb/i.test(f.name) && Number(f.size) < 3_000_000);
  const pic = pics.find((f) => f.format === 'Item Image') ?? pics.sort((a, b) => Number(b.size) - Number(a.size))[0];
  const id = first(m['identifier']);
  const year = parseInt(first(m['date']) || first(m['year']), 10);
  return {
    title: first(m['title']) || 'Untitled', author: all(m['creator']) || 'Unknown',
    narrator: reader && !/^librivox volunteers$/i.test(reader) ? reader : 'LibriVox volunteers',
    description, language: languageName(m['language']), year: year > 1900 ? year : null,
    cover: pic ? fileUrl(id, pic.name) : coverOf(id),
    files: chapters,
  };
}
const fileUrl = (id: string, name: string): string => `https://archive.org/download/${encodeURIComponent(id)}/${name.split('/').map(encodeURIComponent).join('/')}`;
const sortKey = (t: string): string => t.replace(/^(the|a|an)\s+/i, '');
const ino = (): string => String(crypto.getRandomValues(new Uint32Array(1))[0]);

// The stored book for a recording, storing it (hidden) the first time.
export async function openLibrivox(env: Env, tenantId: string, identifier: string): Promise<string> {
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,150}$/.test(identifier)) throw new LibrivoxError(400, 'That is not a LibriVox recording');
  const have = () => env.DB.prepare('SELECT id FROM library_items WHERE folder_id = ? AND rel_path = ?')
    .bind(librivoxFolderId(tenantId), `librivox/${identifier}`).first<{ id: string }>();
  const old = await have();
  if (old) {
    await env.DB.prepare('UPDATE librivox_books SET touched_at = ? WHERE library_item_id = ?').bind(Date.now(), old.id).run();
    return old.id;
  }
  const rec = readRecord(await ask<IaRecord>(`https://archive.org/metadata/${identifier}`, 3600));
  if (!rec) throw new LibrivoxError(404, 'This recording has no chapters that can be played');
  // The catalogue knows who read it; the page's text only sometimes says.
  const readers = (await peopleOf(env, identifier)).readers;
  if (readers.length) rec.narrator = readers.map((r) => r.name).join(', ');

  const now = Date.now(), lib = hiddenLibraryId(tenantId), folder = librivoxFolderId(tenantId), id = `lv-${crypto.randomUUID().slice(0, 13)}`;
  let at = 0;
  const chapters = rec.files.map((f, i) => {
    const s = env.DB.prepare('INSERT INTO chapters (library_item_id, chapter_index, title, start_seconds, end_seconds) VALUES (?, ?, ?, ?, ?)')
      .bind(id, i, f.title, at, at + f.seconds);
    at += f.seconds;
    return s;
  });
  try {
    await env.DB.batch([
      env.DB.prepare(`INSERT OR IGNORE INTO libraries (id, tenant_id, name, display_order, media_type, provider, created_at, updated_at) VALUES (?, ?, 'LibriVox', 9999, 'book', '${LIBRIVOX}', ?, ?)`)
        .bind(lib, tenantId, now, now),
      env.DB.prepare(`INSERT OR IGNORE INTO library_folders (id, library_id, tenant_id, filedn_base_url, provider, added_at) VALUES (?, ?, ?, 'https://archive.org/download/', '${LIBRIVOX}', ?)`)
        .bind(folder, lib, tenantId, now),
      env.DB.prepare(`INSERT INTO library_items (id, library_id, folder_id, tenant_id, ino, rel_path, is_file, media_type, is_missing, is_invalid, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, 0, 'book', 0, 0, ?, ?)`).bind(id, lib, folder, tenantId, ino(), `librivox/${identifier}`, now, now),
      env.DB.prepare(`INSERT INTO book_metadata (library_item_id, tenant_id, title, title_ignore_prefix, author_name, narrator_name, description, language, publish_year, publisher, cover_url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'LibriVox', ?)`).bind(id, tenantId, rec.title, sortKey(rec.title), rec.author, rec.narrator, rec.description || null, rec.language || null, rec.year, rec.cover),
      ...rec.files.map((f, i) => env.DB.prepare(`INSERT INTO audio_files (id, library_item_id, tenant_id, index_no, filedn_url, ino, duration_seconds, size_bytes, mime_type, format, codec, added_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'audio/mpeg', 'mp3', 'mp3', ?)`).bind(`af-${crypto.randomUUID().slice(0, 13)}`, id, tenantId, i + 1, fileUrl(identifier, f.name), ino(), f.seconds, f.bytes, now)),
      ...chapters,
      env.DB.prepare('INSERT INTO librivox_books (library_item_id, tenant_id, identifier, touched_at) VALUES (?, ?, ?, ?)').bind(id, tenantId, identifier, now),
    ]);
  } catch (e) {
    // Two people (or two taps) at once: the folder and path are unique.
    const other = /UNIQUE/i.test((e as Error).message) ? await have() : null;
    if (!other) throw e;
    return other.id;
  }
  return id;
}

// Into a library of the household's, or back out of it. A book somebody has
// started stays under their Continue Listening either way.
export async function keepLibrivox(env: Env, tenantId: string, itemId: string, libraryId: string | null): Promise<string> {
  const row = await env.DB.prepare('SELECT library_item_id FROM librivox_books WHERE library_item_id = ? AND tenant_id = ?').bind(itemId, tenantId).first();
  if (!row) throw new LibrivoxError(404, 'Not a LibriVox book');
  const books = (await listLibraries(env, tenantId)).filter((l) => l.media_type === 'book');
  const to = libraryId === null ? hiddenLibraryId(tenantId) : (books.find((l) => l.id === libraryId) ?? books[0])?.id;
  if (!to) throw new LibrivoxError(400, 'There is no audiobook library to add it to');
  const now = Date.now();
  await env.DB.batch([
    // Added now, so that it leads Recently Added.
    env.DB.prepare('UPDATE library_items SET library_id = ?, created_at = ?, updated_at = ? WHERE id = ? AND tenant_id = ?').bind(to, now, now, itemId, tenantId),
    env.DB.prepare('UPDATE librivox_books SET kept_at = ?, touched_at = ? WHERE library_item_id = ?').bind(libraryId === null ? null : now, now, itemId),
  ]);
  return to;
}

export type LibrivoxInfo = { identifier: string; kept: boolean; pageUrl: string; authors: LibrivoxPerson[]; readers: LibrivoxPerson[] };
export async function librivoxInfo(env: Env, itemId: string): Promise<LibrivoxInfo | null> {
  const r = await env.DB.prepare('SELECT identifier, kept_at FROM librivox_books WHERE library_item_id = ?').bind(itemId).first<{ identifier: string; kept_at: number | null }>();
  return r && { identifier: r.identifier, kept: r.kept_at !== null, pageUrl: `https://archive.org/details/${r.identifier}`, ...await peopleOf(env, r.identifier) };
}

// Books the caller has started and nobody added to a library: they join
// Continue Listening of the household's first audiobook library.
export async function startedNotKept(env: Env, tenantId: string, userId: string, libraryId: string) {
  const r = await env.DB.prepare(
    `SELECT li.* FROM media_progress mp JOIN library_items li ON li.id = mp.library_item_id
      WHERE mp.user_id = ? AND li.library_id = ? AND mp.progress > 0 AND mp.is_finished = 0 AND mp.hide_from_continue_listening = 0`,
  ).bind(userId, hiddenLibraryId(tenantId)).all<LibraryItemRow>();
  if (!r.results.length) return [];
  const home = (await listLibraries(env, tenantId)).find((l) => l.media_type === 'book');
  return home?.id === libraryId ? loadItemBundles(env, r.results, tenantId) : [];
}

// ── Playing ──
// Through the Worker and never a redirect: every answer in one iPhone media
// load must share a CORS status. archive.org takes one to three seconds per
// request, and an iPhone starting part-way through an MP3 makes dozens, so
// what is asked for is copied to R2 in 4 MB pieces as for pCloud, and the
// next chapter's beginning is fetched while this one plays. pruneLibrivox
// clears the pieces of a book left alone.
export async function streamLibrivox(env: Env, ctx: ExecutionContext, folder: LibraryFolderRow, audio: AudioFileRow, req: Request): Promise<Response> {
  const head = headFromRow(audio, req);
  if (head) return head;
  const range = req.headers.get('Range');
  const start = Number(/^bytes=(\d+)-/.exec(range ?? '')?.[1] ?? 0);
  if (start >= audio.size_bytes - 2 * CHUNK_SIZE) ctx.waitUntil(warmNext(env, folder, audio));
  const hit = await tryServeByteRange(env, folder, audio, range).catch(() => null);
  if (hit) return hit;
  if (range) {
    ctx.waitUntil(env.DB.prepare('UPDATE librivox_books SET cached = 1 WHERE library_item_id = ? AND cached = 0').bind(audio.library_item_id).run().catch(() => undefined));
    ctx.waitUntil(warmByteChunk(env, folder, audio, start));
    ctx.waitUntil(warmByteChunk(env, folder, audio, start + CHUNK_SIZE));
  }
  return streamRemoteAudio(audio, req);
}
async function warmNext(env: Env, folder: LibraryFolderRow, audio: AudioFileRow): Promise<void> {
  const next = await env.DB.prepare('SELECT * FROM audio_files WHERE library_item_id = ? AND index_no = ? AND tenant_id = ?')
    .bind(audio.library_item_id, audio.index_no + 1, audio.tenant_id).first<AudioFileRow>();
  if (next) await warmByteChunk(env, folder, next, 0);
}
// On /play: the chapter it will start in, from its beginning and from the place.
export async function warmLibrivox(env: Env, folder: LibraryFolderRow, files: AudioFileRow[], at: number): Promise<void> {
  if (!files[0]) return;
  await env.DB.prepare('UPDATE librivox_books SET touched_at = ?, cached = 1 WHERE library_item_id = ?').bind(Date.now(), files[0].library_item_id).run();
  let left = at, i = 0;
  while (i < files.length - 1 && left >= files[i]!.duration_seconds) left -= files[i++]!.duration_seconds;
  const f = files[i]!, byte = Math.floor((left / (f.duration_seconds || 1)) * f.size_bytes);
  await Promise.all([warmByteChunk(env, folder, f, 0), ...(byte >= CHUNK_SIZE ? [warmByteChunk(env, folder, f, byte)] : [])]);
}

// ── Clearing out (cron) ──
// After 30 days without being opened or listened to: the copied pieces go,
// and with them a book that was only looked at. A book anybody started, kept
// or put on a playlist stays, and streams from archive.org again.
const KEEP_MS = 30 * 24 * 60 * 60 * 1000;
export async function pruneLibrivox(env: Env, now = Date.now()): Promise<string[]> {
  const stale = await env.DB.prepare(
    `SELECT b.library_item_id AS id, b.cached,
            b.kept_at IS NOT NULL OR EXISTS (SELECT 1 FROM media_progress p WHERE p.library_item_id = b.library_item_id)
              OR EXISTS (SELECT 1 FROM playlist_items i WHERE i.library_item_id = b.library_item_id)
              OR EXISTS (SELECT 1 FROM bookmarks m WHERE m.library_item_id = b.library_item_id) AS used
       FROM librivox_books b
      WHERE b.touched_at < ? AND NOT EXISTS (SELECT 1 FROM media_progress p WHERE p.library_item_id = b.library_item_id AND p.last_update >= ?)
        AND (b.cached = 1 OR used = 0) LIMIT 3`,
  ).bind(now - KEEP_MS, now - KEEP_MS).all<{ id: string; cached: number; used: number }>();
  const log: string[] = [];
  for (const b of stale.results) {
    if (b.cached) {
      const files = await env.DB.prepare('SELECT id, tenant_id, size_bytes FROM audio_files WHERE library_item_id = ?').bind(b.id).all<{ id: string; tenant_id: string; size_bytes: number }>();
      const keys = files.results.flatMap((f) => Array.from({ length: Math.ceil(f.size_bytes / CHUNK_SIZE) }, (_, i) => chunkKey(f.tenant_id, f.id, i)));
      for (let i = 0; i < keys.length; i += 1000) await env.COVERS.delete(keys.slice(i, i + 1000));
      await env.DB.prepare('UPDATE librivox_books SET cached = 0 WHERE library_item_id = ?').bind(b.id).run();
    }
    if (!b.used) {
      await env.DB.batch(itemDeleteStatements(env, b.id));
      await env.COVERS.delete(`covers/${b.id}`);
    }
    log.push(`${b.id}: ${b.used ? 'copied audio cleared' : 'only looked at, removed'}`);
  }
  return log;
}
