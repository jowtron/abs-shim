# LibriVox: free audiobooks, streamed

Built 2026-12-29, after Joseph asked "is this something we could build into our app, like access to the whole LibriVox archive?" and then "would we even need to copy it to storage if it's available publicly? Why not just stream it?". LibriVox's recordings are public domain and held at archive.org (about 22,000).

Code: `src/lib/librivox.ts`, `src/routes/librivox.ts`, migration 0043. Pholia: `_lvx…`, `_openLibrivox`, `_keepLibrivox` in `app.js`. Test: `npx tsx scripts/librivox/server.test.ts` (an invented archive.org inside the test Worker).

## How it works

- **Search** (`GET /api/librivox/search?q=`) asks archive.org's advanced search. Every word has to be in the title or the author, because a plain query also matches reviews and full text ("odyssey" gave Moby Dick first). Sorted by downloads, 40 results, kept a day at the edge. Results without a running time are left out: they are collections of cover pictures.
- **Open** (`POST /api/librivox/open {identifier}` → `{id}`) stores the recording as an ordinary book, from archive.org's own record: nothing is probed. It sits in a hidden library per household (`lvx-<tenant>`, folder `lvxf-<tenant>`, both `provider = 'librivox'`), one row per recording. Item ids begin `lv-`, which Pholia relies on to word "Remove".
- **Add to library** (`PUT /api/librivox/:id/keep {libraryId}`, `DELETE` to undo) moves the item's `library_id` to a real library. Its `folder_id` stays the hidden folder, so scans, storage lists and bulk re-probes never touch it. It then shows in every ABS app.
- **Started but not added**: joins Continue Listening of the household's first audiobook library, for the person who started it (`startedNotKept`).
- Who may: anyone signed in may search, open and listen; keeping needs `requireCanAdd`.
- `GET /api/items/:id` carries `librivox: {identifier, kept, pageUrl, canKeep}`, and `GET /api/admin/abb/settings` carries `canLibrivox: true`: contracts with Pholia.

## Rules

- **The hidden library must stay hidden.** `listLibraries` leaves it out through `LISTED_LIBRARY_SQL` (`src/lib/library-kind.ts`); `getLibrary` by id finds it on purpose. New SQL that lists libraries or folders must leave out `provider = 'librivox'`.
- **The 64 kbps chapter MP3s, never the M4B**: exact sizes, lengths and titles are in the record, and the M4B has a 2 to 4 MB index to load first.
- **Always through the Worker, never a redirect** (one iPhone media load can't mix CORS statuses). archive.org takes 1 to 3 s per request and iOS makes dozens when starting part-way through an MP3, so what is asked for is copied to R2 in the usual 4 MB pieces, the next chapter's start included. This is more than "the start of each book", and is why seeking is bearable.
- **`pruneLibrivox`** (cron) clears those pieces after 30 days without the book being opened or played, and removes books that were only looked at. A book anybody started, kept, bookmarked or put on a playlist stays.
- archive.org is sent the podcast User-Agent and nothing about the listener. Search results' cover pictures do come straight from archive.org to the browser.

## Not built

- "Keep a copy" (copying a book into the household's own storage). Saving to the phone works as for any book.
- The iPhone app has no LibriVox search. Books added to a library, or started, show there as any other.
- Browsing by genre, reader or popularity: search only.
