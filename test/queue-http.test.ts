import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { appConfig } from '../src/app-config.js';
import { settings } from '../src/config.js';
import { RenderDatabase } from '../src/database.js';
import { createHttpServer, replayName, type HttpDependencies } from '../src/http.js';
import { DEFAULT_RENDER_OPTIONS, type RenderOptions } from '../src/render-options.js';
import type { PreflightResult } from '../src/types.js';
import { buildReplay } from './scene-files.js';

const READY: PreflightResult = { renderer: true, display: true, encoder: 'libx264', probes: [] };
const auth = settings.authToken ? { authorization: `Bearer ${settings.authToken}` } : {};
const ME = '10.1.1.1';
const OTHER = '10.2.2.2';
const SMALL: RenderOptions = { ...DEFAULT_RENDER_OPTIONS, resolution: '720p' };

type App = Awaited<ReturnType<typeof createHttpServer>>;
type Response = Awaited<ReturnType<App['inject']>>;
interface Bench {
  app: App;
  database: RenderDatabase;
  enqueued: string[];
  cancelled: string[];
  /** A render with its replay on the disk; answers its id. */
  add(status: 'resolving' | 'queued' | 'rendering' | 'completed' | 'failed' | 'cancelled', client?: string): Promise<string>;
  replay(id: string): string;
  send(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', url: string, payload?: object, client?: string): Promise<Response>;
}

async function withServer(run: (bench: Bench) => Promise<void>, extra: Partial<HttpDependencies> = {}): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-queue-http-'));
  const replays = path.join(directory, 'replays');
  const skins = path.join(directory, 'skins');
  await mkdir(replays);
  await mkdir(path.join(skins, 'Cool'), { recursive: true });
  await writeFile(path.join(skins, 'Cool', 'skin.ini'), '');
  const database = new RenderDatabase(path.join(directory, 'render.db'));
  const enqueued: string[] = [];
  const cancelled: string[] = [];
  const app = await createHttpServer({
    database, queue: { enqueue: async (id: string) => { enqueued.push(id); }, cancel: async (id: string) => { cancelled.push(id); database.cancel(id); } },
    storage: { freeBytes: async () => 1024 ** 4, guardNewRender: async () => undefined },
    preflight: {}, preflightState: { current: () => READY, refreshIfNeeded: async () => READY },
    paths: { replays, videos: directory, data: directory, logs: directory }, skinsDir: skins, ...extra,
  } as unknown as HttpDependencies);
  const replay = (id: string): string => path.join(replays, `${id}.osr`);
  try {
    await run({
      app, database, enqueued, cancelled, replay,
      async add(status, client = ME) {
        const id = randomUUID();
        await writeFile(replay(id), buildReplay());
        database.createRender({ id, replayPath: replay(id), clientKey: client, encoder: 'libx264', options: SMALL });
        if (status === 'failed') database.markFailed(id, 'RENDER_FAILED', 'boom');
        else if (status === 'cancelled') database.cancel(id);
        else if (status !== 'resolving') {
          database.updateBeatmap(id, { id: 1, beatmapsetId: 2, title: 'T', artist: 'A', version: 'V', creator: 'C', totalLength: 90 });
          database.setStatus(id, 'queued');
          if (status !== 'queued') database.markRendering(id);
          if (status === 'completed') {
            database.setStatus(id, 'finalizing');
            database.markCompleted(id, path.join(directory, `${id}.mp4`), Date.now() + 60_000);
          }
        }
        return id;
      },
      send: (method, url, payload, client = ME) => app.inject({ method, url, headers: auth, remoteAddress: client, ...(payload ? { payload } : {}) }),
    });
  } finally {
    await app.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
}

const codeOf = (response: { json(): { error: { code: string } } }): string => response.json().error.code;

test('a failed render starts again from its replay and gives its place to the new one', async () => {
  await withServer(async ({ send, add, database, enqueued, replay }) => {
    const failed = await add('failed');
    const answer = await send('POST', `/api/renders/${failed}/again`);
    assert.equal(answer.statusCode, 200, answer.body);
    const { id } = answer.json();
    assert.notEqual(id, failed);
    assert.deepEqual(enqueued, [id]);
    assert.deepEqual(await readFile(replay(id)), await readFile(replay(failed)));
    assert.equal(database.getRender(id)?.height, 720, 'with the settings of the first one');
    const list = (await send('GET', '/api/renders')).json().renders as Array<{ id: string; options: RenderOptions }>;
    assert.deepEqual(list.map((row) => row.id), [id]);
    assert.equal(list[0].options.resolution, '720p');
  });
});

test('a finished render stays in the list when it is rendered again with other settings', async () => {
  await withServer(async ({ send, add, database }) => {
    const done = await add('completed');
    const answer = await send('POST', `/api/renders/${done}/again`, { options: { resolution: '480p', skin: 'Cool' } });
    assert.equal(answer.statusCode, 200, answer.body);
    assert.deepEqual([database.getRender(answer.json().id)?.height, database.getRender(done)?.replaced_by], [480, null]);
    assert.equal((await send('GET', '/api/renders')).json().renders.length, 2);
  });
});

test('what cannot be rendered again says why, and leaves no replay behind', async () => {
  await withServer(async ({ send, add, database, replay, enqueued }) => {
    assert.equal(codeOf(await send('POST', `/api/renders/${await add('queued')}/again`)), 'RENDER_ACTIVE');
    assert.equal(codeOf(await send('POST', `/api/renders/${await add('rendering')}/again`)), 'RENDER_ACTIVE');
    const gone = await add('failed');
    await rm(replay(gone));
    const answer = await send('POST', `/api/renders/${gone}/again`);
    assert.deepEqual([answer.statusCode, codeOf(answer)], [410, 'REPLAY_GONE']);
    const deleted = await add('completed');
    database.markFilesDeleted(deleted);
    assert.equal(codeOf(await send('POST', `/api/renders/${deleted}/again`)), 'REPLAY_GONE');
    const failed = await add('failed');
    for (const options of [{ skin: 'Nope' }, { resolution: '9000p' }, 'text']) {
      assert.equal(codeOf(await send('POST', `/api/renders/${failed}/again`, { options })), 'INVALID_OPTIONS');
    }
    await writeFile(replay(failed), 'no longer a replay');
    assert.equal((await send('POST', `/api/renders/${failed}/again`)).statusCode, 400);
    assert.equal(database.getRender(failed)?.replaced_by, null);
    assert.deepEqual(enqueued, []);
    await access(replay(failed));
  });
});

test('settings of a waiting render change, those of a started one do not', async () => {
  await withServer(async ({ send, add, database }) => {
    const waiting = await add('queued');
    const answer = await send('PATCH', `/api/renders/${waiting}`, { options: { resolution: '1080p', skin: 'Cool' } });
    assert.equal(answer.statusCode, 200, answer.body);
    assert.deepEqual([answer.json().options.skin, database.getRender(waiting)?.height], ['Cool', 1080]);
    assert.equal(codeOf(await send('PATCH', `/api/renders/${waiting}`, { options: { skin: '../x' } })), 'INVALID_OPTIONS');
    assert.equal(codeOf(await send('PATCH', `/api/renders/${waiting}`, {})), 'INVALID_OPTIONS');
    assert.equal(database.getRender(waiting)?.height, 1080);
    const started = await send('PATCH', `/api/renders/${await add('rendering')}`, { options: {} });
    assert.deepEqual([started.statusCode, codeOf(started)], [409, 'RENDER_ACTIVE']);
  });
});

test('one change reaches every waiting render and leaves their other settings alone', async () => {
  await withServer(async ({ send, add, database }) => {
    const [one, two] = [await add('queued'), await add('resolving')];
    const [running, foreign] = [await add('rendering'), await add('queued', OTHER)];
    await send('PATCH', `/api/renders/${one}`, { options: { backgroundDim: 77 } });
    const answer = await send('PATCH', '/api/queue', { options: { resolution: '480p' } });
    assert.deepEqual([answer.statusCode, answer.json()], [200, { changed: 2 }]);
    assert.deepEqual([one, two, running, foreign].map((id) => database.getRender(id)?.height), [480, 480, 720, 720]);
    assert.equal(JSON.parse(database.getRender(one)?.options_json ?? '{}').backgroundDim, 77);
    for (const bad of [{}, { options: null }, { options: [] }, { options: 'x' }, { options: { resolution: '1p' } }, { options: { skin: 'Nope' } }]) {
      assert.equal(codeOf(await send('PATCH', '/api/queue', bad)), 'INVALID_OPTIONS', JSON.stringify(bad));
    }
    assert.equal(database.getRender(one)?.height, 480);
  });
});

test('cancelling the queue leaves the running render and other people alone, and goes from back to front', async () => {
  await withServer(async ({ send, add, database, cancelled }) => {
    const [running, first, second, foreign] = [await add('rendering'), await add('queued'), await add('resolving'), await add('queued', OTHER)];
    const answer = await send('DELETE', '/api/queue');
    assert.deepEqual([answer.statusCode, answer.json()], [200, { cancelled: 2 }]);
    assert.deepEqual(cancelled, [second, first]);
    assert.deepEqual([running, foreign].map((id) => database.getRender(id)?.status), ['rendering', 'queued']);
    const list = (await send('GET', '/api/renders')).json().renders as Array<{ id: string }>;
    assert.deepEqual(list.map((row) => row.id), [running, first, second], 'cancelled ones keep the order they had');
    assert.deepEqual((await send('DELETE', '/api/queue')).json(), { cancelled: 0 });
  });
});

test('the order of the queue is the one that was sent, and only good ids are taken', async () => {
  await withServer(async ({ send, add }) => {
    const ids = [await add('queued'), await add('queued'), await add('queued')];
    const order = [ids[2], ids[0], ids[1]];
    assert.equal((await send('PUT', '/api/queue', { order })).statusCode, 200);
    const list = (await send('GET', '/api/renders')).json().renders as Array<{ id: string; queuePosition: number }>;
    assert.deepEqual([...list].sort((a, b) => a.queuePosition - b.queuePosition).map((row) => row.id), order);
    for (const bad of [{}, { order: 'x' }, { order: [1] }, { order: ['../x'] }, { order: Array(10_000).fill(ids[0]) }]) {
      assert.equal((await send('PUT', '/api/queue', bad)).statusCode, 400);
    }
  });
});

test('other people cannot restart, change or move a render', async () => {
  await withServer(async ({ send, add, database, enqueued }) => {
    const waiting = [await add('queued'), await add('queued')];
    const failed = await add('failed');
    assert.equal((await send('POST', `/api/renders/${failed}/again`, undefined, OTHER)).statusCode, 404);
    assert.equal((await send('PATCH', `/api/renders/${waiting[0]}`, { options: { resolution: '480p' } }, OTHER)).statusCode, 404);
    await send('PUT', '/api/queue', { order: [waiting[1], waiting[0]] }, OTHER);
    assert.deepEqual(waiting.map((id) => database.queuePosition(id)), [1, 2]);
    assert.equal(database.getRender(waiting[0])?.height, 720);
    assert.deepEqual(enqueued, []);
  });
});

test('one client can have only so many unfinished renders', async () => {
  await withServer(async ({ send, add, database }) => {
    const failed = await add('failed');
    for (let count = 0; count < appConfig.queue.perClient; count += 1) {
      database.createRender({ id: `r${count}`, replayPath: '/r.osr', clientKey: ME, encoder: 'libx264' });
    }
    const answer = await send('POST', `/api/renders/${failed}/again`);
    assert.deepEqual([answer.statusCode, codeOf(answer)], [429, 'QUEUE_FULL']);
  });
});

test('the list says how long a waiting render will take once there is something to go by', async () => {
  await withServer(async ({ send, add, database }) => {
    const waiting = await add('queued');
    const row = async (): Promise<{ estimateMs: number | null; speed: number | null; eta: string | null }> =>
      ((await send('GET', '/api/renders')).json().renders as Array<{ id: string; estimateMs: number; speed: number; eta: string }>).find(({ id }) => id === waiting)!;
    assert.equal((await row()).estimateMs, null);
    const done = await add('completed');
    database.db.prepare('UPDATE renders SET started_at = 0, completed_at = 45000 WHERE id = ?').run(done);
    assert.equal((await row()).estimateMs, 45_000, 'same length, same time');
    assert.deepEqual([(await row()).speed, (await row()).eta], [null, null]);
  });
});

test('until a render has finished, the one that runs says how long the others will take', async () => {
  await withServer(async ({ send, add, database }) => {
    await add('rendering');
    const [same, other] = [await add('queued'), await add('queued')];
    database.updateOptions(other, { ...SMALL, resolution: '1080p' });
    const rows = (await send('GET', '/api/renders')).json().renders as Array<{ id: string; estimateMs: number | null }>;
    const estimate = (id: string) => rows.find((row) => row.id === id)?.estimateMs;
    assert.deepEqual([estimate(same), estimate(other)], [30_000, null], '90 s at three times the speed; nothing is known about 1080p');
  }, { queue: { liveStats: () => ({ speed: 3, eta: '10s' }) } } as unknown as Partial<HttpDependencies>);
});

test('the list knows the file of a render before and without its map, also after another try', async () => {
  await withServer(async ({ app, send, add, database }) => {
    const upload = async (fileName: string) => app.inject({
      method: 'POST', url: '/api/renders', remoteAddress: ME, headers: { ...auth, 'content-type': 'multipart/form-data; boundary=cut' },
      payload: Buffer.concat([Buffer.from(`--cut\r\nContent-Disposition: form-data; name="replay"; filename="${fileName}"\r\n\r\n`), buildReplay(), Buffer.from('\r\n--cut--\r\n')]),
    });
    const names = async () => ((await send('GET', '/api/renders')).json().renders as Array<{ id: string; fileName: string | null }>).map((row) => row.fileName);
    const answer = await upload('ネコ playing A - B (C) [D].osr');
    assert.equal(answer.statusCode, 200, answer.body);
    assert.deepEqual(await names(), ['ネコ playing A - B (C) [D].osr']);
    const { id } = answer.json();
    assert.ok(!(await send('GET', `/api/renders/${id}`)).body.includes('ネコ playing'), 'only the list of the owner has it');
    database.markFailed(id, 'BEATMAP_NOT_FOUND', 'none');
    assert.equal((await send('POST', `/api/renders/${id}/again`)).statusCode, 200);
    assert.deepEqual(await names(), ['ネコ playing A - B (C) [D].osr']);
    await add('queued');
    assert.deepEqual(await names(), ['ネコ playing A - B (C) [D].osr', null], 'renders of an older version have none');
  });
});

test('the name of an uploaded file is one short line without folders', () => {
  assert.equal(replayName('a b.osr'), 'a b.osr');
  assert.equal(replayName('../../etc/x.osr'), 'x.osr');
  assert.equal(replayName('C:\\games\\x.osr'), 'x.osr');
  assert.equal(replayName('a\r\nb\u0000.osr'), 'a b .osr');
  assert.equal(replayName(`${'x'.repeat(400)}.osr`)?.length, 255);
  for (const none of ['', '  ', 'folder/']) assert.equal(replayName(none), null);
});

test('starting renders again counts like uploads', async () => {
  await withServer(async ({ send, add }) => {
    const client = '10.3.3.3';
    const running = await add('queued', client);
    for (let count = 0; count < appConfig.queue.uploadsPerMinute; count += 1) {
      assert.equal((await send('POST', `/api/renders/${running}/again`, undefined, client)).statusCode, 409);
    }
    const answer = await send('POST', `/api/renders/${running}/again`, undefined, client);
    assert.deepEqual([answer.statusCode, codeOf(answer)], [429, 'TOO_MANY_REQUESTS']);
  });
});

test('requests that come in together do not get past the limits or start a render twice', async () => {
  await withServer(async ({ send, add, database }) => {
    const client = '10.4.4.4';
    const twice = await add('failed', client);
    const answers = await Promise.all([1, 2, 3].map(() => send('POST', `/api/renders/${twice}/again`, undefined, client)));
    assert.deepEqual(answers.map(({ statusCode }) => statusCode).sort(), [200, 409, 409]);
    assert.equal(database.activeCountForClient(client), 1);
    assert.equal((await send('POST', `/api/renders/${twice}/again`, undefined, client)).statusCode, 409, 'also later');

    const others = await Promise.all(Array.from({ length: 8 }, () => add('failed', client)));
    for (let count = 1; count < appConfig.queue.perClient - 2; count += 1) {
      database.createRender({ id: `r${count}`, replayPath: '/r.osr', clientKey: client, encoder: 'libx264' });
    }
    const last = await Promise.all(others.map((id) => send('POST', `/api/renders/${id}/again`, undefined, client)));
    assert.equal(last.filter(({ statusCode }) => statusCode === 200).length, 2);
    assert.equal(database.activeCountForClient(client), appConfig.queue.perClient);
  });
});

test('two changes of a render at once are both kept, and so are the settings of plugins', async () => {
  const plugins = { normalize: (input: object) => input, list: () => [], refresh: async () => undefined };
  await withServer(async ({ send, add, database }) => {
    const [id, other] = [await add('queued'), await add('queued')];
    const options = (which = id) => JSON.parse(database.getRender(which)!.options_json) as RenderOptions;
    await send('PATCH', `/api/renders/${id}`, { options: { skin: 'Cool', plugins: { keys: { enabled: true, size: 3 } } } });
    await Promise.all([
      send('PATCH', `/api/renders/${id}`, { options: { skin: 'Cool', backgroundDim: 70 } }),
      send('PATCH', '/api/queue', { options: { skin: 'Cool', cursorSize: 20 } }),
      send('PATCH', `/api/renders/${id}`, { options: { plugins: { keys: { size: 5 } } } }),
    ]);
    assert.deepEqual([options().skin, options().backgroundDim, options().cursorSize], ['Cool', 70, 20]);
    assert.deepEqual(options().plugins, { keys: { enabled: true, size: 5 } });
    assert.deepEqual([options(other).cursorSize, options(other).plugins], [20, {}]);
    for (const bad of [{ plugins: 1 }, { plugins: { keys: 1 } }, { plugins: { '../x': {} } }, { skin: 'Gone' }, { skin: 5 }]) {
      assert.equal(codeOf(await send('PATCH', `/api/renders/${id}`, { options: bad })), 'INVALID_OPTIONS', JSON.stringify(bad));
      assert.equal(codeOf(await send('PATCH', '/api/queue', { options: bad })), 'INVALID_OPTIONS', JSON.stringify(bad));
    }
  }, { plugins } as unknown as Partial<HttpDependencies>);
});

test('a render can be looked at by everyone with its address, but only cancelled by the client it belongs to', async () => {
  await withServer(async ({ send, add, cancelled }) => {
    const id = await add('queued');
    assert.equal((await send('GET', `/api/renders/${id}`)).json().own, true);
    assert.equal((await send('GET', `/api/renders/${id}`, undefined, OTHER)).json().own, false);
    assert.equal((await send('DELETE', `/api/renders/${id}`, undefined, OTHER)).statusCode, 404);
    assert.deepEqual(cancelled, []);
    assert.equal((await send('DELETE', `/api/renders/${id}`)).statusCode, 200);
    assert.deepEqual(cancelled, [id]);
  });
});

test('cleared renders do not push finished ones out of the list', async () => {
  await withServer(async ({ send, add, database }) => {
    const done = await add('completed');
    for (const status of ['failed', 'cancelled'] as const) database.markFilesDeleted(await add(status));
    const kept = await add('cancelled');
    const rows = (await send('GET', '/api/renders?limit=2')).json().renders as Array<{ id: string }>;
    assert.deepEqual(rows.map((row) => row.id).sort(), [done, kept].sort());
  });
});

test('a body that is no JSON is the fault of the request, and a replay that disappears is said to be gone', async () => {
  let file = '';
  await withServer(async ({ app, send, add, replay }) => {
    const id = await add('queued');
    for (const payload of ['{', '', '{"__proto__":{"a":1}}']) {
      const answer = await app.inject({ method: 'PATCH', url: `/api/renders/${id}`, remoteAddress: ME, headers: { ...auth, 'content-type': 'application/json' }, payload });
      assert.deepEqual([answer.statusCode, codeOf(answer)], [400, 'INVALID_REQUEST'], payload);
    }
    const failed = await add('failed');
    file = replay(failed);
    const answer = await send('POST', `/api/renders/${failed}/again`);
    assert.deepEqual([answer.statusCode, codeOf(answer)], [410, 'REPLAY_GONE']);
  }, { storage: { freeBytes: async () => 1024 ** 4, guardNewRender: async () => rm(file) } } as unknown as Partial<HttpDependencies>);
});
