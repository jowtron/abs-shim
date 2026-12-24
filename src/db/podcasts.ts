import type { Env } from '../types';
import { NOT_HIDDEN } from './podcast-follows';

// Rows of migration 0016. See src/lib/podcasts.ts for how they're filled.

export type PodcastRow = {
  library_item_id: string;
  tenant_id: string;
  feed_url: string;
  title: string | null;
  author: string | null;
  description: string | null;
  release_date: string | null;
  genres: string;
  image_url: string | null;
  cover_url: string | null;
  itunes_page_url: string | null;
  itunes_id: string | null;
  itunes_artist_id: string | null;
  explicit: number;
  language: string | null;
  podcast_type: string | null;
  tags: string;
  auto_download: number;
  auto_download_schedule: string | null;
  max_episodes_to_keep: number;
  max_new_episodes_to_download: number;
  archive: number;
  parse_version: number;           // migration 0018
  finish_remaining_seconds: number | null; // migration 0019; NULL = the library's setting
  skip_json: string | null;        // migration 0020: intro/outro skipping, see normalizeSkip
  analyse: string | null;          // migration 0025: episode analysis, NULL = auto, 'on', 'off'
  previewed_at: number | null;     // migration 0033: stored for a look, never followed (NULL otherwise)
  private: number;                 // migration 0035: listed only to its followers (and the owner in /admin)
  feed_etag: string | null;
  feed_last_modified: string | null;
  last_episode_check: number | null;
  next_check_at: number | null;
  check_failures: number;
  last_error: string | null;
  created_at: number;
  updated_at: number;
};

export type EpisodeRow = {
  id: string;
  library_item_id: string;
  tenant_id: string;
  ino: string;
  guid: string;
  idx: number;
  season: string | null;
  episode: string | null;
  episode_type: string | null;
  title: string | null;
  subtitle: string | null;
  description: string | null;
  pub_date: string | null;
  published_at: number | null;
  enclosure_url: string;
  enclosure_type: string | null;
  enclosure_length: number | null;
  duration_seconds: number;
  size_bytes: number;
  chapters: string;
  archive_state: string | null;
  archive_rel_path: string | null;
  archive_expected_size: number | null;
  archive_seen_size: number | null;
  archive_started_at: number | null;
  archive_error: string | null;
  archive_attempts: number;
  in_library: number;
  removed: number;
  chapters_url: string | null;     // migration 0018: <podcast:chapters url>
  chapters_checked_at: number | null;
  transcripts: string | null;      // migration 0021: JSON TranscriptLink[] from <podcast:transcript>
  analysis: string | null;         // migration 0025: JSON AnalysisSummary of the newest finished analysis
  duration_measured: number;       // migration 0025: 1 = duration_seconds was measured, the feed's can't replace it
  videos: string | null;           // migration 0037: JSON FeedVideo[] from <podcast:alternateEnclosure type="video/…">
  file_type: string | null;        // migration 0037: what the enclosure really is, from its bytes ('' = unrecognised, NULL = not looked at)
  audio_host: string | null;       // migration 0039: company serving the audio (src/lib/audio-host.ts), NULL until a fetch saw the chain's end
  audio_host_url_host: string | null; // migration 0039: the hostname the redirect chain ended at
  created_at: number;
  updated_at: number;
};

// Same chunking reason as loadItemBundles: D1 allows 100 bound parameters.
const IN_CHUNK = 90;

async function inChunks<T>(env: Env, ids: string[], sql: (marks: string) => string, extra: unknown[]): Promise<T[]> {
  const out: T[] = [];
  for (let i = 0; i < ids.length; i += IN_CHUNK) {
    const part = ids.slice(i, i + IN_CHUNK);
    const r = await env.DB.prepare(sql(part.map(() => '?').join(','))).bind(...part, ...extra).all<T>();
    out.push(...r.results);
  }
  return out;
}

// ABS's default for markAsFinishedTimeRemaining.
export const DEFAULT_FINISH_REMAINING = 10;

