import { access } from 'node:fs/promises';
import type { RenderDatabase } from './database.js';
import { removeRenderFiles } from './storage.js';
import type { Paths } from './types.js';

/** Renders from before files had an end, or whose files somebody deleted by hand: nobody can watch or start them again. */
export async function markLostFiles(database: RenderDatabase): Promise<void> {
  for (const render of database.rendersWithFiles()) {
    if (await isGone(render.replay_path) && (!render.video_path || await isGone(render.video_path))) database.markFilesDeleted(render.id);
  }
}

/** Only a file that is not there counts, not one that cannot be read right now. */
async function isGone(file: string): Promise<boolean> {
  return access(file).then(() => false, (error: NodeJS.ErrnoException) => error.code === 'ENOENT');
}

export function startCleanupScheduler(database: RenderDatabase, paths: Paths, runExtra: () => Promise<void>): NodeJS.Timeout {
  const run = async (): Promise<void> => {
    for (const render of database.expiredRenders(Date.now())) {
      await removeRenderFiles(render, paths);
      database.markFilesDeleted(render.id);
    }
    await markLostFiles(database);
    await runExtra();
  };
  const timer = setInterval(() => { void run(); }, 30 * 60 * 1000);
  void run();
  return timer;
}
