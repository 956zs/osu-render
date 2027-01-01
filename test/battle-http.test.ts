import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { appConfig } from '../src/app-config.js';
import { limits, settings } from '../src/config.js';
import { RenderDatabase } from '../src/database.js';
import { createHttpServer, type HttpDependencies } from '../src/http.js';
import { DEFAULT_RENDER_OPTIONS } from '../src/render-options.js';
import type { PreflightResult, ReplayMetadata } from '../src/types.js';
import { CHECKSUM, buildReplay } from './scene-files.js';

const READY: PreflightResult = { renderer: true, display: true, encoder: 'libx264', probes: [] };
const auth = settings.authToken ? { authorization: `Bearer ${settings.authToken}` } : {};
const ONE = buildReplay({ player: 'one', mods: 0 });
const TWO = buildReplay({ player: 'two', mods: 8 });

/** One field of the form: a file when it has a name, else text. */
type Field = [name: string, value: Buffer | string, fileName?: string];
type App = Awaited<ReturnType<typeof createHttpServer>>;
type Response = Awaited<ReturnType<App['inject']>>;
interface Bench {
  client: string;
  database: RenderDatabase;
  replays: string;
  enqueued: Array<[string, ReplayMetadata, ReplayMetadata | undefined]>;
  battle(fields: Field[], client?: string): Promise<Response>;
  send(method: 'GET' | 'POST' | 'DELETE', url: string, payload?: object): Promise<Response>;
  /** An own render with this replay; answers its id. */
  add(replay: Buffer, client?: string): Promise<string>;
}

let clients = 0;

