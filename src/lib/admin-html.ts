// Minimal admin UI. Single self-contained HTML file with vanilla JS — no
// build step, no framework. Served at /admin and /admin/ by the Worker
// (registered before the Nuxt SPA fallback so its not_found_handling doesn't
// swallow the route).
//
// Why not put this in the Nuxt UI: the bundled ABS web client doesn't have
// the concept of "shim storage settings", and I don't want to maintain a
// fork of it. A separate, ugly-but-honest admin surface keeps the two
// concerns isolated.
//
// Auth: relies on the `accessToken` cookie set by /login. Pages that haven't
// logged in get bounced to /login.

export const ADMIN_HTML = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Rhapsode · admin</title>
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <!-- Installable as a home-screen web app from both /account and /admin (they
       serve this same HTML). iOS uses apple-touch-icon + the apple-* metas;
       Android/Chrome use the linked manifest. Icon files live in web/. -->
  <link rel="icon" href="/favicon.ico" sizes="any" />
  <link rel="icon" type="image/png" sizes="32x32" href="/icon-32.png" />
  <link rel="icon" type="image/png" sizes="16x16" href="/icon-16.png" />
  <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
  <link rel="manifest" href="/manifest.json" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-title" content="Rhapsode" />
  <meta name="application-name" content="Rhapsode" />
  <meta name="apple-mobile-web-app-status-bar-style" content="default" />
  <meta name="theme-color" media="(prefers-color-scheme: light)" content="#fafafa" />
  <meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0f0f10" />
  <style>
    :root {
      color-scheme: light dark;
      --bg: #fafafa; --fg: #111; --muted: #666; --border: #ddd; --card: #fff;
      --accent: #0a66c2; --warn: #b54708; --ok: #15803d;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, sans-serif;
    }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #0f0f10; --fg: #f5f5f5; --muted: #9aa0a6; --border: #2a2a2c; --card: #18181a; --accent: #58a6ff; --warn: #f5a524; --ok: #4ade80; }
    }
    body { margin: 0; padding: 1.5rem; background: var(--bg); color: var(--fg); max-width: 900px; }
    h1 { font-size: 1.5rem; margin: 0 0 0.5rem; }
    h2 { font-size: 1.1rem; margin: 1.5rem 0 0.5rem; }
    .muted { color: var(--muted); font-size: 0.9rem; }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 1rem; margin-bottom: 1rem; }
    .row { display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
    button, .btn {
      background: var(--accent); color: white; border: 0; padding: 0.5rem 1rem;
      border-radius: 6px; cursor: pointer; font-size: 0.95rem; text-decoration: none;
      display: inline-block;
    }
    button.secondary, .btn.secondary { background: transparent; color: var(--fg); border: 1px solid var(--border); }
    button.danger, .btn.danger { background: transparent; color: var(--warn); border: 1px solid var(--warn); }
    button:hover, .btn:hover { opacity: 0.9; }
    input, select { background: var(--card); color: var(--fg); border: 1px solid var(--border); padding: 0.4rem 0.6rem; border-radius: 4px; font-size: 0.95rem; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 0.4rem 0.5rem; border-bottom: 1px solid var(--border); }
    .ok { color: var(--ok); }
    .warn { color: var(--warn); }
    pre { background: var(--bg); padding: 0.5rem; border-radius: 4px; overflow-x: auto; font-size: 0.85rem; border: 1px solid var(--border); }
    code { background: rgba(125,125,125,0.15); padding: 0.1em 0.3em; border-radius: 3px; }
    .upload-area { margin-top: 0.5rem; padding: 0.6rem; background: var(--bg); border: 1px dashed var(--border); border-radius: 6px; display: none; }
    .upload-area.open { display: block; }
    .upload-row { display: flex; gap: 0.5rem; align-items: center; flex-wrap: wrap; margin-bottom: 0.5rem; }
    .upload-row input[type=text] { flex: 1; min-width: 160px; }
    .upload-item { padding: 0.4rem 0.5rem; background: var(--card); border: 1px solid var(--border); border-radius: 4px; margin: 0.25rem 0; font-size: 0.85rem; }
    .upload-item .name { font-weight: 500; word-break: break-all; }
    /* Name + status wrap; the buttons sit in their own flex cell so they stay
       on the row's right edge on a phone instead of floating under the
       progress bar wherever the wrapped text left room. */
    .upload-item .head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.2rem 0.5rem; }
    .upload-item .head .actions { margin-left: auto; display: flex; gap: 0.35rem; flex-shrink: 0; }
    .upload-item .head .actions:empty { display: none; }
    .upload-item .row-btn { padding: 0.1rem 0.5rem; font-size: 0.75rem; }
    .spinner { display: inline-block; width: 0.8em; height: 0.8em; border: 2px solid currentColor; border-right-color: transparent; border-radius: 50%; animation: spin 0.7s linear infinite; vertical-align: -0.1em; margin-right: 0.4em; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .badge-music { display: inline-block; font-size: 0.72rem; padding: 0.05rem 0.45rem; border-radius: 999px; border: 1px solid var(--accent); color: var(--accent); }
    .abb-cover { width: 44px; height: 44px; object-fit: cover; border-radius: 4px; background: var(--border); display: block; }
    /* Search field with an inline × clear button (hidden while empty). */
    .search-wrap { position: relative; flex: 1; min-width: 160px; display: flex; }
    .search-wrap input[type=text] { flex: 1; min-width: 0; padding-right: 1.9rem; }
    .search-clear { position: absolute; right: 0.15rem; top: 50%; transform: translateY(-50%); width: 1.6rem; height: 1.6rem; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--muted); font-size: 1.1rem; line-height: 1; cursor: pointer; display: none; }
    .search-clear:hover { background: rgba(125,125,125,0.2); color: inherit; }
    .search-wrap.has-value .search-clear { display: block; }
    .abb-progress-row td { padding: 0 0 0.5rem 0; }
    #abb-results td { vertical-align: middle; }
    #abb-results .abb-title { font-weight: 500; }
    #abb-results .abb-sub { color: var(--muted); font-size: 0.8rem; }
    #abb-results .abb-title { cursor: pointer; }
    #abb-results .abb-ext { color: var(--muted); font-size: 0.8rem; margin-left: 0.4rem; text-decoration: none; }
    .abb-details-row td { padding: 0 0.5rem 0.6rem 0.5rem; }
    .abb-browse-row { margin-top: 0.4rem; }
    #audible-library table { width: 100%; }
    #audible-library td { vertical-align: middle; padding: 0.25rem 0.4rem; }
    #audible-library .aud-cover { width: 40px; height: 40px; object-fit: cover; border-radius: 4px; background: var(--border); display: block; }
    #audible-library .aud-sub { color: var(--muted); font-size: 0.8rem; }
    #audible-library .aud-synced { color: #3fb950; font-size: 0.8rem; white-space: nowrap; }
    .aud-log { background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 0.4rem 0.6rem; font: 0.75rem/1.4 ui-monospace, Menlo, monospace; white-space: pre-wrap; max-height: 12rem; overflow-y: auto; margin-top: 0.3rem; }
    .abb-browse-row select { flex: 1; min-width: 8rem; }
    .abb-cached { color: var(--muted); font-size: 0.75rem; margin-left: 0.4rem; }
    .abb-inlib { color: #3fb950; font-size: 0.75rem; margin-left: 0.4rem; white-space: nowrap; }
    .abb-cover[data-full] { cursor: zoom-in; }
    .abb-lightbox { position: fixed; inset: 0; background: rgba(0,0,0,0.85); display: flex; align-items: center; justify-content: center; z-index: 60; cursor: zoom-out; padding: 1rem; }
    .abb-lightbox img { max-width: 100%; max-height: 100%; border-radius: 6px; box-shadow: 0 8px 40px rgba(0,0,0,0.6); }
    .abb-more { margin: 0.5rem 0; }
    #abb-catalog-listings span { display: inline-block; margin: 0 0.5rem 0.15rem 0; white-space: nowrap; }
    /* Catalogue dashboard: four counters, then one row per worker. Numbers
       that should be climbing are green when they climbed since the panel
       was opened, and "awaiting details" is green when it FELL — the arrow
       says which way is good, so a stalled backfill reads as grey at a
       glance without having to remember which direction each one wants. */
    .cat-tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(8.5rem, 1fr)); gap: 0.5rem; margin: 0.6rem 0; }
    .cat-tile { background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 0.5rem 0.6rem; }
    .cat-tile .n { font-size: 1.35rem; font-weight: 600; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .cat-tile .lbl { color: var(--muted); font-size: 0.78rem; margin-top: 0.1rem; }
    .cat-tile .d { font-size: 0.75rem; margin-top: 0.25rem; color: var(--muted); font-variant-numeric: tabular-nums; }
    .cat-tile .d.good { color: var(--ok); }
    .cat-tile .d.bad { color: var(--warn); }
    .cat-tile.alarm { border-color: var(--warn); }
    .cat-tile.alarm .n { color: var(--warn); }
    .cat-bar { height: 5px; border-radius: 3px; background: var(--border); overflow: hidden; margin-top: 0.35rem; }
    .cat-bar > i { display: block; height: 100%; background: var(--accent); }
    .cat-workers { font-size: 0.82rem; margin-top: 0.5rem; }
    .cat-workers td { padding: 0.3rem 0.4rem; vertical-align: top; }
    /* On a phone the three columns squeeze "612 detail pages · 147 covers"
       into a 5-character gutter. Stack each worker into one block instead. */
    @media (max-width: 560px) {
      .cat-workers, .cat-workers tbody, .cat-workers tr, .cat-workers td { display: block; width: auto; }
      .cat-workers tr { border-bottom: 1px solid var(--border); padding: 0.35rem 0; }
      .cat-workers td { border: 0; padding: 0 0 0.1rem 0; }
      .cat-workers td:first-child { font-weight: 600; }
      .cat-workers td:not(:first-child) { padding-left: 1.1rem; }
    }
    .cat-workers .who { white-space: nowrap; font-weight: 500; }
    .cat-workers .dot { display: inline-block; width: 0.55em; height: 0.55em; border-radius: 50%; margin-right: 0.4em; background: var(--muted); }
    .cat-workers .dot.live { background: var(--ok); }
    .cat-workers .dot.stale { background: var(--warn); }
    .cat-workers .dot.dead { background: #d11; }
    .cat-note { color: var(--muted); font-size: 0.8rem; line-height: 1.45; margin: 0.4rem 0 0; }
    .cat-note b { color: var(--fg); font-weight: 600; }
    .abb-details { background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 0.6rem 0.75rem; font-size: 0.85rem; line-height: 1.45; }
    .abb-details .meta { color: var(--muted); margin-bottom: 0.4rem; }
    .abb-details p { margin: 0 0 0.5rem 0; }
    .abb-details p:last-child { margin-bottom: 0; }
    .abb-modal { position: fixed; inset: 0; background: rgba(0,0,0,0.55); display: flex; align-items: center; justify-content: center; z-index: 50; padding: 1rem; }
    .abb-modal-box { background: var(--card); border: 1px solid var(--border); border-radius: 8px; padding: 1rem; width: min(640px, 100%); max-height: 90vh; display: flex; flex-direction: column; }
    .abb-modal-box h3 { margin: 0 0 0.25rem 0; font-size: 1rem; overflow-wrap: anywhere; }
    .browse-row { display: flex; align-items: center; gap: 0.5rem; padding: 0.35rem 0.25rem; border-bottom: 1px solid var(--border); cursor: pointer; }
    .browse-row:last-child { border-bottom: none; }
    .browse-row:hover { background: var(--bg); }
    .browse-row .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
    .browse-here { font-size: 0.85rem; color: var(--muted); margin: 0.25rem 0 0.5rem; overflow-wrap: anywhere; }
    .abb-pick-list { overflow-y: auto; flex: 1; min-height: 0; border: 1px solid var(--border); border-radius: 6px; padding: 0.25rem 0.5rem; font-size: 0.85rem; }
    .abb-pick-group { margin: 0.35rem 0; }
    .abb-pick-dir { display: block; font-weight: 600; padding: 0.2rem 0; overflow-wrap: anywhere; }
    .abb-pick-file { display: block; padding: 0.15rem 0 0.15rem 1.4rem; overflow-wrap: anywhere; }
    .abb-pick-file input, .abb-pick-dir input { margin-right: 0.3rem; }
    /* Mobile: cards scroll sideways instead of overflowing the viewport. */
    .card { min-width: 0; overflow-x: auto; }
    code { overflow-wrap: anywhere; }
    input, select { max-width: 100%; box-sizing: border-box; }
    .upload-row input[type=text], .upload-row input[type=password] { min-width: 0; }
    @media (max-width: 600px) {
      body { padding: 0.75rem; }
      .card { padding: 0.75rem; }
      th, td { padding: 0.35rem 0.4rem; font-size: 0.85rem; }
    }
    .upload-item .progress-bar { display: block; height: 4px; background: var(--border); border-radius: 2px; margin-top: 0.3rem; overflow: hidden; }
    .upload-item .progress-bar > span { display: block; height: 100%; background: var(--accent); width: 0%; transition: width 0.15s; }
    .upload-item.ok { border-color: var(--ok); }
    .upload-item.ok .progress-bar > span { background: var(--ok); }
    .upload-item.err { border-color: var(--warn); }
    .upload-item .status { color: var(--muted); }
    .upload-item.ok .status { color: var(--ok); }
    .upload-item.err .status { color: var(--warn); }
    .books-list { margin-top: 0.5rem; padding: 0.5rem; background: var(--bg); border: 1px solid var(--border); border-radius: 6px; }
    .book-row { display: flex; gap: 0.5rem; align-items: center; padding: 0.35rem 0.5rem; background: var(--card); border: 1px solid var(--border); border-radius: 4px; margin: 0.25rem 0; font-size: 0.85rem; flex-wrap: wrap; }
    .book-row .title { font-weight: 500; flex: 1; min-width: 200px; word-break: break-word; }
    .book-row .meta { color: var(--muted); font-size: 0.8rem; }
    .book-row .no-chapters { color: var(--warn); }
    .book-row button { font-size: 0.75rem; padding: 0.2rem 0.55rem; flex-shrink: 0; }
  </style>
</head>
<body>
  <div class="row" style="justify-content: space-between; align-items: flex-start">
    <h1>Rhapsode · admin</h1>
    <button id="signout" class="secondary" style="display:none">Sign out</button>
  </div>
  <p class="muted">
    Storage backends + library scans.
    <a href="/audiobookshelf" style="color: var(--accent)">Open ABS web UI</a>
    &nbsp;·&nbsp;
    <a id="open-pholia" href="https://pholia.jderrick.app" target="_blank" rel="noopener" style="color: var(--accent)">Open Pholia ↗</a>
  </p>

  <div id="error-banner" class="card" style="display:none; border-color: var(--warn); color: var(--warn)"></div>

  <div id="login-card" class="card" style="display:none">
    <h2>Sign in</h2>
    <p class="muted">Cookie session expired or missing. Sign in to continue.</p>
    <form id="login-form" class="row">
      <input id="login-username" placeholder="username or email" autocomplete="username webauthn" autocapitalize="none" spellcheck="false" required />
      <input id="login-password" placeholder="password" type="password" autocomplete="current-password" required />
      <button type="submit">Sign in</button>
      <button type="button" class="secondary" id="login-passkey" style="display:none" title="Face ID / Touch ID / Windows Hello">Sign in with passkey</button>
    </form>
    <p class="muted" style="margin:0.75rem 0 0; font-size:0.85rem"><a id="login-forgot" href="/reset" style="color: var(--accent)">Forgot password?</a></p>
  </div>

  <div id="account-card" class="card" style="display:none">
    <details id="account-details">
    <summary style="cursor:pointer; font-weight:600">👤 Your account <span id="account-summary" class="muted" style="font-weight:normal"></span></summary>
    <p class="muted" style="margin-top:0.5rem">Your email is where a link goes if you forget your password. People who share your library can see it. <span id="account-email-note"></span></p>
    <form id="account-form" autocomplete="on">
      <input type="text" id="account-username" autocomplete="username" style="display:none" readonly />
      <div class="upload-row">
        <input type="email" id="account-email" placeholder="Email address" autocomplete="email" autocapitalize="none" spellcheck="false" style="flex:1; min-width:14rem" />
      </div>
      <div class="upload-row">
        <input type="password" id="account-new" placeholder="New password (blank keeps it)" autocomplete="new-password" style="flex:1; min-width:12rem" />
        <input type="password" id="account-new2" placeholder="New password again" autocomplete="new-password" style="flex:1; min-width:12rem" />
      </div>
      <label id="account-signout-row" class="muted" style="display:none; font-size:0.9rem; cursor:pointer; margin-bottom:0.5rem">
        <input type="checkbox" id="account-signout"> Also sign out my other devices and apps
      </label>
      <div class="upload-row">
        <input type="password" id="account-current" placeholder="Current password" autocomplete="current-password" required style="flex:1; min-width:12rem" />
        <button type="submit" id="account-save">Save changes</button>
      </div>
      <div id="account-status" class="muted" style="font-size:0.85rem"></div>
    </form>
    </details>
  </div>

  <div id="passkeys-card" class="card" style="display:none">
    <details id="passkeys-details">
    <summary style="cursor:pointer; font-weight:600">🔑 Passkeys <span id="passkeys-count" class="muted" style="font-weight:normal"></span></summary>
    <p class="muted" style="margin-top:0.5rem">Sign in to this admin page with Face ID, Touch ID or Windows Hello instead of the password. A passkey is tied to this hostname and to the account you're signed in as now. Adding one asks for your current password, and a password reset removes them all.</p>
    <div id="passkeys-list" class="muted">Loading…</div>
    <div class="upload-row" style="margin-top:0.5rem">
      <input type="text" id="passkey-label" placeholder="Label (optional, e.g. iPhone)" style="max-width:16rem" />
      <input type="password" id="passkey-password" placeholder="Current password" autocomplete="current-password" style="max-width:14rem" />
      <button class="secondary" id="passkey-add">Add a passkey for this device</button>
    </div>
    <div id="passkeys-status" class="muted" style="font-size:0.85rem"></div>
    </details>
  </div>

  <div id="abb-card" class="card" style="display:none">
    <h2>AudioBookBay grabs</h2>
    <p class="muted" style="margin-top:0">Search AudioBookBay, send a release to TorBox or Real-Debrid, and have pCloud fetch the finished files straight into a library. Multi-file releases are added one file at a time so nothing arrives as a rar. No AudioBookBay account is needed: the info hash is public and that's all the torrent service wants.</p>
    <details id="abb-settings">
      <summary>Torrent service</summary>
      <div class="upload-row" style="margin-top:0.5rem">
        <input type="password" id="abb-tb" placeholder="TorBox API key (torbox.app/settings)" autocomplete="new-password" />
        <input type="password" id="abb-rd" placeholder="Real-Debrid API token (real-debrid.com/apitoken)" autocomplete="new-password" />
        <button id="abb-save">Save</button>
        <button class="secondary" id="abb-test">Test</button>
      </div>
      <div id="abb-settings-status" class="muted" style="font-size:0.85rem"></div>
    </details>
    <div class="upload-row" style="margin-top:0.75rem">
      <span class="search-wrap">
        <input type="text" id="abb-q" placeholder="Search AudioBookBay… (title, author)" />
        <button type="button" class="search-clear" id="abb-clear" aria-label="Clear search" title="Clear">×</button>
      </span>
      <select id="abb-search-lang" title="Language — applies to both the catalogue and the live AudioBookBay search"><option value="">Any language</option></select>
      <select id="abb-target"></select>
      <button id="abb-search">Search</button>
    </div>
    <div class="upload-row abb-browse-row" id="abb-browse-row" style="display:none">
      <select id="abb-cat" title="Category"><option value="">Latest (all categories)</option></select>
      <select id="abb-lang" title="Language"><option value="">Any language</option></select>
      <select id="abb-fmt" title="Format"><option value="">Any format</option></select>
      <button class="secondary" id="abb-browse">Browse</button>
    </div>
    <div id="abb-active" style="display:none; margin:0.5rem 0 0.75rem">
      <div style="font-weight:600; margin-bottom:0.25rem">In progress</div>
      <div id="abb-rd-progress" class="upload-list"></div>
    </div>
    <div id="abb-results"></div>
    <details id="abb-rd" style="margin-top:0.75rem">
      <summary>On <span class="abb-debrid-name">Real-Debrid</span> <span id="abb-rd-count" class="muted"></span></summary>
      <p class="muted" style="margin:0.4rem 0">Grabs run in this browser tab. If a tab was closed mid-grab the torrents are still here — <b>Finish</b> collects a completed one into the library, <b>Watch</b> resumes waiting for one that's still downloading, <b>Delete</b> removes it from <span class="abb-debrid-name">Real-Debrid</span>.</p>
      <div id="abb-rd-list" class="muted">Not loaded.</div>
      <button class="secondary" id="abb-rd-refresh" style="margin-top:0.4rem">Refresh</button>
    </details>
    <details id="abb-catalog" style="margin-top:0.5rem">
      <summary>Catalogue <span id="abb-catalog-count" class="muted"></span></summary>
      <p class="muted" style="margin:0.4rem 0">A local copy of AudioBookBay's listings. Search answers from it first and adds live results; a cached release goes straight to Real-Debrid without touching AudioBookBay. Each listing on ABB stops at 500 pages, so the catalogue reaches roughly a year back in busy categories, plus everything from now on.</p>
      <div id="abb-cat-tiles" class="cat-tiles"></div>
      <p id="abb-cat-explain" class="cat-note"></p>
      <table class="cat-workers"><tbody id="abb-cat-workers"></tbody></table>
      <details id="abb-node-keys-box" style="margin-top:0.4rem; display:none">
        <summary class="muted" style="font-size:0.82rem; cursor:pointer">Node keys <span id="abb-node-keys-count"></span></summary>
        <p class="muted" style="font-size:0.8rem; margin:0.3rem 0">Each wharf node that crawls or resizes covers for the catalogue signs in with its own key, not your password. A key opens only the catalogue's node routes, and revoking it stops that node at once. A node has to be able to reach AudioBookBay, so nothing on the home connection (stereo-au, the Mac) can crawl.</p>
        <table class="cat-workers"><tbody id="abb-node-keys"></tbody></table>
        <div class="upload-row" style="margin-top:0.4rem">
          <input id="abb-node-name" placeholder="node name, e.g. stereo-nz" autocapitalize="none" spellcheck="false" style="max-width:14rem">
          <button class="secondary" id="abb-node-add">Make a key</button>
        </div>
        <div id="abb-node-new" style="display:none; margin-top:0.4rem">
          <p class="ok" style="font-size:0.82rem; margin:0 0 0.3rem">Key for <b id="abb-node-new-name"></b>, shown this once. Put these lines in the node's two project .env files, then deploy both projects to it (wharf-project/README.md).</p>
          <pre id="abb-node-new-env" style="white-space:pre-wrap; word-break:break-all; font-size:0.78rem; padding:0.5rem; border:1px solid rgba(127,127,127,0.4); border-radius:6px; margin:0 0 0.3rem"></pre>
          <button class="secondary" id="abb-node-copy">Copy</button>
          <button class="secondary" id="abb-node-done">Done</button>
        </div>
      </details>
      <div id="abb-catalog-status" class="muted" style="font-size:0.82rem; margin-top:0.5rem">Not loaded.</div>
      <div id="abb-catalog-said" class="ok" style="font-size:0.82rem; margin-top:0.3rem"></div>
      <details id="abb-cat-listings-box" style="margin-top:0.4rem">
        <summary class="muted" style="font-size:0.82rem; cursor:pointer"><span id="abb-cat-listings-sum">Listings</span></summary>
        <div id="abb-catalog-listings" class="muted" style="font-size:0.8rem; margin-top:0.3rem"></div>
      </details>
      <div class="upload-row" style="margin-top:0.5rem; flex-wrap:wrap">
        <button class="secondary" id="abb-catalog-refresh">Refresh</button>
        <button class="secondary" data-catalog="run">Run a tick now</button>
        <button class="secondary" data-catalog="pause">Pause</button>
        <button class="secondary" data-catalog="resume" style="display:none">Resume</button>
        <button class="secondary" data-catalog="retry-errors" title="Re-queue posts whose detail page failed (timeout, 500). Posts ABB publishes no hash for will fail again.">Retry errors</button>
        <button class="secondary" data-catalog="retry-cover-errors" title="Re-queue covers whose image host answered 403/404/523">Retry cover errors</button>
        <button class="secondary" data-catalog="clear-parser-alarms" title="Reset the markup-drift tally once the alarms have been explained — it is a lifetime count, so old ones never age out on their own">Clear parser alarms</button>
        <button class="secondary" data-catalog="restart-backfill" data-confirm="Re-walk every listing from page 1? Cached posts are kept and refreshed.">Restart backfill</button>
        <button class="secondary" data-catalog="clear-backoff" style="display:none">Clear backoff</button>
        <button class="secondary" data-catalog="send-report" title="Sends the check-in push now, as a test">Send report now</button>
        <label class="muted" style="font-size:0.85rem; white-space:nowrap">Fetches per tick <input type="number" id="abb-budget" min="1" max="30" style="width:4.5rem"></label>
      </div>
    </details>
  </div>

  <div id="audible-card" class="card" style="display:none">
    <h2>Audible</h2>
    <p class="muted" style="margin-top:0">Back up Audible purchases into the library. Each account signs in through Amazon's own page in your browser (2-factor and all) — nothing but a one-time code reaches the server. Books are downloaded, decrypted and remuxed to m4b with chapters and cover on a wharf node, then copied into the library's own storage: pCloud, S3 or WebDAV (pick which in the list beside the account).</p>
    <div id="audible-accounts" class="muted">Loading…</div>
    <details id="audible-add" style="margin-top:0.5rem">
      <summary>Add an Audible account</summary>
      <div class="upload-row" style="margin-top:0.5rem">
        <input type="text" id="audible-acct" placeholder="Short name, e.g. joseph or mum" style="max-width:14rem" pattern="[a-z0-9][a-z0-9-]{0,31}" />
        <select id="audible-market">
          <option value="au">Audible Australia</option><option value="us">Audible US</option><option value="uk">Audible UK</option><option value="ca">Canada</option>
          <option value="de">Germany</option><option value="fr">France</option><option value="it">Italy</option><option value="es">Spain</option><option value="jp">Japan</option><option value="in">India</option><option value="br">Brazil</option>
        </select>
        <button class="secondary" id="audible-start">Get sign-in link</button>
      </div>
      <div id="audible-step2" style="display:none; margin-top:0.5rem">
        <p class="muted" style="margin:0.3rem 0">1. Open the link below and sign in to Amazon (use the account whose books you want). 2. You'll end on an Amazon <b>error page</b> — that's expected. 3. Copy that page's full address from the address bar and paste it here.</p>
        <p style="margin:0.3rem 0; overflow-wrap:anywhere"><a id="audible-login-link" target="_blank" rel="noopener"></a></p>
        <div class="upload-row">
          <input type="text" id="audible-response" placeholder="Paste the address of the page you ended on (https://www.amazon…/ap/maplanding?…)" />
          <button id="audible-finish">Link account</button>
        </div>
      </div>
      <div id="audible-add-status" class="muted" style="font-size:0.85rem"></div>
    </details>
    <div id="audible-library-wrap" style="display:none; margin-top:0.75rem">
      <div class="upload-row">
        <select id="audible-lib-account"></select>
        <select id="audible-target"></select>
        <input type="text" id="audible-filter" placeholder="Filter titles…" style="max-width:14rem" />
        <button class="secondary" id="audible-refresh" title="Re-fetch the library from Audible">Refresh from Audible</button>
      </div>
      <div class="upload-row" style="margin-top:0.4rem">
        <button id="audible-sync-selected">Sync selected</button>
        <button class="secondary" id="audible-sync-missing">Sync everything not yet backed up</button>
        <span id="audible-lib-status" class="muted" style="font-size:0.85rem"></span>
      </div>
      <div id="audible-library" style="margin-top:0.5rem"></div>
    </div>
    <details id="audible-jobs" style="margin-top:0.75rem">
      <summary>Sync jobs <span id="audible-jobs-count" class="muted"></span></summary>
      <div id="audible-jobs-list" class="upload-list muted">Not loaded.</div>
    </details>
  </div>

  <div id="connections-card" class="card">
    <h2>Cloud connections</h2>
    <div id="connections-body" class="muted">Loading…</div>
    <div id="connect-actions" class="row" style="margin-top: 1rem; display:none">
      <a class="btn" id="connect-pcloud" href="/api/admin/storage/pcloud/start">Connect pCloud</a>
      <span class="muted">More providers coming.</span>
    </div>
    <details id="pcloud-setup" class="muted" style="margin-top: 1rem; display:none">
      <summary style="cursor: pointer; color: var(--accent)">pCloud OAuth not configured — setup instructions (only needed for private pCloud folders)</summary>
      <div style="margin-top: 0.75rem; line-height: 1.5">
        <p><strong>You don't need this if you're already using a pCloud <em>public folder</em> URL</strong> (a <code>filedn.com</code> link). The OAuth flow below is only required to attach a <em>private</em> pCloud folder where files aren't publicly listable.</p>
        <p>To enable pCloud OAuth, you need an OAuth app's <code>client_id</code> and <code>client_secret</code> stored as Cloudflare Worker secrets.</p>
        <p><strong>Step 1 — Get an OAuth app from pCloud.</strong> Their "New App" button under My Applications is currently disabled (rate-limited due to abuse), so you have to request one manually. Email <a href="mailto:support@pcloud.com" style="color: var(--accent)">support@pcloud.com</a>; here's a template that has worked, just replace <code>&lt;your-handle&gt;</code>:</p>
        <pre style="white-space: pre-wrap; user-select: all">Subject: OAuth app request (manual — &quot;New App&quot; is unavailable)

Hi,

I'd like to register an OAuth application against my pCloud account. The "New App" button under My Applications returns "Temporary unavailable, please contact support team", so I'm requesting one manually as your support team has previously suggested for cases like this.

App details:

  App name: abs-shim-&lt;your-handle&gt;
  Folder access: All Folders
  Write access: Yes
  Description: Personal serverless audiobook server hosted on Cloudflare Workers. The app reads audiobook files from my own pCloud account so the official Audiobookshelf mobile and web clients can stream them. Strictly personal use, single account, no third-party redistribution.

API methods I plan to call:

  - listfolder    — to enumerate audiobooks for the library scanner
  - getfilelink   — to mint short-lived stream URLs for clients
  - createuploadlink — to mint scoped upload links so users can add audiobooks via a browser without exposing the OAuth token to client-side JavaScript

The reason I'm requesting write access despite not invoking uploadfile or deletefile directly: createuploadlink (https://docs.pcloud.com/methods/upload_links/createuploadlink.html) requires write permission, and it's the cleanest way to keep the OAuth secret server-side while still supporting browser uploads. All upload links will be created with sensible expire / maxfiles / maxspace caps.

Two small follow-up questions while you're setting this up:

  1. Does createuploadlink require any OAuth scope beyond standard write permission?
  2. Are pCloud upload-link pages (https://my.pcloud.com/#page=puplink&amp;code=...) embeddable in an iframe, or do they send X-Frame-Options: deny? Affects whether I embed the upload step inside my admin UI or open a popup.

Either way, ready to proceed with whatever credentials you can provision.

Thanks,
&lt;your-name&gt;</pre>
        <p>They typically reply within ~1 business day with your <code>client_id</code> and <code>client_secret</code>.</p>
        <p><strong>Step 2 — Store them as Worker secrets.</strong> From the project directory on your machine:</p>
        <pre style="user-select: all">npx wrangler secret put PCLOUD_CLIENT_ID
npx wrangler secret put PCLOUD_CLIENT_SECRET</pre>
        <p>Each command prompts for the value — paste it in, hit return.</p>
        <p><strong>Step 3 — Reload this page.</strong> The "Connect pCloud" button will appear in place of these instructions.</p>
      </div>
    </details>
  </div>

  <div id="libraries-card" class="card">
    <h2>Libraries</h2>
    <div id="libraries-body" class="muted">Loading…</div>
  </div>

  <div id="music-card" class="card" style="display:none">
    <h2>Music</h2>
    <p class="muted" id="music-card-text" style="margin-top:0"></p>
    <a class="btn" id="music-open" href="/music/admin">Open Music</a>
  </div>

  <div id="cover-cache-card" class="card">
    <h2>Cover cache</h2>
    <p class="muted">Covers are probed from the m4b on first request and stored in R2 so subsequent loads (from any CF POP) are fast. Click below to pre-fetch every library item's cover now.</p>
    <div class="row">
      <button id="warm-covers" class="secondary" title="Extract every book's embedded artwork into the cache; books whose files have none fall back to their AudioBookBay listing">Warm cover cache</button>
      <span id="warm-status" class="muted"></span>
    </div>
  </div>

  <div id="r2-usage-card" class="card" style="display:none">
    <h2>R2 usage</h2>
    <p class="muted">What the covers bucket holds (instance owner only): book + catalogue covers, author images, the moov cache and the streamed-byte cache. Counted by walking the bucket listing, so Refresh takes a moment; R2's free tier is 10 GB. The Audible staging bucket isn't counted — it's emptied after each sync.</p>
    <div id="r2-usage-body" class="muted">Loading…</div>
    <div class="row" style="margin-top:0.5rem">
      <button id="r2-usage-refresh" class="secondary">Refresh</button>
      <span id="r2-usage-status" class="muted"></span>
    </div>
  </div>

  <div id="household-card" class="card" style="display:none">
    <h2>Library members</h2>
    <p class="muted">Everyone here shares the same libraries but keeps their own progress, bookmarks, and finished books.</p>
    <div id="members-body" class="muted">Loading…</div>
    <label id="members-can-add-row" class="muted" style="display:none; margin-top:0.75rem; font-size:0.9rem; cursor:pointer">
      <input type="checkbox" id="members-can-add"> Members can add books (upload, fetch, AudioBookBay, Audible). Deleting books and changing storage stay yours.
    </label>
    <div id="invite-actions" class="row" style="margin-top:1rem; display:none">
      <button id="create-invite" class="secondary">Invite someone…</button>
      <span id="invite-status" class="muted"></span>
    </div>
    <div id="invites-body"></div>
  </div>

  <div id="members-card" class="card" style="display:none">
    <h2>Members &amp; signups</h2>
    <p class="muted">Instance owner only. Approve people who requested an account; each approval gets its own isolated library.</p>
    <div class="row" style="margin: 0.75rem 0">
      <label for="signup-mode" style="font-size:0.9rem">New signups:</label>
      <select id="signup-mode">
        <option value="approval">Open (require approval)</option>
        <option value="closed">Closed</option>
      </select>
      <span id="signup-mode-status" class="muted"></span>
    </div>
    <h2 style="font-size:1rem">Pending approvals</h2>
    <div id="pending-body" class="muted">Loading…</div>
  </div>

  <div id="all-users-card" class="card" style="display:none">
    <h2>All users</h2>
    <p class="muted">Every account across all libraries (instance owner only). Each approved signup gets its own isolated library; "Servers" are the storage backends attached to that library. Lock an account to block its sign-in without deleting anything. "Reset link…" makes a one-time link to choose a new password, for someone who can't use "Forgot password?".</p>
    <div id="all-users-body" class="muted">Loading…</div>
  </div>

  <div id="scan-card" class="card" style="display:none">
    <h2>Last scan</h2>
    <pre id="scan-output"></pre>
  </div>

<script>
async function api(path, opts) {
  const res = await fetch(path, { credentials: 'include', ...opts });
  if (res.status === 401) {
    showLoginForm();
    throw new UnauthorizedError();
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error('HTTP ' + res.status + ' ' + text);
  }
  if (res.status === 204) return null;
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : res.text();
}

class UnauthorizedError extends Error { constructor() { super('Unauthorized'); this.name = 'UnauthorizedError'; } }

function showLoginForm() {
  document.getElementById('login-card').style.display = 'block';
  document.getElementById('abb-card').style.display = 'none';
  document.getElementById('connections-card').style.display = 'none';
  document.getElementById('libraries-card').style.display = 'none';
  document.getElementById('cover-cache-card').style.display = 'none';
  document.getElementById('music-card').style.display = 'none';
  document.getElementById('r2-usage-card').style.display = 'none';
  document.getElementById('members-card').style.display = 'none';
  document.getElementById('all-users-card').style.display = 'none';
  document.getElementById('household-card').style.display = 'none';
  document.getElementById('passkeys-card').style.display = 'none';
  document.getElementById('account-card').style.display = 'none';
  document.getElementById('audible-card').style.display = 'none';
  document.getElementById('signout').style.display = 'none';
  passkeyOfferLogin();
}

function hideLoginForm() {
  document.getElementById('login-card').style.display = 'none';
  document.getElementById('passkeys-card').style.display = '';
  passkeysLoad();
  document.getElementById('account-card').style.display = '';
  accountLoad();
  document.getElementById('connections-card').style.display = '';
  document.getElementById('libraries-card').style.display = '';
  document.getElementById('cover-cache-card').style.display = '';
  document.getElementById('signout').style.display = '';
}

document.getElementById('signout').addEventListener('click', async () => {
  try { await fetch('/logout', { method: 'POST', credentials: 'include' }); } catch (e) {}
  showLoginForm();
});

// "Open Pholia" — hand the signed-in member straight into Pholia. The shim's
// access token IS the ABS JWT Pholia authenticates with (Pholia talks to this
// shim as its ABS server), so we mint a fresh one via /api/authorize and pass
// it to Pholia in the URL *fragment* — fragments aren't sent to servers or
// included in the Referer header, and Pholia strips it from the address bar on
// arrival. The anchor's plain href stays as a no-JS / not-signed-in fallback.
const PHOLIA_URL = 'https://pholia.jderrick.app';
function b64url(obj) {
  // UTF-8-safe base64url (usernames may be non-ASCII).
  return btoa(unescape(encodeURIComponent(JSON.stringify(obj))))
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
document.getElementById('open-pholia').addEventListener('click', (e) => {
  e.preventDefault();
  // Open the tab synchronously inside the click gesture so Safari doesn't treat
  // the post-await navigation as a blocked popup.
  const win = window.open('', '_blank');
  fetch('/api/authorize', { method: 'POST', credentials: 'include' })
    .then((res) => { if (!res.ok) throw new Error('not signed in'); return res.json(); })
    .then((data) => {
      const token = data && data.user && (data.user.accessToken || data.user.token);
      if (!token) throw new Error('no token in authorize response');
      const username = (data.user && data.user.username) || '';
      const payload = b64url({ s: location.origin, u: username, t: token });
      const target = PHOLIA_URL + '/#connect=' + payload;
      if (win) win.location = target; else location.href = target;
    })
    .catch(() => {
      // Couldn't mint a token (e.g. cookie expired) — fall back to plain Pholia
      // and let the user sign in there manually.
      if (win) win.location = PHOLIA_URL; else location.href = PHOLIA_URL;
    });
});

document.getElementById('warm-covers').addEventListener('click', async (e) => {
  const btn = e.target;
  const status = document.getElementById('warm-status');
  btn.disabled = true;
  status.textContent = 'Probing…';
  try {
    const result = await api('/api/admin/covers/warm', { method: 'POST' });
    status.textContent = result.warmed + ' warmed' + (result.fromCatalog ? ' (' + result.fromCatalog + ' from AudioBookBay listings)' : '') + ', ' + result.skipped + ' already cached, ' + result.failed + ' failed (of ' + result.totalItems + ' items).';
  } catch (err) {
    showError('Warm failed: ' + err.message);
    status.textContent = '';
  } finally {
    btn.disabled = false;
  }
});

document.getElementById('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  try {
    const res = await fetch('/login', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username, password }),
    });
    if (!res.ok) {
      const d = await res.json().catch(() => null);
      throw new Error(d && d.error ? d.error : 'Login failed: HTTP ' + res.status);
    }
    hideLoginForm();
    document.getElementById('login-password').value = '';
    refresh();
  } catch (err) {
    showError(err.message);
  }
});

