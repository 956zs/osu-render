import { MARK_MS } from './practice.js';

// Draws a beatmap with the replay's own cursor, and the strip that holds every object of the song. Plain canvas, no
// text from the server: only numbers, colours and pictures. app.js decides what is shown and when.

const PLAYFIELD_WIDTH = 512;
const PLAYFIELD_HEIGHT = 384;
const TAU = Math.PI * 2;
const HIT_FADE_MS = 200;
const TRAIL_MS = 130;
const TRAIL_POINTS = 18;
/** Distance between the circles of the trail, in cursor radii. */
const TRAIL_SPACING = 0.12;
const FADE_IN_MS = 400;
const APPROACH_SCALE = 3;
const FOLLOW_CIRCLE_SCALE = 1.95;
const CURSOR_SCALE = 0.95;
const BODY_SHADES = 22;
const SKIN_CIRCLE_PX = 128;
/** Skins turn a part off with a picture of one or two pixels. */
const EMPTY_PX = 2;
const SKIN_SCREEN_HEIGHT = 768;
const DIGIT_SCALE = 0.8;
const BLUR_MAX_PX = 40;
// The picture never runs ahead of danser; when it falls this far behind, it cuts to where danser is.
const FOLLOW_MAX_LAG_MS = 9000;
// A cut lands this far behind danser, so that the picture has something to play until the next progress report.
const FOLLOW_CUT_BACK_MS = 3600;
const FOLLOW_MAX_RATE = 2;
/** Time between two pictures: no faster than about 60 a second on a quick screen, and half of that while danser needs the GPU. */
const FRAME_MS = 12;
const SPARE_FRAME_MS = 30;
/** The play on the start and skin pages stands still when nobody has touched the page for this long. */
const IDLE_MS = 60_000;
const FULL_LINES = 1080;
/** Smallest playfield, in screen pixels per osu! pixel: a very low window has no room left between the words. */
const MIN_SCALE = 0.2;
const STRIP_TAIL_MS = 1000;
/** The song as bars: how many objects each part of it has, in the colour of its combo. */
const BAR_WIDTH = 3;
const BAR_STEP = 5;
/** An empty playfield longer than this is a break. */
const BREAK_MS = 900;

const WHITE = '#ffffff';
/** The cursors of a battle, as in its video. */
const BATTLE_COLORS = ['hsl(205 100% 62%)', 'hsl(0 100% 62%)'];
const BLACK = '#000000';
const STRIP_REST = '#34363e';
/** Combo colours darker than this are lightened in the strip: it stands on the dark page, not on a picture. */
const STRIP_LIGHT = 120;
const FOLLOW_CIRCLE = '#ffb224';
// osu!'s own combo colours, for maps and skins that bring none.
const DEFAULT_COLORS = ['#ffc000', '#00ca00', '#127cff', '#f21839'];
export const BUILT_IN_SKIN = Object.freeze({ colors: [], sliderBorder: null, sliderTrack: null, overlap: -2, comboOverlap: 0, elements: {}, sounds: [], images: new Map() });
const MARK_COLORS = { 300: '#66ccff', 100: '#88e85c', 50: '#ffcc4d', 0: '#ff5c6c' };
/** Size of the combo counter in osu!, and the room it keeps to the edge, in skin pixels. */
const COMBO_SCALE = 1.28;

