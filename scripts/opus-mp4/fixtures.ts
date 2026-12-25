// Ogg Opus files made up for the tests: right in every header, noise inside.
// Written as pages directly, so a 28-hour file takes seconds and no encoder.
import fs from 'node:fs';
import { OpusIndexer, Mover, planRead, type Limits, type Mp4Index } from '../../src/lib/opus-mp4';

// Opus TOC bytes (mono, one frame): configuration × 8.
export const MS20 = 31 << 3, MS10 = 30 << 3, MS5 = 29 << 3, MS60 = 11 << 3;
const FRAME = [480, 960, 1920, 2880, 480, 960, 1920, 2880, 480, 960, 1920, 2880, 480, 960, 480, 960,
  120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960, 120, 240, 480, 960];
export const samplesOf = (toc: number, second: number) => FRAME[toc >> 3]! * ((toc & 3) === 0 ? 1 : (toc & 3) < 3 ? 2 : second & 63);

export function rng(seed: number): () => number { // 0..2^32-1, the same every run
  let x = seed >>> 0 || 1;
  return () => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x; };
}

const CRC = new Uint32Array(256);
for (let i = 0; i < 256; i++) { let r = i << 24; for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; CRC[i] = r >>> 0; }
function crc(b: Uint8Array, n: number): number {
  let c = 0;
  for (let i = 0; i < n; i++) c = ((c << 8) ^ CRC[((c >>> 24) ^ b[i]!) & 255]!) >>> 0;
  return c;
}

// `sink` gets each page as a view of a buffer that is used again.
export class OggWriter {
  private page = new Uint8Array(27 + 255 + 255 * 255);
  private body = new Uint8Array(255 * 255);
  private laces = new Uint8Array(255);
  private segs = 0;
  private bytes = 0;
  private seq = 0;
  private granule = -1;
  private continued = false;
  private bos = true;
  total = 0;
  bytesOut = 0;
  constructor(private sink: (b: Uint8Array) => void, public maxSegs = 255, private serial = 4242, private withCrc = true) {}

  packet(p: Uint8Array, samples: number): void {
    let o = 0;
    for (;;) {
      if (this.segs === this.maxSegs) this.flush(0, o > 0);
      const k = Math.min(255, p.length - o);
      this.laces[this.segs++] = k;
      this.body.set(p.subarray(o, o + k), this.bytes);
      this.bytes += k; o += k;
      if (k < 255) break;
    }
    this.total += samples;
    this.granule = this.total;
  }
  // `granule` replaces the honest one.
  flush(flags = 0, open = false, granule: number | null = null): void {
    const g = granule ?? this.granule, n = this.segs, h = this.page;
    h.fill(0, 0, 27);
    h.set([0x4f, 0x67, 0x67, 0x53, 0, (this.continued ? 1 : 0) | (this.bos ? 2 : 0) | flags]);
    const v = new DataView(h.buffer);
    v.setBigInt64(6, BigInt(g), true); v.setUint32(14, this.serial, true); v.setUint32(18, this.seq++, true);
    h[26] = n; h.set(this.laces.subarray(0, n), 27); h.set(this.body.subarray(0, this.bytes), 27 + n);
    const len = 27 + n + this.bytes;
    if (this.withCrc) v.setUint32(22, crc(h, len), true);
    this.bytesOut += len;
    this.sink(h.subarray(0, len));
    this.segs = 0; this.bytes = 0; this.granule = -1; this.continued = open; this.bos = false;
  }
}

