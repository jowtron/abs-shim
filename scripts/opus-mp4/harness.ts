// A storage server that can be told to misbehave, a local Rhapsode, and the
// rows of a made-up library. Used by server.test.ts and local.ts.
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
export const DAV = { username: 'nas', password: 'made-up' };

// lsof as well as a bind: another program may hold the port on one address only.
export async function freePorts(n: number, from = 13_510): Promise<number[]> {
  const taken = new Set([...execFileSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).matchAll(/:(\d+) \(LISTEN\)/g)].map((m) => Number(m[1])));
  const out: number[] = [];
  for (let p = from; out.length < n; p++) {
    if (taken.has(p)) continue;
    const free = await new Promise<boolean>((done) => { const s = net.createServer().once('error', () => done(false)).listen(p, '127.0.0.1', () => s.close(() => done(true))); });
    if (free) out.push(p);
  }
  return out;
}

// ── The storage ──
// /f/<file> is a plain public server, /dav/<file> wants WebDAV's credentials,
// anything else is taken for an S3 bucket. Faults are set per file.
export type Fault = 'cut' | 'cut-once' | 'whole-200' | 'other-range' | 'wrong-total' | 'hang' | 'fail' | 'fail-once' | 'slow';
export class Storage {
  faults = new Map<string, Fault>();
  log: Array<{ file: string; range: string }> = [];
  // Answers begun and neither finished nor closed: what the Worker still holds.
  busy = 0;
  private server: http.Server;
  constructor(private dir: string, public port: number) {
    this.server = http.createServer((req, res) => {
      this.busy++;
      res.once('close', () => { this.busy--; });
      void this.answer(req, res).catch(() => res.destroy());
    });
  }
  listen = () => new Promise<void>((r) => this.server.listen(this.port, '127.0.0.1', r));
  close = () => { this.server.closeAllConnections(); this.server.close(); };

  private async answer(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const where = decodeURIComponent(new URL(req.url!, 'http://x').pathname), file = path.basename(where), at = path.join(this.dir, file);
    if (where.startsWith('/dav/') && req.headers.authorization !== 'Basic ' + Buffer.from(`${DAV.username}:${DAV.password}`).toString('base64')) return void res.writeHead(401).end();
    if (!fs.existsSync(at)) return void res.writeHead(404).end();
    const size = fs.statSync(at).size, range = req.headers.range ?? '';
    this.log.push({ file, range });
    const fault = this.faults.get(file);
    if (fault?.endsWith('-once')) this.faults.delete(file);
    if (fault === 'hang') { // no answer at all, until the other side gives up
      const t = setTimeout(() => res.destroy(), 30_000);
      return void res.once('close', () => clearTimeout(t));
    }
    if (fault === 'fail' || fault === 'fail-once') return void res.writeHead(503).end();
    const m = /^bytes=(\d+)-(\d*)$/.exec(range);
    let a = m ? Number(m[1]) : 0;
    const b = m?.[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
    if (m && a >= size) return void res.writeHead(416, { 'Content-Range': `bytes */${size}` }).end();
    if (fault === 'other-range') a = Math.min(a + 1, b);
    const whole = !m || fault === 'whole-200';
    if (whole) a = 0;
    const end = whole ? size - 1 : b, n = end - a + 1;
    res.writeHead(whole ? 200 : 206, { 'Content-Length': n, ...(whole ? {} : { 'Content-Range': `bytes ${a}-${end}/${fault === 'wrong-total' ? size + 7 : size}` }) });
    if (req.method === 'HEAD') return void res.end();
    const stop = fault === 'cut' || fault === 'cut-once' ? a + Math.floor(n / 2) - 1 : end;
    if (stop >= a) {
      for await (const c of fs.createReadStream(at, { start: a, end: stop, highWaterMark: 1 << 18 })) {
        if (res.destroyed) return;
        if (fault === 'slow') await new Promise((r) => setTimeout(r, 400));
        if (!res.write(c)) await new Promise<void>((r) => { const go = () => { res.off('drain', go); res.off('close', go); r(); }; res.once('drain', go); res.once('close', go); });
      }
    }
    if (stop === end) res.end(); else setTimeout(() => res.destroy(), 50);
  }
}

// ── The server ──
export class Rhapsode {
  base = '';
  output = '';
  private child: ChildProcess | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;
  private most = 0;
  // `dir` holds the wrangler.toml to run; the tests also run the code from
  // before this feature, from a folder of its own.
  constructor(public port: number, private inspector: number | null, private state: string, private dir = HERE) {}

