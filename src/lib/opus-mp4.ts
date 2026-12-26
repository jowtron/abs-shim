// An Ogg Opus file seen as an MP4, without changing or copying the file
// (docs/OPUS_MP4.md). This module is the arithmetic only: it reads the pages
// once and writes the MP4 index, and it maps ranges. No network, no database.
//
// Virtual file: [ftyp][moov][mdat header] + the original from its first audio
// page to its end. So original offset = virtual offset - prefixLen +
// audioStart everywhere: one Range in, one Range of the original out. Page
// headers stay in mdat as bytes no sample points at (one MP4 chunk per Ogg
// page). A packet that runs over a page end is the one thing an MP4 sample
// can't describe, since a sample must be contiguous: there the bytes
// [page header][rest of packet] are served swapped. Same length, so the
// constant offset survives. `moves` lists those places.
//
// Ported from the spike (pholia-ios/Spikes/opus-mp4/opus-mp4.mjs), which stays
// the reference: scripts/opus-mp4/index.test.ts compares the two byte for
// byte. The spike kept every page's lacing and built the tables afterwards;
// here the tables grow while the pages go by, because a file at the packet
// limit has to be indexed inside the 128 MB the whole isolate shares.

// Bump when the index this code writes changes. Views made by older code keep
// being served until each is rebuilt.
export const INDEX_VERSION = 1;

// The file itself can't be served as MP4: trying again won't help. Anything
// else that goes wrong during a build is the storage's or the network's doing.
export class Refused extends Error {}

export type Limits = { packets: number; pages: number; fileBytes: number; durationRuns: number; packetBytes: number };
export const LIMITS: Limits = {
  packets: 6_000_000,      // 33 hours at the usual 20 ms a packet
  pages: 400_000,
  fileBytes: 0xf0000000,   // chunk offsets are 32-bit; leaves room for the prefix
  // One table entry per change of packet length. Real encoders use one length
  // throughout; a file that alternates would cost 8 bytes a packet.
  durationRuns: 500_000,
  packetBytes: 61_440,     // RFC 7845's own limit; the size table is 16-bit
};

export type IndexMeta = { prefixLen: number; audioStart: number; size: number; moves: number; seconds: number };
export type Mp4Index = {
  // The prefix followed by the moves (little-endian Float64 triples), in one
  // buffer so that naming it (a hash of exactly this) needs no second copy.
  data: Uint8Array;
  prefix: Uint8Array;
  moves: Uint8Array;
  meta: IndexMeta;
  packets: number;
  pages: number;
};

const FRAME = [ // TOC config → frame length in 2.5 ms units
  4, 8, 16, 24, 4, 8, 16, 24, 4, 8, 16, 24, 4, 8, 4, 8, 1, 2, 4, 8, 1, 2, 4, 8, 1, 2, 4, 8, 1, 2, 4, 8];
const UNIT = 120; // samples at 48 kHz in 2.5 ms
const PRE_ROLL = 3840; // 80 ms, as RFC 7845 asks after a seek

export const MAX_PAGE = 27 + 255 + 255 * 255;

// Samples in a packet, from its first two bytes; 0 = not valid Opus audio.
function packetSamples(b: Uint8Array, at: number, len: number): number {
  if (len === 0) return 0;
  const toc = b[at]!, code = toc & 3;
  const frames = code === 0 ? 1 : code < 3 ? 2 : len > 1 ? b[at + 1]! & 63 : 0;
  const d = frames * FRAME[toc >> 3]!;
  return d > 48 ? 0 : d * UNIT; // over 120 ms
}

// A growing table that never copies itself: doubling an array holds the old
// and the new one at once, which is what the memory limit can't afford.
const BLOCK = 1 << 15;
class Table {
  private blocks: Array<Uint32Array | null> = [];
  n = 0;
  push(v: number): void {
    const at = this.n % BLOCK;
    if (at === 0) this.blocks.push(new Uint32Array(BLOCK));
    this.blocks[this.blocks.length - 1]![at] = v;
    this.n++;
  }
  // Hands each value over once and lets go of each block as it is done.
  drain(fn: (v: number, i: number) => void): void {
    for (let i = 0; i < this.n; i++) {
      const at = i % BLOCK, k = (i - at) / BLOCK;
      fn(this.blocks[k]![at]!, i);
      if (at === BLOCK - 1) this.blocks[k] = null;
    }
    this.blocks = [];
  }
}
// Packet sizes, already as the big-endian bytes the MP4 table wants.
class SizeTable {
  private blocks: Array<Uint8Array | null> = [];
  n = 0;
  push(v: number): void {
    const at = (this.n % BLOCK) * 2;
    if (at === 0) this.blocks.push(new Uint8Array(BLOCK * 2));
    const b = this.blocks[this.blocks.length - 1]!;
    b[at] = v >> 8; b[at + 1] = v;
    this.n++;
  }
  drainInto(out: Uint8Array, at: number): void {
    const bytes = this.n * 2;
    for (let k = 0; k < this.blocks.length; k++) {
      const from = k * BLOCK * 2;
      out.set(this.blocks[k]!.subarray(0, Math.min(BLOCK * 2, bytes - from)), at + from);
      this.blocks[k] = null;
    }
    this.blocks = [];
  }
}

