import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RenderDatabase } from '../src/database.js';
import { DEFAULT_RENDER_OPTIONS, parseRenderOptions } from '../src/render-options.js';

test('keeps queued jobs in FIFO order', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-db-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try {
    database.createRender({ id: 'a', replayPath: '/a.osr', clientKey: 'one', encoder: 'libx264' });
    database.setStatus('a', 'queued');
    await new Promise((resolve) => setTimeout(resolve, 2));
    database.createRender({ id: 'b', replayPath: '/b.osr', clientKey: 'two', encoder: 'libx264' });
    database.setStatus('b', 'queued');
    assert.equal(database.nextQueued()?.id, 'a');
    assert.equal(database.queuePosition('b'), 2);
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('persists visual options with each render job', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-db-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try {
    const options = parseRenderOptions('{"backgroundDim":70,"showScoreboard":false,"resolution":"720p"}');
    database.createRender({
      id: 'configured', replayPath: '/configured.osr', clientKey: 'one', encoder: 'h264_qsv', options,
    });
    assert.deepEqual(JSON.parse(database.getRender('configured')?.options_json ?? ''), options);
    assert.equal(database.getRender('configured')?.width, 1280);
    assert.equal(database.getRender('configured')?.height, 720);
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('a job whose map is not here yet does not hold up a newer one, and keeps its place', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-db-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try {
    database.createRender({ id: 'older', replayPath: '/older.osr', clientKey: 'one', encoder: 'libx264' });
    database.setStatus('older', 'resolving');
    await new Promise((resolve) => setTimeout(resolve, 2));
    database.createRender({ id: 'newer', replayPath: '/newer.osr', clientKey: 'two', encoder: 'libx264' });
    database.setStatus('newer', 'queued');
    assert.equal(database.nextQueued()?.id, 'newer');
    database.setStatus('older', 'queued');
    assert.equal(database.nextQueued()?.id, 'older');
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('lists recent renders newest first and opens read-only', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-db-'));
  const file = path.join(directory, 'test.db');
  const database = new RenderDatabase(file);
  try {
    for (const id of ['one', 'two', 'three']) {
      database.createRender({ id, replayPath: `/${id}.osr`, clientKey: 'k', encoder: 'libx264' });
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    assert.deepEqual(database.recentRenders(2).map((row) => row.id), ['three', 'two']);
    assert.equal(database.recentRenders(10).length, 3);
    assert.deepEqual(database.recentRenders(0), []);
    assert.deepEqual(database.recentRenders(-1), []);
    const reader = new RenderDatabase(file, { readonly: true });
    try {
      assert.equal(reader.recentRenders(1)[0]?.id, 'three');
      assert.throws(() => reader.createRender({ id: 'x', replayPath: '/x.osr', clientKey: 'k', encoder: 'libx264' }));
    } finally {
      reader.close();
    }
    assert.throws(() => new RenderDatabase(path.join(directory, 'missing.db'), { readonly: true }));
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('failed and cancelled renders expire so their files and logs get cleaned', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-db-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try {
    database.createRender({ id: 'failed', replayPath: '/failed.osr', clientKey: 'one', encoder: 'libx264' });
    database.createRender({ id: 'cancelled', replayPath: '/cancelled.osr', clientKey: 'one', encoder: 'libx264' });
    database.markFailed('failed', 'RENDER_FAILED', 'boom');
    database.cancel('cancelled');
    assert.ok((database.getRender('failed')?.expires_at ?? 0) > Date.now());
    assert.ok((database.getRender('cancelled')?.expires_at ?? 0) > Date.now());
    const later = Date.now() + 48 * 60 * 60 * 1000;
    assert.deepEqual(database.expiredRenders(later).map((row) => row.id).sort(), ['cancelled', 'failed']);
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

async function withDatabase(run: (database: RenderDatabase) => void | Promise<void>): Promise<void> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-db-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try { await run(database); } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
}

test('renders uploaded in the same moment keep their order', async () => {
  await withDatabase((database) => {
    const ids = Array.from({ length: 20 }, (_, index) => `r${index}`);
    for (const id of ids) { database.createRender({ id, replayPath: '/r.osr', clientKey: 'k', encoder: 'libx264' }); database.setStatus(id, 'queued'); }
    assert.deepEqual(database.listQueued().map((row) => row.id), ids);
    database.reorder('k', []);
    database.reorder('k', ['r3', 'unknown', 'r0', 'r3']);
    assert.deepEqual(database.listQueued().map((row) => row.id).slice(0, 5), ['r3', 'r1', 'r2', 'r0', 'r4'], 'only the named ones swap places');
  });
});

test('the list follows the queue, then the last one that ended comes first', async () => {
  await withDatabase((database) => {
    for (const id of ['a', 'b', 'c', 'd', 'e']) { database.createRender({ id, replayPath: '/r.osr', clientKey: 'k', encoder: 'libx264' }); database.setStatus(id, 'queued'); }
    database.reorder('k', ['e', 'a', 'b', 'c', 'd']);
    database.cancel('d');
    database.cancel('c');
    database.db.prepare('UPDATE renders SET completed_at = CASE id WHEN \'c\' THEN 2 ELSE 1 END WHERE completed_at IS NOT NULL').run();
    assert.deepEqual(database.rendersForClient('k', 10).map((row) => row.id), ['e', 'a', 'b', 'c', 'd']);
    assert.deepEqual(database.waitingForClient('k').map((row) => row.id), ['e', 'a', 'b']);
  });
});

test('settings change only while a render waits', async () => {
  await withDatabase((database) => {
    database.createRender({ id: 'a', replayPath: '/a.osr', clientKey: 'k', encoder: 'libx264' });
    const small = { ...DEFAULT_RENDER_OPTIONS, resolution: '720p' as const };
    assert.equal(database.updateOptions('a', small), true);
    assert.deepEqual([database.getRender('a')?.width, database.getRender('a')?.height], [1280, 720]);
    assert.equal(JSON.parse(database.getRender('a')?.options_json ?? '{}').resolution, '720p');
    database.setStatus('a', 'queued');
    database.markRendering('a');
    assert.equal(database.updateOptions('a', DEFAULT_RENDER_OPTIONS), false);
    assert.equal(database.getRender('a')?.height, 720);
    assert.equal(database.updateOptions('unknown', small), false);
  });
});

test('the list has unfinished renders first and leaves out what was started again', async () => {
  await withDatabase((database) => {
    for (const id of ['old-waiting', 'failed', 'cancelled', 'new']) database.createRender({ id, replayPath: '/r.osr', clientKey: 'k', encoder: 'libx264' });
    database.markFailed('failed', 'RENDER_FAILED', 'boom');
    database.cancel('cancelled');
    database.cancel('new');
    database.markReplaced('failed', 'new');
    database.markReplaced('old-waiting', 'new');
    database.db.prepare("UPDATE renders SET completed_at = 1 WHERE id = 'cancelled'").run();
    assert.deepEqual(database.rendersForClient('k', 10).map((row) => row.id), ['old-waiting', 'new', 'cancelled']);
    assert.deepEqual(database.rendersForClient('k', 1).map((row) => row.id), ['old-waiting']);
    assert.equal(database.recentRenders(10).length, 4, 'diagnostics still see it');
  });
});

test('the render rate is the median of finished renders of the same size and speed, per second of play', async () => {
  await withDatabase((database) => {
    assert.equal(database.renderRate(1080, 'balanced', 5), null);
    const finish = (id: string, seconds: number, length: number | undefined, mods: string, options = DEFAULT_RENDER_OPTIONS): void => {
      database.createRender({ id, replayPath: '/r.osr', clientKey: 'k', encoder: 'libx264', options });
      database.updateBeatmap(id, { id: 1, beatmapsetId: 1, totalLength: length });
      database.setStatus(id, 'queued');
      database.markRendering(id);
      database.setStatus(id, 'finalizing');
      database.markCompleted(id, '/v.mp4', Date.now());
      database.db.prepare('UPDATE renders SET started_at = 0, completed_at = ?, mods = ? WHERE id = ?').run(seconds * 1000, mods, id);
    };
    finish('a', 50, 100, '');
    finish('slow', 400, 100, '');
    finish('double', 25, 150, 'HDDT');
    finish('unknown length', 1, undefined, '');
    finish('small', 1, 100, '', { ...DEFAULT_RENDER_OPTIONS, resolution: '480p' });
    finish('fast', 1, 100, '', { ...DEFAULT_RENDER_OPTIONS, speedProfile: 'fast' });
    finish('battle', 900, 100, '');
    database.db.prepare("UPDATE renders SET rival_path = '/rival.osr' WHERE id = 'battle'").run();
    assert.equal(database.renderRate(1080, 'balanced', 10), 0.5);
    assert.equal(database.renderRate(480, 'balanced', 10), 0.01);
    assert.equal(database.renderRate(1080, 'quality', 10), null);
  });
});
