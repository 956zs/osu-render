import { readFile } from 'node:fs/promises';
import type { RenderDatabase } from './database.js';
import { parseReplayBuffer } from './replay.js';

/**
 * Renders of a version before battles do not know when their replay was played, and a player's plays of one map are told
 * apart by nothing else. Replays that are gone or cannot be read are left alone. Answers how many it has filled in.
 */
export async function addPlayTimes(database: Pick<RenderDatabase, 'withoutPlayTime' | 'setPlayTime'>): Promise<number> {
  let count = 0;
  for (const { id, replay_path: file } of database.withoutPlayTime()) {
    try {
      database.setPlayTime(id, parseReplayBuffer(await readFile(file)).timestamp);
      count += 1;
    } catch { /* gone or broken */ }
  }
  return count;
}
