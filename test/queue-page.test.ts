import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

interface Item { id: string; status: string; videoAvailable?: boolean; filesDeleted?: boolean; completedAt?: number; estimateMs?: number | null; eta?: string | null }
interface Groups { running: Item[]; waiting: Item[]; unfinished: Item[]; done: Item[]; earlier: Item[] }
interface Entry { key: string; name: string; error: object | null; again: boolean }
interface Line { files: Entry[]; open: Entry[]; failed: Entry[]; add(files: object[]): void; refuse(file: object, error: object): void; remove(key: string): void; retry(entries: Entry[]): void; next(): Promise<void> }
interface QueuePage {
  groupsOf(items: Item[]): Groups;
  followed(items: Item[]): Item | null;
  etaSeconds(eta: unknown): number | null;
  secondsLeft(groups: Partial<Groups>, parallel?: number): number | null;
  moved(ids: string[], id: string, place: number): string[];
  namesOfFile(fileName: unknown): { title: string | null; version: string | null };
  changesBetween(before: object | null, after: object, mixed?: Set<string>): object;
  withChanges(options: object, changes: object): object;
  sharedOptions(list: object[], fallback: object): { options: object; mixed: Set<string> };
  UploadLine: new (options: { send(file: { name: string }): Promise<object>; onChange(): void; onSent(id: string, entry: Entry, wanted: boolean): void; retryMs?: number }) => Line;
}
// The page has no bundler: public/queue.js is imported here as the browser imports it.
const page = await import(pathToFileURL(path.resolve('public/queue.js')).href) as QueuePage;

const item = (id: string, status: string, more: Partial<Item> = {}): Item => ({ id, status, filesDeleted: false, videoAvailable: status === 'completed', ...more });
const until = async (done: () => boolean): Promise<void> => { for (let tries = 0; !done() && tries < 200; tries += 1) await new Promise((resolve) => setTimeout(resolve, 5)); assert.ok(done()); };

test('renders are listed by what can be done with them', () => {
  const groups = page.groupsOf([
    item('r', 'rendering'), item('f', 'finalizing'), item('q', 'queued'), item('u', 'uploaded'), item('s', 'resolving'), item('w', 'downloading'),
    item('done', 'completed'), item('gone', 'completed', { videoAvailable: false, filesDeleted: true }),
    item('bad', 'failed'), item('stopped', 'cancelled'), item('cleared', 'cancelled', { filesDeleted: true }),
  ]);
  assert.deepEqual(Object.fromEntries(Object.entries(groups).map(([name, items]) => [name, (items as Item[]).map(({ id }) => id)])),
    { running: ['r', 'f'], waiting: ['q', 'u', 's', 'w'], unfinished: ['bad', 'stopped'], done: ['done'], earlier: ['gone'] });
  assert.deepEqual(page.groupsOf([]), { running: [], waiting: [], unfinished: [], done: [], earlier: [] });
});

test('without a choice the page follows danser, then the next render, then the last one that ended', () => {
  const [running, waiting, done, bad] = [item('r', 'rendering'), item('w', 'queued'), item('d', 'completed', { completedAt: 5 }), item('b', 'failed', { completedAt: 9 })];
  assert.equal(page.followed([done, waiting, running])?.id, 'r');
  assert.equal(page.followed([done, waiting])?.id, 'w');
  assert.equal(page.followed([done, bad])?.id, 'b');
  assert.equal(page.followed([{ ...done, completedAt: 10 }, bad])?.id, 'd');
  assert.equal(page.followed([item('gone', 'completed', { videoAvailable: false })]), null);
  assert.equal(page.followed([]), null);
});

test('time left in both ways danser writes it', () => {
  for (const [eta, seconds] of [['1m5s', 65], ['59s', 59], ['1h2m3s', 3723], ['2:03', 123], ['1:02:03', 3723], [' 0s ', 0], ['', null], ['soon', null], [null, null], [5, null]] as const) {
    assert.equal(page.etaSeconds(eta), seconds, String(eta));
  }
});

test('the time of the whole queue counts unknown maps as average ones', () => {
  const waiting = [item('a', 'queued', { estimateMs: 60_000 }), item('b', 'queued', { estimateMs: 120_000 }), item('c', 'resolving', { estimateMs: null })];
  assert.equal(page.secondsLeft({ running: [], waiting }), 270);
  assert.equal(page.secondsLeft({ running: [item('r', 'rendering', { eta: '30s' })], waiting }), 300);
  assert.equal(page.secondsLeft({ running: [item('r', 'rendering', { eta: '30s' })], waiting }, 2), 150);
  assert.equal(page.secondsLeft({ running: [], waiting: [item('c', 'resolving', { estimateMs: null })] }), null);
  assert.equal(page.secondsLeft({ running: [], waiting: [] }), null);
});