// ─── Passkeys (WebAuthn) ────────────────────────────────────────────────────
// Server side is src/routes/passkeys.ts (a port of Pholia's). Only offered
// where the browser has a platform authenticator (Face ID / Touch ID / Hello).

function b64uToBytes(s) {
  const b = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b + '='.repeat((4 - (b.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function bytesToB64u(bytes) {
  let bin = '';
  const arr = new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function passkeyAvailable() {
  if (!window.PublicKeyCredential) return false;
  try { return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(); } catch { return false; }
}

async function passkeyOfferLogin() {
  const btn = document.getElementById('login-passkey');
  btn.style.display = (await passkeyAvailable()) ? '' : 'none';
}

async function passkeySignIn() {
  const btn = document.getElementById('login-passkey');
  btn.disabled = true;
  try {
    const optsRes = await fetch('/api/auth/passkey/authenticate-options', { method: 'POST', credentials: 'include' });
    if (!optsRes.ok) throw new Error('HTTP ' + optsRes.status);
    const opts = await optsRes.json();
    const cred = await navigator.credentials.get({ publicKey: {
      challenge: b64uToBytes(opts.challenge).buffer, rpId: opts.rpId, allowCredentials: [],
      userVerification: opts.userVerification, timeout: opts.timeout,
    } });
    if (!cred) throw new Error('No passkey chosen');
    const r = cred.response;
    const res = await fetch('/api/auth/passkey/authenticate', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: cred.id, type: cred.type, response: {
        authenticatorData: bytesToB64u(r.authenticatorData), clientDataJSON: bytesToB64u(r.clientDataJSON), signature: bytesToB64u(r.signature),
      } }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || 'HTTP ' + res.status);
    hideLoginForm();
    refresh();
  } catch (e) {
    showError('Passkey sign-in failed: ' + e.message);
  } finally {
    btn.disabled = false;
  }
}

async function passkeysLoad() {
  const list = document.getElementById('passkeys-list');
  const add = document.getElementById('passkey-add');
  if (!(await passkeyAvailable())) {
    list.textContent = 'This browser has no platform authenticator (Face ID / Touch ID / Windows Hello), so passkeys can\'t be added from here.';
    add.disabled = true;
    return;
  }
  try {
    const r = await api('/api/auth/passkey/list');
    list.innerHTML = '';
    document.getElementById('passkeys-count').textContent = r.passkeys.length ? '(' + r.passkeys.length + ')' : '(none yet — set one up)';
    // Stays expanded until the account has a passkey; a key icon after that.
    if (!document.getElementById('passkeys-details').dataset.touched) document.getElementById('passkeys-details').open = !r.passkeys.length;
    if (!r.passkeys.length) { list.textContent = 'No passkeys yet for this account.'; return; }
    for (const p of r.passkeys) {
      const row = document.createElement('div');
      row.className = 'upload-item';
      row.innerHTML = '<span class="name"></span><span class="status"></span>';
      row.querySelector('.name').textContent = p.label || 'Passkey';
      row.querySelector('.status').textContent = ' · added ' + new Date(p.createdAt).toLocaleDateString() + (p.lastUsedAt ? ', last used ' + abbAgo(p.lastUsedAt) : '');
      const del = document.createElement('button');
      del.className = 'secondary row-btn';
      del.textContent = 'Remove';
      del.addEventListener('click', async () => {
        if (!confirm('Remove this passkey? You can still sign in with the password.')) return;
        await api('/api/auth/passkey/' + encodeURIComponent(p.id), { method: 'DELETE' });
        passkeysLoad();
      });
      row.appendChild(del);
      list.appendChild(row);
    }
  } catch (e) {
    list.textContent = 'Couldn\'t load passkeys: ' + e.message;
  }
}

async function passkeyRegister() {
  const st = document.getElementById('passkeys-status');
  const btn = document.getElementById('passkey-add');
  btn.disabled = true;
  st.textContent = '';
  try {
    // The current password is required to add one (src/routes/passkeys.ts).
    const optsRes = await fetch('/api/auth/passkey/register-options', {
      method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: document.getElementById('passkey-password').value }),
    });
    if (optsRes.status === 401) { showLoginForm(); return; }
    const opts = await optsRes.json().catch(() => ({}));
    if (!optsRes.ok) throw new Error(opts.error || ('HTTP ' + optsRes.status));
    document.getElementById('passkey-password').value = '';
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: b64uToBytes(opts.challenge).buffer,
      rp: opts.rp,
      user: { id: b64uToBytes(opts.user.id).buffer, name: opts.user.name, displayName: opts.user.displayName },
      pubKeyCredParams: opts.pubKeyCredParams,
      authenticatorSelection: opts.authenticatorSelection,
      excludeCredentials: (opts.excludeCredentials || []).map((c) => ({ ...c, id: b64uToBytes(c.id).buffer })),
      timeout: opts.timeout,
      attestation: opts.attestation,
    } });
    if (!cred) throw new Error('No credential returned');
    const r = cred.response;
    const out = await api('/api/auth/passkey/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: cred.id, type: cred.type, label: document.getElementById('passkey-label').value,
        response: { attestationObject: bytesToB64u(r.attestationObject), clientDataJSON: bytesToB64u(r.clientDataJSON) } }),
    });
    st.textContent = 'Added passkey "' + out.label + '". Next time, use "Sign in with passkey".';
    document.getElementById('passkey-label').value = '';
    passkeysLoad();
  } catch (e) {
    st.textContent = 'Couldn\'t add a passkey: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

document.getElementById('login-passkey').addEventListener('click', passkeySignIn);

// ─── Your account: email + password (src/routes/account.ts) ─────────────────
// Every change needs the current password. "Forgot password?" carries what was
// typed in the username box to /reset (src/lib/reset-html.ts).

document.getElementById('login-forgot').addEventListener('click', (e) => {
  const u = document.getElementById('login-username').value.trim();
  if (u) e.target.href = '/reset?u=' + encodeURIComponent(u);
});

async function accountLoad() {
  const note = document.getElementById('account-email-note');
  try {
    const a = await api('/api/me/account');
    document.getElementById('account-username').value = a.username;
    document.getElementById('account-email').value = a.email || '';
    document.getElementById('account-summary').textContent = '(' + a.username + (a.email ? '' : ' · no email yet') + ')';
    note.textContent = a.emailEnabled ? '' : 'This server can\u2019t send email yet, so keep a passkey or ask the server owner for a reset link.';
    // Open until the account has an email, like the passkeys card.
    const d = document.getElementById('account-details');
    if (!d.dataset.touched) d.open = !a.email;
  } catch (e) {
    if (!(e instanceof UnauthorizedError)) note.textContent = 'Couldn\'t load your account: ' + e.message;
  }
}

document.getElementById('account-details').addEventListener('toggle', (ev) => { ev.target.dataset.touched = '1'; });
document.getElementById('account-new').addEventListener('input', (ev) => {
  document.getElementById('account-signout-row').style.display = ev.target.value ? 'block' : 'none';
});

document.getElementById('account-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const st = document.getElementById('account-status');
  const btn = document.getElementById('account-save');
  const email = document.getElementById('account-email').value.trim();
  const newPassword = document.getElementById('account-new').value;
  const again = document.getElementById('account-new2').value;
  if (newPassword !== again) { st.className = 'warn'; st.textContent = 'The two new passwords don\u2019t match.'; return; }
  const body = { currentPassword: document.getElementById('account-current').value, email: email || null };
  if (newPassword) { body.newPassword = newPassword; body.signOutOthers = document.getElementById('account-signout').checked; }
  btn.disabled = true; st.className = 'muted'; st.textContent = 'Saving\u2026';
  try {
    const res = await fetch('/api/me/account', {
      method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    if (res.status === 401) { showLoginForm(); return; }
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { st.className = 'warn'; st.textContent = d.error || ('HTTP ' + res.status); return; }
    const bits = [];
    bits.push(d.email ? 'Email: ' + d.email + '.' : 'No email on the account.');
    if (d.passwordChanged) bits.push(body.signOutOthers ? 'Password changed, and your other devices are signed out.' : 'Password changed.');
    st.className = 'ok'; st.textContent = '\u2713 Saved. ' + bits.join(' ');
    ['account-new', 'account-new2', 'account-current'].forEach((id) => { document.getElementById(id).value = ''; });
    document.getElementById('account-signout').checked = false;
    document.getElementById('account-signout-row').style.display = 'none';
    accountLoad();
  } catch (err) {
    st.className = 'warn'; st.textContent = 'Couldn\'t save: ' + err.message;
  } finally {
    btn.disabled = false;
  }
});
document.getElementById('passkeys-details').addEventListener('toggle', (ev) => { ev.target.dataset.touched = '1'; });
document.getElementById('passkey-add').addEventListener('click', passkeyRegister);

function showError(msg) {
  const el = document.getElementById('error-banner');
  el.textContent = msg;
  el.style.display = 'block';
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function describeFolder(f) {
  const c = f.config || {};
  if (f.provider === 'public_url') return 'base: ' + escapeHtml(f.legacyBaseUrl || c.baseUrl || '');
  if (f.provider === 'pcloud_oauth') return 'root: ' + escapeHtml(c.rootPath || '/') + ' · profile: ' + escapeHtml(f.profileId || '(missing)');
  if (f.provider === 's3') return escapeHtml(c.endpoint || '') + ' / ' + escapeHtml(c.bucket || '') + (c.prefix ? ' / ' + escapeHtml(c.prefix) : '');
  if (f.provider === 'webdav') return escapeHtml(c.baseUrl || '') + (c.rootPath ? ' / ' + escapeHtml(c.rootPath) : '') + ' (user: ' + escapeHtml(c.username || '?') + ')';
  if (f.provider === 'remote') return 'no storage: episodes stream from their publishers';
  return '';
}

// Friendly scan-report formatter. The most common "error" — listing not
// supported — gets a one-line explanation instead of a stack trace.
function formatScanReport(report) {
  const lines = [];
  if (!report.added && (!report.errors || !report.errors.length)) {
    lines.push('No changes — every audio file is already in the library.');
    lines.push('');
  }
  lines.push('Added: ' + report.added);
  lines.push('Skipped: ' + report.skipped);
  lines.push('Duration: ' + report.durationMs + ' ms');
  // Which backend each book came from. A library can have several, and the
  // totals above don't say whether the new books landed on the NAS or in
  // the bucket.
  for (const f of report.folders || []) {
    lines.push('');
    lines.push(f.provider + ' · ' + (f.label || '(no path)'));
    lines.push('  added ' + f.added + ', skipped ' + f.skipped + (f.errors ? ', ' + f.errors + ' error' + (f.errors === 1 ? '' : 's') : ''));
    for (const p of f.addedPaths || []) lines.push('    + ' + p);
    if (f.added > (f.addedPaths || []).length) {
      lines.push('    … and ' + (f.added - f.addedPaths.length) + ' more');
    }
  }
  if (report.errors && report.errors.length) {
    lines.push('');
    lines.push('Errors:');
    for (const err of report.errors) {
      if (err.reason && err.reason.indexOf('listing not supported') >= 0) {
        lines.push('  ✗ Auto-scan unavailable for this storage backend.');
        lines.push('    The current folder uses filedn (public-URL) storage,');
        lines.push('    which has no folder-listing API — pCloud OAuth, S3,');
        lines.push('    and WebDAV do.');
        lines.push('');
        lines.push('    To add a single book on a public-URL folder, use the');
        lines.push('    "Add book by path" button next to "Scan now" (scroll up');
        lines.push('    to the library card if it just hid behind this output).');
      } else {
        lines.push('  ✗ ' + (err.backend ? '[' + err.backend + '] ' : '') + (err.relPath || '(folder)') + ': ' + err.reason);
      }
    }
  }
  return lines.join('\n');
}

async function refresh() {
  let status, libs;
  try {
    [status, libs] = await Promise.all([
      api('/api/admin/storage/status?music=1'),
      api('/api/libraries'),
    ]);
  } catch (e) {
    if (e instanceof UnauthorizedError) return; // login form is now visible
    showError('Failed to load admin status: ' + e.message);
    return;
  }
  hideLoginForm();
  // Role gates for the render functions below. Every owner-only control is
  // also enforced server-side (requireTenantOwner / requireCanAdd) — hiding
  // them here just spares members buttons that would 403.
  window.__role = status.role;
  window.__canAdd = !!status.canAdd;
  document.getElementById('connections-card').style.display = status.role === 'owner' ? '' : 'none';
  renderConnections(status);
  renderConnectActions(status);
  renderLibraries(status, libs.libraries || []);
  renderMusic(status);
  renderAbb(status, libs.libraries || []);
  renderHousehold(status);
  renderMembers(status);
  renderR2Usage(status);

  // If we landed here from a successful OAuth callback, surface the freshly
  // created profile so the user can attach it without remembering its id.
  const params = new URLSearchParams(location.search);
  const profileId = params.get('profile_id');
  if (profileId) {
    const note = document.createElement('p');
    note.className = 'ok';
    note.textContent = '✓ pCloud connected. Pick a library below and attach this connection.';
    document.getElementById('connections-card').appendChild(note);
    window.__freshProfileId = profileId;
  }
}

function renderConnectActions(status) {
  const ready = status.secrets && status.secrets.pcloudConfigured;
  document.getElementById('connect-actions').style.display = ready ? '' : 'none';
  document.getElementById('pcloud-setup').style.display = ready ? 'none' : '';
}

function renderConnections(status) {
  const body = document.getElementById('connections-body');
  if (!status.profiles.length) {
    body.innerHTML = '<p class="muted">No cloud connections yet. Click below to connect pCloud.</p>';
    return;
  }
  let html = '<table><thead><tr><th>Provider</th><th>Account</th><th>API host</th><th>Connected</th><th></th></tr></thead><tbody>';
  for (const p of status.profiles) {
    html += '<tr>';
    html += '<td>' + escapeHtml(p.provider) + '</td>';
    html += '<td>' + escapeHtml(p.account_label || '—') + '</td>';
    html += '<td><code>' + escapeHtml(p.api_host || '') + '</code></td>';
    html += '<td>' + new Date(p.created_at).toLocaleString() + '</td>';
    html += '<td><button class="danger" data-disconnect="' + escapeHtml(p.id) + '">Disconnect</button></td>';
    html += '</tr>';
  }
  html += '</tbody></table>';
  body.innerHTML = html;
  body.querySelectorAll('[data-disconnect]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Disconnect this account? Libraries using it will stop working until reconnected.')) return;
      await api('/api/admin/storage/pcloud/disconnect/' + btn.dataset.disconnect, { method: 'POST' });
      refresh();
    });
  });
}

function renderHousehold(status) {
  const card = document.getElementById('household-card');
  card.style.display = '';
  const isOwner = status.role === 'owner';
  window.__myUserId = status.userId;

  // Member roster.
  api('/api/admin/members').then((data) => {
    const members = (data && data.members) || [];
    let html = '<table><thead><tr><th>Member</th><th>Role</th><th></th></tr></thead><tbody>';
    for (const m of members) {
      const you = m.userId === status.userId ? ' <span class="muted">(you)</span>' : '';
      html += '<tr><td>' + escapeHtml(m.username) + you
        + (m.email ? ' <span class="muted">&middot; ' + escapeHtml(m.email) + '</span>' : '') + '</td>';
      html += '<td>' + escapeHtml(m.role) + '</td>';
      html += '<td>';
      if (isOwner && m.role !== 'owner' && m.userId !== status.userId) {
        html += '<button class="danger" data-remove-member="' + escapeHtml(m.userId) + '" style="font-size:0.78rem;padding:0.2rem 0.55rem">Remove</button>';
      }
      html += '</td></tr>';
    }
    html += '</tbody></table>';
    const body = document.getElementById('members-body');
    body.innerHTML = html;
    body.querySelectorAll('[data-remove-member]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!confirm('Remove this member? They lose access to the shared library.')) return;
        try { await api('/api/admin/members/' + btn.dataset.removeMember, { method: 'DELETE' }); renderHousehold(status); }
        catch (err) { showError('Remove failed: ' + err.message); }
      });
    });
  }).catch((e) => { if (!(e instanceof UnauthorizedError)) document.getElementById('members-body').innerHTML = '<p class="warn">' + escapeHtml(e.message) + '</p>'; });

  // Owner-only: the members-can-add switch, invite controls + open invites.
  document.getElementById('invite-actions').style.display = isOwner ? '' : 'none';
  document.getElementById('members-can-add-row').style.display = isOwner ? 'block' : 'none';
  document.getElementById('invites-body').innerHTML = '';
  if (!isOwner) return;

  const canAddBox = document.getElementById('members-can-add');
  canAddBox.checked = !!status.membersCanAdd;
  if (!canAddBox.dataset.wired) {
    canAddBox.dataset.wired = '1';
    canAddBox.addEventListener('change', async () => {
      canAddBox.disabled = true;
      try { await api('/api/admin/tenant/settings', { method: 'POST', body: JSON.stringify({ membersCanAdd: canAddBox.checked }) }); }
      catch (err) { canAddBox.checked = !canAddBox.checked; showError('Could not save: ' + err.message); }
      finally { canAddBox.disabled = false; }
    });
  }

  const createBtn = document.getElementById('create-invite');
  if (!createBtn.dataset.wired) {
    createBtn.dataset.wired = '1';
    createBtn.addEventListener('click', async () => {
      const note = document.getElementById('invite-status');
      note.textContent = 'Creating…';
      try {
        const inv = await api('/api/admin/invites', { method: 'POST' });
        note.textContent = '';
        await navigator.clipboard.writeText(inv.url).catch(() => {});
        // The link exists before this dialog opens, so Cancel has to undo it:
        // it used to leave an unwanted open invite in the list.
        const kept = prompt('Share this single-use invite link (copied to clipboard).\nOK keeps it; Cancel throws it away.', inv.url);
        if (kept === null) {
          await api('/api/admin/invites/' + encodeURIComponent(inv.code), { method: 'DELETE' })
            .catch((err) => showError('Could not discard the invite (revoke it below): ' + err.message));
          await navigator.clipboard.writeText('').catch(() => {});
        }
        renderHousehold(status);
      } catch (err) { note.textContent = ''; showError('Could not create invite: ' + err.message); }
    });
  }

  api('/api/admin/invites').then((data) => {
    const invites = (data && data.invites) || [];
    const ib = document.getElementById('invites-body');
    if (!invites.length) { ib.innerHTML = '<p class="muted" style="margin-top:0.75rem">No open invites.</p>'; return; }
    let html = '<p class="muted" style="margin-top:1rem">Open invites:</p><table><tbody>';
    for (const i of invites) {
      const exp = i.expiresAt ? new Date(i.expiresAt).toLocaleDateString() : 'never';
      html += '<tr><td><code>' + escapeHtml(i.code.slice(0, 10)) + '…</code></td>'
        + '<td class="muted">expires ' + exp + '</td>'
        + '<td><button class="secondary" data-copy-invite="' + escapeHtml(i.code) + '" style="font-size:0.78rem;padding:0.2rem 0.55rem">Copy link</button> '
        + '<button class="danger" data-revoke-invite="' + escapeHtml(i.code) + '" style="font-size:0.78rem;padding:0.2rem 0.55rem">Revoke</button></td></tr>';
    }
    html += '</tbody></table>';
    ib.innerHTML = html;
    ib.querySelectorAll('[data-copy-invite]').forEach((btn) => btn.addEventListener('click', () => {
      const url = location.origin + '/signup?invite=' + btn.dataset.copyInvite;
      navigator.clipboard.writeText(url).catch(() => {});
      prompt('Invite link (copied):', url);
    }));
    ib.querySelectorAll('[data-revoke-invite]').forEach((btn) => btn.addEventListener('click', async () => {
      if (!confirm('Revoke this invite link?')) return;
      try { await api('/api/admin/invites/' + btn.dataset.revokeInvite, { method: 'DELETE' }); renderHousehold(status); }
      catch (err) { showError('Revoke failed: ' + err.message); }
    }));
  }).catch(() => {});
}

