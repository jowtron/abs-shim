// Who shares these libraries, and inviting somebody.
import { S, acts, again, api, ask, can, changes, day, empty, esc, head, ic, kv, ok, page, rows, screens, sheet, toast, closeSheets } from './core.js';

screens.people = async () => {
  const [{ members }, inv] = await Promise.all([api('/api/admin/members'), can.own ? ok(api('/api/admin/invites')) : null]);
  const mca = !!S.status.membersCanAdd, invites = inv?.invites ?? [];
  return page(`${head('People', 'Everyone here shares the same libraries. Each keeps their own place, their own podcast list, their own stations, stars and playlists.', can.own ? `<button type="button" class="btn small" data-act="invite">${ic.plus}Invite someone</button>` : '')}
    <div class="cols"><div><div class="card flush">${rows(members.map((m) => `<div class="row wrap"><span class="face" aria-hidden="true">${esc(m.username[0]?.toUpperCase())}</span><span class="w"><b>${esc(m.username)}${m.userId === S.status.userId ? ' <span class="tag">You</span>' : ''}</b><span>${m.email ? esc(m.email) : 'No email: can’t reset their own password'}</span><span>${m.role === 'owner' ? 'Owner' : `Member${mca ? ', may add books' : ''}`}</span></span><span class="end">${can.own && m.role !== 'owner' && m.userId !== S.status.userId ? `<button type="button" class="btn danger small" data-act="rmperson" data-v="${esc(m.userId)}" data-name="${esc(m.username)}" aria-label="Remove ${esc(m.username)}">Remove</button>` : ''}</span></div>`))}</div>
      ${members.length < 2 ? `<p class="note">Only you so far.${can.own ? ' Invite someone to share these libraries.' : ''}</p>` : ''}${can.own ? '' : '<p class="note">Only the owner can invite or remove people.</p>'}</div>
    ${can.own ? `<aside><h2>What members may do</h2><div class="card"><label class="switch"><span><b>Members may add books</b><br><span class="muted small">Uploading, fetching from a link, and importing. Deleting books and changing storage stay yours.</span></span><input type="checkbox" role="switch" data-change="mca"${mca ? ' checked' : ''}></label><p class="note">Anyone can always scan a book library, follow podcasts and keep radio stations.</p></div>
      <h2>Invitations not used yet</h2><div class="card flush">${invites.length ? rows(invites.map((i) => `<div class="row wrap"><span class="ico">${ic.link}</span><span class="w"><b class="mono">…invite=${esc(i.code.slice(0, 8))}…</b><span>Made ${day(i.createdAt)}${i.expiresAt ? `, works until ${day(i.expiresAt)}` : ''}</span></span><span class="end"><button type="button" class="btn quiet small" data-act="copy" data-v="${esc(link(i.code))}">Copy link</button><button type="button" class="btn danger small" data-act="revoke" data-v="${esc(i.code)}">Revoke</button></span></div>`)) : empty('link', 'None', 'An invitation is a link that works once.')}</div></aside>` : ''}</div>`);
};
const link = (code) => `${location.origin}/signup?invite=${encodeURIComponent(code)}`;
changes.mca = async (el) => { await api('/api/admin/tenant/settings', { body: { membersCanAdd: el.checked } }); toast(el.checked ? 'Members may add books' : 'Only you may add books'); await again(); };
acts.invite = async () => {
  const i = await api('/api/admin/invites', { method: 'POST' });
  sheet(`<h2>Invite someone</h2><p class="muted">Send them this link. Whoever opens it makes their own account and joins your libraries as a member, with no approval. It works once${i.expiresAt ? `, until ${day(i.expiresAt)}` : ''}.</p><div class="card flush" data-pad><dl>${kv('Invitation link', i.url)}</dl></div><p class="note">Send it only to the person it is for. You can revoke it under “Invitations not used yet” until it is used.</p><div class="acts"><button type="button" class="btn quiet" data-act="dropinvite" data-v="${esc(i.code)}">Throw it away</button><button type="button" class="btn" data-act="close">Keep it</button></div>`, { onClose: () => { void again(); } });
};
const revoke = (code) => api(`/api/admin/invites/${encodeURIComponent(code)}`, { method: 'DELETE' });
acts.dropinvite = async (el) => { await revoke(el.dataset.v); closeSheets(); toast('Invitation thrown away'); };
acts.revoke = async (el) => { if (!await ask('Revoke this invitation?', '<p>The link stops working. Nobody has used it.</p>', 'Revoke')) return; await revoke(el.dataset.v); toast('Revoked'); await again(); };
acts.rmperson = async (el) => {
  if (!await ask(`Remove ${el.dataset.name}?`, '<p>They can no longer open these libraries, in any app. Their account stays, without a library.</p>', `Remove ${el.dataset.name}`)) return;
  await api(`/api/admin/members/${encodeURIComponent(el.dataset.v)}`, { method: 'DELETE' });
  toast('Removed'); await again();
};
