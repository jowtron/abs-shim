# Opus books served as MP4 to the iPhone app: the design

Status: reviewed 2026-12-26 (see "Review" at the end). **Live since 2026-12-26** (Joseph's yes; Worker version `7a8634dd`, migration 0041), the app's half in Pholia iOS build 198. The first real book from pCloud (The Lightning Thief, 10 h, 270 MB) was compared with its Ogg through the live server at three places: same sound, 0 ms apart. Not tried yet: a WebDAV book, iOS 18.

Code: `src/lib/opus-mp4.ts` (the index and the range arithmetic), `src/lib/mp4-views.ts` (the cron job and the answers), `src/db/mp4-views.ts` (the row), `scripts/opus-mp4/` (tests, and `local.ts`: a local server with ready books). What turned out different from the reviewed text is corrected in place and listed under "Built" near the end.

## Why

`AVPlayer` can't seek in a streamed Ogg file. An MP4 can carry the very same Opus packets behind a full index. The spike (`pholia-ios/Spikes/opus-mp4/`, `docs/SPIKES.md` (f) there) proved it: seeks 0 samples off, the same decoded audio, a listening test passed on Joseph's iPhone. This is not the WebM remux reverted in September (`OPUS_WEBM.md`): stored files never change, and every other client keeps getting the original.

Scope: books whose files are Ogg Opus (`audio_files.format = 'ogg'` and `codec = 'opus'`). Not podcast episodes, not Vorbis, not FLAC, not `.webm`. Those stay as they are today.

## What is served

Virtual file = `[ftyp][moov][mdat header]` + the original from its first audio page to its end. So `original offset = virtual offset − prefix length + audio start` everywhere: one Range in, one Range of the original out. Page headers stay in `mdat` as bytes no sample points at (one MP4 chunk per Ogg page). A packet split over a page end is served with the page header moved behind the rest of the packet (`moves`, same length), so the packet is contiguous.

A view is one exact sequence of bytes, named by its **version**: the first 16 hex characters of the SHA-256 of the prefix followed by the moves. The version is in the address, in the `ETag` and in the R2 key. A rebuilt index that comes out different has another version, and the old address then answers 404. Nobody is ever sent bytes from two different views under one address.

## Addresses

- `GET /public/session/:id/track/:n/mp4/:version.m4a`, beside today's session track route. Authorised as that route is (knowing the session id), with the session's tenant carried into every lookup. An episode session answers 404.
- `GET /api/items/:id/file/:fileId/mp4/:version.m4a`, behind `requireAuth`, tenant from the token, through `getMp4Target`. For when there is no session, and for downloads. A podcast item answers 404. Not through `getStreamingTarget`: that falls back to the item's first file for an unknown `fileId`, and with that file's own version in the address the version check would let it through. Here an unknown `fileId` is a 404.

Both end in `.m4a` because `AVPlayer` believes the extension over the content type, and `.m4a` is what the phone test used. Both answer GET and HEAD with `Content-Type: audio/mp4`, `Accept-Ranges: bytes`, `ETag: "<version>"` and an exact `Content-Length`.

- No `Range`: 200, the whole view. `bytes=a-b`, `bytes=a-` and `bytes=-n`: 206 covering exactly what was asked (clamped to the end), never shorter. Start past the end: 416 with `Content-Range: bytes */<size>`. Several ranges in one header: treated as no Range.
- `If-Range`: when it is not exactly the `ETag`, the Range is ignored and the whole view is sent (200). This is what makes a resumed download safe.
- HEAD is answered from the D1 row alone: no R2 read, no storage read. A Range on it is ignored (RFC 9110 defines Range for GET only), so it always describes the whole view.
- 404 when the file has no ready view, or the version in the address is not the row's.
- 502 when the storage read fails before our headers are sent (see "Serving"). Never a 206 header followed by a body known to be wrong.
- Never log the raw URL (the signed-in address carries `?token=`); the request logger already redacts.

## How the app knows

A track that has a ready view carries one extra field, in `media.tracks` and in the play answer's `audioTracks`: `mp4: { contentUrl, size, version }`. `contentUrl` is the signed-in address as a path. The session address is `/public/session/<session id>/track/<index>/mp4/<version>.m4a`. No field, no view: the app then behaves as today. `mimeType`, `codec`, `contentUrl` and `metadata` stay the original's. No capability flag: the field says it per file. Strict clients ignore unknown keys. Add fields here, never rename one: it is a contract with the app.

`loadItemBundles` and `buildItemBundle` load the views with one more `IN (...)` statement, and only when the batch has a file with `format = 'ogg'`, so other libraries pay nothing.

## The index

### Where it lives

- **R2** (the COVERS bucket): `mp4index/<tenant>/<audio id>/<version>.head` (the prefix, about 3.7 MB for ten hours with 16-bit packet sizes, `stz2`) and `<version>.moves` (Float64 triples; only when there are moves). `r2-usage` groups by top-level prefix, so it counts these without a change.
- **D1**, migration 0041 (additive; check the number is still free when merging, other work is in flight): table `mp4_views` with `audio_file_id` TEXT PRIMARY KEY REFERENCES `audio_files(id)` ON DELETE CASCADE, `tenant_id`, `state` (`ready` | `refused` | `failed`), `version` (NULL unless ready), `index_version` INTEGER, `source_size`, `source_ino`, `meta_json` (`prefixLen`, `audioStart`, `size`, `moves`, `seconds`), `reason`, `attempts`, `next_try_at`, `updated_at`. The same migration adds `CREATE INDEX idx_audio_files_ogg ON audio_files(format) WHERE format = 'ogg'`, so the cron's question reads only the Ogg rows (CLAUDE.md, "D1 cost"); check it with `EXPLAIN QUERY PLAN`.

### When a view counts

A view is served, and its `mp4` field sent, only while `state = 'ready'`, `source_size = audio_files.size_bytes` and `source_ino IS audio_files.ino`. `index_version` is not part of that test: after a deploy that changes the index code, the old views keep being served until each is rebuilt, so listeners are not cut off for the hours a rebuild of the whole library takes.

What this tie can't see: a file replaced on the storage by another of exactly the same size, with the row's `ino` left alone. The rule in CLAUDE.md for swapping a file (a fresh random `ino`) covers it; say so there when this is built. A replaced file of another size is caught on the first read (below).

### When it is built

On the cron (`scheduled()`), never on tap and never inside a scan. Each tick:

1. Take the one global lease: `server_settings` key `mp4_build_lease`, value the ms time it runs out, taken with one compare-and-set statement (`INSERT … ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE CAST(server_settings.value AS INTEGER) < ?now`, then check `meta.changes`). 12 minutes; set to 0 when the job ends, in a `finally`. One build at a time on the whole instance, because builds share the isolate's 128 MB with every request and the other cron jobs, and ticks two minutes apart overlap a build that takes five.
2. Pick one file: Ogg Opus, `size_bytes > 0`, that has no row, or whose row has another `index_version`, another size or `ino`, or `state = 'failed'`; and whose `next_try_at` has passed. Newest `added_at` first.
3. **Before reading anything**, write the attempt: `attempts + 1` and `next_try_at = now + min(10 min × 4^attempts, 24 h)`. A build that kills the isolate then can't be picked again two minutes later. If the row's size or `ino` differ from the file's, the row is reset at the same time (`state = 'failed'`, `version = NULL`, the new size and `ino`); if only `index_version` differs the ready view is left serving.
4. Build (below), with a wall-clock limit of 8 minutes. Then, in this order: put the R2 objects, update the row (`ready`, the version, the code's `index_version`, `attempts = 0`), delete the R2 objects of the version it replaces.
5. With nothing to build, at most once a day (`server_settings` `mp4_sweep_at`): list `mp4index/` and delete every object whose audio id and version are not a ready row's. This is the only cleanup. Deleting an item, detaching a folder and every other delete path stay untouched (they don't clean `audio/` or `moov/` either): the cascade removes the row and the sweep removes the objects. It runs under the lease, so it never meets a build between its R2 put and its row update.

Results:

- **ready**: as above.
- **refused**, with the reason kept in `reason`: the file itself can't be served this way. Not tried again until `index_version`, the size or the `ino` changes. `reprobeOggItem` deletes the item's `mp4_views` rows, so "Re-probe" is the manual retry.
- **failed**: the storage or network let us down (fetch threw, not a 206, wrong `Content-Range`, fewer bytes than asked, the 8-minute limit). Tried again with the growing pause, for ever, at most daily. There is no "gave up" state: a backend that was off for a week must not lose its views for good.

A rebuild after a version bump that ends refused replaces the old view (the new code says the file is not fit); one that fails leaves the old view serving.

Log one line per build to the cron log (`[mp4] built|refused|failed <audio id> <reason> <ms> <MB read>`), never a URL. The reason of a refused file is read from the table; /admin shows nothing new in this version.

### How it is built

- **One sequential read of the whole file**, through `resolveProbeUrl` (with its headers: WebDAV) and `fetchLink`, never `resolveStreamUrl` (for WebDAV that is this Worker's own proxy address: 522). The first response must be a 206 whose `Content-Range` total equals `audio_files.size_bytes`; a different total is `refused: 'not the size the scan recorded'`. When the body ends early, reopen from the scanner's position, up to 3 times; then `failed`.
- A read that delivered every byte asked for and still ends inside a page is a truncated file: `refused`. A read that delivered fewer bytes is `failed`. (The spike called both "file ends inside a page" and would have refused a book for good over a dropped connection.)
- The scanner and `buildIndex` are the spike's `opus-mp4.mjs`, ported to TypeScript in `src/lib/opus-mp4.ts`, with `PageScanner` always from byte 0 and never in sync mode. Any error the scan or the build throws with all bytes delivered ("no page at …", a count that doesn't add up) is a refusal, not a failure.
- **Limits, checked while scanning** so memory never gets the chance: 6,000,000 packets (33 hours at the usual 20 ms a packet), 400,000 pages, file under 0xF0000000 bytes, 500,000 changes of packet length (each is a table entry; real encoders use one length throughout, but a file that alternates would cost 8 bytes a packet). Over a limit: refused, and the book stays "download to play".
- **Memory**: the build must stay under 64 MB at the packet limit, measured (see tests). The spike used 23–48 MB for 1.8 million packets with six buffers and arrays that grow by copying; measured here, its arrays cost roughly 15–20 bytes a packet at the peak. To get there: one read buffer; grow in fixed blocks or allocate exactly; write the `stz2` payload once. As built there are no scan arrays: the tables grow while the pages go by (2 bytes a packet), and are written once, straight into the finished prefix, with room behind it for the moves so that naming it needs no second copy. Measured with every limit nearly reached at once (5,999,984 packets, 387,098 pages, every one of them ending inside a packet): 57 MB in Node, assuming nothing is freed while the prefix is written, and 52 MB over the idle Worker in workerd. If 64 MB can't be met at 6,000,000, lower the packet limit until it is, and say so in the report.
- **Refused** (each with its reason): pages of more than one serial number (chained or multiplexed); not Opus; OpusHead version not 1, or channel mapping family not 0 (more than stereo was never tried in `AVPlayer`); audio not starting on a fresh page after OpusTags; a packet over three pages; a page continuing a packet that isn't open, or the reverse; a file ending inside a packet or a page; pages after the end-of-stream page; a packet that is not valid Opus audio (empty, a code 3 packet of one byte, over 120 ms); **a packet over 61,440 bytes** (RFC 7845's limit; the size table is 16-bit and the spike wrapped it silently, checked: a 70,000-byte packet gave a wrong index); granule positions that disagree with the packets' lengths on any page but the last (holes); **a first granule position that isn't the first page's own samples** (`base ≠ 0`: a recording cut from a live stream; `probeOgg` then reports a longer book than there is); a last granule position beyond the packets; nothing to play; over a limit.
- **The view's length must equal the row's `duration_seconds` within 0.05 s**, else `refused: 'length differs from the scan'`. The app's timeline keeps the server's numbers, and this is what makes the two agree.
- The MP4 itself, as the spike writes it: `stz2` with 16-bit sizes (or a constant-size `stsz` when all packets are one size), one `stts` run per change of packet length, `stco` (32-bit; `co64` is dropped with the size limit), `sgpd`/`sbgp` `roll` for 80 ms of pre-roll, an edit list for the pre-skip and the end trim, version-1 boxes when the track is longer than 2^32 samples (24.8 hours). **That last path the spike never ran in `AVPlayer`**: its file was ten hours. ffprobe reads a 27.8-hour view correctly (checked); the simulator test below is required.

