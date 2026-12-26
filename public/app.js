// osu-render web UI. Plain ES modules, no build step: every dynamic text goes through textContent or DOM APIs.
// The picture behind everything is the user's own map and replay, drawn by scene.js; this file decides what it shows.
import { Hands, practiceScene } from './practice.js';
import { BUILT_IN_SKIN, Stage, Strip, bestMoment, comboColors, drawSkin, songSpan, songTime } from './scene.js';
import { skinParts } from './skin-parts.js';
import { SkinSounds } from './skin-sounds.js';

const $ = (selector) => document.querySelector(selector);
const SVG_NS = 'http://www.w3.org/2000/svg';

const ROUTES = ['render', 'history', 'skins', 'diagnostics'];
const DEFAULT_ROUTE = 'render';
const PICTURE_ROUTES = ['render', 'skins', 'diagnostics'];
const FALLBACK_LANGUAGE = 'en';
const LANGUAGE_STORAGE_KEY = 'language';
const TOKEN_STORAGE_KEY = 'serviceToken';
const ACTIVE_JOB_STORAGE_KEY = 'activeJob';
const PRESETS_STORAGE_KEY = 'renderPresets';
const LAST_OPTIONS_STORAGE_KEY = 'lastRenderOptions';
const UPDATE_STORAGE_KEY = 'updateTarget';
const VOLUME_STORAGE_KEY = 'playerVolume';
const HEALTH_REFRESH_MS = 30_000;
const UPDATE_REFRESH_MS = 10 * 60_000;
const JOB_POLL_MS = 1500;
const HISTORY_POLL_MS = 4000;
const HISTORY_LIMIT = 20;
const UPDATE_POLL_MS = 2000;
const UPDATE_RESTART_TIMEOUT_MS = 10 * 60_000;
const ISSUE_URL_PREFIX = 'https://github.com/';
const JOB_ID = /^[a-f0-9-]{36}$/i;
const TERMINAL_STATUSES = ['completed', 'failed', 'cancelled'];
// The map is on the server's disk from here on, so its picture can be asked for.
const MAPPED_STATUSES = ['queued', 'rendering', 'finalizing', ...TERMINAL_STATUSES];
const STEPS = ['uploaded', 'resolving', 'downloading', 'queued', 'rendering', 'completed'];
const STEP_OF_STATUS = { uploaded: 0, resolving: 1, downloading: 2, queued: 3, rendering: 4, finalizing: 4, completed: 5 };
// Problems with the file itself: uploading the same file again can't help.
const FILE_ERRORS = ['INVALID_REPLAY', 'UNSUPPORTED_MODE', 'REPLAY_TOO_LARGE', 'BEATMAP_NOT_FOUND', 'BEATMAP_CHECKSUM_MISMATCH', 'INVALID_OPTIONS'];
const ENCODER_FAMILIES = [[/_nvenc$/, 'nvenc'], [/_amf$/, 'amf'], [/_qsv$/, 'qsv'], [/^libx264$/, 'x264']];
const I18N_ATTRIBUTES = ['placeholder', 'aria-label'];
const PERCENT_RANGES = ['masterVolume', 'musicVolume', 'sampleVolume', 'backgroundDim', 'backgroundBlur', 'playfieldScale'];
const PLATFORMS = { linux: 'Linux', win32: 'Windows', darwin: 'macOS' };
// The switch every plugin gets (its option key on the server).
const PLUGIN_ENABLED = 'enabled';
// How many past renders to try before the page does without a picture.
const PICTURE_TRIES = 5;
const PICTURES_KEPT = 24;
const SKIN_SIGN_ELEMENTS = ['background', 'hitcircle', 'hitcircleoverlay', 'approachcircle', 'default-1'];
// The skins page shows a skin as it is, whatever is set for the next render.
const SKIN_SHOW = { useSkinColors: true, useSkinCursor: true, cursorSize: 12, backgroundDim: 45, backgroundBlur: 0, playfieldScale: 100 };
/** After this long without a move the pattern plays itself again; after a tap sooner. */
const HAND_IDLE_MS = 6000;
const HAND_IDLE_TOUCH_MS = 1600;
const HIT_KEYS = ['KeyZ', 'KeyX'];
const CONTROLS = 'a, button, input, label, select, textarea, dialog, .skins, .parts';
const LAZY_MARGIN = '400px';
const FILM_IDLE_MS = 2500;
const FILM_STEP_S = 5;
const PHONE = window.matchMedia('(max-width: 760px)');
const LOW = window.matchMedia('(max-height: 480px) and (min-width: 600px)');
const LOW_LEFT_SHARE = 0.46;
const PANEL_BESIDE_PICTURE = window.matchMedia('(min-width: 1180px)');
// Room the words need around the playfield, in pixels.
const INSETS = { render: { top: 96, bottom: 236 }, skins: { top: 96, bottom: 330 }, phone: { top: 110, bottom: 340 }, low: { top: 16, bottom: 150 } };
const WORDS_CLEAR = 28;
/** From this width per height on there is room for the combo counter beside the playfield; else it stands under the languages. */
const COMBO_BESIDE_FROM = 1.4;
const COMBO_TOP = 110;

const languageButtons = [...document.querySelectorAll('#language [data-lang]')];
const LANGUAGES = languageButtons.map((button) => button.dataset.lang);
const tabs = [...document.querySelectorAll('[data-route]')];
const views = Object.fromEntries(ROUTES.map((route) => [route, $(`#view-${route}`)]));
const stageBox = $('#stage');
const score = $('#score');
const scoreValue = $('#scoreValue');
const scoreAccuracy = $('#scoreAccuracy');
const rendererStatus = $('#rendererStatus');
const rendererLabel = $('#rendererLabel');
const rendererReason = $('#rendererReason');
const rendererNotice = $('#rendererNotice');
const updateOpen = $('#updateOpen');
const updateBanner = $('#updateBanner');
const updateTitle = $('#updateTitle');
const updateDetail = $('#updateDetail');
const updateApply = $('#updateApply');
const updateNotes = $('#updateNotes');
const updateWhatsNew = $('#updateWhatsNew');
const updateNoteList = $('#updateNoteList');
const renderIdle = $('#renderIdle');
const renderTitle = $('#renderTitle');
const dropTitle = $('#renderTitle .with-mouse');
const fileInput = $('#file');
const tokenField = $('#tokenField');
const tokenError = $('#tokenError');
const tokenSection = $('#tokenSection');
const tokenChange = $('#tokenChange');
const token = $('#token');
const jobView = $('#job');
const jobHeading = $('#jobHeading');
const jobTitle = $('#jobTitle');
const jobLine = $('#jobLine');
const jobDetails = $('#jobDetails');
const jobFacts = $('#jobFacts');
const jobLede = $('#jobLede');
const detailsOpen = $('#detailsOpen');
const detailsClose = $('#detailsClose');
const detailsTitle = $('#detailsTitle');
const steps = [...document.querySelectorAll('#steps [data-step]')];
const jobStatus = $('#jobStatus');
const progressBar = $('#progress');
const progressPercent = $('#progressPercent');
const progressState = $('#progressState');
const jobError = $('#jobError');
const jobErrorText = $('#jobErrorText');
const jobVideo = $('#jobVideo');
const filmShade = $('#filmShade');
const player = $('#player');
const playToggle = $('#playToggle');
const playIcon = $('#playIcon');
const muteToggle = $('#muteToggle');
const muteIcon = $('#muteIcon');
const volume = $('#volume');
const fullscreenButton = $('#fullscreen');
const seek = $('#seek');
const downloadButton = $('#download');
const retryButton = $('#retry');
const cancelButton = $('#cancel');
const anotherButton = $('#another');
const skinSelect = $('#skin');
const skipIntro = $('#skipIntro');
const skipIntroState = $('#skipIntroState');
const bloomToggle = $('#bloom');
const bloomOff = $('#bloomOff');
const moreSettings = $('#moreSettings');
const drawer = $('#settingsDrawer');
const drawerClose = $('#drawerClose');
const settingsSearch = $('#settingsSearch');
const settingsNoMatch = $('#settingsNoMatch');
const pluginList = $('#pluginList');
const pluginsNone = $('#pluginsNone');
const presetsOpen = $('#presetsOpen');
const presetsDialog = $('#presetsDialog');
const presetsClose = $('#presetsClose');
const presetList = $('#presetList');
const presetForm = $('#presetForm');
const presetName = $('#presetName');
const presetReset = $('#presetReset');
const presetStatus = $('#presetStatus');
const historyList = $('#historyList');
const historyEmpty = $('#historyEmpty');
const historyHint = $('#historyHint');
const historyStatus = $('#historyStatus');
const historyRefresh = $('#historyRefresh');
const skinsTitle = $('#skinsTitle');
const skinDrop = $('#skinDrop');
const skinFile = $('#skinFile');
const skinStatus = $('#skinStatus');
const skinList = $('#skinList');
const skinPartList = $('#skinParts');
const diagnosticsTitle = $('#diagnosticsTitle');
const rendererFacts = $('#rendererFacts');
const probeList = $('#probeList');
const probesEmpty = $('#probesEmpty');
const diagnosticsCard = $('#diagnostics');
const diagDownload = $('#diagDownload');
const diagCopy = $('#diagCopy');
const diagIssue = $('#diagIssue');
const diagSend = $('#diagSend');
const diagStatus = $('#diagStatus');
const diagSummary = $('#diagSummary');
const diagPrivacy = $('#diagPrivacy');
const diagAutoSend = $('#diagAutoSend');
const optionControls = [...document.querySelectorAll('[data-option]')];
let plugins = [];
let pluginValues = {};
const DEFAULT_OPTIONS = renderOptions();

const stage = new Stage($('#playfield'), $('#backdrop'));
const strip = new Strip($('#strip'));
let picture = { id: null, scene: null };
let pictureKey = null;
let motionKey = null;
const pictures = new Map();
const skins = new Map([['default', BUILT_IN_SKIN]]);

let messages = null;
let languageRequest = 0;
let currentLanguage = FALLBACK_LANGUAGE;
let route = null;
let health = null;
let tokenNeeded = false;
// The form was opened by hand: answers that still go through must not close it.
let changingToken = false;
let jobShown = false;
let jobId = null;
// A render that is not finished keeps the Render tab while another one is watched.
let runningId = null;
// The render whose Play was pressed in the history: it starts as soon as its video is known.
let playId = null;
let jobTimer = null;
let currentJob = null;
let jobProblem = null;
let jobOffline = false;
let jobFileName = '';
let lastFile = null;
let uploading = false;
let jobVideoUrl = null;
let spokenStatus = null;
let filmFrame = 0;
// Play was pressed and nobody paused. The browser pauses a video that fails, before it says so.
let filmWanted = false;
let filmIdle = null;
// The volume when the slider was taken hold of: on the way down to nothing it passes every step.
let volumeBefore = null;
let historyItems = null;
let historyMessage = null;
let historyTimer = null;
const bands = new Map();
let skinNames = ['default'];
let skinMessage = null;
let skinBusy = false;
let partsKey = null;
let handIdle = null;
const practice = practiceScene();
const covers = new Map();
const pageCovers = new Map();
const skinSounds = new SkinSounds(async (name, sound) => {
  const response = await api(`/api/skins/${encodeURIComponent(name)}/sounds/${sound}`);
  return response.ok ? response.arrayBuffer() : null;
});
let activePreset = null;
let presetMessage = null;
let diagnosticsReport = null;
let diagnosticsMessage = null;
let diagnosticsBusy = false;
let update = null;
let updateMessage = null;
let updateBusy = false;
let updateShown = null;

