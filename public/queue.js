// The queue without the page: how renders are grouped and ordered, how long they take, and the files on their way to the
// server. No DOM in here; app.js draws it.

export const WAITING_STATUSES = ['uploaded', 'resolving', 'downloading', 'queued'];
export const RUNNING_STATUSES = ['rendering', 'finalizing'];
export const ENDED_STATUSES = ['completed', 'failed', 'cancelled'];
const FULL_CODES = ['TOO_MANY_REQUESTS', 'QUEUE_FULL'];
const FULL_RETRY_MS = 3000;

/** The lists of the page. Failed and cancelled renders without a replay cannot be started again: they are left out. */
export function groupsOf(items) {
  const groups = { running: [], waiting: [], unfinished: [], done: [], earlier: [] };
  for (const item of items) {
    if (RUNNING_STATUSES.includes(item.status)) groups.running.push(item);
    else if (WAITING_STATUSES.includes(item.status)) groups.waiting.push(item);
    else if (item.status === 'completed') groups[item.videoAvailable ? 'done' : 'earlier'].push(item);
    else if (!item.filesDeleted) groups.unfinished.push(item);
  }
  return groups;
}

/** What the page shows while nobody has picked a render: the one danser works on, else the next one, else the last one that ended. */
export function followed(items) {
  const { running, waiting, unfinished, done } = groupsOf(items);
  const ended = [...unfinished.slice(0, 1), ...done.slice(0, 1)].sort((left, right) => (right.completedAt ?? 0) - (left.completedAt ?? 0));
  return running[0] ?? waiting[0] ?? ended[0] ?? null;
}

/** danser writes the time left as 1h2m3s or 2:03. Seconds, or null for anything else. */
export function etaSeconds(eta) {
  const text = typeof eta === 'string' ? eta.trim() : '';
  const clock = /^(?:(\d+):)?(\d+):(\d+)$/.exec(text);
  const units = text ? /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/.exec(text) : null;
  if (!clock && !units) return null;
  const [hours, minutes, seconds] = (clock ?? units).slice(1).map((part) => Number(part ?? 0));
  return hours * 3600 + minutes * 60 + seconds;
}

/** Seconds until all waiting renders are done, or null while nobody can know. Renders without an estimate count as an average one. */
export function secondsLeft({ running, waiting }, parallel = 1) {
  const known = waiting.map((item) => item.estimateMs).filter((value) => value > 0);
  if (!waiting.length || !known.length) return null;
  const average = known.reduce((sum, value) => sum + value, 0) / known.length;
  const ahead = running.reduce((sum, item) => sum + (etaSeconds(item.eta) ?? 0), 0);
  return (ahead + known.length * average / 1000 + (waiting.length - known.length) * average / 1000) / Math.max(1, parallel);
}

/**
 * Song and difficulty from the name osu! gives an exported replay; any other name is shown as it is.
 * lazer: "player playing artist - title (mapper) [difficulty] (day_time)", stable: "player - artist - title [difficulty] (day) Osu".
 */
export function namesOfFile(fileName) {
  const name = String(fileName ?? '').replace(/\.osr$/i, '');
  const lazer = cut(name, ' playing ');
  const play = lazer ? cut(lazer[1].replace(/(?: \([\d_-]+\)){1,2}$/, ''), ') [') : null;
  const stable = cut(name.replace(/ \(\d{4}-\d\d-\d\d\) \S+$/, ''), ' [');
  const song = play ? withoutMapper(play[0]) : cut(stable?.[0] ?? '', ' - ')?.[1];
  const title = cut(song ?? '', ' - ')?.[1];
  const version = (play ?? stable)?.[1];
  return title && version?.endsWith(']') ? { title, version: version.slice(0, -1) } : { title: name || null, version: null };
}
function cut(text, at) {
  const place = text.indexOf(at);
  return place < 0 ? null : [text.slice(0, place), text.slice(place + at.length)];
}
/** "title (mapper" without its open bracket and what is in it; the mapper may have brackets too. */
function withoutMapper(text) {
  let open = 1;
  for (let place = text.length - 1; place >= 0; place -= 1) {
    if (text[place] === ')') open += 1;
    if (text[place] === '(') open -= 1;
    if (!open) return text.slice(0, place).trimEnd();
  }
  return text;
}

/** `ids` with one of them at another place. A place outside of the list means its end. */
export function moved(ids, id, place) {
  if (!ids.includes(id)) return ids;
  const others = ids.filter((other) => other !== id);
  const at = Math.max(0, Math.min(others.length, place));
  return [...others.slice(0, at), id, ...others.slice(at)];
}

