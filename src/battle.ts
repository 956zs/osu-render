/**
 * Two replays of the same map in one video. Side by side: danser renders each player in half the width, then both halves
 * become one picture. Shared: danser's own Vs mode draws both cursors on one playfield.
 */
import { readFile } from 'node:fs/promises';
import { appConfig, deepMerge } from './app-config.js';
import { danserLeadIn, danserTimeline, modsRate, parseOsuTiming, type OsuTiming, type Timeline } from './danser-timeline.js';
import { encoderFamily, isSupportedEncoder } from './encoders.js';
import { AppError } from './errors.js';
import { libraryEnvironment, type DanserTools } from './platform.js';
import { encoderArgs, encoderOrder, lastLine, runProcess, type ToolRunner } from './plugins/video-utils.js';
import { RESOLUTION_DIMENSIONS, buildDanserPatch, buildEncoderPatch, type RenderOptions } from './render-options.js';
import { parseModSettings, parseReplayBuffer, parseReplayMods, type ReplayMod } from './replay.js';
import type { ReplayMetadata } from './types.js';

type Patch = Record<string, unknown>;

/** The first player's cursor is blue, the second one's red. Hues in degrees. */
const HUES = [205, 0] as const;
/** danser's Vs mode: both cursors, and every hit that is no 300 in the colour of its player. */
const VS_MODE = 3;
const LAZER_VERSION = 30_000_000;
/** Mods that change what both players see and hear. One that only one of them has must not change the other's play. */
const SHARED_MODS = ['HD', 'HR', 'EZ', 'FL', 'DT', 'NC', 'HT', 'DC', 'DA', 'MR'];
/** The same speed under two names. */
const SPEED_MODS: Readonly<Record<string, string>> = { NC: 'DT', DC: 'HT' };
const SPEED_TOLERANCE = 0.001;
const AUDIO_ARGS = ['-c:a', 'aac', '-b:a', '192k'];

/** What both replays say; throws when they cannot be in one video. */
export function checkBattle(first: Buffer, second: Buffer): [ReplayMetadata, ReplayMetadata] {
  const players = [parseReplayBuffer(first), parseReplayBuffer(second)] as [ReplayMetadata, ReplayMetadata];
  if (players.some(({ playMode }) => playMode !== 0)) throw new AppError('UNSUPPORTED_MODE', 'Only osu!standard replays are supported.', 400);
  if (first.equals(second)) throw new AppError('BATTLE_SAME_REPLAY', 'Both files are the same replay.', 400);
  if (players[0].beatmapChecksum !== players[1].beatmapChecksum) {
    throw new AppError('BATTLE_OTHER_MAP', 'Both replays have to be of the same difficulty of the same map.', 400);
  }
  if (Math.abs(speedOf(first, players[0].mods) - speedOf(second, players[1].mods)) > SPEED_TOLERANCE) {
    throw new AppError('BATTLE_OTHER_SPEED', 'Both replays have to be played at the same speed.', 400);
  }
  return players;
}

function speedOf(replay: Buffer, mods: string): number {
  // Damaged settings of osu!lazer: danser goes by the mods then as well.
  let set: number | undefined;
  try { set = parseModSettings(replay)?.rate; } catch { /* as the mods say */ }
  return set ?? modsRate(mods);
}

/** Widths of the two halves. Encoders want even numbers: in 480p one half is two pixels wider. */
export function halfWidths(width: number): [number, number] {
  const left = Math.ceil(width / 4) * 2;
  return [left, width - left];
}

/** danser settings for one half: 0 is the left one. */
export function halfPatch(options: Readonly<RenderOptions>, encoder: string, half: 0 | 1): Patch {
  return deepMerge(buildDanserPatch(options, encoder) as unknown as Patch, {
    Recording: {
      FrameWidth: halfWidths(RESOLUTION_DIMENSIONS[options.resolution].width)[half],
      // The halves are encoded once more. Their sound stays as it is: danser's ffmpeg writes AAC, but cannot read it.
      Container: 'mkv', AudioCodec: 'aac', aac: { AdditionalOptions: '-c:a copy' },
      ...(isSupportedEncoder(encoder) ? { [encoder]: finerEncoder(encoder, options) } : {}),
    },
    Cursor: cursorColors(HUES[half]),
    // The song plays once; the hit sounds are heard of both.
    ...(half === 1 ? { Audio: { MusicVolume: 0 } } : {}),
    // The board with one line says whose half it is.
    Gameplay: { ScoreBoard: { Show: true, HideOthers: true, ShowAvatars: false } },
  });
}

function finerEncoder(encoder: Parameters<typeof buildEncoderPatch>[0], options: Readonly<RenderOptions>): Patch {
  const patch = buildEncoderPatch(encoder, options.speedProfile);
  const { qualityKey } = appConfig.speedProfiles.families[encoderFamily(encoder)];
  return { ...patch, [qualityKey]: Math.max(1, Number(patch[qualityKey]) - appConfig.battle.halfQualityStep) };
}

function cursorColors(hue: number): Patch {
  return { Colors: { EnableRainbow: false, EnableCustomHueOffset: false, HueOffset: 0, BaseColor: { Hue: hue, Saturation: 0.75, Value: 1 } } };
}

