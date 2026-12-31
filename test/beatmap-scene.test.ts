import assert from 'node:assert/strict';
import test from 'node:test';
import { backgroundName, circleRadius, hexColor, parseBeatmapScene, readColors, readPairs, readSections, songNames } from '../src/beatmap-scene.js';

const MAX = 1000;

function map(hitObjects: string[], extra: { difficulty?: string; timing?: string; colours?: string } = {}): string {
  return [
    'osu file format v14', '', '[Difficulty]', extra.difficulty ?? 'CircleSize:4\nOverallDifficulty:8\nApproachRate:9\nSliderMultiplier:1\nSliderTickRate:1',
    '', '[Events]', '//Background and Video events', '0,0,"BG.jpg",0,0', '', '[TimingPoints]', extra.timing ?? '0,500,4,2,1,60,1,0',
    '', '[Colours]', extra.colours ?? 'Combo2 : 0,128,255\nCombo1 : 255,64,0', '', '[HitObjects]', ...hitObjects, '',
  ].join('\r\n');
}

test('reads circles, sliders and spinners with their combos', () => {
  const scene = parseBeatmapScene(map([
    '100,100,1000,1,0', '200,100,1250,1,0', '50,200,1500,6,0,L|250:200,1,200', '256,192,3000,12,0,4500', '10,20,5000,1,0', '30,40,5200,37,0',
  ]), '', MAX);
  assert.deepEqual(scene.objects.map(({ kind, combo, number }) => [kind, combo, number]), [
    ['circle', 0, 1], ['circle', 0, 2], ['slider', 1, 1], ['spinner', 2, 1],
    // The first object after a spinner starts a combo, and type 37 (1 + 4 + 2 << 4) skips two colours.
    ['circle', 3, 1], ['circle', 6, 1],
  ]);
  assert.deepEqual([scene.objects[3].t, scene.objects[3].end], [3000, 4500]);
  assert.deepEqual(scene.colors, ['#ff4000', '#0080ff']);
  assert.equal(scene.truncated, false);
});

test('a slider lasts as long as its length, speed and repeats say', () => {
  const line = (slides: number, timing?: string) => parseBeatmapScene(map([`0,0,1000,2,0,L|200:0,${slides},200`], { timing }), '', MAX).objects[0];
  // 100 osu! pixels per beat of 500 ms.
  assert.equal(line(1).end, 2000);
  assert.equal(line(3).end, 4000);
  assert.deepEqual(line(1).ticks, [0.5]);
  // An inherited point of -50 doubles the speed.
  assert.equal(line(1, '0,500,4,2,1,60,1,0\n900,-50,4,2,1,60,0,0').end, 1500);
});

test('slider bodies follow their curve and end at the declared length', () => {
  const path = (curve: string, length: number) => parseBeatmapScene(map([`0,100,1000,2,0,${curve},1,${length}`]), '', MAX).objects[0].path!;
  const line = path('L|100:100', 100);
  assert.deepEqual([line.slice(0, 2), line.slice(-2)], [[0, 100], [100, 100]]);
  // Too short a curve goes on in its last direction, too long a one is cut.
  assert.deepEqual(path('L|100:100', 150).slice(-2), [150, 100]);
  assert.deepEqual(path('L|100:100', 40).slice(-2), [40, 100]);
  // A half circle over (50, 50) ends where it started, 100 further right.
  const arc = path('P|50:50|100:100', Math.PI * 50);
  assert.ok(Math.abs(arc.at(-2)! - 100) <= 1 && Math.abs(arc.at(-1)! - 100) <= 1, String(arc.slice(-2)));
  assert.equal(Math.min(...arc.filter((_, index) => index % 2 === 1)), 50);
  // Three points on one line are no circle; Bezier and Catmull stay between their points.
  assert.deepEqual(path('P|50:100|100:100', 100).slice(-2), [100, 100]);
  for (const type of ['B', 'C']) assert.ok(path(`${type}|50:0|100:100`, 120).every(Number.isInteger), type);
});