// MP4 boxes stay lists of parts until the end, so the big tables are written
// once, straight into the finished prefix.
type Part = number[] | Uint8Array | { length: number; parts: Part[] } | { length: number; write: (out: Uint8Array, at: number) => void };
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
const u64 = (n: number): number[] => [...u32(Math.floor(n / 4294967296)), ...u32(n >>> 0)];
const str = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));
const zeros = (n: number): Uint8Array => new Uint8Array(n);
const box = (type: string, ...parts: Part[]) => {
  let n = 8;
  for (const p of parts) n += p.length;
  return { length: n, parts: [[...u32(n), ...str(type)], ...parts] as Part[] };
};
function writePart(p: Part, out: Uint8Array, at: number): number {
  if ('parts' in p) { for (const q of p.parts) at = writePart(q, out, at); return at; }
  if ('write' in p) p.write(out, at);
  else out.set(p, at);
  return at + p.length;
}

// Feed it the file from its first byte. Refusals are thrown as soon as a page
// shows one, so a file over a limit never gets to fill the tables.
export class OpusIndexer {
  pos = 0; // file offset of the first byte not used yet: where a broken read is taken up again
  packets = 0;
  pages = 0;

  private serial = 0;
  private ended = false;
  private headerPackets = 0;
  private channels = 0;
  private preSkip = 0;
  private inputRate = 0;
  private gain = 0;
  private audioStart = -1;

  private sizes = new SizeTable();
  private firstSize = 0;
  private oneSize = true;
  private chunkAt = new Table();               // chunk offsets, relative to audioStart
  private chunkRuns = new Table();             // [first chunk, packets per chunk] ×n
  private durRuns = new Table();               // [packets, samples each] ×n
  private runCount = 0;
  private runDur = 0;
  private moveAt = new Table();                // where each swap starts, relative to audioStart
  private moveLen = new Table();               // page header bytes << 16 | packet bytes

  private open = 0;                            // bytes so far of a packet that runs on
  private openDur = 0;
  private inChunk = 0;
  private lastPerChunk = -1;
  private chunks = 0;
  private total = 0;                           // samples in all packets so far
  private lastGranule = -1;
  private disagrees: string | null = null;     // a granule that is only allowed on the last page

  constructor(private readonly fileSize: number, private readonly limits: Limits = LIMITS) {
    if (fileSize >= limits.fileBytes) throw new Refused('over the file size limit');
  }

  // `b` holds the bytes from `pos` on. Uses the whole pages in it and moves
  // the rest to the front of the buffer; returns how many bytes that is.
  feed(b: Uint8Array): number {
    let o = 0;
    while (this.pos + o < this.fileSize) {
      if (o + 27 > b.length) break;
      if (b[o] !== 0x4f || b[o + 1] !== 0x67 || b[o + 2] !== 0x67 || b[o + 3] !== 0x53 || b[o + 4] !== 0) {
        throw new Refused(`no page at ${this.pos + o}`);
      }
      const n = b[o + 26]!;
      if (o + 27 + n > b.length) break;
      let body = 0;
      for (let i = 0; i < n; i++) body += b[o + 27 + i]!;
      const end = o + 27 + n + body;
      if (end > b.length) break;
      this.page(b, o, n, end);
      o = end;
    }
    this.pos += o;
    if (o) b.copyWithin(0, o);
    return b.length - o;
  }

