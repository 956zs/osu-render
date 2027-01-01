import { createReadStream, createWriteStream } from 'node:fs';
import { open, readFile, type FileHandle } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

/**
 * Puts the pictures of a short mp4 in front of a long one without encoding the long one again: only the index at the
 * start of the file changes. danser's ffmpeg is built without the parts that could do this (concat, mpegts). Both files
 * must come from the same encoder with the same settings; anything that does not fit throws and leaves the video alone.
 */

const HEADER = 8;
const LARGE_HEADER = 16;
const UINT32_MAX = 0xffffffff;
const MAX_INDEX_BYTES = 128 * 1024 ** 2;
/** Fixed part of a picture's sample entry, before the boxes inside it. */
const PICTURE_ENTRY_BYTES = 78;
/** width and height within that part. */
const PICTURE_SIZE = { from: 24, to: 28 };
const CODEC_CONFIGS = ['avcC', 'hvcC'];
/** What a picture track may have in its sample table. Others say something about single samples and would end up wrong. */
const PICTURE_TABLES = ['stsd', 'stts', 'stss', 'ctts', 'stsc', 'stsz', 'stco', 'co64'];
const NORMAL_RATE = 0x00010000;
const EMPTY_EDIT = -1;

interface Box { type: string; body: Buffer }
/** A box of a file that is too large to be read as a whole. */
interface Place { type: string; start: number; header: number; size: number }
interface Still { config: Buffer; size: Buffer; timescale: number; sizes: number[]; keys: number[]; data: Buffer }
interface Front { still: Still; ticks: number; timescale: number }

/** Writes `video` with the pictures of `still` before its own to `output`. The sound starts later by as much. */
export async function putInFront(video: string, still: string, output: string): Promise<void> {
  const pictures = readStill(await readFile(still));
  const file = await open(video, 'r');
  let parts: { head: Buffer; from: number };
  try {
    parts = await newStart(file, pictures);
  } finally {
    await file.close();
  }
  await pipeline(async function* () {
    yield parts.head;
    yield* createReadStream(video, { start: parts.from });
  }, createWriteStream(output, { flags: 'wx', mode: 0o600 }));
}

/** Everything up to the video's own first picture, and where in the old file that is. */
async function newStart(file: FileHandle, still: Still): Promise<{ head: Buffer; from: number }> {
  const places = await topLevel(file);
  const moov = only(places, 'moov');
  const mdat = only(places, 'mdat');
  if (places.some(({ type }) => type === 'moof')) throw misfit('the video is in fragments');
  if (moov.start > mdat.start) throw misfit('the index is not at the start of the video');
  if (moov.size > MAX_INDEX_BYTES) throw misfit('the index is too large');
  const index = (await read(file, moov.start, moov.size)).subarray(moov.header);
  const front = { still, ...timing(index, still) };
  // The size of the index does not depend on the places it names, so the first pass tells how far everything moves.
  const grown = box('moov', newIndex(index, front, 0, 0)).length - moov.size;
  const firstPicture = mdat.start + mdat.header + grown;
  const before = Buffer.concat([
    await read(file, 0, moov.start),
    box('moov', newIndex(index, front, grown + still.data.length, firstPicture)),
    await read(file, moov.start + moov.size, mdat.start - moov.start - moov.size),
  ]);
  return {
    head: Buffer.concat([before, dataHeader(mdat, still.data.length), still.data]),
    from: mdat.start + mdat.header,
  };
}

async function topLevel(file: FileHandle): Promise<Place[]> {
  const { size: end } = await file.stat();
  const places: Place[] = [];
  for (let start = 0; start < end;) {
    const head = await read(file, start, Math.min(LARGE_HEADER, end - start));
    if (head.length < HEADER) throw misfit('the file ends inside a box');
    const short = head.readUInt32BE(0);
    const header = short === 1 ? LARGE_HEADER : HEADER;
    if (head.length < header) throw misfit('the file ends inside a box');
    const size = short === 1 ? Number(head.readBigUInt64BE(HEADER)) : short;
    if (!Number.isSafeInteger(size) || size < header || start + size > end) throw misfit('a box has a wrong size');
    places.push({ type: head.toString('latin1', 4, 8), start, header, size });
    start += size;
  }
  return places;
}

async function read(file: FileHandle, start: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = length ? await file.read(buffer, 0, length, start) : { bytesRead: 0 };
  if (bytesRead !== length) throw misfit('the file ends too early');
  return buffer;
}

