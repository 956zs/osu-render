import { readFile, readdir, realpath, stat } from 'node:fs/promises';
import path from 'node:path';

export interface ImageFile { type: string; body: Buffer }

const SIGNATURES: ReadonlyArray<readonly [string, (head: Buffer) => boolean]> = [
  ['image/png', (head) => head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['image/jpeg', (head) => head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))],
  ['image/gif', (head) => /^GIF8[79]a$/.test(head.toString('latin1', 0, 6))],
  ['image/webp', (head) => head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP'],
  ['image/bmp', (head) => head.toString('latin1', 0, 2) === 'BM'],
];

/** Picture type by content. Maps and skins are downloads: a file called bg.jpg may hold anything. */
export function imageType(data: Buffer): string | null {
  return SIGNATURES.find(([, matches]) => matches(data))?.[0] ?? null;
}

/**
 * Finds `relative` (as a map or a skin writes it: either slash, any letter case) inside `root`. Null when it is
 * missing, is not a regular file, or leads out of `root`.
 */
export async function findInside(root: string, relative: string): Promise<string | null> {
  const segments = relative.replace(/\\/g, '/').split('/');
  if (segments.some((segment) => segment === '' || segment === '.' || segment === '..' || segment.includes('\0'))) return null;
  try {
    let current = root;
    for (const segment of segments) {
      const entries = await readdir(current);
      const name = entries.includes(segment) ? segment : entries.find((entry) => entry.toLowerCase() === segment.toLowerCase());
      if (name === undefined) return null;
      current = path.join(current, name);
    }
    const [base, target] = await Promise.all([realpath(root), realpath(current)]);
    return target.startsWith(base + path.sep) && (await stat(target)).isFile() ? target : null;
  } catch { return null; }
}

/** The picture at `file`; null when it is no picture or larger than `maxBytes`. */
export async function readImage(file: string, maxBytes: number): Promise<ImageFile | null> {
  if ((await stat(file)).size > maxBytes) return null;
  const body = await readFile(file);
  const type = imageType(body);
  return type ? { type, body } : null;
}