function renderMembers(status) {
  const card = document.getElementById('members-card');
  const usersCard = document.getElementById('all-users-card');
  if (!status.isInstanceOwner) { card.style.display = 'none'; usersCard.style.display = 'none'; return; }
  card.style.display = '';
  usersCard.style.display = '';

  // Signup mode selector.
  const sel = document.getElementById('signup-mode');
  if (status.signupMode) sel.value = status.signupMode;
  if (!sel.dataset.wired) {
    sel.dataset.wired = '1';
    sel.addEventListener('change', async () => {
      const note = document.getElementById('signup-mode-status');
      note.textContent = 'Saving…';
      try {
        await api('/api/admin/signup/mode', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mode: sel.value }),
        });
        note.textContent = '✓ saved';
        setTimeout(() => { note.textContent = ''; }, 1500);
      } catch (err) {
        note.textContent = '';
        showError('Could not change signup mode: ' + err.message);
      }
    });
  }

  loadPending();
  loadAllUsers();
}

async function loadPending() {
  const body = document.getElementById('pending-body');
  let data;
  try {
    data = await api('/api/admin/signup/pending');
  } catch (e) {
    if (e instanceof UnauthorizedError) return;
    body.innerHTML = '<p class="warn">Failed to load pending signups: ' + escapeHtml(e.message) + '</p>';
    return;
  }
  const pending = data.pending || [];
  if (!pending.length) {
    body.innerHTML = '<p class="muted">No accounts awaiting approval.</p>';
    return;
  }
  let html = '<table><thead><tr><th>Username</th><th>Email</th><th>Requested</th><th></th></tr></thead><tbody>';
  for (const p of pending) {
    html += '<tr>';
    html += '<td>' + escapeHtml(p.username) + '</td>';
    html += '<td>' + escapeHtml(p.email || '—') + '</td>';
    html += '<td>' + new Date(p.created_at).toLocaleString() + '</td>';
    html += '<td style="white-space:nowrap">'
      + '<button data-approve="' + escapeHtml(p.id) + '" style="font-size:0.8rem; padding:0.2rem 0.6rem">Approve</button> '
      + '<button class="danger" data-reject="' + escapeHtml(p.id) + '" style="font-size:0.8rem; padding:0.2rem 0.6rem">Reject</button>'
      + '</td>';
    html += '</tr>';
  }
  html += '</tbody></table>';
  body.innerHTML = html;

  body.querySelectorAll('[data-approve]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await api('/api/admin/users/' + btn.dataset.approve + '/approve', { method: 'POST' });
        loadPending();
      } catch (err) {
        btn.disabled = false;
        showError('Approve failed: ' + err.message);
      }
    });
  });
  body.querySelectorAll('[data-reject]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!confirm('Reject and delete this signup request?')) return;
      btn.disabled = true;
      try {
        await api('/api/admin/users/' + btn.dataset.reject + '/reject', { method: 'POST' });
        loadPending();
      } catch (err) {
        btn.disabled = false;
        showError('Reject failed: ' + err.message);
      }
    });
  });
}

// Instance-wide roster: every account across all libraries, with the library
// (tenant) it belongs to and the storage backends ("servers") attached there.
// Lock/unlock is a reversible sign-in block — see /api/admin/users/:id/lock.
async function loadAllUsers() {
  const body = document.getElementById('all-users-body');
  let data;
  try {
    data = await api('/api/admin/users');
  } catch (e) {
    if (e instanceof UnauthorizedError) return;
    body.innerHTML = '<p class="warn">Failed to load users: ' + escapeHtml(e.message) + '</p>';
    return;
  }
  const users = data.users || [];
  if (!users.length) { body.innerHTML = '<p class="muted">No users yet.</p>'; return; }

  let html = '<table><thead><tr><th>User</th><th>Library</th><th>Servers</th><th>Books</th><th>Status</th><th></th></tr></thead><tbody>';
  for (const u of users) {
    const you = u.id === data.selfId ? ' <span class="muted">(you)</span>' : '';
    const typeBadge = (u.type === 'root' || u.type === 'admin') ? ' <span class="muted">[' + escapeHtml(u.type) + ']</span>' : '';
    const email = u.email ? '<br><span class="muted" style="font-size:0.8rem">' + escapeHtml(u.email) + '</span>' : '';
    const lastSeen = u.lastSeen ? '<br><span class="muted" style="font-size:0.78rem">seen ' + new Date(u.lastSeen).toLocaleDateString() + '</span>' : '';
    const role = u.role ? ' <span class="muted">· ' + escapeHtml(u.role) + '</span>' : '';
    const lib = u.tenantName ? escapeHtml(u.tenantName) + role : '<span class="muted">none</span>';
    const servers = (u.servers && u.servers.length)
      ? u.servers.map((s) => escapeHtml(s.label)).join('<br>')
      : '<span class="muted">—</span>';
    let status;
    if (u.isLocked) status = '<span class="warn">Locked</span>';
    else if (u.signupStatus === 'pending') status = '<span class="warn">Pending</span>';
    else status = '<span class="ok">Active</span>';

    html += '<tr>';
    html += '<td>' + escapeHtml(u.username) + you + typeBadge + email + lastSeen + '</td>';
    html += '<td>' + lib + '</td>';
    html += '<td style="font-size:0.85rem">' + servers + '</td>';
    html += '<td>' + (u.bookCount || 0) + '</td>';
    html += '<td>' + status + '</td>';
    html += '<td style="white-space:nowrap">';
    if (u.signupStatus !== 'pending' && !u.isLocked) {
      html += '<button class="secondary" data-reset-link="' + escapeHtml(u.id) + '" data-username="' + escapeHtml(u.username) + '" data-has-email="' + (u.email ? '1' : '') + '" style="font-size:0.78rem;padding:0.2rem 0.55rem">Reset link\u2026</button> ';
    }
    // Audible import for someone else's library: off until you allow it,
    // because their Audible sign-in would be kept on your wharf server.
    if (u.role === 'owner' && u.tenantId && u.type !== 'root' && u.type !== 'admin' && u.signupStatus !== 'pending') {
      html += '<button class="secondary" data-audible="' + escapeHtml(u.tenantId) + '" data-on="' + (u.audibleAllowed ? '1' : '') + '" data-username="' + escapeHtml(u.username) + '" style="font-size:0.78rem;padding:0.2rem 0.55rem">' + (u.audibleAllowed ? 'Audible: on' : 'Audible: off') + '</button> ';
    }
    if (u.id !== data.selfId) {
      if (u.isLocked) {
        html += '<button class="secondary" data-unlock="' + escapeHtml(u.id) + '" style="font-size:0.78rem;padding:0.2rem 0.55rem">Unlock</button>';
      } else {
        html += '<button class="danger" data-lock="' + escapeHtml(u.id) + '" style="font-size:0.78rem;padding:0.2rem 0.55rem">Lock</button>';
      }
    }
    html += '</td></tr>';
  }
  html += '</tbody></table>';
  body.innerHTML = html;

  body.querySelectorAll('[data-lock]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!confirm('Lock this account? They will be unable to sign in or stream until you unlock them. No data is deleted.')) return;
    try { await api('/api/admin/users/' + btn.dataset.lock + '/lock', { method: 'POST' }); loadAllUsers(); }
    catch (e) { if (!(e instanceof UnauthorizedError)) showError('Lock failed: ' + e.message); }
  }));
  // A one-time password reset link to hand over by text (24 hours). Like an
  // invite, the dialog's Cancel throws it away.
  body.querySelectorAll('[data-reset-link]').forEach((btn) => btn.addEventListener('click', async () => {
    const name = btn.dataset.username;
    const viaEmail = btn.dataset.hasEmail ? ' They can also use "Forgot password?" themselves, since their account has an email.' : '';
    if (!confirm('Make a one-time link that lets whoever opens it choose a new password for ' + name + '? It works for 24 hours and signs ' + name + ' out everywhere when used.' + viaEmail)) return;
    try {
      const r = await api('/api/admin/users/' + encodeURIComponent(btn.dataset.resetLink) + '/reset-link', { method: 'POST' });
      await navigator.clipboard.writeText(r.url).catch(() => {});
      const kept = prompt('Password reset link for ' + name + ' (copied to clipboard). Send it only to them.\nOK keeps it; Cancel throws it away.', r.url);
      if (kept === null) {
        await api('/api/admin/users/' + encodeURIComponent(btn.dataset.resetLink) + '/reset-link', { method: 'DELETE' })
          .catch((err) => showError('Could not discard the link: ' + err.message));
        await navigator.clipboard.writeText('').catch(() => {});
      }
    } catch (e) { if (!(e instanceof UnauthorizedError)) showError('Reset link failed: ' + e.message); }
  }));
  body.querySelectorAll('[data-audible]').forEach((btn) => btn.addEventListener('click', async () => {
    const on = !btn.dataset.on;
    const name = btn.dataset.username;
    if (on && !confirm('Let ' + name + ' import from Audible? Their Audible sign-in (a registered Amazon device) will be kept on your Audible wharf server, and their books are copied into their own storage.')) return;
    if (!on && !confirm('Turn Audible import off for ' + name + '? Their linked accounts stay on the server until they are removed; the Audible card just disappears for them.')) return;
    try { await api('/api/admin/tenants/' + encodeURIComponent(btn.dataset.audible) + '/audible', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: on }) }); loadAllUsers(); }
    catch (e) { if (!(e instanceof UnauthorizedError)) showError('Audible switch failed: ' + e.message); }
  }));
  body.querySelectorAll('[data-unlock]').forEach((btn) => btn.addEventListener('click', async () => {
    try { await api('/api/admin/users/' + btn.dataset.unlock + '/unlock', { method: 'POST' }); loadAllUsers(); }
    catch (e) { if (!(e instanceof UnauthorizedError)) showError('Unlock failed: ' + e.message); }
  }));
}

function renderLibraries(status, libraries) {
  const body = document.getElementById('libraries-body');
  const music = status.music || { libraries: [], ready: false };
  if (!libraries.length && !music.libraries.length && !(music.ready && status.role === 'owner')) {
    body.innerHTML = '<p class="muted">No libraries configured.</p>';
    return;
  }
  // Group folders by library so a library can have many.
  const foldersByLib = {};
  for (const f of status.folders) {
    (foldersByLib[f.libraryId] = foldersByLib[f.libraryId] || []).push(f);
  }

  const stats = status.stats || {};
  const isOwner = status.role === 'owner';
  const canAdd = !!status.canAdd;
  let html = '';
  // Views (view-…) are managed in their library's Views panel, not listed
  // as libraries of their own: they have no storage and nothing to scan.
  for (const lib of libraries.filter((l) => !String(l.id).startsWith('view-'))) {
    const folders = foldersByLib[lib.id] || [];
    const s = stats[lib.id] || { bookCount: 0, missingCount: 0, totalDurationSeconds: 0, totalSizeBytes: 0 };
    if (lib.mediaType === 'podcast') { html += podcastLibraryHtml(lib, folders, s, isOwner, canAdd, status); continue; }
    html += '<div style="margin-bottom: 1.5rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border);">';
    html += '<strong>' + escapeHtml(lib.name) + '</strong> ';
    html += '<span class="muted">· ' + escapeHtml(lib.id) + '</span><br>';
    html += '<span class="muted" style="font-size:0.85rem;">' + s.bookCount + ' book' + (s.bookCount === 1 ? '' : 's');
    if (s.totalDurationSeconds > 0) {
      html += ' · ' + formatDuration(s.totalDurationSeconds);
    }
    if (s.totalSizeBytes > 0) {
      html += ' · ' + formatBytes(s.totalSizeBytes);
    }
    if (s.missingCount > 0) {
      html += ' · <span class="warn">' + s.missingCount + ' missing</span>';
    }
    html += '</span><br>';

    if (!folders.length) {
      html += '<p class="muted" style="margin: 0.5rem 0;">No storage backends connected yet.</p>';
    } else {
      html += '<div style="margin: 0.5rem 0;">';
      for (const f of folders) {
        html += '<div style="display:flex; gap:0.5rem; align-items:center; padding:0.4rem 0.5rem; margin:0.25rem 0; background:var(--bg); border:1px solid var(--border); border-radius:4px; flex-wrap:wrap;">';
        html += '<code style="flex-shrink:0">' + escapeHtml(f.provider) + '</code>';
        // min-width:0 lets flex children shrink below their content width;
        // word-break makes long URLs wrap inside the card on mobile rather
        // than spilling out the side.
        const fst = f.stats || { bookCount: 0, missingCount: 0 };
        let count = fst.bookCount + ' book' + (fst.bookCount === 1 ? '' : 's');
        if (fst.missingCount) count += ', ' + fst.missingCount + ' missing';
        html += '<span class="muted" style="flex:1; min-width:0; font-size: 0.85rem; word-break: break-all;">' + describeFolder(f)
          + '<br><span style="font-size:0.8rem">' + count + '</span></span>';
        if (isOwner) html += '<button class="danger" data-remove-folder="' + escapeHtml(f.id) + '" data-folder-books="' + fst.bookCount + '" style="font-size:0.8rem; padding:0.2rem 0.6rem; flex-shrink:0">Remove</button>';
        html += '</div>';
      }
      html += '</div>';
    }

    const pcloudFolder = folders.find((f) => f.provider === 'pcloud_oauth');

    // Primary actions row.
    html += '<div class="row" style="flex-wrap: wrap; gap: 0.5rem;">';
    html += '<button data-scan="' + escapeHtml(lib.id) + '">Scan now</button>';
    if (canAdd) html += '<button class="secondary" data-add-path="' + escapeHtml(lib.id) + '">Add book by path</button>';
    if (pcloudFolder && canAdd) {
      html += '<button class="secondary" data-upload-toggle="' + escapeHtml(lib.id) + '">Upload audiobook…</button>';
    }
    html += '<button class="secondary" data-show-books="' + escapeHtml(lib.id) + '">Show books (' + s.bookCount + ')</button>';
    html += '<button class="secondary" data-views="' + escapeHtml(lib.id) + '" title="Extra libraries that show only part of this one, e.g. one Audible account. Apps list them beside this library.">Views</button>';
    html += '<button class="secondary" data-duplicates="' + escapeHtml(lib.id) + '" title="Titles registered more than once, usually one release grabbed twice into different folders">Find duplicates</button>';
    html += '<button class="secondary" data-reprobe-missing="' + escapeHtml(lib.id) + '">Re-probe books missing chapters</button>';
    html += '<button class="secondary" data-reprobe-all="' + escapeHtml(lib.id) + '">Re-probe all</button>';
    html += '</div>';
    // Per-book progress rows for the re-probe buttons (same rows as uploads).
    html += '<div id="reprobe-list-' + escapeHtml(lib.id) + '" class="upload-list"></div>';

    html += '<div id="views-panel-' + escapeHtml(lib.id) + '" class="books-list" style="display:none"></div>';
    // Hidden book list — populated lazily on first "Show books" click.
    html += '<div id="books-list-' + escapeHtml(lib.id) + '" class="books-list" style="display:none">Loading…</div>';

    // Inline upload widget — placed directly under the row that contains the
    // toggle button so it visually belongs to "Upload audiobook…", not to the
    // attach-backend row below.
    if (pcloudFolder && canAdd) {
      html += '<div class="upload-area" id="upload-area-' + escapeHtml(lib.id) + '" data-folder="' + escapeHtml(pcloudFolder.id) + '">';
      html += '<div class="upload-row">';
      html += '<input type="file" multiple accept=".m4b,.m4a,.aac,.zip,.rar" data-upload-files="' + escapeHtml(lib.id) + '" />';
      html += '<input type="text" placeholder="Optional subfolder, e.g. The Hobbit/" data-upload-subfolder="' + escapeHtml(lib.id) + '" />';
      html += '<button data-upload-go="' + escapeHtml(lib.id) + '">Upload</button>';
      html += '</div>';
      html += '<div class="upload-row">';
      html += '<input type="text" placeholder="…or paste a direct download URL (.m4b / .m4a / .aac / .zip)" data-fetch-url="' + escapeHtml(lib.id) + '" />';
      html += '<input type="text" placeholder="Save as (optional file name)" data-fetch-name="' + escapeHtml(lib.id) + '" style="max-width:220px" />';
      html += '<button data-fetch-go="' + escapeHtml(lib.id) + '">Fetch to pCloud</button>';
      html += '</div>';
      html += '<div class="upload-list" id="upload-list-' + escapeHtml(lib.id) + '"></div>';
      html += '</div>';
    }

    // Secondary actions: attach another backend (owner only).
    if (isOwner) {
      html += '<div class="row" style="flex-wrap: wrap; gap: 0.5rem; margin-top: 0.5rem;">';
      html += '<span class="muted" style="width:100%">Add another storage backend:</span>';
      html += '<button class="secondary" data-attach-s3="' + escapeHtml(lib.id) + '">S3-compat (R2 / B2 / S3 / Wasabi)</button>';
      html += '<button class="secondary" data-attach-webdav="' + escapeHtml(lib.id) + '">WebDAV (NAS)</button>';
      if (status.profiles.some((p) => p.provider === 'pcloud')) {
        html += '<button class="secondary" data-attach-pcloud="' + escapeHtml(lib.id) + '">pCloud (OAuth)</button>';
      }
      html += '</div>';
    }

    html += '</div>';
  }
  for (const lib of music.libraries) html += musicLibraryHtml(lib, isOwner, status);
  if (isOwner) html += newLibraryHtml(status);
  body.innerHTML = html;
  wirePodcastLibraries(body, status);
  wireMusicLibraries(body);
  wireNewLibrary(body, status);

  body.querySelectorAll('[data-remove-folder]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      // Detaching takes the backend's books out of the library with it —
      // a shelf listing books it can no longer read is worse than an empty
      // one. The files on the storage are never touched, so re-attaching and
      // scanning brings them back (listening progress doesn't come back).
      const books = Number(btn.dataset.folderBooks || '0');
      const msg = btn.dataset.music
        ? 'Disconnect this music storage? Its songs leave the music library. The files themselves are NOT deleted.'
        : books
        ? 'Detach this backend and remove its ' + books + ' book' + (books === 1 ? '' : 's') + ' from the library?\n\n'
          + 'The files themselves are NOT deleted — they stay where they are, and re-attaching then scanning brings them back. '
          + 'Listening progress for those books is lost.'
        : 'Detach this storage backend? It holds no books. Nothing is deleted from the storage itself.';
      if (!confirm(msg)) return;
      try {
        await api('/api/admin/storage/folder/' + btn.dataset.removeFolder + (books ? '?removeItems=1' : ''), { method: 'DELETE' });
        refresh();
      } catch (e) {
        showError('Remove failed: ' + e.message);
      }
    });
  });

  body.querySelectorAll('[data-scan]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.textContent = 'Scanning…';
      try {
        const report = await api('/api/admin/libraries/' + btn.dataset.scan + '/scan', { method: 'POST' });
        document.getElementById('scan-card').style.display = 'block';
        document.getElementById('scan-output').textContent = formatScanReport(report);
        // Re-render FIRST, then attach the summary beside the fresh button —
        // refresh() rebuilds this section and would wipe an earlier insert.
        // Always shown, even for "no changes": the Last-scan card lives at
        // the bottom of the page and clicking Scan gave no visible feedback.
        await refresh();
        const summary = report.feedsChecked != null
          ? 'Checked ' + report.feedsChecked + ' feed(s) (each is checked at most every 5 minutes), ' + report.added + ' new episode(s)'
            + (report.errors.length ? ', ' + report.errors.length + ' failed' : '')
          : (report.added > 0 ? 'Added ' + report.added + ' book(s)' : 'No changes')
          + ' — ' + report.skipped + ' already in library'
          + (report.errors && report.errors.length ? ', ' + report.errors.length + ' error(s) — see "Last scan" at the bottom' : '')
          + ' · ' + (report.durationMs / 1000).toFixed(1) + 's';
        const fresh = document.querySelector('[data-scan="' + btn.dataset.scan + '"]');
        if (fresh) {
          const note = document.createElement('span');
          note.className = 'muted';
          note.style.marginLeft = '0.6em';
          note.textContent = summary;
          fresh.insertAdjacentElement('afterend', note);
        }
      } catch (e) {
        showError('Scan failed: ' + e.message);
        btn.disabled = false; btn.textContent = 'Scan now';
      }
    });
  });

  body.querySelectorAll('[data-add-path]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.addPath;
      const relPath = prompt('Relative path inside the library folder.\n\nExample: "The Singularity Trap/The Singularity Trap (Unabridged).m4b"', '');
      if (!relPath) return;
      btn.disabled = true; btn.textContent = 'Adding…';
      try {
        const result = await api('/api/admin/books/add-by-path', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ libraryId: libId, relPath: relPath.trim() }),
        });
        document.getElementById('scan-card').style.display = 'block';
        document.getElementById('scan-output').textContent = JSON.stringify(result, null, 2);
      } catch (e) {
        showError('Add failed: ' + e.message);
      } finally {
        btn.disabled = false; btn.textContent = 'Add book by path';
        refresh();
      }
    });
  });

  body.querySelectorAll('[data-attach-s3]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.attachS3;
      const endpoint = prompt('S3 endpoint URL.\n\nExamples:\n  Cloudflare R2: https://<accountid>.r2.cloudflarestorage.com\n  AWS S3:        https://s3.us-east-1.amazonaws.com\n  Backblaze B2:  https://s3.us-west-002.backblazeb2.com\n  Wasabi:        https://s3.us-east-1.wasabisys.com');
      if (!endpoint) return;
      const bucket = prompt('Bucket name (e.g. abs-shim-books):');
      if (!bucket) return;
      const region = prompt('Region (R2 = "auto", AWS = "us-east-1" etc.):', 'auto');
      if (region == null) return;
      const accessKeyId = prompt('Access Key ID:');
      if (!accessKeyId) return;
      const secretAccessKey = prompt('Secret Access Key:');
      if (!secretAccessKey) return;
      // Credentials first, then browse the bucket — picking the folder from
      // a list beats typing a prefix and finding out at scan time.
      const prefix = await pickRemoteFolder('s3', { endpoint, bucket, region, accessKeyId, secretAccessKey }, { purpose: btn.dataset.purpose });
      if (prefix == null) return;
      try {
        await api('/api/admin/storage/folder/s3', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ libraryId: libId, endpoint, bucket, region, prefix, accessKeyId, secretAccessKey }),
        });
        refresh();
      } catch (e) {
        showError('Attach failed: ' + e.message);
      }
    });
  });

  body.querySelectorAll('[data-attach-webdav]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.attachWebdav;
      const baseUrl = prompt('WebDAV server URL.\n\nExamples:\n  Synology DSM:    https://<dns-name>:5006/\n  Nextcloud:       https://nc.example.com/remote.php/dav/files/<user>/\n  TrueNAS:         https://nas.example.com/dav/\n\nMust be reachable from the public internet (Cloudflare Tunnel recommended).');
      if (!baseUrl) return;
      const username = prompt('Username:');
      if (!username) return;
      const password = prompt('Password (or app-specific token):');
      if (!password) return;
      const rootPath = await pickRemoteFolder('webdav', { baseUrl, username, password }, { purpose: btn.dataset.purpose });
      if (rootPath == null) return;
      try {
        await api('/api/admin/storage/folder/webdav', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ libraryId: libId, baseUrl, username, password, rootPath }),
        });
        refresh();
      } catch (e) {
        showError('Attach failed: ' + e.message);
      }
    });
  });

  body.querySelectorAll('[data-duplicates]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.duplicates;
      const box = document.getElementById('books-list-' + libId);
      box.style.display = 'block';
      box.textContent = 'Checking…';
      try {
        const r = await api('/api/admin/libraries/' + libId + '/duplicates');
        if (!r.groups.length) { box.textContent = 'No title appears twice in this library.'; return; }
        box.innerHTML = '';
        const intro = document.createElement('p');
        intro.className = 'muted';
        intro.textContent = r.groups.length + ' title(s) registered more than once. Each row shows where that copy lives and how much of it is there — keep the longest and remove the rest.';
        box.appendChild(intro);
        for (const g of r.groups) {
          const h = document.createElement('div');
          h.className = 'section-title';
          h.style.marginTop = '0.75rem';
          h.textContent = (g.title || '(untitled)') + (g.author ? ' · ' + g.author : '');
          const tag = document.createElement('span');
          tag.className = 'muted';
          tag.style.fontWeight = '400';
          tag.style.fontSize = '0.85rem';
          // One copy per backend is usually on purpose; two on the same one
          // is the accident.
          tag.textContent = g.acrossBackends
            ? ' — one copy on each of ' + g.items.length + ' backends'
            : ' — ' + g.items.length + ' copies on the same backend';
          h.appendChild(tag);
          box.appendChild(h);
          const rows = document.createElement('div');
          renderBooksList(rows, g.items.map((it) => ({ ...it, title: it.backend + ' · ' + it.rel_path })));
          box.appendChild(rows);
        }
      } catch (e) {
        box.textContent = 'Could not check: ' + e.message;
      }
    });
  });

  body.querySelectorAll('[data-views]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const panel = document.getElementById('views-panel-' + btn.dataset.views);
      if (!panel) return;
      if (panel.style.display !== 'none') { panel.style.display = 'none'; return; }
      panel.style.display = 'block';
      loadViewsPanel(btn.dataset.views, panel);
    });
  });

  body.querySelectorAll('[data-show-books]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.showBooks;
      const list = document.getElementById('books-list-' + libId);
      if (!list) return;
      // Toggle: hide if already shown.
      if (list.style.display !== 'none' && list.dataset.loaded === '1') {
        list.style.display = 'none';
        return;
      }
      list.style.display = 'block';
      list.textContent = 'Loading…';
      try {
        const data = await api('/api/admin/libraries/' + libId + '/items');
        renderBooksList(list, data.items || []);
        list.dataset.loaded = '1';
      } catch (e) {
        list.textContent = 'Failed to load books: ' + e.message;
      }
    });
  });

  body.querySelectorAll('[data-reprobe-missing]').forEach((btn) => {
    btn.addEventListener('click', () => runReprobe(btn.dataset.reprobeMissing, btn, true, 'Re-probe books missing chapters'));
  });

  body.querySelectorAll('[data-reprobe-all]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm('Re-probe every book in this library? This re-reads each m4b\'s moov atom — for a 100-book library that\'s ~500 MB of pCloud bandwidth and several minutes of wall time.')) return;
      runReprobe(btn.dataset.reprobeAll, btn, false, 'Re-probe all');
    });
  });

  body.querySelectorAll('[data-upload-toggle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const area = document.getElementById('upload-area-' + btn.dataset.uploadToggle);
      if (area) area.classList.toggle('open');
    });
  });

  body.querySelectorAll('[data-upload-go]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.uploadGo;
      const area = document.getElementById('upload-area-' + libId);
      const folderId = area && area.dataset.folder;
      const fileInput = document.querySelector('[data-upload-files="' + libId + '"]');
      const subfolderInput = document.querySelector('[data-upload-subfolder="' + libId + '"]');
      if (!folderId || !fileInput || !fileInput.files || !fileInput.files.length) {
        showError('Pick at least one file to upload.');
        return;
      }
      const subfolder = (subfolderInput && subfolderInput.value || '').trim().replace(/^\/+|\/+$/g, '');
      const listEl = document.getElementById('upload-list-' + libId);
      btn.disabled = true;
      try {
        for (const file of fileInput.files) {
          await uploadFile(folderId, file, subfolder, listEl);
        }
        const done = document.createElement('div');
        done.className = 'muted';
        done.style.cssText = 'margin-top:0.5rem; font-size:0.85rem';
        done.textContent = 'Batch finished. Reload the page to refresh library counts.';
        listEl.appendChild(done);
      } finally {
        btn.disabled = false;
        fileInput.value = '';
        // Deliberately no refresh() here — refresh re-renders the libraries
        // pane and wipes this upload-list (and any error rows) before the
        // user can read them. Manual reload picks up new counts.
      }
    });
  });

  body.querySelectorAll('[data-fetch-go]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.fetchGo;
      const area = document.getElementById('upload-area-' + libId);
      const folderId = area && area.dataset.folder;
      const urlInput = document.querySelector('[data-fetch-url="' + libId + '"]');
      const nameInput = document.querySelector('[data-fetch-name="' + libId + '"]');
      const subfolderInput = document.querySelector('[data-upload-subfolder="' + libId + '"]');
      const url = (urlInput && urlInput.value || '').trim();
      if (!folderId || !url) {
        showError('Paste a download URL first.');
        return;
      }
      const subfolder = (subfolderInput && subfolderInput.value || '').trim().replace(/^\/+|\/+$/g, '');
      let name = (nameInput && nameInput.value || '').trim();
      if (!name) name = fileNameFromUrl(url);
      if (!name) {
        showError('Could not work out a file name from that URL — fill in "Save as".');
        return;
      }
      if (!/\.(m4b|m4a|aac|zip)$/i.test(name)) {
        if (!confirm('"' + name + '" is not .m4b/.m4a/.aac/.zip — it will be saved to pCloud but not registered as a book. Continue?')) return;
      }
      const listEl = document.getElementById('upload-list-' + libId);
      btn.disabled = true;
      try {
        await fetchUrlToPcloud(folderId, url, joinPath(subfolder, name), listEl);
        urlInput.value = '';
        nameInput.value = '';
      } finally {
        btn.disabled = false;
      }
    });
  });

  body.querySelectorAll('[data-attach-pcloud]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const libId = btn.dataset.attachPcloud;
      const profiles = status.profiles.filter((p) => p.provider === 'pcloud');
      const profileId = window.__freshProfileId
        || (profiles.length === 1 ? profiles[0].id
            : prompt('pCloud profile id:', profiles[0].id));
      if (!profileId) return;
      const picked = await pickRemoteFolder('pcloud_oauth', {}, { profileId, purpose: btn.dataset.purpose });
      if (picked == null) return;
      const rootPath = '/' + picked;
      try {
        await api('/api/admin/storage/folder/pcloud', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ libraryId: libId, profileId, rootPath }),
        });
        refresh();
      } catch (e) {
        showError('Attach failed: ' + e.message);
      }
    });
  });
}