function dataHeader(mdat: Place, more: number): Buffer {
  const header = Buffer.alloc(mdat.header);
  header.write('mdat', 4, 'latin1');
  if (mdat.header === LARGE_HEADER) {
    header.writeUInt32BE(1, 0);
    header.writeBigUInt64BE(BigInt(mdat.size + more), HEADER);
  } else {
    header.writeUInt32BE(uint32(mdat.size + more), 0);
  }
  return header;
}

/** Codec, clock and samples of the pictures that go to the front. */
function readStill(data: Buffer): Still {
  const moov = child(data, 'moov');
  const track = pictureTrack(moov);
  const table = sampleTable(track);
  const sizes = sampleSizes(child(table, 'stsz'));
  const offsets = chunkOffsets(table);
  if (sizes.length === 0 || offsets.length !== 1) throw misfit('the pictures for the front are not in one piece');
  const bytes = sizes.reduce((sum, size) => sum + size, 0);
  const pictures = data.subarray(offsets[0], offsets[0] + bytes);
  if (pictures.length !== bytes) throw misfit('a picture for the front is cut off');
  const sync = boxes(table).find(({ type }) => type === 'stss');
  const keys = sync ? numbers(sync.body, 8, sync.body.readUInt32BE(4)) : sizes.map((_, index) => index + 1);
  if (keys[0] !== 1) throw misfit('the first picture for the front needs others');
  return { ...codec(table), timescale: clock(child(child(track, 'mdia'), 'mdhd')).timescale, sizes, keys, data: pictures };
}

/** How long the pictures at the front last on the clock of the video, and that clock. */
function timing(index: Buffer, still: Still): { ticks: number; timescale: number } {
  const track = pictureTrack(index);
  const table = sampleTable(track);
  const { config, size } = codec(table);
  if (!config.equals(still.config) || !size.equals(still.size)) throw misfit('the pictures were not encoded like the video');
  const { timescale } = clock(child(child(track, 'mdia'), 'mdhd'));
  if (timescale !== still.timescale) throw misfit('the pictures have another clock than the video');
  const times = child(table, 'stts');
  if (times.readUInt32BE(4) === 0) throw misfit('the video has no pictures');
  return { ticks: times.readUInt32BE(12) * still.sizes.length, timescale };
}

/** The index with the new pictures. `moved`: how far the old samples move; `first`: where the new ones are. */
function newIndex(moov: Buffer, front: Front, moved: number, first: number): Buffer {
  const ticksPerSecond = clock(child(moov, 'mvhd')).timescale;
  const longer = Math.round(front.ticks / front.timescale * ticksPerSecond);
  return edit(moov, {
    mvhd: (body) => lengthen(body, 'mvhd', longer),
    trak: (track) => {
      const picture = isPicture(track);
      const changed = edit(track, {
        tkhd: (body) => lengthen(body, 'tkhd', longer),
        edts: (body) => edit(body, { elst: (list) => (picture ? longerEdit(list, longer) : laterEdit(list, longer)) }),
        mdia: (mdia) => edit(mdia, {
          mdhd: (body) => (picture ? lengthen(body, 'mdhd', front.ticks) : body),
          minf: (minf) => edit(minf, { stbl: (table) => (picture ? pictureTable(table, front.still, moved, first) : moveChunks(table, moved)) }),
        }),
      });
      if (picture || boxes(track).some(({ type }) => type === 'edts')) return changed;
      // A sound track without an edit list starts at once: it gets one that waits for the pictures at the front.
      const { length } = header(child(track, 'tkhd'), 'tkhd');
      return Buffer.concat(boxes(changed).flatMap(({ type, body }) =>
        (type === 'tkhd' ? [box(type, body), box('edts', box('elst', editList([[longer, EMPTY_EDIT], [length, 0]])))] : [box(type, body)])));
    },
  });
}

