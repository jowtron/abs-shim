# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ABS_shim — a 100% serverless Cloudflare-native backend that mimics the Audiobookshelf (ABS) API so official and third-party ABS clients (web UI, ShelfPlayer, Pholia, mobile apps) can talk to it without modification. Driver: resilience while the user's self-hosted ABS Docker server is down. Stack: Cloudflare Workers (Hono on TypeScript), D1 (SQLite), Durable Objects, Workers Cache API, optional R2.

**Its public name is Rhapsode (since 2026-10-14), at `https://rhapsode.jderrick.app`.** Joseph: "it kind of sounds like it acts as something between a real abs server and the frontend". A rhapsode recited Homer; the word means "song-stitcher". Only what people SEE was renamed: page titles, /admin, the landing page (`src/lib/landing-html.ts`, his own gold headphones icon kept), `web/og.png`, `web/manifest.json`, Pushover titles, the passkey RP *name*, the email sender name. Everything nobody sees keeps the old name on purpose: the Worker `abs-shim`, D1 `abs-shim-db`, R2 `abs-shim-covers`, this folder, the GitHub repo, the memory directory. See "Two hostnames" below before touching routing.

## Two hostnames (2026-10-14)

Both `rhapsode.jderrick.app` (canonical) and `abs-shim.jderrick.app` (the old name) are custom domains of this one Worker (`wrangler.toml` `routes`). **The old hostname must keep answering apps indefinitely**: saved logins in Pholia, ShelfPlayer and other ABS apps, the wharf nodes' `SHIM_URL` (abbcrawl, abbcovers, still the old host), the pcloud-health timers' `REPORT_URL`, all point there. A blanket redirect would break every one of them: fetch drops `Authorization` on a cross-origin redirect, a CORS preflight can't follow a redirect, and a POST turned into a GET loses its body. So `oldHostRedirect()` in `src/index.ts` 301s only a browser opening a PAGE on the old host (GET/HEAD with `Sec-Fetch-Mode: navigate`, which apps never send), excluding `/api`, `/public`, `/ops`, `/auth`, `/socket.io`, `/feed` (with or without the `/audiobookshelf` prefix). An app hitting `/` without that header gets the landing page as before.

Things bound to a hostname, and where each stands:
- **/admin passkeys** have RP ID = the hostname, so the one made on `abs-shim.jderrick.app` doesn't work on the new name. Sign in with the password there and add a new one (needs the current password).
- **Cookies** are per host: /admin on the new name needs a fresh sign-in.
- **/ops** stays on the old hostname: its Cloudflare Access application covers that hostname only (and `requireOpsAccess` refuses a request with no Access JWT, so the new host's /ops is closed, not open).
- **pCloud OAuth** builds `redirect_uri` from the request's origin, so connecting pCloud from /admin on the new name needs `https://rhapsode.jderrick.app/api/admin/storage/pcloud/callback` added to the pCloud app's redirect URIs (Joseph's, in pCloud's developer console). Joseph added it on 2026-10-17.
- **Turnstile**: the widget's domains list gained `rhapsode.jderrick.app` on 2026-10-14 (API PUT preserving its other settings).
- **`PUBLIC_ORIGIN`** (secret) is `https://rhapsode.jderrick.app` since 2026-10-14; the code's fallbacks say the same. It's what wharf jobs fetch audio from and what Pushover links open.
- **Pholia's saved servers** (the `abs_servers` vault rows in `pholia-accounts`) were moved to the new host for all three rows on 2026-10-14 at Joseph's request. A device already signed in keeps its old `pholia_server` until it next signs in from the vault. Pholia's offline-audio cache keys include the host, so a device that switches finds its earlier downloads gone (they re-download; the old entries just take space).
- **VAPID** `sub` stays `https://abs-shim.jderrick.app` (`DEFAULT_SUBJECT` in `src/lib/push.ts`): it's only a contact, subscriptions are bound to the key, and nothing gains from touching push.

Storage backends are pluggable via `StorageAdapter`: filedn-public, S3-compat (R2/B2/AWS/Wasabi), WebDAV (NAS), pCloud OAuth. Multiple backends per library are supported.

## Common commands

```
npm run dev               # local wrangler dev on :13380 (also exposed via Tailscale Serve)
npm run typecheck         # tsc --noEmit (strict, exactOptionalPropertyTypes ON)
npm run deploy            # wrangler deploy to <your-shim>.workers.dev
npm run db:migrate        # apply migrations to remote D1
npm run db:migrate:local  # apply locally
npm run db:seed:local     # re-seed two books locally (DELETE-first)
npx wrangler tail --format pretty   # live prod request logs (use for debugging strict clients)
```

## Architecture

**Worker entry**: `src/index.ts`. Outer `fetch()` strips the `/audiobookshelf/` prefix that the bundled Nuxt UI hardcodes, then routes via Hono. `app.notFound` branches on path: `/api/*` and `/auth/*` return JSON 404 (critical for strict clients), everything else falls through to `[assets]` SPA.

**Routes**: `/login`, `/api/authorize`, `/api/me`, `/api/items/*`, `/api/libraries/*`, `/api/admin/*`, `/api/session/*`, `/public/proxy/*`, `/admin` (UI), plus a Socket.io stub via `ListeningSessionDO`. Other DOs: `SignupRateLimitDO` (per-IP signup throttle), `ArchiveExtractDO` (zip extraction jobs). Auth middleware (`src/auth/middleware.ts`) accepts Bearer header, `?token=` query, or `accessToken` cookie. Cookie is refreshed on every `/login` AND `/api/authorize`.

**WebDAV, three ways it broke on one afternoon (2026-09-05).** All fixed, all worth knowing:
1. **Never probe through the proxy URL.** `resolveProbeUrl` used to return the signed `/public/proxy/...` URL, so the prober made the Worker fetch *its own hostname* — the edge answers that with **522**, while the identical Range request from a laptop returned 206 in 380 ms. It now returns the backend URL plus a `headers` field on `ResolvedUrl` (Basic auth), threaded through `probeM4b`/`probeMp3`/`probeOgg` and every internal range read. Miss one internal call and you get a **401 on a big file only**, because the first read succeeds and the follow-up read of a tail-placed moov is the one without the header. Client streaming still must use the proxy: a URL handed to a player can't carry a credential.
2. **A server URL with no scheme.** `dav.example.com/` was accepted by the attach form and made every `new URL(path, base)` throw `Invalid URL string`, reported as a scan error naming nothing. `normalizeWebdavBaseUrl` now prepends `https://` and validates, both at attach time and in the adapter constructor, so rows already stored that way are repaired on read.
3. **Depth: infinity refused** — see below.

**Downloading a book (2026-10-04).** /admin's "Show books" rows have a Download button. It navigates to the ordinary streaming route with `?download=1` (`/api/items/:id/file/:fileId`), which adds `Content-Disposition: attachment` with the file's own name; the admin items list carries `file_ids` (ino or index, play order) so a multi-file book downloads one file at a time. A backend that answers with a 302 (S3, legacy filedn) can't carry the header, so the browser names those files itself.

**Folder picker** (`POST /api/admin/storage/browse`, owner-only): lists one level of an S3, WebDAV or pCloud backend from credentials passed in the body, before anything is saved, so attaching asks you to pick a folder instead of typing a path. S3 needs `S3Adapter.listDirectory` (a delimiter listing) because `listFolder` is prefix-recursive and file-only, which shows a bucket root as a flat object dump and no folders at all.

**WebDAV depth** (`src/storage/webdav.ts`): `walkAudiobookFiles` tries one `Depth: infinity` PROPFIND and falls back to a bounded breadth-first walk of `Depth: 1` requests when the server refuses it. RFC 4918 lets a server decline (403 + `propfind-finite-depth`), and Joseph's NAS answers `400 Invalid depth: only 0 and 1 are allowed`, which failed the entire scan before 2026-09-05. Keep the infinity attempt: it is one request instead of one per folder. The fallback stops at 400 folders / 8 levels so a folder pointed at a whole NAS share can't burn the Worker's subrequest budget.

**Storage adapters** (`src/storage/`): `adapter.ts` defines the interface — `resolveUrl`, `resolveProbeUrl`, `listFolder`, optional `walkAudiobookFiles`. `factory.ts` builds an adapter from a `library_folders` row. The adapter for streaming is invoked from `src/storage/resolve.ts` — it falls back to `audio_files.filedn_url` when `rel_path` is null (preserves backward compatibility with the original seed).

For backends that can't 302 directly (WebDAV), `proxy-url.ts` mints HMAC-signed self-Worker URLs and `index.ts` has a `/public/proxy/:folderId/*` route that validates the signature and proxies bytes. Streaming through a Worker is fine — once you `return` a `Response` with a `ReadableStream` body, CF's edge runtime pipes bytes without using your Worker's CPU budget.

**Scanner** (`src/scanner/scan.ts`): `runScan()` enumerates folders for a library, calls `adapter.walkAudiobookFiles`, probes each new m4b via `src/prober/m4b.ts`, and inserts library_items + book_metadata + audio_files + chapters in one D1 batch. Public-URL adapter throws `ListingNotSupportedError` (filedn has no listing API). `addBookByPath()` is the per-file alternative.

**Prober** (`src/prober/m4b.ts`): pure-JS MP4 atom walker, reads moov via Range requests, extracts mvhd duration, udta/meta/ilst tags (incl. `----:<mean>:<name>` custom tags), covr cover. No FFmpeg.

**mp3 chapters**: `src/prober/mp3.ts` reads ID3v2 `CHAP` frames (how single-file mp3 audiobooks carry chapters); `mp3Chapters()` in the scanner merges them across a folder of files (a file without CHAP is one chapter). `reprobeItem` dispatches mp3 items to `reprobeMp3Item`; "Re-probe books missing chapters" in /admin includes 1-chapter books for exactly this case.

**Recently Added** (`buildPersonalizedShelves`): newest-first, but a run of same-series books added within 30 min is shown Book 1 first.

**Series** (`src/lib/series.ts`): `deriveSeries()` fills `book_metadata.series_name/series_sequence` at scan time and on reprobe (only when NULL). Tags first (`----:com.apple.iTunes:SERIES`/`SERIES-PART`, `©mvn`/`©mvi`, `tvsh`/`tves`, `©grp`), then a folder/title heuristic for AudioBookBay-style "Title Series, Book N - Author" folder names. Minified `seriesName` is emitted as `Series #N` like real ABS; Pholia parses that for its "Book N" badge. Metadata lives only in D1 — the files on pCloud are never rewritten.

**The page at `/admin`** (rebuilt 2026-12-29, direction A "Rooms"): static files in `web/gui/`, served at `/gui/*`; `src/lib/gui-html.ts` is only the shell and the headers, for `/admin`, `/account`, `/signup` and `/reset` (`gate.js` draws the last two and the sign-in). No build step and no framework: ES modules, one per area (`home`, `library`, `connect`, `podcasts`, `music`, `radio`, `add` + `upload`/`abb`/`audible`, `apps`, `people`, `account`, `server`), with `core.js` holding the shared parts (`api()`, `esc()`, sheets, toasts, the router, the `acts`/`submits`/`changes` tables that `data-act`/`data-submit` attributes name) and `tokens.css` the colours and fonts (the serif for names is one token there). Routes are hashes: `#/home`, `#/libraries`, `#/library/<id>/<tab>`, `#/connect/<id>/<provider>/<step>`, `#/radio`, `#/add/<way>`, `#/apps`, `#/people`, `#/account`, `#/server/<part>`. Rules:
- **The CSP refuses inline scripts, inline styles and `style=` attributes**: set styles through the DOM (`el.style.x = …`), handlers through `data-act`. Adding an outside host means adding it in `gui-html.ts` and saying why there. Turnstile is allowed only on `/signup` and `/reset`; libarchive (zip and rar) is our own copy in `web/gui/vendor/libarchive`.
- Everything that comes from tags, feeds, stations or people goes through `esc()`.
- The page only HIDES what a role can't do; the tiers are the routes' ("Roles inside a tenant").
- A new module goes in `MODULES` in `gui-html.ts` (a test compares them).
- The landing page tells of the built-in LibriVox library (Joseph, 2026-12-29). Nothing about AudioBookBay or debrid on the landing page, its head, the share picture or `/api/capabilities` (a test greps).
- `/api/admin/libraries/:id/last-scan` (table `library_scans`, migration 0042) keeps the last report of each audiobook library. A scan still lives inside one request, so the page says to keep it open. Each book is in the library as soon as it has been read. Music differs: its Worker scans by itself, and albums enter during the first scan after about a minute.
- `POST /api/admin/storage/folder/:id/test` tries saved storage; a storage's error text always goes through `tidyStorageError` (S3's XML repeats the access key id).
- Music and radio come from the music Worker's `/music/api/*` on the same origin. Stations belong to a person, not a household.
- Your account has "Plays on ListenBrainz" where music is on (`/music/api/listens`): a person's own ListenBrainz token, which the music Worker checks, seals and never gives back. It is there and not under Apps because it goes for every app the person plays in. The card says that listens are public; keep that. A music Worker without the route (404) leaves the section out, so either Worker can be deployed first. Behaviour and limits: the music server's README, "Plays sent to ListenBrainz".
- **Check it with `npm run check:browser` in the music server's folder** (`RHAPSODE_DIR` = this checkout): both Workers together with an invented household, in Chrome and WebKit, four people, every screen at four sizes, contrast and touch sizes included. `npx tsx scripts/music/server.test.ts` here covers the routes. `node --check web/gui/*.js` is the quick syntax check.

