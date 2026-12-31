/**
 * Reads what the page needs to draw a beatmap (circles, sliders, spinners, combo colours and the background's file
 * name) out of a .osu file. Pure: text in, plain data out. A drawing aid, not a gameplay simulation.
 */
import { modsRate, preemptMs, withMods } from './danser-timeline.js';
import type { ModSettings } from './replay.js';

export const PLAYFIELD_WIDTH = 512;
export const PLAYFIELD_HEIGHT = 384;

/** Distance between two points of a drawn slider, in osu! pixels. */
const PATH_STEP = 8;
/** A normal slider needs far fewer; art maps have sliders with absurd lengths. */
const PATH_POINTS_MAX = 160;
const CURVE_STEPS_MAX = 64;
/** Bezier pieces with more control points than this are drawn through the points instead. */
const BEZIER_POINTS_MAX = 64;
const CONTROL_POINTS_MAX = 2000;
const TICKS_MAX = 32;
const SLIDES_MAX = 100;
const DEFAULT_BEAT_MS = 1000;
const NAME_MAX = 200;

export type SceneKind = 'circle' | 'slider' | 'spinner';

export interface SceneObject {
  kind: SceneKind;
  /** Song time of the start and the end, ms. */
  t: number;
  end: number;
  x: number;
  y: number;
  /** Combo index (choose the colour with it) and the number inside the combo. */
  combo: number;
  number: number;
  /** Sliders: x, y, x, y… along the body, how often it is travelled, and the ticks as shares of the way. */
  path?: number[];
  slides?: number;
  ticks?: number[];
}

export interface BeatmapScene {
  /** Circle radius (osu! pixels) and approach time (song ms) with the replay's mods. */
  radius: number;
  preempt: number;
  rate: number;
  /** The map's own combo colours as #rrggbb; empty when it has none. */
  colors: string[];
  objects: SceneObject[];
  /** Objects past the limit were left out. */
  truncated: boolean;
}

interface Point { x: number; y: number }
interface TimingPoint { time: number; beatMs: number; velocity: number }

interface Sections { [name: string]: string[] }

export function parseBeatmapScene(text: string, mods: string, maxObjects: number, modSettings: ModSettings | null = null): BeatmapScene {
  const sections = readSections(text);
  const difficulty = readPairs(sections.Difficulty);
  const setting = (key: string, fallback: number): number => {
    const value = Number(difficulty.get(key));
    return difficulty.has(key) && Number.isFinite(value) ? value : fallback;
  };
  const overall = clamp(setting('OverallDifficulty', 5), 0, 10);
  const timing = readTiming(sections.TimingPoints ?? []);
  const lines = sections.HitObjects ?? [];
  const objects: SceneObject[] = [];
  let combo = -1;
  let number = 0;
  let afterSpinner = true;
  for (const line of lines) {
    if (objects.length >= maxObjects) break;
    const fields = line.split(',');
    const [x, rawY, t, type] = fields.slice(0, 4).map(Number);
    if (![x, rawY, t, type].every(Number.isFinite)) continue;
    const y = mods.includes('HR') ? PLAYFIELD_HEIGHT - rawY : rawY;
    const spinner = (type & 8) !== 0;
    if ((type & 4) !== 0 || afterSpinner || combo < 0) {
      combo += 1 + ((type >> 4) & 7);
      number = 0;
    }
    afterSpinner = spinner;
    number += 1;
    const base = { t: Math.round(t), x: Math.round(x), y: Math.round(y), combo, number };
    if (spinner) {
      const end = Number(fields[5]);
      objects.push({ kind: 'spinner', ...base, end: Number.isFinite(end) ? Math.max(base.t, Math.round(end)) : base.t });
    } else if ((type & 2) !== 0) {
      objects.push(slider(fields, base, { x, y: rawY }, timingAt(timing, t), {
        multiplier: clamp(setting('SliderMultiplier', 1.4), 0.4, 3.6), tickRate: clamp(setting('SliderTickRate', 1), 0.5, 8),
        flip: mods.includes('HR'),
      }));
    } else objects.push({ kind: 'circle', ...base, end: base.t });
  }
  return {
    radius: circleRadius(clamp(setting('CircleSize', 5), 0, 10), mods, modSettings?.circleSize),
    preempt: preemptMs(clamp(setting('ApproachRate', overall), 0, 10), mods, modSettings?.approachRate),
    rate: modSettings?.rate ?? modsRate(mods),
    colors: readColors(sections.Colours ?? sections.Colors ?? []),
    objects, truncated: objects.length >= maxObjects && lines.length > maxObjects,
  };
}

/** What the map calls itself. In a pack every difficulty is a song of its own, and osu!'s API only knows the pack. */
export function songNames(text: string): { title?: string; artist?: string } {
  const pairs = readPairs(readSections(text).Metadata);
  const [title, artist] = ['Title', 'Artist'].map((key) => pairs.get(key)?.slice(0, NAME_MAX));
  return { ...(title ? { title } : {}), ...(artist ? { artist } : {}) };
}