/** The sample table with the new pictures as a chunk of their own before the others. */
function pictureTable(table: Buffer, still: Still, moved: number, first: number): Buffer {
  const count = still.sizes.length;
  for (const { type } of boxes(table)) if (!PICTURE_TABLES.includes(type)) throw misfit(`the video has a table this does not know: ${type}`);
  if (still.keys.length < count && !boxes(table).some(({ type }) => type === 'stss')) throw misfit('the video has only key pictures');
  return edit(moveChunks(table, moved), {
    stts: (body) => withEntries(body, 1, words(count, body.readUInt32BE(12))),
    // The new pictures are shown in the order they are stored in, and as long after that as the video's first one.
    ctts: (body) => withEntries(body, 1, words(count, body.readUInt32BE(12))),
    stss: (body) => withEntries(words(body.readUInt32BE(0), body.readUInt32BE(4), ...numbers(body, 8, body.readUInt32BE(4)).map((key) => key + count)),
      still.keys.length, words(...still.keys)),
    stsc: (body) => {
      const chunks = Buffer.from(body);
      for (let at = 8; at < chunks.length; at += 12) chunks.writeUInt32BE(chunks.readUInt32BE(at) + 1, at);
      return withEntries(chunks, 1, words(1, count, 1));
    },
    stsz: (body) => {
      if (body.readUInt32BE(4) !== 0) throw misfit('all pictures of the video have one size');
      return Buffer.concat([words(body.readUInt32BE(0), 0, body.readUInt32BE(8) + count, ...still.sizes), body.subarray(12)]);
    },
    stco: (body) => withEntries(body, 1, words(uint32(first))),
    co64: (body) => { const place = Buffer.alloc(8); place.writeBigUInt64BE(BigInt(first)); return withEntries(body, 1, place); },
  });
}

/** A table of version, count and entries, with `count` more of them in front. */
function withEntries(body: Buffer, count: number, entries: Buffer): Buffer {
  return Buffer.concat([words(body.readUInt32BE(0), body.readUInt32BE(4) + count), entries, body.subarray(8)]);
}

function moveChunks(table: Buffer, moved: number): Buffer {
  return edit(table, {
    stco: (body) => words(body.readUInt32BE(0), body.readUInt32BE(4), ...numbers(body, 8, body.readUInt32BE(4)).map((place) => uint32(place + moved))),
    co64: (body) => {
      const places = Buffer.from(body);
      for (let at = 8; at < places.length; at += 8) places.writeBigUInt64BE(places.readBigUInt64BE(at) + BigInt(moved), at);
      return places;
    },
  });
}

/** Edit list of the pictures: they start where they did, with the new ones, and last longer. */
function longerEdit(list: Buffer, longer: number): Buffer {
  const edits = readEdits(list);
  if (edits.filter(([, from]) => from !== EMPTY_EDIT).length !== 1) throw misfit('the video is cut into pieces');
  return editList(edits.map(([length, from]) => [from === EMPTY_EDIT ? length : length + longer, from]));
}

/** Edit list of the sound: nothing for as long as the new pictures last. */
function laterEdit(list: Buffer, longer: number): Buffer {
  return editList([[longer, EMPTY_EDIT], ...readEdits(list)]);
}

function readEdits(list: Buffer): Array<[length: number, from: number]> {
  const long = list[0] === 1;
  const size = long ? 20 : 12;
  return Array.from({ length: list.readUInt32BE(4) }, (_, index) => {
    const at = 8 + index * size;
    if (list.readUInt32BE(at + size - 4) !== NORMAL_RATE) throw misfit('a part of the video has its own speed');
    return long ? [Number(list.readBigUInt64BE(at)), Number(list.readBigInt64BE(at + 8))] : [list.readUInt32BE(at), list.readInt32BE(at + 4)];
  });
}

function editList(edits: Array<[length: number, from: number]>): Buffer {
  const list = Buffer.alloc(8 + edits.length * 20);
  list[0] = 1;
  list.writeUInt32BE(edits.length, 4);
  edits.forEach(([length, from], index) => {
    const at = 8 + index * 20;
    list.writeBigUInt64BE(BigInt(length), at);
    list.writeBigInt64BE(BigInt(from), at + 8);
    list.writeUInt32BE(NORMAL_RATE, at + 16);
  });
  return list;
}

type HeaderType = 'mvhd' | 'mdhd' | 'tkhd';

/** Where a header keeps its length: after two dates and the clock, or in a track after its number. Version 1 has 64 bits for them. */
function header(body: Buffer, type: HeaderType): { at: number; long: boolean; length: number } {
  const long = body[0] === 1;
  const at = 4 + (long ? 16 : 8) + (type === 'tkhd' ? 8 : 4);
  return { at, long, length: long ? Number(body.readBigUInt64BE(at)) : body.readUInt32BE(at) };
}

