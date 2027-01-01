import assert from 'node:assert/strict';
import test from 'node:test';
import { appConfig } from '../src/app-config.js';
import { checkBattle, halfPatch, halfWidths, joinFilter, joinHalves, leadOfRight, sharedMods, sharedPatch, type JoinRequest } from '../src/battle.js';
import { parseOsuTiming } from '../src/danser-timeline.js';
import type { DanserTools } from '../src/platform.js';
import type { ToolOptions } from '../src/plugins/video-utils.js';
import { DEFAULT_RENDER_OPTIONS, RESOLUTION_DIMENSIONS, parseRenderOptions } from '../src/render-options.js';
import { OSU, SCORE_INFO, buildReplay } from './scene-files.js';

const HD = 8;
const HR = 16;
const DT = 64;
const NC = 512;
const LAZER = 30_000_001;
const code = (expected: string) => ({ code: expected });
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const any = (value: unknown): any => value;

test('two replays battle when map and speed are the same', () => {
  const first = buildReplay({ player: 'one', mods: DT });
  const [one, two] = checkBattle(first, buildReplay({ player: 'two', mods: DT + NC + HR }));
  assert.deepEqual([one.playerName, one.mods, two.playerName, two.mods], ['one', 'DT', 'two', 'HRDTNC']);
  assert.throws(() => checkBattle(first, buildReplay({ player: 'one', mods: DT })), code('BATTLE_SAME_REPLAY'));
  assert.throws(() => checkBattle(first, buildReplay({ checksum: 'f'.repeat(32), mods: DT })), code('BATTLE_OTHER_MAP'));
  assert.throws(() => checkBattle(first, buildReplay({ mods: 0 })), code('BATTLE_OTHER_SPEED'));
  assert.throws(() => checkBattle(first, buildReplay({ mods: DT, scoreInfo: SCORE_INFO.adjusted })), code('BATTLE_OTHER_SPEED'), 'DT at 1.2 is not DT at 1.5');
  assert.throws(() => checkBattle(buildReplay({ playMode: 1 }), buildReplay({ playMode: 1, player: 'two' })), code('UNSUPPORTED_MODE'));
  assert.throws(() => checkBattle(first, Buffer.from('no replay')), code('INVALID_REPLAY'));
});

test('speed settings that cannot be read do not stop a battle: the mods say the speed', () => {
  assert.equal(checkBattle(buildReplay({ mods: 0 }), buildReplay({ mods: 0, scoreInfo: Buffer.from([1, 2, 3]) })).length, 2);
});

test('the halves have even widths that fill the picture at every resolution', () => {
  for (const { width } of Object.values(RESOLUTION_DIMENSIONS)) {
    const [left, right] = halfWidths(width);
    assert.equal(left + right, width);
    assert.deepEqual([left % 2, right % 2], [0, 0], String(width));
    assert.ok(Math.abs(left - right) <= 2, String(width));
  }
});

test('a half is as wide as half the picture, keeps its sound readable and names its player', () => {
  const options = parseRenderOptions('{"cursorRainbow":true,"showScoreboard":false,"musicVolume":70,"backgroundDim":55}');
  const [left, right] = [any(halfPatch(options, 'h264_qsv', 0)), any(halfPatch(options, 'h264_qsv', 1))];
  assert.deepEqual([left.Recording.FrameWidth, left.Recording.FrameHeight, left.Recording.Container], [960, 1080, 'mkv']);
  assert.equal(left.Recording.aac.AdditionalOptions, '-c:a copy');
  assert.deepEqual([left.Audio.MusicVolume, right.Audio.MusicVolume], [0.7, 0], 'the song plays once');
  assert.deepEqual([left.Audio.SampleVolume, right.Audio.SampleVolume], [0.5, 0.5]);
  assert.deepEqual([left.Cursor.Colors.BaseColor.Hue, right.Cursor.Colors.BaseColor.Hue, left.Cursor.Colors.EnableRainbow], [205, 0, false]);
  assert.deepEqual(left.Gameplay.ScoreBoard, { Show: true, HideOthers: true, ShowAvatars: false });
  assert.equal(left.Playfield.Background.Dim.Normal, 0.55, 'the settings of the render stay');
  const usual = appConfig.speedProfiles.families.qsv;
  assert.equal(left.Recording.h264_qsv[usual.qualityKey], usual.balanced.quality - appConfig.battle.halfQualityStep);
  assert.equal(any(halfPatch(options, 'unknown', 0)).Recording.FrameWidth, 960);
});

