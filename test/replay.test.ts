import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCursor, parseModSettings, parseReplayBuffer, parseReplayMods, parseReplayPlay } from '../src/replay.js';
import { REPLAY_INPUT, SCORE_INFO, buildReplay } from './scene-files.js';

const MAX_FRAMES = 1000;

test('parses stable replay metadata', () => {
  const replay = parseReplayBuffer(buildReplay());
  assert.equal(replay.playMode, 0);
  assert.equal(replay.playerName, 'player');
  assert.equal(replay.score, 123456);
  assert.equal(replay.maxCombo, 321);
  assert.equal(replay.mods, 'HD');
  assert.equal(replay.compressedReplayBytes, 3);
});

test('preserves unsupported mode for boundary validation', () => {
  assert.equal(parseReplayBuffer(buildReplay({ playMode: 3 })).playMode, 3);
});

test('reads result and cursor of a play', () => {
  const play = parseReplayPlay(buildReplay({ counts: [90, 6, 2, 11, 3, 2], input: REPLAY_INPUT }), 1024, MAX_FRAMES);
  assert.equal(play.score, 123456);
  assert.equal(play.maxCombo, 321);
  // Gekis and katus are already counted among the 300s and 100s.
  assert.equal(play.accuracy, (90 * 300 + 6 * 100 + 2 * 50) / (100 * 300));
  assert.deepEqual(play.cursor, { t: [15, 31], x: [101, 110], y: [200, 210] });
  assert.equal(parseReplayPlay(buildReplay({ input: REPLAY_INPUT }), 1024, MAX_FRAMES).accuracy, 0);
});

test('a play with damaged or oversized input throws', () => {
  assert.throws(() => parseReplayPlay(buildReplay(), 1024, MAX_FRAMES), /LZMA/);
  assert.throws(() => parseReplayPlay(buildReplay({ input: REPLAY_INPUT }), 10, MAX_FRAMES), /too large/);
  assert.throws(() => parseReplayPlay(Buffer.alloc(3), 1024, MAX_FRAMES));
});

test('reads all mods, with what was set in osu!lazer', () => {
  const read = (parts: Parameters<typeof buildReplay>[0]) => parseReplayMods(buildReplay(parts));
  assert.deepEqual(read({ mods: 0 }), []);
  assert.deepEqual(read({ mods: 8 + 64 + 512 }), [{ acronym: 'HD', settings: {} }, { acronym: 'DT', settings: {} }, { acronym: 'NC', settings: {} }]);
  assert.deepEqual(read({ scoreInfo: SCORE_INFO.adjusted }), [
    { acronym: 'DT', settings: { speed_change: 1.2 } }, { acronym: 'DA', settings: { approach_rate: 10.5, circle_size: 2 } },
  ]);
  assert.deepEqual(read({ mods: 16, scoreInfo: SCORE_INFO.none }), [{ acronym: 'HR', settings: {} }], 'without a list the header counts');
  assert.throws(() => read({ scoreInfo: Buffer.from([1, 2, 3]) }));
});

test('reads the speed and the difficulty a player set in osu!lazer', () => {
  const read = (scoreInfo?: Buffer) => parseModSettings(buildReplay({ scoreInfo }));
  assert.deepEqual(read(SCORE_INFO.adjusted), { rate: 1.2, approachRate: 10.5, circleSize: 2 });
  assert.deepEqual(read(SCORE_INFO.hidden), { rate: 1, approachRate: null, circleSize: null });
  assert.deepEqual(read(SCORE_INFO.odd), { rate: 1.5, approachRate: null, circleSize: null }, 'the last speed mod counts, junk does not');
});

test('replays without mod settings say so, damaged ones throw', () => {
  assert.equal(parseModSettings(buildReplay()), null);
  for (const scoreInfo of [Buffer.alloc(0), SCORE_INFO.none]) assert.equal(parseModSettings(buildReplay({ scoreInfo })), null);
  const replay = buildReplay({ scoreInfo: SCORE_INFO.adjusted });
  assert.equal(parseModSettings(replay.subarray(0, -SCORE_INFO.adjusted.length - 1)), null, 'no length');
  assert.throws(() => parseModSettings(replay.subarray(0, -1)));
  assert.throws(() => parseModSettings(buildReplay({ scoreInfo: Buffer.alloc(40, 1) })));
  assert.equal(parseReplayBuffer(replay.subarray(0, -1)).playerName, 'player', 'the upload does not depend on them');
});

test('the cursor skips parked positions, jumps back in time, the seed and junk', () => {
  assert.deepEqual(parseCursor('5|1|2|0,x|y,10|3|4|0,-3|5|6|0,,1|7|8|0,-12345|0|0|99,', MAX_FRAMES), { t: [5, 15], x: [1, 3], y: [2, 4] });
  assert.deepEqual(parseCursor('', MAX_FRAMES), { t: [], x: [], y: [] });
  assert.deepEqual(parseCursor('5|1|2|0,10|3|4|0', MAX_FRAMES), { t: [5, 15], x: [1, 3], y: [2, 4] }, 'no comma at the end');
});

test('the cursor stops at the frame limit, whatever the frames hold', () => {
  assert.deepEqual(parseCursor('5|1|2|0,10|3|4|0,10|5|6|0,', 2), { t: [5, 15], x: [1, 3], y: [2, 4] });
  assert.deepEqual(parseCursor(',,5|1|2|0,', 2), { t: [], x: [], y: [] });
});
