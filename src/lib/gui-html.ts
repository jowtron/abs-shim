// The shell of Rhapsode's own page: /admin, /account, /signup and /reset. The
// page itself is static files in web/gui (main.js is the entry; it picks the
// screen from the pathname and the #/route), so nothing here is a template
// with user text in it.
//
// The CSP allows scripts and styles from this origin only. Pictures may come
// from any https host, because covers of podcasts and catalogue entries do;
// so may sound, for radio stations (an http station is played through the
// music Worker, on this origin). connect-src names Apple because its podcast
// directory refuses the Worker's shared addresses and is asked from the
// browser, as before. Turnstile's host is allowed only on the two pages that
// show its check.
// libarchive's WebAssembly (zip and rar uploads) runs in a worker loaded from
// web/gui/vendor, which needs worker-src and nothing else.
const TURNSTILE = 'https://challenges.cloudflare.com';

function csp(turnstile: boolean): string {
  return [
    "default-src 'none'",
    `script-src 'self'${turnstile ? ' ' + TURNSTILE : ''}`,
    "style-src 'self'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob: https:",
    "connect-src 'self' https://itunes.apple.com",
    "worker-src 'self'",
    "manifest-src 'self'",
    ...(turnstile ? [`frame-src ${TURNSTILE}`] : []),
    "form-action 'self'", "frame-ancestors 'none'", "base-uri 'none'",
  ].join('; ');
}

const MODULES = ['main', 'core', 'icons', 'home', 'library', 'connect', 'podcasts', 'music', 'radio', 'add', 'upload', 'abb', 'audible', 'apps', 'people', 'account', 'server', 'gate', 'webauthn'];

export function guiPage(page: 'app' | 'signup' | 'reset', turnstileSiteKey?: string): Response {
  const turnstile = page !== 'app';
  const key = (turnstileSiteKey ?? '').replace(/[^\w.-]/g, '');
  const title = page === 'signup' ? 'Create an account · Rhapsode' : page === 'reset' ? 'Reset your password · Rhapsode' : 'Rhapsode';
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<title>${title}</title>
<meta name="rhapsode-page" content="${page}">
${turnstile && key ? `<meta name="turnstile-key" content="${key}">\n` : ''}<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="apple-touch-icon" href="/ios_icon.png">
<link rel="manifest" href="/manifest.json">
<meta name="theme-color" content="#0D0F13" media="(prefers-color-scheme: dark)">
<meta name="theme-color" content="#F4F0E9" media="(prefers-color-scheme: light)">
<script src="/gui/theme.js"></script>
<link rel="stylesheet" href="/gui/tokens.css">
<link rel="stylesheet" href="/gui/app.css">
${MODULES.map((m) => `<link rel="modulepreload" href="/gui/${m}.js">`).join('\n')}
<script type="module" src="/gui/main.js"></script>
</head>
<body class="signed-out">
<a class="skip" href="#main" data-act="skip">Skip to the page</a>
<div class="app"><nav class="rail" id="rail" aria-label="Rhapsode"></nav><main class="main" id="main" tabindex="-1"><noscript><div class="page narrow"><h1>Rhapsode</h1><p>This page needs JavaScript.</p></div></noscript></main></div>
<div id="toast" role="status" aria-live="polite"></div>
</body>
</html>`;
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': page === 'reset' ? 'no-store' : 'no-cache',
      'Content-Security-Policy': csp(turnstile),
      'Referrer-Policy': page === 'reset' ? 'no-referrer' : 'same-origin',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
