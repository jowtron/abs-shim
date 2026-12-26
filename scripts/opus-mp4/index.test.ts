// The MP4 index of an Ogg Opus file, by itself: no server. Tests 1, 2, 4, 6
// and the ffprobe half of 7 in docs/OPUS_MP4.md.
//
//   npx tsx scripts/opus-mp4/index.test.ts
//
// Needs ffmpeg, and the spike it was ported from (SPIKE=<path to opus-mp4.mjs>
// when pholia-ios is somewhere else).
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { LIMITS, OpusIndexer, Refused, type Limits } from '../../src/lib/opus-mp4';
import { check, indexOf, make, makeFile, MS10, MS20, MS60, OggWriter, SHAPES, verdict, wholeView, WORST, write, writeHeaders, type Spec } from './fixtures';

const SPIKE = process.env['SPIKE'] ?? path.join(os.homedir(), 'Claude_Code/pholia/pholia-ios/Spikes/opus-mp4/opus-mp4.mjs');
if (process.argv[2] === 'memory') await memory(); else await main();

async function memory(): Promise<void> {
  const total = write(WORST, () => undefined).bytes;
  const buf = new Uint8Array((1 << 20) + 65_536), indexer = new OpusIndexer(total);
  let n = 0;
  globalThis.gc!();
  const use = () => { const m = process.memoryUsage(); return m.arrayBuffers + m.heapUsed; };
  const base = use() - buf.length;
  let peak = 0;
  const t0 = performance.now();
  write(WORST, (b) => {
    if (n + b.length > buf.length) { n = indexer.feed(buf.subarray(0, n)); peak = Math.max(peak, use()); }
    buf.set(b, n); n += b.length;
  });
  indexer.feed(buf.subarray(0, n));
  const before = use(), x = indexer.finish();
  // Nothing can look while finish() runs, so assume it freed nothing.
  peak = Math.max(peak, before + x.data.length, use());
  console.log(JSON.stringify({ peakMB: (peak - base) / 2 ** 20, dataMB: x.data.length / 2 ** 20, fileMB: total / 1e6, packets: x.packets, pages: x.pages, moves: x.meta.moves, ms: performance.now() - t0 }));
}

async function main(): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'opus-mp4-'));
  try {
    const spike = await import(SPIKE);
    const spikeIndex = (b: Uint8Array) => {
      const s = new spike.PageScanner(0, b.length, false);
      s.push(b);
      return spike.buildIndex([s.result()], b.subarray(0, 65536), b.length, { stz2: true });
    };
    const same = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;
    const bytes = (f: Float64Array) => new Uint8Array(f.buffer, f.byteOffset, f.byteLength);

    for (const [name, spec] of Object.entries(SHAPES)) {
      const b = make(spec), x = indexOf(b), y = spikeIndex(b);
      check(`1 same index as the spike: ${name}`, same(x.prefix, y.prefix) && same(x.moves, bytes(y.moves)) && x.meta.seconds === y.meta.seconds,
        `${x.packets} packets, ${x.pages} pages, ${x.meta.moves} split`);
      check(`1 the same in small reads: ${name}`, same(indexOf(b, LIMITS, 7919).data, x.data));

      const o = path.join(dir, 'o.opus'), v = path.join(dir, 'v.m4a');
      fs.writeFileSync(o, b); fs.writeFileSync(v, wholeView(b, x));
      const out = (n: string) => path.join(dir, n);
      const copy = (i: string, f: string, to: string) => ['-map', `${i}:a`, '-c', 'copy', '-f', f, out(to)];
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', o, '-i', v, ...copy('0', 'data', 'o.data'), ...copy('1', 'data', 'v.data'),
        ...copy('0', 'framemd5', 'o.md5'), ...copy('1', 'framemd5', 'v.md5')], { stdio: ['ignore', 'ignore', 'ignore'] });
      const frames = (n: string) => fs.readFileSync(out(n), 'utf8').split('\n').filter((l) => l && l[0] !== '#').map((l) => l.split(',').slice(4).join());
      const A = fs.readFileSync(out('o.data')), B = fs.readFileSync(out('v.data')), fa = frames('o.md5'), fb = frames('v.md5');
      check(`2 same packets through ffmpeg: ${name}`, A.length > 0 && A.equals(B) && fa.length === spec.packets && fa.join() === fb.join(), `${fa.length} of ${spec.packets}, ${fb.length} from the view`);
      const d = duration(v);
      check(`2 ffprobe's length: ${name}`, Math.abs(d - x.meta.seconds) < 0.001, `${d} s`);
    }

    refusals();

    const long = path.join(dir, 'long.opus');
    const made = makeFile({ packets: 28 * 60_000, toc: () => MS60, size: (_, r) => 3 + r() % 12 }, long);
    const b = new Uint8Array(fs.readFileSync(long)), x = indexOf(b), y = spikeIndex(b);
    check('7 28 hours: same index as the spike', same(x.prefix, y.prefix) && same(x.moves, bytes(y.moves)));
    const v = path.join(dir, 'long.m4a');
    fs.writeFileSync(v, wholeView(b, x));
    const d = duration(v);
    check('7 28 hours: ffprobe reads the right length', Math.abs(d - (made.samples - 312) / 48000) < 0.001 && Math.abs(d - x.meta.seconds) < 0.001, `${d} s`);
    const mvhd = Buffer.from(x.prefix).indexOf('mvhd');
    check('7 28 hours: the times are 64-bit', x.prefix[mvhd + 4] === 1);

    const r = spawnSync(process.execPath, ['--expose-gc', ...process.execArgv, fileURLToPath(import.meta.url), 'memory'], { encoding: 'utf8' });
    const m = r.status === 0 ? JSON.parse(r.stdout) as Record<string, number> : null;
    check('6 memory at the limits stays under 64 MB', !!m && m['peakMB']! < 64, r.stdout.trim() || r.stderr.slice(-500));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  verdict();
}

