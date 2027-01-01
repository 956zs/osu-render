import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { putInFront } from '../src/mp4-front.js';

interface Shape {
  pictures: string[];
  /** Numbers of the key pictures, from 1. */
  keys?: number[];
  sound?: string[];
  /** Composition offset of every picture. */
  offsets?: number[];
  config?: string;
  codec?: string;
  size?: [width: number, height: number];
  timescale?: number;
  soundEdits?: boolean;
  /** 64-bit headers, chunk places and mdat. */
  long?: boolean;
  indexLast?: boolean;
  /** More boxes for the sample table of the pictures. */
  extraTable?: Buffer;
}

const STEP = 256;
const SOUND_STEP = 1024;

const u32 = (...values: number[]): Buffer => { const out = Buffer.alloc(values.length * 4); values.forEach((value, index) => out.writeUInt32BE(value >>> 0, index * 4)); return out; };
const u64 = (value: number): Buffer => { const out = Buffer.alloc(8); out.writeBigInt64BE(BigInt(value)); return out; };
const box = (type: string, ...parts: Buffer[]): Buffer => { const body = Buffer.concat(parts); return Buffer.concat([u32(body.length + 8), Buffer.from(type, 'latin1'), body]); };

/** A small mp4: the pictures in chunks of two, the sound in one chunk after them. */
function mp4(shape: Shape): Buffer {
  const { pictures, sound = [], keys = [1], offsets = [], config = 'config', codec = 'avc1', size = [640, 360], timescale = 15360, long = false } = shape;
  const length = (ms: number): Buffer => (long ? u64(ms) : u32(ms));
  const dates = Buffer.alloc(long ? 16 : 8);
  const version = u32(long ? 1 << 24 : 0);
  const data = Buffer.from([...pictures, ...sound].join(''), 'latin1');
  const build = (base: number): Buffer => {
    const places = (from: number[]): Buffer => (long ? box('co64', u32(0, from.length), ...from.map(u64)) : box('stco', u32(0, from.length, ...from)));
    const before = (index: number): number => base + pictures.slice(0, index).join('').length;
    const entry = Buffer.alloc(78);
    entry.writeUInt16BE(size[0], 24); entry.writeUInt16BE(size[1], 26);
    const pairs = Math.ceil(pictures.length / 2);
    const edit = (ms: number, from: number): Buffer => (long ? Buffer.concat([u64(ms), u64(from), u32(0x10000)]) : u32(ms, from, 0x10000));
    const track = (kind: string, clock: number, ticks: number, edits: Buffer | null, table: Buffer): Buffer => box('trak',
      box('tkhd', version, dates, u32(1, 0), length(Math.round(ticks / clock * 1000)), Buffer.alloc(60)),
      ...(edits ? [box('edts', edits)] : []),
      box('mdia', box('mdhd', version, dates, u32(clock), length(ticks), u32(0)), box('hdlr', u32(0, 0), Buffer.from(kind, 'latin1')), box('minf', table)));
    const picture = track('vide', timescale, pictures.length * STEP, box('elst', version, u32(1), edit(Math.round(pictures.length * STEP / timescale * 1000), offsets[0] ?? 0)),
      box('stbl', box('stsd', u32(0, 1), box(codec, entry, box(codec === 'avc1' ? 'avcC' : 'hvcC', Buffer.from(config)))),
        box('stts', u32(0, 1, pictures.length, STEP)),
        ...(keys.length < pictures.length ? [box('stss', u32(0, keys.length, ...keys))] : []),
        ...(offsets.length ? [box('ctts', u32(0, offsets.length, ...offsets.flatMap((offset) => [1, offset])))] : []),
        box('stsc', pictures.length % 2 ? u32(0, pairs > 1 ? 2 : 1, ...(pairs > 1 ? [1, 2, 1] : []), pairs, 1, 1) : u32(0, 1, 1, 2, 1)),
        box('stsz', u32(0, 0, pictures.length, ...pictures.map((sample) => sample.length))),
        places(Array.from({ length: pairs }, (_, index) => before(index * 2))), shape.extraTable ?? Buffer.alloc(0)));
    const noise = track('soun', 48000, sound.length * SOUND_STEP, shape.soundEdits === false ? null : box('elst', version, u32(1), edit(Math.round(sound.length * SOUND_STEP / 48), SOUND_STEP)),
      box('stbl', box('stsd', u32(0, 1), box('mp4a', Buffer.alloc(28))), box('stts', u32(0, 1, sound.length, SOUND_STEP)),
        box('stsc', u32(0, 1, 1, sound.length, 1)), box('stsz', u32(0, 0, sound.length, ...sound.map((sample) => sample.length))),
        places([before(pictures.length)]), box('sgpd', Buffer.from('roll'))));
    return box('moov', box('mvhd', version, dates, u32(1000), length(Math.round(pictures.length * STEP / timescale * 1000)), Buffer.alloc(80)),
      picture, ...(sound.length ? [noise] : []), box('udta', Buffer.from('tool')));
  };
  const start = box('ftyp', Buffer.from('isom'));
  const free = box('free', Buffer.alloc(3));
  const mdat = long ? Buffer.concat([u32(1), Buffer.from('mdat'), u64(data.length + 16), data]) : box('mdat', data);
  const header = long ? 16 : 8;
  return shape.indexLast
    ? Buffer.concat([start, mdat, build(start.length + header)])
    : Buffer.concat([start, build(start.length + build(0).length + free.length + header), free, mdat]);
}