function lengthen(body: Buffer, type: HeaderType, by: number): Buffer {
  const { at, long, length } = header(body, type);
  const changed = Buffer.from(body);
  if (long) changed.writeBigUInt64BE(BigInt(length + by), at); else changed.writeUInt32BE(uint32(length + by), at);
  return changed;
}

/** Ticks per second of a movie or a track. */
function clock(body: Buffer): { timescale: number } {
  const timescale = body.readUInt32BE(body[0] === 1 ? 20 : 12);
  if (timescale === 0) throw misfit('a track has no clock');
  return { timescale };
}

function codec(table: Buffer): { config: Buffer; size: Buffer } {
  const entries = boxes(child(table, 'stsd').subarray(8));
  if (entries.length !== 1) throw misfit('the pictures change their format');
  const { type, body } = entries[0];
  const config = boxes(body.subarray(PICTURE_ENTRY_BYTES)).find((inner) => CODEC_CONFIGS.includes(inner.type));
  if (!config) throw misfit(`unknown picture format: ${type}`);
  return { config: box(type, config.body), size: body.subarray(PICTURE_SIZE.from, PICTURE_SIZE.to) };
}

function pictureTrack(moov: Buffer): Buffer {
  const tracks = boxes(moov).filter(({ type, body }) => type === 'trak' && isPicture(body));
  if (tracks.length !== 1) throw misfit('a file needs exactly one picture track');
  return tracks[0].body;
}

function isPicture(track: Buffer): boolean {
  return child(child(track, 'mdia'), 'hdlr').toString('latin1', 8, 12) === 'vide';
}

function sampleTable(track: Buffer): Buffer {
  return child(child(child(track, 'mdia'), 'minf'), 'stbl');
}

function sampleSizes(body: Buffer): number[] {
  const same = body.readUInt32BE(4);
  const count = body.readUInt32BE(8);
  return same ? new Array<number>(count).fill(same) : numbers(body, 12, count);
}

function chunkOffsets(table: Buffer): number[] {
  const short = boxes(table).find(({ type }) => type === 'stco');
  if (short) return numbers(short.body, 8, short.body.readUInt32BE(4));
  const long = child(table, 'co64');
  return Array.from({ length: long.readUInt32BE(4) }, (_, index) => Number(long.readBigUInt64BE(8 + index * 8)));
}

function boxes(data: Buffer): Box[] {
  const found: Box[] = [];
  for (let at = 0; at < data.length;) {
    if (at + HEADER > data.length) throw misfit('a box is cut off');
    const short = data.readUInt32BE(at);
    const header = short === 1 ? LARGE_HEADER : HEADER;
    if (at + header > data.length) throw misfit('a box is cut off');
    const size = short === 1 ? Number(data.readBigUInt64BE(at + HEADER)) : short;
    if (size < header || at + size > data.length) throw misfit('a box has a wrong size');
    found.push({ type: data.toString('latin1', at + 4, at + 8), body: data.subarray(at + header, at + size) });
    at += size;
  }
  return found;
}

function box(type: string, body: Buffer): Buffer {
  const head = Buffer.alloc(HEADER);
  head.writeUInt32BE(uint32(body.length + HEADER), 0);
  head.write(type, 4, 'latin1');
  return Buffer.concat([head, body]);
}

/** The boxes in `data`, those named in `changes` with another content. */
function edit(data: Buffer, changes: Record<string, (body: Buffer) => Buffer>): Buffer {
  return Buffer.concat(boxes(data).map(({ type, body }) => box(type, Object.hasOwn(changes, type) ? changes[type](body) : body)));
}

function child(data: Buffer, type: string): Buffer {
  const found = boxes(data).find((inner) => inner.type === type);
  if (!found) throw misfit(`the ${type} box is missing`);
  return found.body;
}

function only(places: Place[], type: string): Place {
  const found = places.filter((place) => place.type === type);
  if (found.length !== 1) throw misfit(`the video needs exactly one ${type} box`);
  return found[0];
}

function numbers(body: Buffer, from: number, count: number): number[] {
  return Array.from({ length: count }, (_, index) => body.readUInt32BE(from + index * 4));
}

function words(...values: number[]): Buffer {
  const body = Buffer.alloc(values.length * 4);
  values.forEach((value, index) => body.writeUInt32BE(value, index * 4));
  return body;
}

function uint32(value: number): number {
  if (value > UINT32_MAX) throw misfit('the video is too large');
  return value;
}

function misfit(reason: string): Error {
  return new Error(`Cannot put a picture in front of the video: ${reason}.`);
}
