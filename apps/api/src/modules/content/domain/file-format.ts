import type { MediaKind } from '@edu/shared';

// Checks a stored file by its content, not its name (section 14.1, "malicious uploads"), and reads a
// video's length from its MP4/MOV container. Pure: callers pass a way to read bytes.

/** Reads `length` bytes at `offset` (fewer at the end of the file). */
export type ReadBytes = (offset: number, length: number) => Promise<Uint8Array>;

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/** Whether the first bytes of a file match its kind: PDF header, or an ISO media file (`ftyp`). */
export function matchesKind(kind: MediaKind, head: Uint8Array): boolean {
  if (kind === 'DOCUMENT') {
    // The header may follow a few junk bytes; readers look within the first 1024.
    return ascii(head, 0, Math.min(head.length, 1024)).includes('%PDF-');
  }
  return head.length >= 12 && ascii(head, 4, 8) === 'ftyp';
}

/**
 * Length in whole seconds, or null when the file has no movie header (it is then not playable as
 * uploaded). Read from `moov` → `mvhd`; `moov` may sit at the end of the file, so only box headers
 * are read on the way. A fragmented MP4 (screen recorders, browsers) leaves that length at 0 and
 * keeps it in the fragments: then it comes from `mvex` → `mehd`, or the first track's samples.
 */
export async function videoDurationSeconds(
  read: ReadBytes,
  fileSize: number,
): Promise<number | null> {
  try {
    return await readDuration(read, fileSize);
  } catch (error) {
    // A box that claims more bytes than it has: the file is malformed, not a server fault.
    if (error instanceof RangeError) return null;
    throw error;
  }
}

async function readDuration(read: ReadBytes, fileSize: number): Promise<number | null> {
  const moov = await findBox(read, 0, fileSize, 'moov');
  if (!moov) return null;
  const mvhd = await findBox(read, moov.contentStart, moov.end, 'mvhd');
  if (!mvhd) return null;
  const body = await read(mvhd.contentStart, 32);
  const view = viewOf(body);
  const version = view.getUint8(0);
  if (body.length < (version === 1 ? 32 : 20)) return null;
  const timescale = view.getUint32(version === 1 ? 20 : 12);
  if (!timescale) return null;
  let duration = version === 1 ? Number(view.getBigUint64(24)) : view.getUint32(16);
  if (duration) return Math.round(duration / timescale);

  // Fragmented: its `moov` carries no sample tables, so it is small enough to read whole.
  const mvexAt = await findBox(read, moov.contentStart, moov.end, 'mvex');
  if (!mvexAt || moov.end - moov.contentStart > MAX_HEADER_BYTES) return 0;
  const header = await read(moov.contentStart, moov.end - moov.contentStart);
  const hv = viewOf(header);
  const mvex = childBox(header, 0, header.length, 'mvex');
  if (!mvex) return 0;
  const mehd = childBox(header, mvex.contentStart, mvex.end, 'mehd');
  if (mehd) {
    duration =
      hv.getUint8(mehd.contentStart) === 1
        ? Number(hv.getBigUint64(mehd.contentStart + 4))
        : hv.getUint32(mehd.contentStart + 4);
    if (duration) return Math.round(duration / timescale);
  }
  const track = firstTrack(header, mvex);
  if (!track) return 0;
  const units = await fragmentDuration(read, moov.end, fileSize, track);
  return Math.round(units / track.timescale);
}

const MAX_HEADER_BYTES = 4 * 1024 * 1024;

interface Track {
  id: number;
  /** Units per second of the track's sample durations (`mdhd`). */
  timescale: number;
  /** Sample duration when a fragment gives none (`trex`). */
  defaultDuration: number;
}

const viewOf = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

/** The first track's id, timescale and default sample duration, from an in-memory `moov`. */
function firstTrack(moov: Uint8Array, mvex: Box): Track | null {
  const view = viewOf(moov);
  const trak = childBox(moov, 0, moov.length, 'trak');
  if (!trak) return null;
  const tkhd = childBox(moov, trak.contentStart, trak.end, 'tkhd');
  const mdia = childBox(moov, trak.contentStart, trak.end, 'mdia');
  const mdhd = mdia && childBox(moov, mdia.contentStart, mdia.end, 'mdhd');
  if (!tkhd || !mdhd) return null;
  const id = view.getUint32(tkhd.contentStart + (view.getUint8(tkhd.contentStart) === 1 ? 20 : 12));
  const timescale = view.getUint32(
    mdhd.contentStart + (view.getUint8(mdhd.contentStart) === 1 ? 20 : 12),
  );
  if (!timescale) return null;
  let defaultDuration = 0;
  for (const trex of childBoxes(moov, mvex.contentStart, mvex.end, 'trex')) {
    // version/flags, track_ID, default_sample_description_index, default_sample_duration
    if (view.getUint32(trex.contentStart + 4) === id) {
      defaultDuration = view.getUint32(trex.contentStart + 12);
    }
  }
  return { id, timescale, defaultDuration };
}

