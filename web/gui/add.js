// Add: the ways something new gets into a library.
import { S, again, api, back, banner, can, changes, empty, esc, field, head, ic, page, screens, submits, toast, values } from './core.js';
import { addShow } from './podcasts.js';
import { audible, audibleAllowed } from './audible.js';
import { abb, abbAllowed, abbRefused } from './abb.js';
import { fetchLink, intoOptions, jobBox, nameIn, scan, setInto, target, targets, uploadAll, job } from './upload.js';

const sub = (title, line, body) => page(`${back('#/add', 'Add')}${head(title, line)}${body}`, true);
const into = () => field('Into', `<select data-change="into">${intoOptions()}</select>`);
changes.into = (el) => { setInto(el.value); };
const books = () => S.libs.filter((l) => l.kind === 'book');
const noCloud = (title) => sub(title, '', `<div class="card">${empty('cloud', 'This needs a book library on pCloud', `Rhapsode can put new files on pCloud only. ${books().length ? 'For a NAS or a bucket, copy the files there yourself, then scan the library.' : ''}`, can.own ? `<a class="btn" href="${books().length ? `#/connect/${esc(books()[0].id)}/pcloud` : '#/libraries/new'}">${books().length ? 'Connect pCloud' : 'Make a library'}</a>` : '')}</div>`);

