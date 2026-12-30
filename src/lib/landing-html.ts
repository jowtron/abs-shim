// The landing page, served at the true site root (`/`) by the outer fetch() in
// index.ts, before the `/audiobookshelf` prefix is stripped (the bundled ABS
// web client owns that path).
//
// jderrick.app builds its card from this <head>: the title (split at the "·"
// into name and second line), the description, og:image (web/og.png) and
// portfolio:category. Keep apostrophes out of the description: the card cuts
// it at the first one.
//
// Nothing here may mention AudioBookBay, torrent services, Audible or any way
// of acquiring books, except LibriVox (public domain; Joseph asked for it on
// 2026-12-29). Keep the claims true: only apps that were tried are
// named as tried. No script; it follows the device's light or dark by CSS
// (web/gui/tokens.css, web/gui/landing.css).
export const LANDING_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rhapsode · Private server for audiobooks, podcasts, music and radio</title>
<meta name="description" content="A private server for audiobooks, podcasts, music and internet radio, with the free LibriVox library built in. The files stay in your own storage, and Audiobookshelf and Subsonic apps connect to it. By invitation.">
<meta property="og:title" content="Rhapsode">
<meta property="og:description" content="A private server for audiobooks, podcasts, music and internet radio, with the free LibriVox library built in. The files stay in your own storage, and Audiobookshelf and Subsonic apps connect to it. By invitation.">
<meta property="og:image" content="https://rhapsode.jderrick.app/og.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="https://rhapsode.jderrick.app/">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Rhapsode">
<meta name="twitter:card" content="summary_large_image">
<meta name="portfolio:category" content="product">
<meta name="portfolio:stack" content="Cloudflare Workers, D1, R2">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/ios_icon.png">
<meta name="theme-color" content="#0D0F13" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#F4F0E9" media="(prefers-color-scheme: light)">
<link rel="stylesheet" href="/gui/tokens.css">
<link rel="stylesheet" href="/gui/landing.css">
</head>
<body>
<div class="ld">
  <header class="top"><a class="wordmark" href="/"><img src="/icon-192.png" alt="">Rhapsode</a><nav aria-label="Main"><a href="/admin">Sign in</a></nav></header>
  <main>
    <section class="hero">
      <div class="name"><img src="/icon-512.png" alt="" width="120" height="120"><h1>Rhapsode</h1></div>
      <p class="etym"><span lang="grc">ῥαψῳδός</span> · rhapsode, “song-stitcher”: a reciter of Homer</p>
      <p class="lede">A private server for your audiobooks, podcasts, music and radio stations. The files stay in storage you already have, and ordinary listening apps connect to it. The free LibriVox library is built in.</p>
      <div class="cta"><a class="btn" href="/admin">Sign in</a><a class="btn quiet" href="/signup">Ask for an account</a></div>
      <p class="small">Accounts are by invitation, or by a request that is looked at before it works.</p>
    </section>

    <div class="loom" role="img" aria-label="Your storage on one side, listening apps on the other, Rhapsode between them">
      <div class="side"><small>Your storage</small><div class="pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4 4 0 0 1-.6-7.96A5.5 5.5 0 0 1 17 9.5 4.25 4.25 0 0 1 17 18z"/></svg>pCloud</div><div class="pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 6h14l-1.6 13a1.5 1.5 0 0 1-1.5 1.3H8.100A1.5 1.5 0 0 1 6.6 19z"/><ellipse cx="12" cy="6" rx="7" ry="2.2"/></svg>An S3 bucket <span>R2, B2, Amazon S3, Wasabi</span></div><div class="pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="13" width="18" height="7" rx="2"/><path d="M5.5 13l2-8h9l2 8M7 16.5h.01M11 16.5h6"/></svg>A NAS <span>over WebDAV</span></div></div>
      <div class="mid"><img src="/icon-192.png" alt=""><b>Rhapsode</b></div>
      <div class="side"><small>Your apps</small><div class="pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19"/></svg>Audiobook apps <span>made for Audiobookshelf</span></div><div class="pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>Podcasts <span>in the same apps</span></div><div class="pill"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>Music apps <span>that speak Subsonic</span></div></div>
    </div>

    <h2>What it does</h2>
    <p class="intro">It reads the files where they are, works out what they are, and answers apps in the two languages they already speak. It is not a player, and it does not convert or rename your files.</p>
    <div class="three">
      <section class="card"><h3><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5zM5 19.5A1.5 1.5 0 0 0 6.5 21H19"/></svg>Audiobooks</h3><ul>
        <li><b>m4b, mp3 and Opus</b>, with chapters, covers and series read from the files.</li>
        <li>A book that came as many mp3 files is one book, played end to end.</li>
        <li>Your place is saved as you listen and is the same on every device.</li></ul></section>
      <section class="card"><h3><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>Podcasts</h3><ul>
        <li><b>Add a show</b> by search, by its feed address, or with an OPML file from another app.</li>
        <li>Feeds are checked every hour. Each person follows their own shows.</li>
        <li>Episodes play from their publisher. With pCloud, copies of new episodes can be kept.</li></ul></section>
      <section class="card"><h3><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V6l10-2v12"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="16.5" cy="16" r="2.5"/></svg>Music <span class="tag">New</span></h3><ul>
        <li><b>FLAC, mp3, m4a, Ogg and Opus</b>, sorted into albums and artists from their tags, or browsed by folder.</li>
        <li>Stars, ratings and playlists, each person their own.</li>
        <li>Added in December 2026. It has not been through everyday use yet, so expect rough edges.</li></ul></section>
    </div>

    <h2>Free audiobooks, built in</h2>
    <section class="card"><h3>The LibriVox library</h3><p><a href="https://librivox.org">LibriVox</a> volunteers record books that are in the public domain: more than 20,000 so far, from Sherlock Holmes to Moby Dick. In <a href="https://pholia.jderrick.app">Pholia</a> you can search them, or browse by genre, author, reader and language, and start listening straight away. Nothing has to be downloaded and none of your storage is used: they play from the Internet Archive, by way of Rhapsode. Add one to your library and it appears in your other audiobook apps too.</p></section>

    <h2>Internet radio</h2>
    <section class="card"><h3>Your own list of stations</h3><p>Search the public <a href="https://www.radio-browser.info">Radio Browser</a> directory by name or by kind of music, or add a station by its address. Each person keeps their own list, and every music app they are signed in to shows it. In <a href="https://luciola.jderrick.app">Luciola</a> you also see what is playing, for stations that say so. The sound comes straight from the station; one without a secure address is passed on by Rhapsode, so that it plays in a browser too.</p></section>

    <h2>Who it is for</h2>
    <div class="two">
      <section class="card"><h3>Someone who already has the files</h3><p>You keep audiobooks or music in cloud storage or on a NAS, and you want to listen in a proper app on your phone without running a server at home. Rhapsode runs on Cloudflare, so there is no machine of yours to keep switched on, updated or reachable.</p></section>
      <section class="card"><h3>A household</h3><p>Invite the people you live with. Everyone hears the same libraries and keeps their own place in each book, their own podcast list, and their own stars, playlists and radio stations. The owner decides whether members may add books.</p></section>
    </div>

    <h2>Storage it reads</h2>
    <div class="card tw"><table><thead><tr><th>Storage</th><th>Audiobooks</th><th>Podcasts</th><th>Music</th></tr></thead><tbody>
      <tr><th>pCloud</th><td data-l="Audiobooks">Yes. Books can also be uploaded to it from the browser.</td><td data-l="Podcasts">Yes, to keep copies of episodes</td><td data-l="Music">Yes</td></tr>
      <tr><th>S3-compatible bucket<br><span class="small">Cloudflare R2, Backblaze B2, Amazon S3, Wasabi</span></th><td data-l="Audiobooks">Yes</td><td data-l="Podcasts">Not needed: episodes play from their publisher</td><td data-l="Music">Yes</td></tr>
      <tr><th>NAS or other server over WebDAV</th><td data-l="Audiobooks">Yes</td><td data-l="Podcasts">Not needed</td><td data-l="Music">Yes</td></tr></tbody></table></div>
    <p class="small" data-pad>A library can read from several of these at once. A NAS has to be reachable from the internet, not only from your home network.</p>

    <h2>Apps that work with it</h2>
    <div class="two">
      <section class="card"><h3>Audiobooks and podcasts</h3><p>Rhapsode answers as an Audiobookshelf server does, so apps made for Audiobookshelf can sign in to it. Tried with <a href="https://pholia.jderrick.app">Pholia</a>, ShelfPlayer and the Audiobookshelf web app. Other apps may work and have not all been tried.</p></section>
      <section class="card"><h3>Music</h3><p>Rhapsode answers as a Subsonic server does, with the OpenSubsonic additions. That is the language of <a href="https://luciola.jderrick.app">Luciola</a> and of many other music apps. Each app signs in with a password of its own, which you make in Rhapsode and can take away again.</p></section>
    </div>

    <h2>How you get in</h2>
    <ol class="how">
      <li><div><b>Get an account</b><span>Either somebody who has a library sends you an invitation link, and you join theirs straight away. Or you ask for an account: the request is looked at, and once approved you have an empty library of your own. Either way you choose a user name and a password and give an email address, which is where a password reset goes.</span></div></li>
      <li><div><b>Connect your storage</b><span>Sign in here, make a library, and point it at the folder your files are in. Rhapsode looks through it and tells you what it found and what it could not read.</span></div></li>
      <li><div><b>Connect an app</b><span>Rhapsode shows the address, user name and password to type into the app. From then on you only open the app.</span></div></li>
    </ol>
    <div class="cta" data-pad2><a class="btn" href="/admin">Sign in</a><a class="btn quiet" href="/signup">Ask for an account</a></div>
  </main>
  <footer><span>Rhapsode is not made by, or connected with, the Audiobookshelf, Subsonic or LibriVox projects.</span><nav aria-label="Footer"><a href="https://pholia.jderrick.app">Pholia</a><a href="https://luciola.jderrick.app">Luciola</a><a href="/admin">Sign in</a></nav></footer>
</div>
</body>
</html>`;
