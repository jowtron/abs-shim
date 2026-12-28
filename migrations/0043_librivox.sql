-- LibriVox recordings somebody opened (src/lib/librivox.ts, docs/LIBRIVOX.md).
-- The book itself is an ordinary library_items row. Until somebody adds it to
-- a library it sits in the household's hidden library ('lvx-<tenant>',
-- libraries.provider = 'librivox'), which no list shows.
CREATE TABLE librivox_books (
  library_item_id TEXT PRIMARY KEY REFERENCES library_items(id) ON DELETE CASCADE,
  tenant_id       TEXT NOT NULL,
  identifier      TEXT NOT NULL,               -- archive.org's
  kept_at         INTEGER,                     -- added to a library; NULL: only opened
  touched_at      INTEGER NOT NULL,            -- last opened or started
  cached          INTEGER NOT NULL DEFAULT 0   -- 1: parts of its audio may be in R2
);
CREATE INDEX librivox_books_touched ON librivox_books(touched_at);