/** Settings of `after` that differ from `before`, for plugins the single settings too. Those named in `mixed` always differ. */
export function changesBetween(before, after, mixed = new Set()) {
  const changed = {};
  for (const [key, value] of Object.entries(after)) if (key !== 'plugins' && (mixed.has(key) || value !== before?.[key])) changed[key] = value;
  for (const [id, values] of Object.entries(after.plugins ?? {})) {
    const different = Object.entries(values).filter(([key, value]) => mixed.has(`plugins.${id}.${key}`) || value !== before?.plugins?.[id]?.[key]);
    if (different.length) changed.plugins = { ...changed.plugins, [id]: Object.fromEntries(different) };
  }
  return changed;
}
/** `options` after such changes. */
export function withChanges(options, changes) {
  if (!changes.plugins) return { ...options, ...changes };
  const plugins = { ...options.plugins };
  for (const [id, values] of Object.entries(changes.plugins)) plugins[id] = { ...plugins[id], ...values };
  return { ...options, ...changes, plugins };
}
/** The settings that several renders share. Where they differ `options` has the value of `fallback` and `mixed` the name. */
export function sharedOptions(list, fallback) {
  const mixed = new Set();
  const shared = (name, read) => {
    const [first, ...others] = list.map(read);
    if (others.some((value) => value !== first)) { mixed.add(name); return read(fallback); }
    return first ?? read(fallback);
  };
  const options = {};
  for (const key of Object.keys(fallback)) if (key !== 'plugins') options[key] = shared(key, (one) => one[key]);
  options.plugins = {};
  for (const [id, key] of pluginSettings([fallback, ...list])) {
    options.plugins[id] = { ...options.plugins[id], [key]: shared(`plugins.${id}.${key}`, (one) => one.plugins?.[id]?.[key]) };
  }
  return { options, mixed };
}
/** Every [plugin, setting] that is in one of them, always in the same order. */
function pluginSettings(list) {
  const names = list.flatMap(({ plugins }) => Object.entries(plugins ?? {}).flatMap(([id, values]) => Object.keys(values).map((key) => `${id}.${key}`)));
  return [...new Set(names)].sort().map((name) => name.split('.'));
}

/**
 * Files on their way to the server, sent one after the other so that the queue keeps their order.
 * `send(file)` answers `{ id }`, or `{ error, status }` when the server says no; it throws when there is no connection.
 */
export class UploadLine {
  constructor({ send, onChange, onSent, retryMs = FULL_RETRY_MS }) {
    this.send = send; this.onChange = onChange; this.onSent = onSent; this.retryMs = retryMs;
    this.files = []; this.count = 0; this.busy = false; this.timer = null;
  }

  /** Files that still have to be sent. */
  get open() { return this.files.filter((entry) => !entry.error); }

  get failed() { return this.files.filter((entry) => entry.error); }

  add(files) {
    for (const file of files) { this.count += 1; this.files.push({ key: `file-${this.count}`, file, name: file.name, error: null, again: false }); }
    this.onChange(); this.next();
  }

  /** A file that cannot be a replay is listed with its reason and never sent. */
  refuse(file, error) {
    this.count += 1;
    this.files.push({ key: `file-${this.count}`, file, name: file.name, error, again: false });
    this.onChange();
  }

  remove(key) { this.files = this.files.filter((entry) => entry.key !== key); this.onChange(); }

  /** Sends failed files again, at the end of the line. */
  retry(entries) {
    for (const entry of entries) { entry.error = null; entry.again = false; }
    this.files = [...this.files.filter((entry) => !entries.includes(entry)), ...entries];
    this.onChange(); this.next();
  }

  async next() {
    clearTimeout(this.timer);
    const entry = this.open[0];
    if (this.busy || !entry) return;
    this.busy = true;
    let answer;
    try { answer = await this.send(entry.file); } catch { answer = { error: { key: 'job.uploadFailed' }, lost: true }; }
    this.busy = false;
    // Without a token nothing is lost: the line goes on once there is one.
    if (answer.status === 401) return;
    if (FULL_CODES.includes(answer.error?.code)) { this.timer = setTimeout(() => this.next(), this.retryMs); return; }
    if (answer.id) {
      const wanted = this.files.includes(entry);
      this.files = this.files.filter((other) => other !== entry);
      this.onSent(answer.id, entry, wanted);
    } else {
      entry.error = answer.error ?? { key: 'job.uploadFailed' };
      entry.again = answer.lost === true || (answer.status ?? 0) >= 500;
    }
    this.onChange(); this.next();
  }
}
