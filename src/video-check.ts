/** Whether ffprobe finds a picture and a sound track in a video: danser's own and what a plugin made of it. */
export const VIDEO_CHECK_TIMEOUT_MS = 30_000;

export function videoCheckArgs(file: string): string[] {
  return ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'default=noprint_wrappers=1:nokey=1', file];
}

/** Takes the output of videoCheckArgs: one stream type per line. */
export function hasPictureAndSound(output: string): boolean {
  const types = new Set(output.split(/\r?\n/).map((line) => line.trim()));
  return types.has('video') && types.has('audio');
}
