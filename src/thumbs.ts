/** Small pictures of the maps' own backgrounds, made while the map is on the disk and kept for the history. */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { backgroundName } from './beatmap-scene.js';
import { findInside, readImage, type ImageFile } from './image-file.js';
import { libraryEnvironment, type DanserTools } from './platform.js';

/** The picture comes out of a download: ffmpeg gets it as the type its first bytes say, through a pipe, and nothing else. */
const DEMUXERS: Readonly<Record<string, string>> = {
  'image/png': 'png_pipe', 'image/jpeg': 'jpeg_pipe', 'image/webp': 'webp_pipe', 'image/bmp': 'bmp_pipe', 'image/gif': 'gif',
};
const MAX_OUTPUT_BYTES = 4 * 1024 ** 2;
const JOB_ID = /^[a-zA-Z0-9-]{1,64}$/;

export interface ThumbSettings {
  readonly width: number;
  readonly height: number;
  readonly timeoutMs: number;
  readonly maxImageBytes: number;
}

export class ThumbStore {
  constructor(private readonly directory: string, private readonly tools: () => Promise<DanserTools>, private readonly settings: ThumbSettings,
    private readonly run: typeof execFile = execFile) {}

  /** The kept picture of a render; null when it has none. */
  async get(id: string): Promise<ImageFile | null> {
    return JOB_ID.test(id) ? readImage(this.file(id), MAX_OUTPUT_BYTES).catch(() => null) : null;
  }

  /** Makes the picture of a render from its map. False when the map has no background that can be read. */
  async make(id: string, osuFile: string): Promise<boolean> {
    if (!JOB_ID.test(id)) return false;
    const name = backgroundName(await readFile(osuFile, 'utf8'));
    const picture = name ? await findInside(path.dirname(osuFile), name) : null;
    const image = picture ? await readImage(picture, this.settings.maxImageBytes) : null;
    const demuxer = image ? DEMUXERS[image.type] : undefined;
    if (!image || !demuxer) return false;
    const small = await this.scale(image.body, demuxer);
    await mkdir(this.directory, { recursive: true });
    const unfinished = path.join(this.directory, `${id}.${randomUUID()}.part`);
    try { await writeFile(unfinished, small); await rename(unfinished, this.file(id)); } finally { await rm(unfinished, { force: true }); }
    return true;
  }

  private file(id: string): string { return path.join(this.directory, `${id}.jpg`); }

  private async scale(body: Buffer, demuxer: string): Promise<Buffer> {
    const { width, height, timeoutMs } = this.settings;
    const { ffmpeg, libraryDirs } = await this.tools();
    const size = `${width}:${height}`;
    return new Promise((resolve, reject) => {
      const child = this.run(ffmpeg, [
        '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-f', demuxer, '-i', 'pipe:0', '-frames:v', '1',
        '-vf', `scale=${size}:force_original_aspect_ratio=increase,crop=${size}`, '-pix_fmt', 'yuvj420p', '-c:v', 'mjpeg', '-q:v', '4', '-f', 'mjpeg', 'pipe:1',
      ], { encoding: 'buffer', timeout: timeoutMs, maxBuffer: MAX_OUTPUT_BYTES, windowsHide: true, env: libraryEnvironment(libraryDirs) },
      (error, stdout) => {
        if (error) reject(error); else if (!stdout.length) reject(new Error('ffmpeg made no picture')); else resolve(stdout);
      });
      // ffmpeg may close its end before it has read everything.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(body);
    });
  }
}