/** danser settings for both players on one playfield. */
export function sharedPatch(options: Readonly<RenderOptions>, encoder: string, players: readonly [ReplayMetadata, ReplayMetadata]): Patch {
  // danser puts the higher score first and gives the next player the hue that is TagColorOffset further.
  const [hue, next] = players[1].score > players[0].score ? [HUES[1], HUES[0]] : HUES;
  const lazer = players.map(({ osuVersion }) => osuVersion >= LAZER_VERSION);
  return deepMerge(buildDanserPatch(options, encoder) as unknown as Patch, {
    Knockout: {
      Mode: VS_MODE, MinCursorSize: options.cursorSize, MaxCursorSize: options.cursorSize, HideMods: 'LZ',
      // osu!stable and osu!lazer count scores differently.
      SortBy: lazer[0] === lazer[1] ? 'Score' : 'PP',
    },
    Skin: { Cursor: { UseSkinCursor: false } },
    Cursor: { ...cursorColors(hue), EnableCustomTagColorOffset: true, TagColorOffset: next - hue },
  });
}

/** The mods the map is shown and played with when both play on it: those both have, set in the same way. */
export function sharedMods(first: Buffer, second: Buffer): ReplayMod[] {
  const [mine, theirs] = [first, second].map((replay) => parseReplayMods(replay)
    .filter(({ acronym }) => SHARED_MODS.includes(acronym))
    .map(({ acronym, settings }) => ({ acronym: SPEED_MODS[acronym] ?? acronym, settings })));
  // osu!stable writes NC as DT and NC.
  const own = mine.filter(({ acronym }, index) => mine.findIndex((mod) => mod.acronym === acronym) === index);
  return own.filter((mod) => theirs.some((other) => other.acronym === mod.acronym && (mod.acronym in { DT: 1, HT: 1 } || sameSettings(mod, other))));
}

function sameSettings(one: ReplayMod, other: ReplayMod): boolean {
  const text = ({ settings }: ReplayMod): string => JSON.stringify(Object.entries(settings).sort(([left], [right]) => (left < right ? -1 : 1)));
  return text(one) === text(other);
}

export interface BattleTiming {
  timing: OsuTiming;
  quickstart: boolean;
  /** The danser settings file. */
  settings: unknown;
}

/** How much later (ms of video) the left half comes to the same moment of the song than the right one. */
export function leadOfRight(replays: readonly [Buffer, Buffer], { timing, quickstart, settings }: BattleTiming): number {
  const [left, right] = replays.map((replay): Timeline => danserTimeline({
    timing, quickstart, mods: parseReplayBuffer(replay).mods, modSettings: parseModSettings(replay), ...danserLeadIn(settings),
  }));
  const songStart = ({ startMs, prerollMs }: Timeline): number => startMs + prerollMs;
  return left.prerollMs - right.prerollMs + (songStart(right) - songStart(left)) / left.rate;
}

export async function readBattleTiming(osuFile: string, settingsFile: string, quickstart: boolean): Promise<BattleTiming> {
  const settings: unknown = await readFile(settingsFile, 'utf8').then(JSON.parse);
  return { timing: parseOsuTiming(await readFile(osuFile, 'utf8')), quickstart, settings };
}

export interface JoinRequest {
  left: string;
  right: string;
  output: string;
  /** From leadOfRight: this much of the left half is cut off at its start; of the right one when it is negative. */
  leadMs: number;
  fps: number;
  /** Frames of the longer half, when danser has said how many. */
  frames: number | null;
  options: Readonly<RenderOptions>;
  encoder: string;
  tools: DanserTools;
  platform: NodeJS.Platform;
  timeoutMs: number;
  signal?: AbortSignal;
  /** 0..1 */
  onProgress?: (share: number) => void;
  runTool?: ToolRunner;
}

/**
 * filter_complex that puts both halves next to each other from the same moment of the song on, and mixes their sound. After
 * the fps filter one unit of time is one frame: setpts=N counts them without rounding.
 */
export function joinFilter(leadMs: number, fps: number): string {
  const frames = Math.round(Math.abs(leadMs) * fps / 1000);
  const half = (input: 0 | 1, skip: number): string => `[${input}:v]fps=${fps},trim=start_frame=${skip},setpts=N[v${input}];`
    + `[${input}:a]atrim=start=${(skip / fps).toFixed(6)},asetpts=PTS-STARTPTS[a${input}];`;
  return half(0, leadMs > 0 ? frames : 0) + half(1, leadMs < 0 ? frames : 0)
    + '[v0][v1]hstack=shortest=1[v];[a0][a1]amix=inputs=2:duration=shortest:normalize=0[a]';
}

/** Both halves as one video, with the encoder of the render or, when a hardware encoder fails, with libx264. */
export async function joinHalves(request: JoinRequest): Promise<void> {
  const { left, right, output, tools, frames, onProgress } = request;
  const run = request.runTool ?? runProcess;
  const env = libraryEnvironment(tools.libraryDirs, process.env, request.platform);
  let failure = '';
  for (const encoder of encoderOrder(request.encoder)) {
    const done = await run(tools.ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-nostats', '-progress', 'pipe:2', '-y', '-i', left, '-i', right,
      '-filter_complex', joinFilter(request.leadMs, request.fps), '-map', '[v]', '-map', '[a]',
      ...AUDIO_ARGS, ...encoderArgs(encoder, request.options.speedProfile), '-movflags', '+faststart', output,
    ], {
      env, timeoutMs: request.timeoutMs, signal: request.signal,
      onOutput: (text) => {
        const frame = Number([...text.matchAll(/^frame=\s*(\d+)/gm)].at(-1)?.[1]);
        if (frames && frame > 0) onProgress?.(Math.min(1, frame / frames));
      },
    });
    if (done.code === 0) return;
    failure = `ffmpeg (${encoder}) exited with ${done.code}: ${lastLine(done.output)}`;
  }
  throw new Error(failure);
}
