import assert from 'node:assert/strict';
import test from 'node:test';
import { soundType } from '../src/sound-file.js';
import { PNG, WAV } from './scene-files.js';

test('sound types by content', () => {
  assert.equal(soundType(WAV), 'audio/wav');
  assert.equal(soundType(Buffer.from('OggS rest')), 'audio/ogg');
  assert.equal(soundType(Buffer.from('ID3 rest')), 'audio/mpeg');
  assert.equal(soundType(Buffer.from([0xff, 0xfb, 0x90, 0])), 'audio/mpeg');
});

test('anything else is no sound', () => {
  for (const data of [Buffer.alloc(0), Buffer.from([0xff]), Buffer.from('RIFF....WEBP'), Buffer.from('<html>'), PNG]) assert.equal(soundType(data), null);
});