## Serving

1. One D1 query gives the audio row with its view (`LEFT JOIN`); the folder comes as today. Check the version. HEAD stops here.
2. The part of the Range inside the prefix comes from R2 with a ranged `get`. A missing R2 object: 404, and the row is set to `failed` with `next_try_at = now` so it is rebuilt.
3. The part past the prefix is **one Range read of the original**, through `resolveProbeUrl` and `fetchWithHeaderTimeout` (so `fetchLink` renews a pCloud link that answers 410), with one retry on a hang or a 5xx, as `streamAudio` does. This is the same for pCloud, S3, WebDAV and filedn: the view never answers 302 and follows none.
4. That response must be a 206 whose `Content-Range` is exactly the range asked for, with the total equal to `source_size`. **Wait for its headers before sending ours**: anything else cancels it and answers 502. A total that differs from `source_size`, in a 206 or in a 416 (a replacement shorter than where the range starts), also sets the row to `failed` with `next_try_at = now` (the file was replaced; the rebuild will refuse it). A 200, a short range or an error is only a 502: one odd answer from a backend must not cost a view.
5. `moves` are kept in a small per-isolate memo by version (at most 8 entries and 8 MB; oldest out). `planRead` widens the read by at most one page header and one packet piece when a move straddles an end of the range.
6. No move inside the range: the storage body is piped through natively (`FixedLengthStream`, as the spike does, the prefix first with `preventClose`). Else the spike's `Mover`, with a 64 KiB BYOB buffer, awaiting each write. A body that ends short errors the stream, which is what `AVPlayer` retries by itself.