  private page(b: Uint8Array, o: number, n: number, end: number): void {
    if (++this.pages > this.limits.pages) throw new Refused(`over the limit of ${this.limits.pages} pages`);
    const dv = new DataView(b.buffer, b.byteOffset + o, 27);
    const flags = b[o + 5]!, serial = dv.getUint32(14, true);
    if (this.pages === 1) this.serial = serial;
    else if (serial !== this.serial || flags & 2) throw new Refused('more than one stream (chained or multiplexed)');
    if (this.ended) throw new Refused('pages after the end of the stream');
    if (flags & 4) this.ended = true;
    if (this.headerPackets < 2) { this.headerPage(b, o, n, end); return; }
    if (this.disagrees) throw new Refused(this.disagrees);

    const hdr = 27 + n;
    let q = this.pos + o + hdr - this.audioStart; // place in the audio part
    let at = o + hdr;                             // the same place in the buffer
    let i = 0;
    if (this.open || flags & 1) {
      if (!this.open) throw new Refused('a page goes on with a packet that was not open');
      if (!(flags & 1)) throw new Refused('a packet is cut short at a page end');
      let more = 0, whole = false;
      for (; i < n && !whole; i++) { more += b[o + 27 + i]!; whole = b[o + 27 + i]! < 255; }
      if (!whole) throw new Refused('a packet over three pages');
      // The header moves behind the packet's rest: the packet is whole, and it
      // is the last sample of the page before's chunk.
      this.moveAt.push(q - hdr);
      this.moveLen.push((hdr << 16) | more);
      this.sample(this.open + more, this.openDur);
      this.open = 0;
      q += more; at += more;
    }
    this.closeChunk(); // the page before's, now that its last packet is in
    if (i < n) this.chunkAt.push(q);
    let size = 0, dur = 0, start = true;
    for (; i < n; i++) {
      const s = b[o + 27 + i]!;
      // A packet's first segment holds both bytes the length needs: it is 255
      // long or it is the whole packet.
      if (start) dur = packetSamples(b, at, s);
      size += s; at += s;
      start = s < 255;
      if (start) { this.sample(size, dur); size = 0; }
    }
    this.open = size;
    this.openDur = dur;

    const lo = dv.getUint32(6, true), hi = dv.getInt32(10, true);
    const granule = hi * 4294967296 + lo; // samples finished by the end of this page; -1 = none finish here
    if (granule < 0) return;
    if (granule !== this.total) {
      // Only the last page may disagree (the end trim), so this is judged when
      // another page follows.
      this.disagrees = this.lastGranule < 0
        ? "the first granule position is not the first page's own samples (cut from a live stream)"
        : 'granule positions and packet lengths disagree (holes in the recording)';
    }
    this.lastGranule = granule;
  }

  // Packets 0 and 1 are OpusHead and OpusTags; the tags run over many pages
  // when they hold a cover.
  private headerPage(b: Uint8Array, o: number, n: number, end: number): void {
    if (this.pages === 1) {
      const h = b.subarray(o + 27 + n, end);
      if (String.fromCharCode(...h.subarray(0, 8)) !== 'OpusHead' || h.length < 19) throw new Refused('not Opus');
      const v = new DataView(h.buffer, h.byteOffset, h.byteLength);
      if (h[8] !== 1) throw new Refused(`OpusHead version ${h[8]}`);
      this.channels = h[9]!;
      if (h[18] !== 0 || this.channels < 1 || this.channels > 2) throw new Refused(`channel mapping family ${h[18]}, ${this.channels} channels`);
      this.preSkip = v.getUint16(10, true);
      this.inputRate = v.getUint32(12, true);
      this.gain = v.getUint16(16, true);
    }
    for (let i = 0; i < n; i++) if (b[o + 27 + i]! < 255) this.headerPackets++;
    if (this.headerPackets < 2) return;
    if (this.headerPackets > 2 || b[o + 26 + n] === 255) throw new Refused('audio does not start on a fresh page after OpusTags');
    this.audioStart = this.pos + end;
  }

  private sample(bytes: number, samples: number): void {
    if (bytes === 0 || samples === 0) throw new Refused('a packet that is not valid Opus audio');
    if (bytes > this.limits.packetBytes) throw new Refused(`a packet of ${bytes} bytes, over the limit of ${this.limits.packetBytes}`);
    if (++this.packets > this.limits.packets) throw new Refused(`over the limit of ${this.limits.packets} packets`);
    if (this.packets === 1) this.firstSize = bytes;
    else if (bytes !== this.firstSize) this.oneSize = false;
    this.sizes.push(bytes);
    this.inChunk++;
    this.total += samples;
    if (samples === this.runDur) this.runCount++;
    else {
      this.closeDurationRun();
      this.runDur = samples;
      this.runCount = 1;
    }
  }
  private closeDurationRun(): void {
    if (!this.runCount) return;
    if (this.durRuns.n / 2 >= this.limits.durationRuns) throw new Refused(`over the limit of ${this.limits.durationRuns} changes of packet length`);
    this.durRuns.push(this.runCount);
    this.durRuns.push(this.runDur);
    this.runCount = 0;
  }
  private closeChunk(): void {
    if (!this.inChunk) return;
    this.chunks++;
    if (this.inChunk !== this.lastPerChunk) {
      this.chunkRuns.push(this.chunks);
      this.chunkRuns.push(this.inChunk);
      this.lastPerChunk = this.inChunk;
    }
    this.inChunk = 0;
  }