export function mix(from, to, share) {
  const channels = (color) => [1, 3, 5].map((index) => Number.parseInt(color.slice(index, index + 2), 16));
  const [a, b] = [channels(from), channels(to)];
  return `#${a.map((value, index) => Math.round(value + (b[index] - value) * share).toString(16).padStart(2, '0')).join('')}`;
}
export function comboColors(scene, skin, options) {
  if (options.useBeatmapColors !== false && scene?.colors.length) return scene.colors;
  if (options.useSkinColors !== false && skin.colors.length) return skin.colors;
  return DEFAULT_COLORS;
}
/** First and last song time of the video. The real end is only known once the video exists. */
export function songSpan(scene, videoMs = 0) {
  const { timeline, objects } = scene;
  const start = timeline?.startMs ?? (objects[0]?.t ?? 0) - scene.preempt;
  const lastEnd = objects.reduce((latest, object) => Math.max(latest, object.end), start);
  const end = timeline && videoMs > 0 ? songTime(timeline, videoMs) : lastEnd + STRIP_TAIL_MS;
  return { start, end: Math.max(end, start + 1) };
}
/** `#rrggbb` with so much white that its brightness (0 to 255) is at least `least`; other colours stay as they are. */
export function lightened(color, least) {
  if (!/^#[\da-f]{6}$/i.test(color)) return color;
  const parts = [1, 3, 5].map((at) => Number.parseInt(color.slice(at, at + 2), 16));
  const bright = parts[0] * 0.299 + parts[1] * 0.587 + parts[2] * 0.114;
  if (bright >= least) return color;
  const white = (least - bright) / (255 - bright);
  return `#${parts.map((part) => Math.round(part + (255 - part) * white).toString(16).padStart(2, '0')).join('')}`;
}
/** `count` equal parts of the video: how many objects begin in each, and the combo of the last one. What comes after a play that ended early is left out. */
export function stripBars(objects, { start, end }, count) {
  const bars = Array.from({ length: Math.max(1, count) }, () => ({ count: 0, combo: 0 }));
  for (const object of objects) {
    if (object.t < start || object.t > end) continue;
    const bar = bars[Math.min(bars.length - 1, Math.floor((object.t - start) / (end - start) * bars.length))];
    bar.count += 1; bar.combo = object.combo;
  }
  return bars;
}
export function songTime(timeline, videoMs) {
  const running = Math.max(0, videoMs - timeline.prerollMs);
  return timeline.startMs + Math.min(videoMs, timeline.prerollMs) + running * timeline.rate;
}
/** A moment worth showing on its own: inside a slider, with as many objects as possible around it. */
export function bestMoment(scene) {
  const { objects, preempt } = scene;
  if (!objects.length) return 0;
  const [first, last] = [objects[0].t, objects.at(-1).end];
  let best = { time: objects[Math.min(objects.length - 1, 3)].t - preempt / 5, score: -1 };
  for (let index = 0; index < objects.length; index += 1) {
    const object = objects[index];
    if (object.kind !== 'slider' || object.t < first + (last - first) * 0.2 || object.t > first + (last - first) * 0.85) continue;
    const time = object.t + (object.end - object.t) * 0.55;
    let score = Math.min(3, (object.path?.length ?? 0) / 24);
    for (let next = index + 1; next < objects.length && objects[next].t - preempt * 0.75 < time; next += 1) score += next - index <= 4 ? 1 : -1;
    if (score > best.score) best = { time, score };
  }
  return best.time;
}

/** A preview does not wait through breaks: the time at which the next object appears, or `time` when there is no break. */
export function skipBreak({ objects, preempt }, time) {
  const next = objects.find((object) => object.end + HIT_FADE_MS >= time);
  const appears = next ? next.t - preempt : time;
  return appears - time > BREAK_MS ? appears : time;
}

function canvasOf(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.ceil(width)); canvas.height = Math.max(1, Math.ceil(height));
  return canvas;
}
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

/** Point on a slider at a share of its way. */
function pathPoint(path, share) {
  const steps = path.length / 2 - 1;
  const at = clamp(share, 0, 1) * steps;
  const index = Math.min(steps - 1, Math.floor(at));
  const rest = at - index;
  return [path[index * 2] + (path[index * 2 + 2] - path[index * 2]) * rest, path[index * 2 + 1] + (path[index * 2 + 3] - path[index * 2 + 1]) * rest];
}

/** Hit circles, approach circles and cursors in one look: the skin's pictures where it has them, our own elsewhere. */
export class Painter {
  constructor() { this.skin = BUILT_IN_SKIN; this.tints = new Map(); }

  use(skin) { this.skin = skin; this.tints.clear(); }

  has(element) { return this.skin.images.has(element); }

  tinted(element, color) {
    const key = `${element} ${color}`;
    if (!this.tints.has(key)) {
      const image = this.skin.images.get(element);
      const canvas = canvasOf(image.width, image.height);
      const g = canvas.getContext('2d');
      g.drawImage(image, 0, 0);
      g.globalCompositeOperation = 'multiply'; g.fillStyle = color; g.fillRect(0, 0, canvas.width, canvas.height);
      g.globalCompositeOperation = 'destination-in'; g.drawImage(image, 0, 0);
      this.tints.set(key, canvas);
    }
    return this.tints.get(key);
  }

  /** `scale`: screen pixels per skin pixel. */
  picture(g, element, x, y, scale, color = null) {
    const image = color ? this.tinted(element, color) : this.skin.images.get(element);
    if (image.width <= EMPTY_PX || image.height <= EMPTY_PX) return;
    const density = this.skin.elements[element] ?? 1;
    const [width, height] = [image.width / density * scale, image.height / density * scale];
    if (width > 1 && height > 1) g.drawImage(image, x - width / 2, y - height / 2, width, height);
  }

  circle(g, { x, y, r, color, number, alpha = 1 }) {
    if (alpha <= 0) return;
    g.save(); g.globalAlpha *= alpha;
    const unit = r * 2 / SKIN_CIRCLE_PX;
    if (this.has('hitcircle')) this.picture(g, 'hitcircle', x, y, unit, color);
    else {
      g.fillStyle = WHITE; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
      const fill = g.createLinearGradient(0, y - r, 0, y + r);
      fill.addColorStop(0, mix(color, WHITE, 0.12)); fill.addColorStop(1, mix(color, BLACK, 0.32));
      g.fillStyle = fill; g.beginPath(); g.arc(x, y, r * 0.9, 0, TAU); g.fill();
      g.strokeStyle = mix(color, BLACK, 0.42); g.lineWidth = r * 0.08; g.beginPath(); g.arc(x, y, r * 0.69, 0, TAU); g.stroke();
    }
    if (number) this.number(g, String(number), x, y, r, unit);
    if (this.has('hitcircleoverlay')) this.picture(g, 'hitcircleoverlay', x, y, unit);
    g.restore();
  }