// Pictures of the history and of the skins are fetched when they come near the screen.
const bandPictures = new IntersectionObserver((entries) => {
  for (const entry of entries) {
    if (!entry.isIntersecting) continue;
    bandPictures.unobserve(entry.target);
    showBandPicture([...bands.values()].find((band) => band.entry === entry.target));
  }
}, { rootMargin: LAZY_MARGIN });
const bandSizes = new ResizeObserver((entries) => {
  for (const { target } of entries) [...bands.values()].find((band) => band.canvas === target)?.strip.layout();
});
const skinSigns = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    skinSigns.unobserve(target);
    const { name } = target.dataset;
    loadSkin(name, SKIN_SIGN_ELEMENTS).then((skin) => drawSkin(target, skin, comboColors(null, skin, {})[0]));
  }
}, { rootMargin: LAZY_MARGIN });

// ---- storage helpers: private mode or disabled storage must never break the page ----
function storageGet(storage, key) {
  try { return storage.getItem(key); } catch { return null; }
}
function storageSet(storage, key, value) {
  try { if (value === null) storage.removeItem(key); else storage.setItem(key, value); return true; } catch { return false; }
}
function storageJson(storage, key) {
  try { return JSON.parse(storageGet(storage, key) ?? 'null'); } catch { return null; }
}

// ---- wiring ----
token.value = storageGet(sessionStorage, TOKEN_STORAGE_KEY) ?? '';
tokenField.addEventListener('submit', (event) => { event.preventDefault(); useToken(); });
tokenChange.addEventListener('click', () => { changingToken = true; requireToken(); goTo('render'); token.select(); });
for (const control of optionControls) {
  control.addEventListener('input', () => { syncOutput(control); optionsChanged(); });
  control.addEventListener('change', () => { syncOutput(control); optionsChanged(); });
}
fileInput.addEventListener('change', () => { const file = fileInput.files[0]; fileInput.value = ''; upload(file); });
cancelButton.addEventListener('click', cancelJob);
retryButton.addEventListener('click', () => { if (lastFile) upload(lastFile); else resetJob(); });
anotherButton.addEventListener('click', resetJob);
downloadButton.addEventListener('click', () => downloadVideo(jobId));
detailsOpen.addEventListener('click', () => showDetails(jobDetails.hidden));
detailsClose.addEventListener('click', () => { showDetails(false); detailsOpen.focus(); });
jobVideo.addEventListener('error', () => refreshVideoSource());
for (const event of ['play', 'pause', 'ended', 'loadedmetadata', 'loadeddata', 'durationchange', 'seeked', 'volumechange']) jobVideo.addEventListener(event, renderFilm);
jobVideo.addEventListener('play', () => { filmWanted = true; wakeFilm(); });
jobVideo.addEventListener('pause', () => { if (!jobVideo.error) filmWanted = false; });
// In full screen the browser's own controls take the clicks and the keys.
for (const surface of [jobVideo, stageBox]) surface.addEventListener('click', () => { if (jobVideoUrl && route === 'render' && !jobVideo.controls) toggleFilm(); });
playToggle.addEventListener('click', toggleFilm);
muteToggle.addEventListener('click', () => { jobVideo.muted = !jobVideo.muted; });
// A held key repeats and reports a change for every step, so a drag and a held key count from their first press.
for (const event of ['pointerdown', 'keydown']) volume.addEventListener(event, (press) => { if (!press.repeat) volumeBefore = jobVideo.volume; });
volume.addEventListener('input', () => setVolume(Number(volume.value)));
jobVideo.addEventListener('volumechange', () => { if (jobVideo.volume > 0) storageSet(localStorage, VOLUME_STORAGE_KEY, String(jobVideo.volume)); });
fullscreenButton.addEventListener('click', openFullscreen);
document.addEventListener('fullscreenchange', () => {
  const hadFocus = document.activeElement === jobVideo;
  jobVideo.controls = document.fullscreenElement === jobVideo;
  if (jobVideo.controls) jobVideo.focus(); else if (hadFocus) fullscreenButton.focus({ preventScroll: true });
  wakeFilm();
});
seek.addEventListener('input', () => { if (jobVideo.duration) seekFilm(Number(seek.value) / Number(seek.max) * jobVideo.duration); });
seek.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: -FILM_STEP_S, ArrowDown: -FILM_STEP_S, ArrowRight: FILM_STEP_S, ArrowUp: FILM_STEP_S }[event.key];
  if (!step || !jobVideo.duration) return;
  event.preventDefault(); seekFilm(jobVideo.currentTime + step);
});
for (const event of ['pointermove', 'pointerdown', 'keydown']) window.addEventListener(event, (input) => {
  stage.touch();
  // A mouse may press the faded control it rests on: app.css asks for this.
  if (input.pointerType) document.body.dataset.pointer = input.pointerType;
  if (!isTapOnFilm(input)) wakeFilm();
});
// The skins page is played with the pointer or with Z and X.
for (const event of ['pointermove', 'pointerdown']) window.addEventListener(event, (input) => {
  if (!onField(input)) { if (event === 'pointermove') dropHand(); return; }
  if (event === 'pointerdown') { if (input.button !== 0) return; skinSounds.start(); }
  moveHand(input);
  if (event === 'pointerdown') pressHand();
});
document.documentElement.addEventListener('pointerleave', dropHand);
window.addEventListener('keydown', (input) => {
  if (!stage.hand || input.repeat || input.ctrlKey || input.metaKey || input.altKey || !HIT_KEYS.includes(input.code)) return;
  skinSounds.start(); pressHand();
});
stage.onLoop = () => stage.hand?.play.loop();
// A tap while only the film is on screen brings the controls back and does nothing else. A screen reader's press
// (detail 0) names its control and goes through.
window.addEventListener('click', (event) => {
  if (document.body.dataset.film !== 'running' || !event.detail) return;
  event.stopPropagation(); event.preventDefault(); wakeFilm();
}, true);
moreSettings.addEventListener('click', () => { drawer.showModal(); settingsSearch.focus(); syncInsets(); });
presetsOpen.addEventListener('click', () => { presetsDialog.showModal(); syncInsets(); });
for (const [dialog, close] of [[drawer, drawerClose], [presetsDialog, presetsClose]]) {
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog && !isInside(dialog, event)) dialog.close(); });
  dialog.addEventListener('close', syncInsets);
}
settingsSearch.addEventListener('input', filterSettings);
presetForm.addEventListener('submit', (event) => { event.preventDefault(); savePreset(); });
presetReset.addEventListener('click', () => { applyOptions(DEFAULT_OPTIONS); activePreset = null; renderPresets(); showPreset('presets.resetDone', {}); });
historyRefresh.addEventListener('click', () => loadHistory());
// A mouse wheel turns the row of skins sideways; a touchpad does that by itself.
skinList.addEventListener('wheel', (event) => {
  if (event.deltaX || event.ctrlKey) return;
  const before = skinList.scrollLeft;
  skinList.scrollLeft += event.deltaY;
  if (skinList.scrollLeft !== before) event.preventDefault();
}, { passive: false });
skinFile.addEventListener('change', () => { const file = skinFile.files[0]; skinFile.value = ''; uploadSkin(file); });
for (const button of languageButtons) {
  button.addEventListener('click', () => {
    storageSet(localStorage, LANGUAGE_STORAGE_KEY, button.dataset.lang);
    setLanguage(button.dataset.lang);
  });
}
diagDownload.addEventListener('click', downloadDiagnostics);
diagCopy.addEventListener('click', copyDiagnostics);
diagIssue.addEventListener('click', openIssue);
diagSend.addEventListener('click', sendDiagnostics);
updateOpen.addEventListener('click', () => showUpdate(updateBanner.hidden));
updateApply.addEventListener('click', applyUpdate);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
  if (!updateBanner.hidden) { showUpdate(false); updateOpen.focus(); } else if (!jobDetails.hidden) { showDetails(false); detailsOpen.focus(); }
});
document.addEventListener('pointerdown', (event) => {
  if (!updateBanner.hidden && !updateBusy && !updateBanner.contains(event.target) && !updateOpen.contains(event.target)) showUpdate(false);
});
window.addEventListener('hashchange', () => showRoute(true));
// A file can be dropped anywhere: an .osk is a skin, anything else is meant to be a replay.
window.addEventListener('dragover', (event) => { event.preventDefault(); showDragging(true); });
window.addEventListener('dragleave', (event) => { if (!event.relatedTarget) showDragging(false); });
window.addEventListener('drop', (event) => {
  event.preventDefault(); showDragging(false);
  const file = event.dataTransfer?.files[0];
  if (!file) return;
  if (route === 'skins' || file.name.toLowerCase().endsWith('.osk')) { goTo('skins'); uploadSkin(file); } else { goTo('render'); upload(file); }
});
new ResizeObserver(() => { syncInsets(); stage.layout(); }).observe(stageBox);
const wordSizes = new ResizeObserver(syncInsets);
for (const words of [renderIdle, jobView, skinsTitle, skinStatus, rendererFacts, diagStatus]) wordSizes.observe(words);
new ResizeObserver(() => strip.layout()).observe($('#strip'));

