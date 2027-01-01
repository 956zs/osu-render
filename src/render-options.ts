import { SPEED_PROFILES, appConfig, type SpeedProfile } from './app-config.js';
import { encoderFamily, isHevcEncoder, isSupportedEncoder, type VideoEncoder } from './encoders.js';
import { AppError } from './errors.js';
import { DEFAULT_SKIN, isValidSkinName } from './skins.js';
import { PLUGIN_ID_PATTERN, type OptionValue } from './plugins/manifest.js';

/** How a battle shows its two players: each in a half of the picture, or both cursors on one playfield. */
export const BATTLE_VIEWS = ['split', 'shared'] as const;
export type BattleView = typeof BATTLE_VIEWS[number];

export type RenderResolution = '360p' | '480p' | '720p' | '1080p';

export interface RenderDimensions {
  readonly width: number;
  readonly height: number;
}

export const RESOLUTION_DIMENSIONS: Readonly<Record<RenderResolution, RenderDimensions>> = Object.freeze({
  '360p': Object.freeze({ width: 640, height: 360 }),
  '480p': Object.freeze({ width: 854, height: 480 }),
  '720p': Object.freeze({ width: 1280, height: 720 }),
  '1080p': Object.freeze({ width: 1920, height: 1080 }),
});

export interface RenderOptions {
  readonly skipIntro: boolean;
  readonly masterVolume: number;
  readonly musicVolume: number;
  readonly sampleVolume: number;
  readonly backgroundDim: number;
  readonly backgroundBlur: number;
  readonly playfieldScale: number;
  readonly loadVideos: boolean;
  readonly loadStoryboards: boolean;
  readonly backgroundParallax: boolean;
  readonly bloom: boolean;
  readonly cursorSize: number;
  readonly cursorTrailStyle: number;
  readonly cursorRainbow: boolean;
  readonly cursorGlow: boolean;
  readonly cursorRipples: boolean;
  readonly cursorSmoke: boolean;
  readonly useSkinColors: boolean;
  readonly useBeatmapColors: boolean;
  readonly showScore: boolean;
  readonly showHpBar: boolean;
  readonly showComboCounter: boolean;
  readonly showHitErrorMeter: boolean;
  readonly showPpCounter: boolean;
  readonly showHitCounter: boolean;
  readonly showStrainGraph: boolean;
  readonly showKeyOverlay: boolean;
  readonly showScoreboard: boolean;
  readonly showMods: boolean;
  readonly showResultsScreen: boolean;
  /** The video starts with its last scene for two frames: chats show the first picture as the thumbnail. */
  readonly endAsThumbnail: boolean;
  readonly showApproachCircles: boolean;
  readonly showComboNumbers: boolean;
  readonly showSliderEndCircles: boolean;
  readonly showSliderFollowCircle: boolean;
  readonly showSliderScorePoints: boolean;
  readonly resolution: RenderResolution;
  /** Skin folder name; existence is checked against the skins folder when the job is submitted. */
  readonly skin: string;
  readonly useSkinCursor: boolean;
  /** Encoder preset/quality trade-off; 'fast' also turns bloom off. */
  readonly speedProfile: SpeedProfile;
  /** Only battles look at it. */
  readonly battleView: BattleView;
  /**
   * Per-plugin options by plugin id (`enabled` plus the plugin's own options). Only the shape is checked here;
   * the plugin host checks values against the installed manifests (PluginHost.normalize).
   */
  readonly plugins: Readonly<Record<string, Readonly<Record<string, OptionValue>>>>;
}

interface TogglePatch { readonly Show: boolean }

/** danser Recording.<encoder> block; the quality key is CQ, Quality or CRF depending on the encoder. */
export interface EncoderPatch {
  readonly RateControl: string;
  readonly Preset: string;
  readonly [qualityKey: string]: string | number;
}