// ─── Podcast libraries ──────────────────────────────────────────────────────
//
// A podcast library's shows come from feeds (src/lib/podcasts.ts), so its
// block has no upload, scan-a-folder or re-probe: search Apple's directory
// (or paste a feed URL) to subscribe, import and export OPML, and per show
// follow or unfollow, check the feed, switch archiving to pCloud, or (the
// owner) delete it for everyone. Lists are per person (migration 0028):
// subscribing to a feed the library has follows that show, and is open to
// every member; the shows panel lists every show with who follows it.

function podcastLibraryHtml(lib, folders, s, isOwner, canAdd, status) {
  const id = escapeHtml(lib.id);
  const pc = folders.find((f) => f.provider === 'pcloud_oauth');
  let h = '<div style="margin-bottom: 1.5rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border);">';
  h += '<strong>' + escapeHtml(lib.name) + '</strong> <span class="muted">· podcasts · ' + id + '</span><br>';
  h += '<span class="muted" style="font-size:0.85rem;">' + s.bookCount + ' show' + (s.bookCount === 1 ? '' : 's') + ' · '
    + (pc ? 'can archive episodes to pCloud ' + escapeHtml((pc.config && pc.config.rootPath) || '/')
      : 'stream only: episodes play from their publishers and nothing is archived') + '</span>';
  h += '<div class="row" style="flex-wrap:wrap; gap:0.5rem; margin-top:0.5rem">';
  h += '<button data-scan="' + id + '" title="Check every show for new episodes now. The server also checks each feed hourly.">Check feeds now</button>';
  h += '<button class="secondary" data-pod-shows="' + id + '" data-pod-pcloud="' + (pc ? '1' : '') + '">Shows (' + s.bookCount + ')</button>';
  h += '<button class="secondary" data-pod-add="' + id + '">Add podcast…</button>';
  h += '<a class="btn secondary" href="/api/libraries/' + id + '/opml" download="' + escapeHtml(lib.name) + '.opml" title="Every show\'s feed, for importing into another podcast app">Export OPML</a>';
  if (isOwner && !pc && (status.profiles || []).some((p) => p.provider === 'pcloud')) {
    h += '<button class="secondary" data-attach-pcloud="' + id + '" title="Move this library onto pCloud so episodes can be archived there. Episodes keep playing from their publishers until archived.">Archive to pCloud…</button>';
  }
  h += '</div>';
  // Filled by wirePodcastLibraries from /api/analysis/runs (canAdd only).
  if (canAdd) h += '<div class="muted" data-pod-runs="' + id + '" style="font-size:0.85rem;margin-top:0.4rem"></div>';
  // Ads found per audio host (/api/analysis/hosts, canAdd), loaded on demand.
  if (canAdd) h += '<div style="margin-top:0.3rem"><button class="secondary" data-pod-hosts="' + id + '" title="Which hosts serve these episodes, and how many inserted ads the analyses found, by who fetched the file">Ads by host</button><div data-pod-hosts-out="' + id + '" style="display:none"></div></div>';
  // Subscribing is open to every member (a podcast list is personal);
  // archiving spends the library's pCloud, so that box is canAdd's.
  h += '<div class="upload-area" id="pod-add-' + id + '">';
  h += '<div class="upload-row"><input type="text" data-pod-term="' + id + '" placeholder="Search Apple Podcasts, or paste a feed URL">';
  h += '<button data-pod-search="' + id + '">Search</button></div>';
  if (pc && canAdd) h += '<label class="muted" style="display:block;margin-bottom:0.5rem"><input type="checkbox" data-pod-archive="' + id + '"> Archive new episodes to pCloud</label>';
  h += '<div data-pod-results="' + id + '"></div>';
  h += '<div class="upload-row" style="margin-top:0.6rem"><span class="muted">Or import an OPML file from another podcast app:</span>';
  h += '<input type="file" accept=".opml,.xml,text/xml,text/x-opml" data-pod-opml="' + id + '"></div>';
  h += '<div data-pod-opml-out="' + id + '" class="muted"></div>';
  h += '</div>';
  h += '<div id="pod-shows-' + id + '" class="books-list" style="display:none"></div>';
  h += '</div>';
  return h;
}

// Dollars as OpenRouter reports them: an analysis costs cents, so show a
// third decimal under a cent rather than rounding a real spend to $0.00.
function podMoney(n) {
  n = Number(n) || 0;
  if (n === 0) return '$0';
  return '$' + (n < 0.01 ? n.toFixed(3) : n.toFixed(2));
}

// The run log's one-line total at the top of a podcast library: all time,
// this month (the browser's calendar month), and anything in flight. The
// totals are the tenant's, so every podcast library shows the same line.
async function podLoadRunTotals(el) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let d;
  try {
    d = await api('/api/analysis/runs?limit=0&tz=' + encodeURIComponent(tz));
  } catch (e) {
    el.remove();
    return;
  }
  const t = d.totals;
  if (!t.runs && !d.active.length) { el.textContent = 'Episode analysis: no runs yet.'; return; }
  const now = new Date();
  const thisMonth = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  const m = d.months.find((x) => x.month === thisMonth);
  const hours = (sec) => (sec / 3600).toFixed(1) + ' h';
  let line = 'Episode analysis, all shows: ' + t.runs + ' run' + (t.runs === 1 ? '' : 's')
    + (t.failed ? ' (' + t.failed + ' failed)' : '') + ', ' + podMoney(t.costUsd)
    + (t.costUnknownRuns ? ' + ' + t.costUnknownRuns + ' not recorded' : '')
    + ', ' + hours(t.audioSeconds) + ' of audio'
    + ' · this month ' + (m ? m.runs + ' run' + (m.runs === 1 ? '' : 's') + ', ' + podMoney(m.costUsd) : 'none');
  const running = d.active.filter((a) => a.state === 'running').length;
  const queued = d.active.length - running;
  if (d.active.length) line += ' · now ' + [running ? running + ' running' : '', queued ? queued + ' queued' : ''].filter(Boolean).join(', ');
  el.textContent = line;
}

// One row per host and per who fetched the analysed files: Worker =
// Cloudflare's egress (streamed or held), pCloud = an archived copy.
async function podLoadHosts(el) {
  el.innerHTML = '<span class="muted">Loading…</span>';
  let d;
  try { d = await api('/api/analysis/hosts'); } catch (e) { el.textContent = 'Could not load: ' + e.message; return; }
  if (!d.hosts.length) { el.innerHTML = '<span class="muted">Nothing recorded yet: a host is noted when an episode is streamed, held or archived.</span>'; return; }
  const via = { worker: 'Worker', pcloud: 'pCloud', home: 'home', '': '' };
  let h = '<div style="overflow-x:auto"><table class="mini-table" style="font-size:0.85rem;border-collapse:collapse;margin-top:0.4rem">'
    + '<tr><th style="text-align:left;padding:2px 8px 2px 0">Host</th><th style="text-align:left;padding:2px 8px">Fetched by</th>'
    + '<th style="text-align:right;padding:2px 8px" title="Episodes whose audio a fetch saw this host serve">Seen</th>'
    + '<th style="text-align:right;padding:2px 8px" title="Analysed files (one per stitch)">Analysed</th>'
    + '<th style="text-align:right;padding:2px 8px" title="Analysed files with at least one inserted ad">With ads</th>'
    + '<th style="text-align:right;padding:2px 0 2px 8px" title="Inserted-ad seconds per analysed file">Avg ad time</th></tr>';
  for (const r of d.hosts) {
    const pct = r.analysed ? Math.round(100 * r.withInserted / r.analysed) + '%' : '';
    h += '<tr><td style="padding:2px 8px 2px 0">' + escapeHtml(r.name) + '</td>'
      + '<td style="padding:2px 8px" class="muted">' + escapeHtml(via[r.via] != null ? via[r.via] : r.via) + '</td>'
      + '<td style="text-align:right;padding:2px 8px">' + (r.seen || '') + '</td>'
      + '<td style="text-align:right;padding:2px 8px">' + (r.analysed || '') + '</td>'
      + '<td style="text-align:right;padding:2px 8px">' + (r.analysed ? r.withInserted + ' (' + pct + ')' : '') + '</td>'
      + '<td style="text-align:right;padding:2px 0 2px 8px">' + (r.analysed ? Math.round(r.avgInsertedSeconds) + ' s' : '') + '</td></tr>';
  }
  el.innerHTML = h + '</table></div>';
}

function wirePodcastLibraries(body, status) {
  body.querySelectorAll('[data-pod-runs]').forEach((el) => podLoadRunTotals(el));
  body.querySelectorAll('[data-pod-hosts]').forEach((btn) => btn.addEventListener('click', () => {
    const out = body.querySelector('[data-pod-hosts-out="' + btn.dataset.podHosts + '"]');
    const open = out.style.display === 'none';
    out.style.display = open ? '' : 'none';
    if (open) podLoadHosts(out);
  }));
  body.querySelectorAll('[data-pod-add]').forEach((btn) => btn.addEventListener('click', () => {
    const area = document.getElementById('pod-add-' + btn.dataset.podAdd);
    area.classList.toggle('open');
    if (area.classList.contains('open')) area.querySelector('[data-pod-term]').focus();
  }));
  body.querySelectorAll('[data-pod-shows]').forEach((btn) => btn.addEventListener('click', () => {
    const panel = document.getElementById('pod-shows-' + btn.dataset.podShows);
    const open = panel.style.display === 'none';
    panel.style.display = open ? '' : 'none';
    if (open) podLoadShows(btn.dataset.podShows, panel, status, !!btn.dataset.podPcloud);
  }));
  body.querySelectorAll('[data-pod-search]').forEach((btn) => {
    const libId = btn.dataset.podSearch;
    const input = body.querySelector('[data-pod-term="' + libId + '"]');
    const go = () => podSearch(libId, input.value.trim(), body);
    btn.addEventListener('click', go);
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
  body.querySelectorAll('[data-pod-opml]').forEach((inp) => inp.addEventListener('change', () => podImportOpml(inp.dataset.podOpml, inp, body)));
}

// Apple's directory searched from the browser: Apple rate-limits per IP and
// refuses the Worker's shared egress IPs (see src/lib/podcasts.ts), but it
// sends CORS headers, so each person's own IP does the asking. A pasted feed
// URL, or Apple failing, goes through the shim (which falls back to fyyd).
async function podDirectorySearch(term, country) {
  if (!/^https?:\/\//i.test(term)) {
    try {
      const q = new URLSearchParams({ term, entity: 'podcast', media: 'podcast', country, limit: '25' });
      const r = await fetch('https://itunes.apple.com/search?' + q, { credentials: 'omit' });
      if (r.ok) {
        const d = await r.json();
        // One result per feed: Apple can list a feed twice under two ids.
        const seen = new Set();
        return (d.results || []).filter((x) => {
          const k = x.feedUrl && x.feedUrl.toLowerCase().replace(/^https?:\/\/(www\.)?/, '').replace(/\/+$/, '');
          if (!k || seen.has(k)) return false;
          seen.add(k);
          return true;
        }).map((x) => ({
          id: x.collectionId, artistId: x.artistId || null, title: x.collectionName, artistName: x.artistName,
          genres: x.genres || [], cover: x.artworkUrl600 || x.artworkUrl100 || '', trackCount: x.trackCount,
          feedUrl: x.feedUrl, pageUrl: x.collectionViewUrl,
        }));
      }
    } catch (e) { /* fall through to the shim */ }
  }
  return api('/api/search/podcast?term=' + encodeURIComponent(term) + '&country=' + country);
}

async function podSearch(libId, term, body) {
  const out = body.querySelector('[data-pod-results="' + libId + '"]');
  if (!term) return;
  out.innerHTML = '<p class="muted">Searching…</p>';
  let results;
  try {
    results = await podDirectorySearch(term, 'au');
  } catch (e) {
    out.innerHTML = '<p class="warn">' + escapeHtml(e.message) + '</p>';
    return;
  }
  if (!results.length) { out.innerHTML = '<p class="muted">Nothing found.</p>'; return; }
  let h = '';
  results.forEach((r, i) => {
    h += '<div style="display:flex;gap:0.6rem;align-items:center;padding:0.4rem 0;border-bottom:1px solid var(--border)">';
    if (r.cover) h += '<img src="' + escapeHtml(r.cover) + '" alt="" loading="lazy" style="width:48px;height:48px;border-radius:4px;object-fit:cover;flex-shrink:0">';
    h += '<div style="flex:1;min-width:0"><strong>' + escapeHtml(r.title) + '</strong><br><span class="muted" style="font-size:0.85rem">'
      + escapeHtml(r.artistName || '') + (r.trackCount ? ' · ' + r.trackCount + ' episodes' : '')
      + (r.genres && r.genres.length ? ' · ' + escapeHtml(r.genres[0]) : '') + '</span></div>';
    h += '<button data-pod-sub="' + i + '">Subscribe</button></div>';
  });
  out.innerHTML = h;
  out.querySelectorAll('[data-pod-sub]').forEach((b) => b.addEventListener('click', async () => {
    const r = results[Number(b.dataset.podSub)];
    const archiveBox = body.querySelector('[data-pod-archive="' + libId + '"]');
    b.disabled = true; b.textContent = 'Subscribing…';
    try {
      const item = await api('/api/podcasts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          libraryId: libId,
          media: {
            metadata: {
              feedUrl: r.feedUrl, title: r.title, author: r.artistName, imageUrl: r.cover || null, genres: r.genres || [],
              itunesId: r.id ? String(r.id) : null, itunesArtistId: r.artistId ? String(r.artistId) : null, itunesPageUrl: r.pageUrl || null,
            },
            autoDownloadEpisodes: true,
            archive: !!(archiveBox && archiveBox.checked),
          },
        }),
      });
      // A feed the library already had is followed, not added again.
      b.textContent = item.followedExisting ? '✓ Following'
        : '✓ ' + item.media.numEpisodes + ' episode' + (item.media.numEpisodes === 1 ? '' : 's');
      b.className = 'secondary';
    } catch (e) {
      b.disabled = false; b.textContent = 'Subscribe';
      showError('Subscribe failed: ' + e.message);
    }
  }));
}

async function podImportOpml(libId, inp, body) {
  const out = body.querySelector('[data-pod-opml-out="' + libId + '"]');
  const file = inp.files && inp.files[0];
  if (!file) return;
  try {
    const parsed = await api('/api/podcasts/opml/parse', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ opmlText: await file.text() }),
    });
    if (!parsed.feeds.length) { out.textContent = 'No podcast feeds in that file.'; return; }
    if (!confirm('Subscribe to ' + parsed.feeds.length + ' podcast' + (parsed.feeds.length === 1 ? '' : 's') + ' from ' + file.name + '?')) return;
    const r = await api('/api/podcasts/opml/create', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ libraryId: libId, feeds: parsed.feeds }),
    });
    out.textContent = 'Added ' + r.created + ' show' + (r.created === 1 ? '' : 's')
      + (r.followed ? ', now following ' + r.followed + ' the library already had' : '')
      + (r.skipped.length ? '; skipped ' + r.skipped.length + ' (' + r.skipped.map((s) => s.reason).join('; ') + ')' : '')
      + '. Their episodes arrive over the next few minutes as the server checks each feed.';
  } catch (e) {
    out.textContent = 'Import failed: ' + e.message;
  } finally {
    inp.value = '';
  }
}

// Who follows a show (migration 0028). Nobody: the show is idle, kept but
// not polled, archived or analysed until someone follows it again. The
// usernames come only to the owner. A show stored only because someone
// opened it from Pholia's search (previewed_at, migration 0033) says so: it
// goes by itself 30 days after it was last opened or played.
function podFollowersLine(p) {
  const n = Number(p.followers) || 0;
  if (!n && p.previewed_at) return '<span class="muted">only looked at, nobody follows (removed after 30 days unused)</span>';
  if (!n) return '<span class="warn">idle, nobody follows</span>';
  const names = p.follower_names && p.follower_names.length ? ': ' + p.follower_names.map(escapeHtml).join(', ') : '';
  return n + ' follower' + (n === 1 ? '' : 's') + names + (p.following ? ' (you follow it)' : '');
}

async function podLoadShows(libId, panel, status, hasPcloud) {
  panel.innerHTML = 'Loading…';
  let d;
  try {
    d = await api('/api/admin/libraries/' + libId + '/podcasts');
  } catch (e) {
    panel.innerHTML = '<p class="warn">' + escapeHtml(e.message) + '</p>';
    return;
  }
  if (!d.podcasts.length) { panel.innerHTML = '<p class="muted">No shows yet. Use "Add podcast…".</p>'; return; }
  const owner = status.role === 'owner';
  const canAdd = !!status.canAdd;
  let h = '';
  for (const p of d.podcasts) {
    const id = escapeHtml(p.library_item_id);
    h += '<div style="display:flex;gap:0.6rem;align-items:center;padding:0.45rem 0;border-bottom:1px solid var(--border);flex-wrap:wrap">';
    h += '<img src="/api/items/' + id + '/cover" alt="" loading="lazy" style="width:40px;height:40px;border-radius:4px;object-fit:cover">';
    h += '<div style="flex:1;min-width:12rem"><strong>' + escapeHtml(p.title || p.feed_url) + '</strong><br><span class="muted" style="font-size:0.8rem">'
      + p.on_show + ' on the show · ' + p.in_feed + ' in the feed'
      + (p.archive ? ' · archived ' + p.archived + (p.archiving ? ', ' + p.archiving + ' in progress' : '')
        + (p.archive_errors ? ', <span class="warn">' + p.archive_errors + ' failed</span>' : '') : '')
      + ' · checked ' + abbAgo(p.last_episode_check)
      + '<br>' + podFollowersLine(p)
      + (p.last_error ? '<br><span class="warn">' + escapeHtml(p.last_error) + '</span>' : '')
      + '<br>Analysis ' + (p.analyse === 'on' ? 'on' : p.analyse === 'off' ? 'off' : 'auto')
      + ': ' + p.analysed + ' done' + (p.analysing ? ', ' + p.analysing + ' waiting or running' : '')
      + (p.analysis_runs ? ' · ' + p.analysis_runs + ' run' + (p.analysis_runs === 1 ? '' : 's') + ', ' + podMoney(p.analysis_cost) : '')
      + (p.analysis_island ? ' (running on ' + escapeHtml(p.analysis_island) + ')' : '')
      + (p.analysis_errors ? ', <span class="warn">' + p.analysis_errors + ' failed</span>' : '')
      + (p.analysis_last_error ? '<br><span class="warn">' + escapeHtml(p.analysis_last_error) + '</span>' : '') + '</span></div>';
    h += '<button class="secondary" data-pod-follow="' + id + '" data-pod-following="' + (p.following ? '1' : '') + '" data-pod-title="' + escapeHtml(p.title || '') + '">'
      + (p.following ? 'Unfollow' : 'Follow') + '</button>';
    // Private (migration 0035): listed only to its followers. The server lets
    // the owner and anyone who follows the show change it, and a member never
    // sees a private show they don't follow.
    if (owner || p.following) {
      h += '<label class="muted" style="font-size:0.85rem" title="Only people who follow this show see it in their lists, not other members of the library"><input type="checkbox" data-pod-private="' + id + '"' + (p.private ? ' checked' : '') + '> Private</label>';
    }
    if (canAdd) {
      h += '<select data-pod-analyse="' + id + '" title="Transcribe new episodes on the Mac: align chapters and transcripts, find inserted ads">'
        + [['', 'Analysis: auto'], ['on', 'Analysis: on'], ['off', 'Analysis: off']]
          .map((o) => '<option value="' + o[0] + '"' + ((p.analyse || '') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('')
        + '</select>';
      h += '<button class="secondary" data-pod-check="' + id + '">Check now</button>';
      if (hasPcloud) {
        h += '<label class="muted" style="font-size:0.85rem" title="Copy each new episode into pCloud as it comes out"><input type="checkbox" data-pod-arch="' + id + '"' + (p.archive ? ' checked' : '') + '> Archive</label>';
        if (p.archive) h += '<button class="secondary" data-pod-archall="' + id + '" title="Queue every episode on the show that isn\'t archived yet">Archive all</button>';
      }
    }
    if (owner) h += '<button class="danger" data-pod-remove="' + id + '" data-pod-title="' + escapeHtml(p.title || '') + '" data-pod-archived="' + p.archived + '" title="Remove the show from the library, from every member\'s list">Delete show</button>';
    h += '</div>';
  }
  panel.innerHTML = h;
  const reload = () => podLoadShows(libId, panel, status, hasPcloud);

  panel.querySelectorAll('[data-pod-follow]').forEach((b) => b.addEventListener('click', async () => {
    const following = !!b.dataset.podFollowing;
    if (following && !confirm('Stop following ' + (b.dataset.podTitle || 'this podcast') + '? It leaves your list; your progress is kept.')) return;
    b.disabled = true;
    try {
      await api('/api/podcasts/' + b.dataset.podFollow + '/follow', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ follow: !following }),
      });
      reload();
    } catch (e) {
      b.disabled = false;
      showError((following ? 'Unfollow' : 'Follow') + ' failed: ' + e.message);
    }
  }));
  panel.querySelectorAll('[data-pod-private]').forEach((box) => box.addEventListener('change', async () => {
    try {
      await api('/api/podcasts/' + box.dataset.podPrivate + '/private', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ private: box.checked }),
      });
    } catch (e) {
      box.checked = !box.checked;
      showError('Change failed: ' + e.message);
    }
  }));
  panel.querySelectorAll('[data-pod-check]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true; b.textContent = 'Checking…';
    try {
      const r = await api('/api/podcasts/' + b.dataset.podCheck + '/checknew');
      b.textContent = r.episodes.length ? '+' + r.episodes.length + ' new' : 'Nothing new';
      setTimeout(reload, 1200);
    } catch (e) {
      b.disabled = false; b.textContent = 'Check now';
      showError('Check failed: ' + e.message);
    }
  }));
  panel.querySelectorAll('[data-pod-analyse]').forEach((sel) => sel.addEventListener('change', async () => {
    try {
      await api('/api/items/' + sel.dataset.podAnalyse + '/media', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ analyse: sel.value || null }),
      });
      reload();
    } catch (e) {
      showError('Change failed: ' + e.message);
      reload();
    }
  }));
  panel.querySelectorAll('[data-pod-arch]').forEach((box) => box.addEventListener('change', async () => {
    try {
      await api('/api/items/' + box.dataset.podArch + '/media', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ archive: box.checked }),
      });
      reload();
    } catch (e) {
      box.checked = !box.checked;
      showError('Change failed: ' + e.message);
    }
  }));
  panel.querySelectorAll('[data-pod-archall]').forEach((b) => b.addEventListener('click', async () => {
    b.disabled = true;
    try {
      // Every episode in the feed since 2026-10-21, not just the show's:
      // say how many before starting (Late Night Linux Family is 1,044).
      const st = await api('/api/podcasts/' + b.dataset.podArchall + '/archive');
      if (!st.toCopy) { b.textContent = 'Nothing left to copy'; return; }
      const mins = Math.ceil((st.queueAhead + st.toCopy) / 3) * 2 + 4;
      const when = mins < 60 ? mins + ' min' : (Math.round(mins / 6) / 10) + ' h';
      if (!confirm('Copy ' + st.toCopy + ' episode' + (st.toCopy === 1 ? '' : 's') + ' into pCloud? That is every episode in the feed not there yet: about ' + when + ', 3 every 2 minutes.')) { b.disabled = false; return; }
      const r = await api('/api/podcasts/' + b.dataset.podArchall + '/archive', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
      });
      b.textContent = r.queued + ' queued';
      setTimeout(reload, 1200);
    } catch (e) {
      b.disabled = false;
      showError('Archive failed: ' + e.message);
    }
  }));
  panel.querySelectorAll('[data-pod-remove]').forEach((b) => b.addEventListener('click', async () => {
    const title = b.dataset.podTitle || 'this podcast';
    if (!confirm('Delete ' + title + ' for everyone? It leaves every member\'s list, and everyone\'s listening progress on it goes with it. To take it off only your list, Unfollow.')) return;
    const archived = Number(b.dataset.podArchived || '0');
    const files = archived > 0 && confirm('Also delete its ' + archived + ' archived episode' + (archived === 1 ? '' : 's') + ' from pCloud?\n\nCancel keeps the files.');
    b.disabled = true;
    try {
      await api('/api/admin/items/' + b.dataset.podRemove + (files ? '?deleteFiles=1' : ''), { method: 'DELETE' });
      reload();
      refresh();
    } catch (e) {
      b.disabled = false;
      showError('Delete failed: ' + e.message);
    }
  }));
}

// ─── Music libraries ────────────────────────────────────────────────────────
//
// Only the storage is managed here (connections live in one place, and the
// attach buttons are the audiobook ones); songs, scans and app passwords are
// the music Worker's own page, /music/admin. Audiobook apps are never shown
// these: they come from status.music, not from /api/libraries.

function musicLibraryHtml(lib, isOwner, status) {
  const id = escapeHtml(lib.id);
  let h = '<div data-music-library="' + id + '" style="margin-bottom: 1.5rem; padding-bottom: 1rem; border-bottom: 1px solid var(--border);">';
  h += '<strong>' + escapeHtml(lib.name) + '</strong> <span class="badge-music">music</span> <span class="muted">· ' + id + '</span>';
  h += '<div style="margin: 0.5rem 0;">';
  for (const f of lib.folders) {
    h += '<div style="display:flex; gap:0.5rem; align-items:center; padding:0.4rem 0.5rem; margin:0.25rem 0; background:var(--bg); border:1px solid var(--border); border-radius:4px; flex-wrap:wrap;">';
    h += '<code style="flex-shrink:0">' + escapeHtml(f.provider) + '</code><span class="badge-music">music</span>';
    h += '<span class="muted" style="flex:1; min-width:0; font-size: 0.85rem; word-break: break-all;">' + describeFolder(f) + '</span>';
    if (isOwner) h += '<button class="danger" data-music="1" data-remove-folder="' + escapeHtml(f.id) + '" data-folder-books="0" style="font-size:0.8rem; padding:0.2rem 0.6rem; flex-shrink:0">Remove</button>';
    h += '</div>';
  }
  if (!lib.folders.length) h += '<span class="muted" style="font-size:0.85rem">No storage yet. Connect the folder your music is in:</span>';
  h += '</div>';
  if (isOwner) {
    h += '<div class="row" style="flex-wrap: wrap; gap: 0.5rem;">';
    h += '<button class="secondary" data-purpose="music" data-attach-s3="' + id + '">S3-compat (R2 / B2 / S3 / Wasabi)</button>';
    h += '<button class="secondary" data-purpose="music" data-attach-webdav="' + id + '">WebDAV (NAS)</button>';
    if ((status.profiles || []).some((p) => p.provider === 'pcloud')) h += '<button class="secondary" data-purpose="music" data-attach-pcloud="' + id + '">pCloud (OAuth)</button>';
    h += '<button class="danger" data-delete-music="' + id + '">Remove library</button>';
    h += '</div>';
  }
  return h + '</div>';
}

function wireMusicLibraries(body) {
  body.querySelectorAll('[data-delete-music]').forEach((btn) => btn.addEventListener('click', async () => {
    if (!confirm('Remove this music library and disconnect its storage? The files themselves are NOT deleted.')) return;
    try {
      await api('/api/admin/music/libraries/' + encodeURIComponent(btn.dataset.deleteMusic), { method: 'DELETE' });
      refresh();
    } catch (e) { if (!(e instanceof UnauthorizedError)) showError('Remove failed: ' + e.message); }
  }));
}

// Every signed-in person gets the link: app passwords are each person's own.
function renderMusic(status) {
  const music = status.music || { ready: false, libraries: [] };
  document.getElementById('music-card').style.display = music.ready || music.libraries.length ? '' : 'none';
  document.getElementById('music-open').style.display = music.ready ? '' : 'none';
  document.getElementById('music-card-text').textContent = music.ready
    ? 'Listen with any Subsonic app. Make a password for each app there' + (status.role === 'owner' ? ', and scan your music.' : '.')
    : 'This server has no music service connected yet, so these libraries cannot be played.';
}

// Owner-only "New library" form at the foot of the Libraries card. Book
// libraries need storage; a podcast library may have none (stream only).
function newLibraryHtml(status) {
  const profiles = (status.profiles || []).filter((p) => p.provider === 'pcloud');
  let h = '<details style="margin-top:0.5rem"><summary>New library…</summary>';
  h += '<div class="upload-row" style="margin-top:0.5rem">';
  h += '<input type="text" data-newlib-name placeholder="Name, e.g. Podcasts" style="flex:1;min-width:10rem">';
  h += '<select data-newlib-type><option value="podcast">Podcasts</option><option value="book">Audiobooks</option>'
    + (status.music && status.music.ready ? '<option value="music">Music</option>' : '') + '</select>';
  h += '<select data-newlib-storage>';
  for (const p of profiles) h += '<option value="' + escapeHtml(p.id) + '">pCloud ' + escapeHtml(p.account_label || p.id) + '</option>';
  h += '<option value="none">No storage (podcasts stream only)</option></select>';
  h += '<input type="text" data-newlib-root placeholder="pCloud folder, e.g. Podcasts" style="max-width:13rem">';
  h += '<button data-newlib-go>Create</button></div>';
  h += '<p class="muted" style="font-size:0.85rem;margin:0">A podcast library on pCloud can archive episodes there as they come out; one with no storage plays every episode from its publisher. Apps list the new library beside the others.</p>';
  h += '</details>';
  return h;
}

