// A local Rhapsode with Opus books whose MP4 views are ready, for work on the
// app. Made-up audio, made-up account, nothing leaves this Mac.
//
//   npx tsx scripts/opus-mp4/local.ts [--minutes 20] [--file book.opus ...] [--port 13510] [--keep <folder>]
//
// Runs until Ctrl-C. --file adds a book of your own files (several make one
// book of several files). --keep reuses a folder instead of a temporary one.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { indexOf, OggWriter, samplesOf } from './fixtures';
import { addBook, addFolder, addLibrary, freePorts, Rhapsode, Storage, type FileRow } from './harness';

const { values: o } = parseArgs({ options: { minutes: { type: 'string', default: '20' }, file: { type: 'string', multiple: true }, port: { type: 'string' }, keep: { type: 'string' } } });
const dir = o.keep ? path.resolve(o.keep) : fs.mkdtempSync(path.join(os.tmpdir(), 'opus-mp4-'));
const media = path.join(dir, 'media'), PASSWORD = 'made-up-password';
fs.mkdirSync(media, { recursive: true });
const [free, storagePort] = await freePorts(2) as [number, number];
const port = o.port ? Number(o.port) : free;
const storage = new Storage(media, storagePort), s = new Rhapsode(port, null, path.join(dir, 'state'));
const cleanUp = async () => { await s.stop(); storage.close(); if (!o.keep) fs.rmSync(dir, { recursive: true, force: true }); };

// Every second is a tone of its own (the second within the minute sets the
// pitch, a tick starts each), so a wrong place can be heard and measured.
function clock(name: string, seconds: number): void {
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `aevalsrc='0.3*sin(2*PI*(300+20*mod(floor(t),60))*t)*(0.4+0.6*exp(-8*mod(t,1)))':s=48000:d=${seconds}`,
    '-c:a', 'libopus', '-b:a', '32k', '-ac', '1', path.join(media, name)]);
}
// The same packets on pages of 5 segments, so that many run over a page end.
function repage(from: string, to: string): void {
  const b = new Uint8Array(fs.readFileSync(path.join(media, from))), out: Uint8Array[] = [], w = new OggWriter((p) => out.push(p.slice()));
  let packet: Uint8Array[] = [], n = 0, last = 0;
  for (let at = 0; at < b.length;) {
    const segs = b[at + 26]!;
    let q = at + 27 + segs;
    last = Number(new DataView(b.buffer).getBigInt64(at + 6, true));
    for (let i = 0; i < segs; i++) {
      const k = b[at + 27 + i]!;
      packet.push(b.subarray(q, q + k)); q += k;
      if (k === 255) continue;
      const p = new Uint8Array(Buffer.concat(packet));
      packet = [];
      w.packet(p, n < 2 ? 0 : samplesOf(p[0]!, p[1] ?? 0));
      if (++n <= 2) { w.flush(0, false, 0); if (n === 2) w.maxSegs = 5; }
    }
    at = q;
  }
  w.flush(4, false, last);
  fs.writeFileSync(path.join(media, to), Buffer.concat(out));
}
const row = (name: string): FileRow => { const b = new Uint8Array(fs.readFileSync(path.join(media, name))); return { name, size: b.length, seconds: indexOf(b).meta.seconds }; };

try {
  await storage.listen();
  s.migrate();
  await s.start();
  if (!(await s.sql('SELECT 1 FROM users')).length) {
    await (await fetch(s.base + '/init', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ newRoot: { username: 'ada', password: PASSWORD } }) })).text();
    const T = (await s.sql('SELECT tenant_id AS t FROM tenant_members'))[0].t as string;
    await addLibrary(s, T, 'Books');
    await addFolder(s, T, 'Books', 'folder', 'webdav', `http://127.0.0.1:${storagePort}`);
    clock('clock.opus', Number(o.minutes) * 60);
    repage('clock.opus', 'split.opus');
    for (const n of [1, 2, 3]) clock(`part-${n}.opus`, 60 * n);
    await addBook(s, T, 'Books', 'folder', 'clock', 'Clock', [row('clock.opus')]);
    await addBook(s, T, 'Books', 'folder', 'split', 'Clock, packets split over pages', [row('split.opus')]);
    await addBook(s, T, 'Books', 'folder', 'parts', 'Clock in three files', [1, 2, 3].map((n) => row(`part-${n}.opus`)));
    if (o.file) {
      const names = o.file.map((f, i) => { const name = `own-${i + 1}.opus`; fs.copyFileSync(f, path.join(media, name)); return name; });
      await addBook(s, T, 'Books', 'folder', 'own', 'Own files', names.map(row));
    }
  } else {
    // A kept folder: the storage may be on another port this time.
    await s.sql("UPDATE library_folders SET config_json = json_set(config_json, '$.baseUrl', ?)", `http://127.0.0.1:${storagePort}/dav/`);
  }
  for (;;) { const lines = await s.tick(); if (!lines.length) break; console.log(lines.join('\n')); }
  console.log(`
Rhapsode is at ${s.base}   user: ada   password: ${PASSWORD}
Books: clock, split, parts${o.file ? ', own' : ''}

A rebuild under a listener. First, before opening the book, give its view another version:
  curl -s ${s.base}/__test/age -d '{"audioFileId":"clock-1","version":"aaaaaaaaaaaaaaaa"}'
then, while it plays, rebuild it (the old address answers 404 from then on):
  curl -s ${s.base}/__test/tick -d '{}'
Take a book's view away for good:
  curl -s ${s.base}/__test/sql -d '[{"sql":"UPDATE mp4_views SET state = \\"refused\\", version = NULL WHERE audio_file_id = \\"clock-1\\""}]'
and have it built again:
  curl -s ${s.base}/__test/sql -d '[{"sql":"DELETE FROM mp4_views WHERE audio_file_id = \\"clock-1\\""}]' && curl -s ${s.base}/__test/tick -d '{}'

Ctrl-C stops it${o.keep ? '' : ' and deletes everything'}.`);
  await new Promise<void>((done) => { for (const x of ['SIGINT', 'SIGTERM'] as const) process.once(x, () => done()); });
} finally {
  await cleanUp();
}
process.exit(0);