export interface DanserPatch {
  readonly Recording: {
    readonly FrameWidth: number;
    readonly FrameHeight: number;
  } & { readonly [encoder in VideoEncoder]?: EncoderPatch };
  readonly Audio: {
    readonly GeneralVolume: number;
    readonly MusicVolume: number;
    readonly SampleVolume: number;
  };
  readonly Skin: {
    readonly CurrentSkin: string;
    readonly UseColorsFromSkin: boolean;
    readonly UseBeatmapColors: boolean;
    readonly Cursor: { readonly UseSkinCursor: boolean };
  };
  readonly Cursor: {
    readonly CursorSize: number;
    readonly TrailStyle: number;
    readonly Colors: { readonly EnableRainbow: boolean };
    readonly EnableTrailGlow: boolean;
    readonly CursorRipples: boolean;
    readonly SmokeEnabled: boolean;
  };
  readonly Playfield: {
    readonly Scale: number;
    readonly Bloom: { readonly Enabled: boolean };
    readonly Background: {
      readonly LoadStoryboards: boolean;
      readonly LoadVideos: boolean;
      readonly Dim: { readonly Normal: number };
      readonly Parallax: { readonly Enabled: boolean };
      readonly Blur: { readonly Enabled: boolean; readonly Values: { readonly Normal: number } };
    };
  };
  readonly Gameplay: {
    readonly Score: TogglePatch;
    readonly HpBar: TogglePatch;
    readonly ComboCounter: TogglePatch;
    readonly HitErrorMeter: TogglePatch;
    readonly PPCounter: TogglePatch;
    readonly HitCounter: TogglePatch;
    readonly StrainGraph: TogglePatch;
    readonly KeyOverlay: TogglePatch;
    readonly ScoreBoard: TogglePatch;
    readonly Mods: TogglePatch;
    readonly ShowResultsScreen: boolean;
  };
  readonly Objects: {
    readonly DrawApproachCircles: boolean;
    readonly DrawComboNumbers: boolean;
    readonly Sliders: {
      readonly DrawEndCircles: boolean;
      readonly DrawSliderFollowCircle: boolean;
      readonly DrawScorePoints: boolean;
    };
  };
}

export const DEFAULT_RENDER_OPTIONS: Readonly<RenderOptions> = Object.freeze({
  resolution: '1080p',
  skin: DEFAULT_SKIN,
  useSkinCursor: false,
  speedProfile: appConfig.speedProfiles.default,
  battleView: 'split',
  skipIntro: true,
  masterVolume: 50,
  musicVolume: 50,
  sampleVolume: 50,
  backgroundDim: 30,
  backgroundBlur: 0,
  playfieldScale: 100,
  loadVideos: true,
  loadStoryboards: true,
  backgroundParallax: true,
  bloom: true,
  cursorSize: 12,
  cursorTrailStyle: 1,
  cursorRainbow: false,
  cursorGlow: true,
  cursorRipples: false,
  cursorSmoke: true,
  useSkinColors: true,
  useBeatmapColors: true,
  showScore: true,
  showHpBar: true,
  showComboCounter: true,
  showHitErrorMeter: true,
  showPpCounter: true,
  showHitCounter: true,
  showStrainGraph: true,
  showKeyOverlay: true,
  showScoreboard: true,
  showMods: true,
  showResultsScreen: true,
  endAsThumbnail: true,
  showApproachCircles: true,
  showComboNumbers: true,
  showSliderEndCircles: true,
  showSliderFollowCircle: true,
  showSliderScorePoints: true,
  plugins: Object.freeze({}),
});

const BOOLEAN_OPTIONS = [
  'skipIntro', 'loadVideos', 'loadStoryboards', 'backgroundParallax', 'bloom',
  'cursorRainbow', 'cursorGlow', 'cursorRipples', 'cursorSmoke',
  'useSkinColors', 'useBeatmapColors', 'useSkinCursor', 'showScore', 'showHpBar', 'showComboCounter',
  'showHitErrorMeter', 'showPpCounter', 'showHitCounter', 'showStrainGraph',
  'showKeyOverlay', 'showScoreboard', 'showMods', 'showResultsScreen', 'endAsThumbnail',
  'showApproachCircles', 'showComboNumbers', 'showSliderEndCircles',
  'showSliderFollowCircle', 'showSliderScorePoints',
] as const;
const NUMERIC_OPTIONS = [
  'masterVolume', 'musicVolume', 'sampleVolume', 'backgroundDim',
  'backgroundBlur', 'playfieldScale', 'cursorSize', 'cursorTrailStyle',
] as const;
const STRING_OPTIONS = ['resolution', 'skin', 'speedProfile', 'battleView'] as const;
const ALLOWED_OPTIONS = new Set<keyof RenderOptions>([
  ...NUMERIC_OPTIONS, ...BOOLEAN_OPTIONS, ...STRING_OPTIONS, 'plugins',
]);
/** `options` with some of them changed. Settings of a plugin that are not in `changes` stay as they are too. */
export function mergeOptions(options: Readonly<RenderOptions>, changes: object): object {
  const { plugins } = changes as { plugins?: unknown };
  if (plugins === null || typeof plugins !== 'object' || Array.isArray(plugins)) return { ...options, ...changes };
  const merged = Object.fromEntries(Object.entries(plugins).map(([id, values]) =>
    [id, values !== null && typeof values === 'object' && !Array.isArray(values) ? { ...options.plugins[id], ...values } : values]));
  return { ...options, ...changes, plugins: { ...options.plugins, ...merged } };
}