async function withServer(run: (bench: Bench) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-battle-http-'));
  const replays = path.join(directory, 'replays');
  await mkdir(replays);
  const database = new RenderDatabase(path.join(directory, 'render.db'));
  const enqueued: Bench['enqueued'] = [];
  const app = await createHttpServer({
    database, queue: {
      enqueue: async (id: string, replay: ReplayMetadata, rival?: ReplayMetadata) => { enqueued.push([id, replay, rival]); database.updateReplay(id, replay, rival); },
      cancel: async (id: string) => { database.cancel(id); },
    },
    storage: { freeBytes: async () => 1024 ** 4, guardNewRender: async () => undefined },
    preflight: {}, preflightState: { current: () => READY, refreshIfNeeded: async () => READY },
    paths: { replays, videos: directory, data: directory, logs: directory }, skinsDir: directory,
  } as unknown as HttpDependencies);
  // Each test is somebody else, so that the uploads of one do not use up the allowance of the next.
  const me = `10.7.7.${clients += 1}`;
  try {
    await run({
      client: me, database, replays, enqueued,
      battle: (fields, client = me) => app.inject({
        method: 'POST', url: '/api/battles', remoteAddress: client, headers: { ...auth, 'content-type': 'multipart/form-data; boundary=cut' },
        payload: Buffer.concat([...fields.flatMap(([name, value, fileName]) => [
          Buffer.from(`--cut\r\nContent-Disposition: form-data; name="${name}"${fileName === undefined ? '' : `; filename="${fileName}"`}\r\n\r\n`), Buffer.from(value), Buffer.from('\r\n'),
        ]), Buffer.from('--cut--\r\n')]),
      }),
      send: (method, url, payload) => app.inject({ method, url, headers: auth, remoteAddress: me, ...(payload ? { payload } : {}) }),
      async add(replay, client = me) {
        const id = randomUUID();
        const file = path.join(replays, `${id}.osr`);
        await writeFile(file, replay);
        database.createRender({ id, replayPath: file, clientKey: client, encoder: 'libx264', options: DEFAULT_RENDER_OPTIONS, fileName: `${id}.osr` });
        return id;
      },
    });
  } finally {
    await app.close();
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
}

const codeOf = (response: Response): string => response.json().error.code;

test('two files become one render that knows both players', async () => {
  await withServer(async ({ battle, send, database, replays, enqueued }) => {
    const answer = await battle([['options', '{"battleView":"shared","resolution":"720p"}'], ['replay', ONE, 'a.osr'], ['rival', TWO, 'b.osr']]);
    assert.equal(answer.statusCode, 200, answer.body);
    const { id } = answer.json();
    const row = database.getRender(id)!;
    assert.deepEqual([await readFile(row.replay_path), await readFile(row.rival_path!)], [ONE, TWO]);
    assert.deepEqual((await readdir(replays)).sort(), [`${id}.osr`, `${id}.rival.osr`]);
    assert.deepEqual(enqueued.map(([queued, first, second]) => [queued, first.playerName, second?.playerName]), [[id, 'one', 'two']]);
    const [listed] = (await send('GET', '/api/renders')).json().renders;
    assert.deepEqual([listed.player, listed.rival, listed.fileName, listed.options.battleView], ['one', { player: 'two', mods: 'HD' }, 'a.osr', 'shared']);
    const single = (await send('GET', `/api/renders/${id}`)).json();
    assert.deepEqual([single.player, single.rival], ['one', { player: 'two', mods: 'HD' }]);
  });
});

test('renders of the same person can battle without an upload, also with a new file', async () => {
  await withServer(async ({ battle, add, database }) => {
    const [first, second] = [await add(ONE), await add(TWO)];
    const both = await battle([['replay', first], ['rival', second]]);
    assert.equal(both.statusCode, 200, both.body);
    const row = database.getRender(both.json().id)!;
    assert.deepEqual([await readFile(row.replay_path), await readFile(row.rival_path!)], [ONE, TWO]);
    assert.notEqual(row.replay_path, database.getRender(first)!.replay_path, 'a copy: the first render may be deleted');
    assert.equal(JSON.parse(row.options_json).battleView, 'split');
    const mixed = await battle([['replay', TWO, 'b.osr'], ['rival', first]]);
    assert.equal(mixed.statusCode, 200, mixed.body);
  });
});

test('what cannot battle says why and leaves nothing behind', async () => {
  await withServer(async ({ battle, add, database, replays, enqueued }) => {
    const gone = await add(ONE);
    await rm(path.join(replays, `${gone}.osr`));
    const deleted = await add(ONE);
    database.cancel(deleted);
    database.markFilesDeleted(deleted);
    const foreign = await add(ONE, '10.9.9.9');
    const before = (await readdir(replays)).sort();
    const rival: Field = ['rival', TWO, 'b.osr'];
    const cases: Array<[Field[], number, string]> = [
      [[['replay', ONE, 'a.osr'], ['rival', ONE, 'a.osr']], 400, 'BATTLE_SAME_REPLAY'],
      [[['replay', buildReplay({ checksum: 'f'.repeat(32) }), 'a.osr'], rival], 400, 'BATTLE_OTHER_MAP'],
      [[['replay', buildReplay({ mods: 64 }), 'a.osr'], rival], 400, 'BATTLE_OTHER_SPEED'],
      [[['replay', buildReplay({ playMode: 3 }), 'a.osr'], rival], 400, 'UNSUPPORTED_MODE'],
      [[['replay', 'no replay', 'a.osr'], rival], 400, 'INVALID_REPLAY'],
      [[['replay', ONE, 'a.zip'], rival], 400, 'INVALID_REPLAY'],
      [[rival], 400, 'INVALID_REPLAY'],
      [[], 400, 'INVALID_REPLAY'],
      [[['replay', ONE, 'a.osr'], ['replay', ONE, 'a.osr'], rival], 400, 'INVALID_REPLAY'],
      [[['replay', ONE, 'a.osr'], rival, ['other', 'x']], 400, 'INVALID_OPTIONS'],
      [[['replay', ONE, 'a.osr'], rival, ['options', '{"battleView":"both"}']], 400, 'INVALID_OPTIONS'],
      [[['replay', ONE, 'a.osr'], rival, ['options', 'x']], 400, 'INVALID_OPTIONS'],
      [[['replay', gone], rival], 410, 'REPLAY_GONE'],
      [[['replay', deleted], rival], 410, 'REPLAY_GONE'],
      [[['replay', foreign], rival], 404, 'INTERNAL_ERROR'],
      [[['replay', '../../etc/passwd'], rival], 404, 'INTERNAL_ERROR'],
    ];
    for (const [index, [fields, status, code]] of cases.entries()) {
      const answer = await battle(fields);
      assert.deepEqual([answer.statusCode, codeOf(answer)], [status, code], `${index}: ${answer.body}`);
      assert.ok(!answer.body.includes(replays), 'no paths in messages');
    }
    assert.deepEqual([(await readdir(replays)).sort(), enqueued], [before, []]);
  });
});

test('a replay that is too big does not become half of a battle', async () => {
  await withServer(async ({ battle, replays }) => {
    const answer = await battle([['replay', Buffer.alloc(limits.maxOsrBytes + 1), 'a.osr'], ['rival', TWO, 'b.osr']]);
    assert.equal(answer.statusCode, 413, answer.body);
    assert.deepEqual(await readdir(replays), []);
  });
});

test('a battle starts again with both replays, and without them it says that they are gone', async () => {
  await withServer(async ({ battle, send, database, replays }) => {
    const { id } = (await battle([['replay', ONE, 'a.osr'], ['rival', TWO, 'b.osr']])).json();
    database.markFailed(id, 'RENDER_FAILED', 'boom');
    const answer = await send('POST', `/api/renders/${id}/again`, { options: { battleView: 'shared' } });
    assert.equal(answer.statusCode, 200, answer.body);
    const row = database.getRender(answer.json().id)!;
    assert.deepEqual([await readFile(row.replay_path), await readFile(row.rival_path!)], [ONE, TWO]);
    assert.equal(row.rival_player, 'two');
    database.markFailed(row.id, 'RENDER_FAILED', 'boom');
    await rm(row.rival_path!);
    const before = (await readdir(replays)).sort();
    const gone = await send('POST', `/api/renders/${row.id}/again`);
    assert.deepEqual([gone.statusCode, codeOf(gone)], [410, 'REPLAY_GONE']);
    assert.deepEqual((await readdir(replays)).sort(), before);
  });
});

test('a battle side by side is said to take longer than one video', async () => {
  await withServer(async ({ add, battle, send, database }) => {
    const beatmap = { id: 1, beatmapsetId: 2, title: 'T', artist: 'A', version: 'V', creator: 'C', totalLength: 90, checksum: CHECKSUM };
    const done = await add(ONE);
    database.updateBeatmap(done, beatmap);
    for (const status of ['queued', 'rendering', 'finalizing'] as const) database.setStatus(done, status);
    database.markCompleted(done, '/v.mp4', Date.now() + 60_000);
    database.db.prepare('UPDATE renders SET started_at = 0, completed_at = 40000 WHERE id = ?').run(done);
    const estimate = async (battleView: string): Promise<number> => {
      const { id } = (await battle([['replay', ONE, 'a.osr'], ['rival', TWO, 'b.osr'], ['options', JSON.stringify({ battleView })]])).json();
      database.updateBeatmap(id, beatmap);
      return ((await send('GET', '/api/renders')).json().renders as Array<{ id: string; estimateMs: number }>).find((row) => row.id === id)!.estimateMs;
    };
    assert.equal(await estimate('shared'), 40_000);
    assert.equal(await estimate('split'), 40_000 * appConfig.battle.splitPercent / 100);
  });
});