restoreOptions();
restoreVolume();
renderPresets();
setLanguage(detectLanguage());
restoreJob();
showRoute(false);
loadHealth();
setInterval(loadHealth, HEALTH_REFRESH_MS);
loadUpdate();
setInterval(loadUpdate, UPDATE_REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') loadUpdate(); });
loadSkins();
loadPlugins();
loadHistory();

// ---- routing: #/render, #/render/<id of a render>, #/history, #/skins, #/diagnostics ----
function readHash() {
  const [, name, id] = /^#\/([a-z]+)(?:\/([a-f0-9-]{36}))?$/i.exec(window.location.hash) ?? [];
  const known = ROUTES.includes(name) ? name : DEFAULT_ROUTE;
  return { name: known, id: known === 'render' && id ? id : null };
}
function goTo(name) {
  if (route !== name) window.location.hash = name === 'render' ? renderHash() : `#/${name}`;
}
function renderHash() {
  const id = runningId ?? jobId;
  return id ? `#/render/${id}` : '#/render';
}
function showRoute(moveFocus) {
  const next = readHash();
  const changed = next.name !== route;
  if (next.name === 'render' && next.id !== jobId && !uploading) { if (next.id) openJob(next.id); else closeJob(); }
  if (!changed) return;
  route = next.name;
  document.body.dataset.view = route;
  for (const [name, view] of Object.entries(views)) view.hidden = name !== route;
  for (const tab of tabs) {
    if (tab.dataset.route === route) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
  }
  if (route !== 'render') { jobVideo.pause(); showDetails(false); score.hidden = true; changingToken = false; playId = null; }
  showFilm(route === 'render' && Boolean(jobVideoUrl) && jobVideo.currentTime > 0);
  playWanted();
  if (route === 'history') loadHistory();
  if (route === 'skins') loadSkins();
  renderBlocks(); syncInsets(); syncPicture();
  if (route === 'skins') { renderSkins(); showChosenSkin(); }
  if (moveFocus) [...views[route].querySelectorAll('h1')].find((heading) => heading.offsetParent !== null)?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}
function showDragging(dragging) {
  document.body.dataset.dragging = String(dragging);
  dropTitle.dataset.i18n = dragging ? 'render.release' : 'render.title';
  dropTitle.textContent = dragging ? t('render.release') : t('render.title');
}

// ---- the picture: the map, background and replay of one render ----
/** `{ scene, url }` of a render, or null when the server no longer has its map. Successes are kept. */
function loadPicture(id) {
  if (pictures.has(id)) return pictures.get(id);
  const pending = fetchPicture(id).catch(() => null);
  pictures.set(id, pending);
  pending.then((found) => { if (!found) pictures.delete(id); });
  for (const [old, kept] of [...pictures].slice(0, Math.max(0, pictures.size - PICTURES_KEPT))) {
    if (old === picture.id || bands.has(old)) continue;
    pictures.delete(old);
    kept.then((found) => { if (found?.url) URL.revokeObjectURL(found.url); });
  }
  return pending;
}
async function fetchPicture(id) {
  const response = await api(`/api/renders/${id}/scene`, { cache: 'no-store' });
  const scene = await readJson(response);
  if (!response.ok || !Array.isArray(scene?.objects)) return null;
  const background = scene.background ? await api(`/api/renders/${id}/background`) : null;
  return { scene, url: background?.ok ? URL.createObjectURL(await background.blob()) : null };
}
async function decodeImage(url) {
  if (!url) return null;
  const image = new Image();
  image.src = url;
  try { await image.decode(); return image; } catch { return null; }
}
/** Options the picture is drawn with: those of the render on screen, or what is set for the next one. */
function pictureOptions() {
  if (route === 'skins') return { ...renderOptions(), ...SKIN_SHOW };
  return route === 'render' && jobShown ? currentJob?.options ?? renderOptions() : renderOptions();
}
/** The cover of a render's map from osu!, as a blob URL; null when there is none. Kept, and asked for once. */
function loadCover(id, size = 'band') {
  const key = `${id} ${size}`;
  if (!covers.has(key)) covers.set(key, api(`/api/renders/${id}/cover/${size}`).then(async (response) => (response.ok ? URL.createObjectURL(await response.blob()) : null)).catch(() => { covers.delete(key); return null; }));
  return covers.get(key);
}
/** The cover of a render for the whole page: of the two pictures osu! has, the one that needs less enlarging. */
function pageCover(id) {
  if (!pageCovers.has(id)) pageCovers.set(id, Promise.all(['page', 'band'].map(async (size) => decodeImage(await loadCover(id, size)))).then((images) => {
    const growth = (image) => Math.max(stageBox.clientWidth / image.naturalWidth, stageBox.clientHeight / image.naturalHeight);
    return images.filter(Boolean).sort((a, b) => growth(a) - growth(b))[0] ?? null;
  }));
  return pageCovers.get(id);
}
/** The newest render that has a cover. */
async function newestCover() {
  for (const id of wantedPictures()) { const image = await pageCover(id); if (image) return image; }
  return null;
}
function wantedPictures() {
  if (route === 'render' && jobShown) return currentJob && MAPPED_STATUSES.includes(currentJob.status) ? [currentJob.id] : [];
  return (historyItems ?? []).filter((item) => item.beatmap).slice(0, PICTURE_TRIES).map((item) => item.id);
}
/** No map to show: a pattern of our own, in the chosen skin and on the picture of its main menu. */
function showPractice() {
  if (picture.scene === practice) return;
  picture = { id: null, scene: practice };
  motionKey = null;
  stage.setOptions(pictureOptions());
  stage.show(practice, null);
  showBackdrop('skin');
}
function showBackdrop(kind) {
  document.body.dataset.picture = kind;
  stageBox.dataset.shown = String(kind !== 'none');
}
async function syncPicture() {
  if (!PICTURE_ROUTES.includes(route)) { stage.stop(); motionKey = null; dropHand(); return; }
  if (route === 'skins') { pictureKey = null; showPractice(); syncOptions(); return; }
  dropHand();
  const watching = route === 'render' && jobShown;
  const ids = wantedPictures();
  // Before the first answer about past renders nobody knows whether there is a picture.
  if (!ids.length && historyItems === null && !historyMessage && !watching) return;
  const key = JSON.stringify([ids, watching && !picture.scene ? currentJob?.status : null]);
  if (key !== pictureKey) {
    pictureKey = key;
    let found = null;
    let id = null;
    for (id of ids) { found = await loadPicture(id); if (found || key !== pictureKey) break; }
    if (key !== pictureKey) return;
    if (!found && !watching) { showPractice(); syncOptions(); return; }
    if (!found) id = null;
    if (id !== picture.id || !found) {
      // A render whose map is gone still has the cover of its map.
      const image = await decodeImage(found ? found.url : null) ?? (ids.length ? await pageCover(found ? id : ids[0]) : null);
      if (key !== pictureKey) return;
      picture = { id, scene: found?.scene ?? null };
      motionKey = null;
      stage.show(picture.scene, image);
      showBackdrop(picture.scene ? 'map' : image ? 'cover' : 'none');
    }
  }
  syncOptions();
}
/** Everything about the picture that follows from the options, the skin and the state of the job. */
async function syncOptions() {
  const options = pictureOptions();
  stage.setOptions(options);
  renderScore(options); renderStrip(options); syncMotion();
  const name = options.skin ?? 'default';
  const skin = await loadSkin(name);
  if (pictureOptions().skin !== options.skin) return;
  if (stage.painter.skin !== skin) { stage.setSkin(skin); renderStrip(options); }
  renderParts(name, skin);
  if (picture.scene !== practice) return;
  await loadSkin(name, ['background']);
  // A skin without a picture of its own stands on the newest map.
  const background = skin.images.get('background') ?? (route === 'skins' ? null : await newestCover());
  if (picture.scene === practice && stage.painter.skin === skin && stage.image !== background) stage.setImage(background);
}
function syncMotion() {
  const { scene } = picture;
  const data = jobShown && route === 'render' ? currentJob : null;
  const key = JSON.stringify([picture.id, route === 'render' && jobShown, data?.status, data?.status === 'rendering' ? [data.progress, data.speed] : null, !jobVideo.hidden]);
  if (!scene || !PICTURE_ROUTES.includes(route) || key === motionKey) return;
  motionKey = key;
  if (!(route === 'render' && jobShown)) { stage.play(scene.practice ? scene.opening : bestMoment(scene)); return; }
  if (!jobVideo.hidden) { stage.stop(); return; }
  const at = (progress) => { const { start, end } = songSpan(scene); return start + (end - start) * Math.min(100, progress) / 100; };
  if (data?.status === 'rendering') stage.follow(at(percent(data.progress)), at(percent(data.progress) + 1), typeof data.speed === 'number' ? data.speed : 1);
  else if (['failed', 'cancelled'].includes(data?.status) && percent(data.progress) > 0) stage.hold(at(percent(data.progress)));
  else stage.hold(bestMoment(scene));
}
function syncInsets() {
  // A phone on its side: the picture stands beside the title instead of above it.
  const low = LOW.matches ? { ...INSETS.low, left: stageBox.clientWidth * LOW_LEFT_SHARE } : null;
  const base = low ?? (PHONE.matches ? INSETS.phone : INSETS[route] ?? INSETS.render);
  // Long words need two lines or put the settings on two rows: the title moves up, and the play with it.
  const heading = low ? null : [renderTitle, jobHeading, skinsTitle, diagnosticsTitle].find((title) => title.offsetParent !== null);
  const words = heading ? stageBox.clientHeight - heading.getBoundingClientRect().top + WORDS_CLEAR : 0;
  const panel = [drawer, presetsDialog].find((dialog) => dialog.open) ?? (jobDetails.hidden ? null : jobDetails);
  const look = getComputedStyle(document.documentElement);
  const noticeRow = Number.parseFloat(look.getPropertyValue('--notice-row'));
  const edge = Number.parseFloat(look.getPropertyValue('--edge'));
  const insets = { left: 0, ...base, bottom: Math.max(base.bottom, words), top: base.top + (low ? 0 : noticeRow), right: panel && PANEL_BESIDE_PICTURE.matches ? panel.offsetWidth : 0 };
  const [width, height] = [stageBox.clientWidth - insets.right, stageBox.clientHeight];
  stage.comboAt = low ? null : { x: width - edge, y: width > height * COMBO_BESIDE_FROM ? (insets.top + height - insets.bottom) / 2 : COMBO_TOP + noticeRow };
  stage.setInsets(insets);
}
function renderScore(options) {
  const play = route === 'render' && !tokenNeeded && jobVideo.hidden && !picture.scene?.practice ? picture.scene?.play : null;
  score.hidden = !play || options.showScore === false;
  if (score.hidden) return;
  scoreValue.replaceChildren(...groupsOfThree(play.score).map((group) => element('span', '', group)));
  scoreAccuracy.textContent = `${(play.accuracy * 100).toFixed(2)}%`;
}
function renderStrip(options) {
  if (jobView.hidden) return;
  const { scene } = picture;
  const videoMs = jobVideoUrl && jobVideo.duration ? jobVideo.duration * 1000 : 0;
  const colors = comboColors(scene, stage.painter.skin, options);
  const key = JSON.stringify([picture.id, videoMs, colors]);
  if (strip.key === key) return;
  strip.key = key;
  strip.show(scene, colors, scene ? songSpan(scene, videoMs) : null);
}

// ---- render options, presets ----
function renderOptions() {
  const options = {};
  for (const control of optionControls) {
    const key = control.dataset.option;
    if (control.type === 'checkbox') options[key] = control.checked;
    else if (control.type === 'radio') { if (control.checked) options[key] = control.value; }
    else if (control.type === 'range' || control.dataset.type === 'number') options[key] = Number(control.value);
    else options[key] = control.value;
  }
  options.plugins = pluginOptions();
  return options;
}
function applyOptions(options) {
  if (!options || typeof options !== 'object') return;
  pluginValues = options.plugins && typeof options.plugins === 'object' && !Array.isArray(options.plugins) ? options.plugins : {};
  renderPlugins();
  for (const control of optionControls) {
    const key = control.dataset.option;
    const value = options[key];
    if (value === undefined) continue;
    if (control.type === 'checkbox') control.checked = value === true;
    else if (control.type === 'radio') control.checked = control.value === value;
    else if (control === skinSelect) skinSelect.value = skinNames.includes(value) ? value : 'default';
    else {
      control.value = String(value);
      // An unknown <select> value leaves nothing selected: fall back to the default.
      if (control.tagName === 'SELECT' && control.selectedIndex < 0) control.value = String(DEFAULT_OPTIONS[key]);
    }
    syncOutput(control);
  }
  // A radio group with an unknown value would send no resolution at all.
  for (const [key, value] of Object.entries(DEFAULT_OPTIONS)) {
    const radios = optionControls.filter((control) => control.type === 'radio' && control.dataset.option === key);
    if (radios.length && !radios.some((radio) => radio.checked)) radios.forEach((radio) => { radio.checked = radio.value === value; });
  }
  syncBloomOverride();
  rememberOptions();
  if (route) syncOptions();
}
function syncOutput(control) {
  if (control === skipIntro) { renderSwitchState(); return; }
  const output = document.querySelector(`#${control.id}Value`);
  if (output) output.value = `${control.value}${PERCENT_RANGES.includes(control.id) ? '%' : ''}`;
}
function renderSwitchState() {
  skipIntroState.textContent = skipIntro.checked ? t('quick.on', {}, 'On') : t('quick.off', {}, 'Off');
}
function syncBloomOverride() {
  // Profiles listed by /health (config speedProfiles.disableBloom) render without bloom whatever the toggle says.
  const forced = Array.isArray(health?.bloomOffProfiles) && health.bloomOffProfiles.includes(renderOptions().speedProfile);
  bloomToggle.disabled = forced;
  bloomOff.hidden = !forced;
}
function optionsChanged() {
  syncBloomOverride();
  rememberOptions();
  syncOptions();
  if (activePreset && JSON.stringify(presets()[activePreset]) !== JSON.stringify(renderOptions())) { activePreset = null; renderPresets(); }
}
function rememberOptions() {
  storageSet(localStorage, LAST_OPTIONS_STORAGE_KEY, JSON.stringify(renderOptions()));
}
function restoreOptions() {
  const saved = storageJson(localStorage, LAST_OPTIONS_STORAGE_KEY);
  if (saved) applyOptions(saved);
  // The skin list loads later; keep the wanted skin so it can be selected once it is known.
  if (typeof saved?.skin === 'string') skinSelect.dataset.wanted = saved.skin;
}
function presets() {
  const stored = storageJson(localStorage, PRESETS_STORAGE_KEY);
  return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
}
function renderPresets() {
  const names = Object.keys(presets()).sort((a, b) => a.localeCompare(b));
  if (!names.includes(activePreset)) activePreset = null;
  presetList.replaceChildren(...names.map((name) => {
    const entry = element('li', '');
    const load = button(name, '', () => loadPreset(name));
    load.setAttribute('aria-pressed', String(name === activePreset));
    entry.append(load, iconButton('i-x', t('presets.delete', { name }), 'plain-icon', () => deletePreset(name)));
    return entry;
  }));
}
function loadPreset(name) {
  const options = presets()[name];
  if (!options) return;
  applyOptions(options);
  activePreset = name; renderPresets();
  showPreset('presets.applied', { name });
}
function savePreset() {
  const name = presetName.value.trim().slice(0, presetName.maxLength);
  if (!name) { presetName.focus(); return; }
  const all = presets();
  all[name] = renderOptions();
  if (!storageSet(localStorage, PRESETS_STORAGE_KEY, JSON.stringify(all))) { showPreset('presets.storageFailed', {}, 'error'); return; }
  activePreset = name; presetName.value = ''; renderPresets();
  showPreset('presets.saved', { name });
}
function deletePreset(name) {
  if (!window.confirm(t('presets.confirmDelete', { name }))) return;
  const all = presets();
  delete all[name];
  storageSet(localStorage, PRESETS_STORAGE_KEY, JSON.stringify(all));
  renderPresets();
  showPreset('presets.deleted', { name });
}
function showPreset(key, vars, tone = 'ok') {
  presetMessage = { key, vars, tone }; renderPresetStatus();
}
function renderPresetStatus() {
  presetStatus.textContent = presetMessage ? t(presetMessage.key, presetMessage.vars) : '';
  presetStatus.dataset.tone = presetMessage?.tone ?? '';
}
function filterSettings() {
  const query = settingsSearch.value.trim().toLocaleLowerCase();
  let shown = 0;
  for (const fieldset of drawer.querySelectorAll('fieldset')) {
    const legendMatch = fieldset.querySelector('legend').textContent.toLocaleLowerCase().includes(query);
    let visible = 0;
    for (const setting of fieldset.querySelectorAll('.setting')) {
      const match = !query || legendMatch || setting.textContent.toLocaleLowerCase().includes(query);
      setting.hidden = !match;
      if (match) visible += 1;
    }
    fieldset.hidden = visible === 0;
    shown += visible;
  }
  settingsNoMatch.hidden = shown > 0;
  settingsNoMatch.textContent = shown > 0 ? '' : t('settings.noMatch', { query: settingsSearch.value.trim() });
}

// ---- render job ----
/** Which of the three things stands on the picture: the token, the next render, or a render. */
function renderBlocks() {
  tokenField.hidden = !tokenNeeded;
  renderIdle.hidden = tokenNeeded || jobShown;
  jobView.hidden = tokenNeeded || !jobShown;
  if (!jobShown) showDetails(false);
  tokenSection.hidden = !token.value;
  for (const tab of tabs) if (tab.dataset.route === 'render') tab.href = renderHash();
}
async function upload(file) {
  if (!file || uploading) return;
  lastFile = file; jobFileName = file.name;
  leaveJob();
  uploading = true; jobShown = true;
  window.history.replaceState(null, '', '#/render');
  renderBlocks(); renderJob();
  const form = new FormData();
  form.append('options', JSON.stringify(renderOptions()));
  form.append('replay', file);
  let response = null;
  try { response = await api('/api/renders', { method: 'POST', body: form }); } catch { /* reported below */ }
  const data = response ? await readJson(response) : null;
  uploading = false;
  if (!response?.ok || typeof data?.id !== 'string') {
    jobProblem = data?.error ?? { key: 'job.uploadFailed' };
    renderJob();
    return;
  }
  jobId = data.id; runningId = null;
  storageSet(sessionStorage, ACTIVE_JOB_STORAGE_KEY, jobId);
  if (route === 'render') window.history.replaceState(null, '', renderHash());
  currentJob = { id: jobId, status: data.status ?? 'resolving', progress: 0 };
  renderBlocks(); renderJob();
  startJobPolling();
  loadHistory();
}
/** After a reload #/render goes on with the render this tab was showing. */
function restoreJob() {
  const stored = storageGet(sessionStorage, ACTIVE_JOB_STORAGE_KEY);
  const at = readHash();
  if (!stored || !JOB_ID.test(stored) || at.name !== 'render') return;
  if (!at.id) window.history.replaceState(null, '', `#/render/${stored}`); else if (at.id !== stored) runningId = stored;
}
function openJob(id) {
  if (currentJob && !TERMINAL_STATUSES.includes(currentJob.status)) runningId = jobId;
  leaveJob();
  jobId = id; jobShown = true; lastFile = null; jobFileName = '';
  storageSet(sessionStorage, ACTIVE_JOB_STORAGE_KEY, runningId ?? id);
  renderBlocks(); renderJob();
  startJobPolling();
}
function closeJob() {
  leaveJob();
  jobShown = false; lastFile = null; jobFileName = ''; runningId = null;
  storageSet(sessionStorage, ACTIVE_JOB_STORAGE_KEY, null);
  renderBlocks(); syncPicture();
}
function leaveJob() {
  stopJobPolling();
  jobId = null; currentJob = null; jobProblem = null; jobOffline = false; spokenStatus = null;
  setJobVideo(null);
}
function resetJob() {
  // The address decides what is shown; without a change there the job is closed here.
  closeJob();
  if (window.location.hash !== '#/render') window.location.hash = '#/render';
  fileInput.focus();
}
/** The render that kept the Render tab is finished: the one on screen has it again. */
function releaseRenderTab() {
  runningId = null;
  storageSet(sessionStorage, ACTIVE_JOB_STORAGE_KEY, jobId);
  renderBlocks();
}
function startJobPolling() {
  stopJobPolling();
  pollJob();
  jobTimer = setInterval(pollJob, JOB_POLL_MS);
}
function stopJobPolling() {
  clearInterval(jobTimer); jobTimer = null;
}
async function pollJob() {
  const id = jobId;
  if (!id) return;
  let response;
  try { response = await api(`/api/renders/${id}`, { cache: 'no-store' }); } catch {
    // Offline for a moment: say so and keep polling.
    if (id === jobId && !jobOffline) { jobOffline = true; renderJob(); }
    return;
  }
  const data = await readJson(response);
  if (id !== jobId) return;
  jobOffline = false;
  if (!response.ok || typeof data?.status !== 'string') {
    jobProblem = response.status === 404 ? { key: 'job.notFound' } : data?.error ?? { key: 'errors.INTERNAL_ERROR' };
    if (response.status === 404 || response.status === 401) {
      stopJobPolling();
      if (response.status === 404) { if (id === runningId) runningId = null; storageSet(sessionStorage, ACTIVE_JOB_STORAGE_KEY, runningId); }
    }
    renderJob();
    return;
  }
  const wasTerminal = TERMINAL_STATUSES.includes(currentJob?.status);
  currentJob = data; jobProblem = null;
  renderJob();
  if (TERMINAL_STATUSES.includes(data.status)) {
    stopJobPolling();
    if (id === runningId) releaseRenderTab();
    if (!wasTerminal) { loadHealth(); loadHistory(); }
  }
}
async function cancelJob() {
  if (!jobId) return;
  cancelButton.disabled = true;
  try {
    const response = await api(`/api/renders/${jobId}`, { method: 'DELETE' });
    if (!response.ok) jobProblem = (await readJson(response))?.error ?? { key: 'errors.INTERNAL_ERROR' };
  } catch { jobProblem = { key: 'job.unreachable' }; }
  cancelButton.disabled = false;
  await pollJob();
}
function renderJob() {
  if (!jobShown) return;
  const data = currentJob;
  const status = uploading ? 'uploading' : data?.status ?? null;
  const problem = data?.error ?? jobProblem;
  const completed = status === 'completed' && typeof data?.previewUrl === 'string';
  const failed = status === 'failed' || status === 'cancelled' || (!data && Boolean(problem));
  const finished = TERMINAL_STATUSES.includes(status) || (failed && !jobTimer);

  const missing = jobProblem?.key === 'job.notFound';
  jobTitle.textContent = missing ? t('job.notFound') : data?.beatmap?.title || jobFileName || (data ? mapTitle(data.beatmap) : t('job.untitled'));
  detailsOpen.disabled = !data;
  detailsTitle.textContent = data?.beatmap ? fullMapTitle(data.beatmap) : jobTitle.textContent;
  jobFacts.replaceChildren(...factRows(renderFacts(data)));
  jobLede.textContent = finished || uploading ? '' : t('job.activeLede');

  const value = status === 'completed' ? 100 : percent(data?.progress);
  progressBar.dataset.state = failed ? 'error' : status ?? 'uploading';
  progressBar.setAttribute('aria-valuenow', String(value));

  const current = status === null || uploading ? 0 : STEP_OF_STATUS[status] ?? stepBeforeFailure(data);
  steps.forEach((step, index) => {
    let state = 'todo';
    if (status === 'completed' || index < current) state = 'done';
    else if (index === current) state = failed ? 'error' : 'active';
    step.dataset.state = state;
    step.querySelector('.step-label').textContent = t(`job.steps.${STEPS[index]}`);
    if (state === 'active') step.setAttribute('aria-current', 'step'); else step.removeAttribute('aria-current');
  });

  const said = jobOffline ? t('job.offline') : statusText(status, data);
  if (spokenStatus !== `${jobOffline} ${status} ${currentLanguage}`) { spokenStatus = `${jobOffline} ${status} ${currentLanguage}`; jobStatus.textContent = said; }
  if (!completed) {
    const rendering = status === 'rendering' && !jobOffline;
    progressPercent.textContent = rendering ? `${value}%` : status === 'completed' ? t('job.expired') : said;
    progressState.textContent = rendering && data.eta ? t('job.timeLeft', { time: remaining(data.eta) }) : '';
  }
  jobError.hidden = missing || (!problem && status !== 'cancelled');
  jobErrorText.textContent = problem ? errorText(problem) : status === 'cancelled' ? t('job.cancelled') : '';
  jobLine.hidden = missing || !jobError.hidden;

  cancelButton.hidden = !data || uploading || TERMINAL_STATUSES.includes(status);
  retryButton.hidden = !lastFile || !needsRender(status, completed, problem);
  downloadButton.hidden = !completed;
  anotherButton.hidden = uploading;
  // One white button: download, else try again, else the next replay.
  anotherButton.className = completed || !retryButton.hidden ? 'glass' : 'primary';
  player.hidden = !completed; seek.hidden = !completed; progressBar.hidden = !data && failed;

  setJobVideo(completed ? data.previewUrl : null);
  if (completed) renderFilm(); else strip.set(value / 100);
  playWanted();
  syncPicture();
}
/** Whether the same replay should be rendered again. A finished video that does not play is there: Play asks for it once more. */
function needsRender(status, completed, problem) {
  if (completed) return problem?.key === 'job.notFound' || problem?.code === 'RENDER_EXPIRED';
  return Boolean(problem || status === 'cancelled') && !FILE_ERRORS.includes(problem?.code);
}
function statusText(status, data) {
  if (status === null) return '';
  return t(`status.${status}`, { position: data?.queuePosition || '?', progress: percent(data?.progress) }, status);
}
/** Facts about a render, for its details and for the history: [label, value] pairs, only what is known. */
function renderFacts(data) {
  if (!data) return [];
  const encoder = data.output?.encoder ?? data.encoder;
  return [
    [t('facts.mapper'), data.beatmap?.creator],
    [t('facts.player'), data.player],
    [t('facts.mods'), data.mods],
    [t('facts.length'), typeof data.beatmap?.length === 'number' ? formatClock(data.beatmap.length) : null],
    [t('settings.output.resolution'), data.output?.height ? `${data.output.height}p` : data.resolution],
    [t('diagnostics.renderer.encoder'), encoder ? encoderLabel(encoder) : null],
    [t('facts.speed'), typeof data.speed === 'number' ? `${data.speed.toFixed(2)}×` : null],
    [t('facts.renderTime'), data.renderMs ? spokenDuration(data.renderMs / 1000) : null],
    [t('facts.averageSpeed'), typeof data.avgSpeed === 'number' ? `${data.avgSpeed.toFixed(2)}×` : null],
    [t('facts.size'), typeof data.videoBytes === 'number' ? formatSize(data.videoBytes) : null],
    [t('facts.keptUntil'), data.status === 'completed' && !data.filesDeleted && data.expiresAt > Date.now() ? formatTime(data.expiresAt) : null],
  ].filter(([, value]) => value);
}
function factRows(facts) {
  return facts.map(([label, value]) => {
    const row = element('div', '');
    row.append(element('dt', '', label), element('dd', '', value));
    return row;
  });
}
function showDetails(open) {
  if (jobDetails.hidden === !open) return;
  jobDetails.hidden = !open;
  detailsOpen.setAttribute('aria-expanded', String(open));
  if (open) detailsClose.focus({ preventScroll: true });
  syncInsets();
}
function stepBeforeFailure(data) {
  // A failed job doesn't say where it stopped: rendering errors happened while rendering, the rest before the queue.
  if (!data) return 0;
  if (/^RENDER_/.test(data.error?.code ?? '')) return 4;
  if (data.startedAt) return 4;
  return data.beatmap ? 3 : 1;
}
/** danser writes the time left as 1h2m3s or 2:03. */
function remaining(eta) {
  const clock = /^(?:(\d+):)?(\d+):(\d+)$/.exec(eta.trim());
  const units = /^(?:(\d+)h)?\s*(?:(\d+)m)?\s*(?:(\d+)s)?$/.exec(eta.trim());
  const [hours, minutes, seconds] = (clock ?? units ?? []).slice(1).map((part) => Number(part ?? 0));
  return hours === undefined ? eta : spokenDuration(hours * 3600 + minutes * 60 + seconds);
}
async function downloadVideo(id) {
  if (!id) return;
  const url = await freshVideoUrl(id);
  if (!url) {
    if (route === 'history') await loadHistory({ code: 'RENDER_EXPIRED' });
    else { jobProblem = { code: 'RENDER_EXPIRED' }; renderJob(); }
    return;
  }
  // The server names the file after the beatmap (Content-Disposition).
  const link = document.createElement('a');
  link.href = url; link.download = '';
  document.body.append(link); link.click(); link.remove();
}
function percent(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

// ---- the finished video: it takes the place of the picture, the song along the bottom is its position ----
function setJobVideo(url) {
  if (url === jobVideoUrl) return;
  // A new signed URL for the same video (each poll signs again) must not restart playback.
  if (url && jobVideoUrl && url.split('?')[0] === jobVideoUrl.split('?')[0]) { jobVideoUrl = url; return; }
  jobVideoUrl = url; filmWanted = false;
  showFilm(false);
  if (url) { jobVideo.dataset.retried = 'false'; jobVideo.src = url; } else { jobVideo.pause(); jobVideo.removeAttribute('src'); jobVideo.load(); }
}
/** Signed links expire and files are deleted: ask once for the render again. It has a new link, or the map comes back. */
async function refreshVideoSource(wanted = filmWanted) {
  if (!jobVideoUrl) return;
  const [id, at, retried] = [jobId, jobVideo.currentTime, jobVideo.dataset.retried === 'true'];
  jobVideo.dataset.retried = 'true';
  if (!retried) await pollJob();
  if (id !== jobId || !jobVideoUrl || jobProblem?.key === 'job.notFound') return;
  // Another page was opened before the answer: the new link is kept, but nothing plays behind that page.
  if (route !== 'render') wanted = false;
  if (retried || jobOffline) {
    jobVideo.pause();
    if (wanted) { jobProblem = { key: jobOffline ? 'job.unreachable' : 'errors.INTERNAL_ERROR' }; renderJob(); }
    return;
  }
  jobVideo.src = jobVideoUrl;
  if (at > 0) jobVideo.currentTime = at;
  if (wanted) startFilm();
}
async function freshVideoUrl(id) {
  try {
    const response = await api(`/api/renders/${id}`, { cache: 'no-store' });
    const data = await readJson(response);
    return response.ok && typeof data?.previewUrl === 'string' ? data.previewUrl : null;
  } catch { return null; }
}
/** The map stays on screen until the video is started: its first frames are black. */
function showFilm(shown) {
  if (jobVideo.hidden === !shown) return;
  jobVideo.hidden = !shown;
  syncMotion(); renderScore(pictureOptions()); renderFilm();
}
function toggleFilm() {
  if (!jobVideoUrl) return;
  if (!jobVideo.paused) { jobVideo.pause(); return; }
  // Each press may ask for one new link.
  jobVideo.dataset.retried = 'false';
  if (jobVideo.error) refreshVideoSource(true); else startFilm();
}
/** Play was pressed in the history: once the render has answered, its video starts, or there is none. */
function playWanted() {
  if (!playId || !currentJob || route !== 'render') return;
  const wanted = playId === jobId && jobVideo.paused;
  playId = null;
  if (wanted) toggleFilm();
}
function startFilm() {
  showFilm(true);
  // A browser that wants a click first leaves the map on screen: the first frames of the video are black.
  jobVideo.play().catch((error) => { if (error.name === 'NotAllowedError' && !jobVideo.currentTime) showFilm(false); });
}
/** Down to nothing means muted: the button next to the slider brings back the volume from before. */
function setVolume(value) {
  jobVideo.volume = value > 0 ? value : volumeBefore ?? jobVideo.volume;
  jobVideo.muted = value === 0;
}
function restoreVolume() {
  const saved = Number(storageGet(localStorage, VOLUME_STORAGE_KEY));
  if (saved > 0 && saved <= 1) jobVideo.volume = saved;
}
function seekFilm(seconds) {
  showFilm(true);
  jobVideo.currentTime = Math.max(0, Math.min(jobVideo.duration, seconds));
  renderFilm();
}
function openFullscreen() {
  showFilm(true);
  if (jobVideo.requestFullscreen) jobVideo.requestFullscreen().catch(() => { /* refused by the browser */ });
  else jobVideo.webkitEnterFullscreen?.();
}
function renderFilm() {
  // Until its first picture has arrived the video lets the drawn one show through. Seeking keeps the picture it had.
  const ready = jobVideo.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA || (jobVideo.seeking && jobVideo.classList.contains('ready'));
  jobVideo.classList.toggle('ready', ready);
  filmShade.hidden = jobVideo.hidden || !ready;
  stageBox.dataset.covered = String(!filmShade.hidden);
  if (!jobVideoUrl) { document.body.dataset.film = ''; return; }
  const playing = !jobVideo.paused && !jobVideo.ended;
  const duration = Number.isFinite(jobVideo.duration) ? jobVideo.duration : 0;
  const share = duration ? jobVideo.currentTime / duration : 0;
  playIcon.setAttribute('href', playing ? '#i-pause' : '#i-play');
  playToggle.setAttribute('aria-label', playing ? t('player.pause') : t('player.play'));
  muteIcon.setAttribute('href', jobVideo.muted ? '#i-muted' : '#i-sound');
  muteToggle.setAttribute('aria-label', jobVideo.muted ? t('player.unmute') : t('player.mute'));
  volume.value = String(jobVideo.muted ? 0 : jobVideo.volume);
  progressPercent.textContent = formatClock(jobVideo.currentTime);
  progressState.textContent = duration ? formatClock(duration) : '';
  seek.value = String(share * Number(seek.max));
  seek.setAttribute('aria-valuetext', t('player.at', { time: formatClock(jobVideo.currentTime), length: formatClock(duration) }));
  renderStrip(pictureOptions());
  strip.set(share);
  cancelAnimationFrame(filmFrame);
  if (playing) filmFrame = requestAnimationFrame(renderFilm); else wakeFilm();
}
/** A finger cannot see what it is about to press: the controls stay away until the tap has ended in a click. */
function isTapOnFilm(event) {
  return document.body.dataset.film === 'running' && Boolean(event.pointerType) && event.pointerType !== 'mouse';
}
/** While the video runs and nobody touches anything, only the video is left on screen. */
function wakeFilm() {
  clearTimeout(filmIdle);
  document.body.dataset.film = '';
  if (jobVideoUrl && !jobVideo.paused && !jobVideo.hidden) {
    filmIdle = setTimeout(() => { if (!jobVideo.paused && !jobVideo.controls && jobDetails.hidden && route === 'render') document.body.dataset.film = 'running'; }, FILM_IDLE_MS);
  }
}

// ---- history: each render is a row with its own map as the picture ----
async function loadHistory(message = null) {
  try {
    const response = await api(`/api/renders?limit=${HISTORY_LIMIT}`, { cache: 'no-store' });
    const data = await readJson(response);
    if (isUnauthorized(response, data)) { historyItems = null; historyMessage = { key: 'diagnostics.needsToken' }; }
    else if (!response.ok || !Array.isArray(data?.renders)) historyMessage = { key: 'history.failed' };
    else { historyItems = data.renders; historyMessage = message; stage.spare = historyItems.some((item) => !TERMINAL_STATUSES.includes(item.status)); }
  } catch { historyMessage = { key: 'history.failed' }; }
  if (historyItems?.some((item) => item.id === runningId && TERMINAL_STATUSES.includes(item.status))) releaseRenderTab();
  renderHistory();
  if (!jobShown || route !== 'render') syncPicture();
  clearTimeout(historyTimer);
  if (route === 'history' && historyItems?.some((item) => !TERMINAL_STATUSES.includes(item.status))) {
    historyTimer = setTimeout(() => loadHistory(), HISTORY_POLL_MS);
  }
}
function renderHistory() {
  const items = historyItems ?? [];
  historyStatus.textContent = historyMessage ? errorText(historyMessage) : '';
  historyEmpty.hidden = !(Array.isArray(historyItems) && items.length === 0);
  historyHint.hidden = items.length === 0;
  for (const id of [...bands.keys()]) if (!items.some((item) => item.id === id)) bands.delete(id);
  const entries = items.map(historyBand);
  // Rows stay in the page while they are only updated: focus and pictures survive the next answer.
  if (entries.length !== historyList.children.length || entries.some((entry, index) => entry !== historyList.children[index])) historyList.replaceChildren(...entries);
}
function historyBand(item) {
  let band = bands.get(item.id);
  if (!band) {
    const entry = element('li', 'band');
    const image = document.createElement('img');
    image.alt = '';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-hidden', 'true');
    const [info, actions] = [element('div', 'hinfo'), element('div', 'hact')];
    entry.append(image, canvas, info, actions);
    entry.dataset.picture = 'none';
    band = { entry, image, canvas, info, actions, strip: new Strip(canvas, { marker: false }), open: false, drawn: '', acted: '', pictured: false };
    bands.set(item.id, band);
    bandSizes.observe(canvas);
  }
  band.item = item;
  // The map arrives while the render waits for its turn.
  if (!band.pictured && MAPPED_STATUSES.includes(item.status) && item.beatmap) { band.pictured = true; bandPictures.observe(band.entry); }
  renderBand(band);
  return band.entry;
}
async function showBandPicture(band) {
  if (!band) return;
  const showImage = (url) => {
    band.image.addEventListener('load', () => band.image.classList.add('shown'), { once: true });
    band.image.src = url;
  };
  const found = await loadPicture(band.item.id);
  // The map may be gone from this disk; osu! still has its cover.
  const cover = found?.url ? null : await loadCover(band.item.id);
  if ((!found && !cover) || bands.get(band.item.id) !== band) return;
  if (!found) { band.entry.dataset.picture = 'cover'; showImage(cover); return; }
  band.entry.dataset.picture = 'map';
  band.strip.show(found.scene, comboColors(found.scene, BUILT_IN_SKIN, {}));
  renderBand(band);
  if (found.url ?? cover) showImage(found.url ?? cover);
}
function renderBand(band) {
  const { item, entry } = band;
  const finished = TERMINAL_STATUSES.includes(item.status);
  entry.dataset.status = item.status;
  entry.dataset.gone = String(finished && !item.videoAvailable);
  band.strip.set(item.status === 'completed' ? 1 : percent(item.progress) / 100);
  const line = historyLine(item);
  const drawn = JSON.stringify([line, band.open, currentLanguage]);
  if (drawn !== band.drawn) {
    band.drawn = drawn;
    const title = element('h2', 'htitle');
    const toggle = button(mapTitle(item.beatmap), '', () => { band.open = !band.open; renderBand(band); band.info.querySelector('button').focus({ preventScroll: true }); });
    toggle.setAttribute('aria-expanded', String(band.open));
    title.append(toggle);
    const meta = element('p', 'hmeta');
    meta.append(...line.map(([text, className]) => element('span', className, text)));
    band.info.replaceChildren(title, meta);
    if (band.open) {
      const more = element('dl', 'hmore');
      const facts = item.beatmap?.version ? [[t('facts.difficulty'), item.beatmap.version], ...renderFacts(item)] : renderFacts(item);
      more.append(...factRows(facts));
      band.info.append(more);
    }
  }
  const acted = JSON.stringify([finished, item.videoAvailable, item.filesDeleted, currentLanguage]);
  if (acted === band.acted) return;
  band.acted = acted;
  const open = () => { window.location.hash = `#/render/${item.id}`; };
  const watch = () => { playId = item.id; open(); };
  if (!finished) { band.actions.replaceChildren(button(t('history.follow'), 'glass', open)); return; }
  band.actions.replaceChildren(...[
    item.videoAvailable ? iconButton('i-play', t('history.preview'), 'glass round', watch) : null,
    item.videoAvailable ? iconButton('i-dl', t('history.download'), 'glass round', () => downloadVideo(item.id)) : null,
    item.filesDeleted ? null : iconButton('i-del', t('history.deleteFiles'), 'glass round', () => deleteHistoryFiles(item.id)),
  ].filter(Boolean));
}
/** The one line under a title: when, which difficulty, who, how, and whatever is not as usual. */
function historyLine(item) {
  const running = !TERMINAL_STATUSES.includes(item.status);
  return [
    running ? [t(`status.${item.status}`, { position: item.queuePosition || '?', progress: percent(item.progress) }, item.status), 'now-running'] : null,
    [relativeTime(item.createdAt), ''],
    [item.beatmap?.version, ''],
    [item.player, ''],
    [item.mods, ''],
    item.error ? [errorText(item.error), 'now-running'] : item.status === 'cancelled' ? [t('status.cancelled'), ''] : null,
    item.status === 'completed' && !item.videoAvailable ? [t('history.deleted'), ''] : null,
  ].filter((part) => part?.[0]);
}
async function deleteHistoryFiles(id) {
  if (!window.confirm(t('history.confirmDelete'))) return;
  let response;
  try { response = await api(`/api/renders/${id}/files`, { method: 'DELETE' }); } catch { response = null; }
  if (id === jobId) pollJob();
  await loadHistory(response?.ok ? null : (response && (await readJson(response))?.error) ?? { key: 'history.failed' });
}
function mapTitle(beatmap) {
  if (!beatmap?.title) return beatmap?.id ? `#${beatmap.id}` : t('history.unknownMap');
  return beatmap.artist ? `${beatmap.artist} – ${beatmap.title}` : beatmap.title;
}
function fullMapTitle(beatmap) {
  return beatmap?.title && beatmap.version ? `${mapTitle(beatmap)} [${beatmap.version}]` : mapTitle(beatmap);
}
function formatTime(value) {
  return typeof value === 'number' ? new Date(value).toLocaleString(currentLanguage, { dateStyle: 'short', timeStyle: 'short' }) : '';
}
function relativeTime(value) {
  if (typeof value !== 'number') return '';
  const minutes = Math.min(0, Math.round((value - Date.now()) / 60_000));
  if (Math.abs(minutes) >= 24 * 60) return formatTime(value);
  const format = new Intl.RelativeTimeFormat(currentLanguage, { numeric: 'auto' });
  if (minutes === 0) return format.format(0, 'second');
  return Math.abs(minutes) < 60 ? format.format(minutes, 'minute') : format.format(Math.round(minutes / 60), 'hour');
}
/** 3:12, for positions and lengths. */
function formatClock(seconds) {
  const whole = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}
/** 1 min 12 s in words, for durations. */
function spokenDuration(value) {
  const seconds = Math.max(1, Math.round(value));
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  if (h > 0) return t('units.hours', { h, m });
  return m > 0 ? t('units.minutes', { m, s }) : t('units.seconds', { s });
}
function formatSize(bytes) {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}
function groupsOfThree(value) {
  return String(Math.max(0, Math.round(value))).replace(/\B(?=(\d{3})+$)/g, ' ').split(' ');
}

// ---- plugins (All settings → Plugins, built from /api/plugins manifests) ----
async function loadPlugins() {
  try {
    const response = await api('/api/plugins', { cache: 'no-store' });
    const data = await readJson(response);
    if (response.ok && Array.isArray(data?.plugins)) plugins = data.plugins.filter((plugin) => typeof plugin?.id === 'string');
  } catch { /* keep what is shown */ }
  renderPlugins();
}
// Manifest strings in the page language, then English, then the manifest's own text.
function pluginText(plugin, pick, fallback) {
  for (const language of [currentLanguage, 'en']) {
    const strings = plugin.i18n?.[language];
    const text = strings ? pick(strings) : undefined;
    if (typeof text === 'string' && text) return text;
  }
  return fallback;
}
function pluginValue(plugin, option) {
  const value = pluginValues[plugin.id]?.[option.key];
  if (option.type === 'toggle') return typeof value === 'boolean' ? value : option.default;
  if (option.type === 'select') return option.values.includes(value) ? value : option.default;
  return typeof value === 'number' && value >= option.min && value <= option.max ? value : option.default;
}
function setPluginValue(id, key, value) {
  pluginValues = { ...pluginValues, [id]: { ...pluginValues[id], [key]: value } };
  optionsChanged();
}
function renderPlugins() {
  pluginsNone.hidden = plugins.length > 0;
  pluginList.replaceChildren(...plugins.map((plugin) => {
    const block = document.createElement('div');
    block.className = 'plugin';
    const title = document.createElement('p');
    title.className = 'plugin-title';
    title.textContent = `${pluginText(plugin, (s) => s.name, plugin.name)} ${plugin.version ?? ''}`.trim();
    const about = document.createElement('p');
    about.className = 'note';
    about.textContent = plugin.available ? pluginText(plugin, (s) => s.description, plugin.description ?? '')
      : t('settings.plugins.unavailable', { reason: plugin.reason ?? '' });
    const enabled = { key: PLUGIN_ENABLED, type: 'toggle', default: false };
    const controls = [enabled, ...(Array.isArray(plugin.options) ? plugin.options : [])].map((option) => pluginControl(plugin, option));
    block.replaceChildren(title, about, ...controls);
    return block;
  }));
  if (settingsSearch.value) filterSettings();
}
function pluginControl(plugin, option) {
  const label = document.createElement('label');
  const name = document.createElement('span');
  name.textContent = option.key === PLUGIN_ENABLED ? t('settings.plugins.enable')
    : pluginText(plugin, (s) => s.options?.[option.key]?.label, option.key);
  const value = pluginValue(plugin, option);
  let input;
  if (option.type === 'toggle') {
    label.className = 'setting switch';
    input = document.createElement('input');
    input.type = 'checkbox'; input.className = 'tog-input'; input.checked = value;
    input.addEventListener('change', () => setPluginValue(plugin.id, option.key, input.checked));
    const knob = document.createElement('span'); knob.className = 'tog'; knob.setAttribute('aria-hidden', 'true');
    label.append(name, input, knob);
  } else if (option.type === 'select') {
    label.className = 'setting choice';
    input = document.createElement('select');
    input.className = 'select';
    input.append(...option.values.map((choice) => {
      const item = document.createElement('option');
      item.value = choice;
      item.textContent = pluginText(plugin, (s) => s.options?.[option.key]?.values?.[choice], choice);
      return item;
    }));
    input.value = value;
    input.addEventListener('change', () => setPluginValue(plugin.id, option.key, input.value));
    label.append(name, input);
  } else {
    label.className = 'setting slider';
    const range = document.createElement('span'); range.className = 'range';
    input = document.createElement('input');
    input.type = 'range'; input.min = String(option.min); input.max = String(option.max); input.step = String(option.step ?? 1);
    input.value = String(value);
    const output = document.createElement('output');
    const show = () => { output.value = `${input.value}${option.unit ?? ''}`; };
    show();
    input.addEventListener('input', () => { show(); setPluginValue(plugin.id, option.key, Number(input.value)); });
    range.append(input, output);
    label.append(name, range);
  }
  input.dataset.plugin = plugin.id;
  input.dataset.pluginKey = option.key;
  input.disabled = !plugin.available;
  return label;
}
// The options of every plugin the page knows (also ones from a preset whose plugin is not listed yet).
function pluginOptions() {
  return JSON.parse(JSON.stringify(pluginValues));
}

// ---- skins: the chosen one plays the map on screen ----
async function loadSkins() {
  let names = [];
  let loaded = false;
  try {
    const response = await api('/api/skins', { cache: 'no-store' });
    const data = await readJson(response);
    loaded = response.ok && Array.isArray(data?.skins);
    if (loaded) names = data.skins.map((skin) => skin?.name).filter((name) => typeof name === 'string');
  } catch { /* keep the built-in default only */ }
  skinNames = ['default', ...names.filter((name) => name !== 'default')];
  const wanted = skinSelect.dataset.wanted ?? skinSelect.value;
  skinSelect.replaceChildren(...skinNames.map((name) => {
    const option = document.createElement('option');
    option.value = name;
    if (name === 'default') { option.dataset.i18n = 'settings.skin.default'; option.textContent = t('settings.skin.default'); } else option.textContent = name;
    return option;
  }));
  skinSelect.value = skinNames.includes(wanted) ? wanted : 'default';
  // Keep waiting for the wanted skin while the list can't load (missing token, server down).
  if (loaded && skinSelect.dataset.wanted !== undefined) { delete skinSelect.dataset.wanted; rememberOptions(); }
  renderSkins(); syncOptions();
}
/** Colours and pictures of a skin. `only`: fetch just these elements (the small signs need four). */
async function loadSkin(name, only = null) {
  if (!skins.has(name)) {
    const pending = api(`/api/skins/${encodeURIComponent(name)}`, { cache: 'no-store' })
      .then(async (response) => (response.ok ? { ...await response.json(), images: new Map(), asked: new Map() } : BUILT_IN_SKIN))
      .catch(() => { skins.delete(name); return BUILT_IN_SKIN; });
    skins.set(name, pending);
  }
  const skin = await skins.get(name);
  // The picture of the main menu is large: only who shows it asks for it by name.
  const wanted = only ?? Object.keys(skin.elements).filter((element) => element !== 'background');
  await Promise.all(wanted.filter((element) => element in skin.elements).map((element) => {
    if (!skin.asked.has(element)) skin.asked.set(element, loadSkinImage(name, element).then((image) => { if (image) skin.images.set(element, image); }));
    return skin.asked.get(element);
  }));
  return skin;
}
async function loadSkinImage(name, element) {
  try {
    const response = await api(`/api/skins/${encodeURIComponent(name)}/${element}`);
    return response.ok ? await createImageBitmap(await response.blob()) : null;
  } catch { return null; }
}
function renderSkins() {
  const chosen = skinSelect.value;
  skinsTitle.textContent = skinLabel(chosen);
  const shown = [...skinList.querySelectorAll('canvas')].map((canvas) => canvas.dataset.name);
  const changed = JSON.stringify(shown) !== JSON.stringify(skinNames);
  if (changed) {
    skinList.replaceChildren(...skinNames.map((name) => {
      const entry = element('li', '');
      const choose = button('', '', () => { skinSelect.value = name; optionsChanged(); renderSkins(); });
      const canvas = document.createElement('canvas');
      canvas.dataset.name = name; canvas.setAttribute('aria-hidden', 'true');
      choose.append(canvas, element('span', ''));
      entry.append(choose);
      skinSigns.observe(canvas);
      return entry;
    }));
  }
  for (const [index, name] of skinNames.entries()) {
    const choose = skinList.children[index].firstChild;
    choose.setAttribute('aria-pressed', String(name === chosen));
    choose.lastChild.textContent = skinLabel(name);
    choose.title = skinLabel(name);
  }
  if (changed) showChosenSkin();
}
/** Every part of the chosen skin, below the play. */
function renderParts(name, skin) {
  if (route !== 'skins') return;
  const key = JSON.stringify([name, currentLanguage]);
  if (partsKey === key) return;
  partsKey = key;
  skinPartList.replaceChildren(...skinParts(skin).map(([part, sheets]) => {
    const row = element('div', '');
    row.dataset.part = part;
    const content = element('dd', '');
    content.setAttribute('aria-hidden', 'true');
    content.append(...sheets);
    row.append(element('dt', '', t(`skins.parts.${part}`)), content);
    return row;
  }));
}

// ---- playing on the skins page ----
function onField(input) {
  return route === 'skins' && picture.scene === practice && !stage.still.matches && !document.querySelector('dialog[open]')
    && !input.target.closest?.(CONTROLS) && window.scrollY < stageBox.clientHeight / 2 && stage.covers(input.clientX, input.clientY + window.scrollY);
}
function moveHand({ clientX: x, clientY, pointerType }) {
  const y = clientY + window.scrollY;
  if (!stage.hand) {
    const play = new Hands(practice, { onHit: () => skinSounds.play(skinSelect.value, 'hit'), onBreak: () => skinSounds.play(skinSelect.value, 'break') });
    play.restart(stage.now);
    stage.hand = { play, x, y, trail: [] };
    document.body.dataset.playing = 'true';
  }
  const { hand } = stage;
  if (pointerType !== 'touch') hand.trail.push({ x: hand.x, y: hand.y, at: performance.now() });
  hand.x = x; hand.y = y;
  clearTimeout(handIdle);
  handIdle = setTimeout(dropHand, pointerType === 'touch' ? HAND_IDLE_TOUCH_MS : HAND_IDLE_MS);
}
function pressHand() {
  const { hand } = stage;
  const name = skinSelect.value;
  loadSkin(name, []).then((skin) => skinSounds.load(name, skin.sounds ?? []));
  hand.play.press(...stage.field(hand.x, hand.y), stage.now);
}
function dropHand() {
  if (!stage.hand) return;
  clearTimeout(handIdle);
  stage.hand = null;
  delete document.body.dataset.playing;
}

function showChosenSkin() {
  skinList.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
function skinLabel(name) {
  return name === 'default' ? t('settings.skin.default') : name;
}
async function uploadSkin(file) {
  if (!file || skinBusy) return;
  if (!file.name.toLowerCase().endsWith('.osk')) { showSkin({ code: 'SKIN_INVALID' }, 'error'); return; }
  skinBusy = true; skinDrop.setAttribute('aria-busy', 'true');
  showSkin({ key: 'skins.uploading' }, 'info');
  try {
    const form = new FormData();
    form.append('skin', file);
    const response = await api('/api/skins', { method: 'POST', body: form });
    const data = await readJson(response);
    if (!response.ok || typeof data?.name !== 'string') { showSkin(data?.error ?? { key: 'skins.failed' }, 'error'); return; }
    // An upload may replace a skin of the same name.
    skins.delete(data.name); skinSounds.forget(data.name); partsKey = null; skinList.replaceChildren();
    skinSelect.dataset.wanted = data.name;
    await loadSkins();
    showSkin({ key: 'skins.installed', vars: { name: data.name } }, 'ok');
  } catch {
    showSkin({ key: 'skins.failed' }, 'error');
  } finally { skinBusy = false; skinDrop.setAttribute('aria-busy', 'false'); }
}
function showSkin(problem, tone) {
  skinMessage = { problem, tone }; renderSkinStatus();
}
function renderSkinStatus() {
  skinStatus.textContent = skinMessage ? errorText(skinMessage.problem) : '';
  skinStatus.dataset.tone = skinMessage?.tone ?? '';
}

// ---- health, diagnostics ----
async function loadHealth() {
  try {
    const response = await fetch('/health', { cache: 'no-store' });
    const data = await response.json();
    if (data?.status !== 'ok' && data?.status !== 'degraded') return;
    health = data; renderHealth(); syncBloomOverride();
  } catch { /* informational only: keep the last known state */ }
}
function encoderLabel(encoder) {
  if (typeof encoder !== 'string' || encoder === 'unknown') return t('encoder.unknown');
  const family = ENCODER_FAMILIES.find(([pattern]) => pattern.test(encoder))?.[1];
  return family ? t(`encoder.${family}`, {}, encoder) : encoder;
}
function encoderKind() {
  return health.encoderKind ?? (health.encoder === 'libx264' ? 'software' : health.encoder === 'unknown' ? 'none' : 'hardware');
}
function renderHealth() {
  if (!health) return;
  const kind = encoderKind();
  const degraded = health.status === 'degraded';
  const reason = degraded && typeof health.reason === 'string' ? t(`reason.${health.reason}`, {}, health.reason) : '';
  const works = kind === 'hardware' || kind === 'software';
  rendererLabel.textContent = works ? t('renderer.chip', { kind: t(`renderer.kind.${kind}`) }) : t('renderer.none');
  rendererReason.textContent = reason || (kind === 'software' ? t('renderer.readySoftware') : '');
  rendererStatus.dataset.state = degraded ? 'bad' : 'ok';
  // Only a problem is worth a place next to the navigation.
  rendererNotice.hidden = !degraded;
  syncInsets();
  rendererNotice.textContent = reason || t('diagnostics.renderer.degraded');
  const reporting = health.reportWebhook === true;
  diagSend.hidden = !reporting; diagAutoSend.hidden = !reporting; diagPrivacy.hidden = reporting;
  renderMachine();
}
function renderMachine() {
  const facts = [
    [t('diagnostics.renderer.encoder'), health.encoder === 'unknown' ? null : encoderLabel(health.encoder)],
    [t('diagnostics.renderer.display'), health.display ? t('diagnostics.renderer.available') : t('diagnostics.renderer.unavailable')],
    [t('diagnostics.renderer.platform'), PLATFORMS[health.platform] ?? health.platform],
    [t('diagnostics.renderer.queue'), String(health.queue ?? 0)],
    [t('diagnostics.renderer.disk'), formatBytes(health.freeDiskBytes)],
  ].filter(([, value]) => value);
  rendererFacts.replaceChildren(...factRows(facts));
}
function renderProbes() {
  const probes = Array.isArray(diagnosticsReport?.encoderProbes) && diagnosticsReport.encoderProbes.length
    ? diagnosticsReport.encoderProbes : diagnosticsReport?.preflight?.probes ?? [];
  probesEmpty.hidden = probes.length > 0;
  probeList.replaceChildren(...probes.filter((probe) => typeof probe?.encoder === 'string').map((probe) => {
    const entry = element('li', probe.ok ? 'ok' : 'bad');
    entry.title = probe.encoder;
    entry.append(
      element('span', '', encoderLabel(probe.encoder)),
      element('b', '', probe.ok ? t('diagnostics.renderer.probeOk') : t('diagnostics.renderer.probeFailed')),
    );
    return entry;
  }));
}
function formatBytes(bytes) {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes)) return '';
  const size = bytes / 1024 ** 3;
  return `${size.toFixed(size < 100 ? 1 : 0)} GiB`;
}
async function fetchDiagnostics() {
  if (diagnosticsBusy) return null;
  setDiagnosticsBusy(true); showDiagnostics('diagnostics.loading', 'info');
  try {
    const response = await api('/api/diagnostics', { cache: 'no-store' });
    const report = await readJson(response);
    if (isUnauthorized(response, report)) { showDiagnostics('diagnostics.needsToken', 'error'); return null; }
    if (!response.ok || !report || typeof report !== 'object' || Array.isArray(report)) { showDiagnostics('diagnostics.failed', 'error'); return null; }
    diagnosticsReport = report; showDiagnostics(null); renderProbes();
    return report;
  } catch {
    showDiagnostics('diagnostics.failed', 'error'); return null;
  } finally { setDiagnosticsBusy(false); }
}
async function downloadDiagnostics() {
  const report = await fetchDiagnostics();
  if (!report) return;
  saveBlob(new Blob([`${JSON.stringify(report, null, 2)}\n`], { type: 'application/json' }), `osu-render-diagnostics-${fileTimestamp(new Date())}.json`);
  showDiagnostics('diagnostics.downloaded', 'ok');
}
async function copyDiagnostics() {
  const report = diagnosticsReport ?? await fetchDiagnostics();
  if (!report) return;
  const body = report.issue?.body;
  if (typeof body !== 'string' || !body) { showDiagnostics('diagnostics.failed', 'error'); return; }
  if (await copyText(body)) { diagSummary.hidden = true; showDiagnostics('diagnostics.copied', 'ok'); return; }
  diagSummary.value = body; diagSummary.hidden = false; diagSummary.focus(); diagSummary.select();
  showDiagnostics('diagnostics.copyManual', 'error');
}
async function openIssue() {
  let report = diagnosticsReport;
  if (!report) {
    report = await fetchDiagnostics();
    if (!report) return;
    // Popup blockers drop window.open once the click's user activation has expired (slow self-tests).
    if (navigator.userActivation && !navigator.userActivation.isActive) { showDiagnostics('diagnostics.openAgain', 'info'); return; }
  }
  const url = report.issue?.url;
  if (typeof url !== 'string' || !url.startsWith(ISSUE_URL_PREFIX)) { showDiagnostics('diagnostics.noIssueLink', 'error'); return; }
  window.open(url, '_blank', 'noopener');
  showDiagnostics('diagnostics.opened', 'ok');
}
async function sendDiagnostics() {
  if (diagnosticsBusy) return;
  setDiagnosticsBusy(true); showDiagnostics('diagnostics.sending', 'info');
  try {
    const response = await api('/api/diagnostics/send', { method: 'POST' });
    const data = await readJson(response);
    if (isUnauthorized(response, data)) { showDiagnostics('diagnostics.needsToken', 'error'); return; }
    if (response.ok && data?.sent === true) { showDiagnostics('diagnostics.sent', 'ok'); return; }
    showDiagnostics(data?.error?.code === 'REPORT_WEBHOOK_DISABLED' ? 'errors.REPORT_WEBHOOK_DISABLED' : 'errors.REPORT_SEND_FAILED', 'error');
  } catch {
    showDiagnostics('errors.REPORT_SEND_FAILED', 'error');
  } finally { setDiagnosticsBusy(false); }
}
function setDiagnosticsBusy(busy) {
  diagnosticsBusy = busy;
  diagnosticsCard.setAttribute('aria-busy', String(busy));
  for (const control of [diagSend, diagDownload, diagCopy, diagIssue]) control.setAttribute('aria-disabled', String(busy));
}
function showDiagnostics(key, tone) {
  diagnosticsMessage = key ? { key, tone } : null; renderDiagnosticsStatus();
}
function renderDiagnosticsStatus() {
  diagStatus.textContent = diagnosticsMessage ? t(diagnosticsMessage.key) : '';
  diagStatus.dataset.tone = diagnosticsMessage?.tone ?? '';
}
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* insecure context or denied: try the legacy path */ }
  const scratch = document.createElement('textarea');
  scratch.value = text; scratch.readOnly = true; scratch.className = 'clipboard-scratch';
  document.body.append(scratch); scratch.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { scratch.remove(); }
}

