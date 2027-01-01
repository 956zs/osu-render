import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { settings } from '../src/config.js';
import { createHttpServer, type HttpDependencies } from '../src/http.js';
import { DEFAULT_RENDER_OPTIONS } from '../src/render-options.js';
import { readRenderScene } from '../src/render-scene.js';
import type { RenderRow } from '../src/types.js';
import { CHECKSUM, OSU, PNG, REPLAY_INPUT, SCORE_INFO, WAV, buildReplay } from './scene-files.js';

const LIMITS = { maxOsuBytes: 1 << 20, maxObjects: 100, maxReplayInputBytes: 1 << 20, maxReplayFrames: 1000, maxImageBytes: 1 << 20 };
const ID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const auth = settings.authToken ? { authorization: `Bearer ${settings.authToken}` } : {};

interface Files { directory: string; map: string; row: RenderRow }

async function withFiles(run: (files: Files) => Promise<void>): Promise<void> {
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), 'osu-render-scene-')));
  const songs = path.join(directory, 'song');
  const skin = path.join(directory, 'skins', 'My Skin');
  await mkdir(songs); await mkdir(skin, { recursive: true });
  const map = path.join(songs, 'map.osu');
  const replay = path.join(directory, 'play.osr');
  await Promise.all([
    writeFile(map, OSU), writeFile(path.join(songs, 'bg.png'), PNG), writeFile(path.join(directory, 'secret.png'), PNG),
    writeFile(replay, buildReplay({ counts: [9, 1, 0, 0, 0, 0], input: REPLAY_INPUT })),
    writeFile(path.join(skin, 'skin.ini'), '[Colours]\nCombo1: 255,0,0'), writeFile(path.join(skin, 'hitcircle.png'), PNG),
    writeFile(path.join(skin, 'cursor.png'), '<script>alert(1)</script>'), writeFile(path.join(skin, 'normal-hitnormal.wav'), WAV), writeFile(path.join(skin, 'combobreak.wav'), '<script>'),
  ]);
  const row = { id: ID, beatmap_checksum: CHECKSUM, mods: 'HD', options_json: JSON.stringify(DEFAULT_RENDER_OPTIONS), replay_path: replay } as RenderRow;
  try { await run({ directory, map, row }); } finally { await rm(directory, { recursive: true, force: true }); }
}

async function withServer(run: (app: Awaited<ReturnType<typeof createHttpServer>>, files: Files) => Promise<void>, scene = true, covers?: HttpDependencies['covers']): Promise<void> {
  await withFiles(async (files) => {
    const { directory } = files;
    const app = await createHttpServer({
      database: { getRender: (id: string) => (id === ID ? files.row : undefined) }, queue: {}, storage: {}, preflight: {},
      preflightState: {}, paths: { replays: directory, videos: directory, data: directory, logs: directory }, skinsDir: path.join(directory, 'skins'), covers,
      ...(scene ? { scene: { findBeatmapFile: async (checksum: string) => (checksum === CHECKSUM ? files.map : null) } } : {}),
    } as unknown as HttpDependencies);
    try { await run(app, files); } finally { await app.close(); }
  });
}

test('puts map, replay and timeline of a render together', async () => {
  await withFiles(async ({ map, row }) => {
    const scene = await readRenderScene(row, { findBeatmapFile: async () => map }, LIMITS);
    assert.deepEqual(scene.objects.map(({ kind, t }) => [kind, t]), [['circle', 3000], ['slider', 3500]]);
    assert.deepEqual([scene.mods, scene.background, scene.rate], ['HD', true, 1]);
    assert.deepEqual(scene.play?.cursor, { t: [15, 31], x: [101, 110], y: [200, 210] });
    assert.equal(scene.play?.score, 123456);
    assert.equal(scene.play?.accuracy, (9 * 300 + 100) / 3000);
    // Skip intro: the video starts shortly before the first object.
    assert.ok(scene.timeline && scene.timeline.startMs > 0 && scene.timeline.startMs < 3000);
  });
});

test('a battle has the cursor of the second player too, on the map as the first one plays it', async () => {
  await withFiles(async ({ directory, map, row }) => {
    const rival = path.join(directory, 'rival.osr');
    await writeFile(rival, buildReplay({ player: 'rival', input: REPLAY_INPUT }));
    const read = (more: Partial<RenderRow>) => readRenderScene({ ...row, ...more }, { findBeatmapFile: async () => map }, LIMITS);
    assert.equal((await read({})).rival, null);
    assert.deepEqual((await read({ rival_path: rival, rival_mods: 'HD' })).rival?.cursor, { t: [15, 31], x: [101, 110], y: [200, 210] });
    assert.deepEqual((await read({ rival_path: rival, rival_mods: 'HDHR' })).rival?.cursor.y, [184, 174], 'HR turns the map upside down');
    assert.equal((await read({ rival_path: path.join(directory, 'gone.osr'), rival_mods: '' })).rival, null);
  });
});

