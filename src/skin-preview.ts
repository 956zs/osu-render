/** What the page needs to play a few circles the way an installed skin does: its pictures, sounds and skin.ini colours. */
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { appConfig } from './app-config.js';
import { hexColor, readColors, readPairs, readSections } from './beatmap-scene.js';
import { findInside } from './image-file.js';
import { soundType, type SoundFile } from './sound-file.js';

const DIGIT_COUNT = 10;
const DIGIT = /^(default|combo)-(\d|x)$/;
const PNG_ONLY = ['.png'] as const;
/** osu! takes the picture of the main menu in either format; it is the only one that need not be a PNG. */
const BACKGROUND_TYPES = ['.png', '.jpg', '.jpeg'] as const;
/** File names per element, first match wins. Animated elements keep their first frame. */
const ELEMENT_FILES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  hitcircle: ['hitcircle'],
  hitcircleoverlay: ['hitcircleoverlay', 'hitcircleoverlay-0'],
  approachcircle: ['approachcircle'],
  sliderb: ['sliderb', 'sliderb0'],
  sliderfollowcircle: ['sliderfollowcircle', 'sliderfollowcircle-0'],
  sliderscorepoint: ['sliderscorepoint'],
  reversearrow: ['reversearrow'],
  cursor: ['cursor'],
  cursormiddle: ['cursormiddle'],
  cursortrail: ['cursortrail'],
  // An animation comes before the single picture, as in osu!.
  hit300: ['hit300-0', 'hit300'],
  hit100: ['hit100-0', 'hit100'],
  hit50: ['hit50-0', 'hit50'],
  hit0: ['hit0-0', 'hit0'],
  background: ['menu-background'],
});
/** Sounds per name, first match wins. */
const SOUND_FILES: Readonly<Record<string, readonly string[]>> = Object.freeze({
  hit: ['normal-hitnormal', 'soft-hitnormal', 'drum-hitnormal'],
  finish: ['normal-hitfinish', 'soft-hitfinish', 'drum-hitfinish'],
  break: ['combobreak'],
});
const SOUND_TYPES = ['.wav', '.ogg', '.mp3'] as const;
export const SKIN_ELEMENTS: readonly string[] = Object.freeze([
  ...Object.keys(ELEMENT_FILES), ...Array.from({ length: DIGIT_COUNT }, (_, digit) => `default-${digit}`),
  ...Array.from({ length: DIGIT_COUNT }, (_, digit) => `combo-${digit}`), 'combo-x',
]);
export const SKIN_SOUNDS: readonly string[] = Object.freeze(Object.keys(SOUND_FILES));

export interface SkinPreview {
  /** Combo colours of skin.ini; empty when it sets none. */
  colors: string[];
  sliderBorder: string | null;
  sliderTrack: string | null;
  /** How many pixels the digits of a combo number overlap. */
  overlap: number;
  /** The same for the digits of the combo counter. */
  comboOverlap: number;
  /** Pictures this skin brings, with their pixel density (2 for @2x files). The rest comes from the built-in look. */
  elements: Record<string, 1 | 2>;
  /** Sounds this skin brings, of SKIN_SOUNDS. */
  sounds: string[];
}

interface SkinIni { preview: Omit<SkinPreview, 'elements' | 'sounds'>; digitPrefix: string; comboPrefix: string }

export function parseSkinIni(text: string): SkinIni {
  const sections = readSections(text);
  const colorLines = sections.Colours ?? sections.Colors ?? [];
  const colors = readPairs(colorLines);
  const fonts = readPairs(sections.Fonts);
  const color = (key: string): string | null => {
    const channels = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(colors.get(key) ?? '');
    return channels ? hexColor(channels.slice(1, 4).map(Number)) : null;
  };
  const whole = (key: string, otherwise: number): number => {
    const value = Number.parseInt(fonts.get(key) ?? '', 10);
    return Number.isFinite(value) ? value : otherwise;
  };
  const prefix = (key: string, otherwise: string): string => fonts.get(key)?.split('//')[0].trim() || otherwise;
  return {
    preview: {
      colors: readColors(colorLines), sliderBorder: color('SliderBorder'), sliderTrack: color('SliderTrackOverride'),
      overlap: whole('HitCircleOverlap', -2), comboOverlap: whole('ComboOverlap', 0),
    },
    digitPrefix: prefix('HitCirclePrefix', 'default'), comboPrefix: prefix('ComboPrefix', 'score'),
  };
}

/** `skinDir` must be the folder of an installed skin. A skin.ini larger than `maxIniBytes` counts as missing. */
export async function readSkinPreview(skinDir: string, maxIniBytes = appConfig.skins.maxIniBytes): Promise<SkinPreview> {
  const ini = await readIni(skinDir, maxIniBytes);
  const [found, sounds] = await Promise.all([
    Promise.all(SKIN_ELEMENTS.map(async (element) => [element, await findElement(skinDir, element, ini)] as const)),
    Promise.all(SKIN_SOUNDS.map(async (sound) => ((await findSound(skinDir, sound)) ? [sound] : []))),
  ]);
  return { ...ini.preview, elements: Object.fromEntries(found.flatMap(([element, file]) => (file ? [[element, file.density]] : []))), sounds: sounds.flat() };
}

/** Path of one element's picture, or null. Only names in SKIN_ELEMENTS are looked up. */
export async function skinElementFile(skinDir: string, element: string, maxIniBytes = appConfig.skins.maxIniBytes): Promise<string | null> {
  if (!SKIN_ELEMENTS.includes(element)) return null;
  return (await findElement(skinDir, element, await readIni(skinDir, maxIniBytes)))?.file ?? null;
}

/** One of SKIN_SOUNDS, or null when the skin has none, it is larger than `maxBytes`, or its content is no sound. */
export async function readSkinSound(skinDir: string, sound: string, maxBytes: number): Promise<SoundFile | null> {
  if (!SKIN_SOUNDS.includes(sound)) return null;
  const file = await findSound(skinDir, sound);
  if (!file || (await stat(file)).size > maxBytes) return null;
  const body = await readFile(file);
  const type = soundType(body);
  return type ? { type, body } : null;
}

async function findSound(skinDir: string, sound: string): Promise<string | null> {
  for (const name of SOUND_FILES[sound]) {
    for (const type of SOUND_TYPES) {
      const file = await findInside(skinDir, `${name}${type}`);
      if (file) return file;
    }
  }
  return null;
}

async function readIni(skinDir: string, maxBytes: number): Promise<SkinIni> {
  const file = await findInside(skinDir, 'skin.ini');
  const fits = file !== null && await stat(file).then(({ size }) => size <= maxBytes, () => false);
  return parseSkinIni(fits ? await readFile(file, 'utf8').catch(() => '') : '');
}

async function findElement(skinDir: string, element: string, { digitPrefix, comboPrefix }: SkinIni): Promise<{ file: string; density: 1 | 2 } | null> {
  const [, font, sign] = DIGIT.exec(element) ?? [];
  const names = font === undefined ? ELEMENT_FILES[element] : [`${font === 'default' ? digitPrefix : comboPrefix}-${sign}`];
  for (const name of names) {
    for (const density of [2, 1] as const) {
      for (const type of element === 'background' ? BACKGROUND_TYPES : PNG_ONLY) {
        const file = await findInside(skinDir, `${name}${density === 2 ? '@2x' : ''}${type}`);
        if (file && path.extname(file).toLowerCase() === type) return { file, density };
      }
    }
  }
  return null;
}
