import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AppConfig {
  encoders: {
    autoOrder: Readonly<Record<string, readonly string[]>>;
    selfTest: { width: number; height: number; timeoutMs: number };
  };
  preflight: { retryIntervalMs: number; softwareFallbackRetryMs: number };
  render: { stallTimeoutMs: number };
  speedProfiles: {
    default: SpeedProfile;
    /** Added to the quality value for HEVC encoders (same preset ladder). */
    hevcQualityOffset: number;
    /** Profiles that force Playfield.Bloom off regardless of the bloom option. */
    disableBloom: readonly SpeedProfile[];
    families: Readonly<Record<EncoderFamily, EncoderFamilyProfiles>>;
  };
  diagnostics: {
    logTailBytes: number;
    reportLogTailBytes: number;
    recentRenders: number;
    issueUrl: string;
    issueTemplate: string;
  };
  reportWebhook: {
    username: string;
    timeoutMs: number;
    retryAfterCapMs: number;
    minIntervalMs: number;
    autoLogTailBytes: { failed: number; completed: number };
  };
  skins: { maxOskBytes: number; maxExtractedBytes: number; maxEntries: number; maxNameLength: number; maxSoundBytes: number; maxIniBytes: number; uploadsPerMinute: number };
  update: {
    enabled: boolean;
    checkOnStartup: boolean;
    repo: string;
    checkIntervalMs: number;
    apiTimeoutMs: number;
    downloadTimeoutMs: number;
    maxDownloadBytes: number;
    maxExtractedBytes: number;
    maxEntries: number;
    downloadHosts: readonly string[];
    /** Release body chars read for "What's new", bullets shown, and chars per bullet. */
    notesMaxChars: number;
    notesMaxItems: number;
    notesItemChars: number;
  };
  /** Limits of the queue; estimateFrom: how many finished renders the time estimates are taken from. */
  queue: { perClient: number; uploadsPerMinute: number; parallelMaps: number; maxParallelRenders: number; estimateFrom: number };
  /**
   * Battles with the players side by side: how much finer the two halves are kept than the video they end up in (steps of
   * the encoder's quality value), the part of the time that joining them takes, and how long all of it takes compared to
   * one replay (100).
   */
  battle: { halfQualityStep: number; joinPercent: number; splitPercent: number };
  history: { defaultLimit: number; maxLimit: number };
  /** Small pictures of the maps' own backgrounds, kept for the history. */
  localSongs: { autoDetect: boolean; maxFiles: number; progressEvery: number };
  /** .osz download URLs (`{id}` = beatmapset id) tried after the ones in BEATMAP_MIRRORS. */
  /** Attempts per mirror on connection errors, the pause between them, the TCP+TLS connect limit and one download's limit. */
  mirrors: { fallback: readonly string[]; attempts: number; connectTimeoutMs: number; retryDelayMs: number; downloadTimeoutMs: number };
  preview: { ttlSeconds: number };
  /** Limits of what the page draws from: .osu file, objects of one map, unpacked replay input and its frames, background and skin pictures. */
  scene: { maxOsuBytes: number; maxObjects: number; maxReplayInputBytes: number; maxReplayFrames: number; maxImageBytes: number };
  /** Pictures of maps that are no longer on this disk, from osu!'s cover service (`{id}` = beatmapset id). */
  covers: { enabled: boolean; urls: { band: string; page: string }; timeoutMs: number; maxBytes: number; retryAfterMs: number };
  /** Plugins: time limits of a video stage and of an available() check, and how long availability is cached. */
  plugins: { stageTimeoutMs: number; availableTimeoutMs: number; availabilityTtlMs: number };
  i18n: { languages: readonly string[]; fallback: string };
}

export const SPEED_PROFILES = ['fast', 'balanced', 'quality'] as const;
export type SpeedProfile = typeof SPEED_PROFILES[number];
export const ENCODER_FAMILIES = ['nvenc', 'amf', 'qsv', 'x264'] as const;
export type EncoderFamily = typeof ENCODER_FAMILIES[number];

export interface EncoderProfileSetting { preset: string; quality: number }

/** danser Recording.<encoder> values per profile: RateControl, the quality key (CQ, Quality or CRF) and Preset. */
export type EncoderFamilyProfiles = { rateControl: string; qualityKey: string } & Record<SpeedProfile, EncoderProfileSetting>;