test('draws an osu!lazer replay at the speed and with the circles the player set', async () => {
  await withFiles(async ({ map, row }) => {
    const read = async (scoreInfo: Buffer) => {
      await writeFile(row.replay_path, buildReplay({ input: REPLAY_INPUT, scoreInfo }));
      return readRenderScene({ ...row, mods: 'DT' }, { findBeatmapFile: async () => map }, LIMITS);
    };
    const scene = await read(SCORE_INFO.adjusted);
    assert.deepEqual([scene.rate, scene.timeline?.rate, scene.preempt, scene.radius], [1.2, 1.2, 375, 45.44]);
    const damaged = await read(Buffer.alloc(40, 1));
    assert.equal(damaged.timeline, null);
    assert.deepEqual(damaged.play?.cursor.t, [15, 31]);
  });
});

test('shows the map without the replay, the background or the timeline when they are gone', async () => {
  await withFiles(async ({ map, row }) => {
    const sources = { findBeatmapFile: async () => map };
    assert.equal((await readRenderScene({ ...row, replay_path: `${row.replay_path}.gone` }, sources, LIMITS)).play, null);
    assert.equal((await readRenderScene(row, sources, { ...LIMITS, maxReplayInputBytes: 10 })).play, null);
    assert.equal((await readRenderScene({ ...row, options_json: '{' }, sources, LIMITS)).timeline, null);
    await rm(path.join(path.dirname(map), 'bg.png'));
    assert.equal((await readRenderScene(row, sources, LIMITS)).background, false);
  });
});

test('answers 404 when the map is unknown, evicted or too large', async () => {
  await withFiles(async ({ map, row }) => {
    const expected = { code: 'SCENE_UNAVAILABLE', statusCode: 404 };
    await assert.rejects(readRenderScene({ ...row, beatmap_checksum: null }, { findBeatmapFile: async () => map }, LIMITS), expected);
    await assert.rejects(readRenderScene(row, { findBeatmapFile: async () => null }, LIMITS), expected);
    await assert.rejects(readRenderScene(row, { findBeatmapFile: async () => { throw new Error('disk'); } }, LIMITS), expected);
    await assert.rejects(readRenderScene(row, { findBeatmapFile: async () => map }, { ...LIMITS, maxOsuBytes: 10 }), expected);
  });
});

test('GET /api/renders/:id/scene and /background', async () => {
  await withServer(async (app, { map }) => {
    const get = (url: string) => app.inject({ method: 'GET', url, headers: auth });
    const scene = await get(`/api/renders/${ID}/scene`);
    assert.equal(scene.statusCode, 200, scene.body);
    assert.equal(scene.headers['cache-control'], 'no-store');
    assert.equal(scene.json().objects.length, 2);
    assert.ok(!scene.body.includes(path.dirname(map)), 'no server paths');
    const background = await get(`/api/renders/${ID}/background`);
    assert.equal(background.statusCode, 200);
    assert.equal(background.headers['content-type'], 'image/png');
    assert.equal(background.headers['x-content-type-options'], 'nosniff');
    assert.match(String(background.headers['content-security-policy']), /sandbox/);
    assert.deepEqual(background.rawPayload, PNG);
    for (const url of [`/api/renders/${OTHER}/scene`, `/api/renders/${OTHER}/background`, '/api/renders/nope/scene']) assert.ok((await get(url)).statusCode >= 400, url);
    // A map may name any file as its background; it stays inside the map's folder.
    await writeFile(map, OSU.replace('BG.png', '../secret.png'));
    assert.equal((await get(`/api/renders/${ID}/scene`)).json().background, false);
    const outside = await get(`/api/renders/${ID}/background`);
    assert.equal(outside.statusCode, 404);
    assert.equal(outside.json().error.code, 'SCENE_UNAVAILABLE');
  });
});

test('both answer 404 on a server without maps', async () => {
  await withServer(async (app) => {
    for (const part of ['scene', 'background']) {
      const response = await app.inject({ method: 'GET', url: `/api/renders/${ID}/${part}`, headers: auth });
      assert.equal(response.json().error.code, 'SCENE_UNAVAILABLE');
    }
  }, false);
});

