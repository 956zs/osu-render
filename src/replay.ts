import { readFile } from 'node:fs/promises';
import { AppError } from './errors.js';
import { decodeLzma } from './lzma.js';
import type { ReplayMetadata } from './types.js';

const CHECKSUM = /^[a-f0-9]{32}$/i;
/** Time delta of the frame that holds the random seed. */
const SEED_FRAME = -12345;
/** osu!lazer keeps a small JSON with the mods and the hit counts at the end of a replay. */
const SCORE_INFO_BYTES_MAX = 256 * 1024;
/** osu! parks the cursor at y = -500 until the player has control. */
const PARKED_CURSOR_Y = -500;
const MODS: Array<[number, string]> = [
  [1, 'NF'], [2, 'EZ'], [4, 'TD'], [8, 'HD'], [16, 'HR'], [32, 'SD'],
  [64, 'DT'], [128, 'RX'], [256, 'HT'], [512, 'NC'], [1024, 'FL'], [2048, 'AT'],
  [4096, 'SO'], [8192, 'AP'], [16384, 'PF'], [32768, 'K4'], [65536, 'K5'],
  [131072, 'K6'], [262144, 'K7'], [524288, 'K8'], [1048576, 'FI'], [2097152, 'RD'],
  [4194304, 'CN'], [8388608, 'TP'], [16777216, 'K9'], [33554432, 'CO'],
  [67108864, 'K1'], [134217728, 'K2'], [268435456, 'K3'], [536870912, 'XH'],
  [1073741824, 'V2'], [2147483648, 'MR'],
];

class BinaryReader {
  private offset = 0;

  constructor(private readonly data: Buffer) {}

  private ensure(size: number): void {
    if (this.offset + size > this.data.length) throw new Error('unexpected end of replay');
  }

  uint8(): number { this.ensure(1); return this.data[this.offset++]; }
  uint16(): number { this.ensure(2); const value = this.data.readUInt16LE(this.offset); this.offset += 2; return value; }
  int32(): number { this.ensure(4); const value = this.data.readInt32LE(this.offset); this.offset += 4; return value; }
  int64(): bigint { this.ensure(8); const value = this.data.readBigInt64LE(this.offset); this.offset += 8; return value; }
  rest(): Buffer { return this.data.subarray(this.offset); }
  bytes(size: number): Buffer { this.ensure(size); const value = this.data.subarray(this.offset, this.offset + size); this.offset += size; return value; }

  osuString(): string {
    const marker = this.uint8();
    if (marker === 0) return '';
    if (marker !== 0x0b) throw new Error('invalid osu string marker');
    let length = 0;
    let shift = 0;
    for (let index = 0; index < 5; index += 1) {
      const part = this.uint8();
      length |= (part & 0x7f) << shift;
      if ((part & 0x80) === 0) return new TextDecoder().decode(this.bytes(length));
      shift += 7;
    }
    throw new Error('invalid osu string length');
  }
}

function formatMods(value: number): string {
  return MODS.filter(([bit]) => (value & bit) !== 0).map(([, name]) => name).join('');
}

/** What the player did: the result and the cursor's way across the playfield. */
export interface ReplayPlay {
  score: number;
  /** 0..1 */
  accuracy: number;
  maxCombo: number;
  /** Song time (ms) and playfield position (osu! pixels) of every cursor sample, in time order. */
  cursor: { t: number[]; x: number[]; y: number[] };
}

/** A mod as osu!lazer writes it: what it is called, and what the player set (nothing when it is as usual). */
export interface ReplayMod { acronym: string; settings: Record<string, unknown> }

/** Speed and difficulty a player set in osu!lazer, where a mod is more than on or off. Null: as map and mods say. */
export interface ModSettings { rate: number; approachRate: number | null; circleSize: number | null }

/** `rest` is what follows the input data: the online score id and, from osu!lazer, its score info. */
interface ParsedReplay { metadata: ReplayMetadata; accuracy: number; input: Buffer; rest: Buffer }