function wireNewLibrary(body) {
  const go = body.querySelector('[data-newlib-go]');
  if (!go) return;
  const storageSel = body.querySelector('[data-newlib-storage]');
  const rootInput = body.querySelector('[data-newlib-root]');
  const typeSel = body.querySelector('[data-newlib-type]');
  const none = storageSel.querySelector('option[value="none"]');
  const noneText = none.textContent;
  const sync = () => {
    rootInput.style.display = storageSel.value === 'none' ? 'none' : '';
    none.textContent = typeSel.value === 'music' ? 'S3 or WebDAV (connect it next)' : noneText;
  };
  storageSel.addEventListener('change', sync);
  typeSel.addEventListener('change', sync);
  sync();
  go.addEventListener('click', async () => {
    const name = body.querySelector('[data-newlib-name]').value.trim();
    const type = body.querySelector('[data-newlib-type]').value;
    if (!name) { showError('Give the library a name'); return; }
    const storage = storageSel.value === 'none' ? 'none'
      : { profileId: storageSel.value, rootPath: rootInput.value.trim() || (type === 'podcast' ? 'Podcasts' : type === 'music' ? 'Music' : 'Audiobooks') };
    go.disabled = true;
    try {
      await api('/api/admin/libraries', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, mediaType: type, storage }),
      });
      refresh();
    } catch (e) {
      go.disabled = false;
      showError('Create failed: ' + e.message);
    }
  });
}

// ─── AudioBookBay → Real-Debrid ─────────────────────────────────────────────

let abbWired = false;

function renderAbb(status, libraries) {
  const card = document.getElementById('abb-card');
  const target = document.getElementById('abb-target');
  // One option per pCloud folder; the fetch-url flow only works on pcloud_oauth.
  const libName = {};
  for (const lib of libraries) libName[lib.id] = lib.name;
  void libraries;
  const prev = target.value;
  target.innerHTML = '';
  for (const f of status.folders || []) {
    if (f.provider !== 'pcloud_oauth') continue;
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.dataset.libraryId = f.libraryId;
    opt.textContent = (f.libraryName || libName[f.libraryId] || f.libraryId) + ' → pCloud ' + ((f.config && f.config.rootPath) || '/');
    target.appendChild(opt);
  }
  if (prev) target.value = prev;
  // A member without the members-can-add switch can't grab, so the whole
  // card goes (search alone would only tease). The catalogue crawler box is
  // the owner's dashboard.
  card.style.display = target.options.length && status.canAdd ? 'block' : 'none';
  document.getElementById('abb-catalog').style.display = status.role === 'owner' ? '' : 'none';
  document.getElementById('abb-node-keys-box').style.display = status.isInstanceOwner ? '' : 'none';
  audibleRender(status, libraries);
  if (abbWired) return;
  abbWired = true;

  abbLoadSettings();
  document.getElementById('abb-rd-refresh').addEventListener('click', abbLoadRdList);
  document.getElementById('abb-rd').addEventListener('toggle', (ev) => { if (ev.target.open) abbLoadRdList(); });
  abbLoadRdList();
  document.getElementById('abb-save').addEventListener('click', abbSaveSettings);
  document.getElementById('abb-test').addEventListener('click', abbTestSettings);
  document.getElementById('abb-search').addEventListener('click', abbDoSearch);
  document.getElementById('abb-browse').addEventListener('click', () => abbBrowse(1));
  document.getElementById('abb-cat').addEventListener('change', () => abbBrowse(1));
  abbLoadFacets();
  document.getElementById('abb-catalog-refresh').addEventListener('click', abbLoadCatalog);
  document.getElementById('abb-catalog').addEventListener('toggle', (ev) => { if (ev.target.open) abbLoadCatalog(); abbCatalogPolling(); });
  document.addEventListener('visibilitychange', abbCatalogPolling);
  for (const b of document.querySelectorAll('#abb-catalog [data-catalog]')) b.addEventListener('click', () => abbCatalogAction(b.dataset.catalog, b));
  document.getElementById('abb-budget').addEventListener('change', (ev) => abbCatalogAction('set-budget', ev.target, Number(ev.target.value)));
  document.getElementById('abb-node-keys-box').addEventListener('toggle', (ev) => { if (ev.target.open) abbLoadNodeKeys(); });
  document.getElementById('abb-node-add').addEventListener('click', abbMakeNodeKey);
  document.getElementById('abb-node-name').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') abbMakeNodeKey(); });
  document.getElementById('abb-node-copy').addEventListener('click', () => {
    navigator.clipboard.writeText(document.getElementById('abb-node-new-env').textContent).catch(() => {});
  });
  document.getElementById('abb-node-done').addEventListener('click', () => {
    document.getElementById('abb-node-new').style.display = 'none';
    document.getElementById('abb-node-new-env').textContent = '';
  });
  abbLoadCatalog();
  const q = document.getElementById('abb-q');
  const clear = document.getElementById('abb-clear');
  const syncClear = () => q.parentElement.classList.toggle('has-value', q.value.length > 0);
  q.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') abbDoSearch(); });
  q.addEventListener('input', syncClear);
  clear.addEventListener('click', () => {
    q.value = '';
    syncClear();
    document.getElementById('abb-results').innerHTML = '';
    q.focus();
  });
  syncClear();
}

function abbLibraryIdForFolder(folderId) {
  const opt = [...document.getElementById('abb-target').options].find((o) => o.value === folderId);
  return opt ? opt.dataset.libraryId : null;
}

// The torrent service grabs go through (settings' debridName): TorBox when
// its key is set, else Real-Debrid (2026-11-26).
let DEBRID = 'Real-Debrid';

async function abbLoadSettings() {
  const st = document.getElementById('abb-settings-status');
  try {
    const s = await api('/api/admin/abb/settings');
    if (s.debridName) DEBRID = s.debridName;
    document.querySelectorAll('.abb-debrid-name').forEach((el) => { el.textContent = DEBRID; });
    document.getElementById('abb-rd').placeholder = s.rdTokenSet ? 'Real-Debrid API token (saved — leave blank to keep)' : 'Real-Debrid API token (real-debrid.com/apitoken)';
    document.getElementById('abb-tb').placeholder = s.tbTokenSet ? 'TorBox API key (saved — leave blank to keep)' : 'TorBox API key (torbox.app/settings)';
    if (!s.canEdit) {
      for (const id of ['abb-rd', 'abb-tb', 'abb-save']) document.getElementById(id).disabled = true;
      st.textContent = 'Only the tenant owner can change this.';
    } else if (s.encryptionConfigured === false) {
      document.getElementById('abb-settings').open = true;
      st.textContent = 'The server has no SETTINGS_KEY secret, so credentials can\'t be stored. Run: openssl rand -base64 32 | npx wrangler secret put SETTINGS_KEY';
    } else if (!s.debrid) {
      document.getElementById('abb-settings').open = true;
      st.textContent = 'Add a TorBox API key or a Real-Debrid token to grab releases.';
    } else {
      st.textContent = 'Grabs go through ' + DEBRID + '.' + (s.tbTokenSet && s.rdTokenSet ? ' (A Real-Debrid token is saved too; TorBox is used while its key is set.)' : '');
    }
  } catch (e) {
    st.textContent = 'Could not load settings: ' + e.message;
  }
}