**No R2 byte cache and no background warm in this version.** The session track route the app streams from doesn't use them today either. They would add the one unsafe thing here (chunks keyed by audio id alone, so a stale chunk under a fresh index is garbage), a seam in the middle of a body, and 4 MiB buffers per warm in the shared isolate, for a gain of well under a second on some resumes. Come back to it only if the real-book test shows starts are slow, and then with chunks checked against the view's version.

## In the app

- `AudioTrack` reads `mp4` (`contentPath`, `size`, `version`). `Book.needsDownload` is "some track can't stream and has no `mp4`".
- **Minimum iOS.** The app's minimum is iOS 18; the spike ran on the iOS 27 simulator and the phone test on Joseph's current iPhone. Opus in MP4, `stz2` and the `roll` group on iOS 18 are unproven. Until the iOS 18 test below passes, the app uses `mp4` only on iOS 26 and later, and on older systems behaves as if the field were absent. If only `stz2` fails there, switch the index to the 32-bit `stsz` (about 2 more bytes a packet) and bump `index_version`.
- `StreamResolver.sources`: a complete local file first, as today. Then fetch `access` **before** judging the format, and judge by its tracks (they are re-read from the server after a refusal; the `Track` in the timeline can be stale). The file has `mp4`: offer the session's view address, then the signed-in view address with `?token=`. No `mp4` and a type that can't stream: `needsDownload`, as today. With `isAhead` there is no session, so only the signed-in address, as today.
- **Never fall back from the view to streaming the Ogg.** When both addresses are refused the existing ladder runs: a new session or token, the tracks read again. If the file then has no `mp4` (the view is gone), it ends as `needsDownload`; if it has another version, that one is opened at the same place.
- **A view that goes away in mid-play** (rebuilt, or the file replaced): requests for the old version answer 404. By PLAYBACK.md §12 `AVPlayer` shows that as waiting, not as an error, so the 20 s rung finds it and rebuilds with fresh tracks. Up to 20 s of silence, on an event that happens only when the index code changes or a file is swapped. Accepted.
- **`needsReadingThrough` goes by the file that is opened, not by the track.** For a local file that is its path extension (`.m4a`, `.m4b`, `.mp4`: no). `QueueDriver.openNextSource` uses `slot.file.mimeType` today, which for these tracks still says Ogg.
- The timeline keeps the server's `duration`; the server guarantees the view's is the same.
- **Downloads take the view when the track has one** (decided: the copy opens at once and seeks exactly, where a local Ogg needs the read-through option and 2–3 s before its first seek; and a finished copy needs nothing from the server afterwards). From the signed-in address with a Bearer header, not `?token=`. Saved with the extension `.m4a`. The record keeps `version` and `mp4.size`; complete means the size on disk equals it. A resume sends `If-Range` (URLSession does when it has the ETag); a 404 or a 200 on resume means start again from fresh tracks. A copy downloaded earlier as Ogg stays and is opened with the read-through option. Other servers, and files with no view: the original, as planned.