export type HeadOptions = { family?: number; channels?: number; version?: number; preSkip?: number; tagBytes?: number; vorbis?: boolean; audioWithTags?: boolean };
export function writeHeaders(w: OggWriter, o: HeadOptions = {}): void {
  const head = new Uint8Array(19 + (o.family ? 2 + (o.channels ?? 1) : 0)), v = new DataView(head.buffer);
  head.set(Buffer.from(o.vorbis ? '\x01vorbis\0' : 'OpusHead'));
  head[8] = o.version ?? 1; head[9] = o.channels ?? 1;
  v.setUint16(10, o.preSkip ?? 312, true); v.setUint32(12, 48000, true); head[18] = o.family ?? 0;
  if (o.family) { head[19] = 1; }
  const segs = w.maxSegs; w.maxSegs = 255;
  w.packet(head, 0); w.flush(0, false, 0);
  const n = Math.max(16, o.tagBytes ?? 60), tags = new Uint8Array(n);
  // One comment that fills the packet: "OpusTags", empty vendor, count 1.
  tags.set(Buffer.from('OpusTags'));
  const t = new DataView(tags.buffer);
  if (n >= 24) { t.setUint32(12, 1, true); t.setUint32(16, n - 20, true); tags.fill(0x41, 20); tags.set(Buffer.from('X='), 20); }
  w.packet(tags, 0);
  if (!o.audioWithTags) w.flush(0, false, 0);
  w.maxSegs = segs;
}

export type Spec = HeadOptions & {
  packets: number;
  size: (i: number, r: () => number) => number;
  toc?: (i: number, r: () => number) => number | [number, number]; // TOC byte, or TOC and the code 3 count
  maxSegs?: number;
  packetsPerPage?: number;
  emptyEvery?: number; // an empty page after every n packets that end a page
  trim?: number;       // samples cut off the end
  noEos?: boolean;
  shift?: number;      // every granule this much later, as in a cut from a live stream
  jumpAt?: number;     // samples missing from this packet on
  serial?: number;
  withCrc?: boolean;
  seed?: number;
};

const POOL = new Uint8Array(1 << 20);
{ const r = rng(99); for (let i = 0; i < POOL.length; i++) POOL[i] = r() >>> 11; }

export function write(spec: Spec, sink: (b: Uint8Array) => void): { bytes: number; samples: number } {
  const w = new OggWriter(sink, spec.maxSegs ?? 255, spec.serial ?? 4242, spec.withCrc ?? true), r = rng(spec.seed ?? 7);
  writeHeaders(w, spec);
  w.total = spec.shift ?? 0;
  const p = new Uint8Array(80_000);
  for (let i = 0; i < spec.packets; i++) {
    const n = spec.size(i, r), t = spec.toc?.(i, r) ?? MS20, [toc, second] = typeof t === 'number' ? [t, 0] : t;
    const at = r() % (POOL.length - n);
    p.set(POOL.subarray(at, at + n));
    p[0] = toc;
    if ((toc & 3) === 3 && n > 1) p[1] = second;
    if (spec.jumpAt === i) w.total += 4800;
    w.packet(p.subarray(0, n), samplesOf(toc, second));
    if (spec.packetsPerPage && (i + 1) % spec.packetsPerPage === 0 && i < spec.packets - 1) w.flush();
    if (spec.emptyEvery && (i + 1) % spec.emptyEvery === 0 && i < spec.packets - 1) { w.flush(); w.flush(); }
  }
  w.flush(spec.noEos ? 0 : 4, false, w.total - (spec.trim ?? 0));
  return { bytes: w.bytesOut, samples: w.total - (spec.trim ?? 0) };
}

export function make(spec: Spec): Uint8Array {
  const parts: Uint8Array[] = [];
  write(spec, (b) => parts.push(b.slice()));
  return new Uint8Array(Buffer.concat(parts));
}
export function makeFile(spec: Spec, path: string): { bytes: number; samples: number } {
  const fd = fs.openSync(path, 'w'), buf = new Uint8Array(4 << 20);
  let n = 0;
  const out = write(spec, (b) => { if (n + b.length > buf.length) { fs.writeSync(fd, buf, 0, n); n = 0; } buf.set(b, n); n += b.length; });
  fs.writeSync(fd, buf, 0, n); fs.closeSync(fd);
  return out;
}

