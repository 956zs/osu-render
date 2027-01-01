// A short song without music, made here: the start page and the skins page play it in the chosen skin when there is no
// map to show. It plays itself, and on the skins page whoever moves in plays it.

const BEAT_MS = 352;
const LEAD_MS = 900;
const PREEMPT_MS = 720;
const RADIUS = 42;
const CURSOR_STEP_MS = 10;
const PATH_STEP = 5;
const [CENTER_X, CENTER_Y] = [256, 192];
/** How far from the exact time a press still counts, and what it counts for. */
const WINDOWS = [[52, 300], [105, 100], [170, 50]];
const LATE_MS = WINDOWS.at(-1)[0];
/** The cursor holds a slider this many circle radii around the ball. */
const FOLLOW_RADII = 2.4;
export const MARK_MS = 640;
/** Combos worth a sound when they break. */
const BREAK_FROM = 10;

const turn = (angle, radius, x = CENTER_X, y = CENTER_Y) => [x + Math.cos(angle) * radius, y + Math.sin(angle) * radius];

/** Points in equal steps along a curve given as `point(share)`. */
function evenPath(point) {
  const dense = Array.from({ length: 401 }, (_, index) => point(index / 400));
  const lengths = [0];
  for (let index = 1; index < dense.length; index += 1) lengths.push(lengths[index - 1] + Math.hypot(dense[index][0] - dense[index - 1][0], dense[index][1] - dense[index - 1][1]));
  const steps = Math.max(2, Math.round(lengths.at(-1) / PATH_STEP));
  let at = 0;
  return Array.from({ length: steps + 1 }, (_, step) => {
    const wanted = lengths.at(-1) * step / steps;
    while (at < dense.length - 2 && lengths[at + 1] < wanted) at += 1;
    const share = (wanted - lengths[at]) / Math.max(1e-6, lengths[at + 1] - lengths[at]);
    return [0, 1].map((axis) => dense[at][axis] + (dense[at + 1][axis] - dense[at][axis]) * share);
  }).flat();
}

/** The pattern, in beats: jumps, a wave, a star, a stream, a slider that comes back, a ring, a square. */
function pattern(flip) {
  const side = (x) => (flip ? CENTER_X * 2 - x : x);
  const notes = [];
  let combo = -1;
  let number = 0;
  const next = (fresh) => { if (fresh) { combo += 1; number = 0; } number += 1; return { combo, number }; };
  const circle = (beat, x, y, fresh = false) => notes.push({ kind: 'circle', beat, beats: 0, x: side(x), y, ...next(fresh) });
  const slider = (beat, beats, point, { fresh = false, slides = 1, ticks = [] } = {}) => {
    const path = evenPath((share) => { const [x, y] = point(share); return [side(x), y]; });
    notes.push({ kind: 'slider', beat, beats, x: path[0], y: path[1], path, slides, ticks, ...next(fresh) });
  };
  [[96, 96], [416, 96], [256, 318]].forEach(([x, y], index) => circle(index, x, y, index === 0));
  slider(3, 2, (share) => [70 + share * 372, 192 - Math.sin(share * Math.PI * 2) * 112], { ticks: [0.5] });
  Array.from({ length: 5 }, (_, index) => turn(-Math.PI / 2 + index * Math.PI * 4 / 5, 150)).forEach(([x, y], index) => circle(6 + index * 0.75, x, y, index === 0));
  slider(10, 0.75, (share) => [150 + share * 110, 60 + share * 40], { slides: 2 });
  Array.from({ length: 9 }, (_, index) => turn(Math.PI * (1.05 - index * 0.135), 172, 256, 150)).forEach(([x, y], index) => circle(12 + index * 0.25, x, y, index === 0));
  slider(14.5, 1, (share) => turn(-Math.PI * 0.1 - share * Math.PI * 0.8, 120, 256, 214), { fresh: true });
  slider(16, 2.5, (share) => turn(Math.PI * 0.5 + share * Math.PI * 1.72, 128), { ticks: [0.33, 0.66] });
  [[92, 80], [420, 80], [420, 304], [92, 304]].forEach(([x, y], index) => circle(19.5 + index * 0.5, x, y, index === 0));
  circle(21.5, 256, 192); circle(22, 256, 192);
  return { notes, beats: 23.5 };
}

const smooth = (share) => share * share * (3 - 2 * share);

/** Where a cursor that never misses is, every few milliseconds. */
function ownCursor(objects, start) {
  const cursor = { t: [], x: [], y: [] };
  const add = (t, x, y) => { cursor.t.push(t); cursor.x.push(x); cursor.y.push(y); };
  let from = [CENTER_X, CENTER_Y, start];
  for (const object of objects) {
    const [fx, fy, left] = from;
    for (let time = left; time < object.t; time += CURSOR_STEP_MS) {
      const share = smooth((time - left) / Math.max(1, object.t - left));
      add(time, fx + (object.x - fx) * share, fy + (object.y - fy) * share);
    }
    let [x, y] = [object.x, object.y];
    if (object.kind === 'slider') {
      for (let time = object.t; time < object.end; time += CURSOR_STEP_MS) { [x, y] = ballOf(object, time); add(time, x, y); }
      [x, y] = ballOf(object, object.end);
    } else add(object.t, x, y);
    from = [x, y, object.end];
  }
  add(from[2] + 2000, from[0], from[1]);
  return cursor;
}