// ---- in-app update ----
async function loadUpdate() {
  try {
    const response = await api('/api/update', { cache: 'no-store' });
    const data = response.ok ? await readJson(response) : null;
    if (typeof data?.current !== 'string') return;
    update = data;
  } catch { return; } // informational only
  const target = storageGet(sessionStorage, UPDATE_STORAGE_KEY);
  storageSet(sessionStorage, UPDATE_STORAGE_KEY, null);
  if (target) {
    updateMessage = update.current === target
      ? { key: 'update.done', vars: { version: target }, tone: 'ok' }
      : { key: 'update.notInstalled', vars: { version: update.current }, tone: 'error' };
  }
  renderUpdate();
}
function renderUpdate() {
  const available = update?.available === true && typeof update.latest === 'string';
  updateOpen.hidden = !available && !updateMessage;
  syncInsets();
  if (updateOpen.hidden) { showUpdate(false); return; }
  updateOpen.textContent = available ? t('update.available', { version: update.latest }) : t('update.title');
  updateBanner.dataset.tone = updateMessage?.tone ?? 'info';
  updateBanner.setAttribute('aria-busy', String(updateBusy));
  updateTitle.textContent = available ? t('update.available', { version: update.latest }) : '';
  if (updateMessage?.problem) updateDetail.textContent = errorText(updateMessage.problem);
  else if (updateMessage) updateDetail.textContent = t(updateMessage.key, updateMessage.vars);
  else updateDetail.textContent = update.portable ? t('update.current', { current: update.current }) : t('update.gitHint');
  // What happens to an update is said where it was started, or right away after the page came back.
  if (updateMessage && updateMessage !== updateShown) { updateShown = updateMessage; showUpdate(true); }
  updateApply.hidden = !available || update.portable !== true;
  updateApply.setAttribute('aria-disabled', String(updateBusy));
  const notesUrl = typeof update?.notesUrl === 'string' && update.notesUrl.startsWith(ISSUE_URL_PREFIX) ? update.notesUrl : null;
  updateNotes.hidden = !available || !notesUrl;
  if (notesUrl) updateNotes.href = notesUrl;
  const notes = available && Array.isArray(update.notes) ? update.notes.filter((note) => typeof note === 'string' && note !== '') : [];
  updateWhatsNew.hidden = notes.length === 0;
  const shown = [...updateNoteList.children].map((item) => item.textContent);
  if (shown.length !== notes.length || shown.some((text, index) => text !== notes[index])) {
    updateNoteList.replaceChildren(...notes.map((note) => {
      const item = document.createElement('li');
      item.textContent = note;
      return item;
    }));
  }
}
function showUpdate(open) {
  updateBanner.hidden = !open;
  updateOpen.setAttribute('aria-expanded', String(open));
}
async function applyUpdate() {
  if (updateBusy || update?.available !== true) return;
  if (!window.confirm(t('update.confirm', { version: update.latest }))) return;
  updateBusy = true; updateMessage = { key: 'update.downloading', vars: {}, tone: 'info' }; renderUpdate();
  let response = null;
  let data = null;
  try { response = await api('/api/update/apply', { method: 'POST' }); data = await readJson(response); } catch { /* reported below */ }
  if (!response?.ok || data?.applying !== true || typeof data.version !== 'string') {
    updateBusy = false; updateMessage = { problem: data?.error ?? { code: 'UPDATE_FAILED' }, tone: 'error' }; renderUpdate();
    return;
  }
  storageSet(sessionStorage, UPDATE_STORAGE_KEY, data.version);
  updateMessage = { key: 'update.restarting', vars: { version: data.version }, tone: 'info' }; renderUpdate();
  await waitForRestart(data.version);
}
// The server exits, start.bat installs the files and starts it again: reload once it answers as the new version
// (or answers again after having been down, so the page can show that the update was rolled back).
async function waitForRestart(version) {
  const deadline = Date.now() + UPDATE_RESTART_TIMEOUT_MS;
  let wentDown = false;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, UPDATE_POLL_MS));
    let up = false;
    try { up = (await fetch('/health', { cache: 'no-store' })).ok; } catch { /* still restarting */ }
    if (!up) { wentDown = true; continue; }
    let current = null;
    try { current = (await readJson(await api('/api/update', { cache: 'no-store' })))?.current ?? null; } catch { /* retry */ }
    if (wentDown || current === version) { window.location.reload(); return; }
  }
  updateBusy = false; updateMessage = { key: 'update.timeout', vars: {}, tone: 'error' }; renderUpdate();
}