  number(g, text, x, y, r, unit) {
    const digits = [...text].map((digit) => `default-${digit}`);
    if (digits.every((digit) => this.has(digit))) { this.digits(g, digits, x, y, unit * DIGIT_SCALE, this.skin.overlap, 0.5); return; }
    if (this.has('hitcircle')) return; // a skin without digits shows none
    g.fillStyle = WHITE; g.font = `600 ${r * 0.77}px "Mona Sans", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
    g.fillText(text, x, y + r * 0.275);
  }

  /** Pictures of digits side by side. `anchor`: the share of their width that lies left of x. */
  digits(g, elements, x, y, scale, overlap, anchor) {
    const widths = elements.map((digit) => this.skin.images.get(digit).width / (this.skin.elements[digit] ?? 1));
    let left = x - (widths.reduce((sum, width) => sum + width, 0) - overlap * (elements.length - 1)) * scale * anchor;
    elements.forEach((digit, index) => {
      this.picture(g, digit, left + widths[index] * scale / 2, y, scale);
      left += (widths[index] - overlap) * scale;
    });
  }

  /** What a hit was worth: the skin's picture, else a number. Three hundred is only shown by skins that have one. */
  mark(g, points, x, y, r, age) {
    if (age < 0 || age > MARK_MS) return;
    const grown = 0.7 + 0.3 * Math.min(1, age / 110);
    const element = `hit${points}`;
    g.save(); g.globalAlpha *= clamp((MARK_MS - age) / 260, 0, 1);
    const drop = points === 0 ? r * 0.35 * (age / MARK_MS) ** 2 : 0;
    if (this.has(element)) this.picture(g, element, x, y + drop, r * 2 / SKIN_CIRCLE_PX * grown);
    else if (points !== 300) {
      g.fillStyle = MARK_COLORS[points]; g.font = `700 ${r * 0.62 * grown}px "Mona Sans", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(points ? String(points) : '✕', x, y + drop);
    }
    g.restore();
  }

  /** The combo counter, its right edge at x and its middle at y. */
  combo(g, value, x, y, height) {
    const digits = [...String(value)].map((digit) => `combo-${digit}`);
    const scale = height / SKIN_SCREEN_HEIGHT * COMBO_SCALE;
    if (digits.every((digit) => this.has(digit))) {
      if (this.has('combo-x')) digits.push('combo-x');
      this.digits(g, digits, x, y, scale, this.skin.comboOverlap ?? 0, 1);
      return;
    }
    g.fillStyle = WHITE; g.font = `600 ${44 * scale}px "Mona Sans", sans-serif`; g.textAlign = 'right'; g.textBaseline = 'middle';
    g.fillText(`${value}x`, x, y);
  }

  /** A cursor's trail in the skin's own picture. */
  stamps(g, points, height) {
    const scale = height / SKIN_SCREEN_HEIGHT;
    const image = this.skin.images.get('cursortrail');
    const step = Math.max(2, image.width / (this.skin.elements.cursortrail ?? 1) * scale * 0.18);
    g.save();
    const full = g.globalAlpha;
    for (let index = points.length - 1; index > 0; index -= 1) {
      const [[ax, ay], [bx, by]] = [points[index - 1], points[index]];
      const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / step));
      for (let part = count; part > 0; part -= 1) {
        const share = part / count;
        g.globalAlpha = full * (1 - (index - 1 + share) / (points.length - 1)) * 0.8;
        this.picture(g, 'cursortrail', ax + (bx - ax) * share, ay + (by - ay) * share, scale);
      }
    }
    g.restore();
  }

  /** The cursor with its trail; points[0] is where it is now. `height`: of the screen the skin is drawn for. */
  pointer(g, points, r, { own, height, color = WHITE }) {
    if (own && this.has('cursortrail')) this.stamps(g, points, height);
    else this.trail(g, points, r * 0.86, color);
    this.cursor(g, points[0][0], points[0][1], r, { own, height, color });
  }

  /** One shape of many circles that get smaller, filled once: no beads, and no folds where the cursor turns. */
  trail(g, points, r, color) {
    g.save(); g.globalAlpha = 0.5; g.fillStyle = color; g.beginPath();
    for (let index = 1; index < points.length; index += 1) {
      const [[ax, ay], [bx, by]] = [points[index - 1], points[index]];
      const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / (r * TRAIL_SPACING)));
      for (let step = 0; step < steps; step += 1) {
        const share = step / steps;
        const [x, y] = [ax + (bx - ax) * share, ay + (by - ay) * share];
        const radius = r * (1 - (index - 1 + share) / (points.length - 1));
        g.moveTo(x + radius, y); g.arc(x, y, radius, 0, TAU);
      }
    }
    g.fill(); g.restore();
  }

  approach(g, x, y, r, color, alpha) {
    if (alpha <= 0) return;
    g.save(); g.globalAlpha *= alpha;
    if (this.has('approachcircle')) this.picture(g, 'approachcircle', x, y, r * 2 / SKIN_CIRCLE_PX, color);
    else { g.strokeStyle = color; g.lineWidth = Math.max(2, r * 0.05); g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); }
    g.restore();
  }

  cursor(g, x, y, r, { own, height, color = WHITE }) {
    if (own && this.has('cursor')) {
      const scale = height / SKIN_SCREEN_HEIGHT;
      this.picture(g, 'cursor', x, y, scale);
      if (this.has('cursormiddle')) this.picture(g, 'cursormiddle', x, y, scale);
      return;
    }
    g.fillStyle = color; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
    g.strokeStyle = 'rgb(0 0 0 / .35)'; g.lineWidth = Math.max(1, r * 0.12); g.stroke();
  }
}

