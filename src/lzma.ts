/**
 * Decoder for the LZMA "alone" container (.lzma): a .osr file keeps the cursor and key input in it and Node.js
 * has no LZMA of its own. Written from Igor Pavlov's public-domain LZMA specification.
 */

const PROB_BITS = 11;
const PROB_INIT = 1 << (PROB_BITS - 1);
const PROB_SHIFT = 5;
const RANGE_TOP = 2 ** 24;
const HEADER_BYTES = 13;
const UNKNOWN_SIZE = 0xffffffffffffffffn;
const STATES = 12;
const POS_STATES_MAX = 16;
const LENGTH_TO_POS_STATES = 4;
const END_POS_MODEL = 14;
const FULL_DISTANCES = 1 << (END_POS_MODEL >>> 1);
const ALIGN_BITS = 4;
const MATCH_MIN = 2;
const END_MARKER = 0xffffffff;
const GROW_START = 64 * 1024;

const probs = (count: number): Uint16Array => new Uint16Array(count).fill(PROB_INIT);

class RangeDecoder {
  private range = 0xffffffff;
  private code = 0;

  constructor(private readonly data: Uint8Array, private offset: number) {
    if (this.byte() !== 0) throw new Error('corrupt LZMA stream');
    for (let index = 0; index < 4; index += 1) this.code = ((this.code << 8) | this.byte()) >>> 0;
  }

  private byte(): number {
    if (this.offset >= this.data.length) throw new Error('unexpected end of LZMA stream');
    return this.data[this.offset++];
  }

  private normalize(): void {
    if (this.range >= RANGE_TOP) return;
    this.range = (this.range << 8) >>> 0;
    this.code = ((this.code << 8) | this.byte()) >>> 0;
  }

  bit(model: Uint16Array, index: number): number {
    const probability = model[index];
    const bound = (this.range >>> PROB_BITS) * probability;
    let bit: number;
    if (this.code < bound) {
      model[index] = probability + (((1 << PROB_BITS) - probability) >>> PROB_SHIFT);
      this.range = bound;
      bit = 0;
    } else {
      model[index] = probability - (probability >>> PROB_SHIFT);
      this.code -= bound;
      this.range -= bound;
      bit = 1;
    }
    this.normalize();
    return bit;
  }

  directBits(count: number): number {
    let result = 0;
    for (let index = 0; index < count; index += 1) {
      this.range >>>= 1;
      const bit = this.code >= this.range ? 1 : 0;
      if (bit) this.code -= this.range;
      this.normalize();
      result = result * 2 + bit;
    }
    return result;
  }

  tree(model: Uint16Array, bits: number, offset = 0): number {
    let node = 1;
    for (let index = 0; index < bits; index += 1) node = (node << 1) | this.bit(model, offset + node);
    return node - (1 << bits);
  }

  reverseTree(model: Uint16Array, bits: number, offset = 0): number {
    let node = 1;
    let symbol = 0;
    for (let index = 0; index < bits; index += 1) {
      const bit = this.bit(model, offset + node);
      node = (node << 1) | bit;
      symbol |= bit << index;
    }
    return symbol;
  }
}

class LengthDecoder {
  private readonly choice = probs(2);
  private readonly low = probs(POS_STATES_MAX * 8);
  private readonly middle = probs(POS_STATES_MAX * 8);
  private readonly high = probs(256);

  decode(range: RangeDecoder, posState: number): number {
    if (range.bit(this.choice, 0) === 0) return range.tree(this.low, 3, posState * 8);
    if (range.bit(this.choice, 1) === 0) return 8 + range.tree(this.middle, 3, posState * 8);
    return 16 + range.tree(this.high, 8);
  }
}

