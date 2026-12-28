// What to type into the app somebody listens with.
import { S, acts, again, ago, api, ask, banner, can, day, empty, esc, field, head, ic, kv, page, rows, screens, sheet, st, submits, toast, values } from './core.js';

const PHOLIA = 'https://pholia.jderrick.app', LUCIOLA = 'https://luciola.jderrick.app';
export const openPholia = (label, cls = '') => `<a class="btn ${cls}" href="${PHOLIA}" target="_blank" rel="noopener" data-act="pholia">${esc(label)}${ic.out}</a>`;
export const openLuciola = (cls = '') => `<a class="btn ${cls}" href="${LUCIOLA}" target="_blank" rel="noopener">Open Luciola${ic.out}</a>`;
// Hands the signed-in person to Pholia: a fresh token in the fragment, which
// no server is sent and Pholia strips on arrival (see its "Persistent Login").
acts.pholia = async (el, ev) => {
  ev.preventDefault();
  // Opened inside the click, or Safari takes it for a pop-up.
  const win = window.open('', '_blank');
  let to = PHOLIA;
  try {
    const { user } = await api('/api/authorize', { method: 'POST' });
    const t = user?.accessToken || user?.token;
    const bytes = new TextEncoder().encode(JSON.stringify({ s: location.origin, u: user.username, t }));
    if (t) to += '/#connect=' + btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  } catch { /* then Pholia asks */ }
  if (win) win.location = to; else location.href = to;
};

screens.apps = async () => {
  let pws = null, trouble = '';
  if (can.music) try { pws = (await api('/music/api/app-passwords', { open: true })).appPasswords; } catch (e) { trouble = e.status === 401 ? 'It does not know you yet. Sign out and in again.' : e.message; }
  const plain = (k, v) => `<div class="kv one"><dt>${k}</dt><dd class="plain">${v}</dd></div>`;
  return page(`${head('Apps', 'Rhapsode has no player of its own. This is what to type into the app you listen with.')}
    <div class="cols even"><section><h2>${ic.book}Audiobook and podcast apps</h2>
      <div class="card"><p class="muted">In the app, choose “add a server” (some call it “connect” or “sign in”) and type:</p></div>
      <div class="card flush"><dl>${kv('Server address', location.origin)}${kv('User name', S.me.username)}${plain('Password', 'Your Rhapsode password, the one you signed in here with')}</dl></div>
      <p class="note">For apps made for Audiobookshelf. Tried with Pholia, ShelfPlayer and the Audiobookshelf web app.</p>
      <div class="acts" data-pad>${openPholia('Open Pholia, signed in')}<a class="btn quiet" href="/audiobookshelf/" target="_blank" rel="noopener">Open the web player${ic.out}</a></div>
    </section>${can.music ? `<section><h2>${ic.note}Music apps</h2>
      ${trouble ? banner('bad', 'nowifi', 'The music service is not answering.', esc(trouble)) : `<div class="card"><p class="muted">Each music app gets a password of its own. Your Rhapsode password does not work in them. A lost phone can then be shut out without touching anything else.</p>
        <form data-submit="makepw" data-pad>${field('Which app, and where?', '<input type="text" name="label" maxlength="60" required placeholder="Luciola on my phone">', 'Only a label, so you can tell them apart later.')}<div class="acts" data-pad><button class="btn">Make a password</button></div></form></div>
      <div class="card flush">${pws.length ? rows(pws.map((p) => `<div class="row wrap"><span class="ico">${ic.key}</span><span class="w"><b>${esc(p.label)}</b><span>Made ${day(p.createdAt)}. ${p.lastUsedAt ? `Last used ${ago(p.lastUsedAt)}${p.lastClient ? ` by ${esc(p.lastClient)}` : ''}.` : 'Not used yet.'}</span>${p.paused ? `${st('hold', 'Paused')}<span>Paused because your Rhapsode password was reset or you signed out everywhere. Turn it on again if it is yours, or remove it.</span>` : ''}</span><span class="end">${p.paused ? `<button type="button" class="btn small" data-act="resumepw" data-v="${esc(p.id)}">Turn on again</button>` : ''}<button type="button" class="btn danger small" data-act="rmpw" data-v="${esc(p.id)}" data-name="${esc(p.label)}" aria-label="Remove ${esc(p.label)}">Remove</button></span></div>`)) : empty('key', 'No music apps yet', 'Make a password above for the first one.')}</div>`}
      <p class="note">For apps that speak Subsonic, such as Luciola. They show your music libraries and your <a href="#/radio">radio stations</a>. Few apps have been tried so far.</p>
      <div class="acts" data-pad>${openLuciola('quiet')}</div></section>` : ''}</div>`);
};
submits.makepw = async (form) => {
  const p = await api('/music/api/app-passwords', { body: { label: values(form).label.trim() }, open: true });
  sheet(`<h2>Type these into the app now</h2><p class="muted">The password is shown this once. If you lose it, remove it and make another.</p><div class="card flush" data-pad><dl>${kv('Server address', location.origin)}${kv('User name', p.username)}${kv('Password', p.password)}</dl></div><div class="acts"><button type="button" class="btn" data-act="close">I have typed it in</button></div>`, { onClose: () => { void again(); } });
};
acts.resumepw = async (el) => { await api(`/music/api/app-passwords/${encodeURIComponent(el.dataset.v)}/resume`, { method: 'POST', open: true }); toast('Turned on again'); await again(); };
acts.rmpw = async (el) => {
  if (!await ask(`Remove “${el.dataset.name}”?`, '<p>The app that uses it is signed out at once. Nothing else changes.</p>', 'Remove')) return;
  await api(`/music/api/app-passwords/${encodeURIComponent(el.dataset.v)}`, { method: 'DELETE', open: true });
  toast('Removed'); await again();
};
