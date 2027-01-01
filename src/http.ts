import { createReadStream, createWriteStream } from 'node:fs';
import { constants, access, copyFile, mkdir, readFile, rm, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';
import { limits, settings } from './config.js';
import { AppError, StorageLowError, publicError } from './errors.js';
import { parseReplayFile } from './replay.js';
import { checkBattle } from './battle.js';
import type { RenderDatabase } from './database.js';
import type { RenderQueue } from './queue.js';
import type { StorageManager } from './storage.js';
import { isPreflightReady, type PreflightService, type PreflightState } from './preflight.js';
import type { Paths, RenderRow } from './types.js';
import { mergeOptions, parseRenderOptions, type RenderOptions } from './render-options.js';
import { appConfig } from './app-config.js';
import { collectDiagnostics, type DiagnosticsReport } from './diagnostics.js';
import type { ReportTrigger } from './report-webhook.js';
import type { Updater } from './updater.js';
import type { LocalSongsStatus } from './local-songs.js';
import { removeRenderFiles } from './storage.js';
import { createPreviewSigner, type PreviewSigner } from './preview-url.js';
import { COVER_SIZES, type CoverStore } from './covers.js';
import { modsRate } from './danser-timeline.js';
import { readRenderBackground, readRenderScene, type SceneSources } from './render-scene.js';
import { readImage, type ImageFile } from './image-file.js';
import { readSkinPreview, readSkinSound, skinElementFile } from './skin-preview.js';
import type { SoundFile } from './sound-file.js';
import { isLocalHost, isOwnRequest } from './request-guard.js';
import { DEFAULT_SKIN, installSkin, listSkins, skinInvalid, skinNameFromFilename, skinTooLarge, skinUploadPath, syncSkins } from './skins.js';
import { isPluginOptionsError, type PluginHost } from './plugins/host.js';
import { PLUGIN_API_VERSION } from './plugins/manifest.js';

/** Times of the last uploads of each client; replays and skins are counted on their own. */
const uploadAttempts = new Map<string, number[]>();
const UPLOAD_WINDOW_MS = 60_000;
const DIAGNOSTICS_CACHE_MS = 30_000;
const FINISHED: readonly string[] = ['completed', 'failed', 'cancelled'];
const CONTENT_SECURITY_POLICY = "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self'; "
  + "script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'";
/** The only files served from public/ besides the i18n JSON: route → [file, content type]. */
const PAGE_FILES: Readonly<Record<string, readonly [string, string]>> = Object.freeze({
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
  '/scene.js': ['scene.js', 'text/javascript; charset=utf-8'],
  '/queue.js': ['queue.js', 'text/javascript; charset=utf-8'],
  '/battle.js': ['battle.js', 'text/javascript; charset=utf-8'],
  '/practice.js': ['practice.js', 'text/javascript; charset=utf-8'],
  '/skin-parts.js': ['skin-parts.js', 'text/javascript; charset=utf-8'],
  '/skin-sounds.js': ['skin-sounds.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/apple-touch-icon.png': ['apple-touch-icon.png', 'image/png'],
  '/mona-sans.woff2': ['mona-sans.woff2', 'font/woff2'],
});
const JOB_ID = /^[a-f0-9-]{36}$/i;
/** Two replays and the options. */
const BATTLE_PARTS = { files: 2, fields: 3, parts: 3 };
const VIDEO_ROUTE = '/api/renders/:id/video';

export interface HttpDependencies {
  database: RenderDatabase;
  queue: RenderQueue;
  storage: StorageManager;
  preflight: PreflightService;
  preflightState: PreflightState;
  paths: Pick<Paths, 'replays' | 'videos' | 'data' | 'logs'>;
  /** Present only when REPORT_WEBHOOK_URL is valid. */
  reporter?: { send(report: DiagnosticsReport, trigger: ReportTrigger): Promise<void> };
  /** Defaults to settings.danserSkinsDir. */
  skinsDir?: string;
  /** In-app updates; the /api/update routes exist only when present. */
  updater?: Pick<Updater, 'applying' | 'checkLatest' | 'apply' | 'restartIfPending'>;
  /** Local osu!stable Songs index; its status goes into diagnostics. */
  localSongs?: { status(): LocalSongsStatus };
  /** Signs the video URLs that <video> previews load without the Bearer header; defaults to a per-process key. */
  previewSigner?: PreviewSigner;
  /** Installed plugins: GET /api/plugins and per-job plugin options. */
  plugins?: Pick<PluginHost, 'list' | 'refresh' | 'normalize'>;
  /** Where the maps on disk are, for GET /api/renders/:id/scene and /background. Without it both answer 404. */
  scene?: SceneSources;
  /** Covers of maps that are gone, for GET /api/renders/:id/cover/:size. Without it the route answers 404. */
  covers?: Pick<CoverStore, 'get'>;
}

export async function createHttpServer(dependencies: HttpDependencies): Promise<FastifyInstance> {
  // Only a reverse proxy on this machine may name the client (X-Forwarded-For).
  // A paused video keeps its transfer open for as long as it likes: closing the server does not wait for it.
  const app = Fastify({
    logger: false, bodyLimit: limits.maxOsrBytes + 1024 * 1024, trustProxy: 'loopback', forceCloseConnections: true,
  });
  await app.register(multipart, {
    limits: { fileSize: limits.maxOsrBytes, files: 1, fields: 1, fieldSize: 4096, parts: 2 },
    throwFileSizeLimit: true,
  });
  const pageFiles = new Map(await Promise.all(Object.entries(PAGE_FILES).map(async ([route, [file, type]]) =>
    [route, { type, body: await readFile(path.resolve(settings.root, 'public', file)) }] as const)));
  const previewSigner = dependencies.previewSigner ?? createPreviewSigner({ ttlSeconds: appConfig.preview.ttlSeconds });
  const deps = { ...dependencies, previewSigner };
  const translations = await loadTranslations(path.resolve(settings.root, 'public/i18n'));
  let diagnosticsInFlight: Promise<DiagnosticsReport> | undefined;
  let diagnosticsCache: { at: number; report: DiagnosticsReport } | undefined;
  let manualSend: Promise<void> | undefined;
  const updater = dependencies.updater;
  const diagnostics = async (): Promise<DiagnosticsReport> => {
    if (!diagnosticsCache || Date.now() - diagnosticsCache.at >= DIAGNOSTICS_CACHE_MS) {
      diagnosticsInFlight ??= collectDiagnostics({
        preflight: dependencies.preflight, preflightResult: dependencies.preflightState.current(),
        settings, paths: dependencies.paths, database: dependencies.database, storage: dependencies.storage,
        localSongs: dependencies.localSongs,
        ...(updater ? { updateStatus: () => updater.checkLatest() } : {}),
        ...(renderActive(dependencies.database) ? { skipProbes: 'render_active' as const } : {}),
      }).then((report) => {
        diagnosticsCache = { at: Date.now(), report };
        return report;
      }).finally(() => { diagnosticsInFlight = undefined; });
      return diagnosticsInFlight;
    }
    return diagnosticsCache.report;
  };
  app.addHook('onRequest', async (request) => {
    // With a token the browser has nothing to send on its own, so only open servers need this.
    if (!settings.authToken) refuseOtherSites(request);
    // Goes by the matched route, not the raw address. A signed video URL replaces the Bearer header; getVideo checks the signature.
    if (request.routeOptions.url?.startsWith('/api/') && !isSignedVideoRequest(request)) authorize(request);
  });
  app.setErrorHandler((error, request, reply) => {
    const safe = publicError(error);
    if (safe.statusCode >= 500) request.log.error({ err: error }, safe.code);
    reply.code(safe.statusCode).send({ error: { code: safe.code, message: safe.publicMessage } });
  });

  app.get('/health', async () => ({
    ...await dependencies.preflight.health(
      await dependencies.preflightState.refreshIfNeeded(),
      dependencies.database.queuedCount(),
      await dependencies.storage.freeBytes(),
      limits.hardMinFreeBytes,
    ),
    reportWebhook: dependencies.reporter !== undefined,
    bloomOffProfiles: appConfig.speedProfiles.disableBloom,
    parallelRenders: settings.parallelRenders,
  }));
  for (const [route, file] of pageFiles) {
    app.get(route, async (_request, reply) => reply.type(file.type).header('Cache-Control', 'no-cache')
      .header('Content-Security-Policy', CONTENT_SECURITY_POLICY).header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer').send(file.body));
  }
  app.get('/i18n/:file', async (request, reply) => {
    const text = translations.get((request.params as { file?: string }).file ?? '');
    if (text === undefined) throw new AppError('NOT_FOUND', 'Language is not available.', 404);
    return reply.type('application/json; charset=utf-8').header('Cache-Control', 'no-cache').send(text);
  });
  app.get('/api/diagnostics', async (_request, reply) => reply.header('Cache-Control', 'no-store').send(await diagnostics()));
  app.post('/api/diagnostics/send', async () => {
    const reporter = dependencies.reporter;
    if (!reporter) throw new AppError('REPORT_WEBHOOK_DISABLED', 'Reporting to the developer is not configured on this server.', 409);
    // Repeated clicks while a send is running share it instead of posting the same report twice.
    manualSend ??= diagnostics().then((report) => reporter.send(report, 'manual'))
      .finally(() => { manualSend = undefined; });
    await manualSend;
    return { sent: true };
  });

  app.get('/api/plugins', async (_request, reply) => {
    await dependencies.plugins?.refresh();
    return reply.header('Cache-Control', 'no-store').send({ apiVersion: PLUGIN_API_VERSION, plugins: dependencies.plugins?.list() ?? [] });
  });
  app.get('/api/skins', async (_request, reply) => reply.header('Cache-Control', 'no-store')
    .send({ skins: (await syncSkins(skinsDirOf(dependencies), appConfig.skins)).map((name) => ({ name })) }));
  app.post('/api/skins', async (request) => uploadSkin(request, dependencies));
  app.get('/api/skins/:name', async (request, reply) => reply.header('Cache-Control', 'no-store')
    .send(await readSkinPreview(await skinDirectory(request, dependencies))));
  app.get('/api/skins/:name/sounds/:sound', async (request, reply) => sendFile(reply, await skinSound(request, dependencies), 'no-cache'));
  app.get('/api/skins/:name/:element', async (request, reply) => sendFile(reply, await skinPicture(request, dependencies), 'no-cache'));
  if (updater) {
    app.get('/api/update', async (_request, reply) => reply.header('Cache-Control', 'no-store').send(await updater.checkLatest()));
    // The restart runs from onResponse so the browser gets the answer before the server goes away.
    app.post('/api/update/apply', { onResponse: async () => { updater.restartIfPending(); } }, async () => updater.apply());
  }
  app.post('/api/renders', async (request) => createRender(request, dependencies));
  app.get('/api/renders', async (request, reply) => reply.header('Cache-Control', 'no-store')
    .send(await listHistory(request, deps)));
  app.get('/api/renders/:id', async (request, reply) => getRender(request, reply, deps));
  app.get('/api/renders/:id/scene', async (request, reply) => reply.header('Cache-Control', 'no-store')
    .send(await readRenderScene(renderOf(request, dependencies), sceneSources(dependencies), appConfig.scene)));
  app.get('/api/renders/:id/background', async (request, reply) => sendFile(reply,
    await readRenderBackground(renderOf(request, dependencies), sceneSources(dependencies), appConfig.scene), 'private, max-age=86400'));
  app.get('/api/renders/:id/cover/:size', async (request, reply) => sendFile(reply, await renderCover(request, dependencies), 'private, max-age=86400'));
  app.get('/api/renders/:id/thumb', async (request, reply) => sendFile(reply, await renderThumb(request, dependencies), 'private, max-age=3600'));
  app.patch('/api/renders/:id', async (request) => changeRender(request, dependencies));
  app.post('/api/battles', async (request) => createBattle(request, dependencies));
  app.post('/api/renders/:id/again', async (request) => renderAgain(request, dependencies));
  app.put('/api/queue', async (request) => reorderQueue(request, dependencies));
  app.patch('/api/queue', async (request) => changeQueue(request, dependencies));
  app.delete('/api/queue', async (request) => cancelQueue(request, dependencies));
  app.get(VIDEO_ROUTE, async (request, reply) => getVideo(request, reply, deps));
  app.delete('/api/renders/:id', async (request, reply) => cancelRender(request, reply, dependencies));
  app.delete('/api/renders/:id/files', async (request) => deleteRenderFiles(request, dependencies));
  return app;
}

async function createRender(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const clientKey = clientKeyFor(request);
  enforceUploadRate(`replay ${clientKey}`, appConfig.queue.uploadsPerMinute);
  const encoder = await guardQueue(clientKey, dependencies);
  const upload = await request.file();
  if (!upload || upload.fieldname !== 'replay') throw new AppError('INVALID_REPLAY', 'Upload a file field named replay.', 400);
  if (!upload.filename.toLowerCase().endsWith('.osr')) throw new AppError('INVALID_REPLAY', 'Only .osr files are accepted.', 400);
  const { id, replayPath } = await newReplay(dependencies);
  try {
    await pipeline(upload.file, createWriteStream(replayPath, { flags: 'wx', mode: 0o600 }));
    const options = await checkedOptions(renderOptionsFrom(upload.fields), dependencies);
    return await startRender({ id, replayPath, clientKey, encoder, options, fileName: replayName(upload.filename) }, dependencies);
  } catch (error) {
    await rm(replayPath, { force: true });
    throw error;
  }
}

/** Multipart: `replay` and `rival` (each a file, or the id of an own render that still has its replay), and `options`. */
async function createBattle(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const clientKey = clientKeyFor(request);
  enforceUploadRate(`replay ${clientKey}`, appConfig.queue.uploadsPerMinute);
  const encoder = await guardQueue(clientKey, dependencies);
  const { id, replayPath, rivalPath } = await newReplay(dependencies);
  const paths: Readonly<Record<string, string>> = { replay: replayPath, rival: rivalPath };
  const names = new Map<string, string | null>();
  let wanted: unknown;
  try {
    for await (const part of request.parts({ limits: BATTLE_PARTS })) {
      const target = Object.hasOwn(paths, part.fieldname) && !names.has(part.fieldname) ? paths[part.fieldname] : undefined;
      if (part.type === 'file') {
        if (!target || !part.filename.toLowerCase().endsWith('.osr')) throw new AppError('INVALID_REPLAY', 'Only .osr files are accepted, as replay and rival.', 400);
        await pipeline(part.file, createWriteStream(target, { flags: 'wx', mode: 0o600 }));
        names.set(part.fieldname, replayName(part.filename));
      } else if (target) {
        const earlier = ownRenderById(String(part.value), clientKey, dependencies);
        await copyReplay(earlier.files_deleted_at ? null : earlier.replay_path, target);
        names.set(part.fieldname, earlier.file_name ?? null);
      } else if (part.fieldname === 'options' && wanted === undefined) wanted = { options: part };
      else throw new AppError('INVALID_OPTIONS', 'Send replay, rival and options, each of them once.', 400);
    }
    if (names.size < 2) throw new AppError('INVALID_REPLAY', 'A battle needs two replays.', 400);
    const options = await checkedOptions(renderOptionsFrom((wanted ?? {}) as Record<string, unknown>), dependencies);
    return await startRender({ id, replayPath, rivalPath, clientKey, encoder, options, fileName: names.get('replay') }, dependencies);
  } catch (error) {
    await Promise.all([rm(replayPath, { force: true }), rm(rivalPath, { force: true })]);
    throw error;
  }
}

/**
 * Renders the replay of an earlier render once more: a failed or cancelled one gives its place in the list to the new
 * one, a finished one stays. Without `options` the settings of the earlier render are used.
 */
async function renderAgain(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const clientKey = clientKeyFor(request);
  // Every one of them copies a replay, as an upload does.
  enforceUploadRate(`replay ${clientKey}`, appConfig.queue.uploadsPerMinute);
  const earlier = ownRender(request, dependencies);
  if (!FINISHED.includes(earlier.status)) throw new AppError('RENDER_ACTIVE', 'This render has not ended yet.', 409);
  if (earlier.files_deleted_at) throw replayGone();
  await access(earlier.replay_path, constants.R_OK).catch(() => { throw replayGone(); });
  const encoder = await guardQueue(clientKey, dependencies);
  const options = await checkedOptions(bodyOptions(request) ?? parseRenderOptions(earlier.options_json), dependencies);
  const { id, replayPath, rivalPath } = await newReplay(dependencies);
  const battle = Boolean(earlier.rival_path);
  try {
    await copyReplay(earlier.replay_path, replayPath);
    if (battle) await copyReplay(earlier.rival_path, rivalPath);
    return await startRender({ id, replayPath, rivalPath: battle ? rivalPath : null, clientKey, encoder, options, fileName: earlier.file_name }, dependencies, earlier.id);
  } catch (error) {
    await Promise.all([rm(replayPath, { force: true }), rm(rivalPath, { force: true })]);
    throw error;
  }
}

async function copyReplay(from: string | null | undefined, to: string): Promise<void> {
  if (!from) throw replayGone();
  await copyFile(from, to, constants.COPYFILE_EXCL).catch((error: NodeJS.ErrnoException) => { throw error.code === 'ENOENT' ? replayGone() : error; });
}

function replayGone(): AppError {
  return new AppError('REPLAY_GONE', 'The replay of this render was deleted. Upload the file again.', 410);
}

/** Other settings for a render that has not started. Settings that are not sent stay as they are. */
async function changeRender(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const changes = await checkedChanges(request, dependencies);
  // From here on nothing waits: two changes of the same render at once are both kept.
  const row = ownRender(request, dependencies);
  const options = changedOptions(row, changes, dependencies);
  if (!dependencies.database.updateOptions(row.id, options)) throw new AppError('RENDER_ACTIVE', 'This render has already started.', 409);
  return { id: row.id, options };
}

/** The same for every waiting render of the client. */
async function changeQueue(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const changes = await checkedChanges(request, dependencies);
  const { database } = dependencies;
  const waiting = database.waitingForClient(clientKeyFor(request))
    .map((row) => ({ id: row.id, options: changedOptions(row, changes, dependencies) }));
  return { changed: waiting.filter(({ id, options }) => database.updateOptions(id, options)).length };
}

/** Cancels every waiting render of the client, the last one first: none of them starts while the others are cancelled. */
async function cancelQueue(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const waiting = dependencies.database.waitingForClient(clientKeyFor(request)).reverse();
  for (const { id } of waiting) await dependencies.queue.cancel(id);
  return { cancelled: waiting.length };
}

/** The settings a request changes. Whether the skin is installed is asked here, before a render is read. */
async function checkedChanges(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const options = (request.body as { options?: unknown } | null | undefined)?.options;
  if (options === null || typeof options !== 'object' || Array.isArray(options)) throw new AppError('INVALID_OPTIONS', 'Send the settings as options.', 400);
  if ('skin' in options) await requireSkin(parseRenderOptions(JSON.stringify({ skin: options.skin })).skin, dependencies);
  return options;
}

function changedOptions(row: RenderRow, changes: object, dependencies: HttpDependencies): Readonly<RenderOptions> {
  return withPlugins(parseRenderOptions(JSON.stringify(mergeOptions(parseRenderOptions(row.options_json), changes))), dependencies.plugins);
}

async function reorderQueue(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const order = (request.body as { order?: unknown } | null)?.order;
  if (!Array.isArray(order) || order.length > limits.maxQueue || !order.every((id) => typeof id === 'string' && JOB_ID.test(id))) {
    throw new AppError('INVALID_OPTIONS', 'Send the ids of the waiting renders as order.', 400);
  }
  dependencies.database.reorder(clientKeyFor(request), order as string[]);
  return { ok: true };
}

/** Whether one more render may join the queue, and the encoder it will use. */
async function guardQueue(clientKey: string, dependencies: HttpDependencies): Promise<string> {
  if (dependencies.updater?.applying) throw new AppError('RENDERER_UNAVAILABLE', 'The service is installing an update.', 503);
  refuseWhenFull(clientKey, dependencies);
  const preflightResult = await dependencies.preflightState.refreshIfNeeded(
    !isPreflightReady(dependencies.preflightState.current()),
  );
  if (!isPreflightReady(preflightResult)) {
    throw new AppError('RENDERER_UNAVAILABLE', 'Renderer is not ready.', 503);
  }
  await dependencies.storage.guardNewRender();
  return preflightResult.encoder;
}

function refuseWhenFull(clientKey: string, { database }: HttpDependencies): void {
  if (database.activeCountForClient(clientKey) >= appConfig.queue.perClient) {
    throw new AppError('QUEUE_FULL', 'This client already has too many outstanding jobs.', 429);
  }
  if (database.activeCount() >= limits.maxQueue) throw new AppError('QUEUE_FULL', 'Render queue is full.', 429);
}

/** The name of an uploaded replay as the list shows it. */
export function replayName(fileName: string): string | null {
  return fileName.replace(/^.*[\\/]/, '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 255) || null;
}

async function newReplay(dependencies: HttpDependencies): Promise<{ id: string; replayPath: string; rivalPath: string }> {
  const id = randomUUID();
  await mkdir(dependencies.paths.replays, { recursive: true });
  const { replays } = dependencies.paths;
  return { id, replayPath: path.join(replays, `${id}.osr`), rivalPath: path.join(replays, `${id}.rival.osr`) };
}

/** `replaces`: the failed or cancelled render that this one takes the place of. */
async function startRender(
  render: { id: string; replayPath: string; rivalPath?: string | null; clientKey: string; encoder: string; options: Readonly<RenderOptions>; fileName?: string | null },
  dependencies: HttpDependencies, replaces?: string,
): Promise<object> {
  const { database } = dependencies;
  const [metadata, rival] = render.rivalPath ? checkBattle(await readFile(render.replayPath), await readFile(render.rivalPath))
    : [await parseReplayFile(render.replayPath)];
  if (metadata.playMode !== 0) throw new AppError('UNSUPPORTED_MODE', 'Only osu!standard replays are supported.', 400);
  // Asked again: other requests may have come in since the first time, and from here on nothing waits.
  refuseWhenFull(render.clientKey, dependencies);
  if (replaces && database.getRender(replaces)?.replaced_by) throw new AppError('RENDER_ACTIVE', 'This render was already started again.', 409);
  database.createRender(render);
  if (replaces) database.markReplaced(replaces, render.id);
  await dependencies.queue.enqueue(render.id, metadata, rival);
  return { id: render.id, status: 'resolving' };
}

/** Settings a render can start with: known plugins, and a skin that is installed. */
async function checkedOptions(wanted: Readonly<RenderOptions>, dependencies: HttpDependencies): Promise<Readonly<RenderOptions>> {
  const options = withPlugins(wanted, dependencies.plugins);
  await requireSkin(options.skin, dependencies);
  return options;
}

async function requireSkin(name: string, dependencies: HttpDependencies): Promise<void> {
  if (name !== DEFAULT_SKIN && !(await listSkins(skinsDirOf(dependencies), appConfig.skins.maxNameLength)).includes(name)) {
    throw new AppError('INVALID_OPTIONS', 'The selected skin is not installed on this server.', 400);
  }
}

/** `options` of a JSON body; undefined when it has none. */
function bodyOptions(request: FastifyRequest): Readonly<RenderOptions> | undefined {
  const options = (request.body as { options?: unknown } | null | undefined)?.options;
  return options === undefined ? undefined : parseRenderOptions(JSON.stringify(options));
}

async function uploadSkin(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  enforceUploadRate(`skin ${clientKeyFor(request)}`, appConfig.skins.uploadsPerMinute);
  if (await dependencies.storage.freeBytes() < limits.hardMinFreeBytes) throw new StorageLowError();
  const upload = await request.file({ limits: { fileSize: appConfig.skins.maxOskBytes } });
  if (!upload || upload.fieldname !== 'skin') throw skinInvalid('Upload a file field named skin.');
  if (!upload.filename.toLowerCase().endsWith('.osk')) throw skinInvalid('Only .osk skin files are accepted.');
  skinNameFromFilename(upload.filename, appConfig.skins.maxNameLength);
  const skinsDir = skinsDirOf(dependencies);
  const archive = await skinUploadPath(skinsDir);
  try {
    try {
      await pipeline(upload.file, createWriteStream(archive, { flags: 'wx', mode: 0o600 }));
    } catch (error) {
      if ((error as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') throw skinTooLarge(skinSizeMessage());
      throw error;
    }
    if (upload.file.truncated) throw skinTooLarge(skinSizeMessage());
    return { name: await installSkin(archive, upload.filename, skinsDir, appConfig.skins) };
  } finally {
    await rm(archive, { force: true });
  }
}

/** Folder of the installed skin in the URL. "default" is danser's own and has no folder. */
async function skinDirectory(request: FastifyRequest, dependencies: HttpDependencies): Promise<string> {
  const { name } = request.params as { name?: string };
  const skinsDir = skinsDirOf(dependencies);
  if (!name || name === DEFAULT_SKIN || !(await listSkins(skinsDir, appConfig.skins.maxNameLength)).includes(name)) {
    throw new AppError('NOT_FOUND', 'The skin is not installed on this server.', 404);
  }
  return path.join(skinsDir, name);
}

async function skinPicture(request: FastifyRequest, dependencies: HttpDependencies): Promise<ImageFile> {
  const directory = await skinDirectory(request, dependencies);
  const file = await skinElementFile(directory, (request.params as { element?: string }).element ?? '');
  const image = file ? await readImage(file, appConfig.scene.maxImageBytes) : null;
  if (!image) throw new AppError('NOT_FOUND', 'The skin has no such picture.', 404);
  return image;
}

async function skinSound(request: FastifyRequest, dependencies: HttpDependencies): Promise<SoundFile> {
  const directory = await skinDirectory(request, dependencies);
  const sound = await readSkinSound(directory, (request.params as { sound?: string }).sound ?? '', appConfig.skins.maxSoundBytes);
  if (!sound) throw new AppError('NOT_FOUND', 'The skin has no such sound.', 404);
  return sound;
}

async function renderCover(request: FastifyRequest, dependencies: HttpDependencies): Promise<ImageFile> {
  const size = COVER_SIZES.find((known) => known === (request.params as { size?: string }).size);
  const cover = size ? await dependencies.covers?.get(renderOf(request, dependencies).beatmapset_id, size) : null;
  if (!cover) throw new AppError('NOT_FOUND', 'There is no cover for this map.', 404);
  return cover;
}

async function renderThumb(request: FastifyRequest, dependencies: HttpDependencies): Promise<ImageFile> {
  const render = renderOf(request, dependencies);
  // Every song of a pack has its own background, but the pack has only one cover.
  const thumb = await readRenderBackground(render, sceneSources(dependencies), appConfig.scene).catch(() => null)
    ?? await dependencies.covers?.get(render.beatmapset_id, 'band');
  if (!thumb) throw new AppError('NOT_FOUND', 'There is no picture for this map.', 404);
  return thumb;
}

/** Pictures and sounds come out of downloads: fixed type, never sniffed, never run as a page. */
function sendFile(reply: FastifyReply, file: { type: string; body: Buffer }, cacheControl: string): FastifyReply {
  return reply.type(file.type).header('Cache-Control', cacheControl).header('X-Content-Type-Options', 'nosniff')
    .header('Content-Security-Policy', "default-src 'none'; sandbox").send(file.body);
}

function renderOf(request: FastifyRequest, dependencies: HttpDependencies): RenderRow {
  return requireRender(dependencies.database.getRender(routeId(request)));
}

/** The render in the address when it is this client's own. Other clients' renders look the same as missing ones. */
function ownRender(request: FastifyRequest, dependencies: HttpDependencies): RenderRow {
  return ownRenderById(routeId(request), clientKeyFor(request), dependencies);
}

function ownRenderById(id: string, clientKey: string, dependencies: HttpDependencies): RenderRow {
  const found = dependencies.database.getRender(id);
  return requireRender(found?.client_key === clientKey ? found : undefined);
}

function sceneSources(dependencies: HttpDependencies): SceneSources {
  return dependencies.scene ?? { findBeatmapFile: async () => null };
}

function skinsDirOf(dependencies: HttpDependencies): string {
  return dependencies.skinsDir ?? settings.danserSkinsDir;
}

function skinSizeMessage(): string {
  return `Skin files are limited to ${Math.floor(appConfig.skins.maxOskBytes / 1024 ** 2)} MiB.`;
}

type SignedDependencies = HttpDependencies & { previewSigner: PreviewSigner };

async function getRender(request: FastifyRequest, _reply: FastifyReply, dependencies: SignedDependencies): Promise<object> {
  const id = routeId(request);
  const row = requireRender(dependencies.database.getRender(id));
  const available = videoAvailable(row);
  return {
    // Whoever knows the address may look at a render; only the client it belongs to can do something with it.
    own: row.client_key === clientKeyFor(request),
    ...serializeRender(row, dependencies.database.queuePosition(id)),
    ...liveStats(row, dependencies),
    previewUrl: available ? dependencies.previewSigner.url(row.id) : null,
    videoBytes: available ? await videoBytes(row) : null,
  };
}

async function getVideo(request: FastifyRequest, reply: FastifyReply, dependencies: SignedDependencies): Promise<FastifyReply> {
  const id = routeId(request);
  const signed = isSignedVideoRequest(request);
  if (signed) {
    const query = request.query as { sig?: unknown; exp?: unknown };
    if (!dependencies.previewSigner.verify(id, query.sig, query.exp)) {
      throw new AppError('UNAUTHORIZED', 'The video link is invalid or expired.', 403);
    }
  }
  const row = requireRender(dependencies.database.getRender(id));
  if (row.files_deleted_at) throw new AppError('RENDER_EXPIRED', 'The video was deleted.', 410);
  if (row.status !== 'completed' || !row.video_path) throw new AppError('RENDER_FAILED', 'Video is not ready.', 409);
  const size = (await stat(row.video_path)).size;
  const range = request.headers.range;
  reply.type('video/mp4').header('Accept-Ranges', 'bytes')
    .header('Content-Disposition', contentDisposition(signed ? 'inline' : 'attachment', row));
  if (!range) return reply.header('Content-Length', size).send(createReadStream(row.video_path));
  const selected = parseRange(range, size);
  return reply.code(206)
    .header('Content-Range', `bytes ${selected.start}-${selected.end}/${size}`)
    .header('Content-Length', selected.end - selected.start + 1)
    .send(createReadStream(row.video_path, selected));
}

async function cancelRender(request: FastifyRequest, _reply: FastifyReply, dependencies: HttpDependencies): Promise<object> {
  const { id } = ownRender(request, dependencies);
  await dependencies.queue.cancel(id);
  return { id, status: 'cancelled' };
}

async function listHistory(request: FastifyRequest, dependencies: SignedDependencies): Promise<object> {
  const { defaultLimit, maxLimit } = appConfig.history;
  const raw = (request.query as { limit?: unknown }).limit;
  const requested = typeof raw === 'string' && /^\d{1,6}$/.test(raw) ? Number(raw) : defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, requested));
  const rows = dependencies.database.rendersForClient(clientKeyFor(request), limit);
  const estimate = estimator(dependencies, rows);
  return {
    renders: await Promise.all(rows.map(async (row) => ({
      ...serializeHistory(row),
      ...liveStats(row, dependencies),
      options: parseRenderOptions(row.options_json),
      estimateMs: FINISHED.includes(row.status) ? null : estimate(row),
      queuePosition: dependencies.database.queuePosition(row.id),
      previewUrl: videoAvailable(row) ? dependencies.previewSigner.url(row.id) : null,
      videoBytes: videoAvailable(row) ? await videoBytes(row) : null,
    }))),
  };
}

/** Speed and time left while danser works on a render. */
function liveStats(row: RenderRow, dependencies: HttpDependencies): { speed: number | null; eta: string | null } {
  const queue = dependencies.queue as Partial<Pick<RenderQueue, 'liveStats'>>;
  const stats = row.status === 'rendering' ? queue.liveStats?.(row.id) : undefined;
  return { speed: stats?.speed ?? null, eta: stats?.eta ?? null };
}

/**
 * How long a render will take in all, from earlier ones of the same size and speed, or else from how fast danser is with
 * one of `rows` right now. Null while nobody can know.
 */
function estimator(dependencies: HttpDependencies, rows: readonly RenderRow[]): (row: RenderRow) => number | null {
  const kindOf = (row: RenderRow): string => `${row.height} ${parseRenderOptions(row.options_json).speedProfile}`;
  const rates = new Map<string, number | null>();
  const running = (kind: string): number | null => {
    const speed = rows.map((row) => (kindOf(row) === kind ? liveStats(row, dependencies).speed : null)).find((value) => value);
    return speed ? 1 / speed : null;
  };
  return (row) => {
    if (!row.beatmap_length) return null;
    const kind = kindOf(row);
    const { speedProfile, battleView } = parseRenderOptions(row.options_json);
    if (!rates.has(kind)) rates.set(kind, dependencies.database.renderRate(row.height, speedProfile, appConfig.queue.estimateFrom) ?? running(kind));
    const rate = rates.get(kind);
    const times = row.rival_path && battleView === 'split' ? appConfig.battle.splitPercent / 100 : 1;
    return rate ? Math.round(row.beatmap_length / modsRate(row.mods ?? '') * rate * times * 1000) : null;
  };
}

/** Frees disk space now instead of waiting for retention; the history row stays, marked as deleted. */
async function deleteRenderFiles(request: FastifyRequest, dependencies: HttpDependencies): Promise<object> {
  const render = ownRender(request, dependencies);
  const { id } = render;
  if (!FINISHED.includes(render.status)) {
    throw new AppError('RENDER_ACTIVE', 'Cancel the render before deleting its files.', 409);
  }
  if (!render.files_deleted_at) {
    await removeRenderFiles(render, dependencies.paths);
    dependencies.database.markFilesDeleted(id);
  }
  return serializeHistory(requireRender(dependencies.database.getRender(id)));
}

/** Encoder self-tests would compete with an active render for the GPU encoder, so diagnostics skip them then. */
function renderActive(database: RenderDatabase): boolean {
  return database.db.prepare("SELECT 1 FROM renders WHERE status IN ('rendering','finalizing') LIMIT 1").get() !== undefined;
}

async function loadTranslations(directory: string): Promise<Map<string, string>> {
  const translations = new Map<string, string>();
  for (const language of appConfig.i18n.languages) {
    const text = await readFile(path.join(directory, `${language}.json`), 'utf8').catch(() => undefined);
    if (text !== undefined) translations.set(`${language}.json`, text);
  }
  return translations;
}

function isSignedVideoRequest(request: FastifyRequest): boolean {
  return request.method === 'GET' && request.routeOptions.url === VIDEO_ROUTE
    && (request.query as { sig?: unknown } | undefined)?.sig !== undefined;
}

/** ASCII fallback is the render id; browsers that read filename* save it as "Artist - Title [Version].mp4". */
export function contentDisposition(type: 'inline' | 'attachment', row: RenderRow): string {
  const fallback = `${type}; filename="${row.id}.mp4"`;
  if (!row.beatmap_title) return fallback;
  const name = `${row.beatmap_artist ? `${row.beatmap_artist} - ` : ''}${row.beatmap_title}${row.beatmap_version ? ` [${row.beatmap_version}]` : ''}${row.rival_path ? ` (${row.player_name} vs ${row.rival_player})` : ''}`
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, '_').trim().slice(0, 150);
  if (!name) return fallback;
  const encoded = encodeURIComponent(`${name}.mp4`).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `${fallback}; filename*=UTF-8''${encoded}`;
}

function filesDeleted(row: RenderRow, now = Date.now()): boolean {
  return Boolean(row.files_deleted_at) || (row.expires_at !== null && row.expires_at <= now);
}

function videoAvailable(row: RenderRow): boolean {
  return row.status === 'completed' && Boolean(row.video_path) && !filesDeleted(row);
}

function renderMs(row: RenderRow): number | null {
  return row.started_at !== null && row.completed_at !== null && row.status === 'completed'
    ? row.completed_at - row.started_at : null;
}

/** Average render speed (1 = real time), completed renders only. */
function avgSpeed(row: RenderRow): number | null {
  return row.status === 'completed' ? row.avg_speed ?? null : null;
}

function requireRender(row: RenderRow | undefined): RenderRow {
  if (!row) throw new AppError('INTERNAL_ERROR', 'Render job was not found.', 404);
  return row;
}

function routeId(request: FastifyRequest): string {
  const params = request.params as { id?: string };
  if (!params.id || !JOB_ID.test(params.id)) throw new AppError('INTERNAL_ERROR', 'Invalid render id.', 404);
  return params.id;
}

function clientKeyFor(request: FastifyRequest): string {
  return isIP(request.ip) ? request.ip : request.socket.remoteAddress ?? 'unknown';
}

/** Plugin options checked against the installed manifests; options of plugins not installed are dropped. */
function withPlugins(options: Readonly<RenderOptions>, plugins: HttpDependencies['plugins']): Readonly<RenderOptions> {
  if (!plugins) return Object.freeze({ ...options, plugins: Object.freeze({}) });
  try {
    return Object.freeze({ ...options, plugins: plugins.normalize(options.plugins) });
  } catch (error) {
    if (isPluginOptionsError(error)) throw new AppError('INVALID_OPTIONS', error.message, 400);
    throw error;
  }
}

function renderOptionsFrom(fields: Record<string, unknown>): Readonly<RenderOptions> {
  const unsupported = Object.keys(fields).filter((key) => key !== 'options' && key !== 'replay');
  if (unsupported.length > 0) throw new AppError('INVALID_OPTIONS', `Unsupported form field: ${unsupported[0]}.`, 400);
  const field = fields.options;
  if (field === undefined) return parseRenderOptions(undefined);
  if (Array.isArray(field) || typeof field !== 'object' || field === null) {
    throw new AppError('INVALID_OPTIONS', 'Render options field is invalid.', 400);
  }
  const value = (field as { type?: unknown; value?: unknown; valueTruncated?: unknown });
  if (value.type !== 'field' || typeof value.value !== 'string' || value.valueTruncated === true) {
    throw new AppError('INVALID_OPTIONS', 'Render options field is invalid.', 400);
  }
  return parseRenderOptions(value.value);
}

function refuseOtherSites(request: FastifyRequest): void {
  if (!isLocalHost(request.headers.host, settings.host)) {
    throw new AppError('FORBIDDEN', 'Without AUTH_TOKEN the server only answers to localhost, an IP address or a local name.', 403);
  }
  if (request.method !== 'GET' && request.method !== 'HEAD' && !isOwnRequest(request.headers)) {
    throw new AppError('FORBIDDEN', 'The server only accepts this from its own page. Open the page at the server address, or set AUTH_TOKEN.', 403);
  }
}

function authorize(request: FastifyRequest): void {
  if (!settings.authToken) return;
  const header = request.headers.authorization;
  const supplied = header?.startsWith('Bearer ') ? header.slice(7) : '';
  const expectedHash = createHash('sha256').update(settings.authToken).digest();
  const suppliedHash = createHash('sha256').update(supplied).digest();
  if (!timingSafeEqual(expectedHash, suppliedHash)) throw new AppError('UNAUTHORIZED', 'Authorization is required.', 401);
}

function enforceUploadRate(key: string, perMinute: number): void {
  const now = Date.now();
  const current = (uploadAttempts.get(key) ?? []).filter((time) => now - time < UPLOAD_WINDOW_MS);
  if (current.length >= perMinute) {
    throw new AppError('TOO_MANY_REQUESTS', 'Upload rate limit exceeded.', 429);
  }
  current.push(now);
  uploadAttempts.set(key, current);
}

function parseRange(value: string, size: number): { start: number; end: number } {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match) throw new AppError('RENDER_FAILED', 'Invalid HTTP range.', 416);
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[2] && match[1] ? Number(match[2]) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || end >= size) {
    throw new AppError('RENDER_FAILED', 'Requested range is outside the video.', 416);
  }
  return { start, end };
}

async function videoBytes(row: RenderRow): Promise<number | null> {
  return row.video_path ? stat(row.video_path).then((info) => info.size, () => null) : null;
}

/** The second player of a battle. */
function rivalOf(row: RenderRow): object | null {
  return row.rival_path ? { player: row.rival_player ?? null, mods: row.rival_mods ?? null } : null;
}

function serializeHistory(row: RenderRow): object {
  const deleted = filesDeleted(row);
  return {
    id: row.id, status: row.status, progress: row.progress, fileName: row.file_name ?? null,
    createdAt: row.created_at, completedAt: row.completed_at, expiresAt: row.expires_at,
    beatmap: row.beatmap_checksum || row.beatmap_title ? {
      id: row.beatmap_id, beatmapsetId: row.beatmapset_id, checksum: row.beatmap_checksum,
      title: row.beatmap_title ?? null, artist: row.beatmap_artist ?? null, version: row.beatmap_version ?? null,
      creator: row.beatmap_creator ?? null, length: row.beatmap_length ?? null,
    } : null,
    player: row.player_name, mods: row.mods, playedAt: row.played_at ?? null, rival: rivalOf(row),
    resolution: `${row.height}p`, encoder: row.encoder,
    renderMs: renderMs(row), avgSpeed: avgSpeed(row),
    videoAvailable: videoAvailable(row),
    filesDeleted: deleted,
    error: row.error_code ? { code: row.error_code, message: row.error_message } : null,
  };
}

function serializeRender(row: RenderRow, queuePosition: number | null): object {
  return {
    id: row.id, status: row.status, progress: row.progress,
    queuePosition: row.status === 'queued' ? queuePosition : 0,
    player: row.player_name, playedAt: row.played_at ?? null, rival: rivalOf(row),
    beatmap: row.beatmap_id || row.beatmap_title ? {
      id: row.beatmap_id, beatmapsetId: row.beatmapset_id, checksum: row.beatmap_checksum,
      title: row.beatmap_title ?? null, artist: row.beatmap_artist ?? null, version: row.beatmap_version ?? null,
      creator: row.beatmap_creator ?? null, length: row.beatmap_length ?? null,
    } : null,
    output: { width: row.width, height: row.height, fps: row.fps, encoder: row.encoder },
    mods: row.mods,
    options: parseRenderOptions(row.options_json),
    error: row.error_code ? { code: row.error_code, message: row.error_message } : null,
    createdAt: row.created_at, startedAt: row.started_at, completedAt: row.completed_at, renderMs: renderMs(row),
    avgSpeed: avgSpeed(row),
    expiresAt: row.expires_at,
  };
}