interface Sample { text: string; decode: number; shown: number; key: boolean }

/** What a player finds in the file, read on its own from the tables. */
function samples(file: Buffer, kind: string): { samples: Sample[]; edits: number[][]; length: number; trackLength: number; movieLength: number } {
  const inside = (data: Buffer): Map<string, Buffer[]> => {
    const found = new Map<string, Buffer[]>();
    for (let at = 0; at < data.length;) {
      const large = data.readUInt32BE(at) === 1;
      const size = large ? Number(data.readBigUInt64BE(at + 8)) : data.readUInt32BE(at);
      const type = data.toString('latin1', at + 4, at + 8);
      found.set(type, [...(found.get(type) ?? []), data.subarray(at + (large ? 16 : 8), at + size)]);
      at += size;
    }
    return found;
  };
  const time = (body: Buffer, short: number, long: number): number => (body[0] === 1 ? Number(body.readBigUInt64BE(long)) : body.readUInt32BE(short));
  const moov = inside((inside(file).get('moov') as Buffer[])[0]);
  const track = (moov.get('trak') as Buffer[]).map(inside).find((entry) => {
    const mdia = inside((entry.get('mdia') as Buffer[])[0]);
    return (mdia.get('hdlr') as Buffer[])[0].toString('latin1', 8, 12) === kind;
  }) as Map<string, Buffer[]>;
  const mdia = inside((track.get('mdia') as Buffer[])[0]);
  const table = inside((inside((mdia.get('minf') as Buffer[])[0]).get('stbl') as Buffer[])[0]);
  const body = (type: string): Buffer | undefined => table.get(type)?.[0];
  const words = (type: string, from = 8): number[] => { const data = body(type); return data ? Array.from({ length: (data.length - from) / 4 }, (_, index) => data.readUInt32BE(from + index * 4)) : []; };
  const runs = (type: string): number[] => { const all = words(type); return all.flatMap((count, index) => (index % 2 ? [] : new Array<number>(count).fill(all[index + 1]))); };
  const long = body('co64');
  const chunks = long ? Array.from({ length: long.readUInt32BE(4) }, (_, index) => Number(long.readBigUInt64BE(8 + index * 8))) : words('stco');
  const inChunks = words('stsc');
  const sizes = words('stsz', 12);
  const steps = runs('stts');
  const offsets = runs('ctts');
  const keys = body('stss') ? words('stss') : sizes.map((_, index) => index + 1);
  const found: Sample[] = [];
  let decode = 0;
  chunks.forEach((place, chunk) => {
    let at = place;
    let count = 0;
    for (let index = 0; index < inChunks.length; index += 3) if (inChunks[index] <= chunk + 1) count = inChunks[index + 1];
    for (let index = 0; index < count; index += 1) {
      const number = found.length;
      found.push({ text: file.toString('latin1', at, at + sizes[number]), decode, shown: decode + (offsets[number] ?? 0), key: keys.includes(number + 1) });
      at += sizes[number];
      decode += steps[number];
    }
  });
  assert.equal(found.length, sizes.length, 'every sample is in a chunk');
  const list = track.has('edts') ? (inside((track.get('edts') as Buffer[])[0]).get('elst') as Buffer[])[0] : undefined;
  const wide = list?.[0] === 1;
  const edits = list ? Array.from({ length: list.readUInt32BE(4) }, (_, index) => {
    const at = 8 + index * (wide ? 20 : 12);
    return wide ? [Number(list.readBigUInt64BE(at)), Number(list.readBigInt64BE(at + 8))] : [list.readUInt32BE(at), list.readInt32BE(at + 4)];
  }) : [];
  return {
    samples: found, edits, length: time((mdia.get('mdhd') as Buffer[])[0], 16, 24),
    trackLength: time((track.get('tkhd') as Buffer[])[0], 20, 28), movieLength: time((moov.get('mvhd') as Buffer[])[0], 16, 24),
  };
}

