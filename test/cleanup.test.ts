import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { markLostFiles } from '../src/cleanup.js';
import { RenderDatabase } from '../src/database.js';

test('a render that ended and whose files are gone is marked and leaves the list, the others stay', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-cleanup-'));
  const database = new RenderDatabase(path.join(directory, 'test.db'));
  try {
    const add = async (id: string, files: { replay?: boolean; video?: boolean }, end: 'cancel' | 'complete' | null): Promise<void> => {
      const [replay, video] = [path.join(directory, `${id}.osr`), path.join(directory, `${id}.mp4`)];
      if (files.replay) await writeFile(replay, 'x');
      if (files.video) await writeFile(video, 'x');
      database.createRender({ id, replayPath: replay, clientKey: 'c', encoder: 'libx264' });
      if (end === 'cancel') database.cancel(id);
      if (end === 'complete') { database.setStatus(id, 'finalizing'); assert.ok(database.markCompleted(id, video, Date.now() + 60_000)); }
    };
    await add('cancelled-gone', {}, 'cancel');
    await add('cancelled-here', { replay: true }, 'cancel');
    await add('completed-gone', {}, 'complete');
    await add('completed-video', { video: true }, 'complete');
    await add('completed-replay', { replay: true }, 'complete');
    await add('waiting', {}, null);
    await markLostFiles(database);
    const marked = ['cancelled-gone', 'cancelled-here', 'completed-gone', 'completed-video', 'completed-replay', 'waiting'].filter((id) => database.getRender(id)?.files_deleted_at);
    assert.deepEqual(marked, ['cancelled-gone', 'completed-gone']);
    assert.ok(!database.rendersForClient('c', 10).some(({ id }) => id === 'cancelled-gone'));
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
