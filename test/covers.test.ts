import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { CoverStore, type CoverSettings } from '../src/covers.js';
import { PNG } from './scene-files.js';

const SETTINGS: CoverSettings = { enabled: true, urls: { band: 'https://covers.test/{id}/band', page: 'https://covers.test/{id}/page' }, timeoutMs: 1000, maxBytes: 1000, retryAfterMs: 500 };

interface Answer { status?: number; body?: Buffer | string }

async function withStore(answer: (url: string) => Answer | Promise<Answer>, run: (kit: { store: CoverStore; asked: string[]; directory: string; clock: { now: number } }) => Promise<void>, settings: Partial<CoverSettings> = {}): Promise<void> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'osu-render-covers-'));
  const directory = path.join(root, 'covers');
  const asked: string[] = [];
  const clock = { now: 1000 };
  const request = (async (url: string) => {
    asked.push(url);
    const { status = 200, body = PNG } = await answer(url);
    return new Response(status === 204 ? null : new Uint8Array(Buffer.from(body)), { status });
  }) as unknown as typeof fetch;
  try { await run({ store: new CoverStore(directory, { ...SETTINGS, ...settings }, request, () => clock.now), asked, directory, clock }); } finally { await rm(root, { recursive: true, force: true }); }
}

test('a cover is downloaded once per size and then comes from the folder', async () => {
  await withStore(() => ({}), async ({ store, asked, directory }) => {
    assert.deepEqual(await store.get(42, 'band'), { type: 'image/png', body: PNG });
    assert.deepEqual(await store.get(42, 'band'), { type: 'image/png', body: PNG });
    await store.get(42, 'page');
    assert.deepEqual(asked, ['https://covers.test/42/band', 'https://covers.test/42/page']);
    assert.deepEqual((await readdir(directory)).sort(), ['42-band.img', '42-page.img'], 'no unfinished files stay');
  });
});

test('pages that ask at the same time share one download', async () => {
  await withStore(() => ({}), async ({ store, asked }) => {
    const covers = await Promise.all([1, 2, 3].map(() => store.get(7, 'band')));
    assert.equal(asked.length, 1);
    for (const cover of covers) assert.deepEqual(cover?.body, PNG);
  });
});

test('a map without a cover is asked for again only after a while', async () => {
  let answer: Answer = { status: 404 };
  await withStore(() => answer, async ({ store, asked, clock }) => {
    assert.equal(await store.get(9, 'band'), null);
    answer = {};
    clock.now += 499;
    assert.equal(await store.get(9, 'band'), null);
    assert.equal(asked.length, 1);
    clock.now += 2;
    assert.deepEqual((await store.get(9, 'band'))?.body, PNG);
  });
});

test('no picture: errors, other content, and more than the limit', async () => {
  const answers: Array<() => Answer> = [() => { throw new Error('offline'); }, () => ({ body: '<html>sorry</html>' }), () => ({ body: Buffer.concat([PNG, Buffer.alloc(2000)]) }), () => ({ status: 204 })];
  for (const answer of answers) {
    await withStore(answer, async ({ store, directory }) => {
      assert.equal(await store.get(5, 'page'), null);
      await assert.rejects(readdir(directory), { code: 'ENOENT' });
    });
  }
});

test('asks for nothing without a beatmapset or when covers are off', async () => {
  await withStore(() => ({}), async ({ store, asked }) => {
    for (const id of [null, undefined, 0, -1, 1.5, Number.NaN]) assert.equal(await store.get(id, 'band'), null, String(id));
    assert.deepEqual(asked, []);
  });
  await withStore(() => ({}), async ({ store, asked }) => {
    assert.equal(await store.get(42, 'band'), null);
    assert.deepEqual(asked, []);
  }, { enabled: false });
});

test('shows the cover although it cannot be kept', async () => {
  await withStore(() => ({}), async ({ store, directory }) => {
    await writeFile(directory, 'a file where the folder should be');
    assert.deepEqual((await store.get(42, 'band'))?.body, PNG);
  });
});