// ---- i18n ----
function detectLanguage() {
  const stored = storageGet(localStorage, LANGUAGE_STORAGE_KEY);
  if (LANGUAGES.includes(stored)) return stored;
  for (const tag of navigator.languages?.length ? navigator.languages : [navigator.language ?? '']) {
    const lower = tag.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-TW';
    if (lower.startsWith('es')) return 'es';
    if (lower.startsWith('en')) return 'en';
  }
  return FALLBACK_LANGUAGE;
}
async function setLanguage(language) {
  const request = ++languageRequest;
  let loaded = await loadMessages(language);
  if (!loaded && language !== FALLBACK_LANGUAGE) loaded = await loadMessages(FALLBACK_LANGUAGE);
  if (request !== languageRequest || !loaded) return; // superseded, or nothing loaded: keep the text already on screen
  messages = loaded.messages;
  currentLanguage = loaded.language;
  document.documentElement.lang = loaded.language;
  for (const button of languageButtons) button.setAttribute('aria-pressed', String(button.dataset.lang === loaded.language));
  applyTranslations();
  renderSwitchState(); renderPresets(); renderPresetStatus();
  renderHealth(); renderJob(); renderFilm(); renderHistory(); renderSkins(); renderSkinStatus();
  renderDiagnosticsStatus(); renderProbes(); renderUpdate(); renderPlugins();
  if (settingsSearch.value) filterSettings();
}
async function loadMessages(language) {
  try {
    const response = await fetch(`/i18n/${encodeURIComponent(language)}.json`);
    if (!response.ok) return null;
    const data = await response.json();
    return data && typeof data === 'object' && !Array.isArray(data) ? { language, messages: data } : null;
  } catch { return null; }
}
function lookup(key) {
  let node = messages;
  for (const part of key.split('.')) {
    if (node === null || typeof node !== 'object' || !Object.hasOwn(node, part)) return undefined;
    node = node[part];
  }
  return typeof node === 'string' ? node : undefined;
}
function format(text, vars) {
  return text.replace(/\{(\w+)\}/g, (match, name) => (vars[name] === undefined ? match : String(vars[name])));
}
function t(key, vars = {}, fallback = key) {
  const text = lookup(key);
  return text === undefined ? fallback : format(text, vars);
}
function applyTranslations() {
  for (const node of document.querySelectorAll('[data-i18n]')) {
    const text = lookup(node.dataset.i18n);
    if (text !== undefined) node.textContent = format(text, { n: node.dataset.i18nN });
  }
  for (const attribute of I18N_ATTRIBUTES) {
    for (const node of document.querySelectorAll(`[data-i18n-${attribute}]`)) {
      const text = lookup(node.getAttribute(`data-i18n-${attribute}`));
      if (text !== undefined) node.setAttribute(attribute, text);
    }
  }
}
function errorText(problem) {
  if (!problem) return '';
  if (problem.key) return t(problem.key, problem.vars);
  return t(`errors.${problem.code}`, {}, problem.message ?? String(problem.code ?? ''));
}

