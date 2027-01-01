import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { parseReplayBuffer } from '../src/replay.js';
import { CHECKSUM, buildReplay } from './scene-files.js';

interface Replay { mode: number; checksum: string; player: string; mods: string; playedAt: number }
interface Pick { id?: string; file?: object; checksum: string; mode?: number; player?: string; playedAt?: number }
interface Item { id: string; player?: string; playedAt?: number | null; rival?: object | null; filesDeleted?: boolean; beatmap?: { checksum: string | null } | null }
interface BattlePage {
  readReplay(buffer: ArrayBuffer): Replay | null;
  Picks: new () => { sides: Array<Pick | null>; ready: boolean; full: boolean; map: string | null; problem: { code: string } | null;
    put(pick: Pick, side?: number): void; clear(side: number): void; offers(items: Item[]): Item[] };
}
// The page has no bundler: public/battle.js is imported here as the browser imports it.
const { readReplay, Picks } = await import(pathToFileURL(path.resolve('public/battle.js')).href) as BattlePage;

const bytes = (data: Buffer): ArrayBuffer => data.buffer.slice(data.byteOffset, data.byteOffset + data.length) as ArrayBuffer;

test('the page reads the same from a replay as the server', () => {
  for (const parts of [{}, { player: 'ネコ cat', mods: 0 }, { player: 'x'.repeat(100), mods: 8 + 16 + 64 + 512, playMode: 3 }, { mods: 1 + 2 + 128 + 1024 }]) {
    const data = buildReplay(parts);
    const { playMode, beatmapChecksum, playerName, mods, timestamp } = parseReplayBuffer(data);
    assert.deepEqual(readReplay(bytes(data)), { mode: playMode, checksum: beatmapChecksum, player: playerName, mods, playedAt: timestamp });
  }
});

test('what is no replay is no replay', () => {
  const data = buildReplay();
  for (const broken of [Buffer.alloc(0), Buffer.from('text'), data.subarray(0, 60), Buffer.alloc(4096, 0xff), Buffer.alloc(4096)]) {
    assert.equal(readReplay(bytes(broken)), null);
  }
});

test('two picks of the same map are ready, in the order they were put', () => {
  const picks = new Picks();
  assert.deepEqual([picks.ready, picks.full, picks.map, picks.problem], [false, false, null, null]);
  picks.put({ id: 'a', checksum: CHECKSUM }); picks.put({ id: 'b', checksum: CHECKSUM });
  assert.deepEqual([picks.sides.map((pick) => pick?.id), picks.ready, picks.map], [['a', 'b'], true, CHECKSUM]);
  picks.put({ id: 'c', checksum: CHECKSUM });
  assert.deepEqual(picks.sides.map((pick) => pick?.id), ['a', 'c'], 'a third one takes the place of the second');
  picks.put({ id: 'd', checksum: CHECKSUM }, 0);
  picks.clear(1);
  assert.deepEqual([picks.sides.map((pick) => pick?.id), picks.ready], [['d', undefined], false]);
});

test('the page says at once what cannot battle', () => {
  const picks = new Picks();
  picks.put({ id: 'a', checksum: CHECKSUM }); picks.put({ id: 'b', checksum: 'f'.repeat(32) });
  assert.deepEqual([picks.problem, picks.ready], [{ code: 'BATTLE_OTHER_MAP' }, false]);
  picks.put({ file: {}, checksum: CHECKSUM, mode: 3 });
  assert.deepEqual(picks.problem, { code: 'UNSUPPORTED_MODE' });
});

test('renders are offered while their replay is there, of the same map once there is one', () => {
  const other = 'f'.repeat(32);
  const render = (id: string, checksum: string | null, more: Partial<Item> = {}): Item => ({ id, player: 'p', beatmap: { checksum }, filesDeleted: false, rival: null, ...more });
  const items = [render('a', CHECKSUM), render('b', CHECKSUM), render('c', other), render('battle', CHECKSUM, { rival: {} }),
    render('gone', CHECKSUM, { filesDeleted: true }), render('no map', null), { id: 'new' }];
  const picks = new Picks();
  assert.deepEqual(picks.offers(items).map(({ id }) => id), ['a', 'b', 'c']);
  picks.put({ id: 'a', checksum: CHECKSUM });
  assert.deepEqual(picks.offers(items).map(({ id }) => id), ['b']);
});

test('a play that was rendered more than once is offered once, and not at all once it is picked', () => {
  const render = (id: string, playedAt: number | null, player = 'p'): Item => ({ id, player, playedAt, beatmap: { checksum: CHECKSUM } });
  const items = [render('a', 5), render('a again', 5), render('b', 6), render('other player', 5, 'q'), render('old', null), render('old too', null)];
  const picks = new Picks();
  assert.deepEqual(picks.offers(items).map(({ id }) => id), ['a', 'b', 'other player', 'old', 'old too']);
  picks.put({ file: {}, checksum: CHECKSUM, player: 'p', playedAt: 5 });
  assert.deepEqual(picks.offers(items).map(({ id }) => id), ['b', 'other player', 'old', 'old too']);
});