// The shapes a file can have that matter to the index (test 1 of the design).
export const SHAPES: Record<string, Spec> = {
  'ordinary pages': { packets: 6000, size: (_, r) => 40 + r() % 400 },
  '17 segments a page': { packets: 5000, size: (_, r) => 100 + r() % 900, maxSegs: 17 },
  'packets of 255, 510 and 765 bytes': { packets: 3000, size: (i) => [255, 510, 765, 254, 256][i % 5]!, maxSegs: 13 },
  '1 to 3 byte packets': { packets: 20_000, size: (_, r) => 1 + r() % 3 },
  'one packet a page': { packets: 2000, size: (_, r) => 50 + r() % 700, packetsPerPage: 1 },
  'tags over hundreds of pages': { packets: 500, size: (_, r) => 80 + r() % 100, tagBytes: 14_000_000 },
  'tags ending on a 255 boundary': { packets: 500, size: (_, r) => 80 + r() % 100, tagBytes: 255 * 40 },
  'tags filling a page exactly': { packets: 500, size: (_, r) => 80 + r() % 100, tagBytes: 255 * 255 },
  'empty pages': { packets: 3000, size: (_, r) => 60 + r() % 300, emptyEvery: 50 },
  'an end trim': { packets: 1000, size: (_, r) => 60 + r() % 300, trim: 555 },
  'no end-of-stream flag': { packets: 1000, size: (_, r) => 60 + r() % 300, noEos: true },
  'packets up to 60,000 bytes': { packets: 150, size: (_, r) => 1 + r() % 60_000 },
  'one packet size throughout': { packets: 4000, size: () => 160, maxSegs: 100 },
  'mixed packet lengths': {
    packets: 6000, size: (_, r) => 60 + r() % 300, maxSegs: 40,
    toc: (i, r) => (i % 700 < 500 ? MS20 : [MS10, MS5, MS60, MS20 | 1, [MS20 | 3, 1 + r() % 6] as [number, number]][r() % 5]!),
  },
  'a single page': { packets: 20, size: () => 90 },
};

// The worst file that is still allowed, for memory: every limit nearly reached
// at once. The two-segment packets (0 and 16 of each 31) land so that every
// page ends inside one, and the one at 20 makes every second chunk a packet
// shorter, so that no table gets to be small.
export const WORST: Spec = {
  packets: 5_999_984, maxSegs: 17, withCrc: false,
  size: (i, r) => { const k = i < 16 ? 1 : (i - 16) % 31; return k === 0 || k === 16 || k === 20 ? 256 + r() % 40 : 1 + r() % 60; },
  toc: (i) => (i < 499_990 && i % 2 ? MS10 : MS20),
};

export function indexOf(b: Uint8Array, limits?: Limits, step = 1 << 20): Mp4Index {
  const x = new OpusIndexer(b.length, limits), buf = new Uint8Array(step + 65_536);
  for (let at = 0, keep = 0; at < b.length;) {
    const n = Math.min(step, b.length - at);
    buf.set(b.subarray(at, at + n), keep); at += n;
    keep = x.feed(buf.subarray(0, keep + n));
  }
  return x.finish();
}

// The whole view, as the server should send it.
export function wholeView(b: Uint8Array, x: Mp4Index): Uint8Array {
  const tail = b.subarray(x.meta.audioStart), moves = new Float64Array(x.moves.slice().buffer);
  const plan = planRead(moves, 0, tail.length - 1);
  return new Uint8Array(Buffer.concat([x.prefix, ...new Mover(moves, plan, 0, tail.length - 1).push(tail)]));
}

let failures = 0;
export function check(name: string, ok: boolean, more = ''): void {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${more ? '  ' + more : ''}`);
}
export function verdict(): void {
  console.log(failures ? `\n${failures} FAILED` : '\nall passed');
  process.exitCode = failures ? 1 : 0;
}