  // Call once every byte of the file has been fed.
  finish(): Mp4Index {
    if (this.pos !== this.fileSize) throw new Refused('the file ends inside a page');
    if (this.audioStart < 0) throw new Refused('no audio pages');
    if (this.open) throw new Refused('the file ends inside a packet');
    this.closeChunk();
    this.closeDurationRun();
    const N = this.packets, C = this.chunkAt.n, total = this.total;
    if (!N) throw new Refused('nothing to play');
    if (this.chunks !== C || this.sizes.n !== N) throw new Refused(`the index does not add up (${this.chunks} chunks of ${C}, ${this.sizes.n} packets of ${N})`);
    if (this.lastGranule < 0) throw new Refused('no granule position on any page');
    if (this.lastGranule > total) throw new Refused('the last granule position is beyond the packets');
    const play = this.lastGranule - this.preSkip; // what is heard: pre-skip off the front, end trim off the back
    if (play <= 0) throw new Refused('nothing to play');

    const long = total > 0xffffffff; // over 24.8 hours the times need 64 bits, which is a box version of its own
    const T = long ? u64 : u32, v = long ? 1 : 0;
    const tail = this.fileSize - this.audioStart;
    const pairs = (t: Table, each: (a: number, b: number) => number[]) => {
      const width = each(0, 0).length;
      return { length: (t.n / 2) * width * 4, write: (out: Uint8Array, at: number) => {
        const w = new DataView(out.buffer, out.byteOffset);
        let a = 0, p = at;
        t.drain((x, i) => { if (i % 2 === 0) a = x; else for (const y of each(a, x)) { w.setUint32(p, y); p += 4; } });
      } };
    };
    // 16-bit sizes, or none when every packet is the same size.
    const stsz = this.oneSize
      ? box('stsz', u32(0), u32(this.firstSize), u32(N))
      : box('stz2', u32(0), u32(16), u32(N), { length: N * 2, write: (out: Uint8Array, at: number) => this.sizes.drainInto(out, at) });
    const dOps = box('dOps', [0, this.channels], u16(this.preSkip), u32(this.inputRate), u16(this.gain), [0]);
    const stsd = box('stsd', u32(0), u32(1),
      box('Opus', [0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0], u16(this.channels), u16(16), u32(0), u16(48000), u16(0), dOps));
    let prefixLen = 0; // known once the boxes are laid out, before any is written
    const stco = box('stco', u32(0), u32(C), { length: C * 4, write: (out: Uint8Array, at: number) => {
      const w = new DataView(out.buffer, out.byteOffset);
      this.chunkAt.drain((x, i) => w.setUint32(at + i * 4, x + prefixLen));
    } });
    const roll = Math.max(1, Math.ceil(PRE_ROLL / Math.max(UNIT, Math.round(total / N))));
    const stbl = box('stbl', stsd,
      box('stts', u32(0), u32(this.durRuns.n / 2), pairs(this.durRuns, (a, b) => [a, b])),
      box('stsc', u32(0), u32(this.chunkRuns.n / 2), pairs(this.chunkRuns, (a, b) => [a, b, 1])),
      stsz, stco,
      box('sgpd', [1, 0, 0, 0], str('roll'), u32(2), u32(1), u16(65536 - roll)),
      box('sbgp', u32(0), str('roll'), u32(1), u32(N), u32(1)));
    const matrix = [...u32(65536), ...u32(0), ...u32(0), ...u32(0), ...u32(65536), ...u32(0), ...u32(0), ...u32(0), ...u32(0x40000000)];
    const mvhd = box('mvhd', [v, 0, 0, 0], T(0), T(0), u32(48000), T(play), u32(65536), u16(256), zeros(10), matrix, zeros(24), u32(2));
    const tkhd = box('tkhd', [v, 0, 0, 3], T(0), T(0), u32(1), u32(0), T(play), zeros(8), u16(0), u16(0), u16(256), u16(0), matrix, u32(0), u32(0));
    const elst = box('elst', [v, 0, 0, 0], u32(1), T(play), T(this.preSkip), u32(65536));
    const mdhd = box('mdhd', [v, 0, 0, 0], T(0), T(0), u32(48000), T(total), u16(0x55c4), u16(0));
    const hdlr = box('hdlr', u32(0), u32(0), str('soun'), zeros(12), str('Sound'), [0]);
    const minf = box('minf', box('smhd', u32(0), u32(0)), box('dinf', box('dref', u32(0), u32(1), box('url ', u32(1)))), stbl);
    const moov = box('moov', mvhd, box('trak', tkhd, box('edts', elst), box('mdia', mdhd, hdlr, minf)));
    const ftyp = box('ftyp', str('isom'), u32(512), str('isom'), str('iso2'), str('mp41'));
    prefixLen = ftyp.length + moov.length + 16;

    const M = this.moveAt.n;
    const data = new Uint8Array(prefixLen + M * 24);
    let at = writePart(ftyp, data, 0);
    at = writePart(moov, data, at);
    writePart([...u32(1), ...str('mdat'), ...u64(16 + tail)], data, at);
    const w = new DataView(data.buffer);
    this.moveAt.drain((x, i) => w.setFloat64(prefixLen + i * 24, x, true));
    this.moveLen.drain((x, i) => {
      w.setFloat64(prefixLen + i * 24 + 8, x >>> 16, true);
      w.setFloat64(prefixLen + i * 24 + 16, x & 0xffff, true);
    });
    return {
      data, prefix: data.subarray(0, prefixLen), moves: data.subarray(prefixLen),
      meta: { prefixLen, audioStart: this.audioStart, size: prefixLen + tail, moves: M, seconds: play / 48000 },
      packets: N, pages: this.pages,
    };
  }
}

