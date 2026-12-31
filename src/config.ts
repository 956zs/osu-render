import path from 'node:path';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { loadEnvFile } from 'node:process';
import { appConfig } from './app-config.js';
import { encoderCandidates } from './encoders.js';
import { mirrorTemplates, parseProxyUrl } from './mirrors.js';
import type { Paths } from './types.js';

const GIB = 1024 ** 3;
const SERVICE_ROOT = path.resolve(process.env.SERVICE_ROOT ?? process.cwd());
const ENV_FILE = path.join(SERVICE_ROOT, '.env');
const SETTINGS_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const HOUR_MS = 60 * 60 * 1000;
const RETENTION_HOURS = Object.freeze({ fallback: 24, min: 1, max: 720 });

if (existsSync(ENV_FILE)) loadEnvFile(ENV_FILE);

const DATA_DIR = rootPath(env('DATA_DIR') ?? 'data');
const DANSER_DIR = rootPath(env('DANSER_DIR') ?? 'danser');
const DANSER_BIN = env('DANSER_BIN');
const RENDER_ENCODER = (env('RENDER_ENCODER') ?? 'auto').toLowerCase();
const DANSER_SETTINGS_NAME = env('DANSER_SETTINGS_NAME') ?? 'service';
const RETENTION_MS = parseRetentionHours(env('VIDEO_RETENTION_HOURS')) * HOUR_MS;

encoderCandidates(RENDER_ENCODER);
if (!SETTINGS_NAME_PATTERN.test(DANSER_SETTINGS_NAME)) {
  throw new Error(`DANSER_SETTINGS_NAME must match ${SETTINGS_NAME_PATTERN} (got "${DANSER_SETTINGS_NAME}").`);
}

export const limits = Object.freeze({
  maxOsrBytes: 5 * 1024 ** 2,
  maxOszCompressedBytes: 300 * 1024 ** 2,
  maxOszExtractedBytes: 1024 ** 3,
  maxArchiveEntries: 5000,
  softMinFreeBytes: 15 * GIB,
  hardMinFreeBytes: 8 * GIB,
  maxQueue: wholeNumber('MAX_QUEUE', 200),
  maxRenderMinutes: 30,
  /** VIDEO_RETENTION_HOURS: how long finished renders keep their video, replay and log. */
  replayRetentionMs: RETENTION_MS,
  videoRetentionMs: RETENTION_MS,
});

export const settings = Object.freeze({
  host: env('HOST') ?? '127.0.0.1',
  port: wholeNumber('PORT', 3030, 65_535),
  root: SERVICE_ROOT,
  dataDir: DATA_DIR,
  danserDir: DANSER_DIR,
  danserBin: DANSER_BIN ? rootPath(DANSER_BIN) : undefined,
  danserBaseSettings: rootPath(env('DANSER_BASE_SETTINGS') ?? path.join(DANSER_DIR, 'settings', 'default.json')),
  danserSkinsDir: rootPath(env('DANSER_SKINS_DIR') ?? path.join(DATA_DIR, 'skins')),
  danserSettingsName: DANSER_SETTINGS_NAME,
  /** Installed plugins (one folder each); see docs/plugins.md. */
  pluginsDir: rootPath(env('PLUGINS_DIR') ?? path.join(DATA_DIR, 'plugins')),
  renderEncoder: RENDER_ENCODER,
  osuClientId: process.env.OSU_CLIENT_ID ?? '',
  osuClientSecret: process.env.OSU_CLIENT_SECRET ?? '',
  /** BEATMAP_MIRRORS first, then config mirrors.fallback (skipped when BEATMAP_MIRRORS_ONLY=true). */
  mirrors: mirrorTemplates(env('BEATMAP_MIRRORS'), appConfig.mirrors.fallback, env('BEATMAP_MIRRORS_ONLY') === 'true'),
  /** Secret-ish (may hold credentials): never log it. Only beatmap mirror downloads use it. */
  mirrorProxy: parseProxyUrl(env('MIRROR_PROXY')),
  /** PARALLEL_RENDERS: how many danser processes run at the same time. */
  parallelRenders: Math.min(appConfig.queue.maxParallelRenders, Math.max(1, wholeNumber('PARALLEL_RENDERS', 1))),
  authToken: process.env.AUTH_TOKEN ?? '',
  /** Secret: never log it. Validate with parseWebhookUrl (webhook-url.ts); invalid values disable reporting. */
  reportWebhookUrl: env('REPORT_WEBHOOK_URL') ?? '',
});

export function getPaths(): Paths {
  const data = settings.dataDir;
  return {
    root: settings.root,
    data,
    db: path.join(data, 'render.db'),
    replays: path.join(data, 'replays'),
    temp: path.join(data, 'temp'),
    videos: path.join(data, 'videos'),
    songs: path.join(data, 'songs'),
    skins: path.join(data, 'skins'),
    danserOutput: path.join(data, 'temp', 'danser-output'),
    danserSettings: path.join(settings.danserDir, 'settings', `${settings.danserSettingsName}.json`),
    logs: path.join(data, 'logs'),
    diagnostics: path.join(data, 'diagnostics'),
  };
}

export async function ensureDirectories(paths: Paths): Promise<void> {
  await Promise.all(Object.values(paths).filter((value) => value !== paths.db && !value.endsWith('.json'))
    .map((directory) => mkdir(directory, { recursive: true })));
}

/** VIDEO_RETENTION_HOURS: whole hours, default 24, clamped to 1..720 (30 days). */
export function parseRetentionHours(value: string | undefined): number {
  if (value === undefined || !/^\s*-?\d+\s*$/.test(value)) return RETENTION_HOURS.fallback;
  return Math.min(RETENTION_HOURS.max, Math.max(RETENTION_HOURS.min, Number(value)));
}

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

/** An empty value counts as unset; anything else that is no number stops the start instead of switching a limit off. */
function wholeNumber(name: string, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
  const value = env(name);
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) > max) {
    throw new Error(`${name} must be a whole number${max < Number.MAX_SAFE_INTEGER ? ` from 0 to ${max}` : ''} (got "${value}").`);
  }
  return Number(value);
}

function rootPath(value: string): string {
  return path.resolve(SERVICE_ROOT, value);
}
