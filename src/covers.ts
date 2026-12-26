/** Pictures of maps by osu!'s own cover service, for renders whose map is no longer on this disk. Kept in a folder. */
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { imageType, readImage, type ImageFile } from './image-file.js';

/** `band`: wide and low, for a row of the history. `page`: the whole background, for a full screen. */
export const COVER_SIZES = ['band', 'page'] as const;
export type CoverSize = (typeof COVER_SIZES)[number];

export interface CoverSettings {
  readonly enabled: boolean;
  /** `{id}` = beatmapset id. */
  readonly urls: Readonly<Record<CoverSize, string>>;
  readonly timeoutMs: number;
  readonly maxBytes: number;
  /** How long a map without a cover, or a service that did not answer, is not asked again. */
  readonly retryAfterMs: number;
}

export class CoverStore {
  private readonly pending = new Map<string, Promise<ImageFile | null>>();
  private readonly missing = new Map<string, number>();

  constructor(private readonly directory: string, private readonly settings: CoverSettings,
    private readonly request: typeof fetch = fetch, private readonly now: () => number = Date.now) {}

  /** The cover of a beatmapset; null when there is none. Several pages asking at once start one download. */
  async get(beatmapsetId: number | null | undefined, size: CoverSize): Promise<ImageFile | null> {
    if (!this.settings.enabled || !Number.isSafeInteger(beatmapsetId) || Number(beatmapsetId) <= 0) return null;
    const name = `${Number(beatmapsetId)}-${size}`;
    const kept = await readImage(this.file(name), this.settings.maxBytes).catch(() => null);
    if (kept) return kept;
    if ((this.missing.get(name) ?? 0) > this.now()) return null;
    if (!this.pending.has(name)) this.pending.set(name, this.download(name, this.settings.urls[size].replace('{id}', String(beatmapsetId))).finally(() => this.pending.delete(name)));
    return this.pending.get(name)!;
  }

  private file(name: string): string { return path.join(this.directory, `${name}.img`); }

  private async download(name: string, url: string): Promise<ImageFile | null> {
    const body = await this.fetchCover(url).catch(() => null);
    const type = body ? imageType(body) : null;
    if (!body || !type) { this.missing.set(name, this.now() + this.settings.retryAfterMs); return null; }
    this.missing.delete(name);
    // The page gets its picture even when the disk is full.
    await this.keep(name, body).catch(() => undefined);
    return { type, body };
  }

  private async fetchCover(url: string): Promise<Buffer | null> {
    const response = await this.request(url, { signal: AbortSignal.timeout(this.settings.timeoutMs) });
    if (!response.ok || !response.body) { await response.body?.cancel(); return null; }
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of response.body) {
      size += part.byteLength;
      if (size > this.settings.maxBytes) return null;
      parts.push(part);
    }
    return Buffer.concat(parts);
  }

  private async keep(name: string, body: Buffer): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const unfinished = path.join(this.directory, `${name}.${randomUUID()}.part`);
    try { await writeFile(unfinished, body); await rename(unfinished, this.file(name)); } finally { await rm(unfinished, { force: true }); }
  }
}
