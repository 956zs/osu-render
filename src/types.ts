import type { EncoderKind, EncoderSetting, VideoEncoder } from './encoders.js';

export const JOB_STATUSES = [
  'uploaded', 'resolving', 'downloading', 'queued', 'rendering',
  'finalizing', 'completed', 'failed', 'cancelled',
] as const;

export type JobStatus = typeof JOB_STATUSES[number];

export interface ReplayMetadata {
  playMode: number;
  osuVersion: number;
  beatmapChecksum: string;
  playerName: string;
  replayChecksum: string;
  score: number;
  maxCombo: number;
  mods: string;
  timestamp: number;
  compressedReplayBytes: number;
}

export interface BeatmapMetadata {
  id: number;
  beatmapsetId: number;
  artist?: string;
  title?: string;
  version?: string;
  creator?: string;
  checksum?: string;
  totalLength?: number;
}

export interface RenderRow {
  id: string;
  created_at: number;
  updated_at: number;
  status: JobStatus;
  progress: number;
  replay_path: string;
  video_path: string | null;
  client_key: string;
  player_name: string | null;
  beatmap_checksum: string | null;
  beatmap_id: number | null;
  beatmapset_id: number | null;
  mods: string | null;
  width: number;
  height: number;
  fps: number;
  encoder: string;
  options_json: string;
  error_code: string | null;
  error_message: string | null;
  started_at: number | null;
  completed_at: number | null;
  expires_at: number | null;
  beatmap_title?: string | null;
  beatmap_artist?: string | null;
  beatmap_version?: string | null;
  beatmap_creator?: string | null;
  /** Map length in seconds. */
  beatmap_length?: number | null;
  /** Set once the video, replay and log were removed (retention or the user's request). */
  files_deleted_at?: number | null;
  /** Redacted internal cause of an unexpected failure; diagnostics and reports only, never the public API. */
  error_detail?: string | null;
  /** Average render speed danser reported (1 = real time); completed renders only. */
  avg_speed?: number | null;
  /** Place in the queue: lower renders first. */
  sort_key?: number | null;
  /** Id of the render that was started from this failed or cancelled one; the list shows only the new one. */
  replaced_by?: string | null;
  /** Name of the uploaded replay: what the list shows until the map is known, or when it cannot be found. */
  file_name?: string | null;
  /** When it was played (Unix ms). */
  played_at?: number | null;
  /** A battle: the replay of the second player on the same map, and what is known of it. */
  rival_path?: string | null;
  rival_player?: string | null;
  rival_mods?: string | null;
}

export interface BeatmapRow {
  checksum: string;
  beatmap_id: number;
  beatmapset_id: number;
  map_path: string;
  size_bytes: number;
  created_at: number;
  last_used_at: number;
  title?: string | null;
  artist?: string | null;
  version?: string | null;
  creator?: string | null;
  /** Map length in seconds. */
  length?: number | null;
}

export interface Paths {
  root: string;
  data: string;
  db: string;
  replays: string;
  temp: string;
  videos: string;
  songs: string;
  skins: string;
  danserOutput: string;
  danserSettings: string;
  logs: string;
  diagnostics: string;
}

export interface EncoderProbe {
  encoder: VideoEncoder;
  ok: boolean;
  durationMs: number;
  error?: string;
}

export type PreflightReason =
  | 'renderer_unavailable' | 'display_unavailable' | 'hardware_encoder_unavailable' | 'encoder_unavailable';

export interface PreflightResult {
  renderer: boolean;
  display: boolean;
  encoder: EncoderSetting;
  reason?: PreflightReason;
  probes: EncoderProbe[];
  displayDetail?: string;
}

export interface HealthSnapshot {
  status: 'ok' | 'degraded';
  renderer: boolean;
  display: boolean;
  encoder: EncoderSetting;
  encoderKind: EncoderKind;
  platform: NodeJS.Platform;
  queue: number;
  freeDiskBytes: number;
  reason?: string;
}

export interface RenderFinishedEvent {
  id: string;
  outcome: 'completed' | 'failed' | 'timeout';
}

/** Notified when a render ends (not when cancelled); must never throw or block the queue. */
export interface RenderReporter {
  renderFinished(event: RenderFinishedEvent): void;
}
