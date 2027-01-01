import path from 'node:path';
import { ensureDirectories, getPaths, limits, settings } from './config.js';
import { RenderDatabase } from './database.js';
import { BeatmapResolver } from './beatmap-resolver.js';
import { HttpBeatmapMirror, MirrorChain, mirrorDispatcher } from './mirrors.js';
import { OsuApiClient } from './osu-api.js';
import { PreflightService, PreflightState } from './preflight.js';
import { writeDanserSettings } from './danser-config.js';
import { DanserRenderer } from './renderer.js';
import { StorageManager } from './storage.js';
import { RenderQueue } from './queue.js';
import { createHttpServer } from './http.js';
import { CoverStore } from './covers.js';
import { startCleanupScheduler } from './cleanup.js';
import { log } from './logger.js';
import { encoderKind, type EncoderSetting } from './encoders.js';
import { collectDiagnostics } from './diagnostics.js';
import { WebhookReporter } from './report-webhook.js';
import { parseWebhookUrl, webhookSecrets } from './webhook-url.js';
import { UPDATE_EXIT_CODE, Updater } from './updater.js';
import { appConfig } from './app-config.js';
import { LocalSongsIndex, resolveSongsDirs } from './local-songs.js';
import { addPlayTimes } from './play-times.js';
import { findMatchingOsu } from './beatmap-resolver.js';
import { loadPlugins } from './plugins/loader.js';
import { PluginHost } from './plugins/host.js';
import { redactText } from './platform.js';

const SHUTDOWN_LIMIT_MS = 10_000;
let stopping = false;
const paths = getPaths();
await ensureDirectories(paths);
const database = new RenderDatabase(paths.db);
const storage = new StorageManager(paths, database, limits.softMinFreeBytes, limits.hardMinFreeBytes);
const preflight = new PreflightService({
  danserDir: settings.danserDir, danserBin: settings.danserBin, renderEncoder: settings.renderEncoder,
});
const preflightResult = await preflight.run();
const tools = await preflight.tools();
log(preflightResult.reason ? 'warn' : 'info', 'preflight_completed', {
  component: 'preflight', platform: process.platform, renderEncoder: settings.renderEncoder,
  encoder: preflightResult.encoder, encoderKind: encoderKind(preflightResult.encoder), reason: preflightResult.reason,
  renderer: preflightResult.renderer, display: preflightResult.display, displayDetail: preflightResult.displayDetail,
  layout: tools.layout, offscreenCapable: tools.offscreenCapable, probes: preflightResult.probes,
});
const writeSettings = (encoder: EncoderSetting): Promise<void> => writeDanserSettings({
  paths, encoder, baseSettingsPath: settings.danserBaseSettings, skinsDir: settings.danserSkinsDir,
});
await writeSettings(preflightResult.encoder);
const preflightState = new PreflightState(preflight, preflightResult, {
  onChange: async (result) => { await writeSettings(result.encoder); },
});
const osuApi = new OsuApiClient({ clientId: settings.osuClientId, clientSecret: settings.osuClientSecret });
const mirrorTransport = mirrorDispatcher({ connectTimeoutMs: appConfig.mirrors.connectTimeoutMs, proxy: settings.mirrorProxy });
const mirrors = new MirrorChain(
  settings.mirrors.map((template) => new HttpBeatmapMirror(template, appConfig.mirrors.downloadTimeoutMs, mirrorTransport)),
  { attempts: appConfig.mirrors.attempts, retryDelayMs: appConfig.mirrors.retryDelayMs },
);
const localSongs = new LocalSongsIndex(database.db,
  resolveSongsDirs(process.env, process.platform, appConfig.localSongs.autoDetect), appConfig.localSongs);
