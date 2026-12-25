import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createConnection, type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { HttpDependencies } from '../src/http.js';
import { createPreviewSigner } from '../src/preview-url.js';
import type { PreflightResult } from '../src/types.js';

// settings are read once at import, so the token has to be there before http.ts loads.
const TOKEN = 'http-auth-test-token';
process.env.AUTH_TOKEN = TOKEN;
const { createHttpServer } = await import('../src/http.js');

const READY: PreflightResult = { renderer: true, display: true, encoder: 'libx264', probes: [] };
const ID = '11111111-2222-4333-8444-555555555555';
const auth = { authorization: `Bearer ${TOKEN}` };

async function withServer(run: (app: Awaited<ReturnType<typeof createHttpServer>>, video: string, applied: () => number) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-auth-'));
  const video = path.join(directory, `${ID}.mp4`);
  await writeFile(video, '0123456789');
  const signer = createPreviewSigner({ ttlSeconds: 3600 });
  let applied = 0;
  const dependencies = {
    database: {
      getRender: (id: string) => (id === ID ? { id: ID, status: 'completed', video_path: video, files_deleted_at: null } : undefined),
      rendersForClient: () => [], queuedCount: () => 0,
    },
    queue: {}, storage: { freeBytes: async () => 1024 ** 4 }, preflight: { health: async () => ({ status: 'ok' }) },
    preflightState: { current: () => READY, refreshIfNeeded: async () => READY },
    paths: { replays: directory, videos: directory, data: directory, logs: directory },
    updater: { applying: false, checkLatest: async () => ({}), apply: async () => { applied += 1; return {}; }, restartIfPending: () => undefined },
    previewSigner: signer,
  } as unknown as HttpDependencies;
  const app = await createHttpServer(dependencies);
  try { await run(app, signer.url(ID), () => applied); } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
}

/** Status of a request whose request line is sent exactly as given (app.inject and fetch normalise the address). */
function rawStatus(port: number, requestLine: string, headers: readonly string[] = []): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: '127.0.0.1', port }, () => {
      socket.write([`${requestLine} HTTP/1.1`, 'Host: 127.0.0.1', 'Connection: close', ...headers, '', ''].join('\r\n'));
    });
    let text = '';
    socket.setEncoding('utf8').on('data', (chunk: string) => { text += chunk; }).on('error', reject)
      .on('close', () => resolve(Number(/^HTTP\/1\.1 (\d{3})/.exec(text)?.[1])));
  });
}

test('every address that reaches an /api route needs the token', async () => {
  await withServer(async (app, video, applied) => {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const { port } = app.server.address() as AddressInfo;
    for (const target of ['/api/renders', '/%61pi/renders', '/ap%69/renders', 'http://127.0.0.1/api/renders', `/%61pi/renders/${ID}/video`,
      `http://127.0.0.1/api/renders/${ID}/video`]) {
      assert.equal(await rawStatus(port, `GET ${target}`), 401, target);
      assert.equal(await rawStatus(port, `GET ${target}`, [`Authorization: Bearer ${TOKEN}`]), 200, target);
    }
    for (const target of [`/api/renders/${ID}/scene`, `/%61pi/renders/${ID}/background`, '/api/skins/default', '/%61pi/skins/default/cursor']) {
      assert.equal(await rawStatus(port, `GET ${target}`), 401, target);
    }
    for (const target of ['/api/update/apply', '/%61pi/update/apply', 'http://127.0.0.1/api/update/apply']) {
      assert.equal(await rawStatus(port, `POST ${target}`, ['Content-Length: 0']), 401, target);
    }
    assert.equal(applied(), 0);
    for (const target of ['/api%2Frenders', '//api/renders', '/API/renders']) {
      assert.equal(await rawStatus(port, `GET ${target}`), 404, target);
    }
    assert.equal(await rawStatus(port, 'GET /health'), 200);
    assert.equal(await rawStatus(port, 'GET /'), 200);
    assert.equal(await rawStatus(port, `GET ${video}`), 200);
  });
});

test('a signed link opens the video route only, whatever the spelling', async () => {
  await withServer(async (app, video) => {
    const query = video.slice(video.indexOf('?'));
    const forged = query.replace(/sig=.{4}/, 'sig=0000');
    const status = async (url: string, method: 'GET' | 'DELETE' = 'GET'): Promise<number> => (await app.inject({ method, url })).statusCode;
    assert.equal(await status(video), 200);
    assert.equal(await status(video.replace('/api/', '/%61pi/')), 200);
    assert.equal(await status(`/api/renders/${ID}/video${forged}`), 403);
    assert.equal(await status(`/%61pi/renders/${ID}/video${forged}`), 403);
    assert.equal(await status(`/api/renders/${ID}${query}`), 401);
    assert.equal(await status(`/api/renders/${ID}${query}`, 'DELETE'), 401);
    assert.equal(await status(`/api/renders${query}`), 401);
  });
});

test('a wrong or missing token is refused and the right one accepted', async () => {
  await withServer(async (app) => {
    for (const headers of [{}, { authorization: TOKEN }, { authorization: 'Bearer ' }, { authorization: `Bearer ${TOKEN}x` }]) {
      const response = await app.inject({ method: 'GET', url: '/api/renders', headers });
      assert.equal(response.statusCode, 401, JSON.stringify(headers));
      assert.equal(response.json().error.code, 'UNAUTHORIZED');
    }
    assert.equal((await app.inject({ method: 'GET', url: '/api/renders', headers: auth })).statusCode, 200);
  });
});