test('one render moves, the others keep their order', () => {
  assert.deepEqual(page.moved(['a', 'b', 'c', 'd'], 'c', 0), ['c', 'a', 'b', 'd']);
  assert.deepEqual(page.moved(['a', 'b', 'c', 'd'], 'a', 2), ['b', 'c', 'a', 'd']);
  assert.deepEqual(page.moved(['a', 'b'], 'a', 99), ['b', 'a']);
  assert.deepEqual(page.moved(['a', 'b'], 'b', -5), ['b', 'a']);
  assert.deepEqual(page.moved(['a', 'b'], 'x', 0), ['a', 'b']);
});

test('only settings that changed are sent', () => {
  assert.deepEqual(page.changesBetween({ a: 1, b: 'x', c: true }, { a: 1, b: 'y', c: true }), { b: 'y' });
  assert.deepEqual(page.changesBetween({ a: 1 }, { a: 1 }), {});
  assert.deepEqual(page.changesBetween(null, { a: 1 }), { a: 1 });
  assert.deepEqual(page.changesBetween({ a: 1, b: 2 }, { b: 2 }), {}, 'what a control does not say is no change');
  assert.deepEqual(page.changesBetween({ a: 1, b: 2 }, { a: 1, b: 2 }, new Set(['a'])), { a: 1 }, 'the renders do not agree on it');
  const keys = { enabled: true, size: 3 };
  assert.deepEqual(page.changesBetween({ plugins: { keys } }, { plugins: { keys: { size: 3, enabled: true } } }), {}, 'the order does not matter');
  assert.deepEqual(page.changesBetween({ plugins: { keys } }, { plugins: { keys: { ...keys, size: 5 } } }), { plugins: { keys: { size: 5 } } });
  assert.deepEqual(page.changesBetween({ plugins: { keys } }, { plugins: { keys } }, new Set(['plugins.keys.size'])), { plugins: { keys: { size: 3 } } });
});

test('a change leaves the other settings alone, those of plugins too', () => {
  const options = { a: 1, b: 2, plugins: { keys: { enabled: true, size: 3 } } };
  assert.deepEqual(page.withChanges(options, { b: 5 }), { ...options, b: 5 });
  assert.deepEqual(page.withChanges(options, { plugins: { keys: { size: 9 }, cam: { enabled: true } } }), { a: 1, b: 2, plugins: { keys: { enabled: true, size: 9 }, cam: { enabled: true } } });
  assert.deepEqual(page.withChanges({}, { a: 1 }), { a: 1 });
  assert.deepEqual(options.plugins, { keys: { enabled: true, size: 3 } });
});

test('several renders are shown with what they have in common', () => {
  const next = { a: 1, b: 2, plugins: { keys: { size: 3 } } };
  const [one, other] = [{ a: 7, b: 2, plugins: { keys: { size: 3 } } }, { a: 7, b: 5, plugins: { keys: { size: 4 } } }];
  assert.deepEqual(page.sharedOptions([], next), { options: next, mixed: new Set() }, 'nothing waits');
  assert.deepEqual(page.sharedOptions([one], next), { options: one, mixed: new Set() }, 'the only one that waits is shown as it is');
  assert.deepEqual(page.sharedOptions([one, other], next), { options: { a: 7, b: 2, plugins: { keys: { size: 3 } } }, mixed: new Set(['b', 'plugins.keys.size']) });
  assert.deepEqual(page.sharedOptions([{ a: 7 }], next).options, { ...next, a: 7 }, 'a setting that an older render does not have');
});

