import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeLzma } from '../src/lzma.js';

// Made with `xz --format=lzma -9`: size unknown, closed by an end marker, the way osu! can write it too.
const TEXT = '0|256|-500|0,-1|256|-500|0,16|100.5|200.25|1,16|110|210|1,-8|9|9|0,-12345|0|0|4711,';
const PACKED = 'XQAAAAT//////////wAYHwJDUQO0AFVX2FOrBI1oAoqPzM5XiU482Cvd3F3HPl9fC4ALZbjqWj1PQSRbLKzDG7/jXj77gISXx3eEUfzBTYA=';
const SIZE_OFFSET = 5;

function withSize(size: number): Buffer {
  const data = Buffer.from(PACKED, 'base64');
  data.writeBigUInt64LE(BigInt(size), SIZE_OFFSET);
  return data;
}

test('unpacks a stream of unknown size up to its end marker', () => {
  assert.equal(decodeLzma(Buffer.from(PACKED, 'base64'), 1024).toString(), TEXT);
});

test('unpacks a stream whose header names the size', () => {
  assert.equal(decodeLzma(withSize(TEXT.length), 1024).toString(), TEXT);
  assert.equal(decodeLzma(withSize(20), 1024).toString(), TEXT.slice(0, 20));
  assert.equal(decodeLzma(withSize(0), 1024).length, 0);
});

test('reads out of the middle of a larger buffer', () => {
  const packed = Buffer.from(PACKED, 'base64');
  const larger = Buffer.concat([Buffer.alloc(7, 0xaa), packed, Buffer.alloc(3)]);
  assert.equal(decodeLzma(larger.subarray(7, 7 + packed.length), 1024).toString(), TEXT);
});

test('never unpacks more than the limit', () => {
  assert.equal(decodeLzma(Buffer.from(PACKED, 'base64'), TEXT.length).toString(), TEXT);
  assert.throws(() => decodeLzma(Buffer.from(PACKED, 'base64'), TEXT.length - 1), /too large/);
  assert.throws(() => decodeLzma(withSize(TEXT.length), TEXT.length - 1), /too large/);
  assert.throws(() => decodeLzma(withSize(2 ** 50), 1024), /too large/);
});

test('rejects damaged streams instead of looping or reading past the end', () => {
  const packed = Buffer.from(PACKED, 'base64');
  assert.throws(() => decodeLzma(Buffer.alloc(0), 1024), /header is missing/);
  assert.throws(() => decodeLzma(packed.subarray(0, 12), 1024), /header is missing/);
  assert.throws(() => decodeLzma(packed.subarray(0, 40), 1024), /unexpected end/);
  assert.throws(() => decodeLzma(Buffer.concat([Buffer.from([225]), packed.subarray(1)]), 1024), /properties/);
  // The first byte of the range coder is always 0.
  const first = Buffer.from(packed); first[13] = 1;
  assert.throws(() => decodeLzma(first, 1024), /corrupt/);
  assert.throws(() => decodeLzma(withSize(TEXT.length + 1), 1024), /LZMA stream/);
  for (let at = 14; at < packed.length; at += 1) {
    const flipped = Buffer.from(packed); flipped[at] ^= 0x55;
    try { assert.ok(decodeLzma(flipped, 4096).length <= 4096); } catch (error) { assert.match(String(error), /LZMA stream/); }
  }
});
