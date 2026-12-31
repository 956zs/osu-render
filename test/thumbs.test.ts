import assert from 'node:assert/strict';
import type { execFile } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { DanserTools } from '../src/platform.js';
import { ThumbStore } from '../src/thumbs.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9]);
const SETTINGS = { width: 480, height: 270, timeoutMs: 1000, maxImageBytes: 1024 };

/** ffmpeg stand-in: notes its arguments and what comes in, answers with `answer`. */
function fakeFfmpeg(answer: Buffer | Error): { run: typeof execFile; calls: string[][]; input: Buffer[] } {
  const calls: string[][] = [];
  const input: Buffer[] = [];
  const run = ((_file: string, args: string[], _options: object, done: (error: Error | null, stdout: Buffer) => void) => {
    calls.push(args);
    const stdin = Object.assign(new EventEmitter(), {
      end: (body: Buffer) => { input.push(body); setImmediate(() => (answer instanceof Error ? done(answer, Buffer.alloc(0)) : done(null, answer))); },
    });
    return { stdin };
  }) as unknown as typeof execFile;
  return { run, calls, input };
}

async function withMap(files: Record<string, string | Buffer>, run: (root: string, osu: string) => Promise<void>): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'osu-render-thumbs-'));
  try {
    await mkdir(path.join(root, 'map'));
    for (const [name, data] of Object.entries(files)) await writeFile(path.join(root, 'map', name), data);
    await run(root, path.join(root, 'map', 'a.osu'));
  } finally { await rm(root, { recursive: true, force: true }); }
}

const osuWith = (background: string): string => `osu file format v14\n[Events]\n0,0,"${background}",0,0\n`;
const tools = async (): Promise<DanserTools> => ({ ffmpeg: 'ffmpeg', libraryDirs: [] }) as unknown as DanserTools;

test('the background of a map becomes a small picture that is kept', async () => {
  await withMap({ 'a.osu': osuWith('BG.PNG'), 'bg.png': PNG }, async (root, osu) => {
    const { run, calls, input } = fakeFfmpeg(JPEG);
    const store = new ThumbStore(path.join(root, 'thumbs'), tools, SETTINGS, run);
    assert.equal(await store.get('job-1'), null);
    assert.equal(await store.make('job-1', osu), true);
    assert.deepEqual(await store.get('job-1'), { type: 'image/jpeg', body: JPEG });
    assert.deepEqual(input, [PNG]);
    assert.ok(calls[0].join(' ').includes('-protocol_whitelist pipe -f png_pipe -i pipe:0'), 'ffmpeg cannot open anything else');
    assert.ok(calls[0].join(' ').includes('480:270'));
    assert.deepEqual(await readdir(path.join(root, 'thumbs')), ['job-1.jpg'], 'nothing unfinished stays');
  });
});

test('a map without a real picture has none, and ffmpeg is not asked', async () => {
  const cases: Array<Record<string, string | Buffer>> = [
    { 'a.osu': 'osu file format v14\n' },
    { 'a.osu': osuWith('missing.png') },
    { 'a.osu': osuWith('../../secret.png') },
    { 'a.osu': osuWith('bg.png'), 'bg.png': '#EXTM3U\nhttp://example.com/x' },
    { 'a.osu': osuWith('bg.png'), 'bg.png': Buffer.concat([PNG, Buffer.alloc(2000)]) },
  ];
  for (const files of cases) {
    await withMap(files, async (root, osu) => {
      const { run, calls } = fakeFfmpeg(JPEG);
      const store = new ThumbStore(path.join(root, 'thumbs'), tools, SETTINGS, run);
      assert.equal(await store.make('job-1', osu), false);
      assert.equal(calls.length, 0);
    });
  }
});

test('a failing ffmpeg leaves nothing behind, and ids never lead out of the folder', async () => {
  await withMap({ 'a.osu': osuWith('bg.png'), 'bg.png': PNG }, async (root, osu) => {
    const store = new ThumbStore(path.join(root, 'thumbs'), tools, SETTINGS, fakeFfmpeg(new Error('exit 1')).run);
    await assert.rejects(store.make('job-1', osu), /exit 1/);
    const empty = new ThumbStore(path.join(root, 'thumbs'), tools, SETTINGS, fakeFfmpeg(Buffer.alloc(0)).run);
    await assert.rejects(empty.make('job-1', osu), /no picture/);
    assert.equal(await store.get('job-1'), null);
    assert.equal(await store.get('../map/bg'), null);
    assert.equal(await store.make('../job', osu), false);
  });
});
