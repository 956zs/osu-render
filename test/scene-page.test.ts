import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

interface Scene { colors: string[]; preempt: number; objects: object[]; timeline: { startMs: number; prerollMs: number; rate: number } | null }
interface ScenePage {
  BUILT_IN_SKIN: { colors: string[] };
  mix(from: string, to: string, share: number): string;
  comboColors(scene: Scene | null, skin: { colors: string[] }, options: object): string[];
  lightened(color: string, least: number): string;
  stripBars(objects: Array<{ t: number; combo: number }>, span: { start: number; end: number }, count: number): Array<{ count: number; combo: number }>;
  songSpan(scene: Scene, videoMs?: number): { start: number; end: number };
  songTime(timeline: NonNullable<Scene['timeline']>, videoMs: number): number;
  bestMoment(scene: Scene): number;
  skipBreak(scene: Scene, time: number): number;
  Stage: new (playfield: object, backdrop: object) => {
    spare: boolean; frame: number;
    show(scene: Scene, image: null): void; play(from: number): void; touch(): void; tick(now: number): void;
  };
}

// The page has no bundler: public/scene.js is imported here as the browser imports it.
const page = await import(pathToFileURL(path.resolve('public/scene.js')).href) as ScenePage;
const circle = (t: number) => ({ kind: 'circle', t, end: t, x: 0, y: 0 });
const slider = (t: number, end: number) => ({ ...circle(t), kind: 'slider', end, path: new Array(24).fill(0) });
const scene = (objects: object[], rest: Partial<Scene> = {}): Scene => ({ colors: [], preempt: 600, objects, timeline: null, ...rest });

test('mix goes from one colour to the other', () => {
  assert.equal(page.mix('#000000', '#ffffff', 0), '#000000');
  assert.equal(page.mix('#000000', '#ffffff', 1), '#ffffff');
  assert.equal(page.mix('#0a0000', '#140000', 0.5), '#0f0000');
});

test('combo colours: map first, then skin, then osu!, as the options say', () => {
  const map = scene([], { colors: ['#010101'] });
  const skin = { colors: ['#020202'] };
  assert.deepEqual(page.comboColors(map, skin, {}), ['#010101']);
  assert.deepEqual(page.comboColors(map, skin, { useBeatmapColors: false }), ['#020202']);
  assert.deepEqual(page.comboColors(null, skin, {}), ['#020202']);
  assert.equal(page.comboColors(map, skin, { useBeatmapColors: false, useSkinColors: false }).length, 4);
  assert.equal(page.comboColors(scene([]), page.BUILT_IN_SKIN, {}).length, 4);
});

test('song time runs at normal speed before the song and at the mod speed after it', () => {
  const timeline = { startMs: 1000, prerollMs: 500, rate: 1.5 };
  assert.deepEqual([0, 500, 1500].map((ms) => page.songTime(timeline, ms)), [1000, 1500, 3000]);
});

test('the span covers the song until the video says how long it is', () => {
  const objects = [circle(2000), slider(3000, 4000)];
  assert.deepEqual(page.songSpan(scene(objects)), { start: 1400, end: 5000 });
  const timeline = { startMs: 1000, prerollMs: 0, rate: 1 };
  assert.deepEqual(page.songSpan(scene(objects, { timeline }), 6000), { start: 1000, end: 7000 });
  assert.deepEqual(page.songSpan(scene([])), { start: -600, end: 400 });
});

test('the moment shown on its own lies inside a slider in the middle of the map', () => {
  assert.equal(page.bestMoment(scene([])), 0);
  assert.equal(page.bestMoment(scene([circle(1000)])), 880);
  const time = page.bestMoment(scene([circle(0), slider(4000, 5000), circle(5200), circle(10000)]));
  assert.ok(time > 4000 && time < 5000, String(time));
});

