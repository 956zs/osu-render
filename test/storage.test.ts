import assert from 'node:assert/strict';
import { access, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RenderDatabase } from '../src/database.js';
import { StorageManager, removeRenderFiles } from '../src/storage.js';
import type { Paths, ReplayMetadata } from '../src/types.js';

async function exists(file: string): Promise<boolean> {
  try { await access(file); return true; } catch { return false; }
}

test('low disk space evicts maps, but not the one of a waiting render, with or without a set id', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-storage-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try {
    const temp = path.join(directory, 'temp');
    await mkdir(temp);
    // The disk stays below the soft limit whatever is deleted.
    const storage = new StorageManager({ data: directory, temp, logs: directory } as Paths, database, Number.MAX_SAFE_INTEGER, 0);
    const folder = (checksum: string): string => path.join(directory, checksum);
    for (const [checksum, setId] of [['local', 0], ['online', 7], ['unused', 0], ['old', 8]] as const) {
      await mkdir(folder(checksum));
      database.saveBeatmap({ checksum, beatmap_id: 0, beatmapset_id: setId, map_path: folder(checksum), size_bytes: 1 });
    }
    for (const [checksum, setId] of [['local', 0], ['online', 7], ['old', 8]] as const) {
      database.createRender({ id: checksum, replayPath: '/r.osr', clientKey: 'c', encoder: 'libx264' });
      database.updateReplay(checksum, { beatmapChecksum: checksum, playerName: 'p', mods: '' } as ReplayMetadata);
      database.updateBeatmap(checksum, { id: 0, beatmapsetId: setId, checksum });
      database.setStatus(checksum, 'queued');
    }
    database.cancel('old');
    await storage.guardNewRender();
    const kept = await Promise.all(['local', 'online', 'unused', 'old'].map(async (checksum) => [checksum, await exists(folder(checksum))]));
    assert.deepEqual(Object.fromEntries(kept), { local: true, online: true, unused: false, old: false });
    assert.equal(database.findBeatmap('local')?.map_path, folder('local'));
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('the files of a battle are deleted together', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-storage-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try {
    const [replayPath, rivalPath] = [path.join(directory, 'a.osr'), path.join(directory, 'a.rival.osr')];
    await Promise.all([replayPath, rivalPath].map((file) => writeFile(file, 'x')));
    database.createRender({ id: 'a', replayPath, rivalPath, clientKey: 'c', encoder: 'libx264' });
    await removeRenderFiles(database.getRender('a')!, { logs: directory });
    assert.deepEqual(await Promise.all([replayPath, rivalPath].map(exists)), [false, false]);
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