type DeepReadonly<T> = { readonly [K in keyof T]: T[K] extends object ? DeepReadonly<T[K]> : T[K] };
type Json = Record<string, unknown>;

export const APP_ROOT = findAppRoot(path.dirname(fileURLToPath(import.meta.url)));
export const DEFAULTS_FILE = path.join(APP_ROOT, 'config', 'defaults.json');
export const LOCAL_CONFIG_FILE = path.join(APP_ROOT, 'config', 'local.json');
const COVER_URL = /^https:\/\/\S*\{id\}\S*$/;

export function loadAppConfig(defaultsFile = DEFAULTS_FILE, localFile = LOCAL_CONFIG_FILE): DeepReadonly<AppConfig> {
  const defaults = readJson(defaultsFile);
  const merged = existsSync(localFile) ? deepMerge(defaults, readJson(localFile)) : defaults;
  return deepFreeze(validateAppConfig(merged));
}

export function validateAppConfig(value: unknown): AppConfig {
  const root = object(value, '(root)', ['encoders', 'preflight', 'render', 'speedProfiles', 'diagnostics', 'reportWebhook', 'skins', 'update', 'queue', 'battle', 'history', 'localSongs', 'mirrors', 'preview', 'scene', 'covers', 'plugins', 'i18n']);
  const encoders = object(root.encoders, 'encoders', ['autoOrder', 'selfTest']);
  const autoOrder = object(encoders.autoOrder, 'encoders.autoOrder');
  if (!('default' in autoOrder)) throw configError('encoders.autoOrder.default', 'is required');
  const selfTest = object(encoders.selfTest, 'encoders.selfTest', ['width', 'height', 'timeoutMs']);
  const preflight = object(root.preflight, 'preflight', ['retryIntervalMs', 'softwareFallbackRetryMs']);
  const render = object(root.render, 'render', ['stallTimeoutMs']);
  const speedProfiles = object(root.speedProfiles, 'speedProfiles', ['default', 'hevcQualityOffset', 'disableBloom', 'families']);
  const families = object(speedProfiles.families, 'speedProfiles.families', [...ENCODER_FAMILIES]);
  const diagnostics = object(root.diagnostics, 'diagnostics',
    ['logTailBytes', 'reportLogTailBytes', 'recentRenders', 'issueUrl', 'issueTemplate']);
  const reportWebhook = object(root.reportWebhook, 'reportWebhook',
    ['username', 'timeoutMs', 'retryAfterCapMs', 'minIntervalMs', 'autoLogTailBytes']);
  const autoLogTail = object(reportWebhook.autoLogTailBytes, 'reportWebhook.autoLogTailBytes', ['failed', 'completed']);
  const skins = object(root.skins, 'skins', ['maxOskBytes', 'maxExtractedBytes', 'maxEntries', 'maxNameLength', 'maxSoundBytes', 'maxIniBytes', 'uploadsPerMinute']);
  const update = object(root.update, 'update', ['enabled', 'checkOnStartup', 'repo', 'checkIntervalMs', 'apiTimeoutMs',
    'downloadTimeoutMs', 'maxDownloadBytes', 'maxExtractedBytes', 'maxEntries', 'downloadHosts',
    'notesMaxChars', 'notesMaxItems', 'notesItemChars']);
  const queue = object(root.queue, 'queue', ['perClient', 'uploadsPerMinute', 'parallelMaps', 'maxParallelRenders', 'estimateFrom']);
  const battle = object(root.battle, 'battle', ['halfQualityStep', 'joinPercent', 'splitPercent']);
  const history = object(root.history, 'history', ['defaultLimit', 'maxLimit']);
  const localSongs = object(root.localSongs, 'localSongs', ['autoDetect', 'maxFiles', 'progressEvery']);
  const mirrors = object(root.mirrors, 'mirrors', ['fallback', 'attempts', 'connectTimeoutMs', 'retryDelayMs', 'downloadTimeoutMs']);
  const preview = object(root.preview, 'preview', ['ttlSeconds']);
  const scene = object(root.scene, 'scene', ['maxOsuBytes', 'maxObjects', 'maxReplayInputBytes', 'maxReplayFrames', 'maxImageBytes']);
  const covers = object(root.covers, 'covers', ['enabled', 'urls', 'timeoutMs', 'maxBytes', 'retryAfterMs']);
  const coverUrls = object(covers.urls, 'covers.urls', ['band', 'page']);
  const plugins = object(root.plugins, 'plugins', ['stageTimeoutMs', 'availableTimeoutMs', 'availabilityTtlMs']);
  const i18n = object(root.i18n, 'i18n', ['languages', 'fallback']);
  const languages = stringArray(i18n.languages, 'i18n.languages', /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
  const fallback = string(i18n.fallback, 'i18n.fallback');
  if (!languages.includes(fallback)) throw configError('i18n.fallback', 'must be one of i18n.languages');
  return {
    encoders: {
      autoOrder: Object.fromEntries(Object.entries(autoOrder)
        .map(([platform, order]) => [platform, stringArray(order, `encoders.autoOrder.${platform}`, /^[a-z0-9_]+$/)])),
      selfTest: {
        width: integer(selfTest.width, 'encoders.selfTest.width', 16),
        height: integer(selfTest.height, 'encoders.selfTest.height', 16),
        timeoutMs: integer(selfTest.timeoutMs, 'encoders.selfTest.timeoutMs', 1),
      },
    },
    preflight: {
      retryIntervalMs: integer(preflight.retryIntervalMs, 'preflight.retryIntervalMs', 1),
      softwareFallbackRetryMs: integer(preflight.softwareFallbackRetryMs, 'preflight.softwareFallbackRetryMs', 1),
    },
    render: { stallTimeoutMs: integer(render.stallTimeoutMs, 'render.stallTimeoutMs', 1000) },
    speedProfiles: {
      default: speedProfile(speedProfiles.default, 'speedProfiles.default'),
      hevcQualityOffset: integer(speedProfiles.hevcQualityOffset, 'speedProfiles.hevcQualityOffset', 0),
      disableBloom: speedProfileList(speedProfiles.disableBloom, 'speedProfiles.disableBloom'),
      families: Object.fromEntries(ENCODER_FAMILIES
        .map((family) => [family, encoderFamily(families[family], `speedProfiles.families.${family}`)])) as Record<EncoderFamily, EncoderFamilyProfiles>,
    },
    diagnostics: {
      logTailBytes: integer(diagnostics.logTailBytes, 'diagnostics.logTailBytes', 1),
      reportLogTailBytes: integer(diagnostics.reportLogTailBytes, 'diagnostics.reportLogTailBytes', 0),
      recentRenders: integer(diagnostics.recentRenders, 'diagnostics.recentRenders', 0),
      issueUrl: httpsUrl(diagnostics.issueUrl, 'diagnostics.issueUrl'),
      issueTemplate: string(diagnostics.issueTemplate, 'diagnostics.issueTemplate', /^[\w.-]+$/),
    },
    reportWebhook: {
      username: string(reportWebhook.username, 'reportWebhook.username', /^[^\n]{1,80}$/),
      timeoutMs: integer(reportWebhook.timeoutMs, 'reportWebhook.timeoutMs', 1),
      retryAfterCapMs: integer(reportWebhook.retryAfterCapMs, 'reportWebhook.retryAfterCapMs', 0),
      minIntervalMs: integer(reportWebhook.minIntervalMs, 'reportWebhook.minIntervalMs', 0),
      autoLogTailBytes: {
        failed: integer(autoLogTail.failed, 'reportWebhook.autoLogTailBytes.failed', 0),
        completed: integer(autoLogTail.completed, 'reportWebhook.autoLogTailBytes.completed', 0),
      },
    },
    skins: {
      maxOskBytes: integer(skins.maxOskBytes, 'skins.maxOskBytes', 1),
      maxExtractedBytes: integer(skins.maxExtractedBytes, 'skins.maxExtractedBytes', 1),
      maxEntries: integer(skins.maxEntries, 'skins.maxEntries', 1),
      maxNameLength: integer(skins.maxNameLength, 'skins.maxNameLength', 1),
      maxSoundBytes: integer(skins.maxSoundBytes, 'skins.maxSoundBytes', 1),
      maxIniBytes: integer(skins.maxIniBytes, 'skins.maxIniBytes', 1),
      uploadsPerMinute: integer(skins.uploadsPerMinute, 'skins.uploadsPerMinute', 1),
    },
    update: {
      enabled: boolean(update.enabled, 'update.enabled'),
      checkOnStartup: boolean(update.checkOnStartup, 'update.checkOnStartup'),
      repo: string(update.repo, 'update.repo', /^[\w.-]+\/[\w.-]+$/),
      checkIntervalMs: integer(update.checkIntervalMs, 'update.checkIntervalMs', 60_000),
      apiTimeoutMs: integer(update.apiTimeoutMs, 'update.apiTimeoutMs', 1),
      downloadTimeoutMs: integer(update.downloadTimeoutMs, 'update.downloadTimeoutMs', 1),
      maxDownloadBytes: integer(update.maxDownloadBytes, 'update.maxDownloadBytes', 1),
      maxExtractedBytes: integer(update.maxExtractedBytes, 'update.maxExtractedBytes', 1),
      maxEntries: integer(update.maxEntries, 'update.maxEntries', 1),
      downloadHosts: stringArray(update.downloadHosts, 'update.downloadHosts', /^[a-z0-9-]+(\.[a-z0-9-]+)+$/),
      notesMaxChars: integer(update.notesMaxChars, 'update.notesMaxChars', 1),
      notesMaxItems: integer(update.notesMaxItems, 'update.notesMaxItems', 0),
      notesItemChars: integer(update.notesItemChars, 'update.notesItemChars', 2),
    },
    queue: {
      perClient: integer(queue.perClient, 'queue.perClient', 1),
      uploadsPerMinute: integer(queue.uploadsPerMinute, 'queue.uploadsPerMinute', 1),
      parallelMaps: integer(queue.parallelMaps, 'queue.parallelMaps', 1),
      maxParallelRenders: integer(queue.maxParallelRenders, 'queue.maxParallelRenders', 1),
      estimateFrom: integer(queue.estimateFrom, 'queue.estimateFrom', 1),
    },
    battle: {
      halfQualityStep: integer(battle.halfQualityStep, 'battle.halfQualityStep', 0),
      joinPercent: integer(battle.joinPercent, 'battle.joinPercent', 0),
      splitPercent: integer(battle.splitPercent, 'battle.splitPercent', 1),
    },
    history: {
      defaultLimit: integer(history.defaultLimit, 'history.defaultLimit', 1),
      maxLimit: integer(history.maxLimit, 'history.maxLimit', 1),
    },
    localSongs: {
      autoDetect: boolean(localSongs.autoDetect, 'localSongs.autoDetect'),
      maxFiles: integer(localSongs.maxFiles, 'localSongs.maxFiles', 1),
      progressEvery: integer(localSongs.progressEvery, 'localSongs.progressEvery', 1),
    },
    mirrors: {
      fallback: stringArray(mirrors.fallback, 'mirrors.fallback', /^https:\/\/\S*\{id\}\S*$/),
      attempts: integer(mirrors.attempts, 'mirrors.attempts', 1),
      connectTimeoutMs: integer(mirrors.connectTimeoutMs, 'mirrors.connectTimeoutMs', 1000),
      retryDelayMs: integer(mirrors.retryDelayMs, 'mirrors.retryDelayMs', 0),
      downloadTimeoutMs: integer(mirrors.downloadTimeoutMs, 'mirrors.downloadTimeoutMs', 10_000),
    },
    preview: { ttlSeconds: integer(preview.ttlSeconds, 'preview.ttlSeconds', 60) },
    scene: {
      maxOsuBytes: integer(scene.maxOsuBytes, 'scene.maxOsuBytes', 1),
      maxObjects: integer(scene.maxObjects, 'scene.maxObjects', 1),
      maxReplayInputBytes: integer(scene.maxReplayInputBytes, 'scene.maxReplayInputBytes', 1),
      maxReplayFrames: integer(scene.maxReplayFrames, 'scene.maxReplayFrames', 1),
      maxImageBytes: integer(scene.maxImageBytes, 'scene.maxImageBytes', 1),
    },
    covers: {
      enabled: boolean(covers.enabled, 'covers.enabled'),
      urls: { band: string(coverUrls.band, 'covers.urls.band', COVER_URL), page: string(coverUrls.page, 'covers.urls.page', COVER_URL) },
      timeoutMs: integer(covers.timeoutMs, 'covers.timeoutMs', 100),
      maxBytes: integer(covers.maxBytes, 'covers.maxBytes', 1),
      retryAfterMs: integer(covers.retryAfterMs, 'covers.retryAfterMs', 0),
    },
    plugins: {
      stageTimeoutMs: integer(plugins.stageTimeoutMs, 'plugins.stageTimeoutMs', 1000),
      availableTimeoutMs: integer(plugins.availableTimeoutMs, 'plugins.availableTimeoutMs', 100),
      availabilityTtlMs: integer(plugins.availabilityTtlMs, 'plugins.availabilityTtlMs', 0),
    },
    i18n: { languages, fallback },
  };
}

export function deepMerge(base: Json, override: Json): Json {
  const result: Json = { ...base };
  for (const [key, value] of Object.entries(override)) {
    result[key] = isPlainObject(value) && isPlainObject(base[key]) ? deepMerge(base[key] as Json, value) : value;
  }
  return result;
}

function findAppRoot(start: string): string {
  for (let directory = start, depth = 0; depth < 4; depth += 1, directory = path.dirname(directory)) {
    if (existsSync(path.join(directory, 'config', 'defaults.json'))) return directory;
  }
  throw new Error(`config/defaults.json was not found above ${start}`);
}

function readJson(file: string): Json {
  let parsed: unknown;
  try { parsed = JSON.parse(readFileSync(file, 'utf8')); } catch (error) {
    throw new Error(`Invalid app config file ${path.basename(file)}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isPlainObject(parsed)) throw new Error(`Invalid app config file ${path.basename(file)}: expected a JSON object`);
  return parsed;
}

function object(value: unknown, key: string, allowed?: string[]): Json {
  if (!isPlainObject(value)) throw configError(key, 'must be an object');
  const unknown = allowed && Object.keys(value).find((name) => !allowed.includes(name));
  if (unknown) throw configError(key === '(root)' ? unknown : `${key}.${unknown}`, 'is not a known setting');
  return value;
}

function speedProfile(value: unknown, key: string): SpeedProfile {
  if (!(SPEED_PROFILES as readonly unknown[]).includes(value)) throw configError(key, `must be one of ${SPEED_PROFILES.join(', ')}`);
  return value as SpeedProfile;
}

function speedProfileList(value: unknown, key: string): SpeedProfile[] {
  if (!Array.isArray(value)) throw configError(key, 'must be an array');
  return value.map((item, index) => speedProfile(item, `${key}[${index}]`));
}

function encoderFamily(value: unknown, key: string): EncoderFamilyProfiles {
  const family = object(value, key, ['rateControl', 'qualityKey', ...SPEED_PROFILES]);
  const profiles = Object.fromEntries(SPEED_PROFILES.map((profile) => {
    const setting = object(family[profile], `${key}.${profile}`, ['preset', 'quality']);
    return [profile, {
      preset: string(setting.preset, `${key}.${profile}.preset`, /^[a-z0-9]{1,20}$/),
      quality: integer(setting.quality, `${key}.${profile}.quality`, 0),
    }];
  })) as Record<SpeedProfile, EncoderProfileSetting>;
  return {
    rateControl: string(family.rateControl, `${key}.rateControl`, /^[a-z]{1,10}$/),
    qualityKey: string(family.qualityKey, `${key}.qualityKey`, /^[A-Za-z]{1,20}$/),
    ...profiles,
  };
}

function integer(value: unknown, key: string, minimum: number): number {
  if (!Number.isSafeInteger(value) || (value as number) < minimum) throw configError(key, `must be an integer >= ${minimum}`);
  return value as number;
}

function boolean(value: unknown, key: string): boolean {
  if (typeof value !== 'boolean') throw configError(key, 'must be true or false');
  return value;
}

function string(value: unknown, key: string, pattern?: RegExp): string {
  if (typeof value !== 'string' || value === '' || (pattern && !pattern.test(value))) {
    throw configError(key, pattern ? `must be a string matching ${pattern}` : 'must be a non-empty string');
  }
  return value;
}

function stringArray(value: unknown, key: string, pattern: RegExp): string[] {
  if (!Array.isArray(value) || value.length === 0) throw configError(key, 'must be a non-empty array');
  return value.map((item, index) => string(item, `${key}[${index}]`, pattern));
}

function httpsUrl(value: unknown, key: string): string {
  const text = string(value, key);
  try { if (new URL(text).protocol === 'https:') return text; } catch { /* reported below */ }
  throw configError(key, 'must be an https URL');
}

function configError(key: string, problem: string): Error {
  return new Error(`Invalid app config: ${key} ${problem}`);
}

function isPlainObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function deepFreeze<T>(value: T): DeepReadonly<T> {
  if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value as DeepReadonly<T>;
}

export const appConfig = loadAppConfig();
