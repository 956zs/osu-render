// Every part of a skin on its own: circles in its colours, a slider, the cursor, digits, the combo counter, results.
import { MARK_MS } from './practice.js';
import { Painter, Stage, comboColors } from './scene.js';

const CIRCLE_PX = 160;
const DIGIT = { width: 84, height: 120 };
const RESULT = { width: 170, height: 150 };
/** What fits the letters of a result, as the radius of the circle it belongs to. */
const RESULT_RADIUS = 78;
const SLIDER = { width: 560, height: 240, radius: 38 };
const CURSOR = { width: 420, height: 240, radius: 20, screen: 1300 };
/** Pictures larger than this many times their own size turn soft. */
const MAX_GROWTH = 2;
/** Size at which a picture is looked at for anything to see. */
const PROBE_PX = 48;
const DIGITS = Array.from({ length: 10 }, (_, digit) => String(digit));
const RESULTS = [300, 100, 50, 0];
/** A result at its full size, before it fades. */
const RESULT_AGE = MARK_MS / 4;

/** True when a picture has nothing in it that can be seen. */
function empty(image) {
  if (image.width <= 2 || image.height <= 2) return true;
  const canvas = document.createElement('canvas');
  canvas.width = PROBE_PX; canvas.height = PROBE_PX;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  g.drawImage(image, 0, 0, PROBE_PX, PROBE_PX);
  return !g.getImageData(0, 0, PROBE_PX, PROBE_PX).data.some((value, index) => index % 4 === 3 && value > 8);
}

function sheet({ width, height }, draw) {
  const canvas = document.createElement('canvas');
  const density = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * density); canvas.height = Math.round(height * density);
  canvas.style.width = `${width}px`;
  const g = canvas.getContext('2d');
  g.scale(density, density);
  g.imageSmoothingQuality = 'high';
  draw(g);
  return canvas;
}

/** [key of the words, canvases] for each part the skin has. */
export function skinParts(skin) {
  const painter = new Painter();
  painter.use(skin);
  const colors = comboColors(null, skin, {});
  // Skins turn a part off with an empty picture.
  const off = (element) => skin.images.has(element) && empty(skin.images.get(element));
  const own = skin.images.has('hitcircle');
  /** One picture of the skin, as large as it fits. */
  const picture = (g, element, { width, height }) => {
    const image = skin.images.get(element);
    const density = skin.elements[element] ?? 1;
    painter.picture(g, element, width / 2, height / 2, Math.min(width * density / image.width, height * density / image.height, MAX_GROWTH));
  };
  const letters = (g, text, { width, height }) => {
    g.fillStyle = '#ffffff'; g.font = '600 88px "Mona Sans", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText(text, width / 2, height / 2);
  };
  const digits = (font, signs) => signs.map((sign) => [sign, `${font}-${sign}`]).filter(([, element]) => skin.images.has(element) ? !off(element) : !own)
    .map(([sign, element]) => sheet(DIGIT, (g) => (skin.images.has(element) ? picture(g, element, DIGIT) : letters(g, sign, DIGIT))));
  return [
    ['circles', colors.map((color, index) => sheet({ width: CIRCLE_PX, height: CIRCLE_PX }, (g) => {
      const [middle, r] = [CIRCLE_PX / 2, CIRCLE_PX * 0.36];
      painter.circle(g, { x: middle, y: middle, r, color, number: index + 1 });
      painter.approach(g, middle, middle, r * 1.32, color, 1);
    }))],
    ['slider', [slider(skin, colors)]],
    ['cursor', [sheet(CURSOR, (g) => {
      const { width, height, radius, screen } = CURSOR;
      const points = Array.from({ length: 24 }, (_, step) => { const share = 1 - step / 23; return [40 + share * (width - 130), height * (0.78 - 0.5 * Math.sin(share * Math.PI * 0.62))]; });
      painter.pointer(g, points, radius, { own: true, height: screen });
    })]],
    ['numbers', digits('default', DIGITS)],
    ['combo', digits('combo', [...DIGITS, 'x'])],
    ['results', RESULTS.filter((points) => !off(`hit${points}`) && (points !== 300 || skin.images.has('hit300')))
      .map((points) => sheet(RESULT, (g) => (skin.images.has(`hit${points}`) ? picture(g, `hit${points}`, RESULT) : painter.mark(g, points, RESULT.width / 2, RESULT.height / 2, RESULT_RADIUS, RESULT_AGE))))],
  ].filter(([, sheets]) => sheets.length);
}

/** A slider half way, with the ball and the arrow where it turns. */
function slider(skin, colors) {
  const { width, height, radius } = SLIDER;
  const canvas = document.createElement('canvas');
  canvas.style.width = `${width}px`;
  Object.defineProperties(canvas, { clientWidth: { value: width }, clientHeight: { value: height } });
  const wave = height / 2 - radius * 2;
  const path = Array.from({ length: 81 }, (_, index) => [radius + 6 + index / 80 * (width - radius * 2 - 12), height / 2 - Math.sin(index / 80 * Math.PI * 2) * wave]).flat();
  const stage = new Stage(canvas, document.createElement('canvas'));
  stage.painter.use(skin);
  stage.fixed = { scale: 1, x: 0, y: 0 };
  stage.show({
    radius, preempt: 600, rate: 1, colors, mods: [], play: null,
    objects: [{ kind: 'slider', t: 0, end: 1600, x: path[0], y: path[1], combo: 0, number: 1, path, slides: 2, ticks: [] }],
  }, null);
  stage.hold(500);
  return canvas;
}
