import assert from 'node:assert/strict';
import { access, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RenderDatabase } from '../src/database.js';
import { AppError } from '../src/errors.js';
import { RenderQueue } from '../src/queue.js';
import type { RenderFinishedEvent, RenderReporter, RenderRow, ReplayMetadata } from '../src/types.js';

const REPLAY: ReplayMetadata = {
  playMode: 0, osuVersion: 1, beatmapChecksum: 'checksum', playerName: 'player', replayChecksum: 'r', score: 1,
  maxCombo: 1, mods: '', timestamp: 0, compressedReplayBytes: 1,
};

type RenderBehavior = 'ok' | 'fail' | 'timeout' | 'cancel' | 'resolveFail' | 'crash' | 'resolveCrash' | 'internal';

type StatsObserver = (phase: 'during' | 'after', stats: ReturnType<RenderQueue['liveStats']>) => void;

async function runJob(
  behavior: RenderBehavior, reporter: RenderReporter | undefined, observe?: StatsObserver, inspect?: (row: RenderRow | undefined) => void,
): Promise<string> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-queue-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  const id = `job-${behavior}`;
  let queue!: RenderQueue;
  try {
    const renderer = {
      render: async (_job: unknown, onProgress: (progress: number, detail: { speed: number | null; eta: string | null }) => void) => {
        onProgress(40, { speed: 1.5, eta: '0:41' });
        observe?.('during', queue.liveStats(id));
        if (behavior === 'fail') throw new AppError('RENDER_FAILED', 'danser failed', 500);
        if (behavior === 'timeout') throw new AppError('RENDER_TIMEOUT', 'too slow', 500);
        if (behavior === 'crash') throw new TypeError(`Cannot read properties of undefined (reading 'x') at ${path.join(directory, 'secret', 'file.ts')}`);
        if (behavior === 'internal') throw new AppError('INTERNAL_ERROR', 'Render job was not found.', 404);
        if (behavior === 'cancel') {
          await queue.cancel(id);
          throw new AppError('RENDER_FAILED', 'killed', 500);
        }
        return { path: path.join(directory, 'out.mp4'), speed: { avg: 1.5, last: 1.5, frames: 100 } };
      },
      cancel: async () => undefined,
    };
    const resolver = {
      resolve: async () => {
        if (behavior === 'resolveFail') throw new AppError('BEATMAP_NOT_FOUND', 'missing', 404);
        if (behavior === 'resolveCrash') throw new RangeError('x'.repeat(900));
        return { metadata: { id: 1, beatmapsetId: 2 } };
      },
    };
    queue = new RenderQueue({
      database, renderer, resolver, reporter,
      storage: { guardNewRender: async () => undefined },
    } as unknown as ConstructorParameters<typeof RenderQueue>[0]);
    database.createRender({ id, replayPath: path.join(directory, 'missing.osr'), clientKey: 'c', encoder: 'libx264' });
    await queue.enqueue(id, REPLAY);
    for (let i = 0; i < 200; i += 1) {
      const status = database.getRender(id)?.status;
      if (status === 'completed' || status === 'failed' || status === 'cancelled') break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await new Promise((resolve) => setTimeout(resolve, 20));
    observe?.('after', queue.liveStats(id));
    inspect?.(database.getRender(id));
    return database.getRender(id)?.status ?? 'missing';
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
}

test('queue notifies the reporter when a render ends, except when cancelled', async () => {
  const events: RenderFinishedEvent[] = [];
  const reporter: RenderReporter = { renderFinished: (event) => { events.push(event); } };
  assert.equal(await runJob('ok', reporter), 'completed');
  assert.equal(await runJob('fail', reporter), 'failed');
  assert.equal(await runJob('timeout', reporter), 'failed');
  assert.equal(await runJob('resolveFail', reporter), 'failed');
  assert.equal(await runJob('cancel', reporter), 'cancelled');
  assert.deepEqual(events, [
    { id: 'job-ok', outcome: 'completed' },
    { id: 'job-fail', outcome: 'failed' },
    { id: 'job-timeout', outcome: 'timeout' },
    { id: 'job-resolveFail', outcome: 'failed' },
  ]);
});

test('a throwing reporter never changes the job result', async () => {
  const throwing: RenderReporter = { renderFinished: () => { throw new Error('reporter exploded'); } };
  assert.equal(await runJob('ok', throwing), 'completed');
  assert.equal(await runJob('fail', throwing), 'failed');
  assert.equal(await runJob('ok', undefined), 'completed');
});

test('queue keeps render speed and ETA only while the render runs', async () => {
  for (const behavior of ['ok', 'fail', 'cancel'] as const) {
    const seen: Array<[string, unknown]> = [];
    await runJob(behavior, undefined, (phase, stats) => seen.push([phase, stats]));
    assert.deepEqual(seen, [['during', { speed: 1.5, eta: '0:41' }], ['after', undefined]], behavior);
  }
});

test('unexpected failures store a short redacted detail; expected ones do not', async () => {
  const rows = new Map<RenderBehavior, RenderRow | undefined>();
  for (const behavior of ['crash', 'resolveCrash', 'internal', 'fail', 'resolveFail', 'ok'] as const) {
    await runJob(behavior, undefined, undefined, (row) => rows.set(behavior, row));
  }
  const crash = rows.get('crash');
  assert.equal(crash?.status, 'failed');
  assert.equal(crash?.error_code, 'INTERNAL_ERROR');
  assert.equal(crash?.error_message, 'The render service encountered an internal error.');
  assert.equal(crash?.error_detail, "TypeError: Cannot read properties of undefined (reading 'x') at …/file.ts");
  const resolveCrash = rows.get('resolveCrash');
  assert.equal(resolveCrash?.error_code, 'INTERNAL_ERROR');
  assert.equal(resolveCrash?.error_detail?.length, 500);
  assert.match(resolveCrash?.error_detail ?? '', /^RangeError: x+…$/);
  assert.equal(rows.get('internal')?.error_detail, 'AppError: Render job was not found.');
  assert.equal(rows.get('fail')?.error_detail, null);
  assert.equal(rows.get('resolveFail')?.error_detail, null);
  assert.equal(rows.get('ok')?.error_detail, null);
});

test('completed renders store the average speed the renderer reported', async () => {
  let row: RenderRow | undefined;
  assert.equal(await runJob('ok', undefined, undefined, (value) => { row = value; }), 'completed');
  assert.equal(row?.avg_speed, 1.5);
  await runJob('fail', undefined, undefined, (value) => { row = value; });
  assert.equal(row?.avg_speed, null);
});

interface Workshop {
  queue: RenderQueue;
  database: RenderDatabase;
  /** Jobs danser was started for, in order. */
  rendered: string[];
  events: RenderFinishedEvent[];
  upload: (id: string) => Promise<string>;
  settle: (id: string, status: string) => Promise<void>;
}

/** A queue with a real database whose maps and renders end when the test says so. */
async function withQueue(
  hooks: {
    resolve: (id: string, onDownloading: () => void) => Promise<void>;
    render?: (row: RenderRow) => Promise<void>;
    checkEncoder?: () => Promise<string>;
    parallel?: number;
  },
  run: (workshop: Workshop) => Promise<void>,
): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-queue-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  const rendered: string[] = [];
  const events: RenderFinishedEvent[] = [];
  const queue = new RenderQueue({
    database, storage: { guardNewRender: async () => undefined },
    reporter: { renderFinished: (event: RenderFinishedEvent) => { events.push(event); } },
    resolver: {
      // The checksum of a job is its id here.
      resolve: async (id: string, onDownloading: () => void) => { await hooks.resolve(id, onDownloading); return { metadata: { id: 1, beatmapsetId: 2 } }; },
    },
    renderer: {
      render: async (row: RenderRow) => {
        rendered.push(row.id);
        await hooks.render?.(row);
        return { path: path.join(directory, `${row.id}.mp4`), speed: { avg: 1, last: 1, frames: 1 } };
      },
      cancel: async () => undefined,
    },
    ...(hooks.checkEncoder ? { checkEncoder: hooks.checkEncoder } : {}),
    parallel: hooks.parallel,
  } as unknown as ConstructorParameters<typeof RenderQueue>[0]);
  const upload = async (id: string): Promise<string> => {
    const replayPath = path.join(directory, `${id}.osr`);
    await writeFile(replayPath, 'replay');
    database.createRender({ id, replayPath, clientKey: 'c', encoder: 'h264_nvenc' });
    database.db.prepare('UPDATE renders SET created_at = (SELECT COUNT(*) FROM renders) WHERE id = ?').run(id);
    await queue.enqueue(id, { ...REPLAY, beatmapChecksum: id });
    return replayPath;
  };
  const settle = async (id: string, status: string): Promise<void> => {
    for (let tries = 0; tries < 200 && database.getRender(id)?.status !== status; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(database.getRender(id)?.status, status, id);
  };
  try { await run({ queue, database, rendered, events, upload, settle }); } finally {
    await new Promise((resolve) => setTimeout(resolve, 20));
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
}

function gate(): { opened: Promise<void>; open: () => void; fail: (error: Error) => void } {
  let open!: () => void;
  let fail!: (error: Error) => void;
  const opened = new Promise<void>((resolve, reject) => { open = resolve; fail = reject; });
  return { opened, open, fail };
}

test('a render cancelled while its map is looked up stays cancelled', async () => {
  const lookup = gate();
  let downloaded = false;
  await withQueue({ resolve: async (_id, onDownloading) => { await lookup.opened; onDownloading(); downloaded = true; } }, async (workshop) => {
    await workshop.upload('a');
    await workshop.queue.cancel('a');
    lookup.open();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(workshop.database.getRender('a')?.status, 'cancelled');
    assert.equal(downloaded, false, 'the map is not downloaded for nobody');
    assert.deepEqual(workshop.rendered, []);
    assert.deepEqual(workshop.events, []);
  });
});

test('a render without a map, whether it fails or is cancelled, does not hold up the next one', async () => {
  for (const end of ['fail', 'cancel'] as const) {
    const lookup = gate();
    await withQueue({ resolve: async (id) => { if (id === 'a') await lookup.opened; } }, async ({ queue, upload, settle, rendered }) => {
      await upload('a');
      await upload('b');
      await settle('b', 'completed');
      if (end === 'fail') lookup.fail(new AppError('BEATMAP_NOT_FOUND', 'missing', 404)); else await queue.cancel('a');
      await settle('a', end === 'fail' ? 'failed' : 'cancelled');
      lookup.open();
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.deepEqual(rendered, ['b'], end);
    });
  }
});

test('stopping the service leaves the running render and its replay for the next start', async () => {
  const danser = gate();
  await withQueue({ resolve: async () => undefined, render: () => danser.opened }, async ({ queue, database, upload, settle, rendered, events }) => {
    const replay = await upload('a');
    await upload('b');
    await settle('a', 'rendering');
    await settle('b', 'queued');
    queue.stop();
    danser.fail(new AppError('RENDER_FAILED', 'danser exited with signal SIGTERM.', 500));
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(['a', 'b'].map((id) => database.getRender(id)?.status), ['rendering', 'queued']);
    await access(replay);
    assert.deepEqual(rendered, ['a'], 'nothing new is started');
    assert.deepEqual(events, []);
    const waiting = await upload('c').then(() => database.db.prepare("UPDATE renders SET status = 'downloading' WHERE id = 'c'").run());
    assert.equal(waiting.changes, 1);
    assert.deepEqual(database.recoverInterrupted().map((row) => row.id), ['c'], 'only its map has to be looked for');
    assert.deepEqual(['a', 'b', 'c'].map((id) => database.getRender(id)?.status), ['queued', 'queued', 'resolving']);
    assert.deepEqual([database.nextQueued()?.id, database.getRender('a')?.started_at, database.getRender('a')?.progress], ['a', null, 0], 'first again');
  });
});

test('after a failed render with a GPU encoder the encoder is tested again, and the waiting renders take the one that works', async () => {
  const danser = gate();
  let checks = 0;
  const used: string[] = [];
  await withQueue({
    resolve: async () => undefined,
    render: async (row) => {
      used.push(row.encoder);
      if (row.id !== 'a') return;
      await danser.opened;
    },
    checkEncoder: async () => { checks += 1; return 'libx264'; },
  }, async ({ upload, settle, database }) => {
    await upload('a');
    await upload('b');
    await settle('b', 'queued');
    danser.fail(new AppError('RENDER_FAILED', 'danser exited with code 1.', 500));
    await settle('b', 'completed');
    assert.deepEqual(used, ['h264_nvenc', 'libx264']);
    assert.equal(database.getRender('a')?.encoder, 'h264_nvenc', 'the failed one says what it was rendered with');
    assert.equal(checks, 1);
  });
});

test('a failed encoder test or no working encoder leaves the waiting renders as they are', async () => {
  for (const checkEncoder of [async () => 'unknown', async () => { throw new Error('no ffmpeg'); }]) {
    await withQueue({
      resolve: async () => undefined, checkEncoder,
      render: async (row) => { if (row.id === 'a') throw new AppError('RENDER_STALLED', 'silent', 500); },
    }, async ({ upload, settle, database }) => {
      await upload('a');
      await upload('b');
      await settle('b', 'completed');
      assert.equal(database.getRender('b')?.encoder, 'h264_nvenc');
    });
  }
});

test('a batch renders one after the other, in the order the owner gives it', async () => {
  const first = gate();
  let most = 0;
  let now = 0;
  await withQueue({
    resolve: async () => undefined,
    render: async (row) => { now += 1; most = Math.max(most, now); if (row.id === 'a') await first.opened; now -= 1; },
  }, async ({ upload, settle, database, rendered }) => {
    for (const id of ['a', 'b', 'c', 'd']) await upload(id);
    await settle('d', 'queued');
    database.reorder('c', ['d', 'b', 'c']);
    database.reorder('someone else', ['c', 'd', 'b']);
    assert.deepEqual(['d', 'b', 'c'].map((id) => database.queuePosition(id)), [1, 2, 3]);
    first.open();
    await settle('c', 'completed');
    assert.deepEqual(rendered, ['a', 'd', 'b', 'c']);
    assert.equal(most, 1);
  });
});

test('as many renders as wanted run at the same time, and never the same one twice', async () => {
  const gates = new Map(['a', 'b', 'c'].map((id) => [id, gate()]));
  await withQueue({ resolve: async () => undefined, parallel: 2, render: (row) => gates.get(row.id)!.opened }, async ({ upload, settle, rendered, queue }) => {
    for (const id of gates.keys()) await upload(id);
    await settle('c', 'queued');
    await settle('b', 'rendering');
    queue.start();
    assert.deepEqual(rendered, ['a', 'b']);
    gates.get('b')!.open();
    await settle('c', 'rendering');
    assert.deepEqual(rendered, ['a', 'b', 'c']);
    for (const one of gates.values()) one.open();
    await settle('a', 'completed');
    await settle('c', 'completed');
  });
});

test('failed and cancelled renders keep their replay, so that they can be started again', async () => {
  await withQueue({
    resolve: async (id) => { if (id === 'no-map') throw new AppError('BEATMAP_NOT_FOUND', 'missing', 404); },
    render: async (row) => { if (row.id === 'broken') throw new AppError('RENDER_FAILED', 'boom', 500); await new Promise(() => undefined); },
  }, async ({ upload, settle, queue }) => {
    const replays = [await upload('no-map'), await upload('broken')];
    await settle('broken', 'failed');
    replays.push(await upload('cancelled'));
    await settle('cancelled', 'rendering');
    await queue.cancel('cancelled');
    for (const replay of replays) await access(replay);
  });
});

test('only a few maps are looked up at the same time, and a cancelled render does not ask for its own', async () => {
  const open = gate();
  const asked: string[] = [];
  await withQueue({ resolve: async (id) => { asked.push(id); await open.opened; } }, async ({ upload, settle, queue }) => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) await upload(id);
    assert.deepEqual(asked, ['a', 'b', 'c']);
    await queue.cancel('d');
    open.open();
    await settle('e', 'completed');
    assert.deepEqual(asked, ['a', 'b', 'c', 'e']);
  });
});