const MAX_PLUGINS = 20;
const MAX_PLUGIN_OPTIONS = 21;
const PLUGIN_OPTION_KEY = /^[A-Za-z][A-Za-z0-9]{0,31}$/;

export function parseRenderOptions(value: string | undefined): Readonly<RenderOptions> {
  if (value === undefined || value === '') return DEFAULT_RENDER_OPTIONS;
  let input: unknown;
  try { input = JSON.parse(value); } catch { throw invalidOptions('Render options must be valid JSON.'); }
  if (!isObject(input)) throw invalidOptions('Render options must be a JSON object.');
  assertAllowedOptions(input);
  const options: RenderOptions = {
    ...DEFAULT_RENDER_OPTIONS,
    resolution: resolutionOption(input),
    skin: skinOption(input),
    speedProfile: speedProfileOption(input),
    battleView: battleViewOption(input),
    masterVolume: boundedInteger(input, 'masterVolume', { min: 0, max: 100 }),
    musicVolume: boundedInteger(input, 'musicVolume', { min: 0, max: 100 }),
    sampleVolume: boundedInteger(input, 'sampleVolume', { min: 0, max: 100 }),
    backgroundDim: boundedInteger(input, 'backgroundDim', { min: 0, max: 100 }),
    backgroundBlur: boundedInteger(input, 'backgroundBlur', { min: 0, max: 100 }),
    playfieldScale: boundedInteger(input, 'playfieldScale', { min: 80, max: 120 }),
    cursorSize: boundedInteger(input, 'cursorSize', { min: 6, max: 24 }),
    cursorTrailStyle: boundedInteger(input, 'cursorTrailStyle', { min: 1, max: 4 }),
    skipIntro: booleanOption(input, 'skipIntro'),
    loadVideos: booleanOption(input, 'loadVideos'),
    loadStoryboards: booleanOption(input, 'loadStoryboards'),
    backgroundParallax: booleanOption(input, 'backgroundParallax'),
    bloom: booleanOption(input, 'bloom'),
    cursorRainbow: booleanOption(input, 'cursorRainbow'),
    cursorGlow: booleanOption(input, 'cursorGlow'),
    cursorRipples: booleanOption(input, 'cursorRipples'),
    cursorSmoke: booleanOption(input, 'cursorSmoke'),
    useSkinColors: booleanOption(input, 'useSkinColors'),
    useBeatmapColors: booleanOption(input, 'useBeatmapColors'),
    useSkinCursor: booleanOption(input, 'useSkinCursor'),
    showScore: booleanOption(input, 'showScore'),
    showHpBar: booleanOption(input, 'showHpBar'),
    showComboCounter: booleanOption(input, 'showComboCounter'),
    showHitErrorMeter: booleanOption(input, 'showHitErrorMeter'),
    showPpCounter: booleanOption(input, 'showPpCounter'),
    showHitCounter: booleanOption(input, 'showHitCounter'),
    showStrainGraph: booleanOption(input, 'showStrainGraph'),
    showKeyOverlay: booleanOption(input, 'showKeyOverlay'),
    showScoreboard: booleanOption(input, 'showScoreboard'),
    showMods: booleanOption(input, 'showMods'),
    showResultsScreen: booleanOption(input, 'showResultsScreen'),
    endAsThumbnail: booleanOption(input, 'endAsThumbnail'),
    showApproachCircles: booleanOption(input, 'showApproachCircles'),
    showComboNumbers: booleanOption(input, 'showComboNumbers'),
    showSliderEndCircles: booleanOption(input, 'showSliderEndCircles'),
    showSliderFollowCircle: booleanOption(input, 'showSliderFollowCircle'),
    showSliderScorePoints: booleanOption(input, 'showSliderScorePoints'),
    plugins: pluginsOption(input),
  };
  return Object.freeze(options);
}

