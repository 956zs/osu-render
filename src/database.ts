import Database from 'better-sqlite3';
import type { BeatmapMetadata, BeatmapRow, JobStatus, RenderRow, ReplayMetadata } from './types.js';
import { DEFAULT_RENDER_OPTIONS, RESOLUTION_DIMENSIONS, type RenderOptions } from './render-options.js';
import { limits } from './config.js';
import { modsRate } from './danser-timeline.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS renders (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  status TEXT NOT NULL,
  progress INTEGER NOT NULL DEFAULT 0,
  replay_path TEXT NOT NULL,
  video_path TEXT,
  client_key TEXT NOT NULL,
  player_name TEXT,
  beatmap_checksum TEXT,
  beatmap_id INTEGER,
  beatmapset_id INTEGER,
  mods TEXT,
  width INTEGER NOT NULL,
  height INTEGER NOT NULL,
  fps INTEGER NOT NULL,
  encoder TEXT NOT NULL,
  options_json TEXT NOT NULL DEFAULT '{}',
  error_code TEXT,
  error_message TEXT,
  started_at INTEGER,
  completed_at INTEGER,
  expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS renders_queue_idx ON renders(status, created_at);
CREATE INDEX IF NOT EXISTS renders_client_idx ON renders(client_key, status);
CREATE TABLE IF NOT EXISTS beatmaps (
  checksum TEXT PRIMARY KEY,
  beatmap_id INTEGER NOT NULL,
  beatmapset_id INTEGER NOT NULL,
  map_path TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS local_beatmaps (
  md5 TEXT PRIMARY KEY,
  osu_path TEXT NOT NULL,
  set_dir TEXT NOT NULL,
  size INTEGER NOT NULL,
  mtime INTEGER NOT NULL,
  beatmap_id INTEGER,
  beatmapset_id INTEGER,
  title TEXT,
  artist TEXT,
  version TEXT,
  length_ms INTEGER
);
CREATE INDEX IF NOT EXISTS local_beatmaps_path_idx ON local_beatmaps(osu_path);
`;
const FINISHED_STATUSES = "'completed','failed','cancelled'";

/** Before danser: settings and order can still change. */
const WAITING_STATUSES = "'uploaded','resolving','downloading','queued'";
const ACTIVE_STATUSES = `${WAITING_STATUSES},'rendering','finalizing'`;

export class RenderDatabase {
  readonly db: Database.Database;

  constructor(databasePath: string, options: { readonly?: boolean } = {}) {
    if (options.readonly) {
      this.db = new Database(databasePath, { readonly: true, fileMustExist: true });
      this.db.pragma('busy_timeout = 2000');
      return;
    }
    this.db = new Database(databasePath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.exec(SCHEMA);
    this.migrateSchema();
  }

  createRender(input: {
    id: string;
    replayPath: string;
    clientKey: string;
    encoder: string;
    options?: Readonly<RenderOptions>;
    fileName?: string | null;
    rivalPath?: string | null;
  }): void {
    const now = Date.now();
    const options = input.options ?? DEFAULT_RENDER_OPTIONS;
    const dimensions = RESOLUTION_DIMENSIONS[options.resolution];
    this.db.prepare(`INSERT INTO renders (
      id, created_at, updated_at, status, replay_path, client_key, width, height, fps, encoder, options_json, file_name, rival_path, sort_key
    ) VALUES (?, ?, ?, 'uploaded', ?, ?, ?, ?, 60, ?, ?, ?, ?, MAX(?, (SELECT COALESCE(MAX(sort_key), 0) + 1 FROM renders)))`)
      .run(input.id, now, now, input.replayPath, input.clientKey, dimensions.width, dimensions.height,
        input.encoder, JSON.stringify(options), input.fileName ?? null, input.rivalPath ?? null, now);
  }

  private migrateSchema(): void {
    const columns = this.db.pragma('table_info(renders)') as Array<{ name: string }>;
    if (!columns.some((column) => column.name === 'options_json')) {
      this.db.exec("ALTER TABLE renders ADD COLUMN options_json TEXT NOT NULL DEFAULT '{}'");
    }
    this.addMissingColumns('renders', {
      beatmap_title: 'TEXT', beatmap_artist: 'TEXT', beatmap_version: 'TEXT', files_deleted_at: 'INTEGER',
      beatmap_creator: 'TEXT', beatmap_length: 'INTEGER', error_detail: 'TEXT', avg_speed: 'REAL',
      sort_key: 'INTEGER', replaced_by: 'TEXT', file_name: 'TEXT',
      played_at: 'INTEGER', rival_path: 'TEXT', rival_player: 'TEXT', rival_mods: 'TEXT',
    });
    this.db.exec('UPDATE renders SET sort_key = created_at WHERE sort_key IS NULL');
    this.addMissingColumns('beatmaps', { title: 'TEXT', artist: 'TEXT', version: 'TEXT', creator: 'TEXT', length: 'INTEGER' });
  }

  private addMissingColumns(table: 'renders' | 'beatmaps', wanted: Record<string, 'TEXT' | 'INTEGER' | 'REAL'>): void {
    const existing = new Set((this.db.pragma(`table_info(${table})`) as Array<{ name: string }>).map((column) => column.name));
    for (const [name, type] of Object.entries(wanted)) {
      if (!existing.has(name)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`);
    }
  }

  getRender(id: string): RenderRow | undefined {
    return this.db.prepare('SELECT * FROM renders WHERE id = ?').get(id) as RenderRow | undefined;
  }

  listQueued(): RenderRow[] {
    return this.db.prepare("SELECT * FROM renders WHERE status = 'queued' ORDER BY sort_key ASC")
      .all() as RenderRow[];
  }

  /** The first render whose map is here. One that still waits for its map does not hold up the others. */
  nextQueued(): RenderRow | undefined {
    return this.db.prepare("SELECT * FROM renders WHERE status = 'queued' ORDER BY sort_key ASC LIMIT 1").get() as RenderRow | undefined;
  }

  /** Puts the client's waiting renders in the order of `ids`. Places are only swapped among them; others keep theirs. */
  reorder(clientKey: string, ids: readonly string[]): void {
    const find = this.db.prepare(`SELECT id, sort_key FROM renders WHERE id = ? AND client_key = ? AND status IN (${WAITING_STATUSES})`);
    const place = this.db.prepare('UPDATE renders SET sort_key = ? WHERE id = ?');
    this.db.transaction(() => {
      const rows = [...new Set(ids)].map((id) => find.get(id, clientKey) as { id: string; sort_key: number } | undefined).filter((row) => row !== undefined);
      const places = rows.map((row) => row.sort_key).sort((left, right) => left - right);
      rows.forEach((row, index) => place.run(places[index], row.id));
    })();
  }

  /** Settings of a render that has not started. False when danser already works on it, or it has ended. */
  updateOptions(id: string, options: Readonly<RenderOptions>): boolean {
    const { width, height } = RESOLUTION_DIMENSIONS[options.resolution];
    return this.db.prepare(`UPDATE renders SET options_json = ?, width = ?, height = ?, updated_at = ?
      WHERE id = ? AND status IN (${WAITING_STATUSES})`).run(JSON.stringify(options), width, height, Date.now(), id).changes === 1;
  }

  waitingForClient(clientKey: string): RenderRow[] {
    return this.db.prepare(`SELECT * FROM renders WHERE client_key = ? AND status IN (${WAITING_STATUSES}) ORDER BY sort_key ASC`)
      .all(clientKey) as RenderRow[];
  }

  /** The failed or cancelled render leaves the list for the one started from it; diagnostics still know it. */
  markReplaced(id: string, by: string): void {
    this.db.prepare("UPDATE renders SET replaced_by = ?, updated_at = ? WHERE id = ? AND status IN ('failed','cancelled')").run(by, Date.now(), id);
  }

  /** Seconds of rendering per second of play: the median of the last finished renders of this size and speed. */
  renderRate(height: number, speedProfile: string, count: number): number | null {
    const rows = this.db.prepare(`SELECT completed_at - started_at AS ms, beatmap_length AS length, mods FROM renders
      WHERE status = 'completed' AND started_at IS NOT NULL AND beatmap_length > 0 AND rival_path IS NULL AND height = ?
      AND json_extract(options_json, '$.speedProfile') = ? ORDER BY completed_at DESC LIMIT ?`)
      .all(height, speedProfile, count) as Array<{ ms: number; length: number; mods: string | null }>;
    const rates = rows.map((row) => row.ms / 1000 / (row.length / modsRate(row.mods ?? ''))).sort((left, right) => left - right);
    return rates.length ? rates[Math.floor(rates.length / 2)] : null;
  }

  queuedCount(): number {
    const row = this.db.prepare("SELECT COUNT(*) AS count FROM renders WHERE status = 'queued'").get() as { count: number };
    return row.count;
  }

  activeCountForClient(clientKey: string): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS count FROM renders
      WHERE client_key = ? AND status IN (${ACTIVE_STATUSES})`).get(clientKey) as { count: number };
    return row.count;
  }

  activeCount(): number {
    const row = this.db.prepare(`SELECT COUNT(*) AS count FROM renders
      WHERE status IN (${ACTIVE_STATUSES})`).get() as { count: number };
    return row.count;
  }

  updateReplay(id: string, replay: ReplayMetadata, rival?: ReplayMetadata): void {
    this.db.prepare(`UPDATE renders SET
      updated_at = ?, player_name = ?, beatmap_checksum = ?, mods = ?, played_at = ?, rival_player = ?, rival_mods = ?, status = 'resolving'
      WHERE id = ?`).run(Date.now(), replay.playerName, replay.beatmapChecksum, replay.mods, replay.timestamp,
      rival?.playerName ?? null, rival?.mods ?? null, id);
  }

  withoutPlayTime(): Array<Pick<RenderRow, 'id' | 'replay_path'>> {
    return this.db.prepare(`SELECT id, replay_path FROM renders
      WHERE played_at IS NULL AND player_name IS NOT NULL AND files_deleted_at IS NULL`).all() as RenderRow[];
  }

  setPlayTime(id: string, playedAt: number): void {
    this.db.prepare('UPDATE renders SET played_at = ? WHERE id = ?').run(playedAt, id);
  }

  /** Unsubmitted local maps have no online ids (0 or -1 in the .osu); those are stored as NULL. */
  updateBeatmap(id: string, beatmap: BeatmapMetadata): void {
    this.db.prepare(`UPDATE renders SET updated_at = ?, beatmap_id = ?, beatmapset_id = ?,
      beatmap_title = ?, beatmap_artist = ?, beatmap_version = ?, beatmap_creator = ?, beatmap_length = ? WHERE id = ?`)
      .run(Date.now(), onlineId(beatmap.id), onlineId(beatmap.beatmapsetId),
        beatmap.title ?? null, beatmap.artist ?? null, beatmap.version ?? null, beatmap.creator ?? null,
        lengthSeconds(beatmap.totalLength), id);
  }

  /** False when the render has already finished: a cancelled one must not come back to life. */
  setStatus(id: string, status: JobStatus, progress?: number): boolean {
    const nextProgress = progress ?? this.getRender(id)?.progress ?? 0;
    const result = this.db.prepare(`UPDATE renders SET status = ?, progress = ?, updated_at = ?
      WHERE id = ? AND status NOT IN (${FINISHED_STATUSES})`).run(status, nextProgress, Date.now(), id);
    return result.changes === 1;
  }

  setProgress(id: string, progress: number): void {
    this.db.prepare("UPDATE renders SET progress = ?, updated_at = ? WHERE id = ? AND status = 'rendering'")
      .run(progress, Date.now(), id);
  }

  markRendering(id: string): boolean {
    const now = Date.now();
    const result = this.db.prepare(`UPDATE renders SET status = 'rendering', progress = 0,
      started_at = ?, updated_at = ?, error_code = NULL, error_message = NULL, error_detail = NULL, avg_speed = NULL
      WHERE id = ? AND status = 'queued'`).run(now, now, id);
    return result.changes === 1;
  }

  markCompleted(id: string, videoPath: string, expiresAt: number, avgSpeed: number | null = null): boolean {
    const now = Date.now();
    const result = this.db.prepare(`UPDATE renders SET status = 'completed', progress = 100, video_path = ?,
      completed_at = ?, expires_at = ?, updated_at = ?, avg_speed = ? WHERE id = ? AND status = 'finalizing'`)
      .run(videoPath, now, expiresAt, now, avgSpeed, id);
    return result.changes === 1;
  }

  /** `detail` is the redacted internal cause (internalErrorDetail); reports only, never the public API. */
  markFailed(id: string, code: string, message: string, detail: string | null = null): void {
    const now = Date.now();
    this.db.prepare(`UPDATE renders SET status = 'failed', error_code = ?, error_message = ?, error_detail = ?,
      completed_at = ?, updated_at = ?, expires_at = ? WHERE id = ?`)
      .run(code, message, detail, now, now, now + limits.videoRetentionMs, id);
  }

  cancel(id: string): void {
    const now = Date.now();
    this.db.prepare(`UPDATE renders SET status = 'cancelled', completed_at = ?, updated_at = ?, expires_at = ?
      WHERE id = ? AND status NOT IN ('completed','failed','cancelled')`).run(now, now, now + limits.videoRetentionMs, id);
  }

  /** Renders that have not started take over another encoder. */
  replaceEncoder(from: string, to: string): void {
    this.db.prepare(`UPDATE renders SET encoder = ?, updated_at = ?
      WHERE encoder = ? AND status IN (${WAITING_STATUSES})`).run(to, Date.now(), from);
  }

  queuePosition(id: string): number | null {
    const current = this.getRender(id);
    if (!current || current.status !== 'queued') return null;
    const row = this.db.prepare(`SELECT COUNT(*) AS count FROM renders
      WHERE status = 'queued' AND sort_key < ?`).get(current.sort_key) as { count: number };
    return row.count + 1;
  }

  /** After a stop: what danser worked on waits at its old place again. Answers the renders whose map has to be looked for. */
  recoverInterrupted(): RenderRow[] {
    this.db.prepare(`UPDATE renders SET status = 'queued', progress = 0, started_at = NULL, updated_at = ?
      WHERE status IN ('rendering','finalizing')`).run(Date.now());
    const rows = this.db.prepare("SELECT * FROM renders WHERE status IN ('uploaded','resolving','downloading') ORDER BY sort_key ASC").all() as RenderRow[];
    this.db.prepare("UPDATE renders SET status = 'resolving', progress = 0, updated_at = ? WHERE status IN ('uploaded','resolving','downloading')").run(Date.now());
    return rows;
  }

  findBeatmap(checksum: string): BeatmapRow | undefined {
    return this.db.prepare('SELECT * FROM beatmaps WHERE checksum = ?').get(checksum) as BeatmapRow | undefined;
  }

  findBeatmapset(beatmapsetId: number): BeatmapRow | undefined {
    return this.db.prepare('SELECT * FROM beatmaps WHERE beatmapset_id = ? ORDER BY last_used_at DESC LIMIT 1')
      .get(beatmapsetId) as BeatmapRow | undefined;
  }

  saveBeatmap(row: Omit<BeatmapRow, 'created_at' | 'last_used_at'>): void {
    const now = Date.now();
    this.db.prepare(`INSERT INTO beatmaps
      (checksum, beatmap_id, beatmapset_id, map_path, size_bytes, created_at, last_used_at, title, artist, version, creator, length)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(checksum) DO UPDATE SET beatmap_id=excluded.beatmap_id,
      beatmapset_id=excluded.beatmapset_id, map_path=excluded.map_path,
      size_bytes=excluded.size_bytes, last_used_at=excluded.last_used_at,
      title=excluded.title, artist=excluded.artist, version=excluded.version,
      creator=excluded.creator, length=excluded.length`)
      .run(row.checksum, row.beatmap_id, row.beatmapset_id, row.map_path, row.size_bytes, now, now,
        row.title ?? null, row.artist ?? null, row.version ?? null, row.creator ?? null, row.length ?? null);
  }

  touchBeatmap(checksum: string): void {
    this.db.prepare('UPDATE beatmaps SET last_used_at = ? WHERE checksum = ?').run(Date.now(), checksum);
  }

  listBeatmapsLru(): BeatmapRow[] {
    return this.db.prepare('SELECT * FROM beatmaps ORDER BY last_used_at ASC').all() as BeatmapRow[];
  }

  deleteBeatmap(checksum: string): void {
    this.db.prepare('DELETE FROM beatmaps WHERE checksum = ?').run(checksum);
  }

  activeBeatmapsetIds(): Set<number> {
    const rows = this.db.prepare(`SELECT DISTINCT beatmapset_id FROM renders
      WHERE status IN (${ACTIVE_STATUSES}) AND beatmapset_id IS NOT NULL`).all() as Array<{ beatmapset_id: number }>;
    return new Set(rows.map((row) => row.beatmapset_id));
  }

  /** Maps from the local Songs folder may have no set id; the checksum always names the map of a render. */
  activeBeatmapChecksums(): Set<string> {
    const rows = this.db.prepare(`SELECT DISTINCT beatmap_checksum FROM renders
      WHERE status IN (${ACTIVE_STATUSES}) AND beatmap_checksum IS NOT NULL`).all() as Array<{ beatmap_checksum: string }>;
    return new Set(rows.map((row) => row.beatmap_checksum));
  }

  expiredRenders(now: number): RenderRow[] {
    return this.db.prepare(`SELECT * FROM renders WHERE expires_at IS NOT NULL AND expires_at < ?
      AND status IN (${FINISHED_STATUSES}) AND files_deleted_at IS NULL`).all(now) as RenderRow[];
  }

  /** Renders that ended and whose files should still be there. */
  rendersWithFiles(): RenderRow[] {
    return this.db.prepare(`SELECT * FROM renders WHERE status IN (${FINISHED_STATUSES}) AND files_deleted_at IS NULL`).all() as RenderRow[];
  }

  /** The row stays so history can show the render with its files gone. */
  markFilesDeleted(id: string, now = Date.now()): void {
    this.db.prepare(`UPDATE renders SET files_deleted_at = ?, video_path = NULL, updated_at = ?
      WHERE id = ? AND status IN (${FINISHED_STATUSES}) AND files_deleted_at IS NULL`).run(now, now, id);
  }

  /**
   * Unfinished renders in the order of the queue, then the others, the last one that ended first. A failed or cancelled
   * one without files is over: it would only take the place of videos that are still there.
   */
  rendersForClient(clientKey: string, limit: number): RenderRow[] {
    if (!Number.isSafeInteger(limit) || limit <= 0) return [];
    return this.db.prepare(`SELECT * FROM renders WHERE client_key = ? AND replaced_by IS NULL
      AND NOT (status IN ('failed','cancelled') AND files_deleted_at IS NOT NULL)
      ORDER BY status IN (${ACTIVE_STATUSES}) DESC, CASE WHEN status IN (${ACTIVE_STATUSES}) THEN sort_key END ASC,
      COALESCE(completed_at, created_at) DESC, sort_key ASC LIMIT ?`).all(clientKey, limit) as RenderRow[];
  }

  recentRenders(limit: number): RenderRow[] {
    if (!Number.isSafeInteger(limit) || limit <= 0) return [];
    return this.db.prepare('SELECT * FROM renders ORDER BY created_at DESC, rowid DESC LIMIT ?').all(limit) as RenderRow[];
  }

  close(): void {
    this.db.close();
  }
}

/** Map length in whole seconds; anything else is stored as unknown. */
function lengthSeconds(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) && value >= 0 ? Math.round(value) : null;
}

function onlineId(value: number): number | null {
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}