function uploads(answers: Record<string, Array<object | Error>>, retryMs = 5) {
  const sent: string[] = [];
  const done: Array<[string, string, boolean]> = [];
  let atOnce = 0;
  let most = 0;
  const line = new page.UploadLine({
    retryMs, onChange: () => undefined, onSent: (id, entry, wanted) => { done.push([id, entry.name, wanted]); },
    send: async (file) => {
      sent.push(file.name); atOnce += 1; most = Math.max(most, atOnce);
      await new Promise((resolve) => setTimeout(resolve, 2));
      atOnce -= 1;
      const answer = answers[file.name]?.shift() ?? { id: `id-${file.name}` };
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  return { line, sent, done, most: () => most };
}
const files = (...names: string[]): object[] => names.map((name) => ({ name }));

test('files are sent one after the other, and a broken one does not stop the rest', async () => {
  const { line, sent, done, most } = uploads({ b: [{ error: { code: 'INVALID_REPLAY' }, status: 400 }] });
  line.add(files('a', 'b', 'c'));
  await until(() => done.length === 2);
  assert.deepEqual(sent, ['a', 'b', 'c']);
  assert.equal(most(), 1);
  assert.deepEqual(line.failed.map((entry) => [entry.name, entry.again]), [['b', false]], 'the same file would fail again');
  assert.deepEqual(line.open, []);
});

test('a full server gets the same file again after a while, in the same order', async () => {
  const { line, sent, done } = uploads({ a: [{ error: { code: 'QUEUE_FULL' }, status: 429 }, { error: { code: 'TOO_MANY_REQUESTS' }, status: 429 }] });
  line.add(files('a', 'b'));
  await until(() => done.length === 2);
  assert.deepEqual(sent, ['a', 'a', 'a', 'b']);
  assert.deepEqual(line.files, []);
});

test('without a connection the files stay and can be sent again', async () => {
  const { line, done } = uploads({ a: [new Error('offline')], b: [{ error: { code: 'STORAGE_LOW' }, status: 507 }] });
  line.add(files('a', 'b'));
  await until(() => line.failed.length === 2);
  assert.deepEqual(line.failed.map((entry) => entry.again), [true, true]);
  line.retry(line.failed);
  await until(() => done.length === 2);
  assert.deepEqual(done.map(([, name]) => name), ['a', 'b']);
});

test('a missing token stops the line until it goes on', async () => {
  const { line, sent, done } = uploads({ a: [{ error: { code: 'UNAUTHORIZED' }, status: 401 }] });
  line.add(files('a', 'b'));
  await until(() => sent.length === 1 && line.open.length === 2);
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.deepEqual(sent, ['a']);
  await line.next();
  await until(() => done.length === 2);
});

test('the song and the difficulty are read from the names osu! gives replays', () => {
  const read = (name: unknown) => { const { title, version } = page.namesOfFile(name); return [title, version]; };
  assert.deepEqual(read("n1cat playing 3R2 - Bunny Panic!!! (Kyubey) [Noz's Insane] (2025-08-31_16-48).osr"), ['Bunny Panic!!!', "Noz's Insane"]);
  assert.deepEqual(read('n1cat playing Aziya - bbydoll (nightcore & cut ver.) (riot1133) [love me] (2026-01-28_15-47).osr'), ['bbydoll (nightcore & cut ver.)', 'love me']);
  assert.deepEqual(read('n1cat playing  - Star (izzclay) [wow] (2026-11-01_12-32).osr'), ['Star', 'wow']);
  assert.deepEqual(read('n1cat playing A - B - C (mapper (x)) [4K [hard]] (2026-11-01_12-32) (1).osr'), ['B - C', '4K [hard]']);
  assert.deepEqual(read("n0c4t - Foxeru - A Fool Moon Ronaldo [Arsen's TUTU] (2026-04-24) Osu.osr"), ['A Fool Moon Ronaldo', "Arsen's TUTU"]);
  assert.deepEqual(read('n0c4t - Altermis & takehirotei - Christmas Slop [Insane] (2026-04-26) Osu-1.osr'), ['Christmas Slop', 'Insane']);
  assert.deepEqual(read('replay-osu_4412.OSR'), ['replay-osu_4412', null]);
  for (const none of [undefined, null, '', '.osr']) assert.deepEqual(read(none), [null, null]);
});

test('a long made-up file name is read at once', () => {
  const start = performance.now();
  for (const name of [`a playing b - ${'('.repeat(4000)}`, `a playing b - c ${'()'.repeat(4000)}`, `a - b - ${'- ['.repeat(4000)}`, `a playing ${' - '.repeat(4000)}`]) page.namesOfFile(name);
  assert.ok(performance.now() - start < 500);
});

test('a file removed while it is sent says so, a refused one is never sent', async () => {
  const { line, sent, done } = uploads({});
  line.add(files('a'));
  line.remove(line.files[0].key);
  line.refuse({ name: 'x.zip' }, { code: 'INVALID_REPLAY' });
  await until(() => done.length === 1);
  assert.deepEqual(done, [['id-a', 'a', false]]);
  assert.deepEqual([sent, line.failed.map((entry) => entry.name)], [['a'], ['x.zip']]);
});
