import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

interface Scene { colors: string[]; preempt: number; objects: object[]; timeline: { startMs: number; prerollMs: number; rate: number } | null }
interface ScenePage {
  BUILT_IN_SKIN: { colors: string[] };
  mix(from: string, to: string, share: number): string;
  comboColors(scene: Scene | null, skin: { colors: string[] }, options: object): string[];
  songSpan(scene: Scene, videoMs?: number): { start: number; end: number };
  songTime(timeline: NonNullable<Scene['timeline']>, videoMs: number): number;
  bestMoment(scene: Scene): number;
  skipBreak(scene: Scene, time: number): number;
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
