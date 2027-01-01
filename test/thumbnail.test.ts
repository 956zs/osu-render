import assert from 'node:assert/strict';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { lastSceneMs } from '../src/danser-timeline.js';
import type { DanserTools } from '../src/platform.js';
import type { ToolResult, ToolRunner } from '../src/plugins/video-utils.js';
import { useEndAsThumbnail } from '../src/thumbnail.js';

const TOOLS = { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe', libraryDirs: [] } as unknown as DanserTools;

async function withVideo(runTool: ToolRunner, check: (result: Promise<void>, video: string, workDir: string) => Promise<void>, signal?: AbortSignal): Promise<void> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'osu-render-thumbnail-'));
  const video = path.join(folder, 'video.mp4');
  const workDir = path.join(folder, 'work');
  await writeFile(video, 'as danser made it');
  try {
    await check(useEndAsThumbnail({
      video, workDir, tools: TOOLS, platform: 'linux', encoder: 'h264_qsv', speedProfile: 'fast', beforeEndMs: 2100, runTool, signal,
    }), video, workDir);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

test('the picture is taken near the end with the encoder of the video, and the video stays when nothing fits', async () => {
  const calls: string[][] = [];
  const failing: ToolRunner = async (_command, args): Promise<ToolResult> => { calls.push(args); return { code: 1, output: 'first line\nencoder is busy\n' }; };
  await withVideo(failing, async (result, video, workDir) => {
    await assert.rejects(result, /could not make the picture: encoder is busy/);
    assert.equal(await readFile(video, 'utf8'), 'as danser made it');
    await assert.rejects(access(workDir));
  });
  assert.equal(calls[0][calls[0].indexOf('-sseof') + 1], '-2.1');
  assert.deepEqual(calls.map((args) => args[args.indexOf('-c:v') + 1]), ['h264_qsv', 'libx264']);
});

test('a picture that does not fit in front of the video changes nothing', async () => {
  const writing: ToolRunner = async (_command, args) => { await writeFile(args.at(-1) as string, 'no mp4'); return { code: 0, output: '' }; };
  await withVideo(writing, async (result, video) => {
    await assert.rejects(result, /Cannot put a picture in front/);
    assert.equal(await readFile(video, 'utf8'), 'as danser made it');
  });
});

test('a cancelled render does not try the next encoder', async () => {
  const abort = new AbortController();
  let calls = 0;
  await withVideo(async () => { calls += 1; abort.abort(); throw new Error('cancelled'); }, async (result) => {
    await assert.rejects(result, /cancelled/);
    assert.equal(calls, 1);
  }, abort.signal);
});

test('the last scene is the results screen, or the play before it fades out', () => {
  assert.equal(lastSceneMs(null, true), 2100);
  assert.equal(lastSceneMs({}, false), 5350);
  assert.equal(lastSceneMs({ Gameplay: { ResultsScreenTime: 1 } }, true), 1100);
  assert.equal(lastSceneMs({ Gameplay: { ResultsScreenTime: 60 } }, true), 2100);
  assert.equal(lastSceneMs({ Gameplay: { ResultsScreenTime: 0 } }, true), 1100);
  assert.equal(lastSceneMs({ Playfield: { FadeOutTime: 0 } }, false), 350);
  assert.equal(lastSceneMs({ Playfield: { FadeOutTime: 'soon' } }, false), 5350);
});