async function abbSaveSettings() {
  const st = document.getElementById('abb-settings-status');
  const btn = document.getElementById('abb-save');
  btn.disabled = true;
  try {
    await api('/api/admin/abb/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      // Only the Real-Debrid token; the ABB login fields were dropped from the
      // UI on 2026-09-02 (the hash is public, a member login adds nothing).
      // Blank fields are left alone server-side, so any stored login stays.
      body: JSON.stringify({ rdToken: document.getElementById('abb-rd').value, tbToken: document.getElementById('abb-tb').value }),
    });
    document.getElementById('abb-rd').value = '';
    document.getElementById('abb-tb').value = '';
    st.textContent = 'Saved.';
    await abbLoadSettings();
  } catch (e) {
    st.textContent = 'Save failed: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

async function abbTestSettings() {
  const st = document.getElementById('abb-settings-status');
  const btn = document.getElementById('abb-test');
  btn.disabled = true; st.textContent = 'Testing…';
  try {
    const r = await api('/api/admin/abb/settings/test', { method: 'POST' });
    const parts = [];
    parts.push('AudioBookBay: ' + (!r.abb.configured ? 'not configured (anonymous search only)' : r.abb.ok ? 'login OK' : 'FAILED — ' + r.abb.error));
    if (r.tb) parts.push('TorBox: ' + (!r.tb.configured ? 'no key' : r.tb.ok ? 'OK' + (r.tb.premiumUntil ? ', paid until ' + new Date(r.tb.premiumUntil).toLocaleDateString() : '') + (r.tb.error ? ' — ' + r.tb.error : '') : 'FAILED — ' + r.tb.error));
    parts.push('Real-Debrid: ' + (!r.rd.configured ? 'no token' : r.rd.ok ? 'OK as ' + r.rd.username + (r.rd.premiumUntil ? ', premium until ' + new Date(r.rd.premiumUntil).toLocaleDateString() : '') + (r.rd.error ? ' — ' + r.rd.error : '') : 'FAILED — ' + r.rd.error));
    st.textContent = parts.join(' · ');
  } catch (e) {
    st.textContent = 'Test failed: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

async function abbDoSearch() {
  const q = document.getElementById('abb-q').value.trim();
  const out = document.getElementById('abb-results');
  const btn = document.getElementById('abb-search');
  if (!q) return;
  btn.disabled = true; out.textContent = 'Searching…';
  try {
    // A pasted magnet link becomes a single pseudo-result; Grab resolves it
    // server-side (title from dn=) and inspects it like any release.
    const r = /^magnet:\?/i.test(q)
      ? { results: [{ title: abbMagnetTitle(q), url: null, magnet: q, cover: null, format: null, bitrate: null, sizeBytes: null, language: '', posted: null }] }
      : await api('/api/admin/abb/search?q=' + encodeURIComponent(q) + '&lang=' + encodeURIComponent(document.getElementById('abb-search-lang').value));
    if (!r.results.length) {
      out.innerHTML = r.language
        ? '<p class="muted">0 results in ' + r.language + '. Set the language picker to "Any language" to search everything.</p>'
        : '<p class="muted">0 results. (If a known title returns nothing, AudioBookBay\'s page layout may have changed.)</p>';
      return;
    }
    out.innerHTML = '';
    if (r.liveError) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'AudioBookBay didn\'t answer (' + r.liveError + ') — showing the catalogue only.';
      out.appendChild(p);
    }
    if (r.filteredOut) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = r.filteredOut + ' live result(s) hidden by the ' + r.language + ' filter.';
      out.appendChild(p);
    }
    abbRenderResults(r.results, out);
  } catch (e) {
    out.textContent = 'Search failed: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

// Shared by search and browse. Appends to an existing table in "out" when
// there is one (browse's "Load more"), otherwise starts a new one.
function abbRenderResults(results, out) {
  let tb = out.querySelector('table > tbody');
  if (!tb) {
    const table = document.createElement('table');
    tb = document.createElement('tbody');
    table.appendChild(tb);
    out.appendChild(table);
  }
  {
    for (const res of results) {
      const tr = document.createElement('tr');
      const fmt = res.magnet ? 'Magnet link' : [res.format ? res.format.toUpperCase() : null, res.bitrate, res.sizeBytes ? formatBytes(res.sizeBytes) : null, res.language, res.posted ? 'Posted ' + res.posted : null].filter(Boolean).join(' · ');
      tr.innerHTML = '<td style="width:44px"></td><td></td><td style="width:1%; white-space:nowrap"></td>';
      if (res.cover && /^https?:/.test(res.cover)) {
        const img = document.createElement('img');
        img.className = 'abb-cover'; img.alt = ''; img.loading = 'lazy'; img.referrerPolicy = 'no-referrer';
        img.src = res.cover;
        img.addEventListener('error', () => { img.style.visibility = 'hidden'; });
        // Tap the thumbnail → the full-size linked image in a lightbox (the
        // cached webp if that host is gone). A dead host on the thumbnail
        // itself falls back the other way.
        img.dataset.full = res.coverOrig || res.cover;
        img.addEventListener('click', () => abbLightbox(img.dataset.full, res.coverCached ? res.cover : null));
        if (res.coverOrig && res.coverCached) img.addEventListener('error', () => { if (img.src !== res.coverOrig) img.src = res.coverOrig; }, { once: true });
        tr.children[0].appendChild(img);
      }
      tr.children[1].innerHTML = '<span class="abb-title" role="button" title="Show description"></span><a class="abb-ext" target="_blank" rel="noopener" title="Open on AudioBookBay">↗</a><div class="abb-sub"></div>';
      tr.children[1].querySelector('.abb-title').textContent = res.title;
      if (res.inLibrary) {
        const c = document.createElement('span');
        c.className = 'abb-inlib';
        c.title = 'A book grabbed from this release is already in the library';
        c.textContent = '✓ In library';
        tr.children[1].querySelector('.abb-ext').after(c);
      }
      if (res.infoHash) {
        const c = document.createElement('span');
        c.className = 'abb-cached';
        c.title = 'Magnet is cached — ' + DEBRID + ' gets it without a trip to AudioBookBay';
        c.textContent = '⚡ cached';
        tr.children[1].querySelector('.abb-ext').after(c);
      }
      if (res.url) tr.children[1].querySelector('.abb-ext').href = res.url; else tr.children[1].querySelector('.abb-ext').remove();
      tr.children[1].querySelector('.abb-sub').textContent = fmt;
      // Tap the title → blurb + written by / read by, fetched once.
      const drow = document.createElement('tr');
      drow.className = 'abb-details-row';
      drow.style.display = 'none';
      drow.innerHTML = '<td colspan="3"><div class="abb-details"></div></td>';
      if (res.url) tr.children[1].querySelector('.abb-title').addEventListener('click', () => abbToggleDetails(res, drow));
      const b = document.createElement('button');
      b.textContent = res.inLibrary ? 'Grab again' : 'Grab';
      if (res.inLibrary) b.className = 'secondary';
      // Progress renders in a row directly under this result, not at the
      // bottom of the list, so it's obvious which grab is which.
      const prow = document.createElement('tr');
      prow.className = 'abb-progress-row';
      prow.style.display = 'none';
      prow.innerHTML = '<td colspan="3"><div class="upload-list"></div></td>';
      b.addEventListener('click', () => {
        b.disabled = true;
        b.innerHTML = '<span class="spinner"></span>Grabbing…';
        prow.style.display = '';
        abbGrab(res, document.getElementById('abb-target').value, prow.firstChild.firstChild)
          .then((ok) => { b.textContent = ok ? 'Done ✓' : 'Retry'; b.disabled = !!ok; abbLoadRdList(); })
          .catch(() => { b.textContent = 'Retry'; b.disabled = false; });
      });
      tr.children[2].appendChild(b);
      tb.appendChild(tr);
      tb.appendChild(drow);
      tb.appendChild(prow);
    }
  }
}

function abbLightbox(src, fallback) {
  if (!src) return;
  const box = document.createElement('div');
  box.className = 'abb-lightbox';
  const img = document.createElement('img');
  img.alt = '';
  img.referrerPolicy = 'no-referrer';
  if (fallback && fallback !== src) img.addEventListener('error', () => { img.src = fallback; }, { once: true });
  img.src = src;
  box.appendChild(img);
  const close = () => { box.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (ev) => { if (ev.key === 'Escape') close(); };
  box.addEventListener('click', close);
  document.addEventListener('keydown', onKey);
  document.body.appendChild(box);
}

// ─── Audible (wharf-backed) ─────────────────────────────────────────────────
// Routes in src/routes/audible.ts; the work runs on the "audible" wharf
// project. Accounts are instance-wide; the routes are owner-only, so the
// card simply hides itself on a 403/503.

let audibleWired = false;
let audibleItems = [];
let audibleSelected = new Set();

function audibleRender(status, libraries) {
  const target = document.getElementById('audible-target');
  const prev = target.value;
  target.innerHTML = '';
  // Every folder a sync can copy into (pCloud, S3, WebDAV), pCloud first as
  // the server picks when none is named.
  const rank = { pcloud_oauth: 0, s3: 1, webdav: 2 };
  const writable = (status.folders || []).filter((f) => f.provider in rank)
    .sort((a, b) => rank[a.provider] - rank[b.provider]);
  for (const f of writable) {
    const cfg = f.config || {};
    const trim = (v) => String(v || '').replace(/^\/+|\/+$/g, '');
    let where;
    if (f.provider === 'pcloud_oauth') where = 'pCloud /' + trim(cfg.rootPath);
    else if (f.provider === 's3') where = 'S3 ' + [trim(cfg.bucket), trim(cfg.prefix)].filter(Boolean).join('/');
    else {
      let host = String(cfg.baseUrl || '');
      try { host = new URL(/^https?:/i.test(host) ? host : 'https://' + host).host; } catch (e) { /* show as typed */ }
      where = 'WebDAV ' + [host, trim(cfg.rootPath)].filter(Boolean).join('/');
    }
    const opt = document.createElement('option');
    opt.value = f.id;
    opt.dataset.library = f.libraryId;
    opt.textContent = 'into ' + (f.libraryName || f.libraryId) + ' (' + where + ')';
    target.appendChild(opt);
  }
  // A remembered choice only if it is still offered (it was a library id
  // before S3/WebDAV folders were listed).
  if (prev && [...target.options].some((o) => o.value === prev)) target.value = prev;
  if (!target.options.length) return;
  if (!audibleWired) {
    audibleWired = true;
    document.getElementById('audible-start').addEventListener('click', audibleStart);
    document.getElementById('audible-finish').addEventListener('click', audibleFinish);
    document.getElementById('audible-refresh').addEventListener('click', () => audibleLoadLibrary(true));
    document.getElementById('audible-lib-account').addEventListener('change', () => audibleLoadLibrary(false));
    document.getElementById('audible-filter').addEventListener('input', audibleDrawLibrary);
    document.getElementById('audible-sync-selected').addEventListener('click', () => audibleSync([...audibleSelected]));
    document.getElementById('audible-sync-missing').addEventListener('click', () => audibleSync(audibleItems.filter((i) => !i.synced && i.downloadable !== false && i.content_type !== 'Podcast').map((i) => i.asin)));
    document.getElementById('audible-jobs').addEventListener('toggle', (ev) => { if (ev.target.open) audibleLoadJobs(); });
  }
  audibleLoadAccounts();
}

async function audibleLoadAccounts(live) {
  const card = document.getElementById('audible-card');
  const box = document.getElementById('audible-accounts');
  try {
    const r = await api('/api/admin/audible/accounts' + (live ? '?live=1' : ''));
    // Snapshot painted → fetch the live view once in the background and
    // redraw if it differs (a just-linked account, new sync counts).
    if (r.cached && !live) setTimeout(() => audibleLoadAccounts(true), 300);
    card.style.display = '';
    box.innerHTML = '';
    if (!r.accounts.length) {
      box.textContent = 'No Audible accounts linked yet.';
      document.getElementById('audible-add').open = true;
      document.getElementById('audible-library-wrap').style.display = 'none';
      return;
    }
    const sel = document.getElementById('audible-lib-account');
    const prevAcct = sel.value;
    sel.innerHTML = '';
    for (const a of r.accounts) {
      const row = document.createElement('div');
      row.className = 'upload-item';
      row.innerHTML = '<span class="name"></span><span class="status"></span>';
      row.querySelector('.name').textContent = a.account + (a.customer_name ? ' — ' + a.customer_name : '') + ' (' + (a.marketplace || '').toUpperCase() + ')';
      row.querySelector('.status').textContent = ' · ' + (a.library_count ? a.library_count + ' titles, ' : 'library not fetched, ') + a.synced_count + ' backed up';
      const del = document.createElement('button');
      del.className = 'secondary row-btn';
      del.textContent = 'Unlink';
      del.addEventListener('click', async () => {
        if (!confirm('Unlink ' + a.account + '? Books already backed up stay in the library.')) return;
        await api('/api/admin/audible/accounts/' + encodeURIComponent(a.account), { method: 'DELETE' });
        audibleLoadAccounts();
      });
      row.appendChild(del);
      box.appendChild(row);
      const opt = document.createElement('option');
      opt.value = a.account;
      opt.textContent = a.account;
      sel.appendChild(opt);
    }
    if (prevAcct) sel.value = prevAcct;
    document.getElementById('audible-library-wrap').style.display = '';
    if (!live || !audibleItems.length) audibleLoadLibrary(false);
    if (!live) audibleLoadJobs();
  } catch (e) {
    // 403 (not owner) / 503 (no wharf) → keep the card hidden; anything else, show why.
    if (/HTTP (403|503)/.test(e.message)) { card.style.display = 'none'; return; }
    card.style.display = '';
    box.textContent = 'Couldn\'t reach the Audible service: ' + e.message;
  }
}

async function audibleStart() {
  const st = document.getElementById('audible-add-status');
  const btn = document.getElementById('audible-start');
  const account = document.getElementById('audible-acct').value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,31}$/.test(account)) { st.textContent = 'Give the account a short name: lowercase letters, digits, dashes.'; return; }
  btn.disabled = true;
  st.textContent = 'Preparing a sign-in link…';
  try {
    const r = await api('/api/admin/audible/accounts/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, marketplace: document.getElementById('audible-market').value }) });
    const a = document.getElementById('audible-login-link');
    a.href = r.login_url;
    a.textContent = 'Open Amazon sign-in for “' + account + '” ↗';
    document.getElementById('audible-step2').style.display = '';
    st.textContent = 'Link is valid for 15 minutes.';
  } catch (e) {
    st.textContent = 'Failed: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

async function audibleFinish() {
  const st = document.getElementById('audible-add-status');
  const btn = document.getElementById('audible-finish');
  const account = document.getElementById('audible-acct').value.trim().toLowerCase();
  const url = document.getElementById('audible-response').value.trim();
  if (!url) { st.textContent = 'Paste the address of the page Amazon left you on.'; return; }
  btn.disabled = true;
  st.textContent = 'Registering with Audible…';
  try {
    const r = await api('/api/admin/audible/accounts/finish', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, response_url: url }) });
    st.textContent = 'Linked ' + r.account + (r.customer_name ? ' (' + r.customer_name + ')' : '') + '. Fetching the library…';
    document.getElementById('audible-step2').style.display = 'none';
    document.getElementById('audible-response').value = '';
    document.getElementById('audible-acct').value = '';
    await audibleLoadAccounts();
    document.getElementById('audible-lib-account').value = r.account;
    await audibleLoadLibrary(true);
    document.getElementById('audible-add').open = false;
  } catch (e) {
    st.textContent = 'Failed: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

async function audibleLoadLibrary(refresh, live) {
  const account = document.getElementById('audible-lib-account').value;
  const st = document.getElementById('audible-lib-status');
  const out = document.getElementById('audible-library');
  if (!account) return;
  if (refresh) st.textContent = 'Fetching from Audible (can take a minute for a big library)…';
  else if (!live) st.textContent = 'Loading…';
  try {
    const r = await api('/api/admin/audible/library?account=' + encodeURIComponent(account) + (refresh ? '&refresh=1' : live ? '&live=1' : ''));
    if (document.getElementById('audible-lib-account').value !== account) return; // switched accounts meanwhile
    const before = JSON.stringify(audibleItems);
    if (live && JSON.stringify(r.items || []) === before) return; // background refresh: nothing changed
    if (r.cached && !live) setTimeout(() => audibleLoadLibrary(false, true), 300);
    audibleItems = r.items || [];
    if (!live) audibleSelected = new Set();
    const synced = audibleItems.filter((i) => i.synced).length;
    const nodl = audibleItems.filter((i) => !i.synced && (i.downloadable === false || i.content_type === 'Podcast')).length;
    st.textContent = audibleItems.length + ' titles, ' + synced + ' backed up' + (nodl ? ', ' + nodl + ' not downloadable' : '') + (r.fetched_at ? ' · library as of ' + new Date(r.fetched_at).toLocaleString() : '');
    if (!audibleItems.length && !refresh) { out.innerHTML = '<p class="muted">Library not fetched yet.</p>'; audibleLoadLibrary(true); return; }
    audibleDrawLibrary();
  } catch (e) {
    st.textContent = 'Failed: ' + e.message;
  }
}

// Three groups: titles still to back up (open), already backed up and
// not-downloadable (collapsed, with counts) — so the list is the to-do list.
function audibleDrawLibrary() {
  const out = document.getElementById('audible-library');
  const q = document.getElementById('audible-filter').value.trim().toLowerCase();
  out.innerHTML = '';
  const items = audibleItems.filter((i) => !q || ((i.title || '') + ' ' + (i.authors || []).join(' ') + ' ' + (i.series || '')).toLowerCase().includes(q));
  const groups = [
    { label: 'To back up', open: true, items: items.filter((i) => !i.synced && i.downloadable !== false && i.content_type !== 'Podcast') },
    { label: 'Backed up', open: false, items: items.filter((i) => i.synced) },
    { label: 'Not downloadable', open: false, items: items.filter((i) => !i.synced && (i.downloadable === false || i.content_type === 'Podcast')) },
  ];
  for (const g of groups) {
    if (!g.items.length) continue;
    const det = document.createElement('details');
    det.open = g.open || !!q;
    const sum = document.createElement('summary');
    sum.style.cursor = 'pointer';
    sum.textContent = g.label + ' (' + g.items.length + ')';
    det.appendChild(sum);
    det.appendChild(audibleTable(g.items));
    out.appendChild(det);
  }
  if (!items.length) out.innerHTML = '<p class="muted">No titles match.</p>';
}

function audibleTable(items) {
  const table = document.createElement('table');
  const tb = document.createElement('tbody');
  for (const it of items) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td style="width:1.5rem"><input type="checkbox"></td><td style="width:40px"></td><td><div class="aud-title"></div><div class="aud-sub"></div></td><td style="width:1%; white-space:nowrap"></td>';
    const cb = tr.querySelector('input');
    cb.checked = audibleSelected.has(it.asin);
    cb.addEventListener('change', () => { if (cb.checked) audibleSelected.add(it.asin); else audibleSelected.delete(it.asin); document.getElementById('audible-sync-selected').textContent = 'Sync selected' + (audibleSelected.size ? ' (' + audibleSelected.size + ')' : ''); });
    if (it.cover) {
      const img = document.createElement('img'); img.className = 'aud-cover abb-cover'; img.loading = 'lazy'; img.alt = ''; img.src = it.cover;
      // Amazon image URLs carry the size in the name (…_SL500_.jpg); ask for the big one in the lightbox.
      img.addEventListener('click', () => abbLightbox(it.cover.replace(/_SL\d+_/, '_SL1215_'), it.cover));
      tr.children[1].appendChild(img);
    }
    tr.querySelector('.aud-title').textContent = it.title + (it.subtitle ? ': ' + it.subtitle : '');
    const hrs = it.runtime_min ? Math.round(it.runtime_min / 6) / 10 + ' h' : null;
    tr.querySelector('.aud-sub').textContent = [(it.authors || []).join(', '), (it.narrators || []).length ? 'read by ' + it.narrators.join(', ') : null, it.series ? it.series + (it.series_sequence ? ' #' + it.series_sequence : '') : null, hrs, it.purchase_date ? 'bought ' + it.purchase_date.slice(0, 10) : null].filter(Boolean).join(' · ');
    if (it.synced && it.delivering) { const s = document.createElement('span'); s.className = 'muted'; s.style.fontSize = '0.8rem'; s.textContent = 'copying to your storage…'; s.title = it.synced.path; tr.children[3].appendChild(s); }
    else if (it.synced) { const s = document.createElement('span'); s.className = 'aud-synced'; s.textContent = '✓ backed up'; s.title = it.synced.path; tr.children[3].appendChild(s); }
    else if (it.deliveryError) { const s = document.createElement('span'); s.className = 'warn'; s.style.fontSize = '0.8rem'; s.textContent = 'copy failed, sync again'; s.title = it.deliveryError; tr.children[3].appendChild(s); }
    else if (it.content_type === 'Podcast') { tr.children[3].innerHTML = '<span class="muted" style="font-size:0.8rem">podcast</span>'; cb.disabled = true; }
    else if (it.downloadable === false) {
      // Audible's customer_rights says streaming-only (Originals marked
      // "Performance", episodic "Show"s, Plus-catalogue titles): nothing to fetch.
      const n = document.createElement('span'); n.className = 'muted'; n.style.fontSize = '0.8rem';
      n.textContent = 'not downloadable (Audible ' + (it.content_type || 'streaming-only') + ')';
      n.title = 'Audible only allows this title to be streamed in its own app, so it can\'t be backed up.';
      tr.children[3].appendChild(n); cb.disabled = true;
    }
    tb.appendChild(tr);
  }
  table.appendChild(tb);
  return table;
}

async function audibleSync(asins) {
  const st = document.getElementById('audible-lib-status');
  if (!asins.length) { st.textContent = 'Nothing selected.'; return; }
  const account = document.getElementById('audible-lib-account').value;
  const target = document.getElementById('audible-target');
  const folderId = target.value;
  const libraryId = target.selectedOptions[0] ? target.selectedOptions[0].dataset.library : '';
  try {
    const r = await api('/api/admin/audible/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account, asins, libraryId, folderId }) });
    st.textContent = 'Sync job started (' + asins.length + ' title' + (asins.length === 1 ? '' : 's') + ').';
    audibleSelected = new Set();
    document.getElementById('audible-sync-selected').textContent = 'Sync selected';
    document.getElementById('audible-jobs').open = true;
    audibleLoadJobs();
    void r;
  } catch (e) {
    st.textContent = 'Couldn\'t start: ' + e.message;
  }
}

const audibleLogOpen = new Map(); // job id → the user's Log toggle (unset = open while the job runs)
const audibleLogEls = new Map();  // job id → the log <div> currently in the DOM
let audibleJobsAutoOpened = false;
let audiblePollTimer = null;

async function audibleLoadJobs() {
  const list = document.getElementById('audible-jobs-list');
  const count = document.getElementById('audible-jobs-count');
  try {
    const r = await api('/api/admin/audible/jobs');
    list.innerHTML = '';
    audibleLogEls.clear();
    // A job that delivers through Rhapsode (j.delivery) is still busy after
    // the node finishes while its last books are copied into storage.
    const delivering = (j) => !!(j.delivery && (j.delivery.queued || j.delivery.fetching));
    const activeJobs = r.jobs.filter((j) => j.state === 'running' || j.state === 'pending' || delivering(j));
    count.textContent = r.jobs.length ? '(' + activeJobs.length + ' active)' : '';
    // A sync in progress is the thing you came back to look at: open the
    // section the first time one shows up — but only once, or closing it by
    // hand gets undone by the next 20 s refresh.
    if (activeJobs.length && !audibleJobsAutoOpened) { document.getElementById('audible-jobs').open = true; audibleJobsAutoOpened = true; }
    if (!r.jobs.length) { list.textContent = 'No sync jobs yet.'; audibleWatch([]); return; }
    for (const j of r.jobs) {
      const running = j.state === 'running' || j.state === 'pending';
      const row = appendUploadRow(list, j.account + ': ' + (j.count === 'all' ? 'everything' : j.count + ' title' + (j.count === 1 ? '' : 's')) + ' · ' + new Date(j.startedAt).toLocaleString(), j.state);
      const log = document.createElement('div');
      log.className = 'aud-log';
      // The list is rebuilt every 20 s while a job runs; remember the
      // user's Log choice per job so the panel doesn't pop open and shut.
      const show = audibleLogOpen.has(j.id) ? audibleLogOpen.get(j.id) : running;
      log.style.display = show ? '' : 'none';
      audibleLogEls.set(j.id, log);
      row.addButton('Log', () => {
        const open = log.style.display === 'none';
        log.style.display = open ? '' : 'none';
        audibleLogOpen.set(j.id, open);
        if (open) audibleTailLog(j.id, log, running ? j : undefined);
      });
      list.appendChild(log);
      if (show) audibleTailLog(j.id, log, running ? j : undefined);
      const dl = j.delivery ? audibleDeliveryText(j.delivery) : '';
      if (j.delivery) audibleNoteDelivered(j);
      if (j.delivery && j.delivery.error) {
        row.addButton('Retry failed', async () => {
          try { const rr = await api('/api/admin/audible/jobs/' + encodeURIComponent(j.id) + '/redeliver', { method: 'POST' }); if (!rr.requeued) showError('Nothing to retry: the staged copies are gone, so sync those titles again.'); }
          catch (e) { showError('Retry failed: ' + e.message); }
          audibleLoadJobs();
        });
      }
      if (j.state === 'succeeded') {
        const res = j.result || {};
        const tally = (res.done || []).length + (j.delivery ? ' downloaded, ' : ' backed up, ') + (res.failed || []).length + ' failed, ' + (res.skipped || []).length + ' already there';
        // A sync stops early when pCloud refuses rclone's token: every later
        // title would download for minutes and then fail the same way.
        if (res.stopped) row.fail('Stopped (' + tally + '): ' + String(res.stopped).slice(0, 200));
        else if (delivering(j)) row.setStatus('Downloaded (' + tally + ') · ' + dl);
        else if (j.delivery && j.delivery.error) row.fail('Done: ' + tally + ' · ' + dl);
        else row.complete('Done: ' + tally + (dl ? ' · ' + dl : ''));
        // Delivered books register one by one as they land; only the older
        // jobs, which uploaded to pCloud themselves, need a scan.
        if (!j.scanned && !j.delivery) audibleAfterSync(j);
      } else if (j.state === 'failed' || j.state === 'cancelled' || j.state === 'interrupted') {
        // The handler's own reason (e.g. the pCloud preflight) is in its result; wharf's error is often just the exit status.
        const why = (j.result && j.result.error) || j.error;
        row.fail(j.state + (why ? ': ' + String(why).split('\n')[0].slice(0, 200) : ''));
      } else {
        row.setStatus(j.state + '…' + (dl ? ' · ' + dl : ''));
        row.addButton('Cancel', async () => { await api('/api/admin/audible/jobs/' + encodeURIComponent(j.id) + '/cancel', { method: 'POST' }); audibleLoadJobs(); });
      }
    }
    audibleWatch(activeJobs);
  } catch (e) {
    list.textContent = 'Couldn\'t load jobs: ' + e.message;
  }
}

// One poll for every running job: the open logs every 5 s (progress lines
// from the download / upload), the job list every 20 s (state changes). It
// looks the log element up by job id on each tick, so a rebuilt list keeps
// being tailed instead of leaving a timer pointed at a detached <div>.
function audibleWatch(activeJobs) {
  if (audiblePollTimer) { clearInterval(audiblePollTimer); audiblePollTimer = null; }
  if (!activeJobs.length) return;
  let ticks = 0;
  audiblePollTimer = setInterval(() => {
    ticks++;
    if (ticks % 4 === 0) { audibleLoadJobs(); return; }
    for (const j of activeJobs) {
      const el = audibleLogEls.get(j.id);
      if (el && el.isConnected && el.style.display !== 'none') audibleTailLog(j.id, el, j);
    }
  }, 5000);
}

const audibleLanded = new Map(); // job id → books seen landing (from "done →" log lines)
const audibleDelivered = new Map(); // job id → books Rhapsode has put in the library

function audibleDeliveryText(d) {
  const parts = [];
  if (d.done) parts.push(d.done + ' in the library');
  if (d.fetching) parts.push(d.fetching + ' copying');
  if (d.queued) parts.push(d.queued + ' waiting');
  if (d.error) parts.push(d.error + ' failed (' + d.errors.map((e) => (e.title || e.asin) + ': ' + (e.error || '')).join('; ').slice(0, 300) + ')');
  return parts.join(', ');
}

// Refresh the library views when another delivered book has landed.
function audibleNoteDelivered(j) {
  const seen = audibleDelivered.get(j.id);
  audibleDelivered.set(j.id, j.delivery.done);
  if (seen != null && j.delivery.done > seen) { audibleLoadLibrary(false); refresh(); }
}

async function audibleTailLog(id, el, job) {
  try {
    const r = await api('/api/admin/audible/jobs/' + encodeURIComponent(id) + '/log?tail=4000');
    const text = (r.content || '').replace(/^ERR: /gm, '').trim() || '(no output yet)';
    // Only re-render (and snap to the bottom) when something new arrived,
    // so scrolling up through the log isn't undone every 5 s.
    if (el.textContent !== text) { el.textContent = text; el.scrollTop = el.scrollHeight; }
    // Scan the library as each book lands (the handler logs "done →" per
    // title), not only when the whole job ends — so they show up one by one.
    // Delivered jobs register each book as it lands, so they need no scan.
    if (job && !job.delivery) {
      const landed = ((r.content || '').match(/\] done → /g) || []).length;
      if (landed > (audibleLanded.get(id) || 0)) {
        audibleLanded.set(id, landed);
        try {
          const report = await api('/api/admin/libraries/' + encodeURIComponent(job.libraryId) + '/scan', { method: 'POST' });
          if (report.added) { document.getElementById('audible-lib-status').textContent = 'Scan added ' + report.added + ' book(s) so far.'; refresh(); }
        } catch (e) { console.warn('mid-sync scan', e); }
      }
    }
  } catch (e) {
    el.textContent = 'log unavailable: ' + e.message;
  }
}

// A finished sync landed m4b files on pCloud; scan the target library so
// they register (same tail as an AudioBookBay grab), once per job.
async function audibleAfterSync(j) {
  try {
    await api('/api/admin/audible/jobs/' + encodeURIComponent(j.id) + '/scanned', { method: 'POST' });
    const res = j.result || {};
    if ((res.done || []).length) {
      const report = await api('/api/admin/libraries/' + encodeURIComponent(j.libraryId) + '/scan', { method: 'POST' });
      document.getElementById('audible-lib-status').textContent = 'Library scan added ' + (report.added || 0) + ' book(s).';
      audibleLoadLibrary(false);
      refresh();
    }
  } catch (e) {
    console.warn('post-sync scan', e);
  }
}

// ─── Catalogue: browse by category + crawler status ─────────────────────────

let abbBrowsePage = 1;

async function abbLoadFacets() {
  try {
    const f = await api('/api/admin/abb/catalog/categories');
    const row = document.getElementById('abb-browse-row');
    if (!f.total) { row.style.display = 'none'; return; }
    row.style.display = '';
    const fill = (id, items, label) => {
      const sel = document.getElementById(id);
      const prev = sel.value;
      while (sel.options.length > 1) sel.remove(1);
      for (const it of items) {
        const o = document.createElement('option');
        o.value = it.name;
        o.textContent = label(it.name) + ' (' + it.count.toLocaleString() + ')';
        sel.appendChild(o);
      }
      sel.value = prev;
    };
    fill('abb-cat', f.categories, (n) => n);
    fill('abb-lang', f.languages, (n) => n);
    fill('abb-search-lang', f.languages, (n) => n);
    fill('abb-fmt', f.formats, (n) => n.toUpperCase());
    // Default both language pickers to English on the first load: 12,065 of
    // 12,370 catalogued posts are English, and a foreign re-post of a popular
    // title otherwise outranks the one you wanted. Any later choice sticks,
    // because fill() restores the current value.
    for (const id of ['abb-search-lang', 'abb-lang']) {
      const sel = document.getElementById(id);
      if (!sel.value && !sel.dataset.touched && [...sel.options].some((o) => o.value === 'English')) sel.value = 'English';
      sel.addEventListener('change', () => { sel.dataset.touched = '1'; }, { once: true });
    }
    document.getElementById('abb-cat').options[0].textContent = 'Latest (all categories, ' + f.total.toLocaleString() + ')';
  } catch (e) {
    console.warn('catalog facets', e);
  }
}

async function abbBrowse(page) {
  const out = document.getElementById('abb-results');
  const btn = document.getElementById('abb-browse');
  const qs = new URLSearchParams({ page: String(page), limit: '30' });
  const cat = document.getElementById('abb-cat').value;
  const lang = document.getElementById('abb-lang').value;
  const fmt = document.getElementById('abb-fmt').value;
  if (cat) qs.set('cat', cat);
  if (lang) qs.set('language', lang);
  if (fmt) qs.set('format', fmt);
  if (page === 1) out.textContent = 'Loading…';
  const more = out.querySelector('.abb-more');
  if (more) more.remove();
  btn.disabled = true;
  try {
    const r = await api('/api/admin/abb/catalog/browse?' + qs.toString());
    if (page === 1) {
      out.innerHTML = '';
      if (!r.results.length) { out.innerHTML = '<p class="muted">Nothing in the catalogue for that yet — the crawler adds more every few minutes.</p>'; return; }
    }
    abbRenderResults(r.results, out);
    abbBrowsePage = page;
    if (r.hasMore) {
      const b = document.createElement('button');
      b.className = 'secondary abb-more';
      b.textContent = 'Load more';
      b.addEventListener('click', () => abbBrowse(abbBrowsePage + 1));
      out.appendChild(b);
    }
  } catch (e) {
    out.textContent = 'Browse failed: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

function abbAgo(ts) {
  if (!ts) return 'never';
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 90) return s + 's ago';
  if (s < 5400) return Math.round(s / 60) + 'm ago';
  if (s < 172800) return Math.round(s / 3600) + 'h ago';
  return Math.round(s / 86400) + 'd ago';
}

// Snapshot of the previous poll and of the first one since the panel was
// opened. Rates come from the first sample (stable) and the arrows from it
// too, so a 10s poll that happens to land between two writes doesn't flip
// a counter to grey.
let abbCatFirst = null;
let abbCatTimer = null;

function catTile(v, label, opts) {
  const o = opts || {};
  const d = document.createElement('div');
  d.className = 'cat-tile' + (o.alarm ? ' alarm' : '');
  const n = document.createElement('div');
  n.className = 'n';
  n.textContent = typeof v === 'number' ? v.toLocaleString() : v;
  d.appendChild(n);
  const l = document.createElement('div');
  l.className = 'lbl';
  l.textContent = label;
  d.appendChild(l);
  if (o.delta != null) {
    const e = document.createElement('div');
    // "good" is direction-aware: up for things that should climb, down for
    // the backlog. Flat stays muted.
    const moved = o.delta !== 0;
    const good = o.down ? o.delta < 0 : o.delta > 0;
    e.className = 'd' + (moved ? (good ? ' good' : ' bad') : '');
    const sign = o.delta > 0 ? '+' : o.delta < 0 ? '−' : '';
    const bits = [];
    if (moved) bits.push(sign + Math.abs(o.delta).toLocaleString() + (o.per ? ' · ' + o.per : ''));
    else bits.push('no change yet');
    if (o.extra) bits.push(o.extra);
    e.textContent = bits.join(' · ');
    d.appendChild(e);
  } else if (o.extra) {
    const e = document.createElement('div');
    e.className = 'd';
    e.textContent = o.extra;
    d.appendChild(e);
  }
  if (o.bar != null) {
    const b = document.createElement('div');
    b.className = 'cat-bar';
    const i = document.createElement('i');
    i.style.width = Math.max(0, Math.min(100, o.bar)) + '%';
    b.appendChild(i);
    d.appendChild(b);
  }
  return d;
}

// "1.4/min", or nothing when we haven't watched long enough to mean it.
function catRate(delta, ms) {
  if (!delta || ms < 45000) return '';
  const perMin = Math.abs(delta) / (ms / 60000);
  return (perMin >= 10 ? Math.round(perMin) : perMin.toFixed(1)) + '/min';
}

function catEta(remaining, delta, ms) {
  if (!remaining || delta >= 0 || ms < 60000) return '';
  const perMs = Math.abs(delta) / ms;
  const mins = remaining / perMs / 60000;
  if (mins < 90) return '~' + Math.round(mins) + ' min left';
  if (mins < 2880) return '~' + Math.round(mins / 60) + ' h left';
  return '~' + Math.round(mins / 1440) + ' days left';
}

// ─── Catalogue node keys (src/db/node-keys.ts, instance owner only) ───────
// What a wharf node signs in with instead of the owner's password. The key
// comes back once, from the POST, and is shown as the .env lines to paste.
async function abbLoadNodeKeys() {
  const tb = document.getElementById('abb-node-keys');
  let data;
  try {
    data = await api('/api/admin/node-keys');
  } catch (err) {
    if (!(err instanceof UnauthorizedError)) tb.innerHTML = '<tr><td class="muted">' + escapeHtml(err.message) + '</td></tr>';
    return;
  }
  document.getElementById('abb-node-keys-count').textContent = data.keys.length ? '(' + data.keys.length + ')' : '';
  tb.innerHTML = '';
  if (!data.keys.length) {
    tb.innerHTML = '<tr><td class="muted">No keys yet. A node without one signs in with your password.</td></tr>';
    return;
  }
  for (const k of data.keys) {
    const tr = document.createElement('tr');
    const td1 = document.createElement('td');
    td1.className = 'who';
    td1.textContent = k.name;
    const td2 = document.createElement('td');
    td2.className = 'muted';
    td2.textContent = 'made ' + new Date(k.created_at).toLocaleDateString() + ' · last used ' + abbAgo(k.last_used_at);
    const td3 = document.createElement('td');
    const b = document.createElement('button');
    b.className = 'secondary';
    b.textContent = 'Revoke';
    b.addEventListener('click', async () => {
      if (!confirm('Revoke the key for ' + k.name + '? That node stops working for the catalogue at once.')) return;
      b.disabled = true;
      try { await api('/api/admin/node-keys/' + encodeURIComponent(k.id), { method: 'DELETE' }); }
      catch (err) { showError('Revoke failed: ' + err.message); }
      abbLoadNodeKeys();
    });
    td3.appendChild(b);
    tr.append(td1, td2, td3);
    tb.appendChild(tr);
  }
}

async function abbMakeNodeKey() {
  const input = document.getElementById('abb-node-name');
  const name = input.value.trim();
  if (!name) { input.focus(); return; }
  const btn = document.getElementById('abb-node-add');
  btn.disabled = true;
  try {
    const k = await api('/api/admin/node-keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }),
    });
    document.getElementById('abb-node-new-name').textContent = k.name;
    document.getElementById('abb-node-new-env').textContent = [
      '# /srv/wharf/projects/abbcrawl/.env',
      'SHIM_URL=' + location.origin,
      'SHIM_NODE_KEY=' + k.key,
      'NODE_NAME=' + k.name,
      '',
      '# /srv/wharf/projects/abbcovers/.env (plus ABS_SHIM_SHARD / ABS_SHIM_SHARDS)',
      'ABS_SHIM_URL=' + location.origin,
      'ABS_SHIM_NODE_KEY=' + k.key,
      'NODE_NAME=' + k.name,
    ].join('\n');
    document.getElementById('abb-node-new').style.display = '';
    input.value = '';
    abbLoadNodeKeys();
  } catch (err) {
    if (!(err instanceof UnauthorizedError)) showError('Could not make a key: ' + err.message);
  } finally {
    btn.disabled = false;
  }
}

function catWorkerRow(name, what, detail, lastSeen, now) {
  const tr = document.createElement('tr');
  const age = lastSeen ? now - lastSeen : Infinity;
  const td1 = document.createElement('td');
  td1.className = 'who';
  const dot = document.createElement('span');
  dot.className = 'dot ' + (age < 120000 ? 'live' : age < 900000 ? 'stale' : 'dead');
  td1.appendChild(dot);
  td1.appendChild(document.createTextNode(name));
  tr.appendChild(td1);
  const td2 = document.createElement('td');
  td2.textContent = what;
  tr.appendChild(td2);
  const td3 = document.createElement('td');
  td3.className = 'muted';
  td3.style.whiteSpace = 'nowrap';
  td3.textContent = detail;
  tr.appendChild(td3);
  return tr;
}

async function abbLoadCatalog() {
  const box = document.getElementById('abb-catalog-status');
  const lst = document.getElementById('abb-catalog-listings');
  const count = document.getElementById('abb-catalog-count');
  try {
    const st = await api('/api/admin/abb/catalog/status');
    const c = st.counts, s = st.stats, cov = st.covers || { withCover: 0, cached: 0, failed: 0 };
    const now = st.now || Date.now();
    const nodes = st.nodes || [];
    const nodeFetched = nodes.reduce((a, n) => a + (n.fetched || 0), 0);
    const nodeCovers = nodes.reduce((a, n) => a + (n.covers || 0), 0);
    const snap = { t: now, total: c.total, withHash: c.withHash, pending: c.pending, covers: cov.cached, nodeFetched: nodeFetched, nodeCovers: nodeCovers };
    if (!abbCatFirst) abbCatFirst = snap;
    const base = abbCatFirst;
    const ms = Math.max(0, snap.t - base.t);

    count.textContent = c.total ? '(' + c.total.toLocaleString() + ' posts)' : '';

    // ── the four numbers ──
    const tiles = document.getElementById('abb-cat-tiles');
    tiles.innerHTML = '';
    const dTotal = snap.total - base.total;
    const dHash = snap.withHash - base.withHash;
    const dPending = snap.pending - base.pending;
    const dCovers = snap.covers - base.covers;
    tiles.appendChild(catTile(c.total, 'posts cached', { delta: dTotal, per: catRate(dTotal, ms) }));
    tiles.appendChild(catTile(c.withHash, 'with a magnet', {
      delta: dHash, per: catRate(dHash, ms),
      extra: c.total ? Math.round(c.withHash / c.total * 100) + '% of posts' : '',
      bar: c.total ? c.withHash / c.total * 100 : 0,
    }));
    tiles.appendChild(catTile(c.pending, 'awaiting details', {
      delta: dPending, down: true, per: catRate(dPending, ms),
      extra: catEta(c.pending, dPending, ms),
    }));
    tiles.appendChild(catTile(cov.cached, 'covers cached', {
      delta: dCovers, per: catRate(dCovers, ms),
      extra: (cov.withCover - cov.cached - cov.failed).toLocaleString() + ' to go',
      bar: cov.withCover ? cov.cached / cov.withCover * 100 : 0,
    }));

    // ── what those numbers mean (asked for it more than once) ──
    const ex = document.getElementById('abb-cat-explain');
    ex.innerHTML = '';
    const p1 = document.createElement('span');
    p1.innerHTML = 'Every post is <b>listed</b> first — title, cover, size, from the category pages — and only later <b>opened</b> to read its info hash, which is what "with a magnet" counts and what ' + DEBRID + ' needs. That second visit is one page fetch per post, hence the gap: ' + c.pending.toLocaleString() + ' posts still await it. A post without a magnet still shows in search; grabbing it just costs one live fetch first.';
    ex.appendChild(p1);

    // ── who is doing the work ──
    const wt = document.getElementById('abb-cat-workers');
    wt.innerHTML = '';
    const running = s.tickStartedAt && (!s.lastTick || s.tickStartedAt > s.lastTick);
    const cronWhat = 'listing pages + newest detail pages';
    const cronDetail = (s.paused ? 'PAUSED' : running ? 'tick running' : 'tick ' + abbAgo(s.lastTick)) + ' · ' + (s.budget || 6) + ' fetches / 2 min';
    wt.appendChild(catWorkerRow('Cloudflare cron', cronWhat, cronDetail, s.lastTick, now));
    for (const n of nodes) {
      const parts = [n.fetched.toLocaleString() + ' detail pages'];
      if (n.covers) parts.push(n.covers.toLocaleString() + ' covers');
      // A hashless page is ABB's doing, not a fault — kept out of the error count.
      if (n.noHash) parts.push(n.noHash.toLocaleString() + ' with no hash');
      if (n.errors) parts.push(n.errors.toLocaleString() + (n.errors === 1 ? ' error' : ' errors'));
      wt.appendChild(catWorkerRow(n.node, parts.join(' · '), abbAgo(n.lastSeen) + (n.note ? ' · ' + n.note : ''), n.lastSeen, now));
    }
    if (!nodes.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 3;
      td.className = 'muted';
      td.textContent = 'No wharf nodes have reported yet (wharf-project/abbcrawl).';
      tr.appendChild(td);
      wt.appendChild(tr);
    }

    // ── warnings and housekeeping ──
    const lines = [];
    if (s.backoffUntil && s.backoffUntil > Date.now()) {
      lines.push('⚠ BACKING OFF until ' + new Date(s.backoffUntil).toLocaleString() + ' — AudioBookBay stopped answering (episode ' + s.backoffLevel + '). Live search may be affected while the egress IP is blocked.');
    }
    if (s.zeroParsePages) lines.push('⚠ ' + s.zeroParsePages + ' page(s) returned HTTP 200 with no posts where there should have been some — AudioBookBay\'s markup may have changed.');
    if (c.errors) lines.push(c.errors.toLocaleString() + ' posts whose detail page failed (dead post, or ABB was down) — "Retry errors" puts them back in the queue.');
    if (s.lastError) lines.push('Last error (' + abbAgo(s.lastErrorAt) + '): ' + s.lastError);
    lines.push('Check-in push ' + (s.reportSentAt ? 'sent ' + abbAgo(s.reportSentAt) : 'due ' + new Date(st.reportDueAt).toLocaleDateString()) + ' · panel refreshes every 10s while it\'s open');
    box.innerHTML = '';
    for (const t of lines) {
      const d = document.createElement('div');
      d.textContent = t;
      if (t.charAt(0) === '⚠') d.className = 'warn';
      box.appendChild(d);
    }

    // ── listings backfill ──
    const done = st.listings.filter((l) => l.done).length;
    document.getElementById('abb-cat-listings-sum').textContent =
      'Listings: ' + done + ' of ' + st.listings.length + ' walked to the end · ' + s.pagesFetched.toLocaleString() + ' pages over ' + s.ticks.toLocaleString() + ' ticks';
    lst.innerHTML = '';
    const intro = document.createElement('p');
    intro.className = 'cat-note';
    intro.textContent = 'AudioBookBay shows its posts through ' + st.listings.length + ' listings (Latest, plus a page per category and language). Each is walked oldest-ward 9 posts at a time until ABB\'s 500-page wall or a 404 — that is what "walked to the end" counts. Most posts appear in several listings, so pages fetched is much larger than posts cached.';
    lst.appendChild(intro);
    for (const l of st.listings) {
      const sp = document.createElement('span');
      sp.textContent = (l.done ? '✓ ' : l.page ? '… ' : '· ') + l.name + (l.page ? ' p' + l.page : '') + (l.error ? ' ⚠' : '');
      if (l.error) { sp.className = 'warn'; sp.title = 'Stopped on an error, retried next tick: ' + l.error; }
      else if (l.done) sp.title = 'Finished' + (l.ended ? ' (' + l.ended + ')' : ' (reached a 404 or ABB\'s 500-page wall)') + ' · ' + l.posts.toLocaleString() + ' posts seen, ' + l.added.toLocaleString() + ' new';
      else if (l.page) sp.title = 'In progress at page ' + l.page;
      else sp.title = 'Not started yet';
      lst.appendChild(sp);
    }

    const budget = document.getElementById('abb-budget');
    if (document.activeElement !== budget) budget.value = s.budget || 6;
    document.querySelector('#abb-catalog [data-catalog="clear-backoff"]').style.display = s.backoffUntil && s.backoffUntil > Date.now() ? '' : 'none';
    document.querySelector('#abb-catalog [data-catalog="pause"]').style.display = s.paused ? 'none' : '';
    document.querySelector('#abb-catalog [data-catalog="resume"]').style.display = s.paused ? '' : 'none';
  } catch (e) {
    box.textContent = 'Couldn\'t load: ' + e.message;
  }
}

// Poll while the panel is open and the tab is in front — the numbers are the
// point of the panel, and it used to only refresh when the whole page was
// re-shown. Stops on close so a forgotten tab isn't hitting D1 all day.
function abbCatalogPolling() {
  const open = document.getElementById('abb-catalog').open;
  const want = open && document.visibilityState === 'visible';
  if (want && !abbCatTimer) {
    abbCatTimer = setInterval(abbLoadCatalog, 10000);
  } else if (!want && abbCatTimer) {
    clearInterval(abbCatTimer);
    abbCatTimer = null;
  }
  if (!open) abbCatFirst = null;   // next open starts its own baseline
}

async function abbCatalogAction(action, btn, value) {
  if (btn.dataset.confirm && !confirm(btn.dataset.confirm)) return;
  btn.disabled = true;
  try {
    const said = document.getElementById('abb-catalog-said');
    if (action === 'run') {
      await api('/api/admin/abb/catalog/run', { method: 'POST' });
      said.textContent = 'Tick started — watch the counters above.';
    } else {
      const r = await api('/api/admin/abb/catalog/control', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(value != null ? { action, value } : { action }) });
      said.textContent = r.message || 'Done.';
    }
    setTimeout(() => { said.textContent = ''; }, 15000);
    if (action === 'run') setTimeout(abbLoadCatalog, 3000);
    await abbLoadCatalog();
    if (action === 'run') abbLoadFacets();
  } catch (e) {
    alert('Failed: ' + e.message);
  } finally {
    btn.disabled = false;
  }
}

async function abbLoadRdList() {
  const box = document.getElementById('abb-rd-list');
  const count = document.getElementById('abb-rd-count');
  box.textContent = 'Loading…';
  let r;
  try {
    r = await api('/api/admin/abb/torrents');
    if (r.error) throw new Error(r.error);
  } catch (e) {
    // A tab left open across a permission change (or a deploy) still shows
    // controls the server now refuses. Re-render from fresh status instead
    // of printing a 403 the user can do nothing with.
    if (/HTTP 403/.test(e.message || '')) { box.textContent = 'Permissions changed — reloading…'; refresh(); return; }
    box.textContent = 'Couldn\'t list: ' + e.message;
    return;
  }
  // One row per release: the grab flow adds one RD torrent per file, so a
  // multi-file grab is N torrents sharing a hash.
  const all = abbGroupTorrents(r.torrents || []);
  const hidden = abbRdShowAll ? [] : all.filter((g) => abbLooksVideo(g.filename));
  const groups = abbRdShowAll ? all : all.filter((g) => !abbLooksVideo(g.filename));
  count.textContent = all.length ? '(' + groups.length + (hidden.length ? ' + ' + hidden.length + ' video' : '') + ')' : '';
  box.innerHTML = '';
  if (!groups.length) box.appendChild(Object.assign(document.createElement('div'), { className: 'muted', textContent: all.length ? 'Nothing audiobook-looking on ' + DEBRID + '.' : 'Nothing on ' + DEBRID + '.' }));
  if (hidden.length || abbRdShowAll) {
    const t = document.createElement('button');
    t.className = 'secondary'; t.style.margin = '0.3rem 0';
    t.textContent = abbRdShowAll ? 'Hide video torrents' : 'Show ' + hidden.length + ' hidden video torrent' + (hidden.length === 1 ? '' : 's');
    t.addEventListener('click', () => { abbRdShowAll = !abbRdShowAll; abbLoadRdList(); });
    box.appendChild(t);
  }
  if (!groups.length) return;
  const table = document.createElement('table');
  const tb = document.createElement('tbody');
  const folderId = document.getElementById('abb-target').value;
  const listEl = document.getElementById('abb-rd-progress');
  for (const g of groups) {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td></td><td style="white-space:nowrap"></td><td style="width:1%; white-space:nowrap"></td>';
    tr.children[0].textContent = g.filename + ' · ' + g.torrents.length + ' torrent' + (g.torrents.length === 1 ? '' : 's') + (g.bytes ? ' · ' + formatBytes(g.bytes) : '');
    tr.children[1].textContent = g.summary;
    const act = (label, fn) => { const b = document.createElement('button'); b.className = 'secondary'; b.textContent = label; b.style.marginLeft = '0.3rem'; b.addEventListener('click', async () => { b.disabled = true; await fn(); abbLoadRdList(); }); tr.children[2].appendChild(b); };
    if (g.live.length) {
      act('Choose files…', () => abbResumeGroup(g, folderId, listEl, true));
      act(g.allDone ? 'Finish' : 'Watch', () => abbResumeGroup(g, folderId, listEl, false));
    }
    act('Delete', () => Promise.all(g.torrents.map((t) => api('/api/admin/abb/torrents/' + encodeURIComponent(t.id), { method: 'DELETE' }).catch(() => {}))));
    tb.appendChild(tr);
  }
  table.appendChild(tb);
  box.appendChild(table);
}

// Real-Debrid accounts fill up with TV/film; hide anything that looks like
// video by name (resolution / codec / source tags, SxxEyy, video extension)
// unless the user asks for everything.
const ABB_VIDEO_RE = /\b(2160p|1080[pi]|720p|480p|4k|uhd|x26[45]|h\.?26[45]|hevc|av1|xvid|divx|blu-?ray|bdrip|brrip|web-?dl|webrip|hdtv|hdrip|dvdrip|remux|hdr(10\+?)?|dolby[\s.]?vision|sdr|s\d{1,2}e\d{1,3}|season\s?\d+|complete series|yify|yts|rarbg|dts(-hd)?|truehd|atmos|ddp?\s?[57]\.1|aac\s?[57]\.1)\b|\.(mkv|mp4|avi|m2ts|ts)$/i;
const ABB_AUDIO_RE = /\b(audiobook|unabridged|abridged|narrated|m4b|mp3)\b/i;
const abbLooksVideo = (name) => ABB_VIDEO_RE.test(name) && !ABB_AUDIO_RE.test(name);
let abbRdShowAll = false;

function abbGroupTorrents(torrents) {
  const byHash = new Map();
  for (const t of torrents) {
    const key = t.hash || t.id;
    if (!byHash.has(key)) byHash.set(key, { hash: t.hash, filename: t.filename, torrents: [], bytes: 0 });
    const g = byHash.get(key);
    g.torrents.push(t);
    g.bytes += t.bytes || 0;
  }
  return [...byHash.values()].map((g) => {
    g.live = g.torrents.filter((t) => !t.error);
    g.allDone = g.live.length > 0 && g.live.every((t) => t.status === 'downloaded');
    const done = g.live.filter((t) => t.status === 'downloaded').length;
    const errs = g.torrents.length - g.live.length;
    const dl = g.live.filter((t) => t.status !== 'downloaded');
    const pct = dl.length ? Math.round(dl.reduce((s, t) => s + (t.progress || 0), 0) / dl.length) : null;
    const seeders = dl.length ? Math.max(...dl.map((t) => t.seeders || 0)) : null;
    g.summary = [done + ' / ' + g.torrents.length + ' ready', pct != null ? 'downloading ' + pct + '%' : null, seeders != null ? seeders + ' seeders' : null, errs ? errs + ' failed' : null].filter(Boolean).join(' · ');
    return g;
  });
}

// Resume a release this tab didn't start. With pick=true, re-offer the file
// picker over the whole torrent (currently selected files pre-ticked):
// unticked files have their RD torrents deleted, newly ticked ones are
// added from the hash. Then the normal tracking loop runs over the result,
// with destinations planned across all chosen files together so the
// shared-prefix collapse behaves like a fresh grab.
async function abbResumeGroup(g, folderId, listEl, pick) {
  if (!folderId) { showError('Pick a target library first.'); return; }
  // Progress lives in the always-visible "In progress" block above the
  // results, not at the bottom of an 80-row account list.
  document.getElementById('abb-active').style.display = '';
  document.getElementById('abb-active').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const row = appendUploadRow(listEl, g.filename, 'Checking on ' + DEBRID + '…');
  try {
    const infos = [];
    for (const t of g.live) {
      const st = await api('/api/admin/abb/torrents/' + encodeURIComponent(t.id));
      if (st.error && !st.downloads) { appendUploadRow(listEl, '  ↳ RD ' + t.id, '').fail(st.error); continue; }
      infos.push(st);
    }
    if (!infos.length) throw new Error('No usable torrents in this group');
    const allFiles = infos[0].files || [];
    const byFile = new Map();  // fileId → torrent id currently covering it
    for (const st of infos) for (const f of st.selectedFiles || []) byFile.set(f.id, st.id);
    let chosen = allFiles.filter((f) => byFile.has(f.id));
    if (pick) {
      const candidates = allFiles.filter((f) => f.isAudio || f.isArchive).map((f) => ({ ...f, selected: byFile.has(f.id) }));
      if (!candidates.length) throw new Error('Torrent contains no audio files');
      row.setStatus('Choose which files to keep…');
      chosen = await abbPickFiles(g.filename, candidates, true);
      if (!chosen) { row.fail('Cancelled'); return; }
    }
    if (!chosen.length) throw new Error('Nothing selected');
    const want = new Set(chosen.map((f) => f.id));
    // Drop torrents covering only unwanted files; add torrents for wanted
    // files nobody covers.
    const hash = infos[0].hash || g.hash;
    for (const st of infos) {
      const covers = (st.selectedFiles || []).map((f) => f.id);
      if (covers.length && !covers.some((id) => want.has(id))) {
        await api('/api/admin/abb/torrents/' + encodeURIComponent(st.id), { method: 'DELETE' }).catch(() => {});
        covers.forEach((id) => byFile.delete(id));
      }
    }
    const missing = chosen.filter((f) => !byFile.has(f.id));
    if (missing.length) {
      row.setStatus('Adding ' + missing.length + ' torrent(s) to ' + DEBRID + '…');
      const magnet = 'magnet:?xt=urn:btih:' + hash + '&dn=' + encodeURIComponent(g.filename);
      for (let i = 0; i < missing.length; i++) {
        const f = missing[i];
        try { const a = await abbAddPaced(magnet, f.id, row, 'Adding ' + (i + 1) + ' / ' + missing.length); byFile.set(f.id, a.id); }
        catch (e) { appendUploadRow(listEl, '  ↳ ' + f.path, '').fail('Add failed: ' + e.message); }
        if (i + 1 < missing.length) await abbSleep(RD_ADD_PACE_MS);
      }
    }
    const san = (s) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) || 'audiobook';
    // Real-Debrid renames a torrent to its selected file, so the filename on
    // a resumed one-file-per-torrent grab is "Book-Part04.mp3" — using it as
    // the folder name scattered one book across three directories. The
    // torrent's own name comes back as originalFilename.
    // (No backticks in this file: it is one String.raw template.)
    let groupName = san(infos[0].originalFilename || g.filename);
    // This is the path Joseph hit: finishing a release from this panel because
    // the first pass missed tracks. If we grabbed this hash before, reuse the
    // folder it went to, so the missing tracks join the book instead of
    // starting a second copy of it.
    const groupHash = (infos[0].hash || g.hash || '').toLowerCase();
    try {
      const prior = await api('/api/admin/abb/grabs?hash=' + encodeURIComponent(groupHash));
      if (prior && prior.previous && prior.previous.dest) {
        groupName = prior.previous.dest;
        row.setStatus('Topping up "' + groupName + '" — where this release went before');
      }
    } catch (e) { /* courtesy check only */ }
    const plan = abbPlanDest(groupName, chosen.filter((f) => byFile.has(f.id)));
    // One torrent may cover several files (old-flow first torrent); key the
    // tracking list by torrent and give it the first covered file's dest.
    const byTorrent = new Map();
    for (const p of plan) { const tid = byFile.get(p.id); if (!byTorrent.has(tid)) byTorrent.set(tid, p.dest); }
    const torrents = [...byTorrent].map(([id, dest]) => ({ id, dest }));
    if (!torrents.length) throw new Error('Nothing to track');
    row.setStatus(torrents.length + ' torrent(s) on ' + DEBRID + ' — waiting for download');
    await abbTrackTorrents(torrents, folderId, listEl, row, { hash: groupHash, title: groupName });
  } catch (e) {
    row.fail(e.message || String(e));
  }
}

function abbMagnetTitle(magnet) {
  try { return (new URL(magnet).searchParams.get('dn') || '').replace(/\+/g, ' ').trim() || 'Magnet link'; } catch (e) { return 'Magnet link'; }
}

async function abbToggleDetails(res, drow) {
  const box = drow.firstChild.firstChild;
  if (drow.style.display !== 'none') { drow.style.display = 'none'; return; }
  drow.style.display = '';
  if (drow.dataset.loaded) return;
  box.innerHTML = '<span class="spinner"></span>Loading description…';
  try {
    const d = await api('/api/admin/abb/details?url=' + encodeURIComponent(res.url));
    if (d.error) throw new Error(d.error);
    renderAbbDetails(box, d);
    drow.dataset.loaded = '1';
  } catch (e) {
    box.textContent = 'Couldn\'t load details: ' + e.message;
  }
}

function renderAbbDetails(box, d) {
  box.innerHTML = '';
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [
    d.author ? 'Written by ' + d.author : null,
    d.narrators && d.narrators.length ? 'Read by ' + d.narrators.join(', ') : null,
    d.format, d.bitrate, d.length,
    d.abridged === true ? 'Abridged' : d.abridged === false ? 'Unabridged' : null,
  ].filter(Boolean).join(' · ');
  box.appendChild(meta);
  const paras = (d.description || '').split(/\n\n+/).filter(Boolean);
  if (!paras.length) {
    const p = document.createElement('p'); p.className = 'muted'; p.textContent = 'No description on the listing.'; box.appendChild(p);
  }
  for (const t of paras) { const p = document.createElement('p'); p.textContent = t; box.appendChild(p); }
}

// Resolve → add torrent(s) → poll → pCloud fetch each file → delete torrent.
async function abbGrab(res, folderId, listEl) {
  if (!folderId) { showError('Pick a target library first.'); return false; }
  const row = appendUploadRow(listEl, res.title, res.magnet ? 'Reading magnet…' : 'Resolving on AudioBookBay…');
  try {
    const m = await api('/api/admin/abb/resolve', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(res.magnet ? { magnet: res.magnet } : { url: res.url }),
    });
    if (m.error) throw new Error(m.error);
    row.setStatus('Asking ' + DEBRID + ' what\'s in it…');
    const peek = await api('/api/admin/abb/torrents', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ magnet: m.magnet, inspect: true }),
    });
    if (peek.error) throw new Error(peek.error);
    const candidates = (peek.files || []).filter((f) => f.isAudio || f.isArchive);
    if (!candidates.length) throw new Error('Torrent contains no audio files');
    let chosen = candidates;
    if (candidates.length > 1) {
      row.setStatus('Choose which files to grab…');
      chosen = await abbPickFiles(peek.name || m.title, candidates);
      if (!chosen) { row.fail('Cancelled'); return false; }
    }
    // Has this release been here before? A second pass to collect tracks the
    // first one missed must go back to the SAME folder, or the library gains
    // a second, differently-incomplete copy of the book.
    const hash = abbHashFromMagnet(m.magnet);
    let dest = m.folderName;
    let prior = null;
    try {
      prior = await api('/api/admin/abb/grabs?hash=' + encodeURIComponent(hash || '')
        + '&title=' + encodeURIComponent(m.title || '')
        + '&folderName=' + encodeURIComponent(m.folderName || ''));
    } catch (e) { /* the check is a courtesy — never block a grab on it */ }
    if (prior && prior.previous && prior.previous.dest) {
      dest = prior.previous.dest;
      row.setStatus('Already grabbed before — topping up "' + dest + '"');
    } else if (prior && prior.matches && prior.matches.length) {
      const lines = prior.matches.map((mm) =>
        '• ' + mm.topFolder + ' (' + mm.files + ' file(s), ' + (mm.seconds / 3600).toFixed(1) + 'h) — ' + mm.reason);
      if (!confirm('This looks like a book you already have:\n\n' + lines.join('\n')
        + '\n\nGrab it again anyway? It will download a second copy to pCloud.')) {
        row.fail('Cancelled — already in the library');
        return false;
      }
    }
    const plan = abbPlanDest(dest, chosen);
    row.setStatus('Adding ' + plan.length + ' torrent(s) to ' + DEBRID + '…');
    // One torrent per file, two at a time — RD caps active torrents, each
    // add costs ~10 API calls, and four in parallel drew a 429 (2026-09-02).
    // A failed add gets its own Retry, which re-adds just that file and
    // tracks it to the library on its own.
    const torrents = [];
    const retryAdd = (p) => {
      const r = appendUploadRow(listEl, '  ↳ ' + p.dest, '');
      const retry = () => {
        r.setStatus('Adding to ' + DEBRID + '…');
        abbAddPaced(m.magnet, p.id, r, 'Adding')
          .then((a) => { removeBtn(); return abbTrackTorrents([{ id: a.id, dest: p.dest }], folderId, listEl, r, { hash, title: m.title }); })
          .then(() => abbLoadRdList())
          .catch((e) => r.fail('Add failed: ' + e.message));
      };
      let removeBtn = r.addButton('Retry', retry);
      return r;
    };
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i];
      const label = 'Adding ' + (i + 1) + ' / ' + plan.length;
      row.setStatus(label + '…');
      try {
        const a = await abbAddPaced(m.magnet, p.id, row, label);
        torrents.push({ id: a.id, dest: p.dest });
      } catch (e) {
        retryAdd(p).fail('Add failed: ' + e.message);
      }
      row.setStatus('Added ' + torrents.length + ' / ' + plan.length + ' torrent(s)…');
      if (i + 1 < plan.length) await abbSleep(RD_ADD_PACE_MS);
    }
    if (!torrents.length) throw new Error('Nothing could be added to ' + DEBRID + '');
    row.setStatus(torrents.length + ' torrent(s) on ' + DEBRID + ' — waiting for download');
    return await abbTrackTorrents(torrents, folderId, listEl, row, { hash, title: m.title });
  } catch (e) {
    row.fail(e.message || String(e));
    return false;
  }
}

