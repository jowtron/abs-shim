import type { Env } from '../types';
import { ABS_LIBRARY_SQL, absFolderSql, LISTED_LIBRARY_SQL, MUSIC } from '../lib/library-kind';
import { getEpisodeForFile, type EpisodeRow } from './podcasts';
import { episodeExt, episodeMime } from '../lib/podcast-shapes';
import { findHoldForFile, type HoldRow } from '../lib/episode-holds';
import { loadMp4Views, MP4_VIEW_COLUMNS, MP4_VIEW_JOIN, type JoinedView, type Mp4View } from './mp4-views';

export type LibraryRow = {
  id: string;
  name: string;
  display_order: number;
  media_type: string;
  icon: string;
  provider: string;
  settings: string;
  created_at: number;
  updated_at: number;
  // Owning tenant — denormalized in migration 0004. Present on every row
  // post-backfill; treated as required.
  tenant_id: string;
};

export type LibraryFolderRow = {
  id: string;
  library_id: string;
  filedn_base_url: string;
  added_at: number;
  // Added in migration 0002 — defaults make existing rows behave like the
  // public_url provider with the legacy filedn_base_url.
  provider?: string;
  config_json?: string;
  profile_id?: string | null;
  tenant_id: string; // migration 0004
};

export type LibraryItemRow = {
  id: string;
  library_id: string;
  folder_id: string;
  ino: string | null;
  rel_path: string;
  is_file: number;
  media_type: string;
  is_missing: number;
  is_invalid: number;
  created_at: number;
  updated_at: number;
  tenant_id: string; // migration 0004
};

export type BookMetadataRow = {
  library_item_id: string;
  tenant_id: string; // migration 0004
  title: string | null;
  title_ignore_prefix: string | null;
  subtitle: string | null;
  author_name: string | null;
  narrator_name: string | null;
  series_name: string | null;
  series_sequence: string | null;
  description: string | null;
  isbn: string | null;
  asin: string | null;
  language: string | null;
  publish_year: number | null;
  publisher: string | null;
  genres: string;
  tags: string;
  explicit: number;
  abridged: number;
  cover_url: string | null;
};

export type AudioFileRow = {
  id: string;
  library_item_id: string;
  tenant_id: string; // migration 0004
  index_no: number;
  filedn_url: string;
  ino: string | null;
  duration_seconds: number;
  size_bytes: number;
  mime_type: string | null;
  format: string | null;
  codec: string | null;
  bitrate: number | null;
  sample_rate: number | null;
  channels: number | null;
  added_at: number;
  // Added in migration 0002. NULL for legacy rows (which carry an absolute
  // filedn_url instead) — see src/storage/resolve.ts.
  rel_path?: string | null;
  provider_file_id?: string | null;
  // Added in migration 0003. Absolute byte offset + total size of the m4b's
  // moov atom in the source file. NULL for rows scanned before 0003 (or for
  // non-m4b files); the streaming route backfills on first /play.
  moov_offset?: number | null;
  moov_size?: number | null;
};

export type ChapterRow = {
  library_item_id: string;
  chapter_index: number;
  title: string;
  start_seconds: number;
  end_seconds: number;
};

// Every helper below takes the caller's tenantId and filters on the
// denormalized tenant_id column. The get-by-id helpers are the security
// boundary: a row outside the caller's tenant returns null → the route's
// existing 404 path, which is exactly the cross-tenant isolation we want,
// with no change to the response wire shape. getChapters is the only
// exception: chapters carry no tenant_id, but they're only ever fetched for
// an item that the caller already tenant-verified (via getItem/buildItemBundle).
//
// The library and folder getters also leave out music libraries (null, or not
// in the list): see src/lib/library-kind.ts. What /admin and the music Worker
// need of those has its own functions, below, with music in the name.

export async function listLibraries(env: Env, tenantId: string): Promise<LibraryRow[]> {
  const r = await env.DB.prepare(
    `SELECT * FROM libraries WHERE tenant_id = ? AND ${LISTED_LIBRARY_SQL} ORDER BY display_order ASC, created_at ASC`,
  ).bind(tenantId).all<LibraryRow>();
  return r.results;
}