/** File name of the background picture as the map writes it, or null. */
export function backgroundName(text: string): string | null {
  for (const line of readSections(text).Events ?? []) {
    const match = /^(?:0|Background)\s*,\s*-?\d+\s*,\s*(?:"([^"]+)"|([^,]+))/i.exec(line);
    const name = (match?.[1] ?? match?.[2])?.trim();
    if (name) return name;
  }
  return null;
}

/** Circle radius in osu! pixels: CS with HR (×1.3) or EZ. */
export function circleRadius(circleSize: number, mods: string, own?: number | null): number {
  return Math.round((54.4 - 4.48 * withMods(circleSize, mods, 1.3, own)) * 100) / 100;
}

/** `rgb` triples of a [Colours] section, Combo1 first, as #rrggbb. */
export function readColors(lines: readonly string[]): string[] {
  const colors: Array<[number, string]> = [];
  for (const line of lines) {
    const match = /^Combo(\d)\s*:\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})/.exec(line);
    if (match) colors.push([Number(match[1]), hexColor(match.slice(2, 5).map(Number))]);
  }
  return colors.sort(([left], [right]) => left - right).map(([, color]) => color);
}

export function hexColor(channels: readonly number[]): string {
  return `#${channels.slice(0, 3).map((value) => clamp(Math.round(value), 0, 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Lines of every [Section], trimmed, without comments and blank lines. */
export function readSections(text: string): Sections {
  const sections: Sections = Object.create(null) as Sections;
  let current: string[] | undefined;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('//')) continue;
    const header = /^\[(\w+)\]$/.exec(line);
    if (header) current = sections[header[1]] ??= [];
    else current?.push(line);
  }
  return sections;
}

export function readPairs(lines: readonly string[] = []): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const line of lines) {
    const separator = line.indexOf(':');
    if (separator > 0) pairs.set(line.slice(0, separator).trim(), line.slice(separator + 1).trim());
  }
  return pairs;
}

function readTiming(lines: readonly string[]): TimingPoint[] {
  const points: TimingPoint[] = [];
  let beatMs = DEFAULT_BEAT_MS;
  for (const line of lines) {
    const [time, length] = line.split(',', 2).map(Number);
    if (!Number.isFinite(time) || !Number.isFinite(length) || length === 0) continue;
    // A negative length changes the slider speed only: -50 is twice as fast.
    if (length > 0) beatMs = clamp(length, 6, 60_000);
    points.push({ time, beatMs, velocity: length < 0 ? clamp(-100 / length, 0.1, 10) : 1 });
  }
  return points.sort((left, right) => left.time - right.time);
}

/** The point in force at `time`; the first one also covers everything before it. */
function timingAt(points: readonly TimingPoint[], time: number): TimingPoint {
  let low = 0;
  let high = points.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (points[middle].time <= time) low = middle + 1; else high = middle;
  }
  return points[Math.max(0, low - 1)] ?? { time: 0, beatMs: DEFAULT_BEAT_MS, velocity: 1 };
}

function slider(fields: string[], base: Omit<SceneObject, 'kind' | 'end'>, start: Point, timing: TimingPoint,
  options: { multiplier: number; tickRate: number; flip: boolean }): SceneObject {
  const [type, ...anchors] = (fields[5] ?? '').split('|');
  const points = [start, ...anchors.slice(0, CONTROL_POINTS_MAX).map((anchor) => {
    const [x, y] = anchor.split(':', 2).map(Number);
    return { x, y };
  }).filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))];
  const slides = clamp(Math.round(Number(fields[6])) || 1, 1, SLIDES_MAX);
  const declared = Number(fields[7]);
  const curve = flatten(type, points);
  const length = Number.isFinite(declared) && declared > 0 ? declared : lengthOf(curve);
  const speed = 100 * options.multiplier * timing.velocity / timing.beatMs; // osu! pixels per ms
  const tickEvery = 100 * options.multiplier * timing.velocity / options.tickRate;
  const ticks: number[] = [];
  for (let at = tickEvery; at < length - tickEvery / 8 && ticks.length < TICKS_MAX; at += tickEvery) {
    ticks.push(Math.round(at / length * 1000) / 1000);
  }
  return {
    kind: 'slider', ...base, end: Math.round(base.t + length * slides / speed),
    path: sample(curve, length).flatMap(({ x, y }) => [Math.round(x), Math.round(options.flip ? PLAYFIELD_HEIGHT - y : y)]),
    slides, ticks,
  };
}

/** The curve as a chain of short lines. L line, P circle through three points, B Bezier (default), C Catmull. */
function flatten(type: string, points: Point[]): Point[] {
  if (points.length < 2) return [points[0], points[0]];
  if (type === 'L') return points;
  if (type === 'P' && points.length === 3) {
    const arc = circleArc(points[0], points[1], points[2]);
    if (arc) return arc;
  }
  if (type === 'C') return catmull(points);
  const curve: Point[] = [points[0]];
  // A repeated point ends one Bezier piece and starts the next.
  let from = 0;
  for (let index = 1; index <= points.length; index += 1) {
    const corner = index === points.length || (points[index].x === points[index - 1].x && points[index].y === points[index - 1].y);
    if (!corner) continue;
    curve.push(...bezier(points.slice(from, index)));
    from = index;
  }
  // All points in one place leave a single one; a line needs two.
  return curve.length > 1 ? curve : [points[0], points[0]];
}

function bezier(points: Point[]): Point[] {
  if (points.length < 3 || points.length > BEZIER_POINTS_MAX) return points.slice(1);
  const steps = clamp(Math.ceil(lengthOf(points) / PATH_STEP), 2, CURVE_STEPS_MAX);
  return Array.from({ length: steps }, (_, step) => {
    const t = (step + 1) / steps;
    const work = points.map((point) => ({ ...point }));
    for (let size = work.length - 1; size > 0; size -= 1) {
      for (let index = 0; index < size; index += 1) {
        work[index].x += (work[index + 1].x - work[index].x) * t;
        work[index].y += (work[index + 1].y - work[index].y) * t;
      }
    }
    return work[0];
  });
}

function catmull(points: Point[]): Point[] {
  const curve: Point[] = [points[0]];
  for (let index = 0; index < points.length - 1; index += 1) {
    const [before, a, b] = [points[Math.max(0, index - 1)], points[index], points[index + 1]];
    const after = points[index + 2] ?? { x: 2 * b.x - a.x, y: 2 * b.y - a.y };
    const steps = clamp(Math.ceil(distance(a, b) / PATH_STEP), 1, CURVE_STEPS_MAX);
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const axis = (p0: number, p1: number, p2: number, p3: number): number =>
        0.5 * (2 * p1 + (p2 - p0) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t ** 2 + (3 * p1 - p0 - 3 * p2 + p3) * t ** 3);
      curve.push({ x: axis(before.x, a.x, b.x, after.x), y: axis(before.y, a.y, b.y, after.y) });
    }
  }
  return curve;
}

/** Arc from a over b to c; null when the points are (nearly) on one line. */
function circleArc(a: Point, b: Point, c: Point): Point[] | null {
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
  if (Math.abs(d) < 1) return null;
  const square = (point: Point): number => point.x ** 2 + point.y ** 2;
  const center = {
    x: (square(a) * (b.y - c.y) + square(b) * (c.y - a.y) + square(c) * (a.y - b.y)) / d,
    y: (square(a) * (c.x - b.x) + square(b) * (a.x - c.x) + square(c) * (b.x - a.x)) / d,
  };
  const radius = distance(center, a);
  const angle = (point: Point): number => Math.atan2(point.y - center.y, point.x - center.x);
  const start = angle(a);
  const turn = 2 * Math.PI;
  const forward = (value: number): number => ((value - start) % turn + turn) % turn;
  const clockwise = forward(angle(b)) < forward(angle(c));
  const sweep = clockwise ? forward(angle(c)) : forward(angle(c)) - turn;
  const steps = clamp(Math.ceil(Math.abs(sweep) * radius / PATH_STEP), 2, PATH_POINTS_MAX);
  return Array.from({ length: steps + 1 }, (_, step) => {
    const at = start + sweep * step / steps;
    return { x: center.x + radius * Math.cos(at), y: center.y + radius * Math.sin(at) };
  });
}

/** Even points along the curve up to `length`; a curve that is too short goes on in its last direction. */
function sample(curve: Point[], length: number): Point[] {
  const steps = clamp(Math.ceil(length / PATH_STEP), 1, PATH_POINTS_MAX);
  const result: Point[] = [curve[0]];
  let index = 1;
  let walked = 0;
  for (let step = 1; step <= steps; step += 1) {
    const target = length * step / steps;
    let piece = distance(curve[index - 1], curve[index]);
    while (walked + piece < target && index < curve.length - 1) {
      walked += piece;
      index += 1;
      piece = distance(curve[index - 1], curve[index]);
    }
    const [from, to] = [curve[index - 1], curve[index]];
    const share = piece > 0 ? (target - walked) / piece : 0;
    result.push({ x: from.x + (to.x - from.x) * share, y: from.y + (to.y - from.y) * share });
  }
  return result;
}

function lengthOf(points: readonly Point[]): number {
  let total = 0;
  for (let index = 1; index < points.length; index += 1) total += distance(points[index - 1], points[index]);
  return total;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