## Dropped from the first draft, and why

- Six parallel parts with CRC re-sync: nobody waits on the cron, a slow backend is slow either way, and one read needs one buffer and no merge.
- `tryServeByteRange`, `streamAudio` and the background warm for the view's reads: see "Serving".
- Following a 302 ourselves: the probe address is already the storage's own, for every backend.
- A lease per row: one global lease also bounds memory.
- Cleanup in the delete routes: one daily sweep covers every path, the ones nobody remembered included.
- "At most N tries": a growing pause up to a day, for ever.
- The fingerprint of size, `ino` and code version as the name: the hash of the index itself is the honest name of the bytes.
- `co64`: files near 4 GiB are refused instead (the spike's chunk offsets were 32-bit before that point anyway).

## Required tests

The spike's `opus-mp4.mjs` stays in pholia-ios as the reference. Server tests are plain scripts run with `npx tsx` (no new dependency), kept in the repo; the fixtures are generated, never real books. The build report lists every item of this document that was not built or was built differently, with the reason.

1. **Same index as the spike**: for a set of generated Ogg files, the port's prefix and moves are byte-identical to the spike's `buildIndex` with `stz2`. The set: ordinary pages; 17 segments a page (many split packets); packets of exactly 255, 510 and 765 bytes; 1–3 byte packets; one packet a page; OpusTags over hundreds of pages and OpusTags ending on a 255 boundary; empty pages; an end trim; no end-of-stream flag; packets up to 60,000 bytes; constant packet size.
2. **Same audio**: for each, `ffmpeg -c copy -f data` gives the same packets from the view as from the original, and ffprobe's duration equals `meta.seconds`.
3. **Ranges**: 400 random ranges of each view, served by the real route in `wrangler dev` (ranges inside the prefix, across its end, across moves, `bytes=-n`, the last byte), equal the same bytes of the view built whole; status, `Content-Range` and `Content-Length` exact; 416 past the end; HEAD equals GET's headers.
4. **Refusals**, each with its reason: a 70,000-byte packet in two pages; a first granule 100 s in; a last granule beyond the packets; a hole; two streams chained; junk before the first page and between pages; a file cut inside a page and inside a packet; a packet over three pages; a zero-length packet; OpusHead with mapping family 1; Vorbis; over each limit (the scan must stop at the limit, not after).
5. **Failure is not refusal**: a storage that closes the connection half-way, answers 200, answers a 206 for another range, or hangs gives `failed` with a later `next_try_at`, and a later tick builds the view. The same during serving gives 502 before any header, or an aborted body, never wrong bytes.
6. **Memory**: a generated file at the packet limit with varied packet sizes builds under 64 MB (peak `arrayBuffers` + heap in Node, and one run in `wrangler dev`).
7. **Longer than 24.8 hours** (version-1 boxes): a generated 28-hour file; ffprobe reads the right length; **real `AVPlayer` in the simulator** opens it and seeks to 27 h with the right sound (the spike's clock audio).
8. **Lease and attempts**: two ticks at once build one file between them; a build that throws leaves `attempts` and `next_try_at` moved; a row whose file changed size is reset and its old address answers 404 at once.
9. **Rebuild under a listener**: bump `index_version` with a view open; the old address serves until the rebuild lands, then answers 404; the app (simulator) goes on at the same place within the ladder's limits. Then delete the view and see the app end at `needsDownload`.
10. **`If-Range`**: the right ETag gives 206; a wrong one gives 200 and the whole view.
11. **Tenancy**: a session of tenant A can't open a view of tenant B's file by any combination of ids; a signed-in user of B gets 404 for A's item; an episode session and a podcast item get 404; a wrong `fileId` with a real version gets 404.
12. **Nothing else moved**: the plain file route and session track route answer byte for byte as before for the same Ogg file (GET, HEAD, Range); an item with no Ogg file runs no extra D1 statement; the item detail of a strict client's fixture is unchanged but for the new key.
13. **Sweep**: an object with no ready row is deleted, one with a row is kept.
14. **Real `AVPlayer` in the simulator against local Rhapsode**: seeks across a ten-hour book, a book of several Opus files (the boundary), 3×, a file with many split packets, a download of the view played offline.
15. **iOS 18**: items 7 and 14 on an iOS 18 simulator or phone. Only the iOS 27 runtime is installed on this Mac today. Until this passes, the iOS 26 gate stays.
16. After the deploy, with Joseph's yes: one real book from pCloud and one from the WebDAV NAS, on a phone just restarted (the simulator's short silence after a boot was never explained), then on mobile data.

## Built (2026-12-26): the server's half

How to run the tests (each about a minute or less, no simulator, nothing leaves the Mac):

- `npx tsx scripts/opus-mp4/index.test.ts`: 1, 2, 4, 6 in Node, 7 with ffprobe. Needs ffmpeg and the spike.
- `npx tsx scripts/opus-mp4/server.test.ts`: 3, 5, 8, 9 (the server's side), 10, 11, 12, 13, through the real routes in local workerd. For 12 it also runs the code from before this feature (commit `38a6d18`) on the same data and compares the answers.
- `npx tsx scripts/opus-mp4/server.test.ts memory`: 6 in workerd, read from its inspector.
- `npx tsx scripts/opus-mp4/local.ts`: a local Rhapsode with ready books, for the app work. It prints the address, the account and how to rebuild or remove a view.

Different from the reviewed text, and corrected above: `getMp4Target` instead of `getStreamingTarget`; one pass that builds the tables instead of scan arrays; a limit on changes of packet length; a 416 with another total counts as a replaced file. Also refused, although not on the list: a second beginning-of-stream page with the same serial number, and a file with no granule position at all. A kept `reason` never holds an address (a fetch error can quote a storage link).

**Don't put these tests back on plain `wrangler dev`.** Its inspector proxy sends wrangler's own node process a local HTTP request for every console line and inspector message; a few thousand quick requests, or a test polling the inspector, used up the Mac's ports (about 27,000 sockets). `scripts/opus-mp4/dev.mjs` starts the same server without that proxy, and the harness counts sockets and stops a run that passes 500.

## Review (2026-12-26)

What was checked by running the spike's code on generated files (`node`, nothing built): the index is right on every page shape in test 1 above, at 1, 6 and 23 parts, with ffmpeg reading identical packets and 300 random ranges each matching. What changed, and why:

- **A wrong index, silently**: a packet over 65,535 bytes wraps the 16-bit size table. Now refused at 61,440.
- **A dropped connection refused a book for good.** Short reads are now failures and are retried; only a file that really ends inside a page is refused.
- **Length**: a file whose first granule isn't zero-based got a view shorter than the scan's duration. Refused, with a general check that the two lengths agree.
- **Memory and limits**: limits are enforced during the scan, pages are limited too (one packet a page would have cost 30 MB of page tables), a 64 MB budget must be measured, one build at a time.
- **A crashing build would be retried every two minutes**: the attempt is written before the read.
- **Rebuilds and replaced files under a listener**: the version is in the address, so mixed bytes are impossible and the failure is a clean 404; old views serve through a version bump; every read checks the file's total size.
- **Storage reads**: the draft's `streamAudio` path can't serve WebDAV (it resolves to our own proxy address) and answers 302 for S3; the probe address serves all four backends with one code path. The byte cache and its warm are out (unsafe as keyed, and of little use to a player that asks for "from here to the end").
- **Authorisation** is spelled out for both addresses; errors before our headers are a 502, not a broken 206.
- **The app**: the stream-or-not decision moves after the fresh tracks are read; a local file's handling goes by its extension; downloads take the view, with `If-Range` making a resume safe; an iOS 26 gate until iOS 18 is tested.
- **Untested paths named**: version-1 boxes (books over 24.8 h), iOS 18, more than stereo (refused). What `AVPlayer` does with the `ETag` is not known and nothing here depends on it.

## Questions for Joseph

1. **iOS 18.** Do you have a phone or iPad on iOS 18 to try, or may the iOS 18 simulator runtime (about 8 GB) be installed on this Mac? Until one of them plays a view, Opus books stream only on iOS 26 and later.
2. **Very long single files.** A single Opus file over about 33 hours stays "download to play". If you have such books and want them streamed, the limit can be raised later at the cost of memory work. (`SELECT COUNT(*), MAX(duration_seconds)/3600 FROM audio_files WHERE format = 'ogg' AND codec = 'opus'` on prod says whether it matters.)
