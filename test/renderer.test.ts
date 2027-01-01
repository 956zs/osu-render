import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  DanserRenderer, OutputTail, SpeedTracker, buildDanserArguments, createProgressParser, type RendererOptions,
} from '../src/renderer.js';
import type { ToolOptions } from '../src/plugins/video-utils.js';
import type { Paths, RenderRow } from '../src/types.js';
import { parseRenderOptions } from '../src/render-options.js';
import { CHECKSUM, OSU, buildReplay } from './scene-files.js';

test('danser checks its map database before rendering', () => {
  const job = {
    id: 'job-id',
    replay_path: '/srv/replays/job-id.osr',
    options_json: JSON.stringify(parseRenderOptions('{"backgroundDim":55,"showKeyOverlay":false}')),
  } as RenderRow;
  const argumentsList = buildDanserArguments(job);
  assert.deepEqual(argumentsList.slice(0, 5), [
    '-settings=service',
    '-replay=/srv/replays/job-id.osr',
    '-out=job-id',
    '-preciseprogress',
    '-noupdatecheck',
  ]);
  const patchArgument = argumentsList.find((argument) => argument.startsWith('-sPatch='));
  assert(patchArgument);
  const patch = JSON.parse(patchArgument.slice('-sPatch='.length));
  assert.deepEqual(patch.Recording, { FrameWidth: 1920, FrameHeight: 1080 });
  assert.equal(patch.Playfield.Background.Dim.Normal, 0.55);
  assert.equal(patch.Gameplay.KeyOverlay.Show, false);
  assert(argumentsList.includes('-quickstart'));
  assert(!argumentsList.includes('-nodbcheck'));
});

test('danser keeps the full intro when requested', () => {
  const job = {
    id: 'full-intro', replay_path: '/srv/replays/full-intro.osr',
    options_json: JSON.stringify(parseRenderOptions('{"skipIntro":false}')),
  } as RenderRow;
  assert(!buildDanserArguments(job).includes('-quickstart'));
});

test('danser uses the configured settings name', () => {
  const job = { id: 'named', replay_path: 'r.osr', options_json: JSON.stringify(parseRenderOptions(undefined)) } as RenderRow;
  assert.equal(buildDanserArguments(job, 'osu_render-2')[0], '-settings=osu_render-2');
});

test('progress parser only counts danser render progress lines', () => {
  const values: number[] = [];
  const parse = createProgressParser((value) => { values.push(value); });
  parse('Progress: 40%\n');
  parse('Progress: 41%, Speed: 1.20x, ETA: 1m');
  assert.deepEqual(values, []);
  parse('\rProgress: 42%,  Speed: 1.30x, ETA: 50s\r\nnoise Progress: 150%, Speed: 9x\n');
  parse('');
  assert.deepEqual(values, [41, 42, 100]);
});

test('progress parser captures render speed and ETA', () => {
  const seen: Array<[number, { speed: number | null; eta: string | null }]> = [];
  const parse = createProgressParser((value, detail) => { seen.push([value, detail]); });
  parse('Progress: 12%\nProgress: 13%, Speed: 1.23x, ETA: 0:41\n');
  parse('Progress: 14%, Speed: 0.98x\nProgress: 15%, Speed: 2x, ETA: 1m5s  \r');
  parse('Progress: 16%, Speed: x, ETA: \n');
  assert.deepEqual(seen, [
    [13, { speed: 1.23, eta: '0:41' }],
    [14, { speed: 0.98, eta: null }],
    [15, { speed: 2, eta: '1m5s' }],
    [16, { speed: null, eta: null }],
  ]);
});

test('output tail keeps the newest bytes and drops a cut first line', () => {
  const tail = new OutputTail(16);
  assert.equal(tail.text(), '');
  tail.push(Buffer.from('first line\n'));
  assert.equal(tail.text(), 'first line\n');
  tail.push(Buffer.from('second line\nthird\n'));
  assert.equal(tail.text(), 'third\n');
  const exact = new OutputTail(4);
  exact.push(Buffer.from('ab\ncd'));
  assert.equal(exact.text(), 'cd');
});