// Shared tail of a grab: poll the given RD torrents, hand each finished
// file to pCloud at its planned dest, delete it on RD, scan if needed.
// Also used by the "On Real-Debrid" panel to resume a torrent nobody is
// watching (tab closed mid-grab).
async function abbTrackTorrents(torrents, folderId, listEl, row, source) {
  try {

    // Poll every torrent on one shared timer so RD's 250 req/min limit holds
    // even for a 40-part set: interval scales with the torrent count.
    // Cancel deletes whatever is still on RD; a torrent whose progress
    // hasn't moved for 20 min (no seeders) is given up on the same way —
    // RD itself would otherwise sit on it indefinitely.
    const interval = Math.max(4000, torrents.length * 600);
    const STALL_MS = 20 * 60 * 1000;
    const pending = new Map(torrents.map((t) => [t.id, { row: appendUploadRow(listEl, '  ↳ ' + t.dest, 'Queued on ' + DEBRID + ''), dest: t.dest, lastProgress: -1, lastChangeAt: Date.now() }]));
    const fetches = [];
    let needsScan = false;
    let cancelled = false;
    const removeCancel = row.addButton('Cancel', () => { cancelled = true; });
    // No automatic torrent deletion anywhere in this flow: Real-Debrid
    // expires old torrents on its own, and auto-deleting on failure destroyed
    // the only way to retry a grab (The Secret, 2026-08-24). Only the explicit
    // Delete button in the On Real-Debrid panel (and deselecting files in the
    // picker) removes torrents. Kept in sync with Pholia's abbTrackTorrents.
    while (pending.size) {
      await new Promise((r) => setTimeout(r, interval));
      if (cancelled) {
        for (const [, p] of pending) p.row.fail('Cancelled');
        pending.clear();
        removeCancel();
        row.fail('Cancelled — torrents left on ' + DEBRID + ' (resume from the On ' + DEBRID + ' panel)');
        return false;
      }
      for (const [id, p] of [...pending]) {
        let st;
        try { st = await api('/api/admin/abb/torrents/' + encodeURIComponent(id)); }
        catch (e) { p.row.setStatus('Poll error: ' + e.message); continue; }
        if (st.error && !st.downloads) { p.row.fail(st.error); pending.delete(id); continue; }
        if (st.progress !== p.lastProgress) { p.lastProgress = st.progress; p.lastChangeAt = Date.now(); }
        else if (st.status !== 'downloaded' && Date.now() - p.lastChangeAt > STALL_MS) {
          p.row.fail('No progress for 20 min (' + (st.seeders || 0) + ' seeders) — gave up; it is still on ' + DEBRID + ' to retry later');
          pending.delete(id); continue;
        }
        if (st.status === 'downloaded' && st.downloads) {
          pending.delete(id);
          p.row.complete('Ready on ' + DEBRID + '');
          // Hand each direct link to pCloud at the planned path; delete the
          // torrent once it lands.
          fetches.push((async () => {
            for (const d of st.downloads) {
              if (!d.isAudio && !d.isArchive) continue;
              if (d.ext === 'rar' || d.ext === '7z') {
                appendUploadRow(listEl, '  ↳ ' + d.filename, '').fail('' + DEBRID + ' produced a ' + d.ext + ' — can\'t extract server-side. Download it and use the browser upload instead.');
                continue;
              }
              const registered = await fetchUrlToPcloud(folderId, d.download, p.dest, listEl, source);
              if (!registered) needsScan = true;
            }
          })());
        } else {
          const pct = typeof st.progress === 'number' ? st.progress + '%' : '';
          p.row.setStatus(st.status + ' ' + pct + (st.seeders != null ? ' · ' + st.seeders + ' seeders' : '') + (st.speed ? ' · ' + formatBytes(st.speed) + '/s' : ''));
          if (typeof st.progress === 'number') p.row.setProgressPct(st.progress);
        }
      }
    }
    removeCancel();
    await Promise.all(fetches);
    if (!fetches.length) { row.fail('Nothing downloaded'); return false; }
    // /fetch-url/finish only registers single m4b/m4a/aac files. An mp3
    // release is N chapter files that must land before they can be probed
    // as one book, so nothing registers them until a scan runs — do that
    // here rather than making the user find "Scan now". Skipped when every
    // file already registered: a scan racing another grab's /finish is how
    // duplicate items appeared on 2026-08-23 (now also blocked by a unique
    // index, but no point provoking it).
    const libId = abbLibraryIdForFolder(folderId);
    if (libId && needsScan) {
      row.setStatus('Scanning library…');
      try {
        const report = await api('/api/admin/libraries/' + libId + '/scan', { method: 'POST' });
        row.complete('Done — scan added ' + (report.added || 0) + ' new book(s)');
        refresh().catch(() => {});
      } catch (e) {
        row.complete('Done, but the library scan failed: ' + e.message + ' — use "Scan now"');
      }
    } else {
      row.complete('Done');
    }
    return true;
  } catch (e) {
    row.fail(e.message || String(e));
    return false;
  }
}

// Where each chosen torrent file lands on pCloud, relative to the library
// folder. RD paths look like "/Pack Name/Book 28 - The Secret/01.mp3".
//   • The dirs every chosen file shares are collapsed to their deepest one,
//     so picking only "Book 28" out of a 4-book pack lands it as
//     "Book 28 - The Secret/01.mp3", not "Pack Name/Book 28 …/01.mp3".
//   • Sub-folders below that are kept, so a whole pack lands as one folder
//     per book and the scanner sees separate books.
//   • Two m4b/m4a siblings in one dir would be read as one broken
//     "multi-file non-mp3" book, so each gets its own folder named after
//     the file. mp3 siblings stay together — they're chapters of one book.
// The 40-hex info hash out of a magnet link, which is how a release is
// recognised on a later pass regardless of what Real-Debrid calls it.
function abbHashFromMagnet(magnet) {
  const m = /btih:([0-9a-fA-F]{40})/.exec(magnet || '');
  return m ? m[1].toLowerCase() : '';
}

function abbPlanDest(folderName, files) {
  const san = (s) => s.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim();
  const split = files.map((f) => f.path.split('/').filter(Boolean));
  let depth = 0;
  while (split.every((p) => p.length > depth + 1 && p[depth] === split[0][depth])) depth++;
  const top = depth > 0 ? san(split[0][depth - 1]) : san(folderName);
  const rels = split.map((p) => [top, ...p.slice(depth)].map(san));
  const dirOf = (r) => r.slice(0, -1).join('/');
  const m4bLike = (name) => /\.(m4b|m4a|aac)$/i.test(name);
  return files.map((f, i) => {
    const r = rels[i];
    const name = r[r.length - 1];
    const siblings = rels.filter((o, j) => j !== i && dirOf(o) === dirOf(r) && /\.(m4b|m4a|aac|mp3|flac|ogg|opus)$/i.test(o[o.length - 1]));
    const dest = m4bLike(name) && siblings.length
      ? [...r.slice(0, -1), name.replace(/\.[^.]+$/, ''), name].join('/')
      : r.join('/');
    return { id: f.id, dest, bytes: f.bytes };
  });
}

// Folder picker for a storage backend being attached. The credentials are
// already in hand but nothing is saved yet, so the browse route takes them
// in the body and lists one level at a time. Resolves with the chosen path
// (relative to the backend root, '' meaning the root itself) or null.
//
// Beats asking for a path in a prompt(): nobody remembers whether their NAS
// share is "Audiobooks", "audiobooks" or "media/Audiobooks", and a wrong
// guess only shows up later as an empty scan.
function pickRemoteFolder(provider, config, opts) {
  opts = opts || {};
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'abb-modal';
    overlay.innerHTML =
      '<div class="abb-modal-box">' +
        '<h3>Choose a folder</h3>' +
        '<div class="browse-here"></div>' +
        '<div class="abb-pick-list"></div>' +
        '<div class="upload-row" style="justify-content:flex-end; margin:0.75rem 0 0">' +
          '<span class="muted browse-status" style="margin-right:auto"></span>' +
          '<button class="secondary" data-cancel>Cancel</button>' +
          '<button data-ok>Use this folder</button>' +
        '</div>' +
      '</div>';
    const list = overlay.querySelector('.abb-pick-list');
    const here = overlay.querySelector('.browse-here');
    const status = overlay.querySelector('.browse-status');
    let path = (opts.startPath || '').replace(/^\/+|\/+$/g, '');

    const close = (value) => { overlay.remove(); resolve(value); };

    async function load() {
      list.innerHTML = '';
      status.textContent = 'Loading…';
      here.textContent = path ? '/' + path : '(root)';
      let r;
      try {
        r = await api('/api/admin/storage/browse', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, config, path, profileId: opts.profileId, purpose: opts.purpose }),
        });
        if (r.error) throw new Error(r.error);
      } catch (e) {
        status.textContent = '';
        list.innerHTML = '<p class="warn" style="margin:0.5rem"></p>';
        list.querySelector('p').textContent = 'Could not list this folder: ' + e.message;
        return;
      }
      status.textContent = r.audioFiles
        ? r.audioFiles + (opts.purpose === 'music' ? ' music' : ' audiobook') + ' file' + (r.audioFiles === 1 ? '' : 's') + ' here'
        : (r.files ? r.files + (opts.purpose === 'music' ? ' file(s), none music' : ' file(s), none audiobooks') : 'No files here');
      if (path) {
        const up = document.createElement('div');
        up.className = 'browse-row';
        up.innerHTML = '<span class="name">↰ ..</span>';
        up.addEventListener('click', () => { path = path.split('/').slice(0, -1).join('/'); load(); });
        list.appendChild(up);
      }
      for (const d of r.dirs) {
        const row = document.createElement('div');
        row.className = 'browse-row';
        row.innerHTML = '<span class="name"></span><span class="muted">›</span>';
        row.querySelector('.name').textContent = '📁 ' + d;
        row.addEventListener('click', () => { path = path ? path + '/' + d : d; load(); });
        list.appendChild(row);
      }
      if (!r.dirs.length) {
        const none = document.createElement('div');
        none.className = 'muted';
        none.style.padding = '0.5rem';
        none.textContent = 'No sub-folders here.';
        list.appendChild(none);
      }
    }

    overlay.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    overlay.querySelector('[data-ok]').addEventListener('click', () => close(path));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(null); });
    document.body.appendChild(overlay);
    load();
  });
}

// Modal picker for multi-file releases. Files grouped by directory; a
// directory checkbox toggles its files. Resolves with the chosen files or
// null on cancel.
function abbPickFiles(name, files, useSelectedFlag) {
  const pre = (f) => (useSelectedFlag ? !!f.selected : true);
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'abb-modal';
    overlay.innerHTML =
      '<div class="abb-modal-box">' +
        '<h3></h3><p class="muted" style="margin-top:0">Pick what to grab. Whole folders are one book each; mp3 files in a folder are chapters of that book.</p>' +
        '<div class="abb-pick-list"></div>' +
        '<div class="upload-row" style="justify-content:flex-end; margin:0.75rem 0 0">' +
          '<span class="muted abb-pick-summary" style="margin-right:auto"></span>' +
          '<button class="secondary" data-cancel>Cancel</button><button data-ok>Grab</button>' +
        '</div>' +
      '</div>';
    overlay.querySelector('h3').textContent = name;
    const list = overlay.querySelector('.abb-pick-list');
    const groups = new Map();
    for (const f of files) {
      const parts = f.path.split('/').filter(Boolean);
      const dir = parts.slice(0, -1).join('/') || '/';
      if (!groups.has(dir)) groups.set(dir, []);
      groups.get(dir).push({ f, name: parts[parts.length - 1] });
    }
    const boxes = [];
    for (const [dir, entries] of groups) {
      const g = document.createElement('div');
      g.className = 'abb-pick-group';
      const dl = document.createElement('label');
      dl.className = 'abb-pick-dir';
      const dcb = document.createElement('input'); dcb.type = 'checkbox';
      dcb.checked = entries.every((e) => pre(e.f)); dcb.indeterminate = !dcb.checked && entries.some((e) => pre(e.f));
      dl.appendChild(dcb);
      dl.appendChild(document.createTextNode(' ' + dir + ' (' + entries.length + ' file' + (entries.length === 1 ? '' : 's') + ', ' + formatBytes(entries.reduce((s, e) => s + (e.f.bytes || 0), 0)) + ')'));
      g.appendChild(dl);
      const fileBoxes = [];
      for (const e of entries) {
        const l = document.createElement('label');
        l.className = 'abb-pick-file';
        const cb = document.createElement('input'); cb.type = 'checkbox'; cb.checked = pre(e.f); cb._file = e.f;
        l.appendChild(cb);
        l.appendChild(document.createTextNode(' ' + e.name + (e.f.bytes ? ' · ' + formatBytes(e.f.bytes) : '') + (e.f.isArchive ? ' · archive' : '')));
        g.appendChild(l);
        fileBoxes.push(cb); boxes.push(cb);
        cb.addEventListener('change', () => { dcb.checked = fileBoxes.every((b) => b.checked); dcb.indeterminate = !dcb.checked && fileBoxes.some((b) => b.checked); update(); });
      }
      dcb.addEventListener('change', () => { fileBoxes.forEach((b) => { b.checked = dcb.checked; }); dcb.indeterminate = false; update(); });
      list.appendChild(g);
    }
    const ok = overlay.querySelector('[data-ok]');
    const summary = overlay.querySelector('.abb-pick-summary');
    const chosen = () => boxes.filter((b) => b.checked).map((b) => b._file);
    const update = () => {
      const c = chosen();
      ok.disabled = !c.length;
      ok.textContent = 'Grab ' + c.length + ' file' + (c.length === 1 ? '' : 's');
      summary.textContent = c.length ? formatBytes(c.reduce((s, f) => s + (f.bytes || 0), 0)) : 'Nothing selected';
    };
    update();
    const close = (val) => { overlay.remove(); resolve(val); };
    ok.addEventListener('click', () => close(chosen()));
    overlay.querySelector('[data-cancel]').addEventListener('click', () => close(null));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(null); });
    document.body.appendChild(overlay);
  });
}