const resolver = new BeatmapResolver(paths, database, osuApi, mirrors, {
  maxCompressedBytes: limits.maxOszCompressedBytes,
  maxExtractedBytes: limits.maxOszExtractedBytes,
  maxEntries: limits.maxArchiveEntries,
}, localSongs);
// A plugin bug must not take the service down with it (docs/plugins.md, trust model).
process.on('unhandledRejection', (reason) => {
  log('error', 'unhandled_rejection', { component: 'server', error: redactText(String(reason instanceof Error ? reason.stack ?? reason.message : reason)) });
});
const findBeatmapFile = async (checksum: string): Promise<string | null> => {
  const cached = database.findBeatmap(checksum);
  return cached ? findMatchingOsu(cached.map_path, checksum).catch(() => null) : null;
};
const plugins = new PluginHost(await loadPlugins(settings.pluginsDir), {
  findBeatmapFile,
  danserSettingsPath: paths.danserSettings, tempDir: paths.temp, logsDir: paths.logs,
});
await plugins.refresh(true);
log('info', 'plugins_loaded', {
  component: 'plugins', dir: redactText(settings.pluginsDir),
  plugins: plugins.list().map(({ id, version, available, reason }) => ({ id, version, available, ...(reason ? { reason: redactText(reason) } : {}) })),
  broken: plugins.broken().map(({ dir, error }) => ({ dir: redactText(dir), error: redactText(error) })),
});
const renderer = new DanserRenderer({
  danserBin: settings.danserBin, danserDir: settings.danserDir, settingsName: settings.danserSettingsName, paths,
  timeoutMs: limits.maxRenderMinutes * 60 * 1000,
  plugins, findBeatmapFile,
});
const reportWebhookUrl = parseWebhookUrl(settings.reportWebhookUrl);
if (settings.reportWebhookUrl && !reportWebhookUrl) {
  log('warn', 'report_webhook_invalid', {
    component: 'report', detail: 'REPORT_WEBHOOK_URL must be https://discord.com/api/webhooks/<id>/<token>; reporting is disabled.',
  });
  // Plain text as well: testers read the console window, not the JSON log lines.
  process.stderr.write('\nWARNING: REPORT_WEBHOOK_URL in .env is not a valid Discord webhook URL, so reports are NOT sent to the developer.\n'
    + 'It must look like https://discord.com/api/webhooks/<numbers>/<token>. Run set-webhook.bat (Windows zip) or fix .env, then restart.\n\n');
} else if (reportWebhookUrl) {
  log('info', 'report_webhook_enabled', { component: 'report' });
}
const reporter = reportWebhookUrl ? new WebhookReporter({
  url: reportWebhookUrl,
  secrets: webhookSecrets(settings.reportWebhookUrl),
  collect: (focusRender) => collectDiagnostics({
    preflight, preflightResult: preflightState.current(), settings, paths, database, storage, localSongs,
    skipProbes: 'auto_report', focusRender, updateStatus: () => updater.checkLatest(),
  }),
}) : undefined;
const queue = new RenderQueue({
  database, resolver, renderer, storage, reporter, parallel: settings.parallelRenders,
  checkEncoder: async () => (await preflightState.refreshIfNeeded(true)).encoder,
});
for (const interrupted of database.recoverInterrupted()) {
  try { await queue.recover(interrupted); } catch { database.markFailed(interrupted.id, 'INVALID_REPLAY', 'Interrupted job could not be recovered.'); }
}
queue.start();
await addPlayTimes(database);
void localSongs.scan(); // background: lookups use whatever is indexed so far
const updater = new Updater({
  isBusy: () => database.activeCount() > 0,
  restart: () => { void shutdown('update', UPDATE_EXIT_CODE); },
});
const app = await createHttpServer({ database, queue, storage, preflight, preflightState, paths, reporter, updater, localSongs, plugins,
  scene: { findBeatmapFile, danserSettingsPath: paths.danserSettings },
  covers: new CoverStore(path.join(paths.data, 'covers'), appConfig.covers) });
const cleanupTimer = startCleanupScheduler(database, paths, async () => {
  await storage.cleanupTemp();
  await storage.evictBeatmaps();
});
// npm passes a Ctrl+C on a second time, and a closed terminal sends SIGHUP. A signal nobody listens to ends Node at once, and
// the tools of the plugins run on alone.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(signal, () => { void shutdown(signal); });
await app.listen({ host: settings.host, port: settings.port });
log('info', 'service_started', {
  component: 'server', host: settings.host, port: settings.port,
  renderer: preflightResult.renderer, display: preflightResult.display, encoder: preflightResult.encoder,
  encoderKind: encoderKind(preflightResult.encoder), platform: process.platform, layout: tools.layout,
  reportWebhook: reporter !== undefined, freeDiskBytes: await storage.freeBytes(),
  version: updater.current, portable: updater.portable,
});
if (appConfig.update.enabled && appConfig.update.checkOnStartup) {
  void updater.checkLatest().then((status) => {
    if (status.available) log('info', 'update_available', { component: 'update', current: status.current, latest: status.latest });
  });
}

async function shutdown(signal: string, exitCode = 0): Promise<void> {
  if (stopping) return;
  stopping = true;
  setTimeout(() => process.exit(exitCode), SHUTDOWN_LIMIT_MS).unref(); // in case closing the server hangs
  log('info', 'service_stopping', { component: 'server', signal });
  clearInterval(cleanupTimer);
  // First of all: systemd and Ctrl+C end danser at the same moment.
  queue.stop();
  await app.close();
  database.close();
  process.exit(exitCode);
}
