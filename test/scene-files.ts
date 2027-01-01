/** Small invented map, replay and picture for the tests of what the page draws. */

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

export const CHECKSUM = '0123456789abcdef0123456789abcdef';

export const OSU = `osu file format v14

[Difficulty]
CircleSize:4
OverallDifficulty:8
ApproachRate:9
SliderMultiplier:1
SliderTickRate:1

[Events]
0,0,"BG.png",0,0

[TimingPoints]
0,500,4,2,1,60,1,0

[Colours]
Combo1 : 255,64,0

[HitObjects]
100,100,3000,1,0
200,100,3500,2,0,L|300:100,1,100
`;

/**
 * Cursor input packed by `xz --format=lzma`:
 * "0|256|-500|0,-1|256|-500|0,16|100.5|200.25|1,16|110|210|1,-8|9|9|0,-12345|0|0|4711,"
 */
export const REPLAY_INPUT = Buffer.from(
  'XQAAAAT//////////wAYHwJDUQO0AFVX2FOrBI1oAoqPzM5XiU482Cvd3F3HPl9fC4ALZbjqWj1PQSRbLKzDG7/jXj77gISXx3eEUfzBTYA=', 'base64');

const packed = (base64: string): Buffer => Buffer.from(base64, 'base64');

/** Score infos of osu!lazer replays, packed by `xz --format=lzma`. */
export const SCORE_INFO = {
  /** {"online_id":7,"mods":[{"acronym":"DT","settings":{"speed_change":1.2}},{"acronym":"DA","settings":{"approach_rate":10.5,"circle_size":2}}]} */
  adjusted: packed('XQAAgAD//////////wA9iInnI/ZsWfQmC3pS+6XOqoNsjzNRqhqaDkE5ExreYQY+IGx8M0MsNuypcZxaDWr+epTsnxE+4Hoc8ClVfIQ41HU9/qfDflnc2yUERCddafIgcjS8isHdVbdO59noc5bc9ShWUIbjsMf0/0mS1/3XuwA='),
  /** {"mods":[{"acronym":"HD"}]} */
  hidden: packed('XQAAgAD//////////wA9iImnM6k3P/XEghJ2CoyRHaMBmhTYLSEYdm10iSQI7//9ytwA'),
  /** {"mods":[{"acronym":"HT","settings":{"speed_change":0}},{"acronym":"NC"},{"acronym":"DA","settings":{"approach_rate":"x"}},null]} */
  odd: packed('XQAAgAD//////////wA9iImnM6k3P/XEghJ2CoyRHaMBmhTYLSZLzQS1b4hYQuZOEKagd/a53jE9UXu7qWRqE1ln5hSK+YSM1QcLWEgCIcjpTMtaWXwyl6Ae1py1rtupimLcUJA2EpqtwID+3WeA'),
  /** {"online_id":7,"mods":[]} */
  none: packed('XQAAgAD//////////wA9iInnI/ZsWfQmC3pS+6XOqoNsjzNRqhqYasdMz1P//nMcAA=='),
};

function osuString(value: string): Buffer {
  const bytes = Buffer.from(value);
  return Buffer.concat([Buffer.from([0x0b, bytes.length]), bytes]);
}

export interface ReplayParts {
  /** 300s, 100s, 50s, gekis, katus, misses. */
  counts?: readonly [number, number, number, number, number, number];
  player?: string;
  checksum?: string;
  score?: number;
  osuVersion?: number;
  mods?: number;
  playMode?: number;
  input?: Buffer;
  /** Appended with an online score id, as osu!lazer does; without it the replay ends after the input. */
  scoreInfo?: Buffer;
}

export function buildReplay({
  counts = [0, 0, 0, 0, 0, 0], player = 'player', checksum = CHECKSUM, score = 123456, osuVersion = 20250101, mods = 8, playMode = 0,
  input = Buffer.from([1, 2, 3]), scoreInfo,
}: ReplayParts = {}): Buffer {
  const header = Buffer.alloc(5);
  header.writeUInt8(playMode, 0);
  header.writeInt32LE(osuVersion, 1);
  const fixed = Buffer.alloc(2 * 6 + 4 + 2 + 1 + 4);
  counts.forEach((count, index) => fixed.writeUInt16LE(count, index * 2));
  fixed.writeInt32LE(score, 12);
  fixed.writeUInt16LE(321, 16);
  fixed.writeUInt8(1, 18);
  fixed.writeUInt32LE(mods, 19);
  const ticks = Buffer.alloc(8);
  ticks.writeBigInt64LE(638700000000000000n);
  const length = Buffer.alloc(4);
  length.writeInt32LE(input.length);
  const infoLength = Buffer.alloc(4);
  infoLength.writeInt32LE(scoreInfo?.length ?? 0);
  return Buffer.concat([
    header, osuString(checksum), osuString(player), osuString('fedcba9876543210fedcba9876543210'), fixed, Buffer.from([0]), ticks, length, input,
    ...(scoreInfo ? [Buffer.alloc(8), infoLength, scoreInfo] : []),
  ]);
}

/** An empty WAV file. */
export const WAV = Buffer.concat([Buffer.from('RIFF'), Buffer.from([36, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.alloc(28)]);