async function abbAddTorrent(magnet, fileId) {
  const body = fileId != null ? { magnet, fileId } : { magnet };
  const r = await api('/api/admin/abb/torrents', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  if (r.error) throw new Error(r.error);
  return r;
}

const abbSleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Real-Debrid's torrents endpoints allow roughly one request a second per
// API key, and one add spends several of them (addMagnet, a few info polls,
// selectFiles). A 29-file release added two at a time lost most of its files
// to "Real-Debrid 429: too_many_requests" (2026-09-05) and left a wall of
// rows each needing a manual Retry. So adds are one at a time with a gap,
// and a 429 waits and retries itself — the user shouldn't be the retry
// mechanism. The server already retries a 429 four times over ~37 s; this
// ladder is what happens when even that isn't enough, so it waits in
// minutes, not seconds.
const RD_ADD_PACE_MS = 1200;
const RD_RETRY_WAITS_MS = [15000, 30000, 60000, 60000, 120000];
const abbRateLimited = (msg) => /429|too_many/i.test(msg || '');

async function abbAddPaced(magnet, fileId, row, label) {
  for (let attempt = 0; ; attempt++) {
    try { return await abbAddTorrent(magnet, fileId); }
    catch (e) {
      const wait = abbRateLimited(e.message) ? RD_RETRY_WAITS_MS[attempt] : null;
      if (wait == null) throw e;
      for (let left = Math.round(wait / 1000); left > 0; left--) {
        row.setStatus(label + ' — ' + DEBRID + ' is rate-limiting, retrying in ' + left + 's');
        await abbSleep(1000);
      }
    }
  }
}

// ─── Upload pipeline ────────────────────────────────────────────────────────

// Top-level dispatch: single audio file uploads as-is; .zip / .rar are
// extracted in the browser and each contained audio file is uploaded.
async function uploadFile(folderId, file, subfolder, listEl) {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  if (ext === 'zip' || ext === 'rar') {
    const row = appendUploadRow(listEl, file.name, 'Reading archive…');
    let entries;
    try {
      entries = await extractAudioEntries(file, (status) => row.setStatus(status));
    } catch (e) {
      row.fail('Read failed: ' + e.message);
      return;
    }
    if (!entries.length) {
      row.fail('No audio files inside archive');
      return;
    }
    row.complete(entries.length + ' audio file(s) found');
    // entry.file here is a CompressedFile wrapper, not a real Blob. Extract
    // each one just before its upload starts so we hold the decompressed
    // bytes in memory for the minimum time possible.
    for (const entry of entries) {
      const relPath = joinPath(subfolder, entry.relPath);
      const subRow = appendUploadRow(listEl, '↳ ' + entry.relPath, 'Extracting…');
      let realFile;
      try {
        realFile = await entry.file.extract();
      } catch (e) {
        subRow.fail('Extract failed: ' + e.message);
        continue;
      }
      await chunkedUploadOne(folderId, realFile, relPath, subRow);
    }
  } else if (ext === 'm4b' || ext === 'm4a' || ext === 'aac') {
    const relPath = joinPath(subfolder, file.name);
    const row = appendUploadRow(listEl, file.name, 'Queued');
    await chunkedUploadOne(folderId, file, relPath, row);
  } else {
    appendUploadRow(listEl, file.name, '').fail('Unsupported file type: .' + ext);
  }
}

function joinPath(subfolder, name) {
  const sf = (subfolder || '').replace(/^\/+|\/+$/g, '');
  return sf ? sf + '/' + name : name;
}

// Per-file chunked upload to pCloud via the Worker proxy. Each chunk is sized
// by the server (init response); browser slices the Blob accordingly.
async function chunkedUploadOne(folderId, blob, relPath, row) {
  try {
    row.setStatus('Initialising…');
    const init = await api('/api/admin/storage/folder/' + folderId + '/upload/init', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relPath }),
    });
    const uploadId = init.uploadId;
    const chunkSize = init.chunkSize || (8 * 1024 * 1024);
    let offset = 0;
    while (offset < blob.size) {
      const end = Math.min(offset + chunkSize, blob.size);
      const chunk = blob.slice(offset, end);
      const qs = new URLSearchParams({ uploadId: String(uploadId), offset: String(offset) });
      const res = await fetch(
        '/api/admin/storage/folder/' + folderId + '/upload/chunk?' + qs.toString(),
        { method: 'POST', credentials: 'include', body: chunk },
      );
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error('Chunk failed at offset ' + offset + ': HTTP ' + res.status + ' ' + text);
      }
      offset = end;
      row.setProgress(offset, blob.size);
    }
    row.setStatus('Saving…');
    const saved = await api('/api/admin/storage/folder/' + folderId + '/upload/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ uploadId, relPath, registerAsBook: true }),
    });
    if (saved.itemId) {
      row.complete('Saved & registered (' + saved.itemId + ')');
    } else if (saved.registerError) {
      row.complete('Saved to pCloud but NOT registered: ' + saved.registerError);
    } else {
      row.complete('Saved');
    }
  } catch (e) {
    row.fail(e.message || String(e));
  }
}

// Last path segment of a URL, decoded, with the query string ignored.
// Returns '' for URLs like https://host/download?id=123 so the caller can
// insist on an explicit name.
function fileNameFromUrl(url) {
  try {
    const u = new URL(url);
    const seg = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || '');
    return /\.[a-z0-9]{2,4}$/i.test(seg) ? seg : '';
  } catch {
    return '';
  }
}

// Fetch-from-URL: pCloud's servers download the file; we just poll its
// size. Nothing here is stateful on the server — if the tab closes, the
// download still completes and "Add book by path" picks the file up later.
// pCloud gives no progress API for these jobs (see admin routes), so the
// file may stay invisible until it lands in one go; the wait is bounded by
// a generous timeout rather than by anything pCloud tells us.
async function fetchUrlToPcloud(folderId, url, relPath, listEl, source) {
  const row = appendUploadRow(listEl, relPath, 'Queueing…');
  try {
    // /start can block for a while (pCloud's stat of the target hangs 10-60s
    // while pCloud is busy writing) — tick elapsed time so it doesn't look
    // frozen. Seen: >1 min of silent "Queueing", 2026-08-24. Same in Pholia.
    const t0q = Date.now();
    const qTimer = setInterval(() => row.setStatus(
      'Queueing on pCloud… ' + Math.round((Date.now() - t0q) / 1000) + 's (checking for an existing copy — pCloud can be slow here)'), 3000);
    let started;
    try {
      started = await api('/api/admin/storage/folder/' + folderId + '/fetch-url/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url, relPath, sourceHash: source && source.hash, sourceTitle: source && source.title }),
      });
    } finally {
      clearInterval(qTimer);
    }
    const t0 = Date.now();
    const maxWaitMs = 60 * 60 * 1000;
    let lastSize = 0;
    if (started.alreadyComplete) row.setStatus('Already on pCloud (same size) — registering…');
    if (started.resumed) row.setStatus('pCloud already has a partial copy — resuming…');
    // A single failed poll (pCloud's API does throw transient 5xx / 5000s)
    // must not kill the grab; only give up after several in a row.
    let pollErrors = 0;
    for (; !started.alreadyComplete;) {
      await new Promise((r) => setTimeout(r, 3000));
      const qs = new URLSearchParams({ relPath: started.relPath, lastSize: String(lastSize) });
      if (started.expectedSize) qs.set('expectedSize', String(started.expectedSize));
      let p;
      try {
        p = await api('/api/admin/storage/folder/' + folderId + '/fetch-url/progress?' + qs.toString());
        if (p.error) throw new Error(p.error);
        pollErrors = 0;
      } catch (e) {
        if (++pollErrors >= 6) throw new Error('Progress check kept failing: ' + e.message);
        row.setStatus('Progress check failed (' + pollErrors + '/6): ' + e.message + ' — retrying');
        continue;
      }
      if (p.finished) break;
      const elapsed = Math.round((Date.now() - t0) / 1000);
      if (elapsed * 1000 > maxWaitMs) throw new Error('Gave up after an hour — pCloud never finished the download (is the URL a direct link?)');
      if (p.status === 'pending') {
        row.setStatus('Waiting for pCloud to fetch it… ' + elapsed + 's'
          + (started.expectedSize ? ' (' + formatBytes(started.expectedSize) + ')' : ''));
      } else if (p.size) {
        row.setProgress(p.downloaded, p.size);
      } else {
        row.setStatus('Downloading… ' + formatBytes(p.downloaded) + ' so far');
      }
      lastSize = p.downloaded || 0;
    }
    row.setStatus('Registering…');
    const saved = await api('/api/admin/storage/folder/' + folderId + '/fetch-url/finish', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relPath: started.relPath, registerAsBook: true }),
    });
    if (saved.alreadyInLibrary) {
      // Re-grab of a book that's already here (same file on pCloud, same
      // library row). Not a failure, not a fresh add — say so.
      row.complete('Already in the library — nothing new');
      return true;
    } else if (saved.itemId) {
      row.complete('Saved & registered (' + saved.itemId + ')');
      return true;
    } else if (saved.registerError) {
      row.complete('Saved to pCloud but NOT registered: ' + saved.registerError);
    } else if (/\.zip$/i.test(started.relPath)) {
      row.complete('Saved (' + formatBytes(saved.size || 0) + ') — extracting…');
      await extractZipOnServer(folderId, started.relPath, listEl);
    } else {
      row.complete('Saved' + (saved.size ? ' (' + formatBytes(saved.size) + ')' : ''));
    }
  } catch (e) {
    row.fail(e.message || String(e));
  }
  return false;
}

// Server-side zip extraction (ArchiveExtractDO). One row per file inside
// the archive, created as the job reports them. The job runs in a Durable
// Object, so closing the tab doesn't stop it — reopening and re-running
// the same URL would just show "already exists".
async function extractZipOnServer(folderId, relPath, listEl) {
  const head = appendUploadRow(listEl, '↳ extracting ' + relPath, 'Reading archive…');
  const rows = {};
  try {
    await api('/api/admin/storage/folder/' + folderId + '/extract/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ relPath, deleteArchive: true }),
    });
    for (;;) {
      await new Promise((r) => setTimeout(r, 2500));
      const job = await api('/api/admin/storage/folder/' + folderId + '/extract/status?relPath=' + encodeURIComponent(relPath));
      if (job.error && job.status !== 'done' && job.status !== 'error' && !job.entries) throw new Error(job.error);
      for (const e of job.entries || []) {
        if (!rows[e.outRelPath]) rows[e.outRelPath] = appendUploadRow(listEl, '  ↳ ' + e.outRelPath, 'Queued');
        const r = rows[e.outRelPath];
        if (e.status === 'running') r.setProgress(e.uploaded, e.size);
        else if (e.status === 'done') r.complete(e.itemId ? 'Registered (' + e.itemId + ')' : (e.error || 'Extracted'));
        else if (e.status === 'error') r.fail(e.error || 'Failed');
      }
      if (job.status === 'listing') head.setStatus('Reading archive…');
      else if (job.status === 'running') head.setStatus((job.next || 0) + ' / ' + job.entries.length + ' files');
      else if (job.status === 'done') { head.complete(job.entries.length + ' file(s) extracted' + (job.archiveDeleted ? ', archive deleted' : '') + (job.error ? ' — ' + job.error : '')); return; }
      else if (job.status === 'error') { head.fail(job.error || 'Extraction failed'); return; }
    }
  } catch (e) {
    head.fail(e.message || String(e));
  }
}

// Per-upload-row helper: renders a <div> with file name, progress bar, status
// and returns an object exposing setProgress / setStatus / complete / fail.
function appendUploadRow(listEl, name, initialStatus) {
  const el = document.createElement('div');
  el.className = 'upload-item';
  el.innerHTML =
    '<div class="head"><span class="name"></span><span class="status"></span><span class="actions"></span></div>' +
    '<div class="progress-bar"><span></span></div>';
  el.querySelector('.name').textContent = name;
  el.querySelector('.status').textContent = initialStatus ? ' · ' + initialStatus : '';
  listEl.appendChild(el);
  const bar = el.querySelector('.progress-bar > span');
  const status = el.querySelector('.status');
  return {
    setProgress(uploaded, total) {
      const pct = total ? Math.round((uploaded / total) * 100) : 0;
      bar.style.width = pct + '%';
      status.textContent = ' · ' + pct + '% (' + formatBytes(uploaded) + ' / ' + formatBytes(total) + ')';
    },
    setStatus(text) { status.textContent = ' · ' + text; },
    setProgressPct(pct) { bar.style.width = Math.max(0, Math.min(100, pct)) + '%'; },
    complete(text) {
      el.classList.add('ok');
      bar.style.width = '100%';
      status.textContent = ' · ' + (text || 'Done');
    },
    fail(text) {
      el.classList.add('err');
      status.textContent = ' · ' + (text || 'Failed');
    },
    // Small inline button (e.g. "Cancel"); returns a function that removes it.
    addButton(label, onClick) {
      const b = document.createElement('button');
      b.className = 'secondary row-btn';
      b.textContent = label;
      b.addEventListener('click', onClick);
      el.querySelector('.actions').appendChild(b);
      return () => b.remove();
    },
  };
}

// Re-probe driven from the browser one book at a time so there's a live
// row per book ("The Secret · 1 chapter · no chapter data in the file")
// instead of one long silent request that dumped JSON at the bottom of the
// page. "Missing chapters" = 0 or 1 chapters: a single-file mp3 scanned
// before CHAP support shows as one whole-file chapter.
async function runReprobe(libId, btn, onlyMissing, label) {
  const list = document.getElementById('reprobe-list-' + libId);
  btn.disabled = true;
  btn.innerHTML = '<span class="spinner"></span>Re-probing…';
  list.innerHTML = '';
  const head = appendUploadRow(list, label, 'Listing books…');
  let done = 0, withChapters = 0;
  try {
    const data = await api('/api/admin/libraries/' + libId + '/items');
    let items = data.items || [];
    if (onlyMissing) items = items.filter((it) => (it.chapter_count || 0) <= 1);
    if (!items.length) { head.complete('Nothing to do — every book already has chapters'); return; }
    for (const it of items) {
      head.setStatus((done + 1) + ' / ' + items.length + ' — ' + (it.title || it.id));
      head.setProgressPct((done / items.length) * 100);
      const row = appendUploadRow(list, '  ↳ ' + (it.title || it.id), 'Reading tags…');
      try {
        const r = await api('/api/admin/items/' + it.id + '/reprobe', { method: 'POST' });
        if (r.error) throw new Error(r.detail || r.error);
        const parts = [r.chapters + ' chapter' + (r.chapters === 1 ? '' : 's')];
        if (r.chapters <= 1) parts.push('no chapter data in the file (no chpl/CHAP)');
        if (r.series) parts.push('series: ' + r.series);
        if (r.durationSeconds) parts.push(formatDuration(r.durationSeconds));
        if (r.coverRefreshed) parts.push('cover refreshed');
        row.complete(parts.join(' · '));
        if (r.chapters > 1) withChapters++;
      } catch (e) {
        row.fail(e.message || String(e));
      }
      done++;
    }
    head.complete(done + ' book' + (done === 1 ? '' : 's') + ' re-probed · ' + withChapters + ' with chapters');
    const books = document.getElementById('books-list-' + libId);
    if (books && books.dataset.loaded === '1') {
      const fresh = await api('/api/admin/libraries/' + libId + '/items');
      renderBooksList(books, fresh.items || []);
    }
  } catch (e) {
    head.fail(e.message || String(e));
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

// ─── R2 usage (instance owner) ──────────────────────────────────────────────
// One bucket, bucketed by top-level prefix. The route walks the bucket listing
// in bounded slices (Free-plan subrequest cap), so while it answers
// {scanning:true} each poll advances the walk — poll promptly, not lazily.

const R2_PREFIX_LABELS = {
  covers: 'Book covers',
  abbcovers: 'Catalogue covers',
  authors: 'Author images',
  moov: 'moov cache',
  audio: 'Streamed-byte cache',
};

function renderR2Usage(status) {
  const card = document.getElementById('r2-usage-card');
  if (!status.isInstanceOwner) { card.style.display = 'none'; return; }
  card.style.display = '';
  const btn = document.getElementById('r2-usage-refresh');
  if (!btn.dataset.wired) {
    btn.dataset.wired = '1';
    btn.addEventListener('click', () => loadR2Usage(true));
  }
  loadR2Usage(false);
}

async function loadR2Usage(refresh) {
  if (window.__r2UsageLoading) return; // refresh() re-runs after OAuth callbacks; one poll loop is plenty
  window.__r2UsageLoading = true;
  const body = document.getElementById('r2-usage-body');
  const note = document.getElementById('r2-usage-status');
  const btn = document.getElementById('r2-usage-refresh');
  btn.disabled = true;
  try {
    let res = await api('/api/admin/storage/r2-usage' + (refresh ? '?refresh=1' : ''));
    while (res.scanning) {
      note.textContent = 'Counting… ' + (res.objectsSoFar || 0).toLocaleString() + ' objects so far';
      if (res.stale) renderR2UsageTable(body, res.stale, true);
      await new Promise((r) => setTimeout(r, 500));
      res = await api('/api/admin/storage/r2-usage');
    }
    note.textContent = '';
    renderR2UsageTable(body, res, false);
  } catch (err) {
    if (err instanceof UnauthorizedError) return; // api() already switched to the login form
    note.textContent = 'Failed: ' + err.message;
  } finally {
    btn.disabled = false;
    window.__r2UsageLoading = false;
  }
}

function renderR2UsageTable(el, u, stale) {
  const prefixes = u.prefixes || {};
  const names = Object.keys(prefixes).sort((a, b) => prefixes[b].bytes - prefixes[a].bytes);
  let html = '<table><thead><tr><th>What</th><th>Objects</th><th>Size</th></tr></thead><tbody>';
  for (const n of names) {
    const e = prefixes[n];
    html += '<tr><td>' + escapeHtml(R2_PREFIX_LABELS[n] || n) + '</td><td>' + e.count.toLocaleString() + '</td><td>' + formatBytes(e.bytes) + '</td></tr>';
  }
  html += '<tr><td><strong>Total</strong></td><td><strong>' + (u.totalCount || 0).toLocaleString() + '</strong></td><td><strong>' + formatBytes(u.totalBytes || 0) + '</strong></td></tr>';
  html += '</tbody></table>';
  html += '<p class="muted" style="margin-bottom:0">' + (stale ? 'Previous count, refreshing as of ' : 'Counted ') + escapeHtml(new Date(u.scannedAt).toLocaleString()) + '</p>';
  el.classList.remove('muted');
  el.innerHTML = html;
}

function formatBytes(n) {
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function formatDuration(seconds) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return h + 'h ' + m + 'm';
  return m + 'm';
}

// Library views: filters over this library that apps list as extra
// libraries (Pholia shows a library picker once there is more than one).
async function loadViewsPanel(libId, panel) {
  panel.textContent = 'Loading…';
  let data;
  try { data = await api('/api/admin/libraries/' + libId + '/views'); }
  catch (e) { panel.textContent = 'Could not load views: ' + e.message; return; }
  const owner = window.__role === 'owner';
  let html = '<p class="muted" style="margin:0 0 0.5rem">Each view shows up in Pholia and other apps as its own library. Books stay where they are; this library still shows everything.</p>';
  if (!data.views.length) html += '<p class="muted">No views yet.</p>';
  for (const v of data.views) {
    const rule = [v.include_prefix ? 'books under ' + v.include_prefix : '', v.exclude_prefix ? 'leaving out ' + v.exclude_prefix : '', v.folder_id ? 'one storage backend' : ''].filter(Boolean).join(', ');
    html += '<div class="book-row"><span class="title">' + escapeHtml(v.name) + ' <span class="meta">· ' + escapeHtml(rule) + '</span></span>';
    html += '<span class="meta">' + v.bookCount + ' books</span>';
    if (owner) html += '<button class="danger" data-view-delete="' + escapeHtml(v.id) + '">Remove</button>';
    html += '</div>';
  }
  if (owner) {
    const opts = '<option value="">(anything)</option>' + data.suggestions.map((sg) =>
      '<option value="' + escapeHtml(sg.prefix) + '">' + escapeHtml(sg.prefix) + ' (' + sg.count + ')</option>').join('');
    html += '<div class="row" style="flex-wrap:wrap;gap:0.5rem;margin-top:0.75rem;align-items:center">';
    html += '<input type="text" data-view-name placeholder="Name, e.g. Liz\'s Audible" style="flex:1;min-width:12rem">';
    html += '<label class="muted">Only books under <select data-view-include>' + opts + '</select></label>';
    html += '<label class="muted">Leave out <select data-view-exclude>' + opts + '</select></label>';
    html += '<button data-view-add>Add view</button>';
    html += '</div>';
  }
  panel.innerHTML = html;

  panel.querySelectorAll('[data-view-delete]').forEach((b) => b.addEventListener('click', async () => {
    if (!confirm('Remove this view? No books are touched.')) return;
    b.disabled = true;
    try { await api('/api/admin/views/' + b.dataset.viewDelete, { method: 'DELETE' }); loadViewsPanel(libId, panel); }
    catch (e) { showError('Remove failed: ' + e.message); b.disabled = false; }
  }));
  const inc = panel.querySelector('[data-view-include]');
  const nameEl = panel.querySelector('[data-view-name]');
  // Picking an Audible account fills in a name to start from.
  if (inc) inc.addEventListener('change', () => {
    const m = /^Audible\/([^/]+)\/$/.exec(inc.value);
    if (m && !nameEl.value) nameEl.value = m[1].charAt(0).toUpperCase() + m[1].slice(1) + '\'s Audible';
  });
  const add = panel.querySelector('[data-view-add]');
  if (add) add.addEventListener('click', async () => {
    const body = {
      name: nameEl.value.trim(),
      includePrefix: inc.value,
      excludePrefix: panel.querySelector('[data-view-exclude]').value,
    };
    add.disabled = true;
    try {
      await api('/api/admin/libraries/' + libId + '/views', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      loadViewsPanel(libId, panel);
    } catch (e) { showError('Add failed: ' + e.message); add.disabled = false; }
  });
}

// Render the books-list panel. Each row is title/author + chapter count +
// duration + per-book actions (re-probe, remove).
function renderBooksList(container, items) {
  if (!items.length) {
    container.innerHTML = '<p class="muted">No books in this library yet.</p>';
    return;
  }
  let html = '';
  for (const it of items) {
    const chapCls = it.chapter_count === 0 ? ' no-chapters' : '';
    html += '<div class="book-row" data-item-id="' + escapeHtml(it.id) + '">';
    html += '<span class="title">' + escapeHtml(it.title || it.rel_path || '(untitled)');
    if (it.author_name) html += ' <span class="meta">· ' + escapeHtml(it.author_name) + '</span>';
    if (it.series_name) html += ' <span class="meta">· ' + escapeHtml(it.series_name) + '</span>';
    html += '</span>';
    html += '<span class="meta' + chapCls + '">' + it.chapter_count + ' chapters</span>';
    html += '<span class="meta">' + formatDuration(it.duration_seconds) + '</span>';
    html += '<span class="meta">' + formatBytes(it.size_bytes) + '</span>';
    if (it.file_ids && it.file_ids.length) {
      html += '<button class="secondary" data-download-item="' + escapeHtml(it.id) + '" title="' + (it.file_ids.length > 1 ? 'Save all ' + it.file_ids.length + ' audio files' : 'Save the audio file') + '">Download</button>';
    }
    html += '<button class="secondary" data-reprobe-item="' + escapeHtml(it.id) + '">Re-probe</button>';
    html += '<button class="secondary" data-cover-item="' + escapeHtml(it.id) + '" title="Use the matching AudioBookBay listing artwork, for books whose files carry no cover">Find cover</button>';
    if (window.__role === 'owner') {
      html += '<button class="danger" data-remove-item="' + escapeHtml(it.id) + '">Remove</button>';
      html += '<button class="danger" data-delete-item-files="' + escapeHtml(it.id) + '" title="Remove from the library AND delete the audio files from pCloud">Delete + files</button>';
    }
    html += '</div>';
  }
  container.innerHTML = html;

  // Download: one navigation per audio file to the streaming route with
  // ?download=1, which adds Content-Disposition so the browser saves rather
  // than plays. Cookie auth carries it. Multi-file books (mp3 parts) go one
  // after another; the browser may ask once to allow multiple downloads.
  const byId = new Map(items.map((it) => [it.id, it]));
  container.querySelectorAll('[data-download-item]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const it = byId.get(btn.dataset.downloadItem);
      if (!it) return;
      const ids = it.file_ids || [];
      if (ids.length > 1 && !confirm('This book is ' + ids.length + ' files (' + formatBytes(it.size_bytes) + '). Download them all?')) return;
      btn.disabled = true;
      for (let i = 0; i < ids.length; i++) {
        btn.textContent = ids.length > 1 ? (i + 1) + '/' + ids.length : '…';
        const a = document.createElement('a');
        a.href = '/api/items/' + encodeURIComponent(it.id) + '/file/' + encodeURIComponent(ids[i]) + '?download=1';
        a.download = '';
        document.body.appendChild(a);
        a.click();
        a.remove();
        if (i < ids.length - 1) await new Promise((r) => setTimeout(r, 800));
      }
      btn.disabled = false; btn.textContent = 'Download';
    });
  });

  container.querySelectorAll('[data-reprobe-item]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.textContent = '…';
      try {
        const r = await api('/api/admin/items/' + btn.dataset.reprobeItem + '/reprobe', { method: 'POST' });
        // Update the row inline so user sees the new chapter count immediately.
        const row = btn.closest('.book-row');
        const counterSpans = row.querySelectorAll('.meta');
        counterSpans[counterSpans.length === 4 ? 1 : 0].textContent = r.chapters + ' chapters';
        counterSpans[counterSpans.length === 4 ? 1 : 0].className = 'meta' + (r.chapters === 0 ? ' no-chapters' : '');
      } catch (e) {
        showError('Re-probe failed: ' + e.message);
      } finally {
        btn.disabled = false; btn.textContent = 'Re-probe';
      }
    });
  });

  container.querySelectorAll('[data-cover-item]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.textContent = '…';
      try {
        const r = await api('/api/admin/items/' + btn.dataset.coverItem + '/cover', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
        });
        if (r && r.error) throw new Error(r.error);
        btn.textContent = 'Cover set';
      } catch (e) {
        // No catalogue match — offer to paste one instead.
        const url = prompt('No matching AudioBookBay listing (' + e.message + ').\n\nPaste an image URL to use as the cover, or cancel:');
        if (!url) { btn.disabled = false; btn.textContent = 'Find cover'; return; }
        try {
          await api('/api/admin/items/' + btn.dataset.coverItem + '/cover', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: url.trim() }),
          });
          btn.textContent = 'Cover set';
        } catch (err) {
          showError('Cover failed: ' + err.message);
          btn.disabled = false; btn.textContent = 'Find cover';
        }
      }
    });
  });

  container.querySelectorAll('[data-delete-item-files]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.book-row');
      const title = row.querySelector('.title').textContent.trim().split(' · ')[0];
      if (!confirm('Delete "' + title + '" from the library AND delete its audio file(s) from pCloud?\n\nThis cannot be undone.')) return;
      btn.disabled = true; btn.textContent = '…';
      try {
        const r = await api('/api/admin/items/' + btn.dataset.deleteItemFiles + '?deleteFiles=1', { method: 'DELETE' });
        if (r && r.error) throw new Error(r.error);
        row.remove();
        if (r && r.reason) showError(r.reason);
      } catch (e) {
        showError('Delete failed: ' + e.message);
        btn.disabled = false; btn.textContent = 'Delete + files';
      }
    });
  });

  container.querySelectorAll('[data-remove-item]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const row = btn.closest('.book-row');
      const title = row.querySelector('.title').textContent.trim().split(' · ')[0];
      if (!confirm('Remove "' + title + '" from the library?\\n\\nThe underlying file on pCloud/S3/etc. is NOT deleted — only the D1 entry. Re-uploading or running a scan will bring it back.')) return;
      btn.disabled = true; btn.textContent = '…';
      try {
        await api('/api/admin/items/' + btn.dataset.removeItem, { method: 'DELETE' });
        row.remove();
      } catch (e) {
        showError('Remove failed: ' + e.message);
        btn.disabled = false; btn.textContent = 'Remove';
      }
    });
  });
}

// ─── Archive extraction (lazy-loaded libarchive.js) ─────────────────────────

// libarchive.js spawns a Web Worker that loads WASM. Workers refuse cross-
// origin URLs even when CORS allows them, so we fetch the bundle from
// jsdelivr and wrap it in a Blob URL on our own origin.
//
// Then there's a second wrinkle: v2.x of libarchive.js loads its WASM as a
// separate file via new URL("libarchive.wasm", import.meta.url). Once the
// worker is running from a Blob URL, that resolves to a relative path on our
// origin that doesn't exist — extraction hangs forever at "Opening archive".
// Fix: rewrite the literal "libarchive.wasm" in the worker source to the
// absolute jsdelivr URL before wrapping in a Blob.
let __libarchive = null;
async function loadLibarchive() {
  if (__libarchive) return __libarchive;
  const VER = '2.0.2';
  const baseUrl = 'https://cdn.jsdelivr.net/npm/libarchive.js@' + VER + '/dist/';
  const wasmUrl = baseUrl + 'libarchive.wasm';
  const workerRes = await fetch(baseUrl + 'worker-bundle.js');
  if (!workerRes.ok) throw new Error('Failed to fetch libarchive worker: HTTP ' + workerRes.status);
  let workerSrc = await workerRes.text();
  workerSrc = workerSrc.replace(/"libarchive\.wasm"/g, JSON.stringify(wasmUrl));
  const workerBlob = new Blob([workerSrc], { type: 'application/javascript' });
  const workerUrl = URL.createObjectURL(workerBlob);
  const mod = await import(baseUrl + 'libarchive.js');
  mod.Archive.init({ workerUrl });
  __libarchive = mod;
  return mod;
}

// Open the archive, walk every entry, and return only those with audiobook
// extensions. Returns [{ file: File, relPath: string }]. relPath preserves
// the archive's internal directory structure so multi-disc books keep their
// folder.
async function extractAudioEntries(file, statusCb) {
  statusCb && statusCb('Loading extractor…');
  const { Archive } = await loadLibarchive();
  statusCb && statusCb('Opening archive…');
  const archive = await Archive.open(file);
  statusCb && statusCb('Reading entries…');
  // getFilesArray returns [{file: File, path: string}] where path is the
  // directory (with trailing slash) and file.name is the filename.
  const flat = await archive.getFilesArray();
  const out = [];
  for (const item of flat) {
    const filename = item.file.name;
    if (!/\.(m4b|m4a|aac)$/i.test(filename)) continue;
    const dir = (item.path || '').replace(/^\/+|\/+$/g, '');
    out.push({ file: item.file, relPath: dir ? dir + '/' + filename : filename });
  }
  return out;
}

refresh();
</script>
</body>
</html>`;