function job(id: string): RenderRow {
  return { id, replay_path: 'replay.osr', options_json: JSON.stringify(parseRenderOptions(undefined)) } as RenderRow;
}

async function withRenderer(
  script: string,
  options: { timeoutMs?: number; stallTimeoutMs?: number; onSpawn?: (args: readonly string[]) => void } & Pick<RendererOptions, 'plugins' | 'runTool' | 'findBeatmapFile'>,
  run: (renderer: DanserRenderer, paths: Paths) => Promise<void>,
): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'osu-render-renderer-'));
  const data = path.join(root, 'data');
  const paths: Paths = {
    root, data, db: path.join(data, 'render.db'), replays: path.join(data, 'replays'), temp: path.join(data, 'temp'),
    videos: path.join(data, 'videos'), songs: path.join(data, 'songs'), skins: path.join(data, 'skins'),
    danserOutput: path.join(data, 'temp', 'danser-output'), danserSettings: path.join(root, 'service.json'),
    logs: path.join(data, 'logs'), diagnostics: path.join(data, 'diagnostics'),
  };
  const renderer = new DanserRenderer({
    danserDir: root, paths, timeoutMs: options.timeoutMs ?? 30_000, stallTimeoutMs: options.stallTimeoutMs,
    terminateGraceMs: 200, logTailBytes: 4096, plugins: options.plugins, runTool: options.runTool, findBeatmapFile: options.findBeatmapFile,
    spawnProcess: (_command, args, spawnOptions) => { options.onSpawn?.(args); return spawn(process.execPath, ['-e', script, '--', ...args], spawnOptions); },
  });
  try { await run(renderer, paths); } finally { await rm(root, { recursive: true, force: true }); }
}

test('failed renders keep a redacted log and only real progress', async () => {
  const script = `process.stdout.write('Progress: 40%\\nProgress: 55%, Speed: 2.00x, ETA: 1s\\n');`
    + `process.stderr.write(${JSON.stringify(`${os.homedir()}${path.sep}danser boom\n`)});process.exitCode = 3;`;
  await withRenderer(script, {}, async (renderer, paths) => {
    const progress: number[] = [];
    await assert.rejects(renderer.render(job('failed-job'), (value) => progress.push(value)), { code: 'RENDER_FAILED' });
    assert.deepEqual(progress, [55]);
    const log = await readFile(path.join(paths.logs, 'failed-job.log'), 'utf8');
    assert.match(log, /~[\\/]danser boom/);
    assert(!log.includes(os.homedir()));
    assert.match(log, /\[osu-render\] danser failed \(code 3\)/);
  });
});

test('timed out renders are killed and reported as RENDER_TIMEOUT', async () => {
  await withRenderer(`console.log('started'); setInterval(() => {}, 1000);`, { timeoutMs: 1500 }, async (renderer, paths) => {
    await assert.rejects(renderer.render(job('slow-job'), () => undefined), { code: 'RENDER_TIMEOUT' });
    const log = await readFile(path.join(paths.logs, 'slow-job.log'), 'utf8');
    assert.match(log, /started/);
    assert.match(log, /danser timeout/);
  });
});

test('a silent danser is killed by the watchdog and reported as RENDER_STALLED', async () => {
  const script = `console.log('Progress: 5%, Speed: 1.00x, ETA: 9s'); setInterval(() => {}, 1000);`;
  await withRenderer(script, { stallTimeoutMs: 600 }, async (renderer, paths) => {
    const started = Date.now();
    await assert.rejects(renderer.render(job('stalled-job'), () => undefined),
      (error: Error & { code?: string }) => error.code === 'RENDER_STALLED' && /no output for 1 s/.test(error.message));
    assert.ok(Date.now() - started < 10_000);
    const log = await readFile(path.join(paths.logs, 'stalled-job.log'), 'utf8');
    assert.match(log, /Progress: 5%/);
    assert.match(log, /\[osu-render\] danser stalled \((signal SIGKILL|code \d+)\)/);
  });
});