export async function getLibrary(env: Env, id: string, tenantId: string): Promise<LibraryRow | null> {
  return env.DB.prepare(`SELECT * FROM libraries WHERE id = ? AND tenant_id = ? AND ${ABS_LIBRARY_SQL}`).bind(id, tenantId).first<LibraryRow>();
}

export async function listFolders(env: Env, libraryId: string, tenantId: string): Promise<LibraryFolderRow[]> {
  const r = await env.DB.prepare(
    `SELECT * FROM library_folders WHERE library_id = ? AND tenant_id = ? AND ${absFolderSql()} ORDER BY added_at ASC`,
  ).bind(libraryId, tenantId).all<LibraryFolderRow>();
  return r.results;
}

export async function getFolderById(env: Env, id: string, tenantId: string): Promise<LibraryFolderRow | null> {
  return env.DB.prepare(`SELECT * FROM library_folders WHERE id = ? AND tenant_id = ? AND ${absFolderSql()}`).bind(id, tenantId).first<LibraryFolderRow>();
}

// ── Music libraries: /admin's Music card and src/music-bridge.ts only ──

export async function listMusicLibraries(env: Env, tenantId: string): Promise<LibraryRow[]> {
  return (await env.DB.prepare(
    `SELECT * FROM libraries WHERE tenant_id = ? AND media_type = '${MUSIC}' ORDER BY display_order ASC, created_at ASC`,
  ).bind(tenantId).all<LibraryRow>()).results;
}

export type MusicFolderRow = LibraryFolderRow & { provider: string; library_name: string; display_order: number };
const MUSIC_FOLDERS = `SELECT lf.*, l.name AS library_name, l.display_order
  FROM library_folders lf JOIN libraries l ON l.id = lf.library_id AND l.tenant_id = lf.tenant_id AND l.media_type = '${MUSIC}'`;

export async function listMusicFolderRows(env: Env, tenantId: string): Promise<MusicFolderRow[]> {
  return (await env.DB.prepare(`${MUSIC_FOLDERS} WHERE lf.tenant_id = ? ORDER BY l.display_order, l.created_at, lf.added_at`)
    .bind(tenantId).all<MusicFolderRow>()).results;
}

export async function getMusicFolderRow(env: Env, id: string, tenantId: string): Promise<MusicFolderRow | null> {
  return env.DB.prepare(`${MUSIC_FOLDERS} WHERE lf.id = ? AND lf.tenant_id = ?`).bind(id, tenantId).first<MusicFolderRow>();
}

// Storage of any library that can be written to, for the music Worker's radio
// recordings (src/music-bridge.ts). In the order one is picked where nobody
// chose: as deliveryFolder (src/lib/audible-delivery.ts), pCloud first, then
// S3, then WebDAV, the oldest first within each. A pCloud folder whose
// connection was removed can't be written to and isn't here.
export type WritableFolderRow = LibraryFolderRow & { provider: string; library_name: string; media_type: string };
const WRITABLE_FOLDERS = `SELECT lf.*, l.name AS library_name, l.media_type
  FROM library_folders lf JOIN libraries l ON l.id = lf.library_id AND l.tenant_id = lf.tenant_id AND l.provider <> 'librivox'
  WHERE lf.tenant_id = ? AND (lf.provider IN ('s3', 'webdav') OR (lf.provider = 'pcloud_oauth'
    AND EXISTS (SELECT 1 FROM oauth_profiles p WHERE p.id = lf.profile_id AND p.tenant_id = lf.tenant_id)))`;

export async function listWritableFolderRows(env: Env, tenantId: string): Promise<WritableFolderRow[]> {
  return (await env.DB.prepare(`${WRITABLE_FOLDERS} ORDER BY CASE lf.provider WHEN 'pcloud_oauth' THEN 0 WHEN 's3' THEN 1 ELSE 2 END, lf.added_at, lf.id`)
    .bind(tenantId).all<WritableFolderRow>()).results;
}

export async function getWritableFolderRow(env: Env, id: string, tenantId: string): Promise<WritableFolderRow | null> {
  return env.DB.prepare(`${WRITABLE_FOLDERS} AND lf.id = ?`).bind(tenantId, id).first<WritableFolderRow>();
}

