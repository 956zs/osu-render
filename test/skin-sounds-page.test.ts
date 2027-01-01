import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

interface Sounds {
  muted: boolean; context: FakeContext | null;
  start(): void; load(name: string, available: string[]): void; forget(name: string): void;
  play(name: string, sound: string, how?: { level?: number; after?: number }): void;
}
interface SoundsPage {
  OWN_LEVEL: number; QUIET_LEVEL: number;
  loudness(samples: Float32Array | number[], sampleRate: number): number;
  SkinSounds: new (fetchSound: (name: string, sound: string) => Promise<Float32Array | null>) => Sounds;
}
const { OWN_LEVEL, QUIET_LEVEL, loudness, SkinSounds } = await import(pathToFileURL(path.resolve('public/skin-sounds.js')).href) as SoundsPage;
const RATE = 1000;

const bufferOf = (samples: Float32Array, sampleRate = RATE) => ({ sampleRate, getChannelData: () => samples });
class FakeContext {
  state = 'running'; currentTime = 10; sampleRate = RATE; destination = {};
  played: Array<{ gain: number; at: number }> = [];
  createBuffer(_channels: number, length: number, sampleRate: number) { return bufferOf(new Float32Array(length), sampleRate); }
  async decodeAudioData(samples: Float32Array) { if (!samples.length) throw new Error('no sound'); return bufferOf(samples); }
  createGain() { return { gain: { value: 1 }, connect() {} }; }
  createBufferSource() {
    let gain = { gain: { value: 1 } };
    return { buffer: null, connect: (node: typeof gain) => { gain = node; }, start: (at: number) => { this.played.push({ gain: gain.gain.value, at }); } };
  }
  async resume() { this.state = 'running'; }
}
Object.assign(globalThis, { window: { AudioContext: FakeContext } });

async function soundsWith(files: Record<string, Float32Array | null>, available = Object.keys(files)) {
  const sounds = new SkinSounds(async (_name, sound) => files[sound]);
  sounds.start(); sounds.load('skin', available);
  await new Promise((resolve) => setImmediate(resolve));
  return { sounds, played: sounds.context!.played };
}
const tone = (height: number, length = 200) => new Float32Array(length).fill(height);

test('loudness is that of the loudest moment, whatever silence follows', () => {
  assert.equal(loudness([], RATE), 0);
  assert.equal(loudness(new Float32Array(500), RATE), 0);
  assert.ok(Math.abs(loudness(tone(0.5), RATE) - 0.5) < 1e-6);
  assert.ok(Math.abs(loudness(Float32Array.from([...tone(0.5), ...new Float32Array(2000)]), RATE) - 0.5) < 1e-6);
  assert.ok(loudness(tone(1, 5), RATE) < 0.5, 'a crack of a few milliseconds is not loud');
});

test('a loud skin and a quiet one sound alike, and the pattern by itself is softer than an own hit', async () => {
  assert.ok(QUIET_LEVEL < OWN_LEVEL && OWN_LEVEL <= 0.15);
  for (const height of [1, 0.2]) {
    const { sounds, played } = await soundsWith({ hit: tone(height) });
    sounds.play('skin', 'hit'); sounds.play('skin', 'hit', { level: QUIET_LEVEL, after: 0.1 });
    assert.deepEqual(played.map(({ gain }) => Number((gain * height).toFixed(4))), [OWN_LEVEL, QUIET_LEVEL]);
    assert.deepEqual(played.map(({ at }) => at), [10, 10.1]);
  }
});

test('a sound is never made louder than it was recorded', async () => {
  const { sounds, played } = await soundsWith({ hit: tone(0.01) });
  sounds.play('skin', 'hit');
  assert.equal(played[0].gain, 1);
});

test('a skin without a hit sound has the click, one whose sound is broken is silent', async () => {
  const bare = await soundsWith({});
  bare.sounds.play('skin', 'hit'); bare.sounds.play('skin', 'break');
  assert.equal(bare.played.length, 1);
  for (const broken of [null, new Float32Array(0)]) {
    const { sounds, played } = await soundsWith({ hit: broken });
    sounds.play('skin', 'hit');
    assert.equal(played.length, 0);
  }
});

test('nothing is heard while muted, before the browser allows it, or from a skin that is not loaded', async () => {
  const { sounds, played } = await soundsWith({ hit: tone(1) });
  sounds.muted = true; sounds.play('skin', 'hit');
  sounds.muted = false; sounds.context!.state = 'suspended'; sounds.play('skin', 'hit');
  sounds.context!.state = 'running'; sounds.play('another', 'hit');
  sounds.forget('skin'); sounds.play('skin', 'hit');
  new SkinSounds(async () => null).play('skin', 'hit');
  assert.equal(played.length, 0);
});