/** One skin as a sign: a hit circle with its approach circle on the picture of its main menu, for the list of skins. */
export function drawSkin(canvas, skin, color) {
  const [width, height] = [canvas.clientWidth, canvas.clientHeight];
  if (!width || !height) return;
  const density = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * density); canvas.height = Math.round(height * density);
  const g = canvas.getContext('2d');
  g.setTransform(density, 0, 0, density, 0, 0);
  const background = skin.images.get('background');
  if (background) { cover(g, background, width, height); g.fillStyle = 'rgb(0 0 0 / .3)'; g.fillRect(0, 0, width, height); }
  const painter = new Painter();
  painter.use(skin);
  const r = height * 0.25;
  painter.circle(g, { x: width / 2, y: height * 0.46, r, color, number: 1 });
  painter.approach(g, width / 2, height * 0.46, r * 1.4, color, 1);
}

/** Fills width × height with the middle of a picture. */
function cover(g, image, width, height) {
  const scale = Math.max(width / image.width, height / image.height);
  const [w, h] = [image.width * scale, image.height * scale];
  g.imageSmoothingQuality = 'high';
  g.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
}

/** The full-screen picture: the map's background, and over it the objects and the cursor at one moment. */
export class Stage {
  constructor(playfield, backdrop) {
    this.playfield = playfield; this.backdrop = backdrop;
    this.painter = new Painter();
    this.scene = null; this.image = null; this.options = {};
    this.insets = { top: 0, right: 0, bottom: 0, left: 0 };
    this.time = 0; this.mode = null; this.frame = 0; this.last = 0; this.touched = 0;
    /** True while a render runs or waits: half the frames. */
    this.spare = false;
    /** Somebody who plays the practice pattern: { play: Hands, x, y, trail }, or null while it plays itself. */
    this.hand = null;
    /** Where the combo counter ends on the right, and its middle, in screen pixels. */
    this.comboAt = null;
    /** A place of its own instead of the room between the insets: { scale, x, y }. */
    this.fixed = null;
    this.onLoop = null;
    /** Called with the time of every picture while the map plays. */
    this.onPlay = null;
    this.bodies = new Map();
    this.still = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.still.addEventListener('change', () => this.wake());
    this.tick = this.tick.bind(this);
    // After a reset of the graphics driver the browser gives back empty canvases.
    playfield.addEventListener('contextrestored', () => this.layout());
  }

  show(scene, image) {
    this.scene = scene; this.image = image; this.bodies.clear();
    if (scene) {
      let latest = Number.NEGATIVE_INFINITY;
      this.latestEnds = scene.objects.map((object) => { latest = Math.max(latest, object.end); return latest; });
    }
    if (!scene) this.stop();
    this.layout();
  }

  setImage(image) { this.image = image; this.layout(); }

  setSkin(skin) { this.painter.use(skin); this.bodies.clear(); this.draw(); }

  setOptions(options) {
    this.options = options; this.layout();
  }

  setInsets(insets) {
    const next = { ...this.insets, ...insets };
    if (Object.keys(next).every((side) => next[side] === this.insets[side])) return;
    this.insets = next; this.layout();
  }

  /** Runs the map in a loop at its own speed. */
  play(from) { this.time = from; this.mode = { name: 'play', from }; this.touched = performance.now(); this.wake(); }

  /** Somebody is at the page: the play goes on. */
  touch() {
    this.touched = performance.now();
    if (this.mode?.name === 'play' && !this.frame && !this.still.matches) this.wake();
  }

  /** Goes along with danser: never past `until`, at `rate` times the song's own speed. */
  follow(at, until, rate) {
    if (this.mode?.name !== 'follow') this.time = at;
    this.mode = { name: 'follow', at, until, rate: clamp(rate, 0.1, FOLLOW_MAX_RATE) };
    this.wake();
  }

  hold(time) { this.mode = null; this.time = time; this.wake(); }

  stop() { this.mode = null; cancelAnimationFrame(this.frame); this.frame = 0; }