  migrate(): void {
    execFileSync(process.execPath, [this.wrangler(), 'd1', 'migrations', 'apply', 'rhapsode-mp4-local', '--local', '--persist-to', this.state, '-c', path.join(this.dir, 'wrangler.toml')],
      { cwd: this.dir, env: this.env(), stdio: ['ignore', 'pipe', 'pipe'] });
  }
  private wrangler = () => path.join(ROOT, 'node_modules/wrangler/bin/wrangler.js');
  private env = () => ({ ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' });

  async start(): Promise<void> {
    this.base = `http://127.0.0.1:${this.port}`;
    this.child = spawn(process.execPath, [path.join(this.dir, 'dev.mjs'), path.join(this.dir, 'wrangler.toml'), String(this.port), this.state, ...(this.inspector ? [String(this.inspector)] : [])],
      { cwd: this.dir, env: this.env(), detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    for (const s of [this.child.stdout!, this.child.stderr!]) s.on('data', (d) => { this.output = (this.output + String(d)).slice(-400_000); });
    for (let i = 0; i < 480; i++) {
      if (this.child.exitCode !== null) break;
      try { if ((await fetch(this.base + '/ping')).ok) return this.watchSockets(); } catch { /* not up yet */ }
      await new Promise((r) => setTimeout(r, 250));
    }
    await this.stop();
    throw new Error('the local server did not start:\n' + this.output.slice(-3000));
  }
  // Counts the sockets of wrangler, workerd and this process every 2 s. A run
  // that starts to eat the Mac's ports is stopped, not only reported.
  mostSockets = () => this.most;
  private watchSockets(): void {
    let asking = false;
    this.watch = setInterval(() => {
      if (asking || !this.child?.pid) return;
      asking = true;
      const count = (by: string[]) => new Promise<number>((r) => { execFile('lsof', ['-nP', '-a', ...by, '-iTCP'], { maxBuffer: 1 << 26 }, (_, out) => r(out.split('\n').filter((l) => /TCP/.test(l)).length)); });
      void Promise.all([count(['-g', String(this.child.pid)]), count(['-p', String(process.pid)])]).then(([a, b]) => {
        asking = false;
        this.most = Math.max(this.most, a + b);
        if (a + b > 500) { console.log(`FAIL ${a + b} sockets open: stopping`); process.exitCode = 1; void this.stop().then(() => process.exit(1)); }
      });
    }, 2000);
  }
  // workerd's own inspector, for this Worker. It takes one client at a time.
  async runtimeInspector(): Promise<string> {
    const list = await (await fetch(`http://127.0.0.1:${this.inspector}/json`)).json() as Array<{ id: string }>;
    return `ws://127.0.0.1:${this.inspector}/${list.find((x) => x.id.startsWith('core:user'))!.id}`;
  }
  // The whole group: wrangler starts workerd, which would outlive it.
  async stop(): Promise<void> {
    const c = this.child;
    this.child = null;
    if (this.watch) clearInterval(this.watch);
    if (!c || c.exitCode !== null) return;
    const gone = new Promise((r) => c.once('exit', r));
    try { process.kill(-c.pid!, 'SIGTERM'); } catch { return; }
    const t = setTimeout(() => { try { process.kill(-c.pid!, 'SIGKILL'); } catch { /* gone */ } }, 5000);
    await gone;
    clearTimeout(t);
  }
  async json<T = any>(p: string, init: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {}): Promise<T> {
    const r = await fetch(this.base + p, { method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
      headers: { ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(init.token ? { Authorization: `Bearer ${init.token}` } : {}), ...init.headers },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }) });
    if (!r.ok) throw new Error(`${p}: ${r.status} ${(await r.text()).slice(0, 300)}`);
    return await r.json() as T;
  }
  sql = async (sql: string, ...binds: unknown[]): Promise<any[]> => (await this.json<any[][]>('/__test/sql', { body: [{ sql, binds }] }))[0]!;
  tick = (opts: { indexVersion?: number; limitMs?: number } = {}): Promise<string[]> => this.json('/__test/tick', { body: opts });
  view = async (audioId: string): Promise<any> => (await this.sql('SELECT * FROM mp4_views WHERE audio_file_id = ?', audioId))[0];
  objects = (): Promise<string[]> => this.json('/__test/r2');

  async user(username: string, password: string): Promise<{ token: string; id: string }> {
    const r = await this.json('/login', { body: { username, password } });
    return { token: r.user.accessToken, id: r.user.id };
  }
}

// ── A library ──
export type FileRow = { name: string; size: number; seconds: number; format?: string; codec?: string; mime?: string };
export async function addLibrary(s: Rhapsode, tenant: string, id: string): Promise<void> {
  await s.sql(`INSERT INTO libraries (id, name, created_at, updated_at, tenant_id) VALUES (?, ?, 1, 1, ?)`, id, id, tenant);
}
export async function addFolder(s: Rhapsode, tenant: string, library: string, id: string, provider: string, storage: string): Promise<void> {
  const config = provider === 'webdav' ? { baseUrl: storage + '/dav/', rootPath: '', ...DAV }
    : provider === 's3' ? { endpoint: storage, bucket: 'books', region: 'auto', prefix: '', accessKeyId: 'made-up', secretAccessKey: 'made-up' }
    : { baseUrl: storage + '/f/' };
  await s.sql(`INSERT INTO library_folders (id, library_id, filedn_base_url, added_at, provider, config_json, tenant_id) VALUES (?, ?, '', 1, ?, ?, ?)`, id, library, provider, JSON.stringify(config), tenant);
}
let clock = 1_700_000_000_000;
// Files get the ids '<book>-1', '<book>-2'... and the inos 'ino-<book>-1'...
export async function addBook(s: Rhapsode, tenant: string, library: string, folder: string, id: string, title: string, files: FileRow[], mediaType = 'book'): Promise<void> {
  clock += 1000;
  await s.sql(`INSERT INTO library_items (id, library_id, folder_id, ino, rel_path, is_file, media_type, created_at, updated_at, tenant_id) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    id, library, folder, 'ino-' + id, id, mediaType, clock, clock, tenant);
  await s.sql(`INSERT INTO book_metadata (library_item_id, tenant_id, title, author_name) VALUES (?, ?, ?, 'Nobody')`, id, tenant, title);
  let at = 0;
  for (const [i, f] of files.entries()) {
    await s.sql(`INSERT INTO audio_files (id, library_item_id, tenant_id, index_no, filedn_url, ino, duration_seconds, size_bytes, mime_type, format, codec, sample_rate, channels, added_at, rel_path)
      VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, 48000, 1, ?, ?)`, `${id}-${i + 1}`, id, tenant, i + 1, `ino-${id}-${i + 1}`, f.seconds, f.size, f.mime ?? 'audio/ogg; codecs=opus', f.format ?? 'ogg', f.codec ?? 'opus', clock, f.name);
    await s.sql('INSERT INTO chapters (library_item_id, chapter_index, title, start_seconds, end_seconds) VALUES (?, ?, ?, ?, ?)', id, i, `Part ${i + 1}`, at, at + f.seconds);
    at += f.seconds;
  }
}
