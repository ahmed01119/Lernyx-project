import { describe, expect, it } from 'vitest';
import { matchesKind, videoDurationSeconds, type ReadBytes } from './file-format.js';

function box(type: string, ...content: Uint8Array[]): Uint8Array {
  const length = 8 + content.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(length);
  new DataView(out.buffer).setUint32(0, length);
  out.set(new TextEncoder().encode(type), 4);
  let at = 8;
  for (const c of content) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

function mvhd(version: 0 | 1, timescale: number, duration: number): Uint8Array {
  const body = new Uint8Array(version === 1 ? 32 : 20);
  const view = new DataView(body.buffer);
  view.setUint8(0, version);
  if (version === 1) {
    view.setUint32(20, timescale);
    view.setBigUint64(24, BigInt(duration));
  } else {
    view.setUint32(12, timescale);
    view.setUint32(16, duration);
  }
  return box('mvhd', body);
}

const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

const reader =
  (file: Uint8Array): ReadBytes =>
  (offset, length) =>
    Promise.resolve(file.slice(offset, offset + length));

const ftyp = box('ftyp', new TextEncoder().encode('isom0000'));

describe('matchesKind', () => {
  it('recognises PDF and MP4 by their first bytes', () => {
    expect(matchesKind('DOCUMENT', new TextEncoder().encode('%PDF-1.7\n...'))).toBe(true);
    expect(matchesKind('VIDEO', ftyp)).toBe(true);
  });

  it('refuses a file whose content does not match', () => {
    expect(matchesKind('DOCUMENT', new TextEncoder().encode('<html><script>'))).toBe(false);
    expect(matchesKind('VIDEO', new TextEncoder().encode('%PDF-1.7 not a video'))).toBe(false);
  });
});

describe('videoDurationSeconds', () => {
  it('reads mvhd version 0, with moov after the media data', async () => {
    const file = concat(
      ftyp,
      box('mdat', new Uint8Array(500)),
      box('moov', mvhd(0, 1000, 754_400)),
    );
    expect(await videoDurationSeconds(reader(file), file.length)).toBe(754);
  });

  it('reads mvhd version 1', async () => {
    const file = concat(ftyp, box('moov', mvhd(1, 90_000, 90_000 * 3600)));
    expect(await videoDurationSeconds(reader(file), file.length)).toBe(3600);
  });

  it('returns null without a movie header', async () => {
    const file = concat(ftyp, box('mdat', new Uint8Array(64)));
    expect(await videoDurationSeconds(reader(file), file.length)).toBeNull();
  });
});

// Fragmented MP4: mvhd says 0; the length lives in mvex/mehd or in each fragment's samples.
const u32 = (...values: number[]) => {
  const out = new Uint8Array(values.length * 4);
  values.forEach((v, i) => new DataView(out.buffer).setUint32(i * 4, v));
  return out;
};
// version/flags, then (v0) creation, modification, track_ID or timescale, ...
const tkhd = (id: number) => box('tkhd', u32(0, 0, 0, id, 0, 0, 0, 0));
const mdhd = (timescale: number) => box('mdhd', u32(0, 0, 0, timescale, 0, 0));
const trak = (id: number, timescale: number) => box('trak', tkhd(id), box('mdia', mdhd(timescale)));
const trex = (id: number, defaultDuration: number) =>
  box('trex', u32(0, id, 1, defaultDuration, 0, 0));
const fragmentedMoov = (...extra: Uint8Array[]) =>
  box('moov', mvhd(0, 1000, 0), trak(1, 30), trak(2, 48_000), box('mvex', ...extra));
const tfhd = (id: number, defaultDuration?: number) =>
  defaultDuration === undefined
    ? box('tfhd', u32(0, id))
    : box('tfhd', u32(0x08, id, defaultDuration));
// trun with data_offset and per-sample duration + size.
const trun = (durations: number[]) =>
  box('trun', u32(0x301, durations.length, 0, ...durations.flatMap((d) => [d, 100])));
const moof = (...trafs: Uint8Array[]) => box('moof', box('mfhd', u32(0, 1)), ...trafs);

describe('videoDurationSeconds, fragmented', () => {
  it('adds up the first track samples of every fragment', async () => {
    const file = concat(
      ftyp,
      fragmentedMoov(trex(1, 0), trex(2, 1024)),
      // 30 units per second: 45 samples of 20 = 30 s, then 30 of 30 = 30 s.
      moof(box('traf', tfhd(1), trun(Array(45).fill(20))), box('traf', tfhd(2), trun([9_999_999]))),
      box('mdat', new Uint8Array(64)),
      moof(box('traf', tfhd(1), trun(Array(30).fill(30)))),
      box('mdat', new Uint8Array(64)),
    );
    expect(await videoDurationSeconds(reader(file), file.length)).toBe(60);
  });

  it('uses default sample durations when samples carry none', async () => {
    const noDurations = box('trun', u32(0x001, 90, 0)); // 90 samples, data_offset only
    const file = concat(
      ftyp,
      fragmentedMoov(trex(1, 1)),
      moof(box('traf', tfhd(1), noDurations)), // trex: 90 × 1 = 3 s
      moof(box('traf', tfhd(1, 10), noDurations)), // tfhd: 90 × 10 = 30 s
    );
    expect(await videoDurationSeconds(reader(file), file.length)).toBe(33);
  });

  it('prefers the fragment duration in mehd', async () => {
    const file = concat(ftyp, fragmentedMoov(box('mehd', u32(0, 125_000)), trex(1, 0)));
    expect(await videoDurationSeconds(reader(file), file.length)).toBe(125);
  });

  it('returns null for a malformed header instead of failing', async () => {
    const file = concat(ftyp, box('moov', box('mvhd', u32(0, 0, 0, 1000, 0)).slice(0, 12)));
    // The mvhd box claims more bytes than the file holds.
    const broken = concat(file, new Uint8Array(0));
    new DataView(broken.buffer).setUint32(ftyp.length + 8, 200);
    expect(await videoDurationSeconds(reader(broken), broken.length)).toBeNull();
  });
});
