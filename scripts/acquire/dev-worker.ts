// Rhapsode with an invented TorBox, a Real-Debrid that knows no token and an
// AudioBookBay that only says "not found", for scripts/acquire only. It runs over the code from before the
// switch as well (server.test.ts compares the two), so it imports nothing that
// code doesn't have.
import doors from '../music/doors';
import type { Env } from '../../src/types';
export { ArchiveExtractDO, ListeningSessionDO, SignupRateLimitDO } from '../../src/index';

const HASH = 'ab'.repeat(20);
const asked: string[] = [];
let held = false;
const say = (data: unknown) => Response.json({ success: true, data });
const inner = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(input instanceof Request ? input.url : String(input));
  if (u.hostname === '127.0.0.1') return inner(input, init);
  asked.push(`${u.hostname}${u.pathname}`);
  if (u.hostname.includes('audiobookbay')) return new Response('no', { status: 404 });
  if (u.hostname === 'api.real-debrid.com') return Response.json({ error: 'bad_token' }, { status: 401 });
  if (u.hostname !== 'api.torbox.app') return inner(input, init);
  const what = u.pathname.split('/').pop();
  const torrent = { id: 71, hash: HASH, name: 'The Glass Orchard', size: 3000, download_state: 'completed', progress: 1, download_finished: true, download_present: true, files: [0, 1].map((id) => ({ id, name: `The Glass Orchard/0${id + 1}.mp3`, size: 1500 })) };
  if (what === 'me') return say({ plan: 2, premium_expires_at: '2027-06-01T00:00:00Z' });
  if (what === 'createtorrent') { held = true; return say({ torrent_id: 71 }); }
  if (what === 'mylist') return say(u.searchParams.has('id') ? torrent : held ? [torrent] : []);
  if (what === 'requestdl') return say(`https://files.example/${u.searchParams.get('file_id')}.mp3`);
  if (what === 'controltorrent') { held = false; return say(null); }
  return new Response('?', { status: 404 });
}) as typeof fetch;

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const u = new URL(req.url);
    if (u.pathname === '/__test/asked') return Response.json(asked.splice(0));
    if (u.pathname === '/__test/r2') return Response.json((await env.COVERS.list({ prefix: u.searchParams.get('p') ?? '' })).objects.map((o) => o.key));
    return doors.fetch(req, env, ctx);
  },
};
