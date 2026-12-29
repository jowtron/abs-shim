# LibriVox: free audiobooks, streamed

Built 2026-12-29, after Joseph asked "is this something we could build into our app, like access to the whole LibriVox archive?" and then "would we even need to copy it to storage if it's available publicly? Why not just stream it?". LibriVox's recordings are public domain and held at archive.org (about 22,000).

Code: `src/lib/librivox.ts` (opening, keeping, playing), `src/lib/librivox-catalogue.ts` (search and browsing), `src/routes/librivox.ts`, migrations 0043 and 0044. Pholia: `_lvx…`, `_openLibrivox`, `_keepLibrivox` in `app.js`. Test: `npx tsx scripts/librivox/server.test.ts` (an invented archive.org inside the test Worker).

## How it works

- **Search and browsing** use our own copy of LibriVox's catalogue (below). When it finds nothing, or hasn't been read yet, search asks archive.org instead: every word has to be in the title or the author, because a plain query also matches reviews and full text ("odyssey" gave Moby Dick first); most downloaded first, 40 results, kept a day at the edge.
- **Open** (`POST /api/librivox/open {identifier}` → `{id}`) stores the recording as an ordinary book, from archive.org's own record: nothing is probed. It sits in a hidden library per household (`lvx-<tenant>`, folder `lvxf-<tenant>`, both `provider = 'librivox'`), one row per recording. Item ids begin `lv-`, which Pholia relies on to word "Remove".
- **Add to library** (`PUT /api/librivox/:id/keep {libraryId}`, `DELETE` to undo) moves the item's `library_id` to a real library. Its `folder_id` stays the hidden folder, so scans, storage lists and bulk re-probes never touch it. It then shows in every ABS app.
- **Started but not added**: joins Continue Listening of the household's first audiobook library, for the person who started it (`startedNotKept`).
- Who may: anyone signed in may search, open and listen; keeping needs `requireCanAdd`.
- `GET /api/items/:id` carries `librivox: {identifier, kept, pageUrl, canKeep, authors, readers}` (the last two are people as below, empty when there are more than three), and `GET /api/admin/abb/settings` carries `canLibrivox: true`; `GET /api/capabilities` carries `librivox: {search, browse}`: contracts with Pholia, web and iPhone.

## The catalogue (2026-12-29)

Joseph couldn't find LibriVox in the web app (it only showed under the results of a search) and asked for "Browsing by genre or reader, author etc.". archive.org knows no readers and only loose tags; LibriVox's own feed (`librivox.org/api/feed/audiobooks`) has genres, authors and the reader of every chapter. The cron (`runLibrivoxCatalogueTick`) reads all of it once a month, 200 books a request for up to a minute per tick (the first time takes one to two hours), then archive.org's download counts for the 10,000 most downloaded, which order everything, and asks once a day for what is new. State in `server_settings` `librivox_catalogue`, the answer of `/browse` in `librivox_browse`. Titles without their article ("Count of Monte Cristo") get it back from their page's address (`wholeTitle`). LibriVox's 140-odd genres are grouped into some 45 in `GENRES`; its 9 (Erotica) is in none, and is found by search.

All `GET`, signed in, JSON. A **title** is `{identifier, title, author, reader, language, duration, cover}`: `reader` is up to three names, "12 readers", or empty; `duration` seconds; `cover` an https address at archive.org, to be fetched without a referrer. A **person** is `{id, name, titles}`, `titles` being how many.

| Route | Answer |
|---|---|
| `/api/librivox/browse` | `{ready, titles, sections: [{name, genres: [{id, name, titles}]}], languages: [{name, titles}]}`. `ready: false` with empty lists until the catalogue has been read once |
| `/api/librivox/titles?q=&genre=&author=&reader=&language=&sort=&page=` | `{results: [title], more}`. Everything optional and combined; `genre` and people by id, `language` by name; `sort` `popular` (default), `newest`, `title`; `page` from 0, 40 each. 404 for a genre or person that isn't one |
| `/api/librivox/authors?q=&sort=&page=`, `/api/librivox/readers?…` | `{results: [person], more}`, 60 each; `sort` `popular` (default), `name`, `titles` |
| `/api/librivox/search?q=` | `{results: [title], more, authors: [person], readers: [person]}`, for a search that covers all of it; up to 40 titles and 6 of each |

Words match the beginning of words, without accents.

## Rules

- **The hidden library must stay hidden.** `listLibraries` leaves it out through `LISTED_LIBRARY_SQL` (`src/lib/library-kind.ts`); `getLibrary` by id finds it on purpose. New SQL that lists libraries or folders must leave out `provider = 'librivox'`.
- **The 64 kbps chapter MP3s, never the M4B**: exact sizes, lengths and titles are in the record, and the M4B has a 2 to 4 MB index to load first.
- **Always through the Worker, never a redirect** (one iPhone media load can't mix CORS statuses). archive.org takes 1 to 3 s per request and iOS makes dozens when starting part-way through an MP3, so what is asked for is copied to R2 in the usual 4 MB pieces, the next chapter's start included. This is more than "the start of each book", and is why seeking is bearable.
- **`pruneLibrivox`** (cron) clears those pieces after 30 days without the book being opened or played, and removes books that were only looked at. A book anybody started, kept, bookmarked or put on a playlist stays.
- archive.org is sent the podcast User-Agent and nothing about the listener. Search results' cover pictures do come straight from archive.org to the browser.

## Not built

- "Keep a copy" (copying a book into the household's own storage). Saving to the phone works as for any book.
