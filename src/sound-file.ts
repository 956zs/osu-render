export interface SoundFile { type: string; body: Buffer }

const SIGNATURES: ReadonlyArray<readonly [string, (head: Buffer) => boolean]> = [
  ['audio/wav', (head) => head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WAVE'],
  ['audio/ogg', (head) => head.toString('latin1', 0, 4) === 'OggS'],
  ['audio/mpeg', (head) => head.toString('latin1', 0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)],
];

/** Sound type by content. Skins are downloads, and theirs often carry the wrong ending. */
export function soundType(data: Buffer): string | null {
  return SIGNATURES.find(([, matches]) => matches(data))?.[0] ?? null;
}
