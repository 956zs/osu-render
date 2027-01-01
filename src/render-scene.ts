/** The map, the replay and the background picture behind one render, for the page to draw while danser works. */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { backgroundName, parseBeatmapScene, type BeatmapScene } from './beatmap-scene.js';
import { danserLeadIn, danserTimeline, parseOsuTiming, type Timeline } from './danser-timeline.js';
import { AppError } from './errors.js';
import { findInside, readImage, type ImageFile } from './image-file.js';
import { parseRenderOptions } from './render-options.js';
import { parseModSettings, parseReplayPlay, type ModSettings, type ReplayPlay } from './replay.js';
import type { RenderRow } from './types.js';

export interface SceneSources {
  /** The .osu file of a beatmap checksum, null when it is not on disk (not downloaded yet, or evicted). */
  findBeatmapFile(checksum: string): Promise<string | null>;
  /** danser settings renders use (LeadInHold, SeizureWarning). */
  danserSettingsPath?: string;
}

export interface SceneLimits {
  readonly maxOsuBytes: number;
  readonly maxObjects: number;
  readonly maxReplayInputBytes: number;
  readonly maxReplayFrames: number;
  readonly maxImageBytes: number;
}

export interface RenderScene extends BeatmapScene {
  mods: string;
  /** Song time of each moment of the video. */
  timeline: Timeline | null;
  background: boolean;
  /** Null once the replay file is gone (cancelled, failed or expired render). */
  play: ReplayPlay | null;
  /** The second player of a battle, on the map as the first one plays it. Null for any other render. */
  rival: ReplayPlay | null;
}

type SceneRow = Pick<RenderRow, 'beatmap_checksum' | 'mods' | 'options_json' | 'replay_path' | 'rival_path' | 'rival_mods'>;

const PLAYFIELD_HEIGHT = 384;

export async function readRenderScene(row: SceneRow, sources: SceneSources, limits: SceneLimits): Promise<RenderScene> {
  const { file, text } = await readMap(row, sources, limits);
  const mods = row.mods ?? '';
  const replay = await readFile(row.replay_path).catch(() => null);
  const rival = row.rival_path ? await readFile(row.rival_path).catch(() => null) : null;
  const modSettings = replay && attempt(() => parseModSettings(replay));
  return {
    ...parseBeatmapScene(text, mods, limits.maxObjects, modSettings), mods,
    // Damaged settings: danser's speed is unknown, and a wrong timeline is worse than none.
    timeline: modSettings === undefined ? null : await readTimeline(text, row, modSettings, sources.danserSettingsPath),
    background: await findBackground(file, text) !== null,
    play: readPlay(replay, limits),
    rival: flipped(readPlay(rival, limits), mods.includes('HR') !== (row.rival_mods ?? '').includes('HR')),
  };
}

function readPlay(replay: Buffer | null, limits: SceneLimits): ReplayPlay | null {
  return (replay && attempt(() => parseReplayPlay(replay, limits.maxReplayInputBytes, limits.maxReplayFrames))) ?? null;
}

/** HR turns the map upside down, and with it the way of the cursor. */
function flipped(play: ReplayPlay | null, turn: boolean): ReplayPlay | null {
  return play && turn ? { ...play, cursor: { ...play.cursor, y: play.cursor.y.map((y) => PLAYFIELD_HEIGHT - y) } } : play;
}

export async function readRenderBackground(row: SceneRow, sources: SceneSources, limits: SceneLimits): Promise<ImageFile> {
  const { file, text } = await readMap(row, sources, limits);
  const picture = await findBackground(file, text);
  const image = picture ? await readImage(picture, limits.maxImageBytes) : null;
  if (!image) throw new AppError('SCENE_UNAVAILABLE', 'This beatmap has no background picture.', 404);
  return image;
}

async function readMap(row: SceneRow, sources: SceneSources, limits: SceneLimits): Promise<{ file: string; text: string }> {
  const file = row.beatmap_checksum ? await sources.findBeatmapFile(row.beatmap_checksum).catch(() => null) : null;
  if (!file || (await stat(file)).size > limits.maxOsuBytes) {
    throw new AppError('SCENE_UNAVAILABLE', 'The beatmap of this render is not on the server.', 404);
  }
  return { file, text: await readFile(file, 'utf8') };
}

async function findBackground(osuFile: string, text: string): Promise<string | null> {
  const name = backgroundName(text);
  return name ? findInside(path.dirname(osuFile), name) : null;
}

/** Undefined when `read` throws. */
function attempt<T>(read: () => T): T | undefined {
  try { return read(); } catch { return undefined; }
}

async function readTimeline(text: string, row: SceneRow, modSettings: ModSettings | null, settingsPath: string | undefined): Promise<Timeline | null> {
  try {
    const settings: unknown = settingsPath ? JSON.parse(await readFile(settingsPath, 'utf8')) : {};
    return danserTimeline({
      timing: parseOsuTiming(text), mods: row.mods ?? '', modSettings,
      quickstart: parseRenderOptions(row.options_json).skipIntro, ...danserLeadIn(settings),
    });
  } catch { return null; }
}