test('any output line keeps the watchdog from firing', async () => {
  // Loads silently for longer than the stall timeout in total, but prints a non-progress line in between.
  const script = `let n = 0; const timer = setInterval(() => { console.log('loading storyboard ' + n);`
    + ` if (++n === 6) { clearInterval(timer); process.exitCode = 3; } }, 200);`;
  await withRenderer(script, { stallTimeoutMs: 700 }, async (renderer, paths) => {
    await assert.rejects(renderer.render(job('busy-job'), () => undefined), { code: 'RENDER_FAILED' });
    assert.match(await readFile(path.join(paths.logs, 'busy-job.log'), 'utf8'), /danser failed \(code 3\)/);
  });
});

test('speed tracker reports the harmonic mean, the last speed and the ffmpeg frame total', () => {
  const tracker = new SpeedTracker();
  assert.deepEqual(tracker.summary(), { avg: null, last: null, frames: null });
  for (const speed of [2, null, 0, 4, 4]) tracker.record(speed);
  tracker.observe('frame=  120 fps=60\rframe=  240 fps=61\n');
  tracker.observe('frame=12041 fps=0.0 q=-1.0 Lsize=  444979KiB speed= 990x\nframe=5\n');
  // 3 equal-work samples at 2x, 4x, 4x: 3 / (1/2 + 1/4 + 1/4) = 3x.
  assert.deepEqual(tracker.summary(), { avg: 3, last: 4, frames: 12041 });
  const rounded = new SpeedTracker();
  rounded.record(1.234);
  rounded.record(2.5);
  assert.deepEqual(rounded.summary(), { avg: 1.65, last: 2.5, frames: null });
});

test('cancelled renders stop the process tree and log the cancellation', async () => {
  const script = `console.log('Progress: 1%, Speed: 1.00x, ETA: 9s'); setInterval(() => {}, 1000);`;
  await withRenderer(script, {}, async (renderer, paths) => {
    let started: () => void = () => undefined;
    const running = new Promise<void>((resolve) => { started = resolve; });
    const outcome = assert.rejects(renderer.render(job('cancel-job'), () => started()), { code: 'RENDER_FAILED' });
    await running;
    await renderer.cancel('cancel-job');
    await outcome;
    assert.match(await readFile(path.join(paths.logs, 'cancel-job.log'), 'utf8'), /danser cancelled/);
  });
});

test('the plugin stage runs only for renders that enable a plugin and stops on cancel', async () => {
  const seen: string[] = [];
  const plugins: RendererOptions['plugins'] = {
    wants: (options) => Object.values(options.plugins).some((values) => values.enabled === true),
    runVideoStage: async (row, _video, _options, _tools, signal) => {
      seen.push(row.id);
      await new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new Error('cancelled'))));
      return [];
    },
  };
  const script = "const fs = require('fs'); fs.mkdirSync('data/temp/danser-output', { recursive: true });"
    + "for (const id of ['plain-job', 'plugin-job']) fs.writeFileSync(`data/temp/danser-output/${id}.mp4`, 'x');";
  await withRenderer(script, { plugins }, async (renderer) => {
    // no plugin enabled: the stage is skipped (the fake video then fails validation)
    await assert.rejects(renderer.render(job('plain-job'), () => undefined));
    assert.deepEqual(seen, []);
    const asking = { ...job('plugin-job'), options_json: JSON.stringify(parseRenderOptions('{"plugins":{"demo":{"enabled":true}}}')) };
    const rendering = assert.rejects(renderer.render(asking, () => undefined), /cancelled/);
    while (seen.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
    await renderer.cancel('plugin-job');
    await rendering;
    assert.deepEqual(seen, ['plugin-job']);
  });
});

test('a failing plugin host never fails the render step', async () => {
  const plugins: RendererOptions['plugins'] = {
    wants: () => true,
    runVideoStage: async () => { throw new Error('host broke'); },
  };
  const script = "const fs = require('fs'); fs.mkdirSync('data/temp/danser-output', { recursive: true });"
    + "fs.writeFileSync('data/temp/danser-output/host-job.mp4', 'x');";
  await withRenderer(script, { plugins }, async (renderer) => {
    // the render continues to validation (which fails on the fake video), not with the host error
    await assert.rejects(renderer.render(job('host-job'), () => undefined), (error: Error) => !/host broke/.test(error.message));
  });
});

