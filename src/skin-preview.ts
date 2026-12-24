/** What the page needs to draw hit circles the way an installed skin does: its pictures and skin.ini colours. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { hexColor, readColors, readPairs, readSections } from './beatmap-scene.js';
import { findInside } from './image-file.js';

const DIGIT_COUNT = 10;
const DIGIT = /^default-(\d)$/;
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
});
export const SKIN_ELEMENTS: readonly string[] = Object.freeze([
  ...Object.keys(ELEMENT_FILES), ...Array.from({ length: DIGIT_COUNT }, (_, digit) => `default-${digit}`),
]);

export interface SkinPreview {
  /** Combo colours of skin.ini; empty when it sets none. */
  colors: string[];
  sliderBorder: string | null;
  sliderTrack: string | null;
  /** How many pixels the digits of a combo number overlap. */
  overlap: number;
  /** Pictures this skin brings, with their pixel density (2 for @2x files). The rest comes from the built-in look. */
  elements: Record<string, 1 | 2>;
}

interface SkinIni { preview: Omit<SkinPreview, 'elements'>; digitPrefix: string }

export function parseSkinIni(text: string): SkinIni {
  const sections = readSections(text);
  const colorLines = sections.Colours ?? sections.Colors ?? [];
  const colors = readPairs(colorLines);
  const fonts = readPairs(sections.Fonts);
  const color = (key: string): string | null => {
    const channels = /^(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(colors.get(key) ?? '');
    return channels ? hexColor(channels.slice(1, 4).map(Number)) : null;
  };
  const overlap = Number.parseInt(fonts.get('HitCircleOverlap') ?? '', 10);
  return {
    preview: {
      colors: readColors(colorLines), sliderBorder: color('SliderBorder'), sliderTrack: color('SliderTrackOverride'),
      overlap: Number.isFinite(overlap) ? overlap : -2,
    },
    digitPrefix: fonts.get('HitCirclePrefix')?.split('//')[0].trim() || 'default',
  };
}

/** `skinDir` must be the folder of an installed skin. */
export async function readSkinPreview(skinDir: string): Promise<SkinPreview> {
  const { preview, digitPrefix } = await readIni(skinDir);
  const found = await Promise.all(SKIN_ELEMENTS.map(async (element) => [element, await findElement(skinDir, element, digitPrefix)] as const));
  return { ...preview, elements: Object.fromEntries(found.flatMap(([element, file]) => (file ? [[element, file.density]] : []))) };
}

/** Path of one element's picture, or null. Only names in SKIN_ELEMENTS are looked up. */
export async function skinElementFile(skinDir: string, element: string): Promise<string | null> {
  if (!SKIN_ELEMENTS.includes(element)) return null;
  return (await findElement(skinDir, element, (await readIni(skinDir)).digitPrefix))?.file ?? null;
}

async function readIni(skinDir: string): Promise<SkinIni> {
  const file = await findInside(skinDir, 'skin.ini');
  return parseSkinIni(file ? await readFile(file, 'utf8').catch(() => '') : '');
}

async function findElement(skinDir: string, element: string, digitPrefix: string): Promise<{ file: string; density: 1 | 2 } | null> {
  const digit = DIGIT.exec(element)?.[1];
  for (const name of digit === undefined ? ELEMENT_FILES[element] : [`${digitPrefix}-${digit}`]) {
    for (const density of [2, 1] as const) {
      const file = await findInside(skinDir, `${name}${density === 2 ? '@2x' : ''}.png`);
      if (file && path.extname(file).toLowerCase() === '.png') return { file, density };
    }
  }
  return null;
}
