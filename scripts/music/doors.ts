// Rhapsode with side doors for the music tests. This file runs over the code
// from before music as well (server.test.ts compares the two), so it imports
// nothing that code doesn't have. Only for scripts/music, only on 127.0.0.1.
// No scheduled handler on purpose: /__test/cron runs the parts of the cron
// that stay on this Mac, and never the AudioBookBay one.
import app from '../../src/index';
import { issueAccessToken } from '../../src/auth/tokens';
import { hashPassword } from '../../src/auth/password';
import { audibleDeliveryPump, audiblePushPump } from '../../src/lib/audible-delivery';
import { runMp4Tick } from '../../src/lib/mp4-views';
import { checkSilentNodes } from '../../src/lib/node-health';
import { runPodcastTick } from '../../src/lib/podcasts';
import { cleanPushLog } from '../../src/lib/push';
import type { Env } from '../../src/types';
export { ArchiveExtractDO, ListeningSessionDO, SignupRateLimitDO } from '../../src/index';

type User = { id: string; username: string; tokens_valid_after: number | null };

// Cloudflare Access for /api/ops, with a key made here.
let opsKey: Promise<{ jwks: unknown; token: string }> | null = null;
const b64 = (b: ArrayBuffer | string) => btoa(typeof b === 'string' ? b : String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const makeOps = async () => {
  const k = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
  const body = `${b64(JSON.stringify({ alg: 'RS256', kid: 'k' }))}.${b64(JSON.stringify({ email: 'ops@example.invalid', exp: 4e9 }))}`;
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', k.privateKey, new TextEncoder().encode(body));
  return { jwks: { keys: [{ ...await crypto.subtle.exportKey('jwk', k.publicKey) as object, kid: 'k' }] }, token: `${body}.${b64(sig)}` };
};
// Nothing leaves this Mac: any other address is refused and written down.
const refused: string[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const u = new URL(input instanceof Request ? input.url : String(input));
  if (u.hostname === 'team.invalid') return Response.json((await opsKey!).jwks);
  if (u.hostname !== '127.0.0.1') { refused.push(u.hostname); return new Response('outside', { status: 599 }); }
  return realFetch(input, init);
}) as typeof fetch;

// A stopped clock and no dice, so that two servers can be compared to the byte.
const RealDate = Date, realRandom = Math.random;
function freeze(at: number | null): void {
  globalThis.Date = at === null ? RealDate : class extends RealDate {
    constructor(...a: unknown[]) { super(...(a.length ? a : [at]) as [number]); }
    static override now() { return at!; }
  } as DateConstructor;
  Math.random = at === null ? realRandom : () => 0.5;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const u = new URL(req.url);
    if (u.pathname === '/__test/sql') {
      const list = await req.json<Array<{ sql: string; binds?: unknown[] }>>();
      return Response.json((await env.DB.batch(list.map((s) => env.DB.prepare(s.sql).bind(...(s.binds ?? []))))).map((x) => x.results));
    }
    if (u.pathname === '/__test/token') {
      const { id } = await req.json<{ id: string }>();
      const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first<User>();
      return Response.json(await issueAccessToken(env, user!));
    }
    if (u.pathname === '/__test/freeze') { freeze(await req.json<number | null>()); return new Response('{}'); }
    if (u.pathname === '/__test/hash') return Response.json(await hashPassword((await req.json<{ password: string }>()).password));
    if (u.pathname === '/__test/ops-token') return Response.json((await (opsKey ??= makeOps())).token);
    if (u.pathname === '/__test/refused') return Response.json(refused);
    if (u.pathname === '/__test/cron') {
      const log = [...await runPodcastTick(env), ...await audibleDeliveryPump(env), ...await audiblePushPump(env), ...await runMp4Tick(env)];
      await checkSilentNodes(env);
      await cleanPushLog(env);
      return Response.json(log);
    }
    const WHARF_ROUTER = { fetch: async () => Response.json({ ok: true, id: 'job', state: 'queued' }) } as unknown as Fetcher;
    return app.fetch(req, { ...env, WHARF_ROUTER }, ctx);
  },
};