  wake() {
    cancelAnimationFrame(this.frame); this.frame = 0;
    if (!this.scene || !this.mode || this.still.matches) {
      // Reduced motion: single pictures, a new one whenever danser has come further.
      if (this.mode?.name === 'follow') this.time = this.mode.at;
      this.draw();
      return;
    }
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  tick(now) {
    if (this.mode.name === 'play' && now - this.touched > IDLE_MS) { this.frame = 0; return; }
    this.frame = requestAnimationFrame(this.tick);
    // Scrolled away: nobody sees it.
    if (this.mode.name === 'play' && this.playfield.getBoundingClientRect().bottom <= 0) { this.last = now; return; }
    const passed = Math.min(100, now - this.last);
    // danser needs the GPU more than this page does.
    if (passed < (this.spare || this.mode.name === 'follow' ? SPARE_FRAME_MS : FRAME_MS)) return;
    this.last = now;
    if (this.mode.name === 'play') {
      this.time = skipBreak(this.scene, this.time + passed * this.scene.rate);
      if (this.time > (this.latestEnds.at(-1) ?? 0) + STRIP_TAIL_MS) {
        this.time = (this.scene.objects[0]?.t ?? 0) - this.scene.preempt;
        this.onLoop?.();
      }
      if (this.hand) this.hand.play.advance(...this.field(this.hand.x, this.hand.y), this.time);
      this.onPlay?.(this.time);
    } else {
      const { at, until, rate } = this.mode;
      const cut = Math.max((this.scene.objects[0]?.t ?? at) - this.scene.preempt, at - FOLLOW_CUT_BACK_MS * this.scene.rate);
      if (at - this.time > FOLLOW_MAX_LAG_MS * this.scene.rate || this.time > until) this.time = Math.min(at, cut);
      this.time = Math.min(until, this.time + passed * rate * this.scene.rate);
    }
    this.draw();
  }

  layout() {
    const [width, height] = [this.playfield.clientWidth, this.playfield.clientHeight];
    if (!width || !height) return;
    const lines = Number.parseInt(this.options.resolution ?? '', 10) || FULL_LINES;
    // A lower resolution looks here the way it will look in full screen.
    this.density = lines < FULL_LINES ? lines / height : window.devicePixelRatio || 1;
    for (const canvas of [this.playfield, this.backdrop]) {
      canvas.width = Math.round(width * this.density); canvas.height = Math.round(height * this.density);
    }
    const { top, right, bottom, left } = this.insets;
    const radius = this.scene?.radius ?? 0;
    const [roomX, roomY] = [width - left - right, height - top - bottom];
    const fit = Math.max(MIN_SCALE, Math.min(roomX / (PLAYFIELD_WIDTH + radius), roomY / PLAYFIELD_HEIGHT));
    this.scale = fit * (this.options.playfieldScale ?? 100) / 100;
    this.originX = left + (roomX - PLAYFIELD_WIDTH * this.scale) / 2;
    this.originY = top + (roomY - PLAYFIELD_HEIGHT * this.scale) / 2;
    if (this.fixed) { this.scale = this.fixed.scale; this.originX = this.fixed.x; this.originY = this.fixed.y; }
    this.bodies.clear();
    this.drawBackdrop(width, height);
    this.draw();
  }

  drawBackdrop(width, height) {
    const g = this.backdrop.getContext('2d');
    g.setTransform(this.density, 0, 0, this.density, 0, 0);
    g.clearRect(0, 0, width, height);
    if (!this.image) return;
    cover(g, this.image, width, height);
    g.fillStyle = `rgb(0 0 0 / ${(this.options.backgroundDim ?? 0) / 100})`; g.fillRect(0, 0, width, height);
    const blur = (this.options.backgroundBlur ?? 0) / 100 * BLUR_MAX_PX;
    this.backdrop.style.filter = blur > 0 ? `blur(${blur}px)` : '';
  }

  x(value) { return this.originX + value * this.scale; }

  y(value) { return this.originY + value * this.scale; }

  /** The time right now, between two pictures as well. */
  get now() { return this.time + (this.frame ? Math.min(100, performance.now() - this.last) * (this.scene?.rate ?? 1) : 0); }

  /** Screen pixels to osu! pixels. */
  field(x, y) { return [(x - this.originX) / this.scale, (y - this.originY) / this.scale]; }

  /** Whether a point of the screen lies on the playfield or a circle's width beside it. */
  covers(x, y) {
    const [fx, fy] = this.field(x, y);
    const room = this.scene?.radius ?? 0;
    return fx > -room * 2 && fx < PLAYFIELD_WIDTH + room * 2 && fy > -room && fy < PLAYFIELD_HEIGHT + room;
  }

  /** The time at which an object is hit: its own, or when the player got it. */
  struck(index) { return this.hand ? this.hand.play.struck(index) : this.scene.objects[index].t; }

  draw() {
    const [width, height] = [this.playfield.clientWidth, this.playfield.clientHeight];
    const g = this.playfield.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, this.playfield.width, this.playfield.height);
    if (!this.scene || !width) return;
    g.setTransform(this.density, 0, 0, this.density, 0, 0);
    const { scene, time } = this;
    const shown = this.visible();
    for (const index of [...this.bodies.keys()]) if (!shown.includes(index)) this.bodies.delete(index);
    for (const index of shown) this.followPoints(g, scene.objects[index], scene.objects[index + 1]);
    for (const index of shown.reverse()) this.object(g, index);
    if (scene.practice) this.results(g, height);
    if (this.hand) this.handCursor(g);
    else if (scene.play && scene.rival) [scene.play, scene.rival].forEach((play, index) => this.cursor(g, play.cursor, time, BATTLE_COLORS[index]));
    else if (scene.play) this.cursor(g, scene.play.cursor, time);
  }