test('a second danser waits until the first one has loaded, and a render cancelled before that never starts', async () => {
  const script = `setTimeout(() => console.log('Progress: 1%, Speed: 1.00x, ETA: 9s'), 300); setInterval(() => {}, 1000);`;
  const steps: string[] = [];
  await withRenderer(script, { onSpawn: () => { steps.push('start'); } }, async (renderer, paths) => {
    const loaded: string[] = [];
    let done!: () => void;
    const both = new Promise<void>((resolve) => { done = resolve; });
    const onLoaded = (id: string) => (): void => { steps.push('loaded'); loaded.push(id); if (loaded.length === 2) done(); };
    const ends = [
      assert.rejects(renderer.render(job('one'), onLoaded('one')), { code: 'RENDER_FAILED' }),
      assert.rejects(renderer.render(job('never'), onLoaded('never')), /cancelled before danser started/),
      assert.rejects(renderer.render(job('other'), onLoaded('other')), { code: 'RENDER_FAILED' }),
    ];
    await renderer.cancel('never');
    await both;
    await Promise.all([renderer.cancel('one'), renderer.cancel('other')]);
    await Promise.all(ends);
    // Each looks up its files first, so either of the two may be the one that goes ahead.
    assert.deepEqual(loaded.sort(), ['one', 'other']);
    assert.deepEqual(steps, ['start', 'loaded', 'start', 'loaded']);
    await assert.rejects(readFile(path.join(paths.logs, 'never.log')), { code: 'ENOENT' });
  });
});

/** Stands in for danser: writes the video it was asked for and says so. */
const FAKE_DANSER = `const fs = require('fs'); const out = process.argv.find((arg) => arg.startsWith('-out=')).slice(5);
  const folder = 'data/temp/danser-output'; fs.mkdirSync(folder, { recursive: true });
  fs.writeFileSync(folder + '/' + out + (/_(left|right)$/.test(out) ? '.mkv' : '.mp4'), out);
  console.log('this is ' + out + '\\nProgress: 50%, Speed: 2.00x, ETA: 1s\\nProgress: 100%, Speed: 2.00x, ETA: 0s\\nframe=  120 fps=60');`;

const argument = (args: readonly string[], name: string): string | undefined => args.find((arg) => arg.startsWith(`${name}=`))?.slice(name.length + 1);

/** A battle whose two replays and map are on the disk. */
async function withBattle(
  options: object, extra: { script?: string; onSpawn?: (args: readonly string[]) => void; runTool?: RendererOptions['runTool']; map?: boolean },
  run: (renderer: DanserRenderer, row: RenderRow, paths: Paths) => Promise<void>,
): Promise<void> {
  const folder = await mkdtemp(path.join(os.tmpdir(), 'osu-render-battle-'));
  const [first, second, map] = ['one.osr', 'two.osr', 'map.osu'].map((name) => path.join(folder, name));
  try {
    await Promise.all([writeFile(first, buildReplay({ player: 'one', mods: 0 })), writeFile(second, buildReplay({ player: 'two', mods: 8 })), writeFile(map, OSU)]);
    const row = {
      ...job('fight'), replay_path: first, rival_path: second, beatmap_checksum: CHECKSUM, fps: 60, encoder: 'libx264',
      options_json: JSON.stringify(parseRenderOptions(JSON.stringify({ endAsThumbnail: false, ...options }))),
    } as RenderRow;
    await withRenderer(extra.script ?? FAKE_DANSER, { onSpawn: extra.onSpawn, runTool: extra.runTool, findBeatmapFile: async (checksum) => (extra.map === false || checksum !== CHECKSUM ? null : map) },
      async (renderer, paths) => { await writeFile(paths.danserSettings, '{}'); await run(renderer, row, paths); });
  } finally { await rm(folder, { recursive: true, force: true }); }
}

