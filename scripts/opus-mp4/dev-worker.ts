// Rhapsode with a side door for the tests: run the MP4 tick alone, and look at
// or change D1 and R2. Only scripts/opus-mp4/wrangler.toml uses it, and only
// on 127.0.0.1. It has no scheduled handler on purpose.
import app from '../../src/index';
import { PICK_SQL, runMp4Tick } from '../../src/lib/mp4-views';
import type { Env } from '../../src/types';
export { ArchiveExtractDO, ListeningSessionDO, SignupRateLimitDO } from '../../src/index';

type Statement = { sql: string; binds?: unknown[] };

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const u = new URL(req.url);
    if (u.pathname === '/__test/tick') {
      const opts = await req.json<{ indexVersion?: number; limitMs?: number }>();
      return Response.json(await runMp4Tick(env, opts));
    }
    if (u.pathname === '/__test/age') {
      // Makes a ready view look like the work of older index code, under a name
      // of its own: it serves until the next tick replaces it.
      const { audioFileId, version } = await req.json<{ audioFileId: string; version: string }>();
      const row = await env.DB.prepare('SELECT tenant_id, version FROM mp4_views WHERE audio_file_id = ?').bind(audioFileId).first<{ tenant_id: string; version: string }>();
      for (const part of ['head', 'moves']) {
        const key = `mp4index/${row!.tenant_id}/${audioFileId}/${row!.version}.${part}`, o = await env.COVERS.get(key);
        if (!o) continue;
        await env.COVERS.put(key.replace(row!.version, version), await o.arrayBuffer());
        await env.COVERS.delete(key);
      }
      await env.DB.prepare('UPDATE mp4_views SET version = ?, index_version = 0 WHERE audio_file_id = ?').bind(version, audioFileId).run();
      return Response.json({ was: row!.version, now: version });
    }
    if (u.pathname === '/__test/sql') {
      const list = await req.json<Statement[]>();
      const r = await env.DB.batch(list.map((s) => env.DB.prepare(s.sql).bind(...(s.binds ?? []))));
      return Response.json(r.map((x) => x.results));
    }
    if (u.pathname === '/__test/pick-plan') {
      const r = await env.DB.prepare('EXPLAIN QUERY PLAN ' + PICK_SQL).bind(1, Date.now()).all<{ detail: string }>();
      return Response.json(r.results.map((x) => x.detail));
    }
    if (u.pathname === '/__test/r2') {
      const key = u.searchParams.get('key') ?? '';
      if (req.method === 'PUT') { await env.COVERS.put(key, await req.arrayBuffer()); return new Response('ok'); }
      if (req.method === 'DELETE') { await env.COVERS.delete(key); return new Response('ok'); }
      if (key) { const o = await env.COVERS.get(key); return o ? new Response(o.body) : new Response(null, { status: 404 }); }
      return Response.json((await env.COVERS.list({ prefix: u.searchParams.get('prefix') ?? 'mp4index/' })).objects.map((o) => o.key));
    }
    if (!req.headers.get('X-Count-D1')) return app.fetch(req, env, ctx);
    // How many D1 statements a request prepares, without touching the route.
    let n = 0;
    const DB = new Proxy(env.DB, { get: (t, k) => {
      if (k === 'prepare') return (sql: string) => { n++; return t.prepare(sql); };
      const v = Reflect.get(t, k) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    } });
    const res = await app.fetch(req, { ...env, DB }, ctx);
    const body = await res.arrayBuffer(), h = new Headers(res.headers);
    h.set('X-D1-Statements', String(n));
    return new Response(body, { status: res.status, headers: h });
  },
};