  /** What the last hits were worth, and the combo. */
  results(g, height) {
    const { scene, time } = this;
    const r = scene.radius * this.scale;
    const played = this.hand?.play.playing;
    if (played) for (const mark of this.hand.play.marks) this.painter.mark(g, mark.points, this.x(mark.x), this.y(mark.y), r, time - mark.time);
    let ended = 0;
    scene.objects.forEach((object) => {
      if (object.end > time) return;
      ended += object.kind === 'slider' ? 2 : 1;
      if (played || time - object.end > MARK_MS) return;
      const [x, y] = object.kind === 'slider' ? pathPoint(object.path, object.slides % 2) : [object.x, object.y];
      this.painter.mark(g, 300, this.x(x), this.y(y), r, time - object.end);
    });
    const combo = played ? this.hand.play.combo : ended;
    if (combo > 0 && this.comboAt) this.painter.combo(g, combo, this.comboAt.x, this.comboAt.y, height);
  }

  handCursor(g) {
    const { x, y, trail } = this.hand;
    const now = performance.now();
    while (trail.length && now - trail[0].at > TRAIL_MS) trail.shift();
    const points = [[x, y], ...trail.map((point) => [point.x, point.y]).reverse()];
    this.drawCursor(g, points, (this.options.cursorSize ?? 12) * CURSOR_SCALE * this.scale, WHITE);
  }

  /** `skin`: the skin's cursor may be used. Two of them on one playfield could not be told apart. */
  drawCursor(g, points, r, color, skin = true) {
    this.painter.pointer(g, points, r, { own: skin && this.options.useSkinCursor === true, height: this.playfield.clientHeight, color });
  }

