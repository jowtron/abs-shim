// What someone who isn't signed in sees: sign in (/admin, /account), a
// forgotten password (/reset), an account by request or invitation (/signup).
import { ApiError, acts, api, again, back, banner, esc, field, ic, screens, secret, signedIn, submits, values, wordmark } from './core.js';
import * as passkey from './webauthn.js';

const PAGE = document.querySelector('meta[name=rhapsode-page]')?.content ?? 'app';
const TURNSTILE_KEY = document.querySelector('meta[name=turnstile-key]')?.content;
const G = { view: '', error: '', kept: '', passkeys: false, link: '', who: '' };
if (PAGE === 'reset') {
  G.link = new URLSearchParams(location.hash.slice(1)).get('t') ?? '';
  // The secret leaves the address bar, the history and any screenshot at once.
  if (G.link) history.replaceState(null, '', location.pathname);
}
const gate = (body, split) => `<div class="gate${split ? ' split' : ''}">${body}</div>`;
const user = (label, name, value = '', hint = '', auto = 'username') => field(label, `<input type="text" name="${name}" autocomplete="${auto}" autocapitalize="none" spellcheck="false" required value="${esc(value)}">`, hint);
const wrong = () => (G.error ? banner('bad', 'alert', G.error) : '');
// Never the id "turnstile": a browser would then answer window.turnstile with this element, and the script would not be loaded.
const box = TURNSTILE_KEY ? '<div id="person-check" data-pad></div>' : '';

screens.gate = async () => {
  if (PAGE === 'signup') return signup();
  if (PAGE === 'reset') return reset();
  G.passkeys = await passkey.available();
  return signin();
};

const signin = () => gate(`<div>${wordmark}<h1 tabindex="-1">Sign in</h1><p class="sub">To manage your libraries, people and apps. To listen, open an app.</p><div data-pad>${wrong()}</div></div>
  <div><form data-submit="signin"><div class="card">${user('User name or email', 'username', G.kept, '', 'username')}${secret('Password', 'password')}
    <div class="acts"><button class="btn wide">Sign in</button></div>
    ${G.passkeys ? `<p class="or">or</p><button type="button" class="btn quiet wide" data-act="passkeyin">${ic.key}Sign in with a passkey</button><p class="note">A passkey is Face ID, Touch ID or Windows Hello. You add one in Account after signing in with your password once.</p>` : ''}
  </div></form><div class="acts"><button type="button" class="btn plain" data-act="forgot">Forgot password?</button><a class="btn plain" href="/signup">Ask for an account</a></div></div>`, true);
submits.signin = async (form) => {
  const { username, password } = values(form);
  G.kept = username.trim(); G.error = '';
  try { await api('/login', { body: { username: G.kept, password }, open: true }); } catch (e) { G.error = e.status === 401 && /invalid/i.test(e.message) ? 'That user name and password don’t match.' : e.message; await again(); document.querySelector('.gate input[type=password]')?.focus(); return; }
  G.kept = '';
  signedIn();
};
acts.passkeyin = async () => { await passkey.signIn(api); G.error = ''; signedIn(); };
acts.forgot = () => { const u = document.querySelector('.gate input[name=username]')?.value.trim(); location.href = '/reset' + (u ? '?u=' + encodeURIComponent(u) : ''); };

// ── Turnstile, on /signup and /reset only ──
let widget = null;
function turnstile() {
  const el = document.getElementById('person-check');
  if (!el || !TURNSTILE_KEY) return;
  const draw = () => { if (document.contains(el) && window.turnstile) widget = window.turnstile.render(el, { sitekey: TURNSTILE_KEY, theme: document.documentElement.dataset.theme || 'auto' }); };
  if (window.turnstile) { draw(); return; }
  const s = document.createElement('script');
  s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
  s.onload = draw;
  s.onerror = () => { el.innerHTML = '<p class="note">The check that you are a person could not be loaded. A content blocker may be stopping it.</p>'; };
  document.head.append(s);
}
const answered = () => { try { return window.turnstile?.getResponse(widget) || undefined; } catch { return undefined; } };
const askAgain = () => { try { window.turnstile?.reset(widget); } catch { /* it wasn't drawn */ } };
// A refusal is shown above the form, which keeps what was typed.
function refuse(form, e) {
  let el = form.previousElementSibling;
  if (!el?.matches('.said')) { el = document.createElement('div'); el.className = 'said'; form.before(el); }
  el.innerHTML = banner('bad', 'alert', e.message);
  el.scrollIntoView({ block: 'nearest' });
  askAgain();
}
const checkPassword = (password, username) => {
  if (password.length < 10) throw new ApiError('The password must be at least 10 characters.');
  if (password.toLowerCase() === username.toLowerCase()) throw new ApiError('The password must not be your user name.');
};