async function joined(video: Buffer, still: Buffer): Promise<Buffer> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'osu-render-front-'));
  try {
    const [from, front, output] = ['video.mp4', 'still.mp4', 'output.mp4'].map((name) => path.join(folder, name));
    await writeFile(from, video);
    await writeFile(front, still);
    await putInFront(from, front, output);
    assert.deepEqual(await readFile(from), video, 'the video itself stays as it is');
    return await readFile(output);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

const STILL: Shape = { pictures: ['END-KEY', 'end'], offsets: [256, 256] };
const VIDEO: Shape = { pictures: ['one', 'two22', 'three', 'four', 'five5'], keys: [1, 4], offsets: [256, 1024, 256, 0, 512], sound: ['la', 'lala', 'la', 'l'] };

test('the pictures come first and all others follow as they were', async () => {
  const before = samples(mp4(VIDEO), 'vide');
  const after = samples(await joined(mp4(VIDEO), mp4(STILL)), 'vide');
  assert.deepEqual(after.samples.slice(0, 2), [
    { text: 'END-KEY', decode: 0, shown: 256, key: true },
    { text: 'end', decode: 256, shown: 512, key: false },
  ]);
  assert.deepEqual(after.samples.slice(2), before.samples.map((sample) => ({ ...sample, decode: sample.decode + 512, shown: sample.shown + 512 })));
  assert.equal(after.length, before.length + 512);
  assert.deepEqual(after.edits, [[before.edits[0][0] + 33, 256]]);
  assert.equal(after.trackLength, before.trackLength + 33);
  assert.equal(after.movieLength, before.movieLength + 33);
});

test('the sound is the same and waits for the pictures at the front', async () => {
  const before = samples(mp4(VIDEO), 'soun');
  const after = samples(await joined(mp4(VIDEO), mp4(STILL)), 'soun');
  assert.deepEqual(after.samples, before.samples);
  assert.deepEqual(after.edits, [[33, -1], ...before.edits]);
  const plain = samples(await joined(mp4({ ...VIDEO, soundEdits: false }), mp4(STILL)), 'soun');
  assert.deepEqual(plain.edits, [[33, -1], [before.trackLength, 0]]);
});

test('large files with 64-bit sizes and places work too', async () => {
  const video = { ...VIDEO, long: true };
  const output = await joined(mp4(video), mp4(STILL));
  const after = samples(output, 'vide');
  assert.deepEqual(after.samples.map(({ text }) => text), [...STILL.pictures, ...VIDEO.pictures]);
  assert.equal(after.length, VIDEO.pictures.length * STEP + 512);
  assert.deepEqual(samples(output, 'soun').samples.map(({ text }) => text), VIDEO.sound);
});

test('videos without sound, without B-frames and with one picture work', async () => {
  const after = samples(await joined(mp4({ pictures: ['only'] , codec: 'hvc1' }), mp4({ pictures: ['END'], codec: 'hvc1' })), 'vide');
  assert.deepEqual(after.samples, [{ text: 'END', decode: 0, shown: 0, key: true }, { text: 'only', decode: 256, shown: 256, key: true }]);
});

test('files that do not fit together are refused', async () => {
  const refused = async (video: Buffer, still: Buffer, reason: RegExp): Promise<void> => { await assert.rejects(joined(video, still), reason); };
  await refused(mp4(VIDEO), mp4({ ...STILL, config: 'other' }), /not encoded like the video/);
  await refused(mp4(VIDEO), mp4({ ...STILL, codec: 'hvc1' }), /not encoded like the video/);
  await refused(mp4(VIDEO), mp4({ ...STILL, size: [1280, 720] }), /not encoded like the video/);
  await refused(mp4(VIDEO), mp4({ ...STILL, timescale: 90_000 }), /another clock/);
  await refused(mp4(VIDEO), mp4({ ...STILL, keys: [2] }), /needs others/);
  await refused(mp4(VIDEO), mp4({ ...STILL, pictures: ['a', 'b', 'c'] }), /not in one piece/);
  await refused(mp4({ ...VIDEO, keys: [1, 2, 3, 4, 5] }), mp4(STILL), /only key pictures/);
  await refused(mp4({ ...VIDEO, indexLast: true }), mp4(STILL), /not at the start/);
  await refused(mp4({ ...VIDEO, extraTable: box('sdtp', u32(0)) }), mp4(STILL), /does not know: sdtp/);
});

test('damaged files are refused', async () => {
  const video = mp4(VIDEO);
  await assert.rejects(joined(Buffer.alloc(0), mp4(STILL)), /exactly one moov/);
  await assert.rejects(joined(video.subarray(0, video.length - 3), mp4(STILL)), /wrong size/);
  await assert.rejects(joined(Buffer.from('not a video at all'), mp4(STILL)), /wrong size/);
  await assert.rejects(joined(video, mp4(STILL).subarray(0, 40)), /wrong size|cut off/);
  await assert.rejects(joined(Buffer.concat([video, box('moof')]), mp4(STILL)), /in fragments/);
});
