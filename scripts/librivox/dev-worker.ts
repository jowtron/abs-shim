// Rhapsode with an invented archive.org inside it, for scripts/librivox only.
import doors from '../music/doors';
import { pruneLibrivox } from '../../src/lib/librivox';
import { runLibrivoxCatalogueTick } from '../../src/lib/librivox-catalogue';
import type { Env } from '../../src/types';
export { ArchiveExtractDO, ListeningSessionDO, SignupRateLimitDO } from '../../src/index';

const SIZE = 9_000_000;
const byte = (i: number) => (i * 31 + (i >> 12)) & 255;
const files = [['2', '64Kbps MP3', 'odd_02_64kb.mp3', '02 - The Second', '20:00'], ['10', '64Kbps MP3', 'odd_10_64kb.mp3', 'odd_ch_10', '05:00'], ['1', '64Kbps MP3', 'odd_01_64kb.mp3', '01 - The First', '10:01'],
  ['1', '128Kbps MP3', 'odd_01.mp3', 'x', '600.5']].map(([track, format, name, title, length]) => ({ track, format, name, title, length, size: String(SIZE) }));
const record = (id: string) => (id === 'empty' ? {} : { metadata: { identifier: id, collection: id === 'other' ? ['music'] : ['librivoxaudio', 'audio'], title: 'The Odd Book', creator: 'Ann Author', language: 'eng', date: '2009-02-01',
  description: 'LibriVox recording of The Odd Book by Ann Author.<br />Read by Rita Reader.<br /><br />A tale &amp; more.<br /><br />For further information, see the page.<br />M4B Audiobook (90MB)' },
files: [...files, { name: 'cover.jpg', format: 'JPEG', size: '50000' }] });

// LibriVox's feed: 230 books in two pages, then "could not be found".
const REAL = [
  { id: '1', title: 'Count of Odd', url_librivox: 'https://librivox.org/the-count-of-odd-by-ann-author/', authors: [{ id: '7', first_name: 'Ann', last_name: 'Author' }], genres: [{ id: '22' }, { id: '5' }], who: [['3', 'Rita Reader'], ['3', 'Rita Reader']], language: 'English' },
  { id: '2', title: 'Misérables, Vol. 1', url_librivox: 'https://librivox.org/les-miserables-vol-1/', authors: [{ id: '8', first_name: 'Victor', last_name: 'Hugo' }], genres: [{ id: '20' }], who: [['4', 'Zoé Étoile'], ['3', 'Rita Reader']], language: 'French' },
  { id: '3', title: 'Odd Heart', url_librivox: 'https://librivox.org/odd-heart/', authors: [{ id: '7', first_name: 'Ann', last_name: 'Author' }, { id: '9', first_name: '', last_name: 'Various' }], genres: [{ id: '36' }, { id: '37' }], who: [['4', 'Zoé Étoile'], ['5', 'A'], ['6', 'B'], ['11', 'C']], language: 'English' },
  { id: '4', title: 'Never Uploaded', url_iarchive: '', authors: [], genres: [], who: [], language: 'English' },
];
let extra: typeof REAL = [], gone = '';
const feed = () => [...REAL, ...Array.from({ length: 226 }, (_, i) => ({ id: String(100 + i), title: `Filler ${i}`, authors: [{ id: '10', first_name: 'Fil', last_name: 'Ler' }], genres: [{ id: '30' }], who: [['12', 'Fay']], language: 'English' }))]
  .filter((b) => b.id !== gone).map(({ who, ...b }) => ({ totaltimesecs: 3600, url_iarchive: `https://www.archive.org/details/lv_${b.id}`, ...b, sections: who.map(([reader_id, display_name]) => ({ readers: [{ reader_id, display_name }] })) }));

let down = false;
const seen: string[] = [];
const inner = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const r = new Request(input, init), u = new URL(r.url);
  if (!['archive.org', 'librivox.org'].includes(u.hostname)) return inner(input, init);
  if (u.hostname === 'librivox.org') {
    if (down) return new Response('busy', { status: 503 });
    seen.push('feed ' + (u.searchParams.has('since') ? 'since' : u.searchParams.get('offset')));
    const at = Number(u.searchParams.get('offset')), books = u.searchParams.has('since') ? extra.map(({ who, ...b }) => ({ totaltimesecs: 60, url_iarchive: `http://archive.org/details/lv_${b.id}/`, ...b, sections: who.map(([reader_id, display_name]) => ({ readers: [{ reader_id, display_name }] })) })) : feed().slice(at, at + Number(u.searchParams.get('limit')));
    return books.length ? Response.json({ books }) : Response.json({ error: 'Audiobooks could not be found' }, { status: 404 });
  }
  seen.push(`${u.pathname} ${u.searchParams.get('q') ?? r.headers.get('Range') ?? ''}`.trim());
  if (down) return new Response('<html>busy</html>', { status: 200 });
  if (u.searchParams.getAll('fl[]').includes('downloads')) return Response.json({ response: { docs: [['lv_3', 900], ['lv_1', 500], ['lv_2', 400], ['not_ours', 5]].map(([identifier, downloads]) => ({ identifier, downloads })) } });
  if (u.pathname === '/advancedsearch.php') return Response.json({ response: { docs: [
    { identifier: 'odd_book', title: 'The Odd Book', creator: ['Ann Author', 'Bo Second'], language: 'eng', runtime: '0:35:00' },
    { identifier: 'thumbs', title: 'Thumbs', creator: 'cover makers' }] } });
  if (u.pathname.startsWith('/metadata/')) return Response.json(record(u.pathname.slice(10)));
  if (u.pathname.endsWith('.jpg')) return new Response(new Uint8Array([255, 216, 255, 1]), { headers: { 'Content-Type': 'image/jpeg' } });
  const m = /^bytes=(\d+)-(\d*)$/.exec(r.headers.get('Range') ?? '');
  const a = m ? Number(m[1]) : 0, z = m?.[2] ? Math.min(Number(m[2]), SIZE - 1) : SIZE - 1;
  const out = new Uint8Array(z - a + 1);
  for (let i = 0; i < out.length; i++) out[i] = byte(a + i);
  return new Response(out, { status: m ? 206 : 200, headers: { 'Content-Length': String(out.length), ...(m ? { 'Content-Range': `bytes ${a}-${z}/${SIZE}` } : {}) } });
}) as typeof fetch;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const u = new URL(req.url);
    if (u.pathname === '/__test/down') { down = await req.json<boolean>(); return Response.json(down); }
    if (u.pathname === '/__test/seen') return Response.json(seen.splice(0));
    if (u.pathname === '/__test/prune') return Response.json(await pruneLibrivox(env, await req.json<number>()));
    if (u.pathname === '/__test/tick') { const b = await req.json<{ now: number; extra?: typeof REAL; gone?: string }>(); extra = b.extra ?? []; gone = b.gone ?? ''; return Response.json(await runLibrivoxCatalogueTick(env, b.now)); }
    if (u.pathname === '/__test/r2') return Response.json((await env.COVERS.list({ prefix: u.searchParams.get('p') ?? '' })).objects.map((o) => o.key));
    return doors.fetch(req, env, ctx);
  },
};