// ─── Reading a range back ────────────────────────────────────────────────────
// Places here are relative to audioStart; `moves` is [start, page header
// bytes, packet bytes] ×n, in order.

export type ReadPlan = { from: number; to: number; lo: number; hi: number };

// What to read of the original (one range) for the virtual range a..b, and
// which swaps fall in it. A swap that is only partly inside widens the read
// by at most one page header and one packet piece.
export function planRead(moves: Float64Array, a: number, b: number): ReadPlan {
  const n = moves.length / 3;
  const start = (i: number) => moves[i * 3]!;
  const end = (i: number) => moves[i * 3]! + moves[i * 3 + 1]! + moves[i * 3 + 2]!;
  let lo = 0, hi = n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (end(m) <= a) lo = m + 1; else hi = m; }
  let p = lo, q = n;
  while (p < q) { const m = (p + q) >> 1; if (start(m) <= b) p = m + 1; else q = m; }
  return {
    from: lo < p ? Math.min(a, start(lo)) : a,
    to: p > lo ? Math.max(b, end(p - 1) - 1) : b,
    lo, hi: p,
  };
}

// Applies the swaps to a stream of original bytes that starts at plan.from,
// and hands on exactly a..b. Untouched stretches are views into the chunk
// given, so they must be written before its buffer is used again.
export class Mover {
  private i: number;
  private pos: number;
  private held: Uint8Array | null = null;
  private heldN = 0;
  constructor(
    private readonly moves: Float64Array, private readonly plan: ReadPlan,
    private readonly a: number, private readonly b: number,
  ) { this.i = plan.lo; this.pos = plan.from; }

  push(c: Uint8Array): Uint8Array[] {
    const out: Uint8Array[] = [];
    const emit = (view: Uint8Array, at: number) => {
      const s = Math.max(0, this.a - at), e = Math.min(view.length, this.b + 1 - at);
      if (e > s) out.push(view.subarray(s, e));
    };
    let o = 0;
    while (o < c.length) {
      if (this.i >= this.plan.hi) { emit(c.subarray(o), this.pos); this.pos += c.length - o; break; }
      const start = this.moves[this.i * 3]!, H = this.moves[this.i * 3 + 1]!, K = this.moves[this.i * 3 + 2]!;
      if (this.pos < start) {
        const n = Math.min(c.length - o, start - this.pos);
        emit(c.subarray(o, o + n), this.pos);
        this.pos += n; o += n;
        continue;
      }
      if (!this.held) { this.held = new Uint8Array(H + K); this.heldN = 0; }
      const n = Math.min(c.length - o, H + K - this.heldN);
      for (let j = 0; j < n; j++) { const x = this.heldN + j; this.held[x < H ? x + K : x - H] = c[o + j]!; }
      this.heldN += n; o += n; this.pos += n;
      if (this.heldN === H + K) { emit(this.held, start); this.held = null; this.i++; }
    }
    return out;
  }
}
