import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

interface PlayObject { kind: string; t: number; end: number; x: number; y: number; path?: number[]; slides?: number; combo: number; number: number }
interface PracticeScene { objects: PlayObject[]; radius: number; preempt: number; opening: number; play: { cursor: { t: number[]; x: number[]; y: number[] } } }
interface Hands {
  combo: number; done: number; accuracy: number; playing: boolean; marks: Array<{ points: number }>;
  press(x: number, y: number, time: number): boolean; advance(x: number, y: number, time: number): void; loop(): void; struck(index: number): number;
}
interface PracticePage {
  practiceScene(): PracticeScene;
  ballOf(object: PlayObject, time: number): [number, number];
  hitTimes(objects: Array<Partial<PlayObject>>): number[];
  Hands: new (scene: PracticeScene, sounds?: { onHit?: () => void; onBreak?: () => void }) => Hands;
}

const { practiceScene, ballOf, hitTimes, Hands } = await import(pathToFileURL(path.resolve('public/practice.js')).href) as PracticePage;
const scene = practiceScene();
const { objects } = scene;
const songEnd = objects.at(-1)!.end + 1000;

/** Where the cursor of the pattern is at a time. */
function cursorAt(time: number): [number, number] {
  const { t, x, y } = scene.play.cursor;
  const after = t.findIndex((moment) => moment > time);
  const index = Math.max(0, (after < 0 ? t.length : after) - 1);
  return [x[index], y[index]];
}

/** Goes along with the pattern, pressing `late` ms after each object. */
function playThrough(hands: Hands, late = 0, from = 0): void {
  let next = objects.findIndex((object) => object.t + late >= from);
  for (let time = from; time < songEnd; time += 4) {
    while (next < objects.length && objects[next].t + late <= time) { hands.press(objects[next].x, objects[next].y, time); next += 1; }
    hands.advance(...cursorAt(time), time);
  }
}

test('the pattern stays on the playfield, in order, and its cursor meets every object', () => {
  assert.ok(objects.length > 40);
  objects.forEach((object, index) => {
    assert.ok(object.t >= (objects[index - 1]?.t ?? 0), 'in order');
    const points = object.path ?? [object.x, object.y];
    for (let at = 0; at < points.length; at += 2) assert.ok(points[at] >= 0 && points[at] <= 512 && points[at + 1] >= 0 && points[at + 1] <= 384, `object ${index} leaves the playfield`);
    const [x, y] = cursorAt(object.t);
    assert.ok(Math.hypot(x - object.x, y - object.y) < scene.radius, `the cursor misses object ${index}`);
  });
  assert.ok(scene.opening > objects[0].t && scene.opening < objects.at(-1)!.t);
});

test('the ball goes to the end of a slider and back as often as it says', () => {
  const slider = { kind: 'slider', t: 0, end: 200, x: 0, y: 0, path: [0, 0, 10, 0, 20, 0], slides: 2, combo: 0, number: 1 };
  assert.deepEqual([-5, 0, 50, 100, 150, 200, 900].map((time) => ballOf(slider, time)[0]), [0, 0, 10, 20, 10, 0, 0]);
});

test('a circle sounds once, a slider at its head and at every end it reaches', () => {
  assert.deepEqual(hitTimes([]), []);
  assert.deepEqual(hitTimes([{ kind: 'circle', t: 10, end: 10 }, { kind: 'slider', t: 20, end: 60, slides: 2 }, { kind: 'circle', t: 50, end: 50 }]), [10, 20, 40, 50, 60]);
  assert.ok(hitTimes(objects).every((time, index, all) => time >= (all[index - 1] ?? 0)));
});

test('hits on time keep the combo and are worth everything', () => {
  let hits = 0;
  const hands = new Hands(scene, { onHit: () => { hits += 1; } });
  playThrough(hands);
  assert.equal(hands.done, objects.length);
  assert.equal(hands.accuracy, 1);
  assert.equal(hands.combo, objects.reduce((sum, object) => sum + (object.kind === 'slider' ? 2 : 1), 0));
  assert.equal(hits, hands.combo);
});

test('late hits are worth less, and hits far too late are none', () => {
  const late = new Hands(scene);
  playThrough(late, 80);
  assert.ok(late.accuracy < 0.8 && late.accuracy > 0.3, String(late.accuracy));
  const [first] = objects;
  const hands = new Hands(scene);
  assert.equal(hands.press(first.x, first.y, first.t + 171), false);
  assert.equal(hands.press(first.x, first.y, first.t - 171), false);
  assert.equal(hands.press(first.x + scene.radius + 1, first.y, first.t), false, 'beside the circle');
  assert.equal(hands.press(first.x, first.y, first.t), true);
  assert.equal(hands.press(first.x, first.y, first.t), false, 'a circle is hit once');
});

test('nothing is missed before the first press; from then on the combo can break', () => {
  let breaks = 0;
  const hands = new Hands(scene, { onBreak: () => { breaks += 1; } });
  const start = objects[4];
  for (let time = 0; time < start.t; time += 4) hands.advance(0, 0, time);
  assert.deepEqual([hands.playing, hands.done, hands.marks.length], [false, 0, 0]);
  assert.equal(hands.struck(0), objects[0].t, 'the pattern plays itself');
  playThrough(hands, 0, start.t);
  assert.ok(hands.playing && hands.accuracy === 1 && hands.combo > 10);
  hands.loop();
  assert.ok(hands.combo > 10, 'the combo goes on when the pattern starts again');
  for (let time = 0; time < objects[3].end; time += 4) hands.advance(-500, -500, time);
  assert.deepEqual([hands.combo, breaks], [0, 1]);
  assert.ok(hands.accuracy < 1);
});