/** The ball of a slider at a time. */
export function ballOf(object, time) {
  const travelled = Math.min(1, Math.max(0, (time - object.t) / Math.max(1, object.end - object.t))) * object.slides;
  const span = Math.min(object.slides - 1, Math.floor(travelled));
  const share = span % 2 === 0 ? travelled - span : 1 - (travelled - span);
  const last = object.path.length / 2 - 1;
  const index = Math.min(last - 1, Math.floor(share * last));
  const rest = share * last - index;
  return [0, 1].map((axis) => object.path[index * 2 + axis] + (object.path[index * 2 + 2 + axis] - object.path[index * 2 + axis]) * rest);
}

/** When the pattern makes a sound: at every circle, and at every end of a slider it reaches. */
export function hitTimes(objects) {
  return objects.flatMap(({ kind, t, end, slides }) => (kind === 'slider'
    ? Array.from({ length: slides + 1 }, (_, index) => t + (end - t) * index / slides) : [t])).sort((a, b) => a - b);
}

/** The same shape as a map's scene from the server. */
export function practiceScene() {
  const objects = [];
  let beat = 0;
  let combos = 0;
  for (const flip of [false, true]) {
    const { notes, beats } = pattern(flip);
    for (const { beat: at, beats: long, combo, ...note } of notes) {
      const t = Math.round(LEAD_MS + (beat + at) * BEAT_MS);
      objects.push({ ...note, combo: combos + combo, t, end: Math.round(t + long * BEAT_MS) });
    }
    combos = objects.at(-1).combo + 1;
    beat += beats;
  }
  return {
    practice: true, radius: RADIUS, preempt: PREEMPT_MS, rate: 1, colors: [], mods: [], objects, truncated: false,
    // Inside the wave, with the star coming up: what the page shows first.
    opening: LEAD_MS + 3.9 * BEAT_MS,
    play: { cursor: ownCursor(objects, 0) },
  };
}

/** Somebody's own play: which objects they hit, when, and what it was worth. Positions in osu! pixels. */
export class Hands {
  constructor(scene, { onHit = () => {}, onBreak = () => {} } = {}) {
    this.scene = scene; this.onHit = onHit; this.onBreak = onBreak;
    this.restart();
  }

  /** Nothing counts before the first press: until then the pattern goes on by itself. */
  get playing() { return this.heads.size > 0 || this.done > 0; }

  /** From `time` on: what lies before it does not count as missed. */
  restart(time = Number.NEGATIVE_INFINITY) {
    this.heads = new Map(); this.held = new Map(); this.marks = []; this.combo = 0; this.done = 0; this.points = 0;
    this.next = this.scene.objects.findIndex((object) => object.t >= time);
    if (this.next < 0) this.next = this.scene.objects.length;
    this.first = this.next; this.last = time;
  }

  /** The pattern starts again; combo and accuracy go on. */
  loop() {
    const { combo, done, points } = this;
    this.restart(); Object.assign(this, { combo, done, points });
  }

  /** When an object leaves the field: at its hit, or as soon as it is too late for one. */
  struck(index) {
    if (!this.playing || index < this.first) return this.scene.objects[index].t;
    return this.heads.get(index)?.time ?? this.scene.objects[index].t + LATE_MS;
  }

  press(x, y, time) {
    // Only the earliest circle that is still open can be hit, as in the game.
    const index = this.open(time);
    if (index < 0) return false;
    const object = this.scene.objects[index];
    const away = Math.abs(time - object.t);
    if (away > LATE_MS || Math.hypot(x - object.x, y - object.y) > this.scene.radius) return false;
    if (!this.playing) this.first = this.next = index;
    const points = WINDOWS.find(([within]) => away <= within)[1];
    this.heads.set(index, { time, points });
    this.onHit(object);
    if (object.kind === 'circle') this.judge(points, object.x, object.y, time); else this.combo += 1;
    return true;
  }

  open(time) {
    for (let index = this.next; index < this.scene.objects.length; index += 1) {
      if (this.scene.objects[index].t - LATE_MS > time) return -1;
      if (!this.heads.has(index) && time <= this.scene.objects[index].t + LATE_MS) return index;
    }
    return -1;
  }

  /** Goes on to `time` with the cursor at x, y. */
  advance(x, y, time) {
    this.last = time;
    if (!this.playing) { while (this.scene.objects[this.next]?.t + LATE_MS < time) this.next += 1; this.first = this.next; return; }
    for (let index = this.next; index < this.scene.objects.length; index += 1) {
      const object = this.scene.objects[index];
      if (object.t > time) break;
      if (object.kind === 'slider') {
        const [bx, by] = ballOf(object, time);
        const holds = Math.hypot(x - bx, y - by) <= this.scene.radius * FOLLOW_RADII;
        if (time <= object.end && holds) this.held.set(index, time);
      }
      const over = object.kind === 'slider' ? Math.max(object.end, object.t + LATE_MS) : object.t + LATE_MS;
      if (time > over && index === this.next) { this.next += 1; this.settle(index, object, time); }
    }
    this.marks = this.marks.filter((mark) => time - mark.time < MARK_MS && mark.time <= time);
  }

  settle(index, object, time) {
    const head = this.heads.has(index);
    if (object.kind === 'circle') { if (!head) this.judge(0, object.x, object.y, time); return; }
    // The last tenth of a second of a slider is forgiven.
    const tail = (this.held.get(index) ?? Number.NEGATIVE_INFINITY) >= object.end - 100;
    const [x, y] = ballOf(object, object.end);
    if (tail) this.onHit(object);
    this.judge(head && tail ? 300 : head || tail ? 100 : 0, x, y, time);
  }

  judge(points, x, y, time) {
    if (points) this.combo += 1;
    else { if (this.combo >= BREAK_FROM) this.onBreak(); this.combo = 0; }
    this.done += 1; this.points += points;
    this.marks.push({ points, x, y, time });
  }

  get accuracy() { return this.done ? this.points / (this.done * 300) : 1; }
}
