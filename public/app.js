// osu-render web UI. Plain ES modules, no build step: every dynamic text goes through textContent or DOM APIs.
// The queue stands on the left, the render on the screen in the middle, its settings on the right. What the picture
// looks like is up to scene.js, how renders are grouped to queue.js, which replays can battle to battle.js; this file
// decides what is shown.
import { Picks, readReplay } from './battle.js';
import { Hands, hitTimes, practiceScene } from './practice.js';
import { ENDED_STATUSES, RUNNING_STATUSES, UploadLine, WAITING_STATUSES, changesBetween, etaSeconds, followed, groupsOf, moved, namesOfFile, secondsLeft, sharedOptions, withChanges } from './queue.js';
import { BUILT_IN_SKIN, Stage, Strip, bestMoment, comboColors, drawSkin, songSpan } from './scene.js';
import { skinParts } from './skin-parts.js';
import { QUIET_LEVEL, SkinSounds } from './skin-sounds.js';

const $ = (selector) => document.querySelector(selector);
const SVG_NS = 'http://www.w3.org/2000/svg';

const ROUTES = ['render', 'skins', 'diagnostics'];
const DEFAULT_ROUTE = 'render';
const FALLBACK_LANGUAGE = 'en';
const LANGUAGE_STORAGE_KEY = 'language';
const TOKEN_STORAGE_KEY = 'serviceToken';
const PRESETS_STORAGE_KEY = 'renderPresets';
const LAST_OPTIONS_STORAGE_KEY = 'lastRenderOptions';
const UPDATE_STORAGE_KEY = 'updateTarget';
const VOLUME_STORAGE_KEY = 'playerVolume';
const SKIN_SOUND_STORAGE_KEY = 'skinSound';
const DOWNLOADED_STORAGE_KEY = 'downloadedRenders';
const HEALTH_REFRESH_MS = 30_000;
const UPDATE_REFRESH_MS = 10 * 60_000;
const RUNNING_POLL_MS = 1500;
const WAITING_POLL_MS = 3000;
const HIDDEN_POLL_MS = 6000;
const OFFLINE_POLL_MS = 4000;
/** The server's own limits: 100 unfinished renders of one client, 200 rows in one answer. */
const LIST_LIMITS = [100, 200];
const UPDATE_POLL_MS = 2000;
const UPDATE_RESTART_TIMEOUT_MS = 10 * 60_000;
/** A slider that is dragged sends its last value, not every step. */
const CHANGE_DELAY_MS = 350;
/** Browsers drop downloads that start in the same moment. */
const DOWNLOAD_GAP_MS = 500;
const ISSUE_URL_PREFIX = 'https://github.com/';
// The map is on the server's disk from here on, so its picture can be asked for.
const MAPPED_STATUSES = ['queued', ...RUNNING_STATUSES, ...ENDED_STATUSES];
// Problems with the replay itself: rendering the same file again can't help.
const FILE_ERRORS = ['INVALID_REPLAY', 'UNSUPPORTED_MODE', 'REPLAY_TOO_LARGE', 'INVALID_OPTIONS'];
const ENCODER_FAMILIES = [[/_nvenc$/, 'nvenc'], [/_amf$/, 'amf'], [/_qsv$/, 'qsv'], [/^libx264$/, 'x264']];
const I18N_ATTRIBUTES = ['placeholder', 'aria-label', 'title'];
const PERCENT_RANGES = ['masterVolume', 'musicVolume', 'sampleVolume', 'backgroundDim', 'backgroundBlur', 'playfieldScale'];
const PLATFORMS = { linux: 'Linux', win32: 'Windows', darwin: 'macOS' };
// The switch every plugin gets (its option key on the server).
const PLUGIN_ENABLED = 'enabled';
const PLUGIN_SWITCH = { key: PLUGIN_ENABLED, type: 'toggle', default: false };
const PICTURES_KEPT = 12;
const SKIN_SIGN_ELEMENTS = ['background', 'hitcircle', 'hitcircleoverlay', 'approachcircle', 'default-1'];
// The skins page shows a skin as it is, whatever is set for the next render.
/** Twice as high as a row of the queue shows it. */
const THUMB_HEIGHT = 120;
const THUMB_TRIES = 5;
/** Why one render cannot be started again while the others may. */
const OWN_ERRORS = ['REPLAY_GONE', 'INVALID_OPTIONS', 'INVALID_REPLAY', 'RENDER_ACTIVE', 'NOT_FOUND'];
const SKIN_SHOW = { useSkinColors: true, useSkinCursor: true, cursorSize: 12, backgroundDim: 45, backgroundBlur: 0, playfieldScale: 100, resolution: '1080p' };
/** After this long without a move the pattern plays itself again; after a tap sooner. */
const HAND_IDLE_MS = 6000;
const HAND_IDLE_TOUCH_MS = 1600;
/** The pattern's sounds are handed over this long before their time: pictures come too unevenly to start them. */
const SOUND_AHEAD_MS = 120;
const HIT_KEYS = ['KeyZ', 'KeyX'];
/** What players call a play without mods, in every language. */
const NO_MODS = 'NM';
const LAZY_MARGIN = '400px';
const FILM_STEP_S = 5;
/** osu!'s screen is 480 lines high; the playfield takes 384 of them and stands 8 lower than the middle. */
const SCREEN_LINES = 480;
const FIELD_ABOVE = 56;
const FIELD_BELOW = 40;
const COMBO_EDGE = 20;
const PHONE = window.matchMedia('(max-width: 760px)');

const languageSelect = $('#language');
const LANGUAGES = [...languageSelect.options].map((option) => option.value);
const tabs = [...document.querySelectorAll('[data-route]')];
const views = Object.fromEntries(ROUTES.map((route) => [route, $(`#view-${route}`)]));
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
const addReplays = $('#addReplays');
const chooseReplays = $('#chooseReplays');
const fileInput = $('#file');
const battleOpen = $('#battleOpen');
const battleFiles = $('#battleFiles');
const battleDialog = $('#battleDialog');
const battleClose = $('#battleClose');
const battleSides = $('#battleSides');
const battleMap = $('#battleMap');
const battleLooks = [...document.querySelectorAll('[name="battleLook"]')];
const battleStart = $('#battleStart');
const battleError = $('#battleError');
const battleOffers = $('#battleOffers');
const battleList = $('#battleList');
const battleView = $('#battleView');
const tokenField = $('#tokenField');
const tokenError = $('#tokenError');
const tokenSection = $('#tokenSection');
const tokenChange = $('#tokenChange');
const token = $('#token');
const bench = $('#bench');
const queueList = $('#queue');
const GROUPS = Object.fromEntries(['running', 'waiting', 'unfinished', 'done', 'earlier'].map((name) => [name, { box: $(`#${name}Group`), rows: $(`#${name}Rows`) }]));
const waitingTitle = $('#waitingTitle');
const cancelAll = $('#cancelAll');
const retryAll = $('#retryAll');
const clearUnfinished = $('#clearUnfinished');
const downloadAll = $('#downloadAll');
const showMore = $('#showMore');
const queueStatus = $('#queueStatus');
const queueSpoken = $('#queueSpoken');
const renderScreen = $('#renderScreen');
const skinScreen = $('#skinScreen');
const stageBox = $('#stage');
const first = $('#first');
const dropTitle = $('#firstTitle .with-mouse');
const job = $('#job');
const jobTitle = $('#jobTitle');
const jobMap = $('#jobMap');
const jobFigure = $('#jobFigure');
const jobSecond = $('#jobSecond');
const jobError = $('#jobError');
const jobDetails = $('#jobDetails');
const jobFacts = $('#jobFacts');
const jobLede = $('#jobLede');
const jobStatus = $('#jobStatus');
const detailsOpen = $('#detailsOpen');
const progressBar = $('#progress');
const jobVideo = $('#jobVideo');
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
const againButton = $('#again');
const cancelButton = $('#cancel');
const firstButton = $('#goFirst');
const removeButton = $('#remove');
const deleteButton = $('#deleteFiles');
const settingsOpen = $('#settingsOpen');
const settingsBox = $('#settings');
const settingsTitle = $('#settingsTitle');
const settingsTarget = $('#settingsTarget');
const targetRadios = [...document.querySelectorAll('[name="target"]')];
const targetAll = $('#targetAll');
const settingsStatus = $('#settingsStatus');
const settingsFields = $('#settingsFields');
const skinSelect = $('#skin');
const skinSign = $('#skinSign');
const skinName = $('#skinName');
const quickPlugins = $('#quickPlugins');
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
const skinsTitle = $('#skinsTitle');
const skinAdd = $('#skinAdd');
const skinUse = $('#skinUse');
const skinMute = $('#skinMute');
const skinMuteIcon = $('#skinMuteIcon');
const skinFile = $('#skinFile');
const skinStatus = $('#skinStatus');
const skinList = $('#skinList');
const skinPartList = $('#skinParts');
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
const covers = new Map();
const skins = new Map([['default', BUILT_IN_SKIN]]);

let messages = null;
let languageRequest = 0;
let currentLanguage = FALLBACK_LANGUAGE;
let route = null;
let health = null;
let tokenNeeded = false;
// The form was opened by hand: answers that still go through must not close it.
let changingToken = false;

// The renders of this client as the server listed them; null before the first answer.
let items = null;
let listLimit = LIST_LIMITS[0];
let listTimer = null;
let listDue = 0;
let listProblem = null;
// What went wrong with a button of the list, until the next one is pressed.
let rowProblem = null;
let offline = false;
// Requests that change the queue and have no answer yet. A list asked for before that answer is out of date.
let changing = 0;
let changes = 0;
const rows = new Map();
const downloaded = new Set(storageJson(localStorage, DOWNLOADED_STORAGE_KEY) ?? []);
let draggedId = null;

// The render in the address; null follows the queue.
let pinnedId = null;
// A render from the address that is not in the list.
let visitor = null;
// The render on the screen.
let shownId = null;
let jobProblem = null;
let jobVideoUrl = null;
let spokenStatus = null;
let filmFrame = 0;
// Play was pressed and nobody paused. The browser pauses a video that fails, before it says so.
let filmWanted = false;
// The volume when the slider was taken hold of: on the way down to nothing it passes every step.
let volumeBefore = null;

