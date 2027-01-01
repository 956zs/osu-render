import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import type { SpeedProfile } from './app-config.js';
import { putInFront } from './mp4-front.js';
import { libraryEnvironment, renameWithRetry, type DanserTools } from './platform.js';
import { encoderArgs, encoderOrder, runProcess, type ToolRunner } from './plugins/video-utils.js';
import { VIDEO_CHECK_TIMEOUT_MS, hasPictureAndSound, videoCheckArgs } from './video-check.js';

/** A key picture and one that follows it: some decoders take two key pictures in a row for one. */
const PICTURES = '2';
const STILL_TIMEOUT_MS = 60_000;

export interface ThumbnailRequest {
  video: string;
  /** A folder of its own; it is gone afterwards. */
  workDir: string;
  tools: DanserTools;
  platform: NodeJS.Platform;
  encoder: string;
  speedProfile: SpeedProfile;
  /** How long before the end of the video the picture is. */
  beforeEndMs: number;
  signal?: AbortSignal;
  runTool?: ToolRunner;
}

/**
 * Starts the video with a picture from its end, for two frames. Telegram, Discord and most file managers show the first
 * picture as the thumbnail, and danser's videos start black. Throws when it does not work; the video is as it was then.
 */
export async function useEndAsThumbnail(request: ThumbnailRequest): Promise<void> {
  const { video, workDir, tools, signal } = request;
  const run = request.runTool ?? runProcess;
  const env = libraryEnvironment(tools.libraryDirs, process.env, request.platform);
  const still = path.join(workDir, 'still.mp4');
  const output = path.join(workDir, 'video.mp4');
  try {
    await mkdir(workDir, { recursive: true });
    let failure: unknown;
    // A plugin whose hardware encoder failed has made the video with the next one: only the same encoder fits.
    for (const encoder of encoderOrder(request.encoder)) {
      try {
        const made = await run(tools.ffmpeg, [
          '-hide_banner', '-loglevel', 'error', '-y', '-sseof', String(-request.beforeEndMs / 1000), '-i', video,
          '-map', '0:v:0', '-frames:v', PICTURES, ...encoderArgs(encoder, request.speedProfile), still,
        ], { env, timeoutMs: STILL_TIMEOUT_MS, signal });
        if (made.code !== 0) throw new Error(`ffmpeg could not make the picture: ${made.output.trim().split('\n').at(-1) ?? ''}`);
        await rm(output, { force: true });
        await putInFront(video, still, output);
        const streams = await run(tools.ffprobe, videoCheckArgs(output), { env, timeoutMs: VIDEO_CHECK_TIMEOUT_MS, signal, captureStdout: true });
        if (streams.code !== 0 || !hasPictureAndSound(streams.output)) throw new Error('the video with the picture cannot be read');
        await renameWithRetry(output, video);
        return;
      } catch (error) {
        if (signal?.aborted) throw error;
        failure ??= error;
      }
    }
    throw failure;
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
