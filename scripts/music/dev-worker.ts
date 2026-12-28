// doors.ts plus what only the new code has: the bridge, called through a
// service binding as the music Worker calls it, and a music Worker that is
// absent, well, broken or silent, by header.
import doors from './doors';
import type { Env } from '../../src/types';
export { ArchiveExtractDO, ListeningSessionDO, MusicBridge, SignupRateLimitDO } from '../../src/index';

const told: string[] = [];
const musicWorkers: Record<string, NonNullable<Env['RHAPSODE_MUSIC']>> = {
  ok: { accountChanged: async (id) => { told.push(id); } },
  rejects: { accountChanged: async () => { throw new Error('music is broken'); } },
  throws: { accountChanged: () => { throw new Error('music is broken'); } },
  silent: { accountChanged: () => new Promise(() => {}) },
};
type Bridge = Record<string, (...a: unknown[]) => Promise<unknown>>;

export default {
  async fetch(req: Request, env: Env & { BRIDGE: unknown }, ctx: ExecutionContext): Promise<Response> {
    const u = new URL(req.url);
    if (u.pathname === '/__test/bridge') {
      const { fn, args } = await req.json<{ fn: string; args: unknown[] }>();
      try { return Response.json({ value: await (env.BRIDGE as Bridge)[fn]!(...args) }); } catch (e) { return Response.json({ error: String(e) }); }
    }
    if (u.pathname === '/__test/bridge-fetch') {
      try { return Response.json({ status: (await (env.BRIDGE as Fetcher).fetch('https://bridge/')).status }); } catch (e) { return Response.json({ error: String(e) }); }
    }
    if (u.pathname === '/__test/told') return Response.json(told.splice(0));
    const music = musicWorkers[req.headers.get('X-Test-Music') ?? ''];
    return doors.fetch(req, music ? { ...env, RHAPSODE_MUSIC: music } : env, ctx);
  },
};
