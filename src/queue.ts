import { rm } from 'node:fs/promises';
import { appConfig } from './app-config.js';
import { AppError, internalErrorDetail, publicError } from './errors.js';
import type { RenderDatabase } from './database.js';
import type { BeatmapResolver, ResolvedBeatmap } from './beatmap-resolver.js';
import type { DanserRenderer, ProgressDetail } from './renderer.js';
import type { StorageManager } from './storage.js';
import type { RenderFinishedEvent, RenderReporter, ReplayMetadata, RenderRow } from './types.js';
import { log } from './logger.js';
import { limits } from './config.js';
import { isHardwareEncoder, isSupportedEncoder } from './encoders.js';

/** danser failures that a broken encoder can cause. */
const ENCODER_FAILURES: readonly string[] = ['RENDER_FAILED', 'RENDER_STALLED'];

export class RenderQueue {
  /** Renders danser works on now. */
  private readonly running = new Set<string>();
  private stopping = false;
  private readonly maps = new Slots(appConfig.queue.parallelMaps);
  /** Speed and ETA of rendering jobs; memory only, dropped when the render ends. */
  private readonly stats = new Map<string, ProgressDetail>();

  constructor(private readonly dependencies: {
    database: RenderDatabase;
    resolver: BeatmapResolver;
    renderer: DanserRenderer;
    storage: StorageManager;
    reporter?: RenderReporter;
    /** Tests the encoders again and answers the one that works, or "unknown". */
    checkEncoder?: () => Promise<string>;
    /** How many renders run at the same time; 1 by default. */
    parallel?: number;
    /** The map of a render is on the disk now. Must not hold up the queue. */
    onMap?: (id: string, map: ResolvedBeatmap) => Promise<unknown>;
  }) {}

  private get database(): RenderDatabase { return this.dependencies.database; }
  private get resolver(): BeatmapResolver { return this.dependencies.resolver; }
  private get renderer(): DanserRenderer { return this.dependencies.renderer; }
  private get storage(): StorageManager { return this.dependencies.storage; }

  start(): void {
    this.pump();
  }

  /**
   * The service is about to exit, and whatever danser does now is not the render's fault: the unfinished rows stay
   * as they are, with their replays, so that the next start picks them up (recoverInterrupted).
   */
  stop(): void {
    this.stopping = true;
  }

  async enqueue(id: string, replay: ReplayMetadata): Promise<void> {
    this.database.updateReplay(id, replay);
    void this.prepare(id, replay);
  }

  async recover(row: RenderRow): Promise<void> {
    const replay = await import('./replay.js').then((module) => module.parseReplayFile(row.replay_path));
    this.database.updateReplay(row.id, replay);
    void this.prepare(row.id, replay);
  }

  liveStats(id: string): ProgressDetail | undefined {
    return this.stats.get(id);
  }

  async cancel(id: string): Promise<void> {
    const row = this.database.getRender(id);
    if (!row) throw new AppError('INTERNAL_ERROR', 'Render job was not found.', 404);
    if (['completed', 'failed', 'cancelled'].includes(row.status)) {
      throw new AppError('RENDER_FAILED', 'Render job has already finished.', 409);
    }
    this.database.cancel(id);
    this.stats.delete(id);
    // The replay stays until the files expire, so that the render can be started again.
    if (this.running.has(id)) await this.renderer.cancel(id);
  }

  private pump(): void {
    while (!this.stopping && this.running.size < (this.dependencies.parallel ?? 1)) {
      const next = this.database.nextQueued();
      if (!next || !this.database.markRendering(next.id)) return;
      this.running.add(next.id);
      void this.process(next).finally(() => { this.running.delete(next.id); this.pump(); });
    }
  }