// The settings of everything that waits and of the next replays.
let nextOptions = DEFAULT_OPTIONS;
// The render whose own settings stand in the column; null: those of everything that waits, or nextOptions.
let targetId = null;
// What the column shows, and the names of the settings that the waiting renders do not agree on.
let column = { options: DEFAULT_OPTIONS, mixed: new Set() };
let columnKey = null;
// Renders that are being started again.
const restarting = new Set();
/** The battle in its panel, which of the two sides waits for a file, and what the panel shows. */
const picks = new Picks();
let battleSide;
let battleProblem = null;
let battleBusy = false;
let battleKey = null;
let retryingAll = false;
let pendingChange = null;
let changeTimer = null;
let settingsProblem = null;

let skinNames = ['default'];
let skinsLoaded = false;
// The skin on the skins page; looking at one does not choose it.
let shownSkin = null;
let skinMessage = null;
let skinBusy = false;
let partsKey = null;
let handIdle = null;
const practice = practiceScene();
const practiceHits = hitTimes(practice.objects);
let soundedUntil = 0;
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

const uploads = new UploadLine({ send: sendReplay, onChange: () => renderAll(), onSent: replaySent });

// Pictures of the queue and of the skins are fetched when they come near the screen.
const rowPictures = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    rowPictures.unobserve(target);
    showThumb(target);
  }
}, { rootMargin: LAZY_MARGIN });
const skinSigns = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) {
    if (!isIntersecting) continue;
    skinSigns.unobserve(target);
    drawSign(target, target.dataset.name);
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
  for (const event of ['input', 'change']) control.addEventListener(event, () => { syncOutput(control); changeOptions(optionOf(control)); });
}
for (const choose of [addReplays, chooseReplays]) choose.addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', () => { const files = [...fileInput.files]; fileInput.value = ''; addFiles(files); });
battleOpen.addEventListener('click', openBattle);
battleFiles.addEventListener('change', () => { const files = [...battleFiles.files]; battleFiles.value = ''; pickFiles(files, battleSide); });
battleStart.addEventListener('click', startBattle);
cancelAll.addEventListener('click', cancelWaiting);
retryAll.addEventListener('click', retryUnfinished);
clearUnfinished.addEventListener('click', removeUnfinished);
downloadAll.addEventListener('click', downloadNew);
showMore.addEventListener('click', () => { listLimit = LIST_LIMITS[1]; loadQueue(); });
cancelButton.addEventListener('click', () => cancelRender(shownId));
firstButton.addEventListener('click', () => moveTo(shownId, 0));
retryButton.addEventListener('click', () => renderAgain(shownId));
againButton.addEventListener('click', () => renderAgain(shownId, nextOptions));
removeButton.addEventListener('click', () => removeRender(shownId));
deleteButton.addEventListener('click', () => { if (window.confirm(t('job.confirmDelete'))) removeRender(shownId); });
downloadButton.addEventListener('click', () => downloadVideo(shownId));
detailsOpen.addEventListener('click', () => {
  jobDetails.hidden = !jobDetails.hidden;
  detailsOpen.setAttribute('aria-expanded', String(!jobDetails.hidden));
});
settingsOpen.addEventListener('click', () => {
  const open = settingsOpen.getAttribute('aria-expanded') !== 'true';
  settingsOpen.setAttribute('aria-expanded', String(open));
  drawSkinCard();
});
for (const radio of targetRadios) radio.addEventListener('change', syncTarget);

jobVideo.addEventListener('error', () => refreshVideoSource());
for (const event of ['play', 'pause', 'ended', 'loadedmetadata', 'loadeddata', 'durationchange', 'seeked', 'volumechange']) jobVideo.addEventListener(event, renderFilm);
// Whoever watches stays here, also when the next render begins.
jobVideo.addEventListener('play', () => { filmWanted = true; pin(shownId); });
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
});
seek.addEventListener('input', () => { if (jobVideo.duration) seekFilm(Number(seek.value) / Number(seek.max) * jobVideo.duration); });
seek.addEventListener('keydown', (event) => {
  const step = { ArrowLeft: -FILM_STEP_S, ArrowDown: -FILM_STEP_S, ArrowRight: FILM_STEP_S, ArrowUp: FILM_STEP_S }[event.key];
  if (!step || !jobVideo.duration) return;
  event.preventDefault(); seekFilm(jobVideo.currentTime + step);
});
for (const event of ['pointermove', 'pointerdown', 'keydown']) window.addEventListener(event, () => stage.touch());

// The skins page is played with the pointer or with Z and X.
for (const event of ['pointermove', 'pointerdown']) window.addEventListener(event, (input) => {
  if (!onField(input)) { if (event === 'pointermove') dropHand(); return; }
  if (event === 'pointerdown' && input.button !== 0) return;
  moveHand(input);
  if (event === 'pointerdown') pressHand();
});
document.documentElement.addEventListener('pointerleave', dropHand);
window.addEventListener('keydown', (input) => {
  if (!stage.hand || input.repeat || input.ctrlKey || input.metaKey || input.altKey || !HIT_KEYS.includes(input.code)) return;
  pressHand();
});
stage.onLoop = () => stage.hand?.play.loop();
stage.onPlay = soundPattern;
// A finger counts as somebody who wants to hear something when it leaves the glass, not when it lands.
for (const event of ['pointerdown', 'pointerup', 'keydown']) window.addEventListener(event, hearSkin);

// The order of the queue: drag a waiting render, or Alt with an arrow key on it.
const waitingRows = GROUPS.waiting.rows;
waitingRows.addEventListener('dragstart', (event) => {
  draggedId = event.target.closest?.('[data-movable="true"]')?.dataset.id ?? null;
  if (!draggedId) return;
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData('text/plain', '');
});
waitingRows.addEventListener('dragover', (event) => { if (draggedId) { event.preventDefault(); showDropPlace(dropPlace(event)); } });
waitingRows.addEventListener('drop', (event) => {
  if (!draggedId) return;
  event.preventDefault(); event.stopPropagation();
  const [id, place] = [draggedId, dropPlace(event)];
  endDrag();
  moveTo(id, place);
});
// The row may stand in another list by now: it starts to render while it is held.
document.addEventListener('dragend', endDrag);
waitingRows.addEventListener('keydown', (event) => {
  const step = event.altKey ? { ArrowUp: -1, ArrowDown: 1 }[event.key] : null;
  const id = event.target.closest('[data-movable="true"]')?.dataset.id;
  if (!step || !id) return;
  event.preventDefault();
  const place = movableIds().indexOf(id) + step;
  if (place < 0 || place >= movableIds().length) return;
  moveTo(id, place);
  rows.get(id)?.link.focus();
  queueSpoken.textContent = t('queue.place', { name: rowName(findItem(id)), position: place + 1 });
});

moreSettings.addEventListener('click', () => { drawer.showModal(); settingsSearch.focus(); });
presetsOpen.addEventListener('click', () => presetsDialog.showModal());
for (const [dialog, close] of [[drawer, drawerClose], [presetsDialog, presetsClose], [battleDialog, battleClose]]) {
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog && !isInside(dialog, event)) dialog.close(); });
}
settingsSearch.addEventListener('input', filterSettings);
presetForm.addEventListener('submit', (event) => { event.preventDefault(); savePreset(); });
presetReset.addEventListener('click', () => { chooseOptions(DEFAULT_OPTIONS); activePreset = null; renderPresets(); showPreset('presets.resetDone', {}); });
skinAdd.addEventListener('click', () => skinFile.click());
skinFile.addEventListener('change', () => { const file = skinFile.files[0]; skinFile.value = ''; uploadSkin(file); });
skinMute.addEventListener('click', () => {
  skinSounds.muted = !skinSounds.muted;
  storageSet(localStorage, SKIN_SOUND_STORAGE_KEY, skinSounds.muted ? 'off' : 'on');
  renderSkins(); hearSkin();
});
skinUse.addEventListener('click', () => { chooseSkin(shownSkin); renderSkins(); });
languageSelect.addEventListener('change', () => {
  storageSet(localStorage, LANGUAGE_STORAGE_KEY, languageSelect.value);
  setLanguage(languageSelect.value);
});
diagDownload.addEventListener('click', downloadDiagnostics);
diagCopy.addEventListener('click', copyDiagnostics);
diagIssue.addEventListener('click', openIssue);
diagSend.addEventListener('click', sendDiagnostics);
updateOpen.addEventListener('click', () => showUpdate(updateBanner.hidden));
updateApply.addEventListener('click', applyUpdate);
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]') && !updateBanner.hidden) { showUpdate(false); updateOpen.focus(); }
});
document.addEventListener('pointerdown', (event) => {
  if (!updateBanner.hidden && !updateBusy && !updateBanner.contains(event.target) && !updateOpen.contains(event.target)) showUpdate(false);
});
window.addEventListener('hashchange', () => showRoute(true));
// Files can be dropped anywhere: an .osk is a skin, everything else is meant to be a replay.
window.addEventListener('dragover', (event) => { if (hasFiles(event)) { event.preventDefault(); showDragging(true); } });
window.addEventListener('dragleave', (event) => { if (!event.relatedTarget) showDragging(false); });
window.addEventListener('drop', async (event) => {
  if (!hasFiles(event)) return;
  event.preventDefault(); showDragging(false);
  const files = await droppedFiles(event.dataTransfer);
  const skin = files.find((file) => isSkin(file));
  const replays = files.filter((file) => !isSkin(file));
  if (battleDialog.open) { pickFiles(replays); return; }
  if (replays.length) { goTo('render'); addFiles(replays); }
  if (skin) { if (!replays.length) goTo('skins'); uploadSkin(skin); }
});
// Files that are still here would be lost with the page.
window.addEventListener('beforeunload', (event) => { if (uploads.open.length) event.preventDefault(); });
new ResizeObserver(() => { placeField(); stage.layout(); }).observe(stageBox);
new ResizeObserver(() => strip.layout()).observe($('#strip'));
new ResizeObserver(() => drawSkinCard()).observe(skinSign);

restoreOptions();
restoreVolume();
skinSounds.muted = storageGet(localStorage, SKIN_SOUND_STORAGE_KEY) === 'off';
renderPresets();
setLanguage(detectLanguage());
showRoute(false);
loadHealth();
setInterval(loadHealth, HEALTH_REFRESH_MS);
loadUpdate();
setInterval(loadUpdate, UPDATE_REFRESH_MS);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { loadUpdate(); loadQueue(); } });
loadSkins();
loadPlugins();
loadQueue();