  visible() {
    const { objects, preempt } = this.scene;
    let low = 0;
    let high = objects.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (this.latestEnds[middle] + HIT_FADE_MS * 2 < this.time) low = middle + 1; else high = middle;
    }
    const shown = [];
    for (let index = low; index < objects.length && objects[index].t - preempt <= this.time; index += 1) {
      if (Math.max(objects[index].end, this.struck(index)) + HIT_FADE_MS >= this.time) shown.push(index);
    }
    return shown;
  }

  followPoints(g, from, to) {
    if (!to || to.combo !== from.combo || from.kind === 'spinner' || to.kind === 'spinner' || this.time > to.t) return;
    const start = from.kind === 'slider' && from.slides % 2 === 1 ? pathPoint(from.path, 1) : [from.x, from.y];
    const [ax, ay, bx, by] = [this.x(start[0]), this.y(start[1]), this.x(to.x), this.y(to.y)];
    const r = this.scene.radius * this.scale;
    const distance = Math.hypot(bx - ax, by - ay);
    const count = Math.floor((distance - r * 2.3) / (r * 0.48));
    if (count < 1) return;
    g.save();
    g.globalAlpha = 0.5 * clamp((this.time - (to.t - this.scene.preempt)) / FADE_IN_MS, 0, 1);
    g.fillStyle = WHITE; g.translate(ax, ay); g.rotate(Math.atan2(by - ay, bx - ax));
    for (let index = 0; index < count; index += 1) g.fillRect(r * 1.2 + index * r * 0.48, -r * 0.024, r * 0.26, Math.max(1.5, r * 0.048));
    g.restore();
  }

  object(g, index) {
    const { scene, time, options } = this;
    const object = scene.objects[index];
    const color = this.colors()[object.combo % this.colors().length];
    const hidden = scene.mods.includes('HD');
    const appeared = (time - (object.t - scene.preempt)) / scene.preempt;
    let alpha = clamp((time - (object.t - scene.preempt)) / Math.min(FADE_IN_MS, scene.preempt * 0.45), 0, 1);
    if (hidden) alpha *= clamp(1 - (appeared - 0.4) / 0.3, 0, 1);
    if (object.kind === 'spinner') { this.spinner(g, object, alpha); return; }
    const r = scene.radius * this.scale;
    const [x, y] = [this.x(object.x), this.y(object.y)];
    if (object.kind === 'slider') this.slider(g, index, object, color, time > object.end ? 1 - (time - object.end) / HIT_FADE_MS : hidden ? Math.max(alpha, 0) : alpha);
    const number = options.showComboNumbers === false ? 0 : object.number;
    const struck = this.struck(index);
    if (time <= struck) {
      this.painter.circle(g, { x, y, r, color, number, alpha });
      if (options.showApproachCircles !== false && !hidden) this.painter.approach(g, x, y, r * (1 + APPROACH_SCALE * (1 - clamp(appeared, 0, 1))), color, alpha * 0.9);
    } else {
      const since = (time - struck) / HIT_FADE_MS;
      const missed = this.hand?.play.playing && index >= this.hand.play.first && !this.hand.play.heads.has(index);
      if (since < 1) this.painter.circle(g, { x, y, r: missed ? r : r * (1 + since * 0.35), color, number: 0, alpha: 1 - since });
    }
  }

  slider(g, index, object, color, alpha) {
    if (alpha <= 0) return;
    const { scene, time, options } = this;
    const r = scene.radius * this.scale;
    if (!this.bodies.has(index)) this.bodies.set(index, this.body(object, color, r));
    const body = this.bodies.get(index);
    g.save(); g.globalAlpha = alpha * 0.94;
    g.drawImage(body.canvas, body.x, body.y, body.width, body.height);
    g.restore();
    const spans = Math.max(1, object.slides);
    const at = clamp((time - object.t) / Math.max(1, object.end - object.t), 0, 1) * spans;
    const span = Math.min(spans - 1, Math.floor(at));
    const way = span % 2 === 0 ? at - span : 1 - (at - span);
    g.save(); g.globalAlpha = alpha;
    if (options.showSliderEndCircles !== false && this.painter.has('hitcircle')) {
      const [ex, ey] = pathPoint(object.path, 1);
      this.painter.circle(g, { x: this.x(ex), y: this.y(ey), r, color, number: 0, alpha: 0.9 });
    }
    if (options.showSliderScorePoints !== false) {
      for (const tick of object.ticks ?? []) {
        if (time > object.t && (span % 2 === 0 ? tick < way : tick > way)) continue;
        const [tx, ty] = pathPoint(object.path, tick);
        g.fillStyle = WHITE; g.beginPath(); g.arc(this.x(tx), this.y(ty), r * 0.1, 0, TAU); g.fill();
      }
    }
    // An arrow where the ball turns round next, and one at the other end when it comes back there as well.
    const [turnsLeft, ahead] = [spans - 1 - span, span % 2 === 0 ? 1 : 0];
    if (turnsLeft >= 1) this.arrow(g, object.path, ahead, r);
    if (turnsLeft >= 2) this.arrow(g, object.path, 1 - ahead, r);
    if (time >= object.t && time <= object.end) {
      const [bx, by] = pathPoint(object.path, way);
      const [x, y] = [this.x(bx), this.y(by)];
      if (options.showSliderFollowCircle !== false) {
        if (this.painter.has('sliderfollowcircle')) this.painter.picture(g, 'sliderfollowcircle', x, y, r * 2 / SKIN_CIRCLE_PX);
        else {
          g.strokeStyle = FOLLOW_CIRCLE; g.lineWidth = r * 0.11; g.beginPath(); g.arc(x, y, r * FOLLOW_CIRCLE_SCALE, 0, TAU); g.stroke();
        }
      }
      if (this.painter.has('sliderb')) this.painter.picture(g, 'sliderb', x, y, r * 2 / SKIN_CIRCLE_PX);
      else {
        g.fillStyle = WHITE; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill();
        g.fillStyle = color; g.beginPath(); g.arc(x, y, r * 0.89, 0, TAU); g.fill();
      }
    }
    g.restore();
  }

  arrow(g, path, end, r) {
    const [x, y] = pathPoint(path, end);
    const [nx, ny] = pathPoint(path, end === 1 ? 1 - 2 / path.length : 2 / path.length);
    g.save(); g.translate(this.x(x), this.y(y)); g.rotate(Math.atan2(ny - y, nx - x));
    if (this.painter.has('reversearrow')) this.painter.picture(g, 'reversearrow', 0, 0, r * 2 / SKIN_CIRCLE_PX);
    else {
      g.strokeStyle = WHITE; g.lineWidth = r * 0.17; g.lineCap = 'round'; g.lineJoin = 'round';
      g.beginPath(); g.moveTo(-r * 0.18, -r * 0.36); g.lineTo(r * 0.22, 0); g.lineTo(-r * 0.18, r * 0.36); g.stroke();
    }
    g.restore();
  }

  // The body is drawn once on its own canvas, so a faint slider stays even and moving frames are cheap.
  body(object, color, r) {
    const xs = object.path.filter((_, index) => index % 2 === 0).map((value) => this.x(value));
    const ys = object.path.filter((_, index) => index % 2 === 1).map((value) => this.y(value));
    const [width, height] = [this.playfield.clientWidth, this.playfield.clientHeight];
    const left = Math.max(-r, Math.min(...xs)) - r - 2;
    const top = Math.max(-r, Math.min(...ys)) - r - 2;
    const right = Math.min(width + r, Math.max(...xs)) + r + 2;
    const bottom = Math.min(height + r, Math.max(...ys)) + r + 2;
    const canvas = canvasOf((right - left) * this.density, (bottom - top) * this.density);
    const g = canvas.getContext('2d');
    g.scale(this.density, this.density); g.translate(-left, -top); g.lineCap = 'round'; g.lineJoin = 'round';
    g.beginPath(); xs.forEach((x, index) => (index ? g.lineTo(x, ys[index]) : g.moveTo(x, ys[index])));
    const stroke = (lineWidth, style) => { g.lineWidth = lineWidth; g.strokeStyle = style; g.stroke(); };
    const track = this.painter.skin.sliderTrack ?? color;
    stroke(r * 2, this.painter.skin.sliderBorder ?? WHITE);
    for (let shade = 0; shade < BODY_SHADES; shade += 1) {
      stroke(r * 1.8 * (1 - shade / BODY_SHADES), mix(track, BLACK, 0.66 - 0.3 * (shade / BODY_SHADES)));
    }
    return { canvas, x: left, y: top, width: canvas.width / this.density, height: canvas.height / this.density };
  }

  spinner(g, object, alpha) {
    const share = clamp((this.time - object.t) / Math.max(1, object.end - object.t), 0, 1);
    const [x, y] = [this.x(PLAYFIELD_WIDTH / 2), this.y(PLAYFIELD_HEIGHT / 2)];
    g.save(); g.globalAlpha = this.time > object.end ? 1 - (this.time - object.end) / HIT_FADE_MS : alpha;
    g.strokeStyle = WHITE;
    g.lineWidth = 3; g.beginPath(); g.arc(x, y, (170 - 158 * share) * this.scale, 0, TAU); g.stroke();
    g.fillStyle = WHITE; g.beginPath(); g.arc(x, y, 6 * this.scale, 0, TAU); g.fill();
    g.restore();
  }

  colors() { return comboColors(this.scene, this.painter.skin, this.options); }

  cursor(g, { t, x, y }, time, battle = null) {
    if (!t.length || time < t[0]) return;
    let index = this.cursorIndex(t, time);
    const at = (moment) => {
      while (index > 0 && t[index] > moment) index -= 1;
      const next = Math.min(t.length - 1, index + 1);
      const share = next > index ? clamp((moment - t[index]) / Math.max(1, t[next] - t[index]), 0, 1) : 0;
      return [this.x(x[index] + (x[next] - x[index]) * share), this.y(y[index] + (y[next] - y[index]) * share)];
    };
    const r = (this.options.cursorSize ?? 12) * CURSOR_SCALE * this.scale;
    const points = Array.from({ length: TRAIL_POINTS }, (_, step) => at(time - step * TRAIL_MS / TRAIL_POINTS * this.scene.rate));
    const color = battle ?? (this.options.cursorRainbow ? `hsl(${Math.round(time / 8) % 360} 100% 65%)` : WHITE);
    this.drawCursor(g, points, r, color, !battle);
  }

  cursorIndex(times, time) {
    let low = 0;
    let high = times.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >>> 1;
      if (times[middle] <= time) low = middle; else high = middle - 1;
    }
    return low;
  }
}