// The library setting, from libraries.settings (ABS's name for it).
export function libraryFinishRemaining(settingsJson: string | null | undefined): number {
  try {
    const v = (JSON.parse(settingsJson || '{}') as Record<string, unknown>)['markAsFinishedTimeRemaining'];
    return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : DEFAULT_FINISH_REMAINING;
  } catch { return DEFAULT_FINISH_REMAINING; }
}

// How close to its end an episode of this show, or this book, counts as
// played for this listener: their own setting, else the show's, else its
// library's. Indexed reads only, run on every session sync (every 30 s per
// listener).
export async function itemFinishRemaining(env: Env, itemId: string, userId: string): Promise<number> {
  const row = await env.DB.prepare(
    `SELECT p.finish_remaining_seconds AS own, l.settings AS settings, s.finish_json AS mine
       FROM library_items li
       JOIN libraries l ON l.id = li.library_id
       LEFT JOIN podcasts p ON p.library_item_id = li.id
       LEFT JOIN podcast_listener_settings s ON s.user_id = ? AND s.library_item_id = li.id
      WHERE li.id = ?`,
  ).bind(userId, itemId).first<{ own: number | null; settings: string | null; mine: string | null }>();
  const own = row?.mine != null ? JSON.parse(row.mine) as number | null : row?.own;
  if (own != null) return own;
  return libraryFinishRemaining(row?.settings);
}

// How one person listens to a show (migration 0040): what is skipped, and
// when an episode counts as played. A show answered to a listener must go
// through one of these two before the shape builders see it, or that person
// gets the show's old shared settings. The rows they return are for answering
// only, never for writing back.
export async function asHeardBy(env: Env, userId: string, shows: Map<string, PodcastRow>): Promise<Map<string, PodcastRow>> {
  if (!shows.size) return shows;
  const mine = await listenerSettings(env, userId, [...shows.keys()]);
  if (!mine.size) return shows;
  return new Map([...shows].map(([id, p]) => {
    const own = mine.get(id);
    return [id, !own ? p : {
      ...p,
      skip_json: own.skip_json ?? p.skip_json,
      finish_remaining_seconds: own.finish_json != null ? JSON.parse(own.finish_json) as number | null : p.finish_remaining_seconds,
    }];
  }));
}

export async function showAsHeardBy(env: Env, userId: string, show: PodcastRow): Promise<PodcastRow> {
  return (await asHeardBy(env, userId, new Map([[show.library_item_id, show]]))).get(show.library_item_id)!;
}

type ListenerSettings = { library_item_id: string; skip_json: string | null; finish_json: string | null };

async function listenerSettings(env: Env, userId: string, itemIds: string[]): Promise<Map<string, ListenerSettings>> {
  const rows = await inChunks<ListenerSettings>(env, itemIds,
    (m) => `SELECT library_item_id, skip_json, finish_json FROM podcast_listener_settings WHERE library_item_id IN (${m}) AND user_id = ?`, [userId]);
  return new Map(rows.map((r) => [r.library_item_id, r]));
}

// Only what is given changes; null is a choice too (nothing skipped, the
// library's setting). One statement, so two devices changing different
// settings at once both count.
export async function setListenerSettings(
  env: Env, userId: string, itemId: string, tenantId: string, change: { skip?: object | null; finishRemaining?: number | null },
): Promise<void> {
  const json = (v: unknown) => (v === undefined ? null : JSON.stringify(v));
  await env.DB.prepare(
    `INSERT INTO podcast_listener_settings (user_id, library_item_id, tenant_id, skip_json, finish_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id, library_item_id) DO UPDATE SET
       skip_json = COALESCE(excluded.skip_json, skip_json), finish_json = COALESCE(excluded.finish_json, finish_json), updated_at = excluded.updated_at`,
  ).bind(userId, itemId, tenantId, json(change.skip), json(change.finishRemaining), Date.now()).run();
}

export async function getPodcast(env: Env, itemId: string, tenantId: string): Promise<PodcastRow | null> {
  return env.DB.prepare('SELECT * FROM podcasts WHERE library_item_id = ? AND tenant_id = ?')
    .bind(itemId, tenantId).first<PodcastRow>();
}

