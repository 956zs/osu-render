import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { DEFAULT_RENDER_OPTIONS } from '../src/render-options.js';

const ROUTES = ['render', 'skins', 'diagnostics'];
const GROUPS = ['running', 'waiting', 'unfinished', 'done', 'earlier'];

async function page(): Promise<{ markup: string; script: string; css: string }> {
  const [markup, script, css] = await Promise.all(['index.html', 'app.js', 'app.css']
    .map((file) => readFile(`public/${file}`, 'utf8')));
  return { markup, script, css };
}

function startTag(markup: string, id: string): string {
  const tag = new RegExp(`<[a-z]+\\b[^>]*\\sid="${id}"[^>]*>`).exec(markup);
  assert.ok(tag, `element #${id} is missing`);
  return tag[0];
}

function section(markup: string, id: string, indent = '    '): string {
  const body = new RegExp(`<section\\b[^>]*\\sid="${id}"[^>]*>([\\s\\S]*?)\\n${indent}</section>`).exec(markup)?.[1];
  assert.ok(body, `section #${id} is missing`);
  return body;
}

function functionBody(script: string, name: string): string {
  const body = new RegExp(`\\nfunction ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`).exec(script)?.[1]
    ?? new RegExp(`\\nasync function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`).exec(script)?.[1];
  assert.ok(body, `function ${name} is missing`);
  return body;
}

/** A function of the page, run with stand-ins for everything it uses: it reads and sets its globals in `around`. */
function pageFunction<T>(script: string, name: string, around: Record<string, unknown>): T {
  const source = new RegExp(`\\n((?:async )?function ${name}\\([^\\n]*\\) \\{[\\s\\S]*?\\n\\})`).exec(script)?.[1];
  assert.ok(source, `function ${name} is missing`);
  return runInNewContext(`(${source})`, around) as T;
}

test('render option controls map one-to-one to the allowlisted options and their defaults', async () => {
  const { markup } = await page();
  const controls = [...markup.matchAll(/<(input|select)\b([^>]*)\sdata-option="(\w+)"([^>]*)>/g)];
  const keys = controls.map((match) => match[3]);
  // plugins: controls built at runtime from /api/plugins (see the plugin settings test)
  assert.deepEqual([...new Set(keys)].sort(), Object.keys(DEFAULT_RENDER_OPTIONS).filter((key) => key !== 'plugins').sort());
  for (const [tag, tagName, before, key, after] of controls) {
    const expected = DEFAULT_RENDER_OPTIONS[key as Exclude<keyof typeof DEFAULT_RENDER_OPTIONS, 'plugins'>];
    const attributes = `${before} ${after}`;
    if (/type="radio"/.test(attributes)) {
      // A radio group: one control per value, id "<key>-<value>", the default value checked.
      const value = /value="([^"]+)"/.exec(attributes)?.[1];
      assert.match(tag, new RegExp(`\\sid="${key}-${value}"`), `radio for ${key}=${value}`);
      assert.match(attributes, new RegExp(`name="${key}"`));
      assert.equal(/\schecked\b/.test(attributes), value === expected, `${key} default`);
      continue;
    }
    assert.equal(keys.filter((other) => other === key).length, 1, `${key} has exactly one control`);
    assert.match(tag, new RegExp(`\\sid="${key}"`), `control for ${key} must have id="${key}"`);
    if (typeof expected === 'boolean') {
      assert.match(attributes, /type="checkbox"/, key);
      assert.equal(/\schecked\b/.test(attributes), expected, `${key} default`);
    } else if (tagName === 'input') {
      assert.match(attributes, new RegExp(`value="${expected}"`), `${key} default`);
    } else {
      const options = new RegExp(`<select\\b[^>]*\\sid="${key}"[^>]*>([\\s\\S]*?)</select>`).exec(markup)?.[1] ?? '';
      assert.match(options, new RegExp(`<option value="${expected}" selected`), `${key} default`);
      if (typeof expected === 'number') assert.match(attributes, /data-type="number"/, key);
    }
  }
  assert.doesNotMatch(markup, /id="encoder"|id="motionBlur"/);
});