/** `encoder` is the job's encoder (renders.encoder); unknown values get no encoder block. */
export function buildDanserPatch(options: Readonly<RenderOptions>, encoder: string): DanserPatch {
  return {
    Recording: buildRecordingPatch(options, encoder),
    Audio: buildAudioPatch(options),
    Skin: {
      CurrentSkin: options.skin,
      UseColorsFromSkin: options.useSkinColors,
      UseBeatmapColors: options.useBeatmapColors,
      Cursor: { UseSkinCursor: options.useSkinCursor },
    },
    Cursor: buildCursorPatch(options),
    Playfield: buildPlayfieldPatch(options),
    Gameplay: buildGameplayPatch(options),
    Objects: buildObjectsPatch(options),
  };
}

function buildRecordingPatch(options: Readonly<RenderOptions>, encoder: string): DanserPatch['Recording'] {
  const dimensions = RESOLUTION_DIMENSIONS[options.resolution];
  const frame = { FrameWidth: dimensions.width, FrameHeight: dimensions.height };
  if (!isSupportedEncoder(encoder)) return frame;
  return { ...frame, [encoder]: buildEncoderPatch(encoder, options.speedProfile) };
}

export function buildEncoderPatch(encoder: VideoEncoder, profile: SpeedProfile): EncoderPatch {
  const { speedProfiles } = appConfig;
  const family = speedProfiles.families[encoderFamily(encoder)];
  const setting = family[profile];
  const quality = setting.quality + (isHevcEncoder(encoder) ? speedProfiles.hevcQualityOffset : 0);
  return { RateControl: family.rateControl, [family.qualityKey]: quality, Preset: setting.preset };
}

/** Bloom as rendered: profiles listed in speedProfiles.disableBloom override the bloom option. */
export function effectiveBloom(options: Readonly<RenderOptions>): boolean {
  return options.bloom && !appConfig.speedProfiles.disableBloom.includes(options.speedProfile);
}

function buildAudioPatch(options: Readonly<RenderOptions>): DanserPatch['Audio'] {
  return {
    GeneralVolume: options.masterVolume / 100,
    MusicVolume: options.musicVolume / 100,
    SampleVolume: options.sampleVolume / 100,
  };
}

function buildCursorPatch(options: Readonly<RenderOptions>): DanserPatch['Cursor'] {
  return {
    CursorSize: options.cursorSize,
    TrailStyle: options.cursorTrailStyle,
    Colors: { EnableRainbow: options.cursorRainbow },
    EnableTrailGlow: options.cursorGlow,
    CursorRipples: options.cursorRipples,
    SmokeEnabled: options.cursorSmoke,
  };
}

function buildPlayfieldPatch(options: Readonly<RenderOptions>): DanserPatch['Playfield'] {
  return {
    Scale: options.playfieldScale / 100,
    Bloom: { Enabled: effectiveBloom(options) },
    Background: {
      LoadStoryboards: options.loadStoryboards,
      LoadVideos: options.loadVideos,
      Dim: { Normal: options.backgroundDim / 100 },
      Parallax: { Enabled: options.backgroundParallax },
      Blur: { Enabled: options.backgroundBlur > 0, Values: { Normal: options.backgroundBlur / 100 } },
    },
  };
}

function buildGameplayPatch(options: Readonly<RenderOptions>): DanserPatch['Gameplay'] {
  return {
    Score: { Show: options.showScore },
    HpBar: { Show: options.showHpBar },
    ComboCounter: { Show: options.showComboCounter },
    HitErrorMeter: { Show: options.showHitErrorMeter },
    PPCounter: { Show: options.showPpCounter },
    HitCounter: { Show: options.showHitCounter },
    StrainGraph: { Show: options.showStrainGraph },
    KeyOverlay: { Show: options.showKeyOverlay },
    ScoreBoard: { Show: options.showScoreboard },
    Mods: { Show: options.showMods },
    ShowResultsScreen: options.showResultsScreen,
  };
}