/** Unpacks a .lzma stream; throws when it is damaged or would grow past `maxBytes`. */
export function decodeLzma(data: Uint8Array, maxBytes: number): Buffer {
  if (data.length < HEADER_BYTES) throw new Error('LZMA header is missing');
  const properties = data[0];
  if (properties >= 9 * 5 * 5) throw new Error('invalid LZMA properties');
  const lc = properties % 9;
  const lp = Math.floor(properties / 9) % 5;
  const pb = Math.floor(properties / 45);
  const declared = Buffer.from(data.buffer, data.byteOffset, HEADER_BYTES).readBigUInt64LE(5);
  const known = declared !== UNKNOWN_SIZE;
  if (known && declared > BigInt(maxBytes)) throw new Error('LZMA stream is too large');
  const size = known ? Number(declared) : maxBytes;
  let out = Buffer.alloc(known ? size : Math.min(GROW_START, maxBytes));
  let length = 0;

  const range = new RangeDecoder(data, HEADER_BYTES);
  const literal = probs(0x300 << (lc + lp));
  const isMatch = probs(STATES * POS_STATES_MAX);
  const isRep = probs(STATES);
  const isRepG0 = probs(STATES);
  const isRepG1 = probs(STATES);
  const isRepG2 = probs(STATES);
  const isRep0Long = probs(STATES * POS_STATES_MAX);
  const posSlots = probs(LENGTH_TO_POS_STATES * 64);
  const positions = probs(1 + FULL_DISTANCES - END_POS_MODEL);
  const align = probs(1 << ALIGN_BITS);
  const lengths = new LengthDecoder();
  const repLengths = new LengthDecoder();
  let [rep0, rep1, rep2, rep3] = [0, 0, 0, 0];
  let state = 0;

  const reserve = (count: number): void => {
    if (length + count > size) throw new Error('LZMA stream is too large');
    if (length + count <= out.length) return;
    const grown = Buffer.alloc(Math.min(size, Math.max(out.length * 2, length + count)));
    out.copy(grown, 0, 0, length);
    out = grown;
  };

  while (!known || length < size) {
    const posState = length & ((1 << pb) - 1);
    if (range.bit(isMatch, state * POS_STATES_MAX + posState) === 0) {
      const previous = length > 0 ? out[length - 1] : 0;
      const base = 0x300 * (((length & ((1 << lp) - 1)) << lc) + (previous >>> (8 - lc)));
      let symbol = 1;
      if (state >= 7) {
        let match = out[length - rep0 - 1];
        do {
          const matchBit = (match >>> 7) & 1;
          match <<= 1;
          const bit = range.bit(literal, base + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | bit;
          if (matchBit !== bit) break;
        } while (symbol < 0x100);
      }
      while (symbol < 0x100) symbol = (symbol << 1) | range.bit(literal, base + symbol);
      reserve(1);
      out[length++] = symbol & 0xff;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
      continue;
    }
    let count: number;
    if (range.bit(isRep, state) !== 0) {
      if (length === 0) throw new Error('corrupt LZMA stream');
      if (range.bit(isRepG0, state) === 0) {
        if (range.bit(isRep0Long, state * POS_STATES_MAX + posState) === 0) {
          state = state < 7 ? 9 : 11;
          if (rep0 >= length) throw new Error('corrupt LZMA stream');
          reserve(1);
          out[length] = out[length - rep0 - 1];
          length += 1;
          continue;
        }
      } else {
        let distance: number;
        if (range.bit(isRepG1, state) === 0) distance = rep1;
        else {
          if (range.bit(isRepG2, state) === 0) distance = rep2;
          else { distance = rep3; rep3 = rep2; }
          rep2 = rep1;
        }
        rep1 = rep0;
        rep0 = distance;
      }
      count = repLengths.decode(range, posState);
      state = state < 7 ? 8 : 11;
    } else {
      rep3 = rep2; rep2 = rep1; rep1 = rep0;
      count = lengths.decode(range, posState);
      state = state < 7 ? 7 : 10;
      const slot = range.tree(posSlots, 6, Math.min(count, LENGTH_TO_POS_STATES - 1) * 64);
      if (slot < 4) rep0 = slot;
      else {
        const directBits = (slot >>> 1) - 1;
        const base = (2 | (slot & 1)) * 2 ** directBits;
        rep0 = slot < END_POS_MODEL
          ? base + range.reverseTree(positions, directBits, base - slot)
          : base + range.directBits(directBits - ALIGN_BITS) * (1 << ALIGN_BITS) + range.reverseTree(align, ALIGN_BITS);
      }
      if (rep0 === END_MARKER) {
        if (known) throw new Error('unexpected end of LZMA stream');
        break;
      }
    }
    count += MATCH_MIN;
    if (rep0 >= length) throw new Error('corrupt LZMA stream');
    if (known) count = Math.min(count, size - length);
    reserve(count);
    for (let index = 0; index < count; index += 1, length += 1) out[length] = out[length - rep0 - 1];
  }
  return out.subarray(0, length);
}