test('a battle side by side is two videos after each other that become one', async () => {
  const spawned: Array<readonly string[]> = [];
  const joined: string[][] = [];
  const runTool = async (_command: string, args: string[], { onOutput }: ToolOptions): Promise<{ code: number; output: string }> => {
    joined.push(args);
    onOutput?.('frame=60\n');
    await mkdir(path.dirname(args.at(-1)!), { recursive: true });
    await writeFile(args.at(-1)!, 'both');
    return { code: 0, output: '' };
  };
  await withBattle({}, { onSpawn: (args) => spawned.push(args), runTool }, async (renderer, row, paths) => {
    const progress: number[] = [];
    // The video is no real one, so the render ends at the check of the finished file.
    await assert.rejects(renderer.render(row, (value) => progress.push(value)));
    assert.deepEqual(spawned.map((args) => argument(args, '-replay')), [row.replay_path, row.rival_path]);
    assert.deepEqual(spawned.map((args) => argument(args, '-out')), ['fight_left', 'fight_right']);
    assert.equal(joined.length, 1);
    const inputs = joined[0].flatMap((arg, index) => (arg === '-i' ? [path.basename(joined[0][index + 1])] : []));
    assert.deepEqual(inputs, ['fight_left.mkv', 'fight_right.mkv']);
    assert.equal(path.basename(joined[0].at(-1)!), 'fight.mp4');
    assert.deepEqual(progress, [...progress].sort((a, b) => a - b), 'one way only');
    assert.deepEqual(progress, [17, 35, 52, 70, 85], 'two dansers of 35 % each, then 30 % for the joining');
    const text = await readFile(path.join(paths.logs, 'fight.log'), 'utf8');
    assert.match(text, /this is fight_left[^]*completed \(code 0\)[^]*this is fight_right[^]*completed \(code 0\)/);
    assert.deepEqual(await readdir(paths.danserOutput), [], 'neither half stays behind');
  });
});

test('a battle on one playfield is one video with both replays', async () => {
  const spawned: Array<readonly string[]> = [];
  await withBattle({ battleView: 'shared' }, { onSpawn: (args) => spawned.push(args) }, async (renderer, row) => {
    await assert.rejects(renderer.render(row, () => undefined));
    assert.equal(spawned.length, 1);
    assert.deepEqual(JSON.parse(argument(spawned[0], '-knockout2')!), [row.replay_path, row.rival_path]);
    assert.deepEqual([argument(spawned[0], '-md5'), argument(spawned[0], '-out'), argument(spawned[0], '-replay')], [CHECKSUM, 'fight', undefined]);
    assert.deepEqual(JSON.parse(argument(spawned[0], '-mods2')!), [], 'only one of them has HD');
    assert.equal(JSON.parse(argument(spawned[0], '-sPatch')!).Knockout.Mode, 3);
  });
});

test('a battle that is cancelled or cannot go on leaves no half behind', async () => {
  let spawns = 0;
  const waiting = `${FAKE_DANSER} if (out.endsWith('right')) setInterval(() => {}, 1000);`;
  const runTool = async (): Promise<never> => assert.fail('there is nothing to join');
  await withBattle({}, { script: waiting, onSpawn: () => { spawns += 1; }, runTool }, async (renderer, row, paths) => {
    let second!: () => void;
    const started = new Promise<void>((resolve) => { second = resolve; });
    const outcome = assert.rejects(renderer.render(row, (value) => { if (value > 35) second(); }), { code: 'RENDER_FAILED' });
    await started;
    await renderer.cancel(row.id);
    await outcome;
    assert.equal(spawns, 2);
    assert.deepEqual(await readdir(paths.danserOutput), []);
    assert.match(await readFile(path.join(paths.logs, 'fight.log'), 'utf8'), /completed[^]*cancelled/);
  });
  await withBattle({}, { map: false, runTool }, async (renderer, row) => {
    await assert.rejects(renderer.render(row, () => undefined), /beatmap of a battle is not on disk/);
  });
  await withBattle({}, { runTool: async () => ({ code: 1, output: 'no space\n' }) }, async (renderer, row, paths) => {
    await assert.rejects(renderer.render(row, () => undefined), /no space/);
    assert.deepEqual(await readdir(paths.danserOutput), []);
  });
});
