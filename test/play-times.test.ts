import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { RenderDatabase } from '../src/database.js';
import { addPlayTimes } from '../src/play-times.js';
import { parseReplayBuffer } from '../src/replay.js';
import { buildReplay } from './scene-files.js';

test('renders of an older version learn when their replay was played, those without a replay do not', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'osu-render-play-times-'));
  const database = new RenderDatabase(path.join(directory, 'render.db'));
  try {
    const replay = parseReplayBuffer(buildReplay());
    const files = { old: buildReplay(), broken: Buffer.from('x'), gone: null, unread: buildReplay() };
    for (const [id, data] of Object.entries(files)) {
      const replayPath = path.join(directory, `${id}.osr`);
      if (data) await writeFile(replayPath, data);
      database.createRender({ id, replayPath, clientKey: 'c', encoder: 'libx264' });
      if (id !== 'unread') database.updateReplay(id, replay);
    }
    database.db.prepare('UPDATE renders SET played_at = NULL').run();
    assert.equal(await addPlayTimes(database), 1);
    assert.deepEqual(Object.keys(files).map((id) => database.getRender(id)?.played_at), [replay.timestamp, null, null, null]);
    assert.equal(await addPlayTimes(database), 0);
  } finally {
    database.close();
    await rm(directory, { recursive: true, force: true });
  }
});