// ---- routing: #/render, #/render/<id of a render>, #/skins, #/diagnostics ----
function readHash() {
  const [, name, id] = /^#\/([a-z]+)(?:\/([a-f0-9-]{36}))?$/i.exec(window.location.hash) ?? [];
  const known = ROUTES.includes(name) ? name : DEFAULT_ROUTE;
  return { name: known, id: known === 'render' && id ? id : null };
}
function goTo(name) {
  if (route !== name) window.location.hash = name === 'render' && pinnedId ? `#/render/${pinnedId}` : `#/${name}`;
}
/** The render stays on the screen until another one is picked, or the tab is. */
function pin(id) {
  if (!id || pinnedId === id) return;
  pinnedId = id;
  if (route === 'render') window.history.replaceState(null, '', `#/render/${id}`);
  renderAll();
}
function showRoute(moveFocus) {
  const next = readHash();
  const changed = next.name !== route;
  if (next.name === 'render' && next.id !== pinnedId) {
    pinnedId = next.id; visitor = null; targetRadios[0].checked = true;
    // On a phone the render stands above the list.
    if (route === 'render' && next.id && PHONE.matches) window.scrollTo({ top: 0 });
    renderAll();
    if (next.id && items && !findItem(next.id)) loadVisitor();
  }
  if (!changed) return;
  route = next.name;
  document.body.dataset.view = route;
  for (const [name, view] of Object.entries(views)) view.hidden = name !== route;
  for (const tab of tabs) {
    if (tab.dataset.route === route) tab.setAttribute('aria-current', 'page'); else tab.removeAttribute('aria-current');
  }
  if (route !== 'render') { jobVideo.pause(); changingToken = false; }
  if (route !== 'diagnostics') (route === 'skins' ? skinScreen : renderScreen).prepend(stageBox);
  if (route === 'skins') { shownSkin ??= nextOptions.skin; loadSkins(); }
  renderAll(); renderSkins(); syncPicture();
  if (moveFocus) [...views[route].querySelectorAll('h1')].find((heading) => heading.offsetParent !== null)?.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}
function hasFiles(event) {
  return Boolean(event.dataTransfer?.types.includes('Files'));
}
function showDragging(dragging) {
  document.body.dataset.dragging = String(dragging);
  dropTitle.dataset.i18n = dragging ? 'render.release' : 'render.title';
  dropTitle.textContent = dragging ? t('render.release') : t('render.title');
}
function isSkin(file) {
  return file.name.toLowerCase().endsWith('.osk');
}
/** What was dropped, with the replays of dropped folders. */
async function droppedFiles(transfer) {
  // Entries are only there while the event runs: they are all taken before the first wait.
  const entries = [...transfer.items].map((item) => item.webkitGetAsEntry?.()).filter((entry) => entry?.isDirectory);
  const files = [...transfer.files].filter((file) => !entries.some((entry) => entry.name === file.name));
  for (const entry of entries) files.push(...await folderReplays(entry));
  return files;
}
async function folderReplays(folder) {
  const reader = folder.createReader();
  const found = [];
  // A folder is read in portions until an empty one.
  for (;;) {
    const entries = await new Promise((resolve) => reader.readEntries(resolve, () => resolve([])));
    if (!entries.length) return found.filter(Boolean).sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.isDirectory) found.push(...await folderReplays(entry));
      else if (entry.name.toLowerCase().endsWith('.osr')) found.push(await new Promise((resolve) => entry.file(resolve, () => resolve(null))));
    }
  }
}

