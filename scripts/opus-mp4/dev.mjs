// What `wrangler dev` runs, started from here because of its inspector.
// Wrangler puts a proxy in front of the inspector that sends its own node
// process a local HTTP request for every console line, and this Worker logs two
// a request: a few thousand quick requests left thousands of sockets open and
// used up the Mac's ports. The command line can't turn it off; this can.
//
// node dev.mjs <wrangler.toml> <port> <state folder> [inspector port]
//
// With an inspector port (the memory test) the same Worker runs straight in
// Miniflare, wrangler's own simulator, where the inspector is workerd's.
import path from 'node:path';

const [config, port, state, inspector] = process.argv.slice(2);
const origin = `http://127.0.0.1:${port}`;
let stop;
if (!inspector) {
  const { unstable_startWorker } = await import('wrangler');
  const worker = await unstable_startWorker({
    config, sendMetrics: false,
    bindings: { PUBLIC_ORIGIN: { type: 'plain_text', value: origin } },
    dev: { remote: false, watch: false, persist: path.resolve(state), server: { hostname: '127.0.0.1', port: Number(port) }, inspector: false },
  });
  await worker.ready;
  stop = () => worker.dispose();
} else {
  const { unstable_readConfig } = await import('wrangler');
  const { Miniflare } = await import('miniflare');
  const { build } = await import('esbuild');
  const c = unstable_readConfig({ config });
  const built = await build({ entryPoints: [c.main], bundle: true, write: false, format: 'esm', target: 'es2022', conditions: ['workerd', 'worker', 'browser'] });
  const mf = new Miniflare({
    host: '127.0.0.1', port: Number(port), inspectorHost: '127.0.0.1', inspectorPort: Number(inspector),
    modules: [{ type: 'ESModule', path: 'worker.mjs', contents: built.outputFiles[0].text }],
    compatibilityDate: c.compatibility_date, bindings: { ...c.vars, PUBLIC_ORIGIN: origin },
    d1Databases: Object.fromEntries(c.d1_databases.map((d) => [d.binding, d.database_id])),
    r2Buckets: Object.fromEntries(c.r2_buckets.map((b) => [b.binding, b.bucket_name])),
    durableObjects: Object.fromEntries(c.durable_objects.bindings.map((d) => [d.name, { className: d.class_name, useSQLite: true }])),
    defaultPersistRoot: path.resolve(state, 'v3'), d1Persist: path.resolve(state, 'v3/d1'), r2Persist: path.resolve(state, 'v3/r2'), durableObjectsPersist: path.resolve(state, 'v3/do'),
  });
  await mf.ready;
  stop = () => mf.dispose();
}
for (const s of ['SIGTERM', 'SIGINT']) process.on(s, () => void stop().finally(() => process.exit(0)));