/** A song as bars: across is time, up is how many circles and sliders there are; in the colours of the combos as far as `share`. */
export class Strip {
  constructor(canvas, { marker = true } = {}) {
    this.canvas = canvas; this.marker = marker; this.scene = null; this.share = 0; this.span = null; this.colors = DEFAULT_COLORS;
    canvas.addEventListener('contextrestored', () => this.layout());
  }

  show(scene, colors, span) {
    this.scene = scene; this.colors = colors; this.span = span ?? (scene ? songSpan(scene) : null); this.layout();
  }

  set(share) { this.share = clamp(share, 0, 1); this.draw(); }

  layout() {
    const [width, height] = [this.canvas.clientWidth, this.canvas.clientHeight];
    if (!width || !height) return;
    const density = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(width * density); this.canvas.height = Math.round(height * density);
    this.layers = [null, this.colors].map((colors) => this.layer(width, height, density, colors));
    this.draw();
  }

  layer(width, height, density, colors) {
    const canvas = canvasOf(width * density, height * density);
    const g = canvas.getContext('2d');
    g.scale(density, density);
    if (!this.scene?.objects.length) {
      // No map to show: the bare line.
      g.fillStyle = colors ? WHITE : STRIP_REST; g.fillRect(0, height - BAR_WIDTH, width, BAR_WIDTH);
      return canvas;
    }
    const bars = stripBars(this.scene.objects, this.span, Math.floor(width / BAR_STEP));
    const most = Math.max(1, ...bars.map((bar) => bar.count));
    const light = colors?.map((color) => lightened(color, STRIP_LIGHT));
    bars.forEach(({ count, combo }, index) => {
      const tall = Math.max(BAR_WIDTH, count / most * height);
      g.fillStyle = light ? light[combo % light.length] : STRIP_REST;
      g.fillRect(index * BAR_STEP, height - tall, BAR_WIDTH, tall);
    });
    return canvas;
  }

  draw() {
    if (!this.layers) return;
    const { width, height } = this.canvas;
    const g = this.canvas.getContext('2d');
    const at = Math.round(width * this.share);
    g.clearRect(0, 0, width, height);
    const [rest, done] = this.layers;
    if (at < width) g.drawImage(rest, at, 0, width - at, height, at, 0, width - at, height);
    if (at > 0) g.drawImage(done, 0, 0, at, height, 0, 0, at, height);
    if (this.marker) { const line = Math.max(2, Math.round(2 * (window.devicePixelRatio || 1))); g.fillStyle = WHITE; g.fillRect(clamp(at - line / 2, 0, width - line), 0, line, height); }
  }
}
