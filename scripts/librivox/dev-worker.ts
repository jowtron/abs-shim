// Rhapsode with an invented archive.org inside it, for scripts/librivox only.
import doors from '../music/doors';
import { pruneLibrivox } from '../../src/lib/librivox';
import type { Env } from '../../src/types';
export { ArchiveExtractDO, ListeningSessionDO, SignupRateLimitDO } from '../../src/index';

const SIZE = 9_000_000;
const byte = (i: number) => (i * 31 + (i >> 12)) & 255;
const files = [['2', '64Kbps MP3', 'odd_02_64kb.mp3', '02 - The Second', '20:00'], ['10', '64Kbps MP3', 'odd_10_64kb.mp3', 'odd_ch_10', '05:00'], ['1', '64Kbps MP3', 'odd_01_64kb.mp3', '01 - The First', '10:01'],
  ['1', '128Kbps MP3', 'odd_01.mp3', 'x', '600.5']].map(([track, format, name, title, length]) => ({ track, format, name, title, length, size: String(SIZE) }));
const record = (id: string) => (id === 'empty' ? {} : { metadata: { identifier: id, collection: id === 'other' ? ['music'] : ['librivoxaudio', 'audio'], title: 'The Odd Book', creator: 'Ann Author', language: 'eng', date: '2009-02-01',
  description: 'LibriVox recording of The Odd Book by Ann Author.<br />Read by Rita Reader.<br /><br />A tale &amp; more.<br /><br />For further information, see the page.<br />M4B Audiobook (90MB)' },
files: [...files, { name: 'cover.jpg', format: 'JPEG', size: '50000' }] });

let down = false;
const seen: string[] = [];
const inner = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const r = new Request(input, init), u = new URL(r.url);
  if (u.hostname !== 'archive.org') return inner(input, init);
  seen.push(`${u.pathname} ${u.searchParams.get('q') ?? r.headers.get('Range') ?? ''}`.trim());
  if (down) return new Response('<html>busy</html>', { status: 200 });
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
    if (u.pathname === '/__test/r2') return Response.json((await env.COVERS.list({ prefix: u.searchParams.get('p') ?? '' })).objects.map((o) => o.key));
    return doors.fetch(req, env, ctx);
  },
};