**Fetch-from-URL + zip extraction** (pcloud_oauth folders only). `POST /api/admin/storage/folder/:id/fetch-url/start` asks pCloud to pull a direct URL itself (`downloadfileasync`); the browser polls `/progress`, which `stat`s the target and compares to the source's Content-Length (pCloud's `uploadprogress` never reports these jobs), then `/finish` registers via `addBookByPath`. Zips are handed to `ArchiveExtractDO` (`src/do/archive-extract.ts`, reader in `src/archive/zip.ts`): it Range-reads the central directory, streams each audio entry through `DecompressionStream('deflate-raw')` into pCloud's chunked upload, one alarm per entry. pCloud's own `extractarchive` API is broken (3006 on everything) — don't retry it. rar is not extracted server-side.

**Deleting an item only deletes the files D1 knows about.** `DELETE /items/:id?deleteFiles=1` walks `audio_files`, so anything that landed in that folder *after* the item was scanned survives, the folder isn't empty, and `folderDeleted` comes back false — then the next scan registers the leftover as a book of its own. That is exactly how a one-part "Dawnlands" appeared after a cleanup (2026-09-06). **Check `folderDeleted` in the response**: false means something is still in there.

**Duplicate books, and why the scanner can't prevent them.** Registration is idempotent per `(folder_id, rel_path)` — migration 0006 — so grabbing one release twice into *different* folders gives two library items, correctly, because at that level they are two different books on disk. `GET /api/admin/libraries/:id/duplicates` groups items by title+author, flags `acrossBackends` (one copy per backend is usually deliberate — Joseph keeps Flybot on both — while two copies on ONE backend is the accident) and reports every group larger than one, with each copy's path, file count, length and size, since the copies are often *partial* (a resumed grab splits the parts) and the longest one is the keeper. /admin's "Find duplicates" button per library renders it.