test('mods change radius, approach time and orientation', () => {
  const objects = ['100,100,1000,1,0', '0,100,2000,2,0,L|100:100,1,100'];
  const [plain, hardRock, easy, doubleTime] = ['', 'HR', 'EZ', 'HDDT'].map((mods) => parseBeatmapScene(map(objects), mods, MAX));
  assert.equal(plain.radius, 36.48);
  assert.ok(hardRock.radius < plain.radius && easy.radius > plain.radius);
  assert.ok(hardRock.preempt < plain.preempt && easy.preempt > plain.preempt);
  assert.equal(hardRock.objects[0].y, 284);
  assert.equal(hardRock.objects[1].path![1], 284);
  assert.deepEqual([plain.rate, doubleTime.rate], [1, 1.5]);
  assert.equal(circleRadius(9, 'HR'), circleRadius(10, ''));
});

test('stops at the object limit and says so', () => {
  const lines = Array.from({ length: 12 }, (_, index) => `${index},${index},${index * 100},1,0`);
  const cut = parseBeatmapScene(map(lines), '', 10);
  assert.equal(cut.objects.length, 10);
  assert.equal(cut.truncated, true);
  assert.equal(parseBeatmapScene(map(lines), '', 12).truncated, false);
});

test('survives empty and hostile files', () => {
  assert.deepEqual(parseBeatmapScene('', '', MAX).objects, []);
  const scene = parseBeatmapScene(map([
    'x,y,z,1', '1,2', '10,10,1000,2,0', '10,10,1000,2,0,B,1e9,1e9', `0,0,2000,2,0,B|${Array(5000).fill('9:9').join('|')},1,100000`,
    '0,0,3000,2,0,P|0:0|0:0,1,0', '5,5,4000,8,0,abc',
  ], { difficulty: 'CircleSize:99\nApproachRate:-4\nSliderMultiplier:0\nSliderTickRate:1000', timing: '0,0,4\nx,y\n0,-0.0001,4' }), '', MAX);
  assert.equal(scene.objects.length, 5);
  for (const object of scene.objects) {
    assert.ok(Number.isFinite(object.end) && object.end >= object.t, JSON.stringify(object).slice(0, 200));
    assert.ok((object.path?.length ?? 0) <= 2 * 161 && (object.slides ?? 0) <= 100 && (object.ticks?.length ?? 0) <= 32);
    assert.ok(object.path?.every(Number.isFinite) ?? true);
  }
  assert.ok(scene.radius > 0 && scene.preempt > 0);
  // Section names never reach the object prototype.
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(readSections('[__proto__]\npolluted:1\n').HitObjects, undefined);
});

test('finds the background picture among the events', () => {
  assert.equal(backgroundName(map([])), 'BG.jpg');
  assert.equal(backgroundName('[Events]\nVideo,0,"a.mp4"\nBackground,0,"sub\\my bg, final.png",0,0'), 'sub\\my bg, final.png');
  assert.equal(backgroundName('[Events]\n0,0,plain.png,0,0'), 'plain.png');
  for (const none of ['', '[Events]\n1,0,"a.mp4"', '[General]\n0,0,"bg.jpg"']) assert.equal(backgroundName(none), null);
});

test('reads colours and pairs', () => {
  assert.deepEqual(readColors(['Combo3:1,2,3', 'SliderBorder:9,9,9', 'Combo1 : 300,0,15', 'Combo2:nope']), ['#ff000f', '#010203']);
  assert.equal(hexColor([0, 127.6, -5]), '#008000');
  assert.deepEqual([...readPairs(['A : b:c', ':x', 'none', 'D:'])], [['A', 'b:c'], ['D', '']]);
  assert.equal(readPairs().size, 0);
});

test('a map says its own song names; missing ones are left to osu!', () => {
  assert.deepEqual(songNames('[Metadata]\nTitle: In your head \nTitleUnicode:x\nArtist:4get\n'), { title: 'In your head', artist: '4get' });
  assert.deepEqual(songNames('[Metadata]\nTitle:\n'), {});
  assert.deepEqual(songNames(''), {});
  assert.equal(songNames(`[Metadata]\nTitle:${'x'.repeat(5000)}`).title!.length < 5000, true);
});