// ---- small helpers ----
function api(url, options = {}) {
  const headers = new Headers(options.headers);
  if (token.value) headers.set('Authorization', `Bearer ${token.value}`);
  return fetch(url, { ...options, headers }).then((response) => {
    // The page asks for a token only when the server does.
    if (response.status === 401) requireToken(); else if (tokenNeeded && !changingToken) acceptToken();
    return response;
  });
}
function requireToken() {
  if (tokenNeeded) return;
  tokenNeeded = true;
  tokenError.hidden = changingToken || !token.value;
  renderBlocks(); renderScore(pictureOptions());
}
function useToken() {
  storageSet(sessionStorage, TOKEN_STORAGE_KEY, token.value || null);
  tokenNeeded = false; changingToken = false; historyItems = null; historyMessage = null; pictureKey = null;
  skins.clear(); skins.set('default', BUILT_IN_SKIN); pictures.clear();
  renderBlocks();
  loadSkins(); loadPlugins(); loadHistory(); loadUpdate();
  if (jobId) startJobPolling();
}
function acceptToken() {
  tokenNeeded = false; renderBlocks();
}
function isInside(box, { clientX, clientY }) {
  const { left, right, top, bottom } = box.getBoundingClientRect();
  return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
}
function isUnauthorized(response, data) {
  return response.status === 401 || data?.error?.code === 'UNAUTHORIZED';
}
async function readJson(response) {
  try { return await response.json(); } catch { return null; }
}
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}
function iconButton(icon, label, className, onClick) {
  const node = document.createElement('button');
  node.type = 'button'; node.className = className;
  node.setAttribute('aria-label', label); node.title = label;
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#${icon}`);
  svg.append(use); node.append(svg);
  node.addEventListener('click', onClick);
  return node;
}
function button(text, className, onClick) {
  const node = document.createElement('button');
  node.type = 'button'; node.className = className; node.textContent = text;
  node.addEventListener('click', onClick);
  return node;
}
function saveBlob(blob, filename) {
  const link = document.createElement('a'); link.href = URL.createObjectURL(blob);
  link.download = filename; link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function fileTimestamp(date) {
  const pad = (value) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}
