import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { SKIN_ELEMENTS, SKIN_SOUNDS, parseSkinIni, readSkinPreview, readSkinSound, skinElementFile } from '../src/skin-preview.js';
import { PNG, WAV } from './scene-files.js';

async function withSkin(files: Record<string, string | Buffer>, run: (skin: string) => Promise<void>): Promise<void> {
  const skin = await realpath(await mkdtemp(path.join(os.tmpdir(), 'osu-render-skin-')));
  try {
    await Promise.all(Object.entries(files).map(([name, data]) => writeFile(path.join(skin, name), data)));
    await run(skin);
  } finally { await rm(skin, { recursive: true, force: true }); }
}

test('reads colours, digits and overlap from skin.ini', () => {
  const { preview, digitPrefix, comboPrefix } = parseSkinIni([
    '[General]', 'Name: Test', '[Colours]', 'Combo2: 0,0,255', 'Combo1: 255,0,0', 'SliderBorder: 10, 20, 30', 'SliderTrackOverride: 1,2,3',
    '[Fonts]', 'HitCirclePrefix: score // digits', 'HitCircleOverlap: 7', 'ComboPrefix: fonts\\combo // counter', 'ComboOverlap: 3',
  ].join('\n'));
  assert.deepEqual(preview, { colors: ['#ff0000', '#0000ff'], sliderBorder: '#0a141e', sliderTrack: '#010203', overlap: 7, comboOverlap: 3 });
  assert.equal(digitPrefix, 'score');
  assert.equal(comboPrefix, 'fonts\\combo');
});

test('falls back to osu! defaults for a missing or broken skin.ini', () => {
  const none = { preview: { colors: [], sliderBorder: null, sliderTrack: null, overlap: -2, comboOverlap: 0 }, digitPrefix: 'default', comboPrefix: 'score' };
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

test('a skin.ini over the size limit counts as missing', async () => {
  const ini = '[Colours]\nCombo1: 255,0,0\n[Fonts]\nHitCirclePrefix: score';
  await withSkin({ 'skin.ini': ini, 'score-1.png': PNG, 'default-1.png': PNG }, async (skin) => {
    assert.deepEqual((await readSkinPreview(skin, ini.length)).colors, ['#ff0000']);
    assert.equal(await skinElementFile(skin, 'default-1', ini.length), path.join(skin, 'score-1.png'));
    assert.deepEqual((await readSkinPreview(skin, ini.length - 1)).colors, []);
    assert.equal(await skinElementFile(skin, 'default-1', ini.length - 1), path.join(skin, 'default-1.png'));
  });
});

test('finds the picture of the main menu as PNG or JPEG, results as animation first, and the digits of the combo', async () => {
  const files = { 'menu-background.JPG': PNG, 'hit300.png': PNG, 'hit300-0.png': PNG, 'hit0.png': PNG, 'hit100.jpg': PNG, 'score-1.png': PNG, 'score-x@2x.png': PNG };
  await withSkin(files, async (skin) => {
    assert.deepEqual((await readSkinPreview(skin)).elements, { hit300: 1, hit0: 1, background: 1, 'combo-1': 1, 'combo-x': 2 });
    assert.equal(await skinElementFile(skin, 'background'), path.join(skin, 'menu-background.JPG'));
    assert.equal(await skinElementFile(skin, 'hit300'), path.join(skin, 'hit300-0.png'));
  });
});

test('sounds: the first set a skin has, by content, up to a size', async () => {
  await withSkin({ 'soft-hitnormal.wav': WAV, 'drum-hitnormal.wav': PNG, 'combobreak.mp3': '<script>', 'normal-hitfinish.ogg': WAV }, async (skin) => {
    assert.deepEqual((await readSkinPreview(skin)).sounds, ['hit', 'finish', 'break']);
    assert.deepEqual(await readSkinSound(skin, 'hit', 1000), { type: 'audio/wav', body: WAV });
    assert.equal((await readSkinSound(skin, 'finish', 1000))?.type, 'audio/wav', 'the ending does not count');
    assert.equal(await readSkinSound(skin, 'break', 1000), null, 'no sound inside');
    assert.equal(await readSkinSound(skin, 'hit', WAV.length - 1), null, 'too large');
    for (const sound of ['', 'other', '../hit', 'soft-hitnormal']) assert.equal(await readSkinSound(skin, sound, 1000), null, sound);
  });
  await withSkin({}, async (skin) => {
    assert.deepEqual((await readSkinPreview(skin)).sounds, []);
    for (const sound of SKIN_SOUNDS) assert.equal(await readSkinSound(skin, sound, 1000), null, sound);
  });
});
