// Which libraries an audiobook app may know about.
//
// A library's media_type is 'book', 'podcast' or, for the music Worker
// (src/music-bridge.ts), 'music'. A music library is a name and its storage
// folders and nothing else: its catalogue lives in the music Worker's own
// database, so no library_items row ever belongs to one. ABS has no such
// kind, and a strict client that decodes media_type as an enum drops the
// whole library list over one it doesn't know. So music is hidden here, at
// the queries that read `libraries` and `library_folders`, and every reader
// in src/db/library.ts leaves it out unless its name says otherwise. A route
// added later gets the safe answer without knowing about music.
//
// The SQL below and isAbsLibrary() are one rule in two languages. Written as
// "not music" and not as "book or podcast" so that no row that was answered
// before this existed can stop being answered.
export const MUSIC = 'music';

export function isAbsLibrary(lib: { media_type: string }): boolean {
  return lib.media_type !== MUSIC;
}

// For a query on `libraries`: AND this.
export const ABS_LIBRARY_SQL = `media_type <> '${MUSIC}'`;

// The hidden library that holds LibriVox books nobody added (lib/librivox.ts).
// Getting it by id works, since its books name it; lists leave it out.
export const LISTED_LIBRARY_SQL = `${ABS_LIBRARY_SQL} AND provider <> 'librivox'`;

// For a query on `library_folders`: AND this. One primary-key lookup per
// folder. `table` is the table's name or alias in the query.
export function absFolderSql(table = 'library_folders'): string {
  return `NOT EXISTS (SELECT 1 FROM libraries kind WHERE kind.id = ${table}.library_id AND kind.media_type = '${MUSIC}')`;
}
