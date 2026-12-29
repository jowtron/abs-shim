-- LibriVox's own catalogue (titles, authors, readers, genres; no audio), kept
-- up by the cron for search and browsing: src/lib/librivox-catalogue.ts,
-- docs/LIBRIVOX.md. One for the whole server. About 21,000 titles.
CREATE TABLE librivox_titles (
  identifier TEXT PRIMARY KEY,             -- archive.org's
  number     INTEGER NOT NULL,             -- LibriVox's own; higher is newer
  title      TEXT NOT NULL,
  sort_title TEXT NOT NULL,
  author     TEXT NOT NULL,
  reader     TEXT NOT NULL,                -- up to three names; '' for more
  readers    INTEGER NOT NULL,
  language   TEXT NOT NULL,
  seconds    INTEGER NOT NULL,
  hay        TEXT NOT NULL,                -- ' word word …' of title and author, folded
  popularity INTEGER NOT NULL DEFAULT 0,   -- downloads at archive.org
  seen_at    INTEGER NOT NULL
);
CREATE INDEX librivox_titles_popular ON librivox_titles(popularity);
CREATE INDEX librivox_titles_newest ON librivox_titles(number);
CREATE TABLE librivox_people (
  kind       TEXT NOT NULL,                -- 'author' or 'reader'
  id         INTEGER NOT NULL,
  name       TEXT NOT NULL,
  hay        TEXT NOT NULL,
  titles     INTEGER NOT NULL DEFAULT 0,
  popularity INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;
CREATE TABLE librivox_title_people (
  kind       TEXT NOT NULL,
  person_id  INTEGER NOT NULL,
  identifier TEXT NOT NULL,
  PRIMARY KEY (kind, person_id, identifier)
) WITHOUT ROWID;
CREATE INDEX librivox_title_people_title ON librivox_title_people(identifier);
CREATE TABLE librivox_title_genres (
  genre_id   INTEGER NOT NULL,
  identifier TEXT NOT NULL,
  PRIMARY KEY (genre_id, identifier)
) WITHOUT ROWID;
CREATE INDEX librivox_title_genres_title ON librivox_title_genres(identifier);