function buildObjectsPatch(options: Readonly<RenderOptions>): DanserPatch['Objects'] {
  return {
    DrawApproachCircles: options.showApproachCircles,
    DrawComboNumbers: options.showComboNumbers,
    Sliders: {
      DrawEndCircles: options.showSliderEndCircles,
      DrawSliderFollowCircle: options.showSliderFollowCircle,
      DrawScorePoints: options.showSliderScorePoints,
    },
  };
}

function assertAllowedOptions(input: Record<string, unknown>): void {
  for (const key of Object.keys(input)) {
    if (!ALLOWED_OPTIONS.has(key as keyof RenderOptions)) throw invalidOptions(`Unsupported render option: ${key}.`);
  }
}

function boundedInteger(
  input: Record<string, unknown>,
  key: typeof NUMERIC_OPTIONS[number],
  bounds: { readonly min: number; readonly max: number },
): number {
  const value = input[key] ?? DEFAULT_RENDER_OPTIONS[key];
  if (!Number.isInteger(value) || (value as number) < bounds.min || (value as number) > bounds.max) {
    throw invalidOptions(`${key} must be an integer from ${bounds.min} to ${bounds.max}.`);
  }
  return value as number;
}

function booleanOption(input: Record<string, unknown>, key: typeof BOOLEAN_OPTIONS[number]): boolean {
  const value = input[key] ?? DEFAULT_RENDER_OPTIONS[key];
  if (typeof value !== 'boolean') throw invalidOptions(`${key} must be true or false.`);
  return value;
}

function resolutionOption(input: Record<string, unknown>): RenderResolution {
  const value = input.resolution ?? DEFAULT_RENDER_OPTIONS.resolution;
  if (typeof value !== 'string' || !Object.hasOwn(RESOLUTION_DIMENSIONS, value)) {
    throw invalidOptions(`resolution must be one of ${Object.keys(RESOLUTION_DIMENSIONS).join(', ')}.`);
  }
  return value as RenderResolution;
}

function skinOption(input: Record<string, unknown>): string {
  const value = input.skin ?? DEFAULT_RENDER_OPTIONS.skin;
  if (!isValidSkinName(value, appConfig.skins.maxNameLength)) throw invalidOptions('skin must be the name of an installed skin.');
  return value;
}

function speedProfileOption(input: Record<string, unknown>): SpeedProfile {
  const value = input.speedProfile ?? DEFAULT_RENDER_OPTIONS.speedProfile;
  if (!(SPEED_PROFILES as readonly unknown[]).includes(value)) {
    throw invalidOptions(`speedProfile must be one of ${SPEED_PROFILES.join(', ')}.`);
  }
  return value as SpeedProfile;
}

function battleViewOption(input: Record<string, unknown>): BattleView {
  const value = input.battleView ?? DEFAULT_RENDER_OPTIONS.battleView;
  if (!(BATTLE_VIEWS as readonly unknown[]).includes(value)) throw invalidOptions(`battleView must be one of ${BATTLE_VIEWS.join(', ')}.`);
  return value as BattleView;
}

function pluginsOption(input: Record<string, unknown>): RenderOptions['plugins'] {
  const value = input.plugins ?? {};
  if (!isObject(value) || Object.keys(value).length > MAX_PLUGINS) throw invalidOptions('plugins must be an object of plugin options.');
  const out: Record<string, Readonly<Record<string, OptionValue>>> = {};
  for (const [id, options] of Object.entries(value)) {
    if (!PLUGIN_ID_PATTERN.test(id) || !isObject(options) || Object.keys(options).length > MAX_PLUGIN_OPTIONS) {
      throw invalidOptions(`plugins.${id} is invalid.`);
    }
    for (const [key, option] of Object.entries(options)) {
      const ok = typeof option === 'boolean' || (typeof option === 'number' && Number.isFinite(option))
        || (typeof option === 'string' && option.length <= 64);
      if (!PLUGIN_OPTION_KEY.test(key) || !ok) throw invalidOptions(`plugins.${id}.${key} is invalid.`);
    }
    out[id] = Object.freeze({ ...(options as Record<string, OptionValue>) });
  }
  return Object.freeze(out);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalidOptions(message: string): AppError {
  return new AppError('INVALID_OPTIONS', message, 400);
}