export async function getPodcasts(env: Env, itemIds: string[], tenantId: string): Promise<Map<string, PodcastRow>> {
  if (!itemIds.length) return new Map();
  const rows = await inChunks<PodcastRow>(env, itemIds,
    (m) => `SELECT * FROM podcasts WHERE library_item_id IN (${m}) AND tenant_id = ?`, [tenantId]);
  return new Map(rows.map((r) => [r.library_item_id, r]));
}

export type EpisodeCounts = { numEpisodes: number; size: number; duration: number };

// Per-show totals over the episodes on the show (in_library), for list
// shapes that carry numEpisodes but not the episodes themselves. With
// `userId`, the episodes that person hid don't count (migration 0028), so
// the number matches the episodes their show page lists.
export async function getEpisodeCounts(env: Env, itemIds: string[], tenantId: string, userId?: string): Promise<Map<string, EpisodeCounts>> {
  if (!itemIds.length) return new Map();
  const hidden = userId ? NOT_HIDDEN : '';
  const rows = await inChunks<{ library_item_id: string; n: number; size: number; duration: number }>(env, itemIds,
    (m) => `SELECT library_item_id, COUNT(*) AS n, SUM(CASE WHEN size_bytes > 0 THEN size_bytes ELSE COALESCE(enclosure_length, 0) END) AS size,
                   SUM(duration_seconds) AS duration
              FROM podcast_episodes e WHERE library_item_id IN (${m}) AND tenant_id = ? AND in_library = 1${hidden}
             GROUP BY library_item_id`, userId ? [tenantId, userId] : [tenantId]);
  return new Map(rows.map((r) => [r.library_item_id, { numEpisodes: r.n, size: r.size ?? 0, duration: r.duration ?? 0 }]));
}

// The episodes on a show, newest first. With `userId`, without the ones
// that person hid: the show item's own media.episodes is a list too.
// `+tenant_id` keeps tenant_id out of index selection: with it, SQLite was
// as happy with idx_episodes_tenant_published (tenant_id, in_library, ...)
// as with the show's own index, and walked every on-show episode of the
// tenant (526 locally, 2026-10-14) on every show page.
export async function listShowEpisodes(env: Env, itemId: string, tenantId: string, userId?: string): Promise<EpisodeRow[]> {
  const r = await env.DB.prepare(
    `SELECT * FROM podcast_episodes e WHERE library_item_id = ? AND +tenant_id = ? AND in_library = 1${userId ? NOT_HIDDEN : ''}
      ORDER BY published_at DESC, idx DESC`,
  ).bind(itemId, tenantId, ...(userId ? [userId] : [])).all<EpisodeRow>();
  return r.results;
}

export async function getEpisode(env: Env, itemId: string, episodeId: string, tenantId: string): Promise<EpisodeRow | null> {
  return env.DB.prepare('SELECT * FROM podcast_episodes WHERE id = ? AND library_item_id = ? AND tenant_id = ?')
    .bind(episodeId, itemId, tenantId).first<EpisodeRow>();
}

// The streaming route's lookup: ABS clients address an episode's audio by
// its ino (`/api/items/:id/file/:ino`). Accept the episode id as well.
// Two lookups, not `(ino = ? OR id = ?)`: the OR made SQLite walk every
// stored episode of the show (3,000 for The Daily) on EVERY Range request.
export async function getEpisodeForFile(env: Env, itemId: string, fileId: string, tenantId: string): Promise<EpisodeRow | null> {
  const byIno = await env.DB.prepare('SELECT * FROM podcast_episodes WHERE library_item_id = ? AND ino = ? AND tenant_id = ? LIMIT 1')
    .bind(itemId, fileId, tenantId).first<EpisodeRow>();
  return byIno ?? getEpisode(env, itemId, fileId, tenantId);
}

export async function getEpisodesByIds(env: Env, ids: string[], tenantId: string): Promise<EpisodeRow[]> {
  if (!ids.length) return [];
  return inChunks<EpisodeRow>(env, ids, (m) => `SELECT * FROM podcast_episodes WHERE id IN (${m}) AND tenant_id = ?`, [tenantId]);
}