// ---- the picture: the map, background and replay of the render on the screen ----
/** `{ scene, url }` of a render, or null when the server no longer has its map. Successes are kept. */
function loadPicture(id) {
  if (pictures.has(id)) return pictures.get(id);
  const pending = fetchPicture(id).catch(() => null);
  pictures.set(id, pending);
  pending.then((found) => { if (!found) pictures.delete(id); });
  for (const [old, kept] of [...pictures].slice(0, Math.max(0, pictures.size - PICTURES_KEPT))) {
    if (old === picture.id) continue;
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
/** The cover of a render's map from osu!; null when there is none. Kept, and asked for once. */
function loadCover(id) {
  if (!covers.has(id)) covers.set(id, Promise.all(['page', 'band'].map((size) => blobUrl(`/api/renders/${id}/cover/${size}`))).then((urls) => decodeImage(urls.find(Boolean) ?? null)).catch(() => { covers.delete(id); return null; }));
  return covers.get(id);
}
async function blobUrl(address) {
  const response = await api(address);
  return response.ok ? URL.createObjectURL(await response.blob()) : null;
}
/** Options the picture is drawn with: those of the render on the screen, or what is set for the next one. */
function pictureOptions() {
  if (route === 'skins') return { ...nextOptions, ...SKIN_SHOW, skin: shownSkin ?? nextOptions.skin };
  return shownItem()?.options ?? nextOptions;
}
/** No render to show: a pattern of our own, in the chosen skin and on the picture of its main menu. */
function showPractice() {
  if (picture.scene === practice) return;
  picture = { id: null, scene: practice };
  motionKey = null;
  stage.setOptions(pictureOptions());
  stage.show(practice, null);
}
async function syncPicture() {
  if (!route || route === 'diagnostics') { stage.stop(); motionKey = null; dropHand(); return; }
  const item = route === 'render' ? shownItem() : null;
  if (!item) {
    pictureKey = null;
    // Before the first answer nobody knows whether there is a render.
    if (route === 'skins' || items) { showPractice(); syncOptions(); hearSkin(); }
    return;
  }
  dropHand();
  const key = JSON.stringify([item.id, MAPPED_STATUSES.includes(item.status)]);
  if (key !== pictureKey) {
    pictureKey = key;
    const mapped = MAPPED_STATUSES.includes(item.status) && item.beatmap;
    const found = mapped ? await loadPicture(item.id) : null;
    // A render whose map is gone still has the cover of its map.
    const image = mapped ? await decodeImage(found?.url) ?? await loadCover(item.id) : null;
    if (key !== pictureKey) return;
    picture = { id: item.id, scene: found?.scene ?? null };
    motionKey = null;
    stage.setOptions(pictureOptions());
    stage.show(picture.scene, image);
    renderDetails();
  }
  syncOptions();
}
/** Everything about the picture that follows from the options, the skin and the state of the render. */
async function syncOptions() {
  const options = pictureOptions();
  stage.setOptions(options);
  renderStrip(options); syncMotion();
  const skin = await loadSkin(options.skin ?? 'default');
  if (pictureOptions().skin !== options.skin) return;
  if (stage.painter.skin !== skin) { stage.setSkin(skin); renderStrip(options); }
  renderParts(options.skin ?? 'default', skin);
  if (picture.scene !== practice) return;
  await loadSkin(options.skin ?? 'default', ['background']);
  const background = skin.images.get('background') ?? null;
  if (picture.scene === practice && stage.painter.skin === skin && stage.image !== background) stage.setImage(background);
}
function syncMotion() {
  const { scene } = picture;
  const item = route === 'render' ? shownItem() : null;
  const key = JSON.stringify([picture.id, item?.status, item?.status === 'rendering' ? [item.progress, item.speed] : null, !jobVideo.hidden]);
  if (!scene || key === motionKey) return;
  motionKey = key;
  stage.spare = Boolean(items?.some((other) => RUNNING_STATUSES.includes(other.status)));
  if (scene.practice) { stage.play(scene.opening); return; }
  if (!jobVideo.hidden) { stage.stop(); return; }
  const at = (progress) => { const { start, end } = songSpan(scene); return start + (end - start) * Math.min(100, progress) / 100; };
  if (item?.status === 'rendering') stage.follow(at(percent(item.progress)), at(percent(item.progress) + 1), typeof item.speed === 'number' ? item.speed : 1);
  else if (['failed', 'cancelled'].includes(item?.status) && percent(item.progress) > 0) stage.hold(at(percent(item.progress)));
  else stage.hold(bestMoment(scene));
}
/** The playfield stands where danser puts it. */
function placeField() {
  const [width, height] = [stageBox.clientWidth, stageBox.clientHeight];
  if (!height) return;
  const line = height / SCREEN_LINES;
  stage.comboAt = { x: width - COMBO_EDGE * line, y: height / 2 };
  stage.setInsets({ top: FIELD_ABOVE * line, bottom: FIELD_BELOW * line });
}
function renderStrip(options) {
  if (job.hidden) return;
  const { scene } = picture;
  const videoMs = jobVideoUrl && jobVideo.duration ? jobVideo.duration * 1000 : 0;
  const colors = comboColors(scene, stage.painter.skin, options);
  const key = JSON.stringify([picture.id, Boolean(scene), videoMs, colors]);
  if (strip.key === key) return;
  strip.key = key;
  strip.show(scene, colors, scene ? songSpan(scene, videoMs) : null);
}

// ---- render options, presets ----
function renderOptions() {
  const options = {};
  for (const control of optionControls) Object.assign(options, optionOf(control));
  options.plugins = pluginOptions();
  return options;
}
/** What a control says: one option, or nothing when it is a radio button that is not chosen. */
function optionOf(control) {
  const key = control.dataset.option;
  if (control.type === 'checkbox') return { [key]: control.checked };
  if (control.type === 'radio') return control.checked ? { [key]: control.value } : {};
  return { [key]: control.type === 'range' || control.dataset.type === 'number' ? Number(control.value) : control.value };
}
/** Puts options into the controls and nothing else. A control whose name is in `mixed` shows that there is not one value. */
function fillControls(options, mixed = new Set()) {
  pluginValues = options.plugins && typeof options.plugins === 'object' && !Array.isArray(options.plugins) ? options.plugins : {};
  renderPlugins();
  for (const control of optionControls) {
    const key = control.dataset.option;
    const value = options[key];
    if (value === undefined) continue;
    if (control.type === 'checkbox') { control.checked = value === true; control.indeterminate = mixed.has(key); }
    else if (control.type === 'radio') control.checked = control.value === value;
    else if (control === skinSelect) listSkinChoices(value);
    else {
      control.value = String(value);
      // An unknown <select> value leaves nothing selected: fall back to the default.
      if (control.tagName === 'SELECT' && control.selectedIndex < 0) control.value = String(DEFAULT_OPTIONS[key]);
    }
    if (control.tagName === 'SELECT' && mixed.has(key)) control.selectedIndex = -1;
    if (mixed.has(key)) showMixed(control); else syncOutput(control);
  }
  // A radio group with an unknown value would send no resolution at all.
  for (const [key, value] of Object.entries(DEFAULT_OPTIONS)) {
    const radios = optionControls.filter((control) => control.type === 'radio' && control.dataset.option === key);
    if (mixed.has(key)) for (const radio of radios) radio.checked = false;
    else if (radios.length && !radios.some((radio) => radio.checked)) for (const radio of radios) radio.checked = radio.value === value;
  }
  syncBloomOverride(); drawSkinCard();
}
function chooseOptions(options) {
  if (!options || typeof options !== 'object' || settingsFields.disabled) return;
  fillControls({ ...DEFAULT_OPTIONS, ...options }); changeOptions(renderOptions());
}
function syncOutput(control) {
  const output = document.querySelector(`#${control.id}Value`);
  if (output) output.value = `${control.value}${PERCENT_RANGES.includes(control.id) ? '%' : ''}`;
}
function showMixed(control) {
  const output = document.querySelector(`#${control.id}Value`);
  if (output) output.value = t('settings.mixed');
}
function syncBloomOverride() {
  // Profiles listed by /health (config speedProfiles.disableBloom) render without bloom whatever the toggle says.
  const forced = Array.isArray(health?.bloomOffProfiles) && health.bloomOffProfiles.includes(column.options.speedProfile) && !column.mixed.has('speedProfile');
  bloomToggle.disabled = forced;
  bloomOff.hidden = !forced;
}
/** The settings in the column belong to the one render they were opened for, or to all that wait and come. */
function columnOptions() {
  const own = findItem(targetId)?.options;
  const waiting = groupsOf(items ?? []).waiting.map((item) => item.options).filter(Boolean);
  return sharedOptions((own ? [own] : waiting).map(withPluginDefaults), withPluginDefaults(nextOptions));
}
/** A render only knows the settings of plugins that were sent with it; one that is not there has its default. */
function withPluginDefaults(options) {
  const defaults = Object.fromEntries(plugins.map((plugin) =>
    [plugin.id, Object.fromEntries([PLUGIN_SWITCH, ...(Array.isArray(plugin.options) ? plugin.options : [])].map((option) => [option.key, option.default]))]));
  return withChanges({ ...options, plugins: defaults }, { plugins: options.plugins ?? {} });
}
/** Shows them, unless they are already there: whoever holds a control keeps it. */
function syncColumn() {
  column = columnOptions();
  const key = JSON.stringify([column.options, [...column.mixed]]);
  if (key === columnKey) return;
  columnKey = key;
  fillControls(column.options, column.mixed);
}
/** A control was used: only what it changed goes to the renders, their other settings stay as they are. */
function changeOptions(wanted) {
  const changed = changesBetween(column.options, wanted, column.mixed);
  if (Object.keys(changed).length === 0) return;
  const item = findItem(targetId);
  if (item) item.options = withChanges(item.options, changed);
  else {
    nextOptions = withChanges(nextOptions, changed);
    storageSet(localStorage, LAST_OPTIONS_STORAGE_KEY, JSON.stringify(nextOptions));
    for (const waiting of groupsOf(items ?? []).waiting) waiting.options = withChanges(waiting.options, changed);
  }
  // The controls show it already.
  column = columnOptions();
  columnKey = JSON.stringify([column.options, [...column.mixed]]);
  sendChange(targetId, changed);
  if (activePreset && Object.keys(changesBetween(column.options, presets()[activePreset], column.mixed)).length) { activePreset = null; renderPresets(); }
  syncBloomOverride(); drawSkinCard(); syncOptions(); renderDetails();
}
function sendChange(id, options) {
  if (pendingChange && pendingChange.id !== id) flushChange();
  pendingChange = { id, options: withChanges(pendingChange?.options ?? {}, options) };
  clearTimeout(changeTimer);
  changeTimer = setTimeout(flushChange, CHANGE_DELAY_MS);
}
async function flushChange() {
  clearTimeout(changeTimer);
  const change = pendingChange;
  pendingChange = null;
  if (!change || (!change.id && !groupsOf(items ?? []).waiting.length)) return;
  settingsAnswered(await changeQueue(change.id ? `/api/renders/${change.id}` : '/api/queue', 'PATCH', { options: change.options }));
}
/** A change that came too late, or not at all, is said under the settings. */
function settingsAnswered({ ok, data, error }) {
  const late = ok ? data?.changed === 0 : error?.code === 'RENDER_ACTIVE';
  settingsProblem = late ? { key: 'settings.started' } : ok ? null : { key: 'settings.notChanged' };
  renderSettings();
}
/**
 * Whose settings the column shows. Only a waiting render that somebody picked has settings of its own to change. When it
 * starts, the column does not pass on to the others by itself: a hand that is still on a control would change all of them.
 */
function syncTarget() {
  const item = findItem(pinnedId);
  const isWaiting = WAITING_STATUSES.includes(item?.status);
  const several = groupsOf(items ?? []).waiting.length > 1;
  const held = Boolean(item) && item.id === targetId && item.status !== 'cancelled';
  const own = route === 'render' && (held || (several && isWaiting));
  settingsTarget.hidden = !own;
  const wanted = own && targetRadios.find((radio) => radio.checked).value === 'one' ? pinnedId : null;
  if (wanted !== targetId) {
    if (pendingChange) flushChange();
    targetId = wanted; settingsProblem = null;
  }
  lockSettings(targetId !== null && !isWaiting);
  syncColumn();
}
function lockSettings(locked) {
  if (settingsFields.disabled === locked) return;
  const used = [drawer, presetsDialog].some((dialog) => dialog.open) || settingsFields.contains(document.activeElement);
  settingsFields.disabled = locked;
  if (!locked) return;
  if (pendingChange) flushChange();
  drawer.close(); presetsDialog.close();
  // Not on the choice: an arrow key that is still held would go on to the others.
  if (used) settingsTitle.focus({ preventScroll: true });
}
function renderSettings() {
  const { waiting } = groupsOf(items ?? []);
  battleView.hidden = !(targetId ? [findItem(targetId)] : [...waiting, shownItem()]).some((item) => item?.rival);
  // With a choice under it the choice says which ones.
  settingsTitle.textContent = !settingsTarget.hidden ? t('settings.open') : waiting.length ? t('settings.waiting', { count: waiting.length }) : t('settings.next');
  targetAll.textContent = waiting.length ? t('settings.all', { count: waiting.length }) : t('settings.next');
  settingsStatus.textContent = settingsProblem ? errorText(settingsProblem) : settingsFields.disabled ? t('settings.locked') : '';
  settingsStatus.dataset.tone = settingsProblem ? 'error' : '';
}
function restoreOptions() {
  const saved = storageJson(localStorage, LAST_OPTIONS_STORAGE_KEY);
  if (!saved || typeof saved !== 'object') return;
  nextOptions = { ...DEFAULT_OPTIONS, ...saved };
  syncColumn();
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
  chooseOptions(options);
  activePreset = name; renderPresets();
  showPreset('presets.applied', { name });
}
function savePreset() {
  const name = presetName.value.trim().slice(0, presetName.maxLength);
  if (!name) { presetName.focus(); return; }
  const all = presets();
  all[name] = column.options;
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

// ---- the queue ----
function findItem(id) {
  return id ? items?.find((item) => item.id === id) ?? null : null;
}
/** The render on the screen: the picked one, else whatever the queue is at. */
function shownItem() {
  if (tokenNeeded) return null;
  if (pinnedId) return findItem(pinnedId) ?? (visitor?.id === pinnedId ? visitor : null);
  return followed(items ?? []);
}
function renderAll() {
  if (!route || !messages) return;
  syncTarget(); renderBlocks(); renderQueue(); renderJob(); renderSettings(); renderBattle();
  if (route === 'render') syncPicture();
}
async function loadQueue() {
  clearTimeout(listTimer); listTimer = null;
  const seen = changes;
  let response = null;
  try { response = await api(`/api/renders?limit=${listLimit}`, { cache: 'no-store' }); } catch { /* said below */ }
  const data = response ? await readJson(response) : null;
  clearTimeout(listTimer);
  // Something was changed meanwhile: what the server said is older than what the page shows.
  if (changing || pendingChange || seen !== changes) { listTimer = null; loadQueueIn(RUNNING_POLL_MS); return; }
  const wasOffline = offline;
  offline = !response;
  if (response?.ok && Array.isArray(data?.renders)) {
    const before = items;
    items = data.renders; listProblem = null;
    if (before && groupsOf(before).running.some((item) => ENDED_STATUSES.includes(findItem(item.id)?.status))) loadHealth();
    if (pinnedId && !findItem(pinnedId)) loadVisitor();
  } else listProblem = !response || isUnauthorized(response, data) ? null : { key: 'queue.failed' };
  if (offline !== wasOffline) jobProblem = null;
  renderAll();
  const { running, waiting } = groupsOf(items ?? []);
  const wait = offline || listProblem ? OFFLINE_POLL_MS : document.hidden ? HIDDEN_POLL_MS : running.length || waiting.some((item) => item.status !== 'queued') ? RUNNING_POLL_MS : WAITING_POLL_MS;
  const watching = visitor && ![...ENDED_STATUSES, 'missing'].includes(visitor.status);
  listTimer = null;
  if (offline || listProblem || running.length || waiting.length || watching) loadQueueIn(wait);
}
/** Asks for the list in a while. When it is due earlier anyway that stays: many small steps must not put it off for ever. */
function loadQueueIn(delay) {
  if (listTimer !== null && listDue <= Date.now() + delay) return;
  clearTimeout(listTimer);
  listDue = Date.now() + delay;
  listTimer = setTimeout(loadQueue, delay);
}
/** A render that the address names and the list does not have: an old one, or one from another device. */
async function loadVisitor() {
  const id = pinnedId;
  let response;
  try { response = await api(`/api/renders/${id}`, { cache: 'no-store' }); } catch { return; }
  const data = await readJson(response);
  if (id !== pinnedId || findItem(id)) return;
  const found = response.ok && typeof data?.status === 'string';
  if (!found && response.status !== 404) return;
  visitor = found ? { ...data, resolution: `${data.output?.height}p`, encoder: data.output?.encoder, videoAvailable: Boolean(data.previewUrl), filesDeleted: data.status === 'completed' && !data.previewUrl }
    : { id, status: 'missing' };
  renderAll();
}
/** Sends a change of the queue and asks for the list after it. Answers `{ ok, data, error }`. */
async function changeQueue(address, method, body) {
  changing += 1; changes += 1;
  let answer = { ok: false, data: null, error: { key: 'job.unreachable' } };
  try {
    const response = await api(address, { method, ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const data = await readJson(response);
    answer = { ok: response.ok, data, error: response.ok ? null : data?.error ?? { key: 'job.failed' } };
  } catch { /* no connection */ }
  changing -= 1; changes += 1;
  if (!changing) loadQueue();
  return answer;
}
/** The same for a button of a render: what goes wrong is said on the screen when the render is there, else above the list. */
async function change(id, address, method, body) {
  const answer = await changeQueue(address, method, body);
  if (id === shownId) jobProblem = answer.error; else rowProblem = answer.error;
  renderAll();
  return answer;
}

/** Back to whatever the queue is at. */
function follow() {
  if (!pinnedId) return;
  pinnedId = null; visitor = null;
  if (route === 'render') window.history.replaceState(null, '', '#/render');
  renderAll();
}

function renderBlocks() {
  tokenField.hidden = !tokenNeeded;
  bench.hidden = tokenNeeded;
  tokenSection.hidden = !token.value;
  const empty = items !== null && !shownItem() && !uploads.open.length && !pinnedId;
  first.hidden = !empty;
  addReplays.hidden = route !== 'render' || tokenNeeded || empty;
  battleOpen.hidden = route !== 'render' || tokenNeeded;
  skinAdd.hidden = route !== 'skins';
}
function renderQueue() {
  const groups = groupsOf(items ?? []);
  const { running, waiting, unfinished, done } = groups;
  const lists = {
    ...groups,
    waiting: [...waiting, ...uploads.open.map(uploadRow)],
    unfinished: [...uploads.failed.map(uploadRow), ...unfinished],
  };
  const known = new Set(Object.values(lists).flat().map((item) => item.id));
  const focused = focusedRow();
  if (draggedId && !waiting.some((item) => item.id === draggedId)) endDrag();
  for (const [id, row] of rows) if (!known.has(id)) { rows.delete(id); rowPictures.unobserve(row.thumb); }
  for (const [name, list] of Object.entries(lists)) {
    GROUPS[name].box.hidden = list.length === 0;
    const entries = list.map((item) => queueRow(item, name));
    const { rows: box } = GROUPS[name];
    // Rows stay in the page while they are only updated: focus and pictures survive the next answer.
    if (entries.length !== box.children.length || entries.some((entry, index) => entry !== box.children[index])) box.replaceChildren(...entries);
  }
  queueList.hidden = known.size === 0;
  if (focused && document.activeElement === document.body) returnFocus(focused);
  const seconds = secondsLeft({ running, waiting }, health?.parallelRenders);
  waitingTitle.textContent = seconds === null ? t('queue.waiting') : t('queue.waitingTime', { time: roughDuration(seconds) });
  cancelAll.hidden = lists.waiting.length < 2;
  retryAll.hidden = !retryingAll && lists.unfinished.filter(canRetry).length < 2;
  retryAll.setAttribute('aria-disabled', String(retryingAll));
  const fresh = done.filter((item) => !downloaded.has(item.id));
  downloadAll.hidden = done.length < 2 || !fresh.length;
  downloadAll.textContent = t('queue.downloadAll', { count: fresh.length });
  showMore.hidden = !items || items.length < listLimit || listLimit === LIST_LIMITS.at(-1);
  queueStatus.textContent = offline && items ? t('job.offline') : errorText(listProblem ?? rowProblem);
  const progress = running.length ? percent(running[0].progress) : null;
  document.title = progress === null ? t('app.title', {}, 'osu! Render') : t('app.progress', { progress });
}
/** Where the keyboard is in the list. A row that moves to another list, or goes, takes the focus with it. */
function focusedRow() {
  const entry = document.activeElement?.closest?.('#queue .entry');
  if (!entry) return null;
  const ids = [...queueList.querySelectorAll('.entry')].map((other) => other.dataset.id);
  const place = ids.indexOf(entry.dataset.id);
  return { onAction: document.activeElement.classList.contains('act'), ids: [...ids.slice(place), ...ids.slice(0, place).reverse()] };
}
/** To the same row, else to the next one that is still there. */
function returnFocus({ onAction, ids }) {
  const row = ids.map((id) => rows.get(id)).find((one) => one && one.entry.offsetParent !== null);
  // The row of a file is no link.
  const target = row && (onAction || !row.link.href ? row.act ?? row.link : row.link);
  target?.focus({ preventScroll: true });
}
/** A file on its way to the server looks like a render without a map. */
function uploadRow(entry) {
  return { id: entry.key, status: entry.error ? 'failed' : 'uploading', error: entry.error, fileName: entry.name, upload: entry };
}
function queueRow(item, group) {
  let row = rows.get(item.id);
  // A file is no link: it has no address yet.
  if (!row) { row = newRow(item); rows.set(item.id, row); }
  row.item = item; row.group = group;
  const { entry, thumb, link } = row;
  const current = !item.upload && item.id === shownItem()?.id;
  entry.dataset.current = String(current);
  if (current) link.setAttribute('aria-current', 'true'); else link.removeAttribute('aria-current');
  const movable = group === 'waiting' && !item.upload;
  entry.draggable = movable; entry.dataset.movable = String(movable);
  row.bar.hidden = group !== 'running';
  row.bar.style.width = `${percent(item.progress)}%`;
  if (!row.pictured && item.beatmap && MAPPED_STATUSES.includes(item.status)) { row.pictured = true; rowPictures.observe(thumb); }
  setText(row.title, rowName(item));
  // The name of the file has what the row has no room for: artist, mapper and the day of the play.
  row.link.title = (item.fileName ?? rowName(item)).replace(/\.osr$/i, '');
  setText(row.line, rowLine(item));
  row.line.dataset.tone = item.status === 'failed' ? 'error' : '';
  setText(row.side, group === 'running' && item.status === 'rendering' ? `${percent(item.progress)}%` : movable && item.beatmap?.length ? formatClock(item.beatmap.length) : '');
  const act = rowAction(item, group);
  const drawn = JSON.stringify([act?.icon, act?.label]);
  if (drawn !== row.acted) {
    row.acted = drawn;
    row.act?.remove();
    row.act = act ? iconButton(act.icon, act.label, 'act', () => { rowProblem = null; rowAction(row.item, row.group)?.run(); }) : null;
    if (row.act) { row.act.dataset.group = group; entry.append(row.act); }
  }
  // Not disabled: that would take the focus from the keyboard.
  row.act?.setAttribute('aria-disabled', String(restarting.has(item.id)));
  return entry;
}
function newRow(item) {
  const entry = element('li', 'entry');
  entry.dataset.id = item.id;
  const link = document.createElement(item.upload ? 'div' : 'a');
  link.className = 'hit';
  if (!item.upload) { link.href = `#/render/${item.id}`; link.draggable = false; }
  const thumb = element('span', 'thumb');
  thumb.dataset.id = item.id;
  const [bar, words, title, line, side] = [element('i', ''), element('span', 'words'), element('b', ''), element('span', 'line'), element('span', 'side')];
  thumb.append(bar); words.append(title, line); link.append(thumb, words, side);
  entry.append(link);
  return { entry, link, thumb, bar, title, line, side, act: null, acted: '', pictured: false, item };
}
async function showThumb(thumb) {
  let small;
  try {
    const response = await api(`/api/renders/${thumb.dataset.id}/thumb`);
    // 404: there is no picture. Anything else may be over soon.
    if (response.status === 404) return;
    if (!response.ok) throw new Error('no answer');
    // The server sends the whole background: only what the row shows of it is kept.
    small = await createImageBitmap(await response.blob(), { resizeHeight: THUMB_HEIGHT, resizeQuality: 'high' });
  } catch {
    const tries = Number(thumb.dataset.tries ?? 0) + 1;
    thumb.dataset.tries = String(tries);
    if (tries < THUMB_TRIES) setTimeout(() => { if (thumb.isConnected) rowPictures.observe(thumb); }, tries * OFFLINE_POLL_MS);
    return;
  }
  const picture = document.createElement('canvas');
  picture.width = small.width; picture.height = small.height;
  picture.getContext('bitmaprenderer').transferFromImageBitmap(small);
  thumb.prepend(picture);
}
function rowName(item) {
  return item?.beatmap?.title || namesOfFile(item?.fileName).title || (item?.beatmap?.id ? `#${item.beatmap.id}` : t('queue.unknownMap'));
}
/** The second line: the difficulty, or why it is not as usual. */
function rowLine(item) {
  if (item.error) return errorText(item.error);
  if (item.status === 'cancelled' || !item.beatmap?.version) return statusText(item);
  return item.rival ? battleText(item.player, item.rival.player) : item.beatmap.version;
}
/** The one thing to do with a row without opening it. */
function rowAction(item, group) {
  const name = rowName(item);
  const cancel = { icon: 'i-x', label: t('queue.cancelOne', { name }) };
  const remove = { icon: 'i-x', label: t('job.remove') };
  if (item.upload && !item.upload.again) return { ...(item.upload.error ? remove : cancel), run: () => uploads.remove(item.id) };
  if (group === 'waiting') return { ...cancel, run: () => cancelRender(item.id) };
  if (group === 'unfinished') return canRetry(item) ? { icon: 'i-redo', label: t('queue.retryOne', { name }), run: () => retry(item) } : { ...remove, run: () => removeRender(item.id) };
  if (group === 'done') return { icon: downloaded.has(item.id) ? 'i-ok' : 'i-dl', label: t('queue.downloadOne', { name }), run: () => downloadVideo(item.id) };
  return null;
}
function canRetry(item) {
  return item.upload ? item.upload.again : !FILE_ERRORS.includes(item.error?.code);
}

// ---- files on their way ----
function addFiles(files) {
  const good = files.filter((file) => file.name.toLowerCase().endsWith('.osr'));
  for (const file of files) if (!good.includes(file)) uploads.refuse(file, { code: 'INVALID_REPLAY' });
  if (!good.length) return;
  // The queue is what counts now, not the render that was picked before.
  if (ENDED_STATUSES.includes(shownItem()?.status) && jobVideo.paused) follow();
  uploads.add(good);
}
async function sendReplay(file) {
  const form = new FormData();
  const options = nextOptions;
  form.append('options', JSON.stringify(options));
  form.append('replay', file);
  const response = await api('/api/renders', { method: 'POST', body: form });
  const data = await readJson(response);
  if (!response.ok || typeof data?.id !== 'string') return { error: data?.error ?? { key: 'job.uploadFailed' }, status: response.status };
  // The settings were changed while the file was sent.
  const late = changesBetween(options, nextOptions);
  if (Object.keys(late).length) changeQueue(`/api/renders/${data.id}`, 'PATCH', { options: late }).then(settingsAnswered);
  return { id: data.id };
}
function replaySent(id, entry, wanted) {
  if (!wanted) { cancelRender(id); return; }
  changes += 1;
  // It stands in the list right away; the next answer of the server fills it in.
  items = [...(items ?? []), { id, status: 'resolving', progress: 0, fileName: entry.name, options: nextOptions, createdAt: Date.now() }];
  loadQueueIn(uploads.open.length > 1 ? RUNNING_POLL_MS : 0);
}

// ---- two replays in one video ----
function openBattle() {
  battleProblem = null;
  for (const radio of battleLooks) radio.checked = radio.value === nextOptions.battleView;
  renderBattle(true);
  battleDialog.showModal();
}
/** The files go to the side that asked for them, then to the other one. */
async function pickFiles(files, side) {
  battleProblem = null;
  for (const [index, file] of files.slice(0, 2).entries()) {
    const replay = readReplay(await file.arrayBuffer().catch(() => new ArrayBuffer(0)));
    if (replay) picks.put({ ...replay, file, names: namesOfFile(file.name) }, files.length > 1 ? index : side);
    else battleProblem = { code: 'INVALID_REPLAY' };
  }
  renderBattle();
}
function pickRender(item) {
  battleProblem = null;
  picks.put({ id: item.id, player: item.player, mods: item.mods, playedAt: item.playedAt, checksum: item.beatmap.checksum });
  renderBattle();
  (battleSides.querySelector('[data-empty="true"]') ?? battleStart).focus();
}
/** Only what has changed is drawn again: whoever is at a button stays there. `force`: the panel is about to open. */
function renderBattle(force = false) {
  if (!force && !battleDialog.open) return;
  const offers = picks.full ? [] : picks.offers(items ?? []);
  const problem = battleProblem ?? picks.problem;
  const key = JSON.stringify([currentLanguage, picks.sides, problem, battleBusy, offers.map((item) => item.id)]);
  if (key === battleKey) return;
  battleKey = key;
  battleSides.replaceChildren(...picks.sides.map(battleSlot));
  // A file only has its own name; a render of the same map knows what it is called.
  const map = picks.map && (items?.find(({ beatmap }) => beatmap?.title && beatmap.checksum === picks.map)?.beatmap ?? picks.sides.find(Boolean).names);
  battleMap.replaceChildren(...[map?.title, map?.version].filter(Boolean).map((text) => element('span', '', text)));
  battleStart.setAttribute('aria-disabled', String(!picks.ready || battleBusy));
  battleError.textContent = errorText(problem);
  battleOffers.hidden = offers.length === 0;
  battleList.replaceChildren(...offers.map((item) => {
    const row = element('li', '');
    const choose = button('', 'offer', () => pickRender(item));
    // Once the map is known every row has the same one.
    choose.append(element('b', '', picks.map ? item.player : rowName(item)), playedLine(item, picks.map ? null : item.player));
    row.append(choose);
    return row;
  }));
}
function battleSlot(pick, side) {
  const slot = element('div', 'side-slot');
  slot.dataset.side = String(side);
  const choose = button('', 'choose', () => { battleSide = side; battleFiles.click(); });
  choose.dataset.empty = String(!pick);
  if (!pick) { choose.textContent = t('battle.choose'); slot.append(choose); return slot; }
  choose.append(element('b', '', pick.player), playedLine(pick));
  slot.append(choose, iconButton('i-x', t('battle.clear', { player: pick.player }), 'act', () => {
    picks.clear(side); battleProblem = null; renderBattle(); battleSides.children[side].querySelector('.choose').focus();
  }));
  return slot;
}
function playedLine({ mods, playedAt }, player = null) {
  const line = element('span', 'line');
  line.append(...[player, mods, formatTime(playedAt)].filter(Boolean).map((text) => element('span', '', text)));
  return line;
}
function battleText(first, second) {
  return t('battle.line', { first, second });
}
async function startBattle() {
  if (!picks.ready || battleBusy) return;
  const sides = [...picks.sides];
  nextOptions = { ...nextOptions, battleView: battleLooks.find((radio) => radio.checked).value };
  storageSet(localStorage, LAST_OPTIONS_STORAGE_KEY, JSON.stringify(nextOptions));
  const options = nextOptions;
  const form = new FormData();
  form.append('options', JSON.stringify(options));
  ['replay', 'rival'].forEach((name, side) => form.append(name, sides[side].file ?? sides[side].id));
  battleBusy = true; battleProblem = null; renderBattle();
  let response = null;
  try { response = await api('/api/battles', { method: 'POST', body: form }); } catch { /* said below */ }
  const data = response && await readJson(response);
  battleBusy = false;
  if (!response?.ok || typeof data?.id !== 'string') {
    battleProblem = data?.error ?? { key: 'job.uploadFailed' };
    renderBattle();
    return;
  }
  sides.forEach((_, side) => picks.clear(side));
  battleDialog.close();
  const [{ player, mods, file }, rival] = sides;
  changes += 1;
  items = [...(items ?? []), { id: data.id, status: 'resolving', progress: 0, fileName: file?.name ?? findItem(sides[0].id)?.fileName, options, player, mods,
    rival: { player: rival.player, mods: rival.mods }, createdAt: Date.now() }];
  if (ENDED_STATUSES.includes(shownItem()?.status) && jobVideo.paused) follow();
  renderAll();
  loadQueueIn(0);
}

// ---- what can be done with renders ----
async function cancelRender(id) {
  const item = findItem(id);
  if (WAITING_STATUSES.includes(item?.status)) item.status = 'cancelled';
  renderAll();
  await change(id, `/api/renders/${id}`, 'DELETE');
}
async function cancelWaiting() {
  for (const { key } of uploads.open) uploads.remove(key);
  for (const item of groupsOf(items ?? []).waiting) item.status = 'cancelled';
  renderAll();
  await change(null, '/api/queue', 'DELETE');
}
/** Once more: a failed one with its own settings, any other with those of the next replays. Answers what went wrong. */
async function renderAgain(id, options = null) {
  if (restarting.has(id)) return null;
  restarting.add(id);
  renderAll();
  const { ok, data, error } = await change(id, `/api/renders/${id}/again`, 'POST', options ? { options } : undefined);
  restarting.delete(id);
  if (ok && typeof data?.id === 'string') startedAgain(id, data.id, options);
  renderAll();
  return error;
}
/** The new render stands in the list right away; one that failed or was cancelled gives it its place. */
function startedAgain(id, newId, options) {
  const old = findItem(id);
  if (old && !findItem(newId)) {
    items = [...items.filter((item) => item !== old || old.status === 'completed'), {
      ...old, id: newId, status: 'resolving', progress: 0, error: null, options: options ?? old.options, queuePosition: null, estimateMs: null,
      createdAt: Date.now(), completedAt: null, renderMs: null, avgSpeed: null, videoAvailable: false, previewUrl: null, videoBytes: null,
    }];
  }
  if (pinnedId !== id) return;
  pinnedId = newId; visitor = null;
  if (route === 'render') window.history.replaceState(null, '', `#/render/${newId}`);
}
function retry(item) {
  if (item.upload) uploads.retry([item.upload]); else renderAgain(item.id);
}
async function retryUnfinished() {
  if (retryingAll) return;
  uploads.retry(uploads.failed.filter((entry) => entry.again));
  retryingAll = true;
  // The list is asked for once, when all of them are on their way.
  changing += 1;
  let problem = null;
  for (const { id } of groupsOf(items ?? []).unfinished.filter(canRetry)) {
    const error = await renderAgain(id);
    problem ??= error;
    // The others would hear the same.
    if (error && !OWN_ERRORS.includes(error.code)) break;
  }
  retryingAll = false;
  changing -= 1; changes += 1;
  rowProblem = problem;
  renderAll();
  loadQueue();
}
async function removeUnfinished() {
  for (const { key } of uploads.failed) uploads.remove(key);
  const { unfinished } = groupsOf(items ?? []);
  for (const item of unfinished) item.filesDeleted = true;
  renderAll();
  await Promise.all(unfinished.map((item) => changeQueue(`/api/renders/${item.id}/files`, 'DELETE')));
}
/** Deletes what a render that ended left on the server. */
async function removeRender(id) {
  await change(id, `/api/renders/${id}/files`, 'DELETE');
  if (pinnedId === id && !findItem(id)?.videoAvailable && findItem(id)?.status !== 'completed') follow();
}
function movableIds() {
  return groupsOf(items ?? []).waiting.map((item) => item.id);
}
async function moveTo(id, place) {
  const order = moved(movableIds(), id, place);
  if (order.join() === movableIds().join()) return;
  const places = items.map((item, index) => (order.includes(item.id) ? index : -1)).filter((index) => index >= 0);
  const next = [...items];
  order.forEach((other, index) => { next[places[index]] = findItem(other); });
  items = next;
  renderAll();
  await change(id, '/api/queue', 'PUT', { order });
}
/** Where the dragged render would land: before the row whose upper half the pointer is on. */
function dropPlace(event) {
  const entries = [...waitingRows.querySelectorAll('[data-movable="true"]')];
  const others = entries.filter((entry) => entry.dataset.id !== draggedId);
  const before = others.findIndex((entry) => { const { top, height } = entry.getBoundingClientRect(); return event.clientY < top + height / 2; });
  return before < 0 ? others.length : before;
}
function showDropPlace(place) {
  const others = [...waitingRows.querySelectorAll('[data-movable="true"]')].filter((entry) => entry.dataset.id !== draggedId);
  for (const [index, entry] of others.entries()) entry.dataset.drop = index === place ? 'before' : index === others.length - 1 && place === others.length ? 'after' : '';
}
function endDrag() {
  draggedId = null;
  for (const entry of waitingRows.children) entry.dataset.drop = '';
}
async function downloadNew() {
  for (const item of groupsOf(items ?? []).done.filter((one) => !downloaded.has(one.id))) {
    await downloadVideo(item.id);
    await new Promise((resolve) => setTimeout(resolve, DOWNLOAD_GAP_MS));
  }
}
async function downloadVideo(id) {
  const url = await freshVideoUrl(id);
  if (!url) { if (id === shownId) { jobProblem = { code: 'RENDER_EXPIRED' }; renderJob(); } loadQueue(); return; }
  // The server names the file after the beatmap (Content-Disposition).
  const link = document.createElement('a');
  link.href = url; link.download = '';
  document.body.append(link); link.click(); link.remove();
  downloaded.add(id);
  // Only renders that are still listed have to be remembered.
  storageSet(localStorage, DOWNLOADED_STORAGE_KEY, JSON.stringify([...downloaded].filter((one) => one === id || findItem(one))));
  renderQueue();
}

// ---- the render on the screen ----
function renderJob() {
  const item = shownItem();
  if ((item?.id ?? null) !== shownId) { shownId = item?.id ?? null; jobProblem = null; setJobVideo(null); }
  const upload = !item && !pinnedId ? uploads.open[0] : null;
  job.hidden = !item && !upload;
  if (job.hidden) { setJobVideo(null); return; }
  const status = item?.status ?? 'uploading';
  const ended = ENDED_STATUSES.includes(status);
  const watchable = status === 'completed' && item.videoAvailable && typeof item.previewUrl === 'string';
  const missing = status === 'missing';
  const problem = jobProblem ?? item?.error;

  setText(jobTitle, missing ? t('job.notFound') : rowName(item ?? uploadRow(upload)));
  const names = [item?.rival ? battleText(item.player, item.rival.player) : null, item?.beatmap?.artist,
    item?.beatmap?.version ?? namesOfFile(item?.fileName ?? upload?.name).version].filter(Boolean);
  if (jobMap.dataset.names !== names.join('\n')) { jobMap.dataset.names = names.join('\n'); jobMap.replaceChildren(...names.map((name) => element('span', '', name))); }

  const value = status === 'completed' ? 100 : percent(item?.progress);
  progressBar.setAttribute('aria-valuenow', String(value));
  // Without a map the bare line only says how far danser is.
  progressBar.hidden = missing || (ended && !item.beatmap?.title);
  const said = missing ? '' : offline ? t('job.offline') : statusText(item ?? { status });
  const spoken = JSON.stringify([shownId, offline, status, currentLanguage]);
  if (spokenStatus !== spoken) { spokenStatus = spoken; jobStatus.textContent = said; }
  if (!watchable) {
    const seconds = etaSeconds(item?.eta);
    jobFigure.textContent = status === 'rendering' ? `${value}%` : '';
    jobSecond.textContent = status === 'rendering' && !offline ? (seconds === null ? '' : t('job.timeLeft', { time: spokenDuration(seconds) }))
      : status === 'completed' ? t('job.expired') : status === 'failed' ? '' : said;
  }
  jobError.hidden = !problem;
  jobError.textContent = problem ? errorText(problem) : '';

  const waiting = WAITING_STATUSES.includes(status);
  const place = movableIds().indexOf(shownId);
  // A render of somebody else can only be watched and downloaded.
  const own = Boolean(findItem(shownId)) || item?.own === true;
  downloadButton.hidden = !watchable;
  cancelButton.hidden = !own || (!waiting && status !== 'rendering' && status !== 'finalizing');
  firstButton.hidden = !waiting || place < 1;
  retryButton.hidden = !own || status !== 'failed' || item.filesDeleted || !canRetry(item);
  againButton.hidden = !own || !(watchable || (status === 'cancelled' && !item.filesDeleted));
  for (const button of [retryButton, againButton]) button.setAttribute('aria-disabled', String(restarting.has(shownId)));
  removeButton.hidden = !own || !['failed', 'cancelled'].includes(status) || item.filesDeleted;
  deleteButton.hidden = !own || !watchable;
  detailsOpen.hidden = !item || missing;
  if (detailsOpen.hidden) { jobDetails.hidden = true; detailsOpen.setAttribute('aria-expanded', 'false'); }
  jobLede.hidden = ended;
  renderDetails();

  player.hidden = !watchable; seek.hidden = !watchable; playToggle.hidden = !watchable;
  setJobVideo(watchable ? item.previewUrl : null);
  strip.marker = watchable;
  if (watchable) renderFilm(); else strip.set(value / 100);
}
function statusText(item) {
  return t(`status.${item.status}`, { position: item.queuePosition || '?', progress: percent(item.progress) }, item.status);
}
function renderDetails() {
  const item = shownItem();
  if (item) jobFacts.replaceChildren(...factRows(renderFacts(item)));
}
/** Facts about a render: [label, value] pairs, only what is known. */
function renderFacts(item) {
  const { play, rival } = (picture.id === item.id ? picture.scene : null) ?? {};
  const { options } = item;
  // Of a battle: what the one has against what the other has.
  const played = (read) => (item.rival ? play && rival && battleText(read(play), read(rival)) : play && read(play));
  return [
    [t('facts.player'), item.rival ? battleText(item.player, item.rival.player) : item.player],
    [t('facts.score'), played(({ score }) => groupsOfThree(score))],
    [t('facts.accuracy'), played(({ accuracy }) => `${(accuracy * 100).toFixed(2)}%`)],
    [t('facts.combo'), played(({ maxCombo }) => `${maxCombo}×`)],
    [t('facts.mods'), item.rival && (item.mods || item.rival.mods) ? battleText(item.mods || NO_MODS, item.rival.mods || NO_MODS) : item.mods],
    [t('facts.mapper'), item.beatmap?.creator],
    [t('facts.length'), typeof item.beatmap?.length === 'number' ? formatClock(item.beatmap.length) : null],
    [t('settings.skin.select'), options ? skinLabel(options.skin) : null],
    [t('settings.output.resolution'), options?.resolution ?? item.resolution],
    [t('quick.speed'), options ? t({ fast: 'quick.speedFast', balanced: 'quick.speedBalanced', quality: 'quick.speedQuality' }[options.speedProfile] ?? 'quick.speedBalanced') : null],
    [t('diagnostics.renderer.encoder'), item.encoder ? encoderLabel(item.encoder) : null],
    [t('facts.speed'), typeof item.speed === 'number' ? `${item.speed.toFixed(2)}×` : null],
    [t('facts.renderTime'), item.renderMs ? spokenDuration(item.renderMs / 1000) : null],
    [t('facts.averageSpeed'), typeof item.avgSpeed === 'number' ? `${item.avgSpeed.toFixed(2)}×` : null],
    [t('facts.size'), typeof item.videoBytes === 'number' ? formatSize(item.videoBytes) : null],
    [t('facts.keptUntil'), item.videoAvailable && item.expiresAt > Date.now() ? formatTime(item.expiresAt) : null],
  ].filter(([, value]) => value);
}
function factRows(facts) {
  return facts.map(([label, value]) => {
    const row = element('div', '');
    row.append(element('dt', '', label), element('dd', '', value));
    return row;
  });
}
function percent(value) {
  return Math.max(0, Math.min(100, Math.round(Number(value) || 0)));
}

// ---- the finished video: it takes the place of the picture, the song under it is its position ----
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
  const [id, at, retried] = [shownId, jobVideo.currentTime, jobVideo.dataset.retried === 'true'];
  jobVideo.dataset.retried = 'true';
  const url = retried ? null : await freshVideoUrl(id);
  if (id !== shownId || !jobVideoUrl) return;
  // Another page was opened before the answer: the new link is kept, but nothing plays behind that page.
  if (route !== 'render') wanted = false;
  if (!url) {
    jobVideo.pause(); showFilm(false);
    if (wanted) { jobProblem = { key: offline ? 'job.unreachable' : 'errors.RENDER_EXPIRED' }; renderJob(); }
    if (!retried) loadQueue();
    return;
  }
  jobVideoUrl = url; jobVideo.src = url;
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
/** The map stays on the screen until the video is started: its first frames are black. */
function showFilm(shown) {
  if (jobVideo.hidden === !shown) return;
  jobVideo.hidden = !shown;
  syncMotion(); renderFilm();
}
function toggleFilm() {
  if (!jobVideoUrl) return;
  if (!jobVideo.paused) { jobVideo.pause(); return; }
  // Each press may ask for one new link.
  jobVideo.dataset.retried = 'false';
  if (jobVideo.error) refreshVideoSource(true); else startFilm();
}
function startFilm() {
  showFilm(true);
  // A browser that wants a click first leaves the map on the screen: the first frames of the video are black.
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
  const playing = Boolean(jobVideoUrl) && !jobVideo.paused && !jobVideo.ended;
  renderScreen.dataset.playing = String(playing);
  if (!jobVideoUrl) return;
  const duration = Number.isFinite(jobVideo.duration) ? jobVideo.duration : 0;
  const share = duration ? jobVideo.currentTime / duration : 0;
  playIcon.setAttribute('href', playing ? '#i-pause' : '#i-play');
  playToggle.setAttribute('aria-label', playing ? t('player.pause') : t('player.play'));
  muteIcon.setAttribute('href', jobVideo.muted ? '#i-muted' : '#i-sound');
  muteToggle.setAttribute('aria-label', jobVideo.muted ? t('player.unmute') : t('player.mute'));
  volume.value = String(jobVideo.muted ? 0 : jobVideo.volume);
  jobFigure.textContent = formatClock(jobVideo.currentTime);
  jobSecond.textContent = duration ? formatClock(duration) : '';
  seek.value = String(share * Number(seek.max));
  seek.setAttribute('aria-valuetext', t('player.at', { time: formatClock(jobVideo.currentTime), length: formatClock(duration) }));
  renderStrip(pictureOptions());
  strip.set(share);
  cancelAnimationFrame(filmFrame);
  if (playing) filmFrame = requestAnimationFrame(renderFilm);
}

// ---- words ----
function setText(node, text) {
  if (node.textContent !== text) node.textContent = text;
}
function formatTime(value) {
  return typeof value === 'number' ? new Date(value).toLocaleString(currentLanguage, { dateStyle: 'short', timeStyle: 'short' }) : '';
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
/** Whole minutes, for estimates. */
function roughDuration(seconds) {
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return minutes < 60 ? t('units.wholeMinutes', { m: minutes }) : t('units.hours', { h: Math.floor(minutes / 60), m: minutes % 60 });
}
function formatSize(bytes) {
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}
function groupsOfThree(value) {
  return Math.max(0, Math.round(value)).toLocaleString(currentLanguage);
}

// ---- plugins (All settings → Plugins, built from /api/plugins manifests) ----
async function loadPlugins() {
  try {
    const response = await api('/api/plugins', { cache: 'no-store' });
    const data = await readJson(response);
    if (response.ok && Array.isArray(data?.plugins)) plugins = data.plugins.filter((plugin) => typeof plugin?.id === 'string');
  } catch { /* keep what is shown */ }
  syncColumn(); renderPlugins();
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
  // The switch stands in two places.
  for (const input of document.querySelectorAll(`[data-plugin="${CSS.escape(id)}"][data-plugin-key="${CSS.escape(key)}"]`)) if (input.type === 'checkbox') { input.checked = value === true; input.indeterminate = false; }
  changeOptions({ plugins: { [id]: { [key]: value } } });
}
function renderPlugins() {
  pluginsNone.hidden = plugins.length > 0;
  quickPlugins.replaceChildren(...plugins.filter((plugin) => plugin.available)
    .map((plugin) => pluginControl(plugin, PLUGIN_SWITCH, pluginText(plugin, (s) => s.name, plugin.name))));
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
    const controls = [PLUGIN_SWITCH, ...(Array.isArray(plugin.options) ? plugin.options : [])].map((option) => pluginControl(plugin, option));
    block.replaceChildren(title, about, ...controls);
    return block;
  }));
  if (settingsSearch.value) filterSettings();
}
function pluginControl(plugin, option, words = null) {
  const label = document.createElement('label');
  const name = document.createElement('span');
  name.textContent = words ?? (option.key === PLUGIN_ENABLED ? t('settings.plugins.enable')
    : pluginText(plugin, (s) => s.options?.[option.key]?.label, option.key));
  const value = pluginValue(plugin, option);
  const mixed = column.mixed.has(`plugins.${plugin.id}.${option.key}`);
  let input;
  if (option.type === 'toggle') {
    label.className = 'setting switch';
    input = document.createElement('input');
    input.type = 'checkbox'; input.className = 'tog-input'; input.checked = value; input.indeterminate = mixed;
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
    if (mixed) input.selectedIndex = -1; else input.value = value;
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
    if (mixed) output.value = t('settings.mixed'); else show();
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

// ---- skins ----
async function loadSkins() {
  try {
    const response = await api('/api/skins', { cache: 'no-store' });
    const data = await readJson(response);
    if (response.ok && Array.isArray(data?.skins)) {
      const names = data.skins.map((skin) => skin?.name).filter((name) => typeof name === 'string');
      skinNames = ['default', ...names.filter((name) => name !== 'default')];
      skinsLoaded = true;
    }
  } catch { /* keep what is known */ }
  // A skin that was removed from the server cannot be asked for any more.
  if (skinsLoaded && !skinNames.includes(nextOptions.skin)) {
    nextOptions = { ...nextOptions, skin: 'default' };
    storageSet(localStorage, LAST_OPTIONS_STORAGE_KEY, JSON.stringify(nextOptions));
  }
  if (skinsLoaded && shownSkin && !skinNames.includes(shownSkin)) shownSkin = nextOptions.skin;
  listSkinChoices(column.options.skin);
  if (column.mixed.has('skin')) skinSelect.selectedIndex = -1;
  drawSkinCard(); renderSkins(); syncOptions();
}
/** Until the server has said which skins there are, the wanted one stands in the list as well. */
function listSkinChoices(wanted = 'default') {
  const names = skinsLoaded || skinNames.includes(wanted) ? skinNames : [...skinNames, wanted];
  skinSelect.replaceChildren(...names.map((name) => {
    const option = document.createElement('option');
    option.value = name;
    if (name === 'default') { option.dataset.i18n = 'settings.skin.default'; option.textContent = t('settings.skin.default', {}, 'Default'); } else option.textContent = name;
    return option;
  }));
  skinSelect.value = names.includes(wanted) ? wanted : 'default';
}
function chooseSkin(name) {
  if (!name) return;
  // Asked for by name, not with the control of a render that has started.
  if (settingsFields.disabled) { targetRadios.find((radio) => radio.value === 'all').checked = true; syncTarget(); }
  skinSelect.value = name; changeOptions({ skin: name });
}
async function drawSkinCard() {
  const name = skinSelect.value;
  setText(skinName, name ? skinLabel(name) : t('settings.mixed'));
  if (!name) { skinSign.getContext('2d').clearRect(0, 0, skinSign.width, skinSign.height); return; }
  await drawSign(skinSign, name, () => skinSelect.value === name);
}
/** A hit circle of the skin on the picture of its main menu. */
async function drawSign(canvas, name, wanted = () => true) {
  const skin = await loadSkin(name, SKIN_SIGN_ELEMENTS);
  if (wanted()) drawSkin(canvas, skin, comboColors(null, skin, {})[0]);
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
  if (route !== 'skins' || !messages) return;
  skinsTitle.textContent = skinLabel(shownSkin);
  skinMuteIcon.setAttribute('href', skinSounds.muted ? '#i-muted' : '#i-sound');
  skinMute.setAttribute('aria-label', skinSounds.muted ? t('player.unmute') : t('player.mute'));
  const used = shownSkin === nextOptions.skin;
  skinUse.textContent = used ? t('skins.used') : t('skins.use'); skinUse.disabled = used;
  const listed = [...skinList.querySelectorAll('canvas')].map((canvas) => canvas.dataset.name);
  if (JSON.stringify(listed) !== JSON.stringify(skinNames)) {
    skinList.replaceChildren(...skinNames.map((name) => {
      const entry = element('li', 'entry');
      const choose = button('', 'hit', () => { shownSkin = name; renderSkins(); syncPicture(); if (PHONE.matches) window.scrollTo({ top: 0 }); });
      const [canvas, words] = [element('canvas', 'thumb'), element('span', 'words')];
      canvas.dataset.name = name; canvas.setAttribute('aria-hidden', 'true');
      words.append(element('b', ''));
      choose.append(canvas, words, element('span', 'side'));
      entry.append(choose);
      skinSigns.observe(canvas);
      return entry;
    }));
  }
  for (const [index, name] of skinNames.entries()) {
    const entry = skinList.children[index];
    entry.dataset.current = String(name === shownSkin);
    entry.firstChild.setAttribute('aria-pressed', String(name === shownSkin));
    setText(entry.querySelector('b'), skinLabel(name));
    setText(entry.querySelector('.side'), name === nextOptions.skin ? t('skins.used') : '');
  }
}
/** Every part of the skin, below the play. */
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
  if (route !== 'skins' || picture.scene !== practice || stage.still.matches || document.querySelector('dialog[open]') || !skinScreen.contains(input.target)) return false;
  return stage.covers(...onStage(input));
}
/** Where on the picture the pointer is. */
function onStage({ clientX, clientY }) {
  const { left, top } = stageBox.getBoundingClientRect();
  return [clientX - left, clientY - top];
}
function moveHand(input) {
  const [x, y] = onStage(input);
  if (!stage.hand) {
    const play = new Hands(practice, { onHit: () => skinSounds.play(shownSkin, 'hit'), onBreak: () => skinSounds.play(shownSkin, 'break') });
    play.restart(stage.now);
    stage.hand = { play, x, y, trail: [] };
    document.body.dataset.playing = 'true';
  }
  const { hand } = stage;
  if (input.pointerType !== 'touch') hand.trail.push({ x: hand.x, y: hand.y, at: performance.now() });
  hand.x = x; hand.y = y;
  clearTimeout(handIdle);
  handIdle = setTimeout(dropHand, input.pointerType === 'touch' ? HAND_IDLE_TOUCH_MS : HAND_IDLE_MS);
}
function pressHand() {
  const { hand } = stage;
  hand.play.press(...stage.field(hand.x, hand.y), stage.now);
}
/** Gets the sounds of the skin on the skins page, as soon as the browser lets the page make some. */
function hearSkin() {
  if (route !== 'skins' || stage.still.matches || skinSounds.muted) return;
  skinSounds.start();
  const name = shownSkin;
  loadSkin(name, []).then((skin) => skinSounds.load(name, skin.sounds ?? []));
}
/** While nobody plays, the pattern is heard by itself, softly. */
function soundPattern(time) {
  // Somewhere else in the pattern: it began again.
  const from = soundedUntil >= time && soundedUntil <= time + SOUND_AHEAD_MS ? soundedUntil : time;
  soundedUntil = time + SOUND_AHEAD_MS;
  if (route !== 'skins' || stage.hand?.play.playing) return;
  for (const at of practiceHits) if (at > from && at <= soundedUntil) skinSounds.play(shownSkin, 'hit', { level: QUIET_LEVEL, after: (at - time) / 1000 });
}
function dropHand() {
  if (!stage.hand) return;
  clearTimeout(handIdle);
  stage.hand = null;
  delete document.body.dataset.playing;
}
function skinLabel(name) {
  return !name || name === 'default' ? t('settings.skin.default', {}, 'Default') : name;
}
async function uploadSkin(file) {
  if (!file || skinBusy) return;
  if (!file.name.toLowerCase().endsWith('.osk')) { showSkin({ code: 'SKIN_INVALID' }, 'error'); return; }
  skinBusy = true; skinAdd.disabled = true;
  showSkin({ key: 'skins.uploading' }, 'info');
  try {
    const form = new FormData();
    form.append('skin', file);
    const response = await api('/api/skins', { method: 'POST', body: form });
    const data = await readJson(response);
    if (!response.ok || typeof data?.name !== 'string') { showSkin(data?.error ?? { key: 'skins.failed' }, 'error'); return; }
    // An upload may replace a skin of the same name.
    skins.delete(data.name); skinSounds.forget(data.name); partsKey = null; skinList.replaceChildren();
    shownSkin = data.name;
    await loadSkins();
    syncPicture();
    showSkin({ key: 'skins.installed', vars: { name: data.name } }, 'ok');
  } catch {
    showSkin({ key: 'skins.failed' }, 'error');
  } finally { skinBusy = false; skinAdd.disabled = false; }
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
  if (request !== languageRequest) return;
  if (!loaded) {
    // The text on the screen stays. Without any text there is no page, so it is asked for again.
    if (messages) languageSelect.value = currentLanguage; else setTimeout(() => { if (request === languageRequest) setLanguage(language); }, OFFLINE_POLL_MS);
    return;
  }
  messages = loaded.messages;
  currentLanguage = loaded.language;
  document.documentElement.lang = loaded.language;
  languageSelect.value = loaded.language;
  applyTranslations();
  renderPresets(); renderPresetStatus();
  renderHealth(); renderAll(); renderFilm(); renderSkins(); renderSkinStatus(); drawSkinCard();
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
  renderAll();
}
function useToken() {
  storageSet(sessionStorage, TOKEN_STORAGE_KEY, token.value || null);
  tokenNeeded = false; changingToken = false; items = null; visitor = null; pictureKey = null;
  skins.clear(); skins.set('default', BUILT_IN_SKIN); pictures.clear(); covers.clear(); rows.clear();
  renderAll();
  loadSkins(); loadPlugins(); loadQueue(); loadUpdate(); uploads.next();
}
function acceptToken() {
  tokenNeeded = false; renderAll();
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
