-- The last scan of each book library (src/lib/last-scan.ts). One row per
-- library: when it began, when it ended (NULL while it runs, or for good if
-- the request was cut off), and the last report that came back.
CREATE TABLE library_scans (
  library_id   TEXT PRIMARY KEY REFERENCES libraries(id) ON DELETE CASCADE,
  tenant_id    TEXT NOT NULL,
  started_at   INTEGER NOT NULL,
  finished_at  INTEGER,
  report_json  TEXT,
  report_at    INTEGER,
  error        TEXT
);