function signup() {
  if (G.view === 'done') return gate(`${wordmark}${banner('ok', 'check', 'Your account is ready.', 'You can sign in now.')}<a class="btn wide" href="/admin">Sign in</a>`);
  if (G.view === 'pending') return gate(`${wordmark}${banner('ok', 'check', 'Your request is in.', 'The person who runs this server looks at each request. You can sign in once it is approved; nothing is sent to tell you, so try signing in later.')}<a class="btn quiet wide" href="/admin">Back to sign in</a>`);
  if (G.view === 'closed') return gate(`${wordmark}<h1 tabindex="-1">Ask for an account</h1><div data-pad>${banner('hold', 'lock', 'This server is not taking requests.', 'If somebody invited you to their library, open the link they sent you.')}</div><a class="btn quiet wide" href="/admin">Back to sign in</a>`);
  const inv = new URLSearchParams(location.search).get('invite');
  return { html: gate(`${wordmark}<h1 tabindex="-1">${inv ? 'Join a library' : 'Ask for an account'}</h1><p class="sub">${inv ? 'You were invited to a shared library. Make your account and you are in straight away. You share its books, podcasts and music, and keep your own place in each.' : 'Each request is looked at before the account works. Once approved you get an empty library of your own to connect your storage to.'}</p>
    <form data-submit="signup"><div class="card">${user('User name', 'username', '', 'Other people in your library can see it.')}
      ${field('Email', '<input type="email" name="email" autocomplete="email" required>', 'You can sign in with it, and it is where a password reset link goes.')}
      ${secret('Password', 'password', 'At least 10 characters, and not your user name.', 'new-password')}${box}</div>
      <div class="acts"><button class="btn wide">${inv ? 'Make my account' : 'Send the request'}</button></div></form>
    <div class="acts"><a class="btn plain" href="/admin">I have an account</a></div>`), after: turnstile };
}
submits.signup = async (form) => {
  const { username, email, password } = values(form);
  try {
    checkPassword(password, username.trim());
    const d = await api('/api/signup/register', { open: true, body: { username: username.trim(), email: email.trim(), password, turnstileToken: answered(), inviteCode: new URLSearchParams(location.search).get('invite') ?? '' } });
    G.view = d.status === 'active' ? 'done' : 'pending';
  } catch (e) {
    if (e.status !== 403 || !/closed/i.test(e.message)) { refuse(form, e); return; }
    G.view = 'closed';
  }
  await again(); window.scrollTo(0, 0);
};

async function reset() {
  if (G.view === 'done') return gate(`${wordmark}${banner('ok', 'check', 'Your password is changed.', 'Every device and app was signed out, and your passkeys were removed. Sign in again with the new password. Music apps keep their own passwords, paused until you turn each on again in Apps.')}<a class="btn wide" href="/admin">Sign in</a>`);
  if (G.view === 'sent') return gate(`${wordmark}${banner('ok', 'check', 'Check your email.', 'If an account matches what you typed, a link is on its way. It works once, for one hour. This page says the same thing whether or not an account was found.')}<a class="btn quiet wide" href="/admin">Back to sign in</a>`);
  if (G.link && !G.view) {
    const d = await api('/api/password-reset/check', { open: true, body: { token: G.link } }).catch((e) => { if (e.status === 0 || e.status === 429) throw e; return { valid: false }; });
    G.view = d.valid ? 'choose' : 'dead'; G.who = d.username ?? '';
  }
  if (G.view === 'dead') return gate(`${wordmark}${banner('bad', 'alert', 'This link no longer works.', 'A reset link works once and for a limited time, and any newer password change cancels it.')}<a class="btn wide" href="/reset">Send a new link</a><div class="acts"><a class="btn plain" href="/admin">Back to sign in</a></div>`);
  if (G.view === 'choose') return gate(`${wordmark}<h1 tabindex="-1">Choose a new password</h1><p class="sub">For the account <b>${esc(G.who)}</b>.</p><form data-submit="newpassword"><input class="vh" type="text" name="username" autocomplete="username" value="${esc(G.who)}" readonly tabindex="-1" aria-hidden="true">
    <div class="card">${secret('New password', 'password', 'At least 10 characters, and not your user name.', 'new-password')}${secret('New password again', 'repeat', '', 'new-password')}</div>
    <p class="note">Saving signs you out everywhere and removes your passkeys, so that nobody who had the old password stays in.</p><div class="acts"><button class="btn wide">Save the new password</button></div></form>`);
  return { html: gate(`${wordmark}${back('/admin', 'Sign in')}<h1 tabindex="-1">Forgot your password?</h1><p class="sub">Type your user name or your email address. If an account matches, a link to choose a new password is sent to its email address. The link works for one hour.</p>
    <form data-submit="sendlink"><div class="card">${user('User name or email', 'login', new URLSearchParams(location.search).get('u') ?? '')}${box}</div><div class="acts"><button class="btn wide">Send the link</button></div></form>
    <p class="note">No email on your account? Ask the person who runs this server for a reset link.</p>`), after: turnstile };
}
submits.sendlink = async (form) => {
  try { await api('/api/password-reset/request', { open: true, body: { login: values(form).login.trim(), turnstileToken: answered() } }); } catch (e) { refuse(form, e); return; }
  G.view = 'sent'; await again();
};
submits.newpassword = async (form) => {
  const { password, repeat } = values(form);
  try {
    if (password !== repeat) throw new ApiError('The two passwords don’t match.');
    checkPassword(password, G.who);
    await api('/api/password-reset/complete', { open: true, body: { token: G.link, password } });
    G.view = 'done'; G.link = '';
  } catch (e) { if (e.status !== 410) { refuse(form, e); return; } G.view = 'dead'; }
  await again();
};
