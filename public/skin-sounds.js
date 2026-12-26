// The sounds of a skin, for the play on the skins page. `fetchSound(name, sound)` gives an ArrayBuffer or null.

const VOLUME = 0.45;
const CLICK_S = 0.05;

export class SkinSounds {
  constructor(fetchSound) { this.fetchSound = fetchSound; this.context = null; this.skins = new Map(); }

  /** Browsers let a page make sounds only after a click or a key, so everything waits for the first one. */
  start() {
    if (!this.context && 'AudioContext' in window) {
      this.context = new AudioContext();
      this.gain = this.context.createGain(); this.gain.gain.value = VOLUME; this.gain.connect(this.context.destination);
    }
    if (this.context?.state === 'suspended') this.context.resume().catch(() => {});
  }

  /** The sounds of a skin; what it does not bring is silent, and the built-in skin has a short click. */
  load(name, available) {
    if (!this.context || this.skins.has(name)) return;
    const sounds = new Map();
    this.skins.set(name, sounds);
    if (!available.length) { sounds.set('hit', this.click()); return; }
    for (const sound of available) {
      this.fetchSound(name, sound).then((data) => data && this.context.decodeAudioData(data)).then((buffer) => { if (buffer) sounds.set(sound, buffer); }).catch(() => {});
    }
  }

  forget(name) { this.skins.delete(name); }

  play(name, sound) {
    const buffer = this.skins.get(name)?.get(sound);
    if (!buffer) return;
    const source = this.context.createBufferSource();
    source.buffer = buffer; source.connect(this.gain); source.start();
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
