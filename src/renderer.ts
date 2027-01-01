import { execFile, spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';
import { access, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { appConfig } from './app-config.js';
import { AppError } from './errors.js';
import {
  libraryEnvironment, redactText, renameWithRetry, resolveDanserTools, terminateProcessTree, type DanserTools,
} from './platform.js';
import type { Paths, RenderRow } from './types.js';
import { buildDanserPatch, parseRenderOptions, type RenderOptions } from './render-options.js';
import { checkBattle, halfPatch, joinHalves, leadOfRight, readBattleTiming, sharedMods, sharedPatch } from './battle.js';
import type { PluginHost } from './plugins/host.js';
import { log } from './logger.js';
import { lastSceneMs } from './danser-timeline.js';
import { useEndAsThumbnail } from './thumbnail.js';
import { type ToolRunner } from './plugins/video-utils.js';
import { VIDEO_CHECK_TIMEOUT_MS, hasPictureAndSound, videoCheckArgs } from './video-check.js';

const execFileAsync = promisify(execFile);
const PROGRESS_PATTERN = /Progress:\s*(\d+)%,\s*Speed:\s*([\d.]+)?x?(?:,\s*ETA:\s*([^,]*))?/g;
/** ffmpeg status lines (danser prints them with ShowFFmpegLogs); the final mux pass reports the total. */
const FRAME_PATTERN = /\bframe=\s*(\d+)/g;
const TERMINATE_GRACE_MS = 10_000;
const STDIO_DRAIN_MS = 2_000;
const RM_RETRY = { force: true, recursive: true, maxRetries: 5, retryDelay: 200 } as const;

/** Render speed (1 = real time) and danser's ETA text, from the latest progress line. */
export interface ProgressDetail {
  speed: number | null;
  eta: string | null;
}

/** Speeds danser reported for one render; avg is the harmonic mean (each progress line covers the same share of frames). */
export interface SpeedSummary {
  avg: number | null;
  last: number | null;
  frames: number | null;
}

export interface RenderResult {
  path: string;
  speed: SpeedSummary;
}

export type ProgressListener = (progress: number, detail: ProgressDetail) => void;

export type ProcessSpawner = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export interface RendererOptions {
  danserDir: string;
  danserBin?: string;
  settingsName?: string;
  paths: Paths;
  timeoutMs: number;
  /** Kill danser when it prints nothing for this long; defaults to appConfig.render.stallTimeoutMs. */
  stallTimeoutMs?: number;
  platform?: NodeJS.Platform;
  logTailBytes?: number;
  terminateGraceMs?: number;
  spawnProcess?: ProcessSpawner;
  /** Installed plugins; renders that enable one run its video stage after danser. Battles do not: a plugin knows one player. */
  plugins?: Pick<PluginHost, 'runVideoStage' | 'wants'>;
  /** The .osu file of a beatmap checksum, null when it is not on disk. Battles need it to start both halves together. */
  findBeatmapFile?: (checksum: string) => Promise<string | null>;
  runTool?: ToolRunner;
}

interface ActiveRender {
  cancelled: boolean;
  /** danser, while it runs. */
  process?: ChildProcess;
  /** Ends the plugins' video stage. */
  readonly abort: AbortController;
}

type Outcome = 'completed' | 'failed' | 'cancelled' | 'timeout' | 'stalled';

export class DanserRenderer {
  private readonly active = new Map<string, ActiveRender>();
  /** Resolves when the last started danser has loaded: its start writes files that all of them share. */
  private starting: Promise<void> = Promise.resolve();
  private readonly platform: NodeJS.Platform;

  constructor(private readonly options: RendererOptions) {
    this.platform = options.platform ?? process.platform;
  }

  async render(job: RenderRow, onProgress: ProgressListener): Promise<RenderResult> {
    const danserOutput = path.join(this.options.paths.danserOutput, `${job.id}.mp4`);
    const partOutput = path.join(this.options.paths.videos, `${job.id}.mp4.part`);
    const finalOutput = path.join(this.options.paths.videos, `${job.id}.mp4`);
    const active: ActiveRender = { cancelled: false, abort: new AbortController() };
    this.active.set(job.id, active);
    try {
      return await this.renderJob(job, active, { danserOutput, partOutput, finalOutput }, onProgress);
    } finally {
      if (this.active.get(job.id) === active) this.active.delete(job.id);
    }
  }

  private async renderJob(
    job: RenderRow, active: ActiveRender, files: { danserOutput: string; partOutput: string; finalOutput: string }, onProgress: ProgressListener,
  ): Promise<RenderResult> {
    const { danserOutput, partOutput, finalOutput } = files;
    await this.cleanupOutputs(job.id);
    const tools = await resolveDanserTools(this.options.danserDir, this.options.danserBin, this.platform);
    try {
      const speed = await this.makeVideo(job, active, danserOutput, tools, onProgress);
      await access(danserOutput);
      if (!job.rival_path) await this.runPlugins(job, active, danserOutput, tools);
      await this.makeThumbnail(job, active, danserOutput, tools);
      await renameWithRetry(danserOutput, partOutput);
      await this.validateVideo(tools, partOutput);
      await renameWithRetry(partOutput, finalOutput);
      return { path: finalOutput, speed };
    } catch (error) {
      await this.cleanupOutputs(job.id).catch(() => undefined);
      throw error;
    }
  }

  async cancel(jobId: string): Promise<void> {
    const active = this.active.get(jobId);
    if (!active) return;
    active.cancelled = true;
    active.abort.abort();
    const child = active.process;
    if (!child) { await this.cleanupOutputs(jobId).catch(() => undefined); return; }
    const exited = hasExited(child) ? Promise.resolve() : new Promise<void>((resolve) => child.once('exit', () => resolve()));
    terminateProcessTree(child, false, this.platform);
    const force = setTimeout(() => terminateProcessTree(child, true, this.platform),
      this.options.terminateGraceMs ?? TERMINATE_GRACE_MS);
    await exited;
    clearTimeout(force);
    await this.cleanupOutputs(jobId).catch(() => undefined);
  }

  private async makeVideo(job: RenderRow, active: ActiveRender, output: string, tools: DanserTools, onProgress: ProgressListener): Promise<SpeedSummary> {
    const { settingsName } = this.options;
    if (!job.rival_path) return this.runDanser(job.id, active, tools, buildDanserArguments(job, settingsName), onProgress);
    const replays = await Promise.all([readFile(job.replay_path), readFile(job.rival_path)]);
    if (parseRenderOptions(job.options_json).battleView === 'split') return this.renderHalves(job, active, output, tools, replays, onProgress);
    return this.runDanser(job.id, active, tools, buildSharedArguments(job, replays, settingsName), onProgress);
  }

  /** Each player in a video of half the width, one after the other, and then both in one. */
  private async renderHalves(
    job: RenderRow, active: ActiveRender, output: string, tools: DanserTools, replays: [Buffer, Buffer], onProgress: ProgressListener,
  ): Promise<SpeedSummary> {
    const options = parseRenderOptions(job.options_json);
    const map = await this.options.findBeatmapFile?.(job.beatmap_checksum ?? '');
    if (!map) throw new Error('the beatmap of a battle is not on disk');
    const leadMs = leadOfRight(replays, await readBattleTiming(map, this.options.paths.danserSettings, options.skipIntro));
    const began = Date.now();
    const joining = appConfig.battle.joinPercent / 100;
    const report = (share: number): void => onProgress(Math.min(99, Math.floor(share * 100)), { speed: null, eta: timeLeft(Date.now() - began, share) });
    const files = ([0, 1] as const).map((half) => halfOutput(this.options.paths, job.id, half));
    let frames: number | null = null;
    for (const half of [0, 1] as const) {
      const speed = await this.runDanser(job.id, active, tools, buildHalfArguments(job, half, this.options.settingsName),
        (progress) => report((half + progress / 100) * (1 - joining) / 2), half > 0);
      frames = Math.max(frames ?? 0, speed.frames ?? 0) || null;
    }
    await joinHalves({
      left: files[0], right: files[1], output, leadMs, fps: job.fps, frames, options, encoder: job.encoder, tools, platform: this.platform,
      timeoutMs: this.options.timeoutMs, signal: active.abort.signal, runTool: this.options.runTool,
      onProgress: (share) => report(1 - joining + share * joining),
    });
    await Promise.all(files.map((file) => rm(file, RM_RETRY)));
    return { avg: null, last: null, frames };
  }

  /** The plugins' video stage; a plugin problem is logged by the host and never fails the render. */
  private async runPlugins(job: RenderRow, active: ActiveRender, video: string, tools: DanserTools): Promise<void> {
    const options = parseRenderOptions(job.options_json);
    if (!this.options.plugins?.wants(options)) return;
    try {
      await this.options.plugins.runVideoStage(job, video, options, tools, active.abort.signal);
    } catch (error) {
      if (active.abort.signal.aborted) throw error;
      // the host isolates each plugin; this is the host itself failing (e.g. no ffprobe): keep danser's video
      log('warn', 'plugin_stage_failed', { component: 'render', jobId: job.id, error: redactText(String(error)) });
    }
  }

  /** A video without the picture in front is a good video: a problem here is only logged. */
  private async makeThumbnail(job: RenderRow, active: ActiveRender, video: string, tools: DanserTools): Promise<void> {
    const options = parseRenderOptions(job.options_json);
    if (!options.endAsThumbnail) return;
    try {
      const settings: unknown = await readFile(this.options.paths.danserSettings, 'utf8').then(JSON.parse).catch(() => null);
      await useEndAsThumbnail({
        video, tools, platform: this.platform, encoder: job.encoder, speedProfile: options.speedProfile, signal: active.abort.signal,
        workDir: temporaryFolder(this.options.paths, job.id), beforeEndMs: lastSceneMs(settings, hasResultsScreen(job, options)),
      });
    } catch (error) {
      if (active.abort.signal.aborted) throw error;
      log('warn', 'thumbnail_failed', { component: 'render', jobId: job.id, error: redactText(String(error)) });
    }
  }

  private async runDanser(
    jobId: string,
    active: ActiveRender,
    tools: DanserTools,
    args: string[],
    onProgress: ProgressListener,
    /** Not the first danser of this render: the log goes on. */
    again = false,
  ): Promise<SpeedSummary> {
    const before = this.starting;
    let loaded!: () => void;
    this.starting = new Promise((resolve) => { loaded = resolve; });
    try {
      await before;
      if (active.cancelled) throw new AppError('RENDER_FAILED', 'The render was cancelled before danser started.', 500);
      return await this.watchDanser(jobId, active, tools, args, (progress, detail) => { loaded(); onProgress(progress, detail); }, again);
    } finally {
      loaded();
      active.process = undefined;
    }
  }

  private async watchDanser(
    jobId: string,
    active: ActiveRender,
    tools: DanserTools,
    args: string[],
    onProgress: ProgressListener,
    again: boolean,
  ): Promise<SpeedSummary> {
    const spawnProcess = this.options.spawnProcess ?? spawn;
    const child = spawnProcess(tools.danserCli, args, {
      cwd: this.options.danserDir, shell: false, windowsHide: true,
      env: libraryEnvironment(tools.libraryDirs, process.env, this.platform),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    active.process = child;
    const tail = new OutputTail(this.options.logTailBytes ?? appConfig.diagnostics.logTailBytes);
    const speed = new SpeedTracker();
    const listener: ProgressListener = (progress, detail) => { speed.record(detail.speed); onProgress(progress, detail); };
    const parsers = { stdout: createProgressParser(listener), stderr: createProgressParser(listener) };
    // danser can sit silently while loading a big map or storyboard, so any output counts as activity.
    let stalled = false;
    const stallTimeoutMs = this.options.stallTimeoutMs ?? appConfig.render.stallTimeoutMs;
    const watchdog = setTimeout(() => {
      stalled = true;
      terminateProcessTree(child, true, this.platform);
    }, stallTimeoutMs);
    const onOutput = (parse: (text: string) => void) => (chunk: Buffer): void => {
      if (!stalled) watchdog.refresh();
      tail.push(chunk);
      const text = chunk.toString();
      parse(text);
      speed.observe(text);
    };
    child.stdout?.on('data', onOutput(parsers.stdout));
    child.stderr?.on('data', onOutput(parsers.stderr));
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      terminateProcessTree(child, true, this.platform);
    }, this.options.timeoutMs);
    let outcome: Outcome = 'failed';
    let exitText = 'did not start';
    try {
      const exit = await waitForProcess(child);
      exitText = exit.signal ? `signal ${exit.signal}` : `code ${exit.code}`;
      outcome = active.cancelled ? 'cancelled' : timedOut ? 'timeout' : stalled ? 'stalled' : exit.code === 0 ? 'completed' : 'failed';
      if (outcome === 'timeout') throw new AppError('RENDER_TIMEOUT', `danser exceeded the render time limit (${exitText}).`, 500);
      if (outcome === 'stalled') {
        throw new AppError('RENDER_STALLED', `danser stopped responding: no output for ${Math.round(stallTimeoutMs / 1000)} s (${exitText}).`, 500);
      }
      if (outcome !== 'completed') throw new AppError('RENDER_FAILED', `danser exited with ${exitText}.`, 500);
      return speed.summary();
    } finally {
      clearTimeout(timeout);
      clearTimeout(watchdog);
      await this.writeLog(jobId, tail, `${outcome} (${exitText})`, again);
    }
  }

  private async writeLog(jobId: string, tail: OutputTail, outcome: string, append: boolean): Promise<void> {
    const file = path.join(this.options.paths.logs, `${jobId}.log`);
    const text = `${redactText(tail.text())}\n[osu-render] danser ${outcome}\n`;
    await mkdir(this.options.paths.logs, { recursive: true })
      .then(() => writeFile(file, text, { mode: 0o600, flag: append ? 'a' : 'w' }))
      .catch(() => undefined);
  }

  private async validateVideo(tools: DanserTools, videoPath: string): Promise<void> {
    const { stdout } = await execFileAsync(tools.ffprobe, videoCheckArgs(videoPath), {
      timeout: VIDEO_CHECK_TIMEOUT_MS, killSignal: 'SIGKILL', env: libraryEnvironment(tools.libraryDirs, process.env, this.platform),
      maxBuffer: 1024 * 1024, windowsHide: true,
    });
    if (!hasPictureAndSound(stdout)) throw new AppError('RENDER_FAILED', 'Output video validation failed.', 500);
  }

  private async cleanupOutputs(jobId: string): Promise<void> {
    const halves = ([0, 1] as const).map((half) => halfOutput(this.options.paths, jobId, half));
    await Promise.all([
      ...halves.flatMap((file) => [rm(file, RM_RETRY), rm(file.replace(/\.mkv$/, '_temp'), RM_RETRY)]),
      rm(path.join(this.options.paths.danserOutput, `${jobId}.mp4`), RM_RETRY),
      rm(temporaryFolder(this.options.paths, jobId), RM_RETRY),
      rm(path.join(this.options.paths.videos, `${jobId}.mp4.part`), RM_RETRY),
    ]);
  }
}

/** danser's own folder for a render. It is free again once danser has ended. */
function temporaryFolder(paths: Paths, jobId: string): string {
  return path.join(paths.danserOutput, `${jobId}_temp`);
}

/** Name of one half of a battle in danser's output folder, without its ending. */
function halfName(jobId: string, half: 0 | 1): string {
  return `${jobId}_${half === 0 ? 'left' : 'right'}`;
}

function halfOutput(paths: Paths, jobId: string, half: 0 | 1): string {
  return path.join(paths.danserOutput, `${halfName(jobId, half)}.mkv`);
}

/** danser's Vs mode has no results screen. */
function hasResultsScreen(job: RenderRow, options: Readonly<RenderOptions>): boolean {
  return options.showResultsScreen && !(job.rival_path && options.battleView === 'shared');
}

/** As danser writes it. Null until there is something to go by. */
function timeLeft(elapsedMs: number, share: number): string | null {
  return share > 0.02 ? `${Math.ceil(elapsedMs * (1 - share) / share / 1000)}s` : null;
}

export function buildDanserArguments(job: RenderRow, settingsName = 'service'): string[] {
  const options = parseRenderOptions(job.options_json);
  return danserArguments(settingsName, [`-replay=${job.replay_path}`], job.id, options, buildDanserPatch(options, job.encoder));
}

export function buildHalfArguments(job: RenderRow, half: 0 | 1, settingsName = 'service'): string[] {
  const options = parseRenderOptions(job.options_json);
  return danserArguments(settingsName, [`-replay=${half === 0 ? job.replay_path : job.rival_path}`], halfName(job.id, half), options,
    halfPatch(options, job.encoder, half));
}

/** Both players on one playfield. danser takes neither the map nor the mods from the replays then. */
export function buildSharedArguments(job: RenderRow, replays: readonly [Buffer, Buffer], settingsName = 'service'): string[] {
  const options = parseRenderOptions(job.options_json);
  const players = checkBattle(...replays);
  return danserArguments(settingsName, [
    `-knockout2=${JSON.stringify([job.replay_path, job.rival_path])}`, `-md5=${players[0].beatmapChecksum}`,
    `-mods2=${JSON.stringify(sharedMods(...replays))}`,
  ], job.id, options, sharedPatch(options, job.encoder, players));
}

function danserArguments(settingsName: string, what: string[], out: string, options: Readonly<RenderOptions>, patch: object): string[] {
  return [
    `-settings=${settingsName}`, ...what, `-out=${out}`, '-preciseprogress', '-noupdatecheck',
    ...(options.skipIntro ? ['-quickstart'] : []), `-sPatch=${JSON.stringify(patch)}`,
  ];
}

export function createProgressParser(onProgress: ProgressListener): (output: string) => void {
  let pending = '';
  return (output) => {
    const lines = `${pending}${output}`.split(/\r\n|\r|\n/);
    pending = lines.pop() ?? '';
    for (const line of lines) {
      for (const match of line.matchAll(PROGRESS_PATTERN)) {
        const speed = match[2] === undefined ? Number.NaN : Number(match[2]);
        const eta = match[3]?.trim();
        onProgress(Math.min(100, Number(match[1])), { speed: Number.isFinite(speed) ? speed : null, eta: eta ? eta : null });
      }
    }
  };
}

export class SpeedTracker {
  private inverseSum = 0;
  private samples = 0;
  private last: number | null = null;
  private frames: number | null = null;

  record(speed: number | null): void {
    if (speed === null || !(speed > 0)) return;
    this.inverseSum += 1 / speed;
    this.samples += 1;
    this.last = speed;
  }

  /** Picks up ffmpeg frame counters from raw output. */
  observe(output: string): void {
    for (const match of output.matchAll(FRAME_PATTERN)) {
      const frames = Number(match[1]);
      if (Number.isSafeInteger(frames) && frames > (this.frames ?? -1)) this.frames = frames;
    }
  }

  summary(): SpeedSummary {
    const avg = this.samples > 0 ? Math.round((this.samples / this.inverseSum) * 100) / 100 : null;
    return { avg, last: this.last, frames: this.frames };
  }
}

export class OutputTail {
  private chunks: Buffer[] = [];
  private size = 0;
  private truncated = false;

  constructor(private readonly limit: number) {}

  push(chunk: Buffer): void {
    this.chunks.push(chunk);
    this.size += chunk.length;
    while (this.chunks.length > 1 && this.size - this.chunks[0].length >= this.limit) {
      this.size -= this.chunks.shift()?.length ?? 0;
      this.truncated = true;
    }
  }

  text(): string {
    const all = Buffer.concat(this.chunks);
    const start = Math.max(0, all.length - this.limit);
    const text = all.subarray(start).toString('utf8');
    if (!this.truncated && start === 0) return text;
    const firstLineEnd = text.indexOf('\n');
    return firstLineEnd >= 0 ? text.slice(firstLineEnd + 1) : text;
  }
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForProcess(child: ChildProcess): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      const done = (): void => { clearTimeout(timer); resolve({ code, signal }); };
      const timer = setTimeout(done, STDIO_DRAIN_MS);
      child.once('close', done);
    });
  });
}