/** A stage on canvases without a size that only count how often they are drawn. */
function countingStage(): { stage: InstanceType<ScenePage['Stage']>; draws: () => number; box: { bottom: number } } {
  let draws = 0;
  Object.assign(globalThis, {
    window: { matchMedia: () => ({ matches: false, addEventListener: () => undefined }), devicePixelRatio: 1 },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => undefined,
  });
  const box = { bottom: 900 };
  const canvas = { clientWidth: 0, clientHeight: 0, getBoundingClientRect: () => box, addEventListener: () => undefined, getContext: () => ({ setTransform: () => undefined, clearRect: () => { draws += 1; } }) };
  const stage = new page.Stage(canvas, canvas);
  stage.show(scene([circle(1000), circle(2000)]), null);
  stage.play(1000);
  draws = 0;
  return { stage, draws: () => draws, box };
}

test('the play is drawn about 60 times a second at most, and half as often while a render runs', () => {
  for (const [spare, least, most] of [[false, 50, 85], [true, 20, 34]] as const) {
    const { stage, draws } = countingStage();
    stage.spare = spare;
    const start = performance.now();
    for (let frame = 1; frame <= 165; frame += 1) stage.tick(start + frame * 1000 / 165);
    assert.ok(draws() >= least && draws() <= most, `${draws()} pictures in a second, spare ${spare}`);
  }
});

test('the play stands still after a minute without a hand on the page and goes on with the next one', () => {
  const { stage, draws } = countingStage();
  const start = performance.now();
  stage.tick(start + 59_000);
  assert.equal(draws(), 1);
  stage.tick(start + 61_000);
  assert.equal(draws(), 1);
  assert.equal(stage.frame, 0, 'no further frame is asked for');
  stage.touch();
  assert.equal(stage.frame, 1);
  stage.tick(performance.now() + 20);
  assert.equal(draws(), 2);
});

test('nothing is drawn while the play is scrolled out of the window', () => {
  const { stage, draws, box } = countingStage();
  const start = performance.now();
  box.bottom = 0;
  stage.tick(start + 20); stage.tick(start + 40);
  assert.equal(draws(), 0);
  assert.equal(stage.frame, 1, 'it waits for the way back');
  box.bottom = 200;
  stage.tick(start + 60);
  assert.equal(draws(), 1);
});

test('a preview goes over breaks, not over short pauses', () => {
  const map = scene([circle(1000), circle(2000), slider(9000, 9500)]);
  assert.equal(page.skipBreak(map, 1000), 1000);
  assert.equal(page.skipBreak(map, 1300), 1300);
  assert.equal(page.skipBreak(map, 2100), 2100);
  assert.equal(page.skipBreak(map, 2300), 8400);
  assert.equal(page.skipBreak(map, 8000), 8000);
  assert.equal(page.skipBreak(map, 20000), 20000);
  assert.equal(page.skipBreak(scene([]), 5), 5);
});

test('the song is cut into equal parts with the number of their objects', () => {
  const objects = [{ t: 0, combo: 0 }, { t: 10, combo: 0 }, { t: 55, combo: 1 }, { t: 99, combo: 2 }, { t: 100, combo: 3 }, { t: 900, combo: 4 }, { t: -5, combo: 5 }];
  assert.deepEqual(page.stripBars(objects.slice(0, 5), { start: 0, end: 100 }, 4), [{ count: 2, combo: 0 }, { count: 0, combo: 0 }, { count: 1, combo: 1 }, { count: 2, combo: 3 }]);
  assert.deepEqual(page.stripBars(objects.slice(5), { start: 0, end: 100 }, 2), [{ count: 0, combo: 0 }, { count: 0, combo: 0 }], 'not in the video');
  assert.deepEqual(page.stripBars([], { start: 0, end: 1 }, 0), [{ count: 0, combo: 0 }]);
});

test('dark combo colours get lighter, light ones and other values stay', () => {
  assert.equal(page.lightened('#000000', 120), '#787878');
  assert.equal(page.lightened('#ffc000', 120), '#ffc000');
  assert.match(page.lightened('#7a1f2b', 120), /^#[\da-f]{6}$/);
  assert.notEqual(page.lightened('#7a1f2b', 120), '#7a1f2b');
  assert.equal(page.lightened('red', 120), 'red');
});
