import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SKIN_ELEMENTS, parseSkinIni, readSkinPreview, skinElementFile } from '../src/skin-preview.js';
import { PNG } from './scene-files.js';

async function withSkin(files: Record<string, string | Buffer>, run: (skin: string) => Promise<void>): Promise<void> {
  const skin = await realpath(await mkdtemp(path.join(os.tmpdir(), 'osu-render-skin-')));
  try {
    await Promise.all(Object.entries(files).map(([name, data]) => writeFile(path.join(skin, name), data)));
    await run(skin);
  } finally { await rm(skin, { recursive: true, force: true }); }
}

test('reads colours, digits and overlap from skin.ini', () => {
  const { preview, digitPrefix } = parseSkinIni([
    '[General]', 'Name: Test', '[Colours]', 'Combo2: 0,0,255', 'Combo1: 255,0,0', 'SliderBorder: 10, 20, 30', 'SliderTrackOverride: 1,2,3',
    '[Fonts]', 'HitCirclePrefix: score // digits', 'HitCircleOverlap: 7',
  ].join('\n'));
  assert.deepEqual(preview, { colors: ['#ff0000', '#0000ff'], sliderBorder: '#0a141e', sliderTrack: '#010203', overlap: 7 });
  assert.equal(digitPrefix, 'score');
});

test('falls back to osu! defaults for a missing or broken skin.ini', () => {
  const none = { preview: { colors: [], sliderBorder: null, sliderTrack: null, overlap: -2 }, digitPrefix: 'default' };
  assert.deepEqual(parseSkinIni(''), none);
  assert.deepEqual(parseSkinIni('[Colours]\nCombo1: red\nSliderBorder: 1,2\n[Fonts]\nHitCirclePrefix:\nHitCircleOverlap: x'), none);
});

test('lists the pictures a skin brings, @2x first', async () => {
  await withSkin({ 'HitCircle.png': PNG, 'hitcircle@2x.png': PNG, 'sliderb0.png': PNG, 'cursor.jpg': PNG, 'default-1.png': PNG, 'other.png': PNG }, async (skin) => {
    assert.deepEqual((await readSkinPreview(skin)).elements, { hitcircle: 2, sliderb: 1, 'default-1': 1 });
    assert.equal(await skinElementFile(skin, 'hitcircle'), path.join(skin, 'hitcircle@2x.png'));
    assert.equal(await skinElementFile(skin, 'sliderb'), path.join(skin, 'sliderb0.png'));
    assert.equal(await skinElementFile(skin, 'cursor'), null);
  });
});

test('looks up known elements only, and a digit prefix cannot leave the skin', async () => {
  await withSkin({ 'skin.ini': '[Fonts]\nHitCirclePrefix: ../outside/default', 'other.png': PNG, 'default-1.png': PNG }, async (skin) => {
    for (const element of ['other', '', '../other', 'skin.ini', 'default-1', 'default-11']) assert.equal(await skinElementFile(skin, element), null, element);
    assert.deepEqual((await readSkinPreview(skin)).elements, {});
  });
  assert.equal(new Set(SKIN_ELEMENTS).size, SKIN_ELEMENTS.length);
});
