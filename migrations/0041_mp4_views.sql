-- Opus books served to the iPhone app as MP4 (docs/OPUS_MP4.md). One row per
-- Ogg Opus file the cron has looked at: 'ready' (the index is in R2 under
-- `version`), 'refused' (this file can't be served this way, see `reason`) or
-- 'failed' (the storage let us down; tried again after next_try_at).
--
-- source_size and source_ino say which file the index was made from: a view
-- is only used while both still match the audio_files row.
CREATE TABLE mp4_views (
  audio_file_id  TEXT PRIMARY KEY REFERENCES audio_files(id) ON DELETE CASCADE,
  tenant_id      TEXT NOT NULL,
  state          TEXT NOT NULL,
  version        TEXT,
  index_version  INTEGER NOT NULL,
  source_size    INTEGER NOT NULL,
  source_ino     TEXT,
  meta_json      TEXT,
  reason         TEXT,
  attempts       INTEGER NOT NULL DEFAULT 0,
  next_try_at    INTEGER NOT NULL DEFAULT 0,
  updated_at     INTEGER NOT NULL
);

-- The cron asks every two minutes which Ogg files have no view yet. Without
-- this it would read every audio file each time (D1 bills rows read).
CREATE INDEX idx_audio_files_ogg ON audio_files(format) WHERE format = 'ogg';