**AudioBookBay grabs through Real-Debrid or TorBox, and the ABB catalogue.** Full notes in `docs/ABB.md`: read the relevant part before touching `src/lib/abb*.ts`, `realdebrid.ts`, `torbox.ts`, `debrid.ts`, `src/routes/abb.ts`, `scripts/abb-covers.py` or `wharf-project/{abbcrawl,abbcovers}`. The rules that must hold:
- A household needs the switch (`acquireAllowed`, `src/lib/acquire.ts`; off by default, /admin → All accounts): every `/api/admin/abb` route but `GET settings` refuses without it, and so must any new code that uses the listings or a torrent service. `GET settings` stays 200 for everyone, and its `canGrab` never depends on the switch: Pholia's podcast tools hang on it. Test: `npx tsx scripts/acquire/server.test.ts`.
- The grab is browser-driven (`resolve` → `torrents` → file picker → `fetch-url/*` per link), from /admin and Pholia's Add screen through the same routes: keep the two repos in sync.
- Grabs **never auto-delete** a debrid torrent (success, cancel, error, stall): it is the only retry path. Only the panel's Delete and deselecting files delete.
- Destinations come from `abbPlanDest` (same code in both UIs): **never flatten** a multi-file destination, and name folders from RD's `original_filename`, never `filename` (that is the selected file's name).
- `abb_grabs` remembers which folder an info hash landed in; ask `GET /api/admin/abb/grabs` before adding, so a second pass tops the book up instead of filing a new one.
- After a grab where any file didn't register, scan the library (that picks up mp3 releases); never unconditionally.
- TorBox is used when the tenant has `torbox_token` (`src/lib/debrid.ts`), made to answer in Real-Debrid's shape (file ids +1, per-file ids `"<torrent>:<file>"`). A real TorBox grab end to end has not been run yet.
- ABB search queries must be lower-case. **ABB firewalls an IP that fetches in bursts**, for days: the cron crawler is deliberately timid, test a new node with ONE curl, and the crawler calls `abbFetchRaw` (no hidden retries).
- Catalogue nodes (only stereo-nz since wharf-syd-1 was deleted) sign in with per-node keys made in /admin → Catalogue → Node keys (`X-Node-Key`), never the owner's password.
- Cover runner: the host answering with any status, bytes that don't decode, NXDOMAIN and TLS errors are permanent; no answer and `EAI_AGAIN` (MagicDNS SERVFAIL bursts) stay pending. An orange node dot in /admin usually means idle.

**Never remux Opus books to WebM** (tried and reverted 2026-09-07, story in `docs/OPUS_WEBM.md`). ffmpeg writes no real Cues index for audio-only WebM, so WebKit can't seek it and falls back to downloading the whole file; Ogg only costs a slow start. When flipping any file's container: purge its R2 byte-cache chunks before AND after the D1 update (`scripts/purge-audio-chunks.py`) and give the row a fresh random `ino`. `src/prober/webm.ts` is kept and correct.

**Opus/Vorbis** (`src/prober/ogg.ts`): OpusHead/OpusTags (or Vorbis headers) from a head Range read, duration from the last granule (48 kHz for Opus, minus pre-skip), CHAPTERnnn/CHAPTERnnnNAME chapters, METADATA_BLOCK_PICTURE cover, narrator from NARRATOR/PERFORMER/COMPOSER (ffmpeg maps ©wrt to COMPOSER). Scanner, `addBookByPath`, `fetch-url/finish`, reprobe and the cover fallback all dispatch on `.opus|.ogg`; rows use mime `audio/ogg; codecs=opus`, format `ogg`, no moov cache.

**Opus books as MP4 for the iPhone app** (`docs/OPUS_MP4.md`; built 2026-12-26, read it before touching any of this). `AVPlayer` can't seek in a streamed Ogg file, so an Ogg Opus book is also served as a virtual MP4: an index built once by the cron (`runMp4Tick`, `src/lib/mp4-views.ts`; table `mp4_views`, R2 `mp4index/`) in front of the original's own bytes. Nothing stored changes, and every other client gets the original as before. This is not the WebM remux above. Rules that must hold:
- The `mp4: {contentUrl, size, version}` field on a track is a contract with the native Pholia app: add to it, never rename. No field = no view.
- The version in the address names the exact bytes. Any change to what `src/lib/opus-mp4.ts` writes needs `INDEX_VERSION` bumped, or old and new indexes are never told apart.
- **Swapping a file needs a fresh random `ino` for views too**: a view is tied to its file by `size_bytes` and `ino` only, so a replacement of exactly the same size with the old `ino` would be served through the wrong index.
- Read the original through `resolveProbeUrl`, never `resolveStreamUrl` (WebDAV's is our own proxy: 522), and never through the R2 byte cache (its chunks are keyed by audio id alone).
- A refused file (`mp4_views.reason` says why) is tried again after "Re-probe" in /admin; a failed one by itself, at most daily.
- Tests: `npx tsx scripts/opus-mp4/index.test.ts` and `server.test.ts`; a local server with ready books: `local.ts` there. They never run the cron as a whole, and don't use plain `wrangler dev` (its inspector proxy ate the Mac's ports; see the document).

**Passkeys** (`src/routes/passkeys.ts` at `/api/auth/passkey`, primitives in `src/auth/webauthn.ts`, migration 0009). A TypeScript port of Pholia's WebAuthn functions (ES256 only, pure Web Crypto + a minimal CBOR decoder — npm WebAuthn libs need Node Buffer). Register is auth-only (a passkey is a second door into an existing account, never account creation) and since 2026-10-14 also needs the current password, and a password reset removes them all ("Passwords" below); sign-in is discoverable (no username) and issues the same access/refresh tokens + `accessToken` cookie as `/login`. Hardened beyond Pholia's version: the RP ID comes from the request URL's hostname (never the Origin header) and every authData's rpIdHash is checked. The /admin login card shows "Sign in with passkey" when the browser has a platform authenticator; a Passkeys card lists/adds/removes the signed-in user's passkeys. Verified with a synthetic ceremony (real P-256 signatures, tampered signature rejected) — see the 2026-09-02 session.

