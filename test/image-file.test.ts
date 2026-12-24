import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { findInside, imageType, readImage } from '../src/image-file.js';
import { PNG } from './scene-files.js';

async function withFolder(run: (root: string, outside: string) => Promise<void>): Promise<void> {
  const base = await realpath(await mkdtemp(path.join(os.tmpdir(), 'osu-render-image-')));
  const root = path.join(base, 'map');
  await mkdir(path.join(root, 'SB', 'deep'), { recursive: true });
  await writeFile(path.join(base, 'secret.png'), PNG);
  await writeFile(path.join(root, 'BG.png'), PNG);
  await writeFile(path.join(root, 'SB', 'deep', 'a.png'), PNG);
  try { await run(root, base); } finally { await rm(base, { recursive: true, force: true }); }
}

test('tells picture types by content, not by name', () => {
  assert.equal(imageType(PNG), 'image/png');
  assert.equal(imageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
  assert.equal(imageType(Buffer.from('GIF89a..')), 'image/gif');
  assert.equal(imageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(imageType(Buffer.from('BM....')), 'image/bmp');
  for (const other of ['', '<svg xmlns="http://www.w3.org/2000/svg"/>', '<!doctype html>', 'RIFF\0\0\0\0WAVE']) assert.equal(imageType(Buffer.from(other)), null, other);
});

test('finds files with either slash and any letter case', async () => {
  await withFolder(async (root) => {
    assert.equal(await findInside(root, 'BG.png'), path.join(root, 'BG.png'));
    assert.equal(await findInside(root, 'bg.PNG'), path.join(root, 'BG.png'));
    assert.equal(await findInside(root, 'sb\\DEEP/a.png'), path.join(root, 'SB', 'deep', 'a.png'));
  });
});

test('never leaves the folder', async () => {
  await withFolder(async (root, outside) => {
    await symlink(path.join(outside, 'secret.png'), path.join(root, 'link.png'));
    await symlink(outside, path.join(root, 'up'));
    const paths = ['../secret.png', '..\\secret.png', 'SB/../../secret.png', path.join(outside, 'secret.png'), 'link.png', 'up/secret.png',
      '', '.', '..', './BG.png', 'SB', 'missing.png', 'SB//deep/a.png', 'BG.png\0.jpg'];
    for (const relative of paths) assert.equal(await findInside(root, relative), null, JSON.stringify(relative));
    assert.equal(await findInside(path.join(root, 'missing'), 'BG.png'), null);
  });
});

test('reads pictures only, up to the limit', async () => {
  await withFolder(async (root) => {
    const picture = await readImage(path.join(root, 'BG.png'), PNG.length);
    assert.equal(picture?.type, 'image/png');
    assert.deepEqual(picture?.body, PNG);
    assert.equal(await readImage(path.join(root, 'BG.png'), PNG.length - 1), null);
    await writeFile(path.join(root, 'fake.jpg'), '<script>alert(1)</script>');
    assert.equal(await readImage(path.join(root, 'fake.jpg'), 1024), null);
  });
});
