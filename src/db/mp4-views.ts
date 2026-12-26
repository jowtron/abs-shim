import type { Env } from '../types';
import type { IndexMeta } from '../lib/opus-mp4';
import type { AudioFileRow } from './library';

// A file's MP4 view (migration 0041, docs/OPUS_MP4.md).

export type Mp4ViewRow = {
  audio_file_id: string;
  tenant_id: string;
  state: 'ready' | 'refused' | 'failed';
  version: string | null;
  index_version: number;
  source_size: number;
  source_ino: string | null;
  meta_json: string | null;
  reason: string | null;
  attempts: number;
  next_try_at: number;
  updated_at: number;
};

export type Mp4View = { version: string; sourceSize: number; meta: IndexMeta };

// The view columns joined to an audio_files row (aliased `af`), so a streaming
// request learns both in one query.
export const MP4_VIEW_COLUMNS = 'v.state AS mp4_state, v.version AS mp4_version, v.source_size AS mp4_source_size, v.source_ino AS mp4_source_ino, v.meta_json AS mp4_meta';
export const MP4_VIEW_JOIN = 'LEFT JOIN mp4_views v ON v.audio_file_id = af.id';
export type JoinedView = {
  mp4_state?: string | null; mp4_version?: string | null; mp4_source_size?: number | null; mp4_source_ino?: string | null; mp4_meta?: string | null;
};

// The one test for "this view may be used". The code's index_version is not
// part of it: after a deploy that changes the index, old views keep serving
// until each is rebuilt. Size and ino are what tie the index to the file.
export function usableView(audio: AudioFileRow, v: JoinedView): Mp4View | null {
  if (v.mp4_state !== 'ready' || !v.mp4_version || !v.mp4_meta) return null;
  if (v.mp4_source_size !== audio.size_bytes || (v.mp4_source_ino ?? null) !== (audio.ino ?? null)) return null;
  return { version: v.mp4_version, sourceSize: audio.size_bytes, meta: JSON.parse(v.mp4_meta) as IndexMeta };
}

const IN_CHUNK = 90; // D1 allows 100 bound parameters a statement

// The usable views of these files, by audio file id. Runs no statement at all
// unless there is an Ogg file among them, so other libraries pay nothing.
export async function loadMp4Views(env: Env, files: AudioFileRow[], tenantId: string): Promise<Map<string, Mp4View>> {
  const out = new Map<string, Mp4View>();
  const ogg = files.filter((f) => f.format === 'ogg');
  for (let i = 0; i < ogg.length; i += IN_CHUNK) {
    const part = ogg.slice(i, i + IN_CHUNK);
    const r = await env.DB.prepare(
      `SELECT v.audio_file_id, ${MP4_VIEW_COLUMNS} FROM mp4_views v
       WHERE v.audio_file_id IN (${part.map(() => '?').join(',')}) AND v.tenant_id = ? AND v.state = 'ready'`,
    ).bind(...part.map((f) => f.id), tenantId).all<JoinedView & { audio_file_id: string }>();
    const rows = new Map(r.results.map((x) => [x.audio_file_id, x]));
    for (const f of part) {
      const row = rows.get(f.id);
      const view = row ? usableView(f, row) : null;
      if (view) out.set(f.id, view);
    }
  }
  return out;
}

// Serving found that a ready view can't be used after all (its index is gone
// from R2, or the file behind it was replaced): have the cron look again now.
// Tied to the version, so a view rebuilt in the meantime is left alone.
export async function retireView(env: Env, audioFileId: string, version: string, reason: string): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `UPDATE mp4_views SET state = 'failed', version = NULL, meta_json = NULL, reason = ?, next_try_at = ?, updated_at = ?
     WHERE audio_file_id = ? AND version = ?`,
  ).bind(reason, now, now, audioFileId, version).run();
}