**Audible import** (`src/routes/audible.ts`, `src/lib/audible-delivery.ts`, `src/routes/audible-node.ts`, wharf project `wharf-project/audible/`). Full notes in `docs/AUDIBLE.md`. The download and decrypt run on wharf (project `audible`, on stereo-au, reached through the `WHARF_ROUTER` binding + `ROUTER_TOKEN`); AAXC is asked for first since 2026-10-16 (Audible's AAX server gives ~12 Mbit/s per connection from anywhere). Since 2026-10-15 every library can use it (the instance owner allows each in /admin → All users): the node stages each title in R2 `abs-shim-audible-staging` and posts `/api/audible-node/staged` with a per-sync token, and the shim delivers it into the library's own storage: pCloud pulls it (`audibleDeliveryPump`), S3 and WebDAV get it pushed in 64 MiB pieces across cron ticks under leases (`audiblePushPump`). Rules:
- Never rclone straight to pCloud from stereo-au (37 KB/s); Cloudflare refuses one upload over 100 MB to a host it proxies, hence the pieces.
- Never replace a file a library item registers, nor one we didn't write (`first_write_at`).
- Handler changes: re-register and approve (hash-pinned); keep `timeout_ms` at 48 h (6 h silently killed a 114-title sync).
- After changing the pumps, grep the dev log for `pump failed` / `push failed`.

**Pholia is not bundled here (but does call shim-only routes).** Pholia (github.com/jowtron/pholia) has its own Cloudflare Pages deploy at pholia.jderrick.app (Pages project `pholia` on the Josephderrickrepairs account, alias pholia-3fd.pages.dev; the old pholia.pages.dev is a separate Pages project `pholia` on the josephderrick@gmail.com account `a4b6a5d5…`, with its own June-era `pholia-accounts` D1, that stopped updating in June because the repo's `wrangler.toml` names the other account's D1, so every push there sits "Idle"; since 2026-10-17 it serves only a "Pholia has moved" page (direct upload, deployment `e351572f`) after Amy's old home-screen icon kept saying "Could not reach server") with its own D1 database (`pholia-accounts`) backing a passkey-protected saved-server vault. WebAuthn passkeys are bound to RP ID = the browser's hostname, so re-hosting Pholia under `/pholia/` on the shim would break every existing passkey (users would have to re-register on the shim hostname). The /admin UI's "Open Pholia" mints a fresh access token via `/api/authorize` and opens pholia.jderrick.app with `#connect=<base64url {s,u,t}>` in the fragment (never sent to a server, stripped by Pholia on arrival) — Pholia adopts it as its ABS session, so a member never types a server address. **iOS home-screen apps have their own storage partition**, so that session does not survive "Add to Home Screen"; Pholia handles it (2026-09-05) by baking the server + username into the manifest's `start_url` and by offering a passkey right after the hand-off whose vault entry stores the *token* (rotated via `/api/authorize` while the app is in use) — see the "Persistent Login" section of Pholia's CLAUDE.md before changing the hand-off payload or token lifetime (`ACCESS_TTL_SECONDS`, 30 days: Pholia's rotation window assumes ≥ 20 days). Don't try to bundle Pholia under a sub-path here. Pholia (checkout `/Users/joseph/Claude_Code/pholia/pholia`, deploys on push via GitHub Actions) detects the shim by probing `GET /api/admin/abb/settings` and shows its "Add" screen (an ABB-logo icon in the header beside search) only on a shim with a Real-Debrid token configured.

## Roles inside a tenant (2026-09-05)

Until 2026-09-05 every `/api/admin` route was open to any active member, so a member could disconnect the owner's pCloud or delete the library. Three tiers now, enforced in `src/auth/middleware.ts` and mirrored (hidden buttons only) in /admin and Pholia:

- **anyone in the tenant**: read status, scan, re-probe, warm covers, see the member roster, ABB catalogue search/browse. Scans stay open on purpose — a member who adds a book and doesn't see it needs "Scan now". Since 2026-10-14 also everything that only changes the caller's own podcast list: subscribing (`POST /api/podcasts`, OPML), follow/unfollow, "Hide episode" and showing their own hidden episodes again (see "Per-person lists" in `docs/PODCASTS.md`). And their own listening settings of a show (`skip`, `markAsFinishedTimeRemaining` in `PATCH /api/items/:id/media`, since 2026-12-25). One route has its own tier: `PUT /api/podcasts/:id/private` is for the show's followers and the owner ("Private shows" in `docs/PODCASTS.md`).
- **`requireCanAdd`** (owner, or a member when the tenant setting `members_can_add` is on — the checkbox in /admin's Library members card, `POST /api/admin/tenant/settings`): upload, fetch-from-URL, zip extract, add-by-path, ABB `resolve` + all `torrents` routes, and the whole Audible importer. A member sees only **their own** Real-Debrid torrents (`rd_torrents`, migration 0011, recorded at add time, pruned against RD's list because RD expires torrents itself; other people's ids answer 404) and only the Audible accounts and sync jobs they created (`tenant_settings` `audible_account_owners` + `userId` on job records). The owner sees everything.
- **`requireTenantOwner`**: connect/attach/remove storage, `DELETE /api/admin/items/:id` (with or without `deleteFiles`), invites, ABB settings + crawler control. `storage/status` also omits `profiles` for members.

`GET /api/admin/abb/settings` is the capability probe both UIs use: `canGrab`, `canDelete`, `membersCanAdd` (Pholia treats missing flags as allowed for older shims), `canSubscribe` (always `true` since 2026-10-14; Pholia detects per-person podcast lists by `typeof canSubscribe === 'boolean'`) and `canPreview` (always `true` since 2026-10-18: `POST /api/podcasts` takes `follow: false`, see "Shows only looked at"; Pholia then opens directory results as show pages). When adding an admin route, pick a tier explicitly — the default is "anyone in the tenant".

**`GET /api/capabilities` (2026-12-24) is a contract with the native Pholia iPhone app** (`src/routes/capabilities.ts`, any signed-in user): `{server: 'rhapsode', version, podcasts: {follows, preview, listenWithoutAds, editShowSettings, ownListeningSettings, smartPlaylists, playedEpisodes}, notifications: {apns}}`. `version` is `/status`'s `SERVER_VERSION` (the ABS version we mimic). `editShowSettings` is `canAddBooks`, the check on what is the show's in `PATCH /api/items/:id/media`; `ownListeningSettings` (2026-12-25) says that skipping and "counts as played" there are the caller's own and open to every member; `listenWithoutAds` is that plus `wharfConfigured`: change a route's tier and this must follow. **Player capabilities only: never add anything about acquiring books** (AudioBookBay, debrid, storage, uploads). Add fields, never rename one.

## Passwords: change, forget, reset (2026-10-14)

Until 2026-10-14 nobody could change a password, there was no "forgot password", an email could only be set at signup (the root account, made by `/init`, had none), and the only recovery was writing a hash into D1 by hand. Joseph: "there is no mechanism for a user to reset their password". Migration 0029, rules in `src/lib/password-reset.ts`, routes `src/routes/account.ts` (signed in) and `src/routes/password-reset.ts` (public), page `src/lib/reset-html.ts` at `/reset`.

- **Signed in** (`/api/me`, any user, own account only): `GET /account` → `{id, username, email, type, hasPassword, emailEnabled}`; `PATCH /account {currentPassword, email?: string|null, newPassword?, signOutOthers?}` → `{ok, email, passwordChanged, accessToken}`. **Every change needs the current password** (a device left signed in must not be able to move the recovery address or lock its owner out), 10 tries per account per 15 min. ABS's own `PATCH /api/me/password {password, newPassword}` is implemented too, answering as ABS does: 200 `{success:true}`, or 200 `{error}` for a wrong password. /admin's "Your account" card (every signed-in user; open until the account has an email) uses `/account`.
- **Signing in with the email address (2026-10-14).** `/login`'s `username` may also be the account's email (`findLoginAccount`, `src/auth/login.ts`), so ABS apps, Pholia, /admin and the bundled web UI all take it. Joseph tried his in Pholia and got "Invalid credentials". A real username is tried first and always wins. Emails are not unique (signup can't refuse a taken one without saying who has an account), so up to 3 accounts with that address (any case) are tried and the password picks one; if it opens more than one, the answer is 409 "More than one account uses this email address. Sign in with your username." An unknown username or email still costs one PBKDF2 against a dummy hash, so timing doesn't say which addresses have accounts. The response carries the real `user.username`; Pholia saves that, not what was typed, so its Face ID entry and caches stay under one name. **Signup requires an email since the same day** (both the invite and the approval path, `plausibleEmail`), so every new account can sign in with it and be reset; accounts from before may still have none, and "Your account" can still remove one. Joseph asked whether new users should simply use their email AS the username; no, because usernames are shown to other people (the member roster, a show's followers, "signed in as" in apps) and an email username would put every member's address in front of the others.
- **New-password rules** (`passwordProblem` in `src/auth/password.ts`, shared with signup): at least 10 characters, not the username. Older shorter passwords keep working.
- **"Forgot password?"** (/admin's sign-in card, Pholia's sign-in screen, `/reset`): `POST /api/password-reset/request {login, turnstileToken}` takes a username or an email (either case) and always answers the same `{ok, message}`, so it can't find out who has an account; the lookup and sending run in `waitUntil` so timing can't either. It emails a link (1 hour) to each matching active account that has an address (the active/locked/approved test is in the SQL before its `LIMIT 3`, so accounts that can't be reset can't crowd out one that can). Throttles share `SignupRateLimitDO` with key prefixes: 5 requests per IP per 15 min (`reset:`), 3 emails per account per hour (`reset-mail:`, so nobody's inbox can be flooded), 30 checks/completes per IP per 15 min (`reset-try:`). Without the `EMAIL` binding it answers 503 "This server can't send email".
- **Links** are `<origin>/reset#t=<secret>`: 32 random bytes, only the SHA-256 stored in `password_resets`, the secret in the FRAGMENT so it never reaches a log or a Referer (the page POSTs it to `/check` and `/complete`, and strips it from the address bar). The origin is the request's own, not `PUBLIC_ORIGIN` (that is where wharf nodes fetch audio). A link works once (`/complete` claims it with a compare-and-set before changing anything; two submits of one link → one 200, one 410), and every unused link of the user dies with any password change (the emailed ones also with an email change). A link for an account since locked or deactivated is dead.
- **The instance owner's hand-out link**: /admin → All users → "Reset link…" (`POST /api/admin/users/:id/reset-link`, `requireInstanceOwner`, 24 hours), for someone with no email; it replaces that user's earlier unused hand-out link, and the dialog's Cancel throws it away (`DELETE` the same path). Refused for pending and locked accounts.
- **Signing out everywhere.** Access tokens are stateless 30-day JWTs, so this is a STAMP: `users.tokens_valid_after` is the ms time of the last sign-out-everywhere, every token carries the stamp it was issued under (claim `gen`, 0 for none; `issueAccessToken` takes the user row), and `requireAuth` refuses a mismatch, so a stale token can't even rotate itself through `/api/authorize`. Tokens from before 2026-10-14 have no `gen` and still work for anyone never signed out. **Not an `iat` cut-off** (the first cut was): the 2026-10-14 review showed a `/api/authorize` that read the user row just before a reset committed minted a token newer than the cut-off, and tokens from the same second survived too. A reset always signs out everywhere, deletes refresh tokens and **removes the account's passkeys** (a stolen token could otherwise have planted one to outlive it). A signed-in change does it only with `signOutOthers`, then re-issues the caller's token and cookie with the new stamp, and leaves passkeys alone. **Adding a passkey needs the current password** (`register-options` takes `{password}`, same per-account budget). Changing the email deletes the links already emailed. Pholia after a reset: its saved token gets a 401, so it shows the sign-in form prefilled with server and username; signing in there with the new password also updates its Face ID vault entry.
- **Email** goes through Cloudflare Email Sending (`[[send_email]] EMAIL` in `wrangler.toml`, locked to `EMAIL_FROM` = `audiobooks@jderrick.app`, name `EMAIL_FROM_NAME`; `src/lib/email.ts`, best-effort, never throws, logs failures without the address). jderrick.app was already onboarded on this account (`wrangler email sending list`; cf-pbx's voicemail mail uses it), so no DNS change. Besides the link there are notices: "Your password was changed" to the account's address after any change, and "Your email address was changed/removed" to the OLD address. A reset also sends the owner a Pushover. Locally, wrangler dev writes each message to a temp file and logs its path.
- `/status` carries the shim extra `passwordReset: '/reset'`, which is how Pholia knows to show its link (stock ABS has none).
- **Changing the owner's password no longer touches the catalogue nodes (since 2026-10-14).** `abbcrawl` and `abbcovers` on stereo-nz and wharf-syd-1 used to sign in with jderrick's username and PASSWORD from their `.env`, so when Joseph tested the emailed reset on his own account that day both stopped. They now use node keys ("Node keys" in `docs/ABB.md`) and no password is on any node. The Mac's cover runner (`scripts/abb-covers.py` without a key) still signs in from the Keychain, so it asks again after a change; the podcast-transcribe jobs and pcloud-health timers never used the password.
- **Still open:** `/login` itself has no attempt limit (pre-existing; a limit would need care not to lock out apps retrying saved credentials). Pholia has no in-app "change password"; members use /admin (or `/account`) for that.

## Strict-client compatibility (ShelfPlayer)

ShelfPlayer uses strict Swift Codable — one field type mismatch fails the entire response, and array-decode failures wipe whole shelves. Lessons learned and locked into the code:

- `publishedYear` is a STRING in the wire format, not a number (despite being stored as INTEGER in D1). Don't change `String(m.publish_year)` in `src/lib/abs-shapes.ts`.
- `media.tracks` is required for playback — built from audioFiles with cumulative `startOffset` in `buildTracks()`.
- `/api/*` paths MUST return JSON 404, never the SPA index.html — strict clients parse HTML 200 as garbage and go offline.
- See `~/.claude/projects/-Users-joseph-Claude-Code-ABS-shim/memory/reference_shelfplayer_quirks.md` for the full debugging methodology.
- Session sync bodies use `timeListened` (real ABS spelling; Pholia and ShelfPlayer send it) — `listenedDelta()` in `src/index.ts` also accepts the old `timeListening`. It's a per-sync delta, so it's ADDED to `listening_sessions.time_listening_seconds`.
- CORS `allowHeaders` must keep `X-Playback-Session-Id` (plus `If-Range`, `Accept`): Pholia's service worker re-issues iOS media requests as CORS fetches when it serves a partially cached book, and iOS adds that header to every media request. Without it the preflight fails and playback dies at the cache edge. iOS also requires every response in one media load to have the same CORS status, so the shim's file route must behave identically for CORS and no-cors requests (it does — don't add Origin-dependent branches).

When adding a new client integration: open `wrangler tail --format pretty` and use `gh api repos/<owner>/<repo>/contents/<path> --jq '.content' | base64 -d` to read Swift Codable structs. Diff the strict types against `src/lib/abs-shapes.ts` output.

## Search, and two things that had quietly never worked (2026-09-06)

- **`GET /api/libraries/:id/search`** returned an empty result set for every query — a stub nobody had filled in, so Pholia's search box looked broken rather than unimplemented. It now does a case-insensitive substring match over title, subtitle, author, narrator and series, returning ABS's `{book:[{libraryItem, matchKey, matchText}], authors, series, narrators}` shape with title matches ranked first. **D1's `bind()` is positional only** — numbered `?1` placeholders fail with "Wrong number of parameter bindings", so the needle is bound once per placeholder. Since 2026-10-21 the match is `instr(lower(col), ?) > 0`, not LIKE (D1 refuses a LIKE pattern over 50 bytes; see Conventions), so `%` and `_` are literal with no escaping.
- **The `accessToken` cookie was `Max-Age=3600` while the token inside it lasted 30 days**, so the bundled web UI and /admin forgot you after an hour while Pholia, holding the same token in localStorage, stayed signed in for a month. `src/auth/cookie.ts` now mints it with the token's own TTL, plus `Secure` on https. Shortening it never bought anything: the token is equally valid either way.
- **Detaching a storage backend takes its books with it** when called with `?removeItems=1`, which is what /admin now does after confirming. Nothing is deleted from the storage itself. Note `library_items.folder_id` is `ON DELETE CASCADE`, so deleting the folder row removes its books whether or not you ask — the 409 guard for the un-flagged call is the only thing standing between a mis-click and a wiped shelf, and it counts by `folder_id` alone (adding `tenant_id` to that count would let a row with drifted tenancy slip past it, which is exactly what happened to the local seed while testing).

## Which backend is a book on? (2026-09-05)

Covers with no embedded art fall back to the AudioBookBay listing **in the cover route itself**, not only in "Warm cover cache" — a book added after a warm run would otherwise show a blank card forever. The lookup happens once per book; the result is cached in R2 and at the edge like any embedded cover.

`src/lib/storage-label.ts` is the single answer: `storageLabel(folder)` → `{provider, name, detail}` ('pCloud' + rootPath, a bucket + prefix, a WebDAV hostname). It feeds the scan report, /admin's folder rows, and a **non-ABS `storage` field on every entry in `media.audioFiles`** (strict clients ignore unknown keys), which is what Pholia shows beside the codec on the book page and in the flip-side file info panel. Nothing in either UI could answer the question before, and the same title can legitimately exist on two backends as two separate `library_items` rows with separate progress — scanning finds each independently and neither knows about the other. There is no de-duplication; removing one is a manual delete.

## Scan reports say which backend (2026-09-05)

`ScanReport.folders` carries one `ScanFolderReport` per storage backend — provider, a human label built from its config, added/skipped/error counts and up to 50 added paths — and every error row carries `folderId` + `backend`. A library can have several folders, so "added 3, 1 error" said nothing about which NAS or bucket was involved. `/admin`'s scan output and the folder rows both print it; `storage/status` also returns per-folder book counts.

## R2 usage, and why the walk is paged (2026-09-08)

`GET /api/admin/storage/r2-usage` (**`requireInstanceOwner`** — the root/admin account type, not a tenant owner) answers "how close is the COVERS bucket to the 10 GB free tier", broken down by top-level prefix: `covers/`, `abbcovers/`, `authors/`, `moov/`, `audio/`. R2 exposes no bucket-size API to a Worker binding, so it walks the listing and sums — and a Free-plan Worker gets 50 subrequests per request, so **one call advances at most 20 list pages (20k objects) and parks its cursor in `server_settings`**; the /admin card polls while `{scanning:true}` and each poll advances the walk. The finished answer is cached in `server_settings` until Refresh, so opening /admin costs one D1 read rather than a bucket walk. The Audible staging bucket is not counted — it isn't bound to the Worker and is emptied after each sync.

## D1 cost: index what you filter on (2026-09-05)

D1 bills rows *read*, and a query with no usable index reads the whole table every call. `DELETE FROM abb_post_cats WHERE post_id = ?` — run once per post on every listing pass to rewrite its categories — had no index leading with `post_id` (the primary key is `(cat, post_id)`), so each of those ~59k calls scanned all ~119k rows: **3.8 billion rows read, about 99% of this database's entire read volume**, to touch two or three rows. Migration 0012 adds `abb_post_cats(post_id)`. Check `EXPLAIN QUERY PLAN` for any statement that filters a big table on something other than its leading key column; "SCAN" in the output is the alarm.

**Item bundles are loaded in batches (2026-09-20).** `/personalized`, `/series` and `/items` used to fetch each item's folder, metadata, audio files and chapters with four statements per book (~130 D1 round trips and 327 ms of a 627 ms `/personalized` for 32 books, on Pholia's launch path). `loadItemBundles()` in `src/db/library.ts` does it in four `IN (...)` statements per 90 items — D1 allows 100 bound parameters per statement, hence the chunking. Use it for any new route that renders a list of items; the per-item getters remain for single-item routes.

The other repeat offender is a whole-table aggregate behind a polling UI: /admin's catalogue tiles poll every 10 s and each poll ran `SELECT COUNT(*), SUM(…) FROM abb_posts` twice, 23k rows a time. `catalogCounts`, `coverStats` and `catalogFacets` now go through `cachedAggregate()` in `src/lib/abb-catalog.ts`, which keeps the answer in an `abb_crawl` row (one indexed read) for 60 s — 15 min for facets — and `catalogControl` calls `bustCatalogCaches()` so a button press still shows its effect at once. Cache any new dashboard aggregate the same way.

## Schema (D1)

Migrations in `migrations/`. Initial schema (0001) plus storage additions (0002): library_folders gained `provider`, `config_json`, `profile_id`; audio_files gained `rel_path`, `provider_file_id`; new tables `oauth_profiles`, `oauth_state`. 0003 moov cache, 0004 multi-tenancy (`tenants`, `tenant_members`, `invites`, `tenant_id` columns), 0005 `tenant_settings` (per-tenant key/value; `server_settings` stays instance-wide), 0006 UNIQUE `library_items(folder_id, rel_path)` — concurrent registrations of one path used to double-insert; scanner/`addBookByPath` treat the violation as "already in library". IDs are TEXT (UUIDs or `li_…`/`mp_…`). Timestamps INTEGER ms-epoch. JSON-shaped fields are TEXT, accessed via `JSON.parse`.

`audio_files.filedn_url` is legacy/back-compat for the original seed; new rows insert `rel_path` instead, and `resolveStreamUrl` picks the right path.

## Production state

- Deployed to a Cloudflare Worker, at `rhapsode.jderrick.app` and the old `abs-shim.jderrick.app` ("Two hostnames" above).
- D1 `abs-shim-db` seeded via `npm run db:seed:local`. Real folders are added at runtime through the `/admin` UI rather than committed to the seed file.
- Storage: pluggable via StorageAdapter (filedn-public, pCloud OAuth, S3-compat, WebDAV). Multiple backends per library are supported.
- Required wrangler secrets: `JWT_SECRET` (mandatory), `SETTINGS_KEY` (32 random bytes, base64 — AES-GCM key for per-tenant secrets such as the AudioBookBay password and Real-Debrid token; see `src/lib/secret-box.ts`). Optional: `PCLOUD_CLIENT_ID`, `PCLOUD_CLIENT_SECRET` (only if using pCloud OAuth). S3 and WebDAV credentials are entered via the `/admin` UI and stored as plaintext JSON in D1 (`library_folders.config_json`); the `/api/admin/storage/status` response redacts them.
- Bootstrap: hit `/init` once to create the root user. Verified working clients: bundled ABS web UI, Pholia, ShelfPlayer.

## Conventions

- Hono routes are thin; logic lives in `src/lib/`, `src/db/`, `src/storage/`, `src/scanner/`.
- **Fetch a storage link with `fetchLink` (`src/storage/link-fetch.ts`), never plain `fetch`.** pCloud answers 410 "generated for another IP address" when a link minted on one Cloudflare egress IP is fetched from another, even inside one invocation; `fetchLink` retries with fresh links. Background in `docs/AUDIBLE.md` ("410 Gone").
- **Never log a raw request URL.** Clients put secrets in the query (`?token=` on nearly every Pholia request, `sig=` on signed file links, `code=` on the pCloud callback), and Workers Logs keeps what is logged. The request logger blanks them (`redactUrlSecrets`, `src/lib/redact.ts`, since 2026-10-19; until then every 30-day access token went into the logs whole), and since 2026-10-21 cuts any query value that is itself a URL to its scheme and host (a private podcast feed pasted into search travels as `?q=`/`?term=`, and its path is the subscriber's key); log a pathname, or pass a URL through that function.
- **Never bind user text into a LIKE pattern.** D1 refuses a LIKE or GLOB pattern over 50 bytes ("LIKE or GLOB pattern too complex", thrown as a 500; SQLite's own default is 50,000). Every search box failed on a long query, a pasted feed URL in Pholia's search 500'd and hid the feed it should have found, and adding a show titled over ~47 bytes failed on the folder-name clash check (all fixed 2026-10-21). Use `instr(lower(col), ?) > 0` for "contains" and `substr(col, 1, length(?)) = ?` for "starts with" (wrap both sides in `lower()` to keep LIKE's ASCII case-insensitivity); a fixed short literal such as `'node:%'` is fine.
- Don't introduce new runtime dependencies casually; current dep list is just `hono`.
- **The account is on Workers Paid ($5/month), not Free** (checked 2026-10-06 via the subscriptions API: `workers_paid`). So a request gets 30 s of CPU, not 10 ms, and far more than 50 subrequests. Older notes in this file that reason from Free-plan limits (the R2 usage walk's 20-page cap) were written under that assumption; the code still works, it is just more conservative than it needs to be.
- Don't add `nodejs_compat` — pure-JS only on the Worker side.
- TypeScript is strict (`exactOptionalPropertyTypes`); guard against undefined explicitly when building objects with optional fields.
- Comments explain the *why*, not the what. Many comments in this codebase reference past bugs ("Don't change this — without it ShelfPlayer goes offline"), which are load-bearing.

## Third-party clients, stats and author metadata (2026-09-06)

- **`GET /api/libraries/:id/authors` has two shapes, like real ABS.** With
  numeric `limit` AND `page` it is the paged `{results, total, limit, page,
  sortBy, sortDesc}`; otherwise `{authors: [...]}`. ShelfPlayer always asks
  paged and decodes `total` as required — the plain shape failed its decode
  and its Authors tab showed "Content unavailable". `sort` (`name`,
  `lastFirst`, `numBooks`, `addedAt`) and `desc` are honoured.
- **`filter=issues` on `/items` is honoured** (missing or invalid items
  only). Absorb lists that query as "missing or invalid items"; ignoring the
  filter made every book in the library look broken. Other ABS filters
  (`<group>.<base64>`) still fall through to the unfiltered list.
- **Stats endpoints** (`src/db/stats.ts`): `/api/libraries/:id/stats`,
  `/api/me/listening-stats` and `/api/me/stats/year/:year`, shaped as ABS
  shapes them. Sessions get calendar dates in the zone passed as
  `?tz=<IANA>` (Pholia sends the phone's), UTC otherwise — a Worker has no
  server-local clock to stamp them with. Absorb's "0 books" was the missing
  stats route, its "couldn't load stats" the missing listening-stats one.
- **Author images and biographies come from Audnexus** (`src/lib/audnexus.ts`,
  migration 0014 `author_meta`). The name search is loose, so a candidate
  must equal the requested name once case, punctuation and accents are
  ignored. **That guard is load-bearing, not tidiness**: Audnexus never
  answers "not found" — it returns a confident, well-formed record for a
  different human. Verified 2026-09-07: `?name=Yakov%20Rabkin` returns only
  `William Rabkin`, and `?name=William%20Rabkin` also returns
  `William Carlos Williams`. Without the equality check the shim would
  publish a sourced-looking bio and photo of the wrong person. The hole it
  cannot close is two real people sharing one name — no name comparison can.
  Since 2026-09-21 that comparison runs through
  `personNameKey`, which also strips post-nominals, so our "Paul T. Mason"
  matches their "M.S. Paul T. Mason"; nothing else is loosened, the
  remaining words must still be identical.
- **Audnexus keeps several ASINs per author and only some carry the photo**
  (Rick Riordan's `B0C7WDNTN3` is empty, his `B001HD0WE8` has the picture and
  a 1,143-character bio). The lookup used to take the first exact-name match,
  and `needsLookup()` then stopped forever at "has an ASIN", so an author who
  landed on an empty record never got a picture. It now opens up to 4
  matching ASINs and keeps the fullest (a picture beats none, then a bio),
  retries a row that has an ASIN but no picture on the same 30-day clock as a
  miss, and merges on write so a thin retry can't wipe a photo already held.
  A changed image URL drops the R2 copy; the edge copy is immutable for 30
  days and can't be purged from a Worker, which only matters when replacing a
  photo, not when gaining one. An author still without one (Andrew Child,
  Jessica Townsend) genuinely has no picture at Audnexus.
- **A second lookup route through the book (2026-10-04).** When the name search finds no photo, `lookupAudnexusByBooks` takes one of the author's books that has an Audible ASIN, asks Audnexus `/books/<asin>` in the `au`, `us`, `uk`, `ca` stores in turn, and follows the author link for the credit whose name matches. This finds AU-only authors (the name search is `region=us` and never saw them) and pen names: "Sophie Beaumont" is credited on her book and linked to the page Audible files as Sophie Masson, so the photo and bio are Masson's, correctly. The wrong-person guard still holds, because the name matched is the credit on our own book and the link is Audible's. Book ASINs come only from the Audible sync: `recordBookAsins` (`src/lib/book-asins.ts`) fills empty `book_metadata.asin` whenever /admin loads an Audible library and when a sync job is marked scanned, and resets the lookup clock for photo-less authors of those books.
- **Author photos are served resized (2026-10-04).** Audnexus hands out Amazon's originals, some 3000 px and over 3 MB, which Pholia showed at ~100 px. `/api/authors/:id/image` now asks Amazon's CDN for `<name>._SL500_QL80_.jpg` (default) or `._SL1200_QL80_` (`?size=full`, Pholia's lightbox) via `amazonSized()`, keeping each in R2 under `authorImageKey(id, px)`. **QL80 is not optional**: SL never enlarges, so an original already under the cap comes back untouched (Lena Dunham's 700 px photo is 1.4 MB, 51 KB with QL80). Change the fetched bytes → change the key suffix, since the edge copy is immutable for 30 days. Result: 3–41 KB thumbnails, ≤206 KB full size.
- A "wrong author, clear this" button in /admin (clearing `author_meta` and
  recording a miss) was offered to Joseph on 2026-09-07 and not yet built. Lookups run in the background, four per authors-listing request,
  and synchronously when one author is opened; a miss is remembered for 30
  days, a network failure for an hour. `/api/authors/:id/image` is
  edge → R2 (`authors/<id>`) → fetch-from-Audnexus → placeholder, and the
  placeholder is deliberately not edge-cached. `imagePath` is a fake
  `/metadata/authors/<id>.jpg` when a picture exists: clients only test it
  for null.
- **Login is not the problem for Prologue/Audiobooth.** The `/login` body
  matches `.local/fixtures/login.json` key for key, `userDefaultLibraryId`
  included (real ABS sends `null` too). Whatever they choke on is a later
  request; capture it with `wrangler tail` while logging in.

## Library views (2026-10-04)

A **view** is a filter over a real library that clients see as an extra library: `library_views` (migration 0015) holds a name plus optional `folder_id`, `include_prefix` and `exclude_prefix` on `library_items.rel_path`. `/api/libraries` lists each view right after its library, and every `/api/libraries/:id/*` route goes through `resolveLibraryScope()` (`src/db/library-views.ts`), which accepts either kind of id and returns the real library plus a `filter(col)` SQL fragment. Prod has three on `lib-audiobooks-001`: "Joseph's Audible" (`Audible/bestijow/`), "Liz's Audible" (`Audible/liz/`) and "Other" (excluding `Audible/`). They are made and removed in /admin's **Views** panel (owner-only; prefixes are normalised to end in `/` so `Audible/liz/` can't catch `Audible/lizzie/`).

Rules that keep it working:
- **Author and series ids are salted with the REAL library id, never the view id** (the reverse lookups in `src/lib/ids.ts` walk real `library_items.library_id`). So an author opened from a view is the same author, and `/api/authors/:id` shows all of that author's books, not just the view's.
- A book's own `libraryId` stays the real library. Pholia doesn't compare it to the selected library; check a strict client before relying on that elsewhere.
- **A new library route must call `resolveLibraryScope`, not `getLibrary`**, or a view id answers 404 there.
- Views need no scan changes: new Audible syncs land under `Audible/<account>/` and appear in that account's view by themselves.

## LibriVox (2026-12-29)

Free audiobooks found in Pholia and streamed from archive.org; read `docs/LIBRIVOX.md` before touching `src/lib/librivox*.ts` or anything that lists libraries. Search and browsing (genre, author, reader) use our own copy of LibriVox's catalogue, `librivox_titles` and its neighbours (migration 0044), which the cron reads monthly and tops up daily. An opened book is an ordinary item in a hidden library per household (`lvx-<tenant>`, `provider = 'librivox'`); "Add to library" changes only its `library_id`. **New SQL that lists `libraries` or `library_folders` must leave out `provider = 'librivox'`** (`LISTED_LIBRARY_SQL`). Test: `npx tsx scripts/librivox/server.test.ts`.

## Music libraries (live since 2026-12-28)

`libraries.media_type = 'music'` belongs to a second Worker (`rhapsode-music`, a Subsonic server in `~/Claude_Code/pholia-music/server`). Rhapsode only holds the storage connection and the accounts.

- **No audiobook app may ever see one.** `src/lib/library-kind.ts` is the only test: `isAbsLibrary(lib)`, `ABS_LIBRARY_SQL`, `absFolderSql(table)`. `listLibraries`, `getLibrary`, `listFolders`, `getFolderById` and `getFolderByIdUnscoped` already leave music out; **new SQL that reads `libraries` or `library_folders` directly must add the condition.** Only the `…OfAnyKind` and `listMusic…` functions see them.
- `src/music-bridge.ts` (`MusicBridge`) is a named entrypoint, read only, reachable only through a service binding. `getFolderConfig` hands out storage credentials: never put an HTTP route in front of it. So does `getWritableFolderConfig`, which with `listWritableFolders` covers any storage of the household that can be written to, audiobook and podcast libraries' too: the music Worker keeps radio recordings there, under `Radio recordings/`. That folder is left out of every audiobook scan (`isRadioRecording` in `src/scanner/scan.ts`).
- `src/lib/music-push.ts` tells the music Worker about a lock, removal, reset or sign-out-everywhere. The binding `RHAPSODE_MUSIC` is optional in the code; while `wrangler.toml` names it, that Worker can't be deleted. The call is never awaited, so a missing or silent music Worker can't delay a reset. /admin offers "Music" only when the binding is there.
- Routes on `rhapsode.jderrick.app/rest/*` and `/music*` go to the music Worker before this one: don't add routes there.
- Test: `npx tsx scripts/music/server.test.ts` compares every GET answer to the byte with the code from before music.

## Podcasts and push notifications (2026-10-06 onward)

Full notes in `docs/PODCASTS.md` (59k: streaming, archiving, polling, progress, chapters, transcripts, ad insertion, episode analysis, held copies, video episodes, audio hosts, push). **Read its section on whatever you are changing first**: most of it records a bug that was fixed and how. Code: `src/routes/podcasts.ts`, `src/lib/podcasts.ts`, `src/lib/podcast-shapes.ts` (wire shapes), `src/lib/rss.ts`, the bottom of `src/routes/library.ts` (library-level answers), `src/lib/episode-analysis.ts`, `src/lib/episode-holds.ts`, `src/lib/audio-host.ts`, `src/lib/push.ts` + `src/routes/push.ts`.

- A podcast library (`media_type = 'podcast'`) holds shows: a `library_items` row + `podcasts` row, every feed episode a `podcast_episodes` row; only `in_library = 1` episodes are "on the show" (an episodic feed's newest 500).
- **A show is stored once per library; each person follows it** (`podcast_follows`). Every LIST is the caller's (follows minus their hidden episodes); a single show or episode answers whether followed or not. A show nobody follows is idle (not polled, archived or pushed). `POST /api/podcasts {follow:false}` stores a preview (`previewed_at`), pruned after 30 days unused. Private shows (`podcasts.private`) are hidden from lists for non-followers.
- **Streaming proxies the enclosure, never 302s** (CORS for Pholia's service worker, the listener's IP); episodes skip the moov and R2 byte caches.
- Archiving: pCloud `downloadfileasync`; done only once pCloud's file has settled; claims are leases. pCloud only.
- **Ad-inserting hosts (art19, Audioboom, Megaphone, Simplecast, acast, PRX…) stitch a different file per download**, so published chapters and transcripts drift. Analysis (wharf project `podcast-transcribe`) is served only while its `size` equals the episode's `size_bytes`; on such hosts analyse only an archived file or a held R2 copy ("Play without ads": `{listen:true}`, `held/<episode>/<size>`).
- Progress is per episode; replay un-marking follows the rules in "Played, and played again".
- Bump `PARSE_VERSION` when the feed parser starts storing a field old rows lack.
- **Contracts with Pholia** (payloads, `analysis`, `videos`, `audioHost`, push routes, `/api/analysis/*`): change both repos or neither.
- Push: Web Push sent by the shim on new episodes to followers with the bell on. **Never rotate the prod VAPID keys.** 404/410 deletes a subscription; anything else, a thrown fetch included, keeps it.

## Watching rclone's pCloud token (2026-10-06)

`ops/pcloud-health/` (README there). One rclone pCloud token, held by syd1 (eastsidefm; wharf-syd-1 until 2026-11-08, when it was deleted and its prod `node_health` row removed) and listed in `ops/pcloud-health/nodes.conf`. syd1 is Ansible-managed: its `pcloud-health` timer comes from the `pcloud-health` role in `~/Claude_Code/servers`, not from `deploy.sh`, and its `NODE_HEALTH_KEY` is in no sops store (a rebuilt syd1 means rotating that key). stereo-au held it for the Audible sync until 2026-10-15, when Audible delivery moved to each library's own connection; its `[pcloud]` remote, its timer and its prod `node_health:pcloud-rclone:stereo-au` row were removed that day (a node dropped from `nodes.conf` must lose its row too, or the silence check keeps pushing). The node runs an hourly systemd timer (`pcloud-health.timer`, not a wharf project) that runs `rclone about pcloud:` and posts the result to `POST /api/node-health`, authenticated by the `NODE_HEALTH_KEY` secret. `src/lib/node-health.ts` classifies the output and sends the Pushover: a revoked token at once, other failures after 3 in a row, a node silent for 3 h (checked on the cron), and "OK again" on recovery. The nodes hold no Pushover keys; the Worker does. The fix it points at is `ops/pcloud-health/pcloud-reauth.sh`, which re-authorises in the browser and installs the token on every node, and in the Mac's own rclone config, without printing it.

## Playlists (2026-10-06)

ABS's playlists (`src/routes/playlists.ts`, migration 0017): per user, per library, ordered `{libraryItemId, episodeId?}` entries, answered in `Playlist.toOldJSONExpanded`'s shape (an episode entry carries the expanded episode and the show *minified*; a book entry the expanded book). Routes: `/api/playlists` (GET, POST), `/:id` (GET, PATCH incl. `items` as a full reorder, DELETE), `/:id/item`, `/:id/item/:libraryItemId/:episodeId?`, `/:id/batch/{add,remove}`, and `/api/libraries/:id/playlists` (paged). Until 2026-10-06 `/api/playlists` was an empty stub.

- **Smart playlists are a shim extra**: `playlists.rules` = `{podcastIds, include: unplayed|inProgress|all, sort: newest|oldest, limit, days}`, computed on every read from `podcast_episodes` (on-the-show episodes only) joined to the caller's progress. Stored items are ignored for those; manual add/remove answers 400. `limit` defaults to 100 and is capped at 500 (Pholia's editor offers 50/100/250/500 since 2026-10-12, after Joseph asked "why only 100 episodes?"); each show had only its newest 100 on the show until 2026-10-21 (500 since). Size: 100 expanded episodes are ~1 MB of JSON (half of it show notes), 160 KB gzipped, ~0.4 s to build in prod. This is ABS issue #1477 (open since 2023, "Filters for podcasts (smart playlists)"), shaped as an ordinary playlist so any ABS client shows it and it stays current.
- **`PATCH` with `items` only reorders (2026-12-24)**: it never adds or removes. An entry the order leaves out stays, after the rest, and one that isn't in the playlist any more is ignored, so two devices can't undo each other. (Stock refuses an order that doesn't name exactly what is there.)
- Unlike ABS, removing the last item doesn't delete the playlist (a playlist made in Pholia starts empty).
- Deleting an item cascades its playlist entries (FK, plus an explicit delete in the admin delete route).

## Derived ids are hashed from the LIBRARY id (2026-09-21)

Author and series ids are not rows, they are `derivedId(libraryId, 'author'|'series', name)` hashes, and three places reverse them: `/api/authors/:id`, `/api/series/:id` and `resolveItemIdFromUuid` in `src/lib/ids.ts` (which turns an author or series id back into a book so the cover route can answer). **Anything that emits one of these ids must salt it with the library id.** `buildBookMetadataDetail` salted with the *item* id until 2026-09-21, so every author link on a book page answered `{"error":"Author not found"}` 404 while the same author opened fine from the Authors tab, and search had the same bug.

The other half of the rule: an id is a hash of the *name*, so every place that splits an `"A, B & C"` author string has to split it identically. There were five copies of that split and the search route's also broke on `;`, `&` and ` and `. **`src/lib/names.ts` is now the only splitter** (`splitPersonNames`, plus `personNameKey` for third-party matching). It also drops post-nominals, because `"Paul T. Mason, MS, Randi Kreger"` split into three authors and the bogus "MS" got its own id, its own Audnexus miss and its own blank photo in the listing. Jr/Sr/II/III are deliberately kept (they belong to the name), a trailing period is never trimmed (`"Martin Luther King Jr."` must not become a different hash), and a credential only counts when written with periods or in capitals, so the surname in "Yo-Yo Ma" is safe. Don't write another `.split(',')`.

