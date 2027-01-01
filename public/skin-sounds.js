// The sounds of a skin, for the play on the skins page. `fetchSound(name, sound)` gives an ArrayBuffer or null.

/** How loud the loudest moment of a sound becomes (1: full scale), for somebody's own play and for the pattern by itself. */
export const OWN_LEVEL = 0.1;
export const QUIET_LEVEL = 0.05;
const MOMENT_S = 0.05;
const CLICK_S = 0.05;

/** The loudest moment of a sound (1: full scale). Skins differ by far in how loud theirs are recorded. */
export function loudness(samples, sampleRate) {
  const size = Math.max(1, Math.round(sampleRate * MOMENT_S));
  let most = 0;
  for (let from = 0; from < samples.length; from += Math.ceil(size / 2)) {
    let sum = 0;
    for (let index = from; index < Math.min(samples.length, from + size); index += 1) sum += samples[index] ** 2;
    most = Math.max(most, sum / size);
  }
  return Math.sqrt(most);
}

export class SkinSounds {
  constructor(fetchSound) { this.fetchSound = fetchSound; this.context = null; this.skins = new Map(); this.muted = false; }

  /** Browsers let a page make sounds only after a click or a key, so everything waits for the first one. */
  start() {
    if (navigator.userActivation?.hasBeenActive === false) return;
    if (!this.context && 'AudioContext' in window) this.context = new window.AudioContext();
    if (this.context?.state === 'suspended') this.context.resume().catch(() => {});
  }

  /** The sounds of a skin. A short click stands in for the game's own hit sound where a skin brings none. */
  load(name, available) {
    if (!this.context || this.skins.has(name)) return;
    const sounds = new Map();
    const keep = (sound, buffer) => sounds.set(sound, { buffer, loud: loudness(buffer.getChannelData(0), buffer.sampleRate) });
    this.skins.set(name, sounds);
    if (!available.includes('hit')) keep('hit', this.click());
    for (const sound of available) {
      this.fetchSound(name, sound).then((data) => data && this.context.decodeAudioData(data)).then((buffer) => { if (buffer) keep(sound, buffer); }).catch(() => {});
    }
  }

  forget(name) { this.skins.delete(name); }

  /** Plays a sound in `after` seconds, never louder than it was recorded. */
  play(name, sound, { level = OWN_LEVEL, after = 0 } = {}) {
    const found = this.skins.get(name)?.get(sound);
    // While the browser still holds the sound back, hits would pile up and come all at once.
    if (!found?.loud || this.muted || this.context.state !== 'running') return;
    const source = this.context.createBufferSource();
    const gain = this.context.createGain();
    source.buffer = found.buffer; gain.gain.value = Math.min(1, level / found.loud);
    source.connect(gain); gain.connect(this.context.destination);
    source.start(this.context.currentTime + after);
  }

  click() {
    const { sampleRate } = this.context;
    const buffer = this.context.createBuffer(1, Math.ceil(sampleRate * CLICK_S), sampleRate);
    const data = buffer.getChannelData(0);
    for (let index = 0; index < data.length; index += 1) {
      const at = index / sampleRate;
      data[index] = Math.sin(at * Math.PI * 2 * (1500 - at * 9000)) * Math.exp(-at * 95) * 0.8;
    }
    return buffer;
  }
}
