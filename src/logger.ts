export type LogLevel = 'info' | 'warn' | 'error';

let output: NodeJS.WritableStream = process.stdout;

/** For commands whose stdout is their result. */
export function logTo(stream: NodeJS.WritableStream): void { output = stream; }

export function log(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  output.write(`${JSON.stringify({
    timestamp: new Date().toISOString(), level, event, ...fields,
  })}\n`);
}