test('render options are collected from the data-option controls only', async () => {
  const { script } = await page();
  assert.match(script, /const optionControls = \[\.\.\.document\.querySelectorAll\('\[data-option\]'\)\];/);
  const body = functionBody(script, 'renderOptions');
  assert.match(body, /for \(const control of optionControls\)/);
  const one = functionBody(script, 'optionOf');
  assert.match(one, /'checkbox'\) return \{ \[key\]: control\.checked \}/);
  assert.match(one, /'radio'\) return control\.checked \? \{ \[key\]: control\.value \} : \{\}/);
  assert.match(script, /form\.append\('options', JSON\.stringify\(options\)\)/);
  assert.match(script, /form\.append\('replay', file\)/);
});

test('one navigation links the sections by hash routes, on the phone too', async () => {
  const { markup, script, css } = await page();
  const nav = /<nav class="nav"[^>]*>([\s\S]*?)<\/nav>/.exec(markup)?.[1] ?? '';
  const links = [...nav.matchAll(/<a href="#\/(\w+)" data-route="(\w+)" data-i18n="nav\.(\w+)">/g)];
  assert.deepEqual(links.map((match) => match[1]), ROUTES);
  for (const match of links) { assert.equal(match[1], match[2]); assert.equal(match[1], match[3]); }
  assert.equal((markup.match(/<nav\b/g) ?? []).length, 1);
  for (const route of ROUTES) startTag(markup, `view-${route}`);
  assert.match(script, /const ROUTES = \['render', 'skins', 'diagnostics'\];/);
  assert.match(script, /window\.addEventListener\('hashchange'/);
  assert.match(script, /tab\.setAttribute\('aria-current', 'page'\)/);
  const phone = /@media \(max-width: 760px\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  assert.doesNotMatch(phone, /\.nav[^{]*\{[^}]*display: none/);
});

test('an address names a page and at most one render; anything else is the queue', async () => {
  const { script } = await page();
  const read = (hash: string) => {
    const { name, id } = pageFunction<() => { name: string; id: string | null }>(script, 'readHash', { ROUTES, DEFAULT_ROUTE: 'render', window: { location: { hash } } })();
    return [name, id];
  };
  const id = '11111111-1111-4111-8111-111111111111';
  assert.deepEqual(read(`#/render/${id}`), ['render', id]);
  assert.deepEqual(read('#/skins'), ['skins', null]);
  assert.deepEqual(read(`#/skins/${id}`), ['skins', null]);
  for (const other of ['', '#/', '#/history', '#/render/../../x', '#/render/<b>', '#/constructor']) assert.deepEqual(read(other), ['render', null], other);
});

test('renderer problems, updates and the languages show in the header, the full status in diagnostics', async () => {
  const { markup } = await page();
  const header = /<header class="top">([\s\S]*?)<\/header>/.exec(markup)?.[1] ?? '';
  assert.match(startTag(header, 'rendererNotice'), /href="#\/diagnostics" hidden/);
  assert.match(startTag(header, 'updateOpen'), /aria-controls="updateBanner" hidden/);
  assert.match(startTag(header, 'updateBanner'), /role="status"/);
  assert.match(startTag(header, 'language'), /^<select [^>]*aria-label="Language"/);
  const diagnostics = section(markup, 'view-diagnostics');
  const status = startTag(diagnostics, 'rendererStatus');
  assert.match(status, /aria-live="polite"/);
  assert.match(status, /role="status"/);
  startTag(diagnostics, 'rendererLabel');
  startTag(diagnostics, 'rendererReason');
});

test('update panel lists the release note bullets as text under "What\'s new" next to the full notes link', async () => {
  const { markup, script } = await page();
  const banner = /<section class="update" id="updateBanner"[^>]*>([\s\S]*?)<\/section>/.exec(markup)?.[1] ?? '';
  assert.match(startTag(banner, 'updateWhatsNew'), /<details\b[^>]*\shidden/);
  assert.match(banner, /<summary data-i18n="update\.whatsNew">/);
  startTag(banner, 'updateNoteList');
  assert.match(startTag(banner, 'updateNotes'), /data-i18n="update\.notes"/);
  assert.ok(banner.indexOf('updateWhatsNew') < banner.indexOf('id="updateNotes"'), 'bullets come before the full notes link');
  assert.match(script, /item\.textContent = note;/);
  assert.match(script, /updateWhatsNew\.hidden = notes\.length === 0;/);
});

test('many replays can be chosen at once, and the settings stand next to the render', async () => {
  const { markup, script } = await page();
  assert.match(startTag(markup, 'file'), /type="file" accept="\.osr" multiple hidden/);
  const render = section(markup, 'view-render');
  const settings = /<aside class="settings"[\s\S]*?<\/aside>/.exec(render)?.[0] ?? '';
  for (const id of ['skin', 'resolution-1080p', 'speedProfile-balanced', 'skipIntro', 'backgroundDim', 'settingsTarget', 'moreSettings', 'presetsOpen']) {
    assert.ok(settings.includes(`id="${id}"`), `${id} is in the column`);
  }
  assert.match(startTag(render, 'settingsOpen'), /aria-expanded="false" aria-controls="settings"/);
  for (const id of ['settingsDrawer', 'presetsDialog']) assert.match(startTag(render, id), /^<dialog /);
  assert.match(startTag(render, 'settingsSearch'), /type="search"/);
  for (const id of ['presetsClose', 'presetReset', 'drawerClose', 'chooseReplays']) assert.match(startTag(render, id), /^<button type="button"/);
  assert.match(startTag(render, 'presetSave'), /^<button type="submit"/);
  startTag(render, 'presetList');
  assert.match(script, /const PRESETS_STORAGE_KEY = 'renderPresets';/);
  assert.match(script, /chooseOptions\(DEFAULT_OPTIONS\)/);
  assert.match(script, /drawer\.showModal\(\)/);
  assert.match(script, /presetsDialog\.showModal\(\)/);
});

test('the queue has a list for everything that can be done with a render', async () => {
  const { markup, script } = await page();
  const queue = section(markup, 'queue', '        ');
  for (const name of GROUPS) {
    assert.match(startTag(queue, `${name}Group`), /\shidden/, 'no empty list shows');
    assert.match(startTag(queue, `${name}Rows`), /^<[ou]l /);
  }
  for (const id of ['cancelAll', 'retryAll', 'clearUnfinished', 'downloadAll', 'showMore']) assert.match(startTag(queue, id), /^<button type="button"/);
  for (const id of ['queueStatus', 'queueSpoken']) assert.match(startTag(queue, id), /aria-live="polite"/);
  assert.match(functionBody(script, 'cancelWaiting'), /change\(null, '\/api\/queue', 'DELETE'\)/);
  assert.match(functionBody(script, 'moveTo'), /change\(id, '\/api\/queue', 'PUT', \{ order \}\)/);
  assert.match(functionBody(script, 'renderAgain'), /\/again`, 'POST'/);
});

test('the token field appears only when the server asks for a token', async () => {
  const { markup, script } = await page();
  assert.match(startTag(markup, 'tokenField'), /^<form\b[^>]*\shidden/);
  assert.match(startTag(markup, 'token'), /type="password"/);
  assert.match(script, /if \(response\.status === 401\) requireToken\(\)/);
  assert.match(script, /storageSet\(sessionStorage, TOKEN_STORAGE_KEY/);
  assert.doesNotMatch(script, /window\.prompt/);
});

test('a token form opened by hand stays until it is sent, and says nothing is wrong', async () => {
  const { script } = await page();
  assert.match(script, /tokenChange\.addEventListener\('click', \(\) => \{ changingToken = true; requireToken\(\);/);
  assert.match(functionBody(script, 'api'), /else if \(tokenNeeded && !changingToken\) acceptToken\(\);/);
  assert.match(functionBody(script, 'requireToken'), /tokenError\.hidden = changingToken \|\| !token\.value;/);
  assert.match(functionBody(script, 'useToken'), /changingToken = false;/);
});

test('the render on the screen has a live status, its progress and its actions', async () => {
  const { markup, script } = await page();
  const job = section(markup, 'view-render');
  assert.match(startTag(job, 'jobStatus'), /aria-live="polite"/);
  assert.match(startTag(job, 'progress'), /role="progressbar"/);
  assert.match(startTag(job, 'seek'), /type="range"/);
  assert.match(startTag(markup, 'jobVideo'), /^<video /);
  for (const id of ['download', 'retry', 'again', 'cancel', 'goFirst', 'remove', 'deleteFiles', 'detailsOpen', 'playToggle', 'muteToggle', 'fullscreen']) assert.match(startTag(job, id), /^<button type="button"/);
  assert.match(script, /t\('job\.timeLeft', \{ time: spokenDuration\(seconds\) \}\)/);
  assert.match(script, /window\.confirm\(t\('job\.confirmDelete'\)\)/);
  assert.match(functionBody(script, 'removeRender'), /\/files`, 'DELETE'\)/);
});

test('in full screen the browser controls get the clicks and the keys', async () => {
  const { script } = await page();
  assert.match(script, /if \([^)]*!jobVideo\.controls\) toggleFilm\(\);/);
  assert.match(script, /if \(jobVideo\.controls\) jobVideo\.focus\(\);/);
});

test('a video whose link ran out plays on, one that is gone gives the map and a message back', async () => {
  const { script } = await page();
  assert.match(script, /async function refreshVideoSource\(wanted = filmWanted\)/, 'a failed video is paused already when it says so');
  assert.match(script, /jobVideo\.addEventListener\('pause', \(\) => \{ if \(!jobVideo\.error\) filmWanted = false; \}\);/);
  assert.match(functionBody(script, 'toggleFilm'), /jobVideo\.dataset\.retried = 'false';/);
});

test('a new link that arrives after the page was left does not start the video there', async () => {
  const { script } = await page();
  const refresh = async (change: { leaves?: boolean; offline?: boolean; retried?: boolean; other?: boolean } = {}) => {
    const around = {
      shownId: 'a', jobVideoUrl: '/video?old' as string | null, jobProblem: null as { key: string } | null, offline: false, route: 'render', filmWanted: true, started: 0, drawn: 0, asked: 0,
      jobVideo: { currentTime: 7, dataset: { retried: String(Boolean(change.retried)) }, src: '', pause: () => undefined },
      freshVideoUrl: async () => {
        around.asked += 1;
        if (change.leaves) around.route = 'skins';
        if (change.other) around.shownId = 'b';
        around.offline = Boolean(change.offline);
        return change.offline ? null : '/video?new';
      },
      startFilm: () => { around.started += 1; }, showFilm: () => undefined, renderJob: () => { around.drawn += 1; }, loadQueue: () => undefined,
    };
    await pageFunction<() => Promise<void>>(script, 'refreshVideoSource', around)();
    return around;
  };
  const stayed = await refresh();
  assert.deepEqual([stayed.started, stayed.jobVideo.src, stayed.jobVideo.currentTime], [1, '/video?new', 7]);
  const left = await refresh({ leaves: true });
  assert.deepEqual([left.started, left.jobVideo.src], [0, '/video?new'], 'loaded for later, not played');
  assert.deepEqual([(await refresh({ other: true })).started, (await refresh({ other: true })).jobVideo.src], [0, ''], 'another render is on the screen');
  assert.equal((await refresh({ offline: true })).jobProblem?.key, 'job.unreachable');
  assert.equal((await refresh({ leaves: true, offline: true })).jobProblem, null, 'nobody waits for the video any more');
  const twice = await refresh({ retried: true });
  assert.deepEqual([twice.asked, twice.started, twice.jobProblem?.key], [0, 0, 'errors.RENDER_EXPIRED'], 'one new link for each press');
});

test('a render that failed because of its file is not offered again', async () => {
  const { script } = await page();
  const fileErrors = /^const FILE_ERRORS = (\[.*\]);$/m.exec(script)?.[1]?.match(/\w+/g);
  const canRetry = pageFunction<(item: object) => boolean>(script, 'canRetry', { FILE_ERRORS: fileErrors });
  assert.equal(canRetry({ error: { code: 'RENDER_TIMEOUT' } }), true);
  assert.equal(canRetry({ error: null }), true, 'cancelled');
  assert.equal(canRetry({ error: { code: 'BEATMAP_NOT_FOUND' } }), true, 'the map may be in the Songs folder by now');
  for (const code of ['INVALID_REPLAY', 'UNSUPPORTED_MODE']) assert.equal(canRetry({ error: { code } }), false, code);
  assert.equal(canRetry({ upload: { again: true }, error: { code: 'INVALID_REPLAY' } }), true, 'the upload knows');
  assert.equal(canRetry({ upload: { again: false } }), false);
});

test('the video has a volume next to the mute button that is kept for the next one', async () => {
  const { markup, script } = await page();
  assert.match(startTag(section(markup, 'view-render'), 'volume'), /type="range" class="volume" id="volume" min="0" max="1"/);
  assert.match(script, /volume\.addEventListener\('input', \(\) => setVolume\(Number\(volume\.value\)\)\);/);
  assert.match(script, /if \(jobVideo\.volume > 0\) storageSet\(localStorage, VOLUME_STORAGE_KEY, String\(jobVideo\.volume\)\);/);
  assert.match(functionBody(script, 'restoreVolume'), /if \(saved > 0 && saved <= 1\) jobVideo\.volume = saved;/);
});

test('the mute button brings back the volume from before a drag down to nothing', async () => {
  const { script } = await page();
  assert.match(script, /for \(const event of \['pointerdown', 'keydown'\]\) volume\.addEventListener\(event, \(press\) => \{ if \(!press\.repeat\) volumeBefore = jobVideo\.volume; \}\);/);
  const drag = (from: number, ...steps: number[]) => {
    const around = { jobVideo: { volume: from, muted: false }, volumeBefore: from };
    const setVolume = pageFunction<(value: number) => void>(script, 'setVolume', around);
    for (const step of steps) setVolume(step);
    return around.jobVideo;
  };
  assert.deepEqual(drag(0.6, 0.4, 0.2, 0.05, 0), { volume: 0.6, muted: true }, 'not the last step before nothing');
  assert.deepEqual(drag(0.6, 0.05, 0, 0.05, 0.3), { volume: 0.3, muted: false }, 'down and up again');
  assert.deepEqual(drag(0.6, 0), { volume: 0.6, muted: true }, 'one jump');
  const untouched = { jobVideo: { volume: 0.5, muted: false }, volumeBefore: null };
  pageFunction<(value: number) => void>(script, 'setVolume', untouched)(0);
  assert.deepEqual(untouched.jobVideo, { volume: 0.5, muted: true }, 'set by a tool that presses nothing');
});

test('skins tab lists skins and uploads .osk files', async () => {
  const { markup, script } = await page();
  const skins = section(markup, 'view-skins');
  assert.match(startTag(markup, 'skinFile'), /type="file" accept="\.osk"/);
  assert.match(startTag(skins, 'skinStatus'), /aria-live="polite"/);
  assert.match(startTag(skins, 'skinList'), /^<ul /);
  assert.match(startTag(skins, 'skinUse'), /^<button type="button"/);
  assert.match(markup, /<option value="default" selected data-i18n="settings\.skin\.default">/);
  assert.match(script, /api\('\/api\/skins', \{ cache: 'no-store' \}\)/);
  assert.match(script, /form\.append\('skin', file\)/);
  assert.match(script, /api\('\/api\/skins', \{ method: 'POST', body: form \}\)/);
  assert.match(script, /api\(`\/api\/skins\/\$\{encodeURIComponent\(name\)\}/);
});

test('diagnostics tab offers report actions and renderer details', async () => {
  const { markup, script } = await page();
  const card = section(markup, 'view-diagnostics');
  for (const id of ['diagDownload', 'diagCopy', 'diagIssue']) assert.match(startTag(card, id), /^<button type="button"/);
  assert.match(startTag(card, 'diagSend'), /^<button type="button" id="diagSend" class="glass" hidden data-i18n="diagnostics\.send">/);
  assert.match(startTag(card, 'diagAutoSend'), /\shidden\s/);
  assert.match(startTag(card, 'diagStatus'), /aria-live="polite"/);
  assert.match(startTag(card, 'diagSummary'), /^<textarea\b[^>]*\sreadonly\b/);
  startTag(markup, 'rendererFacts');
  startTag(markup, 'probeList');
  assert.match(script, /api\('\/api\/diagnostics'/);
  assert.match(script, /osu-render-diagnostics-\$\{fileTimestamp\(new Date\(\)\)\}\.json/);
  assert.match(script, /const ISSUE_URL_PREFIX = 'https:\/\/github\.com\/';/);
  assert.match(script, /url\.startsWith\(ISSUE_URL_PREFIX\)/);
  assert.match(script, /window\.open\(url, '_blank', 'noopener'\)/);
  assert.equal((script.match(/window\.open\(/g) ?? []).length, 1);
  assert.match(script, /const reporting = health\.reportWebhook === true;/);
  assert.match(script, /diagSend\.hidden = !reporting; diagAutoSend\.hidden = !reporting; diagPrivacy\.hidden = reporting;/);
  assert.match(script, /api\('\/api\/diagnostics\/send', \{ method: 'POST' \}\)/);
});

test('page is split into same-origin files and never renders text as HTML', async () => {
  const { markup, script, css } = await page();
  assert.match(markup, /<link rel="stylesheet" href="\/app\.css">/);
  assert.match(markup, /<script type="module" src="\/app\.js"><\/script>/);
  assert.doesNotMatch(markup, /<style\b/, 'no inline styles');
  assert.equal((markup.match(/<script\b/g) ?? []).length, 1, 'no inline scripts');
  assert.doesNotMatch(markup, /\sstyle="/, 'no style attributes (CSP style-src self)');
  assert.doesNotMatch(markup, /\son[a-z]+\s*=\s*["']/i, 'no inline event handler attributes');
  assert.doesNotMatch(script, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.doesNotMatch(markup, /\s(?:src|href)="(?:https?:)?\/\//, 'no external resources');
  assert.doesNotMatch(css, /@import|url\(\s*["']?(?:https?:)?\/\//);
  assert.deepEqual(css.match(/url\([^)]*\)/g), ['url("/mona-sans.woff2")'], 'the typeface is a file of this server');
  const imports = [...script.matchAll(/^import .* from '\.(\/[\w-]+\.js)';$/gm)].map((match) => match[1]);
  assert.deepEqual(imports, ['/battle.js', '/practice.js', '/queue.js', '/scene.js', '/skin-parts.js', '/skin-sounds.js']);
  assert.equal(script.match(/^import .*$/gm)?.length, imports.length);
  const server = await readFile('src/http.ts', 'utf8');
  for (const file of imports) assert.ok(server.includes(`'${file}': ['${file.slice(1)}'`), `the server hands out ${file}`);
  // The SVG namespace is an identifier, not a resource; GitHub is only the issue/notes link prefix.
  assert.deepEqual(script.match(/https?:\/\/[^'"\s)]*/g), ['http://www.w3.org/2000/svg', 'https://github.com/']);
  for (const button of markup.match(/<button\b[^>]*>/g) ?? []) assert.match(button, /^<button type="(?:button|submit)"/);
  assert.doesNotMatch(markup, /`/);
});

test('long names of renders, skins and presets stay on one line and in their column', async () => {
  const { css } = await page();
  for (const selector of ['.words b, .line', '.sign span', '.presets li > button:first-child']) {
    const rules = css.split('\n').filter((line) => line.startsWith(`${selector} {`)).join(' ');
    for (const rule of ['overflow: hidden', 'text-overflow: ellipsis', 'white-space: nowrap']) assert.ok(rules.includes(rule), `${selector}: ${rule}`);
  }
  assert.match(css, /^\.presets \{ display: grid; grid-template-columns: minmax\(0, 1fr\); \}/m);
});

test('a button that only shows under the mouse does not hide from a keyboard or a phone', async () => {
  const { css } = await page();
  assert.match(css, /\.entry:is\(:hover, :focus-within\) \.act\[data-group="waiting"\] \{ opacity: 1; \}/);
  const touch = /@media \(hover: none\) \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
  assert.match(touch, /\.act\[data-group="waiting"\] \{ display: none; \}/, 'an invisible button takes no taps');
});

test('no line of words is set tighter than its letters allow', async () => {
  const { css } = await page();
  for (const [, spacing] of css.matchAll(/letter-spacing: -([.\d]+)em/g)) assert.ok(Number(spacing) <= 0.035, `-${spacing}em`);
});

test('motion respects prefers-reduced-motion and focus stays visible', async () => {
  const { css } = await page();
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*animation: none !important; transition: none !important;/);
  assert.match(css, /:focus-visible \{ outline: \d+px solid/);
  assert.doesNotMatch(css, /:focus-visible \{ outline: none/);
});

test('a button that changes from white to dark never fades through its own text colour', async () => {
  const { css } = await page();
  const rules = css.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+\{[^{}]*\}/g) ?? [];
  const buttons = rules.filter((rule) => /\.(?:primary|glass)\b/.test(rule));
  assert.ok(buttons.length > 0);
  for (const rule of buttons) assert.doesNotMatch(rule, /transition|animation/);
});

test('theme values live in :root custom properties', async () => {
  const { css } = await page();
  const root = /^:root \{[\s\S]*?\n\}/m.exec(css);
  assert.ok(root, ':root token block is missing');
  const rules = css.replace(root[0], '').replace(/^@font-face \{.*\}$/m, '').replace(/\/\*[\s\S]*?\*\//g, '');
  assert.deepEqual(rules.match(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|gradient\(|url\(/gi) ?? [], [],
    'colours, gradients and images outside :root must come from tokens');
  assert.doesNotMatch(css, /backdrop-filter|text-shadow|background-clip:\s*text/);
});

test('plugin settings are built from /api/plugins with text only and sent as options.plugins', async () => {
  const { markup, script } = await page();
  const fieldset = /<fieldset id="pluginSettings">([\s\S]*?)<\/fieldset>/.exec(markup)?.[1] ?? '';
  assert.match(fieldset, /data-i18n="settings\.plugins\.legend"/);
  startTag(fieldset, 'pluginList');
  startTag(fieldset, 'pluginsNone');
  assert.doesNotMatch(fieldset, /data-option=/, 'plugin controls are not data-option controls');
  assert.match(script, /api\('\/api\/plugins'/);
  assert.match(script, /options\.plugins = pluginOptions\(\);/);
  // manifest strings never go through innerHTML
  const body = /\/\/ ---- plugins[\s\S]*?\n\/\/ ---- skins/.exec(script)?.[0] ?? '';
  assert.ok(body.length > 0);
  assert.doesNotMatch(body, /innerHTML|insertAdjacentHTML/);
  assert.match(body, /input\.disabled = !plugin\.available;/);
});