// Attaching storage is the same for every kind of library, so its routes ask
// for any of them.
export async function getLibraryOfAnyKind(env: Env, id: string, tenantId: string): Promise<LibraryRow | null> {
  return env.DB.prepare('SELECT * FROM libraries WHERE id = ? AND tenant_id = ?').bind(id, tenantId).first<LibraryRow>();
}

// Unscoped folder lookup — ONLY for the HMAC-signed /public/proxy route, where
// authorization comes from the signature (minted for that specific folder),
// not from a user's tenant context. Do not use elsewhere.
export async function getFolderByIdUnscoped(env: Env, id: string): Promise<LibraryFolderRow | null> {
  return env.DB.prepare(`SELECT * FROM library_folders WHERE id = ? AND ${absFolderSql()}`).bind(id).first<LibraryFolderRow>();
}

// `issuesOnly` is ABS's `filter=issues` (items flagged missing or invalid).
// Absorb lists those as "missing or invalid items"; before the filter was
// honoured every book in the library came back and was shown as broken.
// `view` narrows to a library view's books (src/db/library-views.ts):
// pass scope.filter('') for this unaliased table.
export type ItemFilter = { sql: string; binds: string[] };

export async function listItemsByLibrary(env: Env, libraryId: string, tenantId: string, opts: { limit?: number; offset?: number; issuesOnly?: boolean; view?: ItemFilter } = {}): Promise<LibraryItemRow[]> {
  const limit = opts.limit ?? 0;
  const offset = opts.offset ?? 0;
  const where = 'library_id = ? AND tenant_id = ?' + (opts.issuesOnly ? ' AND (is_missing = 1 OR is_invalid = 1)' : '') + (opts.view?.sql ?? '');
  const vb = opts.view?.binds ?? [];
  const sql = limit > 0
    ? `SELECT * FROM library_items WHERE ${where} ORDER BY created_at ASC LIMIT ? OFFSET ?`
    : `SELECT * FROM library_items WHERE ${where} ORDER BY created_at ASC`;
  const stmt = limit > 0
    ? env.DB.prepare(sql).bind(libraryId, tenantId, ...vb, limit, offset)
    : env.DB.prepare(sql).bind(libraryId, tenantId, ...vb);
  const r = await stmt.all<LibraryItemRow>();
  return r.results;
}

