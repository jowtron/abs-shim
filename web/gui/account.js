// The signed-in person's own account: email, password, passkeys, where their
// plays go, light or dark.
import { ApiError, S, acts, again, ago, api, ask, banner, can, changes, day, esc, field, head, ic, many, ok, page, rowLink, rows, screens, secret, seg, signedOut, submits, toast, values } from './core.js';
import { roleWord } from './home.js';
import * as passkey from './webauthn.js';

const look = () => { try { return localStorage.getItem('rhapsode_theme') ?? ''; } catch { return ''; } };
// Their own account at ListenBrainz, kept by the music Worker. Here and not
// under Apps: it belongs to the person and goes for every app they play in.
const PLAYS = '/music/api/listens';
const SETTINGS = 'https://listenbrainz.org/settings/';
const tokenLink = `<a href="${SETTINGS}" target="_blank" rel="noopener">your ListenBrainz settings</a>`;
// undefined: an older music Worker, which has none of this.
const plays = () => api(PLAYS, { open: true }).then((d) => d.listenbrainz ?? null, (e) => (e.status === 404 ? undefined : { away: e.status === 401 ? 'The music service does not know you yet. Sign out and in again.' : e.message }));
const tokenForm = (word, hint) => `<form data-submit="listenbrainz">${secret('Your ListenBrainz token', 'token', hint, 'off')}<div class="acts" data-pad><button class="btn">${word}</button></div></form>`;
function playsCard(l) {
  if (l === undefined) return '';
  const title = '<h2>Plays on ListenBrainz</h2>';
  if (l?.away) return title + banner('bad', 'nowifi', 'The music service is not answering.', esc(l.away));
  const about = '<p class="muted">ListenBrainz is a free service that keeps a history of the music you play and suggests more like it. Once it is connected, every song you finish in any of your music apps is sent there, where anyone can see it.</p>';
  if (!l) return `${title}<div class="card">${about}<div data-pad>${tokenForm('Connect', `Copy it from ${tokenLink}. You need an account there.`)}</div></div>`;
  const waits = l.waiting ? `${many(l.waiting, 'play')} ${l.waiting === 1 ? 'is' : 'are'} waiting.` : '';
  const trouble = l.problem === 'token' ? banner('bad', 'alert', 'ListenBrainz no longer accepts this token.', `Nothing is sent until you give a new one. ${waits} If the token is right, check that your ListenBrainz account has a confirmed email address.`)
    : l.problem === 'away' ? banner('hold', 'clock', 'ListenBrainz is not answering.', waits ? `${waits} They are sent once it answers.` : 'It is tried again later.') : '';
  return `${title}${trouble}<div class="card">${about}
    <ul class="rows" data-flush><li><div class="row wrap"><span class="ico">${ic.note}</span><span class="w"><b>Connected as ${esc(l.name)}</b><span>${l.acceptedAt ? `Last play accepted ${ago(l.acceptedAt)}.` : 'No play sent yet.'}${!trouble && waits ? ` ${waits}` : ''}${l.refused ? ` ${many(l.refused, 'play')} ${l.refused === 1 ? 'was' : 'were'} not accepted.` : ''}</span></span><span class="end"><button type="button" class="btn danger small" data-act="rmlistenbrainz" aria-label="Disconnect ListenBrainz">Disconnect</button></span></div></li></ul>
    ${l.problem === 'token' ? `<div data-pad>${tokenForm('Use this token', `Copy it from ${tokenLink}.`)}</div>` : ''}</div>`;
}
screens.account = async () => {
  const [d, here, listens] = await Promise.all([ok(api('/api/auth/passkey/list')), passkey.available(), can.music ? plays() : undefined]);
  const keys = d?.passkeys ?? [];
  return page(`${head('Your account', `<b>${esc(S.me.username)}</b> · ${roleWord()}`, '<button type="button" class="btn quiet small" data-act="signout">Sign out</button>')}
    ${can.root ? `<div class="card flush only-narrow" data-gap>${rowLink('#/server', 'server', 'This server', 'Requests for accounts, all accounts, space used', S.badge ? `<span class="count">${S.badge}</span>` : '')}</div>` : ''}
    <div class="cols even"><section><h2>Email and password</h2>
      <form class="card" data-submit="account"><input class="vh" type="text" name="username" autocomplete="username" value="${esc(S.me.username)}" readonly tabindex="-1" aria-hidden="true">${field('Email', `<input type="email" name="email" autocomplete="email" value="${esc(S.me.email)}">`, `You can sign in with it, and a password reset link goes there. People who share your library can see it.${S.me.emailEnabled ? '' : ' This server can’t send email yet, so keep a passkey, or ask the person who runs it for a reset link.'}`)}
        ${secret('New password', 'next', 'Leave empty to keep the one you have. At least 10 characters.', 'new-password')}${secret('New password again', 'next2', '', 'new-password')}
        <label class="check"><input type="checkbox" name="others"><span>Also sign out my other devices and apps<small>Goes with a new password. Music app passwords are paused until you turn each on again.</small></span></label>
        <hr data-rule><div data-pad>${secret('Current password', 'current', 'Needed for any change on this card.')}</div>
        <div class="acts" data-pad><button class="btn">Save changes</button></div></form>
    </section><section><h2>Passkeys</h2>
      <div class="card"><p class="muted">Sign in to this site with Face ID, Touch ID or Windows Hello in place of your password. A passkey works only on this site and for this account. A password reset removes them all.</p>
        ${keys.length ? `<ul class="rows" data-flush>${keys.map((k) => `<li><div class="row"><span class="ico">${ic.key}</span><span class="w"><b>${esc(k.label || 'Passkey')}</b><span>Added ${day(k.createdAt)}${k.lastUsedAt ? ` · last used ${ago(k.lastUsedAt)}` : ''}</span></span><span class="end"><button type="button" class="btn danger small" data-act="rmkey" data-v="${esc(k.id)}" aria-label="Remove ${esc(k.label || 'passkey')}">Remove</button></span></div></li>`).join('')}</ul>` : '<p class="muted small" data-pad>No passkeys yet.</p>'}
        ${here ? `<details class="more"><summary>Add a passkey for this device</summary><form data-submit="addkey">${field('Label (optional)', '<input type="text" name="label" maxlength="60" placeholder="iPhone">')}${secret('Current password', 'password', 'Asked so that a device left signed in can’t add one by itself.')}<div class="acts" data-pad><button class="btn small">Add passkey</button></div></form></details>` : '<p class="note">This browser has no Face ID, Touch ID or Windows Hello to use, so a passkey can’t be added from here.</p>'}</div>
      ${playsCard(listens)}
      <h2>How this site looks</h2><div class="card">${seg('look', 'Light or dark', [['', 'Same as this device'], ['light', 'Light'], ['dark', 'Dark']], look(), 'look')}</div>
    </section></div>`);
};
submits.account = async (form) => {
  const v = values(form);
  if (v.next !== v.next2) throw new ApiError('The two new passwords don’t match.');
  if (!v.current) throw new ApiError('Type your current password to save.');
  const r = await api('/api/me/account', { method: 'PATCH', body: { currentPassword: v.current, email: v.email.trim() || null, ...(v.next ? { newPassword: v.next, signOutOthers: !!v.others } : {}) } });
  await again();
  toast(r.passwordChanged ? (v.others ? 'Password changed. Your other devices are signed out.' : 'Password changed') : 'Saved');
};
submits.addkey = async (form) => { const v = values(form); const r = await passkey.register(api, v.password, v.label); await again(); toast(`Passkey${r.label ? ` “${r.label}”` : ''} added`); };
acts.rmkey = async (el) => { if (!await ask('Remove this passkey?', '<p>You can still sign in with your password.</p>', 'Remove')) return; await api(`/api/auth/passkey/${encodeURIComponent(el.dataset.v)}`, { method: 'DELETE' }); toast('Removed'); await again(); };
acts.signout = async () => { await fetch('/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {}); signedOut(); };
changes.look = (el) => {
  try { if (el.value) localStorage.setItem('rhapsode_theme', el.value); else localStorage.removeItem('rhapsode_theme'); } catch { /* this visit only */ }
  if (el.value) document.documentElement.dataset.theme = el.value; else delete document.documentElement.dataset.theme;
};
submits.listenbrainz = async (form) => { const { listenbrainz: l } = await api(`${PLAYS}/listenbrainz`, { method: 'PUT', body: { token: values(form).token.trim() }, open: true }); await again(); toast(`Connected as ${l.name}`); };
acts.rmlistenbrainz = async () => {
  if (!await ask('Disconnect ListenBrainz?', '<p>Nothing more is sent, and plays still waiting are dropped. What ListenBrainz already has stays there, and you can delete it on its site.</p>', 'Disconnect')) return;
  await api(`${PLAYS}/listenbrainz`, { method: 'DELETE', open: true }); toast('Disconnected'); await again();
};
