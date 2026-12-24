-- How each person listens to a show (2026-12-25). Joseph, on the skip
-- settings being the show's and so everybody's: "would be annoying if one
-- user set it up and another changed the settings right?" The ads that were
-- found stay shared (episode_analysis); what is skipped, and when an episode
-- counts as played, is now the listener's own.
--
-- No row, or NULL in a column: this person never chose, and what the show
-- has applies (podcasts.skip_json, podcasts.finish_remaining_seconds), which
-- nothing changes any more. Both columns are JSON, so 'null' can say "chosen:
-- nothing skipped" and "chosen: the library's setting".
CREATE TABLE podcast_listener_settings (
  user_id          TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  library_item_id  TEXT NOT NULL REFERENCES library_items(id) ON DELETE CASCADE,
  tenant_id        TEXT NOT NULL,
  skip_json        TEXT,
  finish_json      TEXT,
  updated_at       INTEGER NOT NULL,
  PRIMARY KEY (user_id, library_item_id)
);
-- For the ON DELETE CASCADE from library_items.
CREATE INDEX idx_podcast_listener_settings_item ON podcast_listener_settings(library_item_id);