export async function countItemsByLibrary(env: Env, libraryId: string, tenantId: string, opts: { issuesOnly?: boolean; view?: ItemFilter } = {}): Promise<number> {
  const where = 'library_id = ? AND tenant_id = ?' + (opts.issuesOnly ? ' AND (is_missing = 1 OR is_invalid = 1)' : '') + (opts.view?.sql ?? '');
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM library_items WHERE ${where}`).bind(libraryId, tenantId, ...(opts.view?.binds ?? [])).first<{ n: number }>();
  return r?.n ?? 0;
}

export async function getItem(env: Env, id: string, tenantId: string): Promise<LibraryItemRow | null> {
  return env.DB.prepare('SELECT * FROM library_items WHERE id = ? AND tenant_id = ?').bind(id, tenantId).first<LibraryItemRow>();
}

// Every row an item owns, book or show, as one batch's statements: the
// admin delete route and prunePreviews (src/lib/podcasts.ts) both run it.
// Deletes nothing in storage, nor the R2 cover (covers/<id>).
export function itemDeleteStatements(env: Env, itemId: string): D1PreparedStatement[] {
  return [
    env.DB.prepare('DELETE FROM chapters WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM audio_files WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM book_metadata WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM media_progress WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM bookmarks WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM listening_sessions WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM playlist_items WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM podcast_episodes WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM podcasts WHERE library_item_id = ?').bind(itemId),
    // Everyone's follows and hidden episodes of a deleted show (the
    // library_items cascade would take them too; said here like the rest).
    env.DB.prepare('DELETE FROM podcast_follows WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM podcast_listener_settings WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM podcast_episode_hidden WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM archive_requests WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM video_progress WHERE library_item_id = ?').bind(itemId),
    // Held copies' rows; their R2 objects go first (deleteItemHeldObjects).
    env.DB.prepare('DELETE FROM episode_holds WHERE library_item_id = ?').bind(itemId),
    env.DB.prepare('DELETE FROM library_items WHERE id = ?').bind(itemId),
  ];
}

export async function getBookMetadata(env: Env, itemId: string, tenantId: string): Promise<BookMetadataRow | null> {
  return env.DB.prepare(
    'SELECT * FROM book_metadata WHERE library_item_id = ? AND tenant_id = ?',
  ).bind(itemId, tenantId).first<BookMetadataRow>();
}

export async function getAudioFiles(env: Env, itemId: string, tenantId: string): Promise<AudioFileRow[]> {
  const r = await env.DB.prepare(
    'SELECT * FROM audio_files WHERE library_item_id = ? AND tenant_id = ? ORDER BY index_no ASC',
  ).bind(itemId, tenantId).all<AudioFileRow>();
  return r.results;
}

// Unscoped — see note above; chapters carry no tenant_id and are only fetched
// for an already tenant-verified item.
export async function getChapters(env: Env, itemId: string): Promise<ChapterRow[]> {
  const r = await env.DB.prepare(
    'SELECT * FROM chapters WHERE library_item_id = ? ORDER BY chapter_index ASC',
  ).bind(itemId).all<ChapterRow>();
  return r.results;
}

// `view`: scope.filter('li.').
export async function listAllBookMetadata(env: Env, libraryId: string, tenantId: string, view?: ItemFilter): Promise<BookMetadataRow[]> {
  const r = await env.DB.prepare(
    `SELECT bm.* FROM book_metadata bm
     JOIN library_items li ON li.id = bm.library_item_id
     WHERE li.library_id = ? AND bm.tenant_id = ?${view?.sql ?? ''}`,
  ).bind(libraryId, tenantId, ...(view?.binds ?? [])).all<BookMetadataRow>();
  return r.results;
}

export type StreamingTarget = { audio: AudioFileRow; folder: LibraryFolderRow; episode?: EpisodeRow; hold?: HoldRow };

// Slim resolver for the /file/:fileId streaming route. Loads only the
// audio_files row and the library_folders row we need to stream — skips the
// book_metadata + chapters + libraryitem-shape work that buildItemBundle does
// (which the streaming path never reads). Two D1 round-trips instead of five,
// plus matches the existing fileId lookup semantics (try `ino` first, then
// `index_no`, fall back to the first audio file for unknown identifiers).
export async function getStreamingTarget(
  env: Env,
  itemId: string,
  fileId: string,
  tenantId: string,
): Promise<StreamingTarget | null> {
  // Tenant filter is a single extra predicate on the existing index — NOT a
  // JOIN — to keep this Range hot path cheap (see migration 0004 rationale).
  const item = await env.DB.prepare(
    'SELECT folder_id, media_type FROM library_items WHERE id = ? AND tenant_id = ? LIMIT 1',
  ).bind(itemId, tenantId).first<{ folder_id: string; media_type: string }>();
  if (!item) return null;

  // A podcast's audio is its episodes (migration 0016), addressed by the
  // episode's ino. No fall-back-to-the-first-file here: playing the wrong
  // episode is worse than a 404.
  if (item.media_type === 'podcast') {
    const [episode, folder, hold] = await Promise.all([
      getEpisodeForFile(env, itemId, fileId, tenantId),
      env.DB.prepare('SELECT * FROM library_folders WHERE id = ? AND tenant_id = ? LIMIT 1')
        .bind(item.folder_id, tenantId).first<LibraryFolderRow>(),
      // A held copy (src/lib/episode-holds.ts), looked up beside the episode
      // so the Range hot path gains no round trip.
      findHoldForFile(env, itemId, fileId).catch(() => null),
    ]);
    if (!episode || !folder) return null;
    const audio = episodeAudioRow(episode);
    // Only while the episode isn't archived: an archive plays from pCloud.
    if (hold && hold.episode_id === episode.id && !audio.rel_path) {
      return { audio: { ...audio, size_bytes: hold.size_bytes }, folder, episode, hold };
    }
    return { audio, folder, episode };
  }

  const numericFid = Number(fileId);
  const numericLookup = Number.isFinite(numericFid) ? numericFid : -1;

  // Lookup audio file (by ino preferred, then index_no) and folder in parallel.
  let [audio, folder] = await Promise.all([
    env.DB.prepare(
      `SELECT * FROM audio_files
       WHERE library_item_id = ? AND tenant_id = ? AND (ino = ? OR index_no = ?)
       ORDER BY (ino = ?) DESC LIMIT 1`,
    ).bind(itemId, tenantId, fileId, numericLookup, fileId).first<AudioFileRow>(),
    env.DB.prepare(
      'SELECT * FROM library_folders WHERE id = ? AND tenant_id = ? LIMIT 1',
    ).bind(item.folder_id, tenantId).first<LibraryFolderRow>(),
  ]);

  // Preserve the existing route's "fall back to first audio file" behavior for
  // clients that pass an unknown ino/index_no — costs one extra query, only on
  // miss, which should be effectively never in practice.
  if (!audio) {
    audio = await env.DB.prepare(
      'SELECT * FROM audio_files WHERE library_item_id = ? AND tenant_id = ? ORDER BY index_no ASC LIMIT 1',
    ).bind(itemId, tenantId).first<AudioFileRow>();
  }

  if (!audio || !folder) return null;
  return { audio, folder };
}

// The same for a file's MP4 view (docs/OPUS_MP4.md): books only, with the view
// joined to the audio row. Two differences from getStreamingTarget: an unknown
// fileId is nothing rather than the first file (that file's own version in the
// address would otherwise let a wrong id through), and only this query pays
// for the join.
export type Mp4Target = { audio: AudioFileRow & JoinedView; folder: LibraryFolderRow };
export async function getMp4Target(env: Env, itemId: string, fileId: string, tenantId: string): Promise<Mp4Target | null> {
  const item = await env.DB.prepare(
    "SELECT folder_id FROM library_items WHERE id = ? AND tenant_id = ? AND media_type <> 'podcast' LIMIT 1",
  ).bind(itemId, tenantId).first<{ folder_id: string }>();
  if (!item) return null;
  const n = Number(fileId);
  const [audio, folder] = await Promise.all([
    env.DB.prepare(
      `SELECT af.*, ${MP4_VIEW_COLUMNS} FROM audio_files af ${MP4_VIEW_JOIN}
       WHERE af.library_item_id = ? AND af.tenant_id = ? AND (af.ino = ? OR af.index_no = ?)
       ORDER BY (af.ino = ?) DESC LIMIT 1`,
    ).bind(itemId, tenantId, fileId, Number.isFinite(n) ? n : -1, fileId).first<AudioFileRow & JoinedView>(),
    getFolderById(env, item.folder_id, tenantId),
  ]);
  return audio && folder ? { audio, folder } : null;
}

// For a listening session's track n. Knowing the session id is the permission,
// as on /public/session/:id/track/:n, and the session's tenant is carried into
// every lookup. An episode's session has no view.
export async function getMp4SessionTarget(env: Env, sessionId: string, track: number): Promise<Mp4Target | null> {
  const session = await env.DB.prepare(
    `SELECT s.library_item_id, li.folder_id, li.tenant_id
       FROM listening_sessions s JOIN library_items li ON li.id = s.library_item_id
      WHERE s.id = ? AND s.episode_id IS NULL AND li.media_type <> 'podcast'`,
  ).bind(sessionId).first<{ library_item_id: string; folder_id: string; tenant_id: string }>();
  if (!session || !Number.isInteger(track)) return null;
  const [audio, folder] = await Promise.all([
    env.DB.prepare(
      `SELECT af.*, ${MP4_VIEW_COLUMNS} FROM audio_files af ${MP4_VIEW_JOIN}
       WHERE af.library_item_id = ? AND af.index_no = ? AND af.tenant_id = ?`,
    ).bind(session.library_item_id, track, session.tenant_id).first<AudioFileRow & JoinedView>(),
    getFolderById(env, session.folder_id, session.tenant_id),
  ]);
  return audio && folder ? { audio, folder } : null;
}

// An episode dressed as an audio_files row, so the streaming code that takes
// one doesn't need a second path. Archived: rel_path on the library's own
// storage. Not archived: no rel_path and the enclosure URL in filedn_url —
// the streaming route sends those through streamRemoteAudio.
export function episodeAudioRow(e: EpisodeRow): AudioFileRow {
  const archived = e.archive_state === 'done' && !!e.archive_rel_path;
  return {
    id: e.id,
    library_item_id: e.library_item_id,
    tenant_id: e.tenant_id,
    index_no: 1,
    filedn_url: archived ? '' : e.enclosure_url,
    ino: e.ino,
    duration_seconds: e.duration_seconds,
    size_bytes: e.size_bytes,
    mime_type: episodeMime(e),
    format: episodeExt(e),
    codec: null,
    bitrate: null,
    sample_rate: null,
    channels: null,
    added_at: e.created_at,
    rel_path: archived ? e.archive_rel_path : null,
    provider_file_id: null,
    moov_offset: null,
    moov_size: null,
  };
}

// ── Batched bundle loading ────────────────────────────────────────────────
// /personalized, /series and /items used to fetch each item's folder,
// metadata, audio files and chapters with four statements per book: 32
// books = ~130 D1 round trips, 327 ms of a 627 ms /personalized on
// 2026-09-20, and that endpoint is on Pholia's cold-launch critical path.
// This loads the same rows for a whole list of items in four statements per
// chunk. D1 allows 100 bound parameters per statement, hence the chunking.
const IN_CHUNK = 90;

function chunks<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function selectByItemIds<T>(env: Env, sql: (marks: string) => string, ids: string[], extra: unknown[]): Promise<T[]> {
  const out: T[] = [];
  for (const part of chunks(ids, IN_CHUNK)) {
    const marks = part.map(() => '?').join(',');
    const r = await env.DB.prepare(sql(marks)).bind(...part, ...extra).all<T>();
    out.push(...r.results);
  }
  return out;
}

export type ItemBundleRows = {
  item: LibraryItemRow;
  folder: LibraryFolderRow;
  metadata: BookMetadataRow | null;
  audioFiles: AudioFileRow[];
  chapters: ChapterRow[];
  // Usable MP4 views of the Ogg Opus files, by audio file id.
  mp4Views: Map<string, Mp4View>;
};

// Items whose folder row is missing (or belongs to another tenant) are
// dropped, matching what the per-item getFolderById → null path did.
export async function loadItemBundles(env: Env, items: LibraryItemRow[], tenantId: string): Promise<ItemBundleRows[]> {
  if (!items.length) return [];
  const ids = items.map((i) => i.id);
  const folderIds = Array.from(new Set(items.map((i) => i.folder_id)));
  const [folders, metas, audio, chaps] = await Promise.all([
    selectByItemIds<LibraryFolderRow>(env, (m) => `SELECT * FROM library_folders WHERE id IN (${m}) AND tenant_id = ?`, folderIds, [tenantId]),
    selectByItemIds<BookMetadataRow>(env, (m) => `SELECT * FROM book_metadata WHERE library_item_id IN (${m}) AND tenant_id = ?`, ids, [tenantId]),
    selectByItemIds<AudioFileRow>(env, (m) => `SELECT * FROM audio_files WHERE library_item_id IN (${m}) AND tenant_id = ? ORDER BY library_item_id, index_no ASC`, ids, [tenantId]),
    selectByItemIds<ChapterRow>(env, (m) => `SELECT * FROM chapters WHERE library_item_id IN (${m}) ORDER BY library_item_id, chapter_index ASC`, ids, []),
  ]);
  const mp4Views = await loadMp4Views(env, audio, tenantId);
  const folderById = new Map(folders.map((f) => [f.id, f]));
  const metaByItem = new Map(metas.map((m) => [m.library_item_id, m]));
  const audioByItem = new Map<string, AudioFileRow[]>();
  for (const a of audio) (audioByItem.get(a.library_item_id) ?? audioByItem.set(a.library_item_id, []).get(a.library_item_id)!).push(a);
  const chapByItem = new Map<string, ChapterRow[]>();
  for (const ch of chaps) (chapByItem.get(ch.library_item_id) ?? chapByItem.set(ch.library_item_id, []).get(ch.library_item_id)!).push(ch);
  const out: ItemBundleRows[] = [];
  for (const item of items) {
    const folder = folderById.get(item.folder_id);
    if (!folder) continue;
    out.push({
      item, folder,
      metadata: metaByItem.get(item.id) ?? null,
      audioFiles: audioByItem.get(item.id) ?? [],
      chapters: chapByItem.get(item.id) ?? [],
      mp4Views,
    });
  }
  return out;
}