function duration(f: string): number {
  return Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f], { encoding: 'utf8' }));
}

function refusals(): void {
  const plain: Spec = { packets: 800, size: (_, r) => 60 + r() % 300, maxSegs: 60 };
  const expect = (name: string, reason: RegExp, b: Uint8Array | (() => unknown), limits?: Limits) => {
    let got = 'an index';
    try { if (typeof b === 'function') b(); else indexOf(b, limits); } catch (e) { got = e instanceof Refused ? e.message : 'NOT A REFUSAL: ' + String(e); }
    check(`4 refused: ${name}`, reason.test(got), got);
  };
  const join = (...p: Uint8Array[]) => new Uint8Array(Buffer.concat(p));
  // Pages by hand, for what no honest writer makes.
  const byHand = (f: (w: OggWriter, p: (n: number, toc?: number) => Uint8Array) => void) => {
    const parts: Uint8Array[] = [], w = new OggWriter((b) => parts.push(b.slice()));
    writeHeaders(w);
    f(w, (n, toc = MS20) => { const p = new Uint8Array(n); if (n) p[0] = toc; return p; });
    return join(...parts);
  };
  const good = make(plain);
  const pageStarts: number[] = [];
  for (let o = 0; o < good.length;) { pageStarts.push(o); const n = good[o + 26]!; let k = 27 + n; for (let i = 0; i < n; i++) k += good[o + 27 + i]!; o += k; }

  expect('a 70,000-byte packet in two pages', /packet of 70000 bytes/, byHand((w, p) => { w.packet(p(100), 960); w.packet(p(70_000), 960); w.flush(4); }));
  expect('a packet of 61,441 bytes', /packet of 61441 bytes/, byHand((w, p) => { w.packet(p(61_441), 960); w.flush(4); }));
  expect('a first granule 100 s in', /first granule/, make({ ...plain, shift: 4_800_000 }));
  expect('a last granule beyond the packets', /beyond the packets/, make({ ...plain, trim: -4800 }));
  expect('a hole', /holes/, make({ ...plain, jumpAt: 400 }));
  expect('two streams chained', /more than one stream/, join(make({ ...plain, noEos: true }), make({ ...plain, serial: 77 })));
  expect('two streams chained, one serial number', /more than one stream|after the end/, join(good, good));
  expect('pages after the end', /after the end/, join(good, good.subarray(pageStarts[5]!, pageStarts[6]!)));
  expect('junk before the first page', /no page at 0/, join(new Uint8Array(100), good));
  expect('junk between pages', /no page at/, join(good.subarray(0, pageStarts[4]!), new Uint8Array(33), good.subarray(pageStarts[4]!)));
  expect('cut inside a page', /ends inside a page/, good.subarray(0, pageStarts.at(-1)! + 200));
  expect('cut inside a page header', /ends inside a page/, good.subarray(0, pageStarts.at(-1)! + 9));
  expect('cut inside a packet', /ends inside a packet/, byHand((w, p) => { w.packet(p(100), 960); w.maxSegs = 3; w.packet(p(700), 960); }));
  expect('a packet over three pages', /over three pages/, byHand((w, p) => { w.maxSegs = 2; w.packet(p(1500), 960); w.flush(4); }));
  expect('a zero-length packet', /not valid Opus audio/, byHand((w, p) => { w.packet(p(0), 0); w.flush(4); }));
  expect('a code 3 packet of one byte', /not valid Opus audio/, byHand((w, p) => { w.packet(p(1, MS20 | 3), 0); w.flush(4); }));
  expect('a packet over 120 ms', /not valid Opus audio/, byHand((w, p) => { const x = p(9, MS20 | 3); x[1] = 7; w.packet(x, 6720); w.flush(4); }));
  expect('channel mapping family 1', /mapping family 1/, make({ ...plain, family: 1, channels: 6 }));
  expect('OpusHead version 2', /version 2/, make({ ...plain, version: 2 }));
  expect('Vorbis', /not Opus/, make({ ...plain, vorbis: true }));
  expect('audio on the tags page', /fresh page/, make({ ...plain, audioWithTags: true }));
  expect('nothing to play', /nothing to play/, make({ ...plain, packets: 1, preSkip: 2000 }));
  expect('headers only', /no audio pages|nothing to play/, good.subarray(0, pageStarts[2]!));
  {
    // A page that says it goes on with a packet although none is open, and the reverse.
    const flip = (from: number, want: boolean) => {
      const b = make({ ...plain, size: (_, r) => 60 + r() % 700, maxSegs: 9 });
      let seen = 0;
      for (let o = 0; o < b.length;) {
        const n = b[o + 26]!; let k = 27 + n; for (let i = 0; i < n; i++) k += b[o + 27 + i]!;
        if (++seen > from && !!(b[o + 5]! & 1) === want) { b[o + 5]! ^= 1; return b; }
        o += k;
      }
      throw new Error('no such page');
    };
    expect('a continued page with no open packet', /was not open/, flip(5, false));
    expect('an open packet that never goes on', /cut short/, flip(5, true));
  }

  // The scan has to stop at a limit, not after reading the rest.
  const limited = (name: string, reason: RegExp, limits: Partial<Limits>, spec: Spec, atMost: (x: OpusIndexer) => boolean) => {
    const b = make(spec), x = new OpusIndexer(b.length, { ...LIMITS, ...limits });
    expect(name, reason, () => { for (let at = 0, keep = new Uint8Array(0); at < b.length; at += 4096) { const c = new Uint8Array(join(keep, b.subarray(at, at + 4096))); keep = c.slice(0, x.feed(c)); } x.finish(); });
    check(`4 the scan stopped there: ${name}`, atMost(x), `${x.packets} packets, ${x.pages} pages`);
  };
  limited('over the packet limit', /limit of 500 packets/, { packets: 500 }, plain, (x) => x.packets === 501);
  limited('over the page limit', /limit of 10 pages/, { pages: 10 }, plain, (x) => x.pages === 11);
  limited('over the packet length changes', /limit of 100 changes/, { durationRuns: 100 }, { ...plain, toc: (i) => (i % 2 ? MS10 : MS20) }, (x) => x.packets <= 103);
  expect('over the file size', /file size limit/, () => new OpusIndexer(0xf0000000));
  for (const [k, n] of Object.entries({ packets: 6_000_000, pages: 400_000, fileBytes: 0xf0000000 })) check(`4 the limit on ${k}`, LIMITS[k as keyof Limits] === n);
}