/** Sum of the track's sample durations over every movie fragment (`moof` → `traf`). */
async function fragmentDuration(
  read: ReadBytes,
  start: number,
  end: number,
  track: Track,
): Promise<number> {
  let total = 0;
  let offset = start;
  // One box header per step; fragments are often a second or two long, so allow many.
  for (let guard = 0; offset + 8 <= end && guard < 1_000_000; guard++) {
    const head = await read(offset, 16);
    if (head.length < 8) break;
    const box = boxAt(head, 0, end - offset);
    if (!box) break;
    if (ascii(head, 4, 8) === 'moof' && box.end - box.contentStart <= MAX_HEADER_BYTES) {
      const moof = await read(offset + box.contentStart, box.end - box.contentStart);
      for (const traf of childBoxes(moof, 0, moof.length, 'traf'))
        total += trafDuration(moof, traf, track);
    }
    offset += box.end;
  }
  return total;
}

function trafDuration(moof: Uint8Array, traf: Box, track: Track): number {
  const view = viewOf(moof);
  const tfhd = childBox(moof, traf.contentStart, traf.end, 'tfhd');
  if (!tfhd || view.getUint32(tfhd.contentStart + 4) !== track.id) return 0;
  // tfhd: version/flags, track_ID, then optional fields in flag order.
  const tfhdFlags = view.getUint32(tfhd.contentStart) & 0xffffff;
  let at = tfhd.contentStart + 8;
  if (tfhdFlags & 0x01) at += 8; // base_data_offset
  if (tfhdFlags & 0x02) at += 4; // sample_description_index
  const defaultDuration = tfhdFlags & 0x08 ? view.getUint32(at) : track.defaultDuration;

  let total = 0;
  for (const trun of childBoxes(moof, traf.contentStart, traf.end, 'trun')) {
    const flags = view.getUint32(trun.contentStart) & 0xffffff;
    const count = view.getUint32(trun.contentStart + 4);
    if (!(flags & 0x100)) {
      total += count * defaultDuration;
      continue;
    }
    let p = trun.contentStart + 8;
    if (flags & 0x01) p += 4; // data_offset
    if (flags & 0x04) p += 4; // first_sample_flags
    const stride = 4 * [0x100, 0x200, 0x400, 0x800].filter((f) => flags & f).length;
    for (let i = 0; i < count && p + 4 <= trun.end; i++, p += stride) total += view.getUint32(p);
  }
  return total;
}

/** A box starting at `offset` in `bytes`; `limit` bounds a size of 0 ("to the end"). */
function boxAt(bytes: Uint8Array, offset: number, limit: number): Box | null {
  if (offset + 8 > bytes.length) return null;
  const view = viewOf(bytes);
  let size = view.getUint32(offset);
  let headerSize = 8;
  if (size === 1) {
    if (offset + 16 > bytes.length) return null;
    size = Number(view.getBigUint64(offset + 8));
    headerSize = 16;
  } else if (size === 0) {
    size = limit;
  }
  if (size < headerSize) return null;
  return { contentStart: offset + headerSize, end: offset + Math.min(size, limit) };
}

/** Child boxes of one type inside `[start, end)` of an in-memory buffer. */
function childBoxes(bytes: Uint8Array, start: number, end: number, type: string): Box[] {
  const found: Box[] = [];
  let offset = start;
  while (offset + 8 <= end) {
    const box = boxAt(bytes, offset, end - offset);
    if (!box) break;
    if (ascii(bytes, offset + 4, offset + 8) === type) found.push(box);
    offset = box.end;
  }
  return found;
}

const childBox = (bytes: Uint8Array, start: number, end: number, type: string): Box | null =>
  childBoxes(bytes, start, end, type)[0] ?? null;

interface Box {
  contentStart: number;
  end: number;
}

async function findBox(
  read: ReadBytes,
  start: number,
  end: number,
  type: string,
): Promise<Box | null> {
  let offset = start;
  // A hard stop against malformed files that would loop.
  for (let guard = 0; offset + 8 <= end && guard < 10_000; guard++) {
    const header = await read(offset, 16);
    if (header.length < 8) return null;
    const view = new DataView(header.buffer, header.byteOffset, header.byteLength);
    let size = view.getUint32(0);
    let headerSize = 8;
    if (size === 1) {
      if (header.length < 16) return null;
      size = Number(view.getBigUint64(8));
      headerSize = 16;
    } else if (size === 0) {
      size = end - offset;
    }
    if (size < headerSize) return null;
    if (ascii(header, 4, 8) === type) {
      return { contentStart: offset + headerSize, end: Math.min(offset + size, end) };
    }
    offset += size;
  }
  return null;
}