test('GET /api/skins/:name and its pictures', async () => {
  await withServer(async (app) => {
    const get = (url: string) => app.inject({ method: 'GET', url, headers: auth });
    const preview = await get('/api/skins/My%20Skin');
    assert.equal(preview.statusCode, 200, preview.body);
    assert.deepEqual(preview.json(), { colors: ['#ff0000'], sliderBorder: null, sliderTrack: null, overlap: -2, comboOverlap: 0, elements: { hitcircle: 1, cursor: 1 }, sounds: ['hit', 'break'] });
    const circle = await get('/api/skins/My%20Skin/hitcircle');
    assert.deepEqual([circle.statusCode, circle.headers['content-type']], [200, 'image/png']);
    assert.deepEqual(circle.rawPayload, PNG);
    for (const url of ['/api/skins/default', '/api/skins/Nope', '/api/skins/..', '/api/skins/..%2Fskins%2FMy%20Skin', '/api/skins/My%20Skin/cursor',
      '/api/skins/My%20Skin/skin.ini', '/api/skins/My%20Skin/..%2F..%2Fsecret', '/api/skins/My%20Skin/approachcircle']) {
      const response = await get(url);
      assert.equal(response.statusCode, 404, url);
      assert.ok(!response.body.includes('script'), url);
    }
  });
});

test('GET /api/skins/:name/sounds/:sound', async () => {
  await withServer(async (app) => {
    const get = (url: string) => app.inject({ method: 'GET', url, headers: auth });
    const hit = await get('/api/skins/My%20Skin/sounds/hit');
    assert.deepEqual([hit.statusCode, hit.headers['content-type'], hit.headers['x-content-type-options']], [200, 'audio/wav', 'nosniff']);
    assert.match(String(hit.headers['content-security-policy']), /sandbox/);
    assert.deepEqual(hit.rawPayload, WAV);
    for (const url of ['/api/skins/My%20Skin/sounds/break', '/api/skins/My%20Skin/sounds/finish', '/api/skins/My%20Skin/sounds/..%2Fskin.ini', '/api/skins/default/sounds/hit', '/api/skins/Nope/sounds/hit']) {
      const response = await get(url);
      assert.equal(response.statusCode, 404, url);
      assert.ok(!response.body.includes('<script'), url);
    }
  });
});

test('GET /api/renders/:id/cover/:size asks for the map of the render and nothing else', async () => {
  const asked: unknown[] = [];
  const get = async (set: number | null | undefined, size: string) => { asked.push([set, size]); return size === 'page' ? null : { type: 'image/png' as const, body: PNG }; };
  await withServer(async (app, { row }) => {
    row.beatmapset_id = 77;
    const read = (url: string) => app.inject({ method: 'GET', url, headers: auth });
    const cover = await read(`/api/renders/${ID}/cover/band`);
    assert.deepEqual([cover.statusCode, cover.headers['content-type'], cover.headers['x-content-type-options']], [200, 'image/png', 'nosniff']);
    assert.deepEqual(cover.rawPayload, PNG);
    assert.equal((await read(`/api/renders/${ID}/cover/page`)).json().error.code, 'NOT_FOUND');
    for (const url of [`/api/renders/${ID}/cover/huge`, `/api/renders/${ID}/cover`, `/api/renders/${OTHER}/cover/band`]) assert.equal((await read(url)).statusCode, 404, url);
  }, true, { get } as HttpDependencies['covers']);
  assert.deepEqual(asked, [[77, 'band'], [77, 'page']]);
  await withServer(async (app) => {
    assert.equal((await app.inject({ method: 'GET', url: `/api/renders/${ID}/cover/band`, headers: auth })).statusCode, 404);
  });
});

test('GET /api/renders/:id/thumb is the background of the map, else its cover, else nothing', async () => {
  const COVER = Buffer.from('cover');
  const get = async (set: number | null | undefined) => (set ? { type: 'image/jpeg' as const, body: COVER } : null);
  await withServer(async (app, { map, row }) => {
    const read = () => app.inject({ method: 'GET', url: `/api/renders/${ID}/thumb`, headers: auth });
    const own = await read();
    assert.deepEqual([own.statusCode, own.headers['content-type'], own.headers['x-content-type-options']], [200, 'image/png', 'nosniff']);
    assert.deepEqual(own.rawPayload, PNG);
    row.beatmapset_id = 77;
    await rm(path.join(path.dirname(map), 'bg.png'));
    assert.deepEqual((await read()).rawPayload, COVER);
    row.beatmapset_id = null;
    assert.equal((await read()).json().error.code, 'NOT_FOUND');
  }, true, { get } as HttpDependencies['covers']);
});