function parseBuffer(data: Buffer): ParsedReplay {
  try {
    const reader = new BinaryReader(data);
    const playMode = reader.uint8();
    const osuVersion = reader.int32();
    const beatmapChecksum = reader.osuString();
    const playerName = reader.osuString();
    const replayChecksum = reader.osuString();
    const great = reader.uint16();
    const ok = reader.uint16();
    const meh = reader.uint16();
    reader.uint16(); reader.uint16(); // geki and katu are already counted in great and ok
    const miss = reader.uint16();
    const score = reader.int32();
    const maxCombo = reader.uint16();
    reader.uint8();
    const modsValue = reader.int32() >>> 0;
    reader.osuString();
    const ticks = reader.int64();
    const compressedReplayBytes = reader.int32();
    if (compressedReplayBytes <= 0 || compressedReplayBytes > data.length) {
      throw new Error('replay input data is missing');
    }
    const input = reader.bytes(compressedReplayBytes);
    if (!CHECKSUM.test(beatmapChecksum)) throw new Error('invalid beatmap checksum');
    const objects = great + ok + meh + miss;
    return {
      metadata: {
        playMode, osuVersion, beatmapChecksum: beatmapChecksum.toLowerCase(), playerName,
        replayChecksum, score, maxCombo, mods: formatMods(modsValue),
        timestamp: fileTimeToUnixMs(ticks), compressedReplayBytes,
      },
      accuracy: objects > 0 ? (great * 300 + ok * 100 + meh * 50) / (objects * 300) : 0,
      input, rest: reader.rest(),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'invalid replay';
    throw new AppError('INVALID_REPLAY', message, 400);
  }
}

function fileTimeToUnixMs(ticks: bigint): number {
  const unixEpochTicks = 621355968000000000n;
  const millis = (ticks - unixEpochTicks) / 10000n;
  return Number(millis);
}

export async function parseReplayFile(filePath: string): Promise<ReplayMetadata> {
  const data = await readFile(filePath);
  return parseBuffer(data).metadata;
}

export function parseReplayBuffer(data: Buffer): ReplayMetadata {
  return parseBuffer(data).metadata;
}

/** Result and cursor of a replay; throws when its input data is damaged or unpacks to more than `maxInputBytes`. */
export function parseReplayPlay(data: Buffer, maxInputBytes: number, maxFrames: number): ReplayPlay {
  const { metadata, accuracy, input } = parseBuffer(data);
  return {
    score: metadata.score, accuracy, maxCombo: metadata.maxCombo,
    cursor: parseCursor(decodeLzma(input, maxInputBytes).toString('latin1'), maxFrames),
  };
}

/**
 * Mod settings of an osu!lazer replay, read as danser reads them: the last speed mod counts, a list of mods without one
 * plays at normal speed, unknown mods change nothing. Null when the replay has no such list; throws when it is damaged.
 */
export function parseModSettings(data: Buffer): ModSettings | null {
  const mods = lazerMods(parseBuffer(data).rest);
  if (mods.length === 0) return null;
  const result: ModSettings = { rate: 1, approachRate: null, circleSize: null };
  for (const { acronym, settings } of mods) {
    const value = (key: string, min: number, max: number): number | null => {
      const set = settings[key];
      return typeof set === 'number' ? Math.min(max, Math.max(min, set)) : null;
    };
    if (acronym === 'DT' || acronym === 'NC') result.rate = value('speed_change', 0.1, 10) ?? 1.5;
    if (acronym === 'HT' || acronym === 'DC') result.rate = value('speed_change', 0.1, 10) ?? 0.75;
    if (acronym === 'DA') {
      result.approachRate = value('approach_rate', -10, 11);
      result.circleSize = value('circle_size', 0, 11);
    }
  }
  return result;
}

/** All mods of a replay. osu!stable knows them only as on or off. Throws when what osu!lazer wrote is damaged. */
export function parseReplayMods(data: Buffer): ReplayMod[] {
  const { metadata, rest } = parseBuffer(data);
  const mods = lazerMods(rest);
  return mods.length ? mods : (metadata.mods.match(/../g) ?? []).map((acronym) => ({ acronym, settings: {} }));
}

/** The mods in the JSON that osu!lazer adds to a replay; none when there is no such list. */
function lazerMods(rest: Buffer): ReplayMod[] {
  const reader = new BinaryReader(rest);
  if (rest.length < 12) return []; // score id and length; replays of osu!stable end here
  reader.int64();
  const length = reader.int32();
  if (length <= 0) return [];
  const info: unknown = JSON.parse(decodeLzma(reader.bytes(length), SCORE_INFO_BYTES_MAX).toString('utf8'));
  const mods = isRecord(info) && Array.isArray(info.mods) ? info.mods.filter(isRecord) : [];
  return mods.map(({ acronym, settings }) => ({ acronym: String(acronym), settings: isRecord(settings) ? settings : {} }));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Frames are "ms since the last frame|x|y|keys,". The seed at the end and the jumps before the song are not movement.
 * What comes after `maxFrames` frames is left out.
 */
export function parseCursor(text: string, maxFrames: number): ReplayPlay['cursor'] {
  const cursor: ReplayPlay['cursor'] = { t: [], x: [], y: [] };
  let time = 0;
  for (let frame = 0, from = 0; frame < maxFrames && from < text.length; frame += 1) {
    const comma = text.indexOf(',', from);
    const end = comma < 0 ? text.length : comma;
    const [delta, x, y] = text.slice(from, end).split('|', 3).map(Number);
    from = end + 1;
    if (!Number.isFinite(delta) || !Number.isFinite(x) || !Number.isFinite(y) || delta === SEED_FRAME) continue;
    time += delta;
    if (y <= PARKED_CURSOR_Y || time < (cursor.t.at(-1) ?? Number.NEGATIVE_INFINITY)) continue;
    cursor.t.push(Math.round(time)); cursor.x.push(Math.round(x)); cursor.y.push(Math.round(y));
  }
  return cursor;
}