  private async process(job: RenderRow): Promise<void> {
    try {
      await this.storage.guardNewRender();
      if (this.database.getRender(job.id)?.status !== 'rendering') return;
      const { path: output, speed } = await this.renderer.render(this.database.getRender(job.id) as RenderRow,
        (progress, detail) => {
          this.database.setProgress(job.id, progress);
          this.stats.set(job.id, detail);
        });
      this.stats.delete(job.id);
      if (this.database.getRender(job.id)?.status === 'cancelled') {
        await rm(output, { force: true });
        return;
      }
      this.database.setStatus(job.id, 'finalizing', 100);
      if (!this.database.markCompleted(job.id, output, Date.now() + limits.videoRetentionMs, speed.avg)) {
        await rm(output, { force: true });
        return;
      }
      log('info', 'render_completed', {
        component: 'worker', jobId: job.id, ...renderStats(this.database.getRender(job.id)),
        avgSpeed: speed.avg, lastSpeed: speed.last, frames: speed.frames,
      });
      this.report(job.id, 'completed');
    } catch (error) {
      if (this.stopping) return;
      this.stats.delete(job.id);
      if (this.database.getRender(job.id)?.status === 'cancelled') return;
      const safe = publicError(error);
      this.database.markFailed(job.id, safe.code, safe.publicMessage, internalErrorDetail(error));
      log('error', 'render_failed', {
        component: 'worker', jobId: job.id, code: safe.code, message: safe.message,
        ...renderStats(this.database.getRender(job.id)), ...debugError(error),
      });
      this.report(job.id, safe.code === 'RENDER_TIMEOUT' ? 'timeout' : 'failed');
      if (ENCODER_FAILURES.includes(safe.code) && isSupportedEncoder(job.encoder) && isHardwareEncoder(job.encoder)) await this.recheckEncoder(job.encoder);
    }
  }

  /** A GPU encoder can stop working while the service runs (a driver update): the renders behind must not fail with it. */
  private async recheckEncoder(used: string): Promise<void> {
    try {
      const encoder = await this.dependencies.checkEncoder?.();
      if (encoder && encoder !== 'unknown' && encoder !== used) this.database.replaceEncoder(used, encoder);
    } catch (error) {
      log('warn', 'encoder_check_failed', { component: 'worker', encoder: used, ...debugError(error) });
    }
  }

  private async prepare(id: string, replay: ReplayMetadata): Promise<void> {
    const free = await this.maps.take();
    try {
      if (this.stopping || this.database.getRender(id)?.status === 'cancelled') return;
      const resolved = await this.resolver.resolve(replay.beatmapChecksum, () => {
        if (!this.database.setStatus(id, 'downloading')) throw new Error('the render was cancelled');
      });
      if (this.database.getRender(id)?.status === 'cancelled') return;
      this.database.updateBeatmap(id, resolved.metadata);
      this.database.setStatus(id, 'queued');
      void this.dependencies.onMap?.(id, resolved).catch((error: unknown) => log('warn', 'map_hook_failed', { component: 'worker', jobId: id, ...debugError(error) }));
    } catch (error) {
      if (this.stopping || this.database.getRender(id)?.status === 'cancelled') return;
      const safe = publicError(error);
      this.database.markFailed(id, safe.code, safe.publicMessage, internalErrorDetail(error));
      log('error', 'beatmap_resolution_failed', {
        component: 'resolver', jobId: id, code: safe.code, ...debugError(error),
      });
      this.report(id, 'failed');
    } finally {
      free();
      this.pump();
    }
  }

  private report(id: string, outcome: RenderFinishedEvent['outcome']): void {
    try {
      this.dependencies.reporter?.renderFinished({ id, outcome });
    } catch (error) {
      log('warn', 'report_hook_failed', { component: 'worker', jobId: id, ...debugError(error) });
    }
  }
}

function renderStats(row: RenderRow | undefined): { encoder?: string; renderMs?: number } {
  if (!row) return {};
  const renderMs = row.started_at !== null && row.completed_at !== null ? row.completed_at - row.started_at : undefined;
  return { encoder: row.encoder, ...(renderMs !== undefined ? { renderMs } : {}) };
}

function debugError(error: unknown): Record<string, string> {
  if (error instanceof Error) {
    return {
      errorName: error.name,
      errorMessage: error.message,
      errorStack: error.stack ?? '',
    };
  }
  return { errorName: typeof error, errorMessage: String(error) };
}

/** Lets a fixed number of tasks run; the others wait in line. A batch of replays must not ask osu! for all maps at once. */
class Slots {
  private free: number;
  private readonly waiting: Array<() => void> = [];

  constructor(size: number) { this.free = size; }

  /** Waits for a slot and answers the function that gives it back. */
  async take(): Promise<() => void> {
    if (this.free > 0) this.free -= 1; else await new Promise<void>((resolve) => this.waiting.push(resolve));
    return () => { const next = this.waiting.shift(); if (next) next(); else this.free += 1; };
  }
}