screens.add = async (p) => {
  if (p[0] === 'podcast') return addShow();
  if (!can.add) return page(`${head('Add')}${banner('hold', 'lock', 'Only the owner adds books here.', 'The owner can allow members to, under People.')}<div class="acts" data-pad><a class="btn quiet" href="#/add/podcast">Add a podcast</a></div>`, true);
  if (p[0] === 'audible') return audible();
  if (p[0] === 'path') return path();
  if (p[0] === 'abb' && !await abbAllowed()) return abbRefused();
  if (['upload', 'link', 'abb'].includes(p[0]) && !targets().length) return noCloud({ upload: 'Upload from this device', link: 'From a link', abb: 'AudioBookBay' }[p[0]]);
  if (p[0] === 'abb') return abb();
  if (p[0] === 'upload') return sub('Upload from this device', 'Audio files, or a zip or rar of them. Uploads go to pCloud.', `<div class="card">${into()}${field('Folder for it (optional)', '<input type="text" id="updir" autocapitalize="none" spellcheck="false" placeholder="Author/Title">', 'Leave empty and the file goes at the top of the library’s folder. Put the mp3 files of one book in a folder of their own.')}
      <div class="field"><span>Files</span><label class="btn quiet wide file">${ic.upload}Choose files<input type="file" multiple accept=".m4b,.m4a,.aac,.mp3,.opus,.ogg,.zip,.rar,audio/*" data-change="files"></label><small>m4b, m4a, mp3, opus, zip, rar. A zip or rar is unpacked in this browser before it is sent. Keep the page open until everything is up.</small></div></div>${jobBox('upload')}`);
  if (p[0] === 'link') return sub('From a link', 'pCloud downloads the file itself. Keep this page open until it says the book is in the library.', `<form data-submit="fetchlink"><div class="card">${into()}${field('Address of the file', '<input type="url" name="url" required autocapitalize="none" spellcheck="false" placeholder="https://">', 'A direct link to an m4b, m4a, mp3 or zip. A zip is unpacked on the server.')}${field('Save as (optional)', '<input type="text" name="name" autocapitalize="none" spellcheck="false" placeholder="Title.m4b">', 'Needed only when the address does not end in the file’s name.')}${field('Folder for it (optional)', '<input type="text" name="dir" autocapitalize="none" spellcheck="false" placeholder="Author/Title">')}</div><div class="acts" data-pad><button class="btn">Fetch it</button></div></form>${jobBox('link')}
    <p class="note">If the page is closed too early, the file still arrives on pCloud: scan the library afterwards.</p>`);
  const row = (href, icon, t, s, tag) => `<a class="row" href="${href}"><span class="ico">${ic[icon]}</span><span class="w"><b>${t}${tag ? ` <span class="tag private">${tag}</span>` : ''}</b><span>${s}</span></span><span class="end">${ic.chev}</span></a>`;
  const music = S.libs.find((l) => l.kind === 'music'), [fromAudible, fromAbb] = await Promise.all([audibleAllowed(), targets().length ? abbAllowed() : false]);
  return page(`${head('Add', 'Put something new in a library.')}
    <h2>${ic.book}Audiobooks</h2><div class="choice">${row('#/add/upload', 'upload', 'Upload from this device', 'Audio files, or a zip of them. Goes to pCloud.')}${row('#/add/link', 'link', 'From a link', 'pCloud downloads a file from an address you paste.')}${fromAudible ? row('#/add/audible', 'book', 'From Audible', 'Back up books bought on an Audible account.') : ''}${row('#/add/path', 'folder', 'A file already in storage', 'Name one file by its path. Rarely needed: a scan finds new files.')}${fromAbb ? row('#/add/abb', 'search', 'AudioBookBay', 'Search, and fetch through a torrent service.', 'Private') : ''}</div>
    <h2>${ic.mic}Podcasts</h2><div class="choice">${row('#/add/podcast', 'search', 'Add a show', 'Search, paste a feed address, or bring a list from another app.')}</div>
    ${can.music ? `<h2>${ic.radio}Radio</h2><div class="choice">${row('#/radio', 'radio', 'Add a station', 'Search the station directory, or paste a stream’s address.')}</div>
    <h2>${ic.note}Music</h2><div class="card"><p class="muted">Music is not uploaded here. Put the files in a folder that is connected to a music library; it is looked at every day, or press “Scan now”.</p>${music ? `<div class="acts" data-pad><a class="btn quiet small" href="#/library/${esc(music.id)}">Open ${esc(music.name)}</a></div>` : ''}</div>` : ''}`, true);
};
changes.files = async (el) => {
  const list = [...el.files], id = target().id, dir = document.getElementById('updir').value.trim();
  el.value = '';
  if (!dir && list.some((f) => /\.mp3$/i.test(f.name))) { toast('Fill in a folder first. The mp3 files in one folder become one book.', true); document.getElementById('updir').focus(); return; }
  uploadAll(id, list, dir);
  if (list.length) toast(list.length === 1 ? 'Upload started' : `${list.length} files are uploaded one after another`);
};
submits.fetchlink = async (form) => {
  const v = values(form), id = target().id, name = v.name.trim() || nameIn(v.url);
  if (!name) { toast('The address does not end in a file’s name. Fill in “Save as”, such as Title.m4b.', true); form.elements.name.focus(); return; }
  const dir = v.dir.trim().replace(/^\/+|\/+$/g, '');
  form.reset();
  const made = await Promise.race([fetchLink('link', id, v.url.trim(), dir ? `${dir}/${name}` : name), new Promise((r) => setTimeout(() => r('going'), 800))]);
  if (made === false && /\.mp3$/i.test(name)) await scan(id, job('link', 'Looking for new books'));
};
function path() {
  const l = books().filter((x) => x.folders.length);
  if (!l.length) return sub('A file already in storage', '', `<div class="card">${empty('book', 'There is no book library with storage yet')}</div>`);
  return sub('A file already in storage', 'For one file a scan can’t find. Usually “Scan now” on the library is all you need.', `<form data-submit="bypath"><div class="card">${field('Library', `<select name="libraryId">${l.map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>`, 'With several storage places connected, the first one is used.')}${field('Path inside its folder', '<input type="text" name="relPath" required autocapitalize="none" spellcheck="false" placeholder="Author/Title/Title.m4b">', 'Exactly as the storage spells it, capitals included.')}</div><div class="acts" data-pad><button class="btn">Add this file</button></div></form>`);
}
submits.bypath = async (form) => { const r = await api('/api/admin/books/add-by-path', { body: { ...values(form), relPath: values(form).relPath.trim() } }); toast(r.added ? 'Book added' : r.reason || 'Nothing was added', !r.added); if (r.added) { form.elements.relPath.value = ''; await again(); } };
