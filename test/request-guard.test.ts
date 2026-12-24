import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { HttpDependencies } from '../src/http.js';
import { isOwnRequest } from '../src/request-guard.js';
import type { PreflightResult } from '../src/types.js';

// These checks are for servers without a token; settings are read once at import.
process.env.AUTH_TOKEN = '';
const { createHttpServer } = await import('../src/http.js');

const READY: PreflightResult = { renderer: true, display: true, encoder: 'libx264', probes: [] };

async function withServer(run: (app: Awaited<ReturnType<typeof createHttpServer>>, applied: () => number) => Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-guard-'));
  let applied = 0;
  const app = await createHttpServer({
    database: { rendersForClient: () => [], queuedCount: () => 0 },
    queue: {}, storage: { freeBytes: async () => 1024 ** 4 }, preflight: { health: async () => ({ status: 'ok' }) },
    preflightState: { current: () => READY, refreshIfNeeded: async () => READY },
    paths: { replays: directory, videos: directory, data: directory, logs: directory },
    updater: { applying: false, checkLatest: async () => ({}), apply: async () => { applied += 1; return {}; }, restartIfPending: () => undefined },
  } as unknown as HttpDependencies);
  try { await run(app, () => applied); } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
}

test('isOwnRequest accepts the own page and programs only', () => {
  const host = '192.168.1.20:3030';
  const own: Array<Parameters<typeof isOwnRequest>[0]> = [
    { host }, {},
    { host, origin: 'http://192.168.1.20:3030', 'sec-fetch-site': 'same-origin' },
    { host, 'sec-fetch-site': 'none' },
    { host, origin: 'http://192.168.1.20:3030' },
    { host: 'My-PC:3030', origin: 'http://my-pc:3030' },
    // An https proxy that sends its own Host: the browser still knows that the page is the same.
    { host: '127.0.0.1:3030', origin: 'https://renders.example', 'sec-fetch-site': 'same-origin' },
  ];
  for (const headers of own) assert.equal(isOwnRequest(headers), true, JSON.stringify(headers));
  const foreign: Array<Parameters<typeof isOwnRequest>[0]> = [
    { host, origin: 'https://other.example', 'sec-fetch-site': 'cross-site' },
    { host, origin: 'http://192.168.1.20:8080', 'sec-fetch-site': 'same-site' },
    { host, 'sec-fetch-site': 'cross-site' },
    { host, 'sec-fetch-site': '' },
    { host, origin: 'https://other.example' },
    { host, origin: 'http://192.168.1.20:8080' },
    { host, origin: 'http://192.168.1.20' },
    { host, origin: 'null' },
    { host, origin: '' },
    { origin: 'http://192.168.1.20:3030' },
  ];
  for (const headers of foreign) assert.equal(isOwnRequest(headers), false, JSON.stringify(headers));
});

test('without a token, pages of other sites cannot change anything', async () => {
  await withServer(async (app, applied) => {
    const other = { host: '127.0.0.1:3030', origin: 'https://other.example', 'sec-fetch-site': 'cross-site' };
    for (const [method, url] of [['POST', '/api/update/apply'], ['POST', '/api/skins'], ['POST', '/api/renders'], ['POST', '/api/diagnostics/send'],
      ['DELETE', '/api/renders/11111111-2222-4333-8444-555555555555'], ['DELETE', '/api/renders/11111111-2222-4333-8444-555555555555/files']] as const) {
      const response = await app.inject({ method, url, headers: other });
      assert.equal(response.statusCode, 403, `${method} ${url}`);
      assert.equal(response.json().error.code, 'FORBIDDEN', url);
    }
    assert.equal(applied(), 0);
    const page = { host: '127.0.0.1:3030', origin: 'http://127.0.0.1:3030', 'sec-fetch-site': 'same-origin' };
    assert.equal((await app.inject({ method: 'POST', url: '/api/update/apply', headers: page })).statusCode, 200);
    assert.equal(applied(), 1);
    // A link on another site may still open the page.
    assert.equal((await app.inject({ method: 'GET', url: '/', headers: { host: other.host, 'sec-fetch-site': 'cross-site' } })).statusCode, 200);
  });
});

test('programs keep working without a token', async () => {
  await withServer(async (app, applied) => {
    await app.listen({ host: '127.0.0.1', port: 0 });
    const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
    assert.equal((await fetch(`${base}/api/update/apply`, { method: 'POST' })).status, 200);
    assert.equal(applied(), 1);
    assert.equal((await fetch(`${base}/api/renders`)).status, 200);
  });
});