test('on one playfield the first player stays blue, whoever has the higher score', () => {
  const play = (score: number, osuVersion = LAZER) => ({ player: 'p', score, osuVersion });
  const patch = (one: object, two: object) => any(sharedPatch({ ...DEFAULT_RENDER_OPTIONS, useSkinCursor: true }, 'libx264', checkBattle(buildReplay(one), buildReplay({ ...two, player: 'q' }))));
  const hues = ({ Cursor }: any) => [Cursor.Colors.BaseColor.Hue, Cursor.Colors.BaseColor.Hue + Cursor.TagColorOffset];
  assert.deepEqual(hues(patch(play(2), play(1))), [205, 0]);
  assert.deepEqual(hues(patch(play(1), play(2))), [0, 205], 'danser puts the higher score first');
  const even = patch(play(1), play(1));
  assert.deepEqual(hues(even), [205, 0]);
  assert.deepEqual([even.Knockout.Mode, even.Knockout.MinCursorSize, even.Knockout.MaxCursorSize], [3, 12, 12]);
  assert.equal(even.Skin.Cursor.UseSkinCursor, false, 'two skin cursors cannot be told apart');
  assert.equal(even.Recording.FrameWidth, 1920);
  assert.equal(even.Knockout.SortBy, 'Score');
  assert.equal(patch(play(1), play(1, 20250101)).Knockout.SortBy, 'PP', 'scores of osu!stable and osu!lazer cannot be compared');
});

test('the map is played with the mods both have', () => {
  const names = (one: object, two: object) => sharedMods(buildReplay(one), buildReplay(two)).map(({ acronym }) => acronym);
  assert.deepEqual(names({ mods: HD + HR }, { mods: HD }), ['HD']);
  assert.deepEqual(names({ mods: 1 }, { mods: 1 }), [], 'NF changes nothing that can be seen');
  assert.deepEqual(names({ mods: DT + NC }, { mods: DT }), ['DT'], 'NC and DT are the same speed');
  const adjusted = { scoreInfo: SCORE_INFO.adjusted };
  assert.deepEqual(sharedMods(buildReplay(adjusted), buildReplay(adjusted)), [
    { acronym: 'DT', settings: { speed_change: 1.2 } }, { acronym: 'DA', settings: { approach_rate: 10.5, circle_size: 2 } },
  ]);
  assert.deepEqual(names(adjusted, { mods: DT }), ['DT'], 'DA of one player stays with this player');
});

test('the half that starts earlier is cut, so that both show the same moment', () => {
  const timing = { timing: parseOsuTiming(OSU), quickstart: true, settings: {} };
  const plain = buildReplay({ mods: 0 });
  const hard = buildReplay({ mods: HR });
  assert.equal(leadOfRight([plain, plain], timing), 0);
  const lead = leadOfRight([plain, hard], timing);
  assert.equal(lead, 150, 'AR 9 shows circles 600 ms ahead, AR 10 450 ms');
  assert.equal(leadOfRight([hard, plain], timing), -lead);
  const fast = [buildReplay({ mods: DT }), buildReplay({ mods: DT + HR })] as const;
  assert.equal(leadOfRight(fast, timing), lead / 1.5, 'at 1.5 times the speed the video is shorter');
  assert.match(joinFilter(150, 60), /\[0:v\]fps=60,trim=start_frame=9,setpts=N\[v0\];\[0:a\]atrim=start=0\.150000/);
  assert.match(joinFilter(150, 60), /\[1:v\]fps=60,trim=start_frame=0,/);
  assert.match(joinFilter(-150, 60), /\[0:v\]fps=60,trim=start_frame=0,.*\[1:v\]fps=60,trim=start_frame=9,/);
  assert.match(joinFilter(4, 60), /start_frame=0,.*start_frame=0,/, 'less than half a frame is nothing');
});

test('joining says how far it is and takes libx264 when the hardware encoder fails', async () => {
  const calls: string[][] = [];
  const seen: number[] = [];
  const request: JoinRequest = {
    left: 'l.mkv', right: 'r.mkv', output: 'o.mp4', leadMs: 0, fps: 60, frames: 200, options: DEFAULT_RENDER_OPTIONS, encoder: 'h264_qsv',
    tools: { ffmpeg: 'ffmpeg', libraryDirs: [] } as unknown as DanserTools, platform: 'linux', timeoutMs: 1000, onProgress: (share) => seen.push(share),
    runTool: async (_command: string, args: string[], options: ToolOptions) => {
      calls.push(args);
      if (args.includes('h264_qsv')) return { code: 1, output: 'no device\n' };
      options.onOutput?.('frame=50\nfps=10\nframe=100\n');
      options.onOutput?.('progress=continue\n');
      options.onOutput?.('frame=  210\n');
      return { code: 0, output: '' };
    },
  };
  await joinHalves(request);
  assert.deepEqual(seen, [0.5, 1]);
  assert.deepEqual(calls.map((args) => args[args.indexOf('-c:v') + 1]), ['h264_qsv', 'libx264']);
  assert.equal(calls[1].at(-1), 'o.mp4');
  await assert.rejects(joinHalves({ ...request, runTool: async () => ({ code: 1, output: 'first\nlast words\n' }) }), /ffmpeg \(libx264\) exited with 1: last words/);
});
