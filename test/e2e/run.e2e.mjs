/**
 * E-5. The export itself, driven from the screen the user actually touches.
 *
 * Everything below is pinned because it is a promise the UI makes about bytes and money, and
 * every one of them fails *quietly* if it regresses:
 *
 *   - Preview must plan the whole batch and write NOTHING. A "preview" that left files behind
 *     would be indistinguishable from a real run until the user found them.
 *   - A finished run must leave the wav, its metadata sidecar and `_download_result.json` in the
 *     chosen folder, and the screen must report the same counts the file does. A screen that says
 *     3/3 over a folder holding two files is worse than no screen.
 *   - A take that is still rendering must be *waited for* (engine C5) — the mock finishes it
 *     mid-run, which is the only way to exercise that loop in a second rather than in 20 minutes.
 *   - Stop must leave a result file. A run the user cancelled still has to answer "what did I get".
 *   - While a run is in flight, every control that could change what it is doing is locked (C20's
 *     belt to the storage lock's braces), and the job is in storage so 4.3 can offer a resume.
 *
 * `&fast=1` is main.mjs's E2E clock compression — see the note there. It only shortens waits; it
 * changes no decision, no route and no count.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

const LAKESIDE = 'Lakeside Nocturne';
const RESULT_FILE = '_download_result.json';

/** The mocked suno.com must be open BEFORE the app connects — see the note in select.e2e.mjs. */
async function openSuno(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
}

/** Open the app with the clock compressed, pick the Lakeside workspace, wait for its clips. */
async function openAppOnLakeside(h) {
  const app = await h.context.newPage();
  await app.goto(`${h.appUrl}&fast=1`);
  await app.waitForSelector('#workspaces li', { timeout: 60000 });
  await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
  await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
  return app;
}

const opfsNames = (app) => app.evaluate(async () => {
  // Every run writes into its workspace's own folder inside the one picked (1.0.1).
  let dir;
  try {
    dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Lakeside Nocturne');
  } catch {
    return [];
  }
  const names = [];
  for await (const name of dir.keys()) names.push(name);
  return names.sort();
});

const opfsJson = (app, name) => app.evaluate(async (n) => {
  const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Lakeside Nocturne');
  const file = await (await dir.getFileHandle(n)).getFile();
  return JSON.parse(await file.text());
}, name);

const resultTexts = (app) => app.evaluate(
  () => [...document.querySelectorAll('#clip-rows .result-text')].map((el) => el.textContent.trim()));

/** The app page can read its own extension storage, which is where the resumable job lives. */
const storage = (app) => app.evaluate(() => chrome.storage.local.get(['job', 'activeJob']));

const waitForOutcome = (app, ms = 120000) =>
  app.waitForSelector('#outcome:not([hidden])', { timeout: ms });

test('E-5: preview plans the whole batch and writes nothing at all', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openAppOnLakeside(h);

    // All four, including the take that is still rendering: a preview is a plan, and the plan is
    // what the user is checking the filenames in.
    await app.click('#sel-all');
    await app.click('#preview');
    // The report is a modal dialog: it is the one moment to read the plan before spending anything.
    await app.waitForSelector('#preview-dialog[open]', { timeout: 120000 });
    assert.equal(await app.textContent('#pv-title'), '4 takes would be exported');
    assert.equal(await app.textContent('#pv-takes'), '4');
    assert.match(await app.textContent('#pv-folder'), /OPFS/);
    const files = await app.evaluate(() => [...document.querySelectorAll('#pv-files .f')].map((el) => el.textContent));
    assert.equal(files.length, 4);
    assert.ok(files.includes(`${LAKESIDE} - Night Air_a.wav`), JSON.stringify(files));
    // The take still rendering is said, with what will happen to it.
    assert.match(await app.textContent('#pv-notes'), /still rendering/);
    assert.match(await app.textContent('#pv-route'), /Studio/);

    // The whole point: a preview costs nothing and leaves nothing — not even the result file.
    assert.deepEqual(await opfsNames(app), []);
    // …and it is not a run: the run panel never opened.
    assert.equal(await app.isVisible('#progress'), false);

    // Esc does not dismiss it; only "Got it" does.
    await app.keyboard.press('Escape');
    assert.equal(await app.evaluate(() => document.getElementById('preview-dialog').open), true, 'Esc keeps it open');
    assert.equal(await app.evaluate(() => document.activeElement && document.activeElement.id), 'pv-ok', 'focus starts on Got it');
    await app.click('#pv-ok');
    assert.equal(await app.evaluate(() => document.getElementById('preview-dialog').open), false);
  } finally {
    await h.close();
  }
});

test('E-5: "Start export" in the preview dialog starts the real run with the same selection', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openAppOnLakeside(h);
    await app.click('#preview');
    await app.waitForSelector('#preview-dialog[open]', { timeout: 120000 });
    assert.equal(await app.textContent('#pv-takes'), '3');
    assert.equal(await app.isEnabled('#pv-start'), true);
    await app.click('#pv-start');
    assert.equal(await app.evaluate(() => document.getElementById('preview-dialog').open), false);
    await waitForOutcome(app);
    assert.equal(await app.textContent('#prog-count'), '3/3 exported');
  } finally {
    await h.close();
  }
});

test('E-5: a real export lands wav + sidecar + result file, and the screen reports what the file says', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openAppOnLakeside(h);

    // The default selection is exactly the finished takes, so nothing here waits on a render.
    await app.click('#start');
    await waitForOutcome(app);

    assert.equal(await app.textContent('#prog-count'), '3/3 exported');
    assert.equal(await app.evaluate(() => document.getElementById('prog-fill').style.width), '100%');
    // The still-rendering take was never selected, so it has no verdict at all — an empty cell,
    // not "Waiting", which would claim the run is going to get to it.
    assert.deepEqual(await resultTexts(app), ['Saved', 'Saved', '', 'Saved']);

    // Bytes and allowance are the two numbers that say what this cost; "—" for either means the
    // user is being told nothing while being charged something.
    assert.match(await app.textContent('#stat-bytes .v'), /MB/);
    assert.equal(await app.textContent('#stat-route .v'), 'Studio');
    assert.equal(await app.textContent('#stat-allow .v'), '3/60 → 3/60');

    const names = await opfsNames(app);
    assert.equal(names.filter((n) => n.endsWith('.wav')).length, 3);
    assert.equal(names.filter((n) => n.endsWith('.json') && n !== RESULT_FILE).length, 3);
    // The human-readable note beside each take, in the page's language (English here).
    assert.equal(names.filter((n) => n.endsWith('.txt')).length, 3);
    const note = await app.evaluate(async () => {
      const dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Lakeside Nocturne');
      return (await (await dir.getFileHandle('Lakeside Nocturne - Night Air_a.txt')).getFile()).text();
    });
    assert.match(note, /^Night Air\nExported by WAV Exporter for Suno /);
    assert.match(note, /== Files ==\nLakeside Nocturne - Night Air_a\.wav/);
    // …and the folder the user picked holds the project folder, nothing loose beside it.
    const top = await app.evaluate(async () => {
      const out = [];
      for await (const [name, h] of (await navigator.storage.getDirectory()).entries()) out.push(`${h.kind}:${name}`);
      return out.sort();
    });
    assert.deepEqual(top, ['directory:Lakeside Nocturne']);
    assert.ok(names.includes(RESULT_FILE), `no result file among ${JSON.stringify(names)}`);
    assert.ok(names.includes(`${LAKESIDE} - Night Air_a.wav`), JSON.stringify(names));

    const result = await opfsJson(app, RESULT_FILE);
    assert.equal(result.ok, 3);
    // The run's own universe is the takes that were ticked — the still-rendering one was not,
    // so it is absent from the result file rather than recorded there as a failure.
    assert.equal(result.failed, 0);
    assert.equal(result.selected, 3);
    assert.equal(result.wavRoute, 'studio');
    assert.match(await app.textContent('#outcome-file'), new RegExp(RESULT_FILE));

    // A clean finish stays a one-line strip with its sentence; once it is over it can be closed,
    // and Esc inside the panel does the same.
    assert.equal(await app.getAttribute('#progress', 'data-view'), 'strip');
    assert.equal(await app.isVisible('#outcome-line'), true);
    assert.equal(await app.isVisible('#progress-close'), true);
    await app.click('#progress-toggle');
    assert.equal(await app.getAttribute('#progress', 'data-view'), 'open');
    assert.equal(await app.getAttribute('#progress-toggle', 'aria-expanded'), 'true');
    await app.focus('#progress-toggle');
    await app.keyboard.press('Escape');
    assert.equal(await app.isVisible('#progress'), false);

    // Task 4.3 offers the resume; 4.2 only has to leave it behind — and hand the lock back.
    const after = await storage(app);
    assert.equal(after.job.phase, 'done');
    assert.equal(after.activeJob, undefined, 'the single-run lock must be released when the run ends');

    // Outside the tab (attention.mjs): the toolbar badge and the tab title carry the verdict, and
    // one notification says so if this tab was not the one in front — never when it was.
    assert.equal(await app.evaluate(() => chrome.action.getBadgeText({})), '✓');
    assert.equal(await app.title(), '✓ Done · WAV Exporter for Suno');
    const seen = await app.evaluate(async () => ({
      watched: document.visibilityState === 'visible' && document.hasFocus(),
      ids: Object.keys(await chrome.notifications.getAll()),
    }));
    assert.deepEqual(seen.ids, seen.watched ? [] : [`wav-export-${after.job.jobId}`], JSON.stringify(seen));
  } finally {
    await h.close();
  }
});

test('a run that ends while the user is on another tab says so in one notification, and the badge carries the verdict', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openAppOnLakeside(h);

    // The user goes elsewhere while it runs. Playwright emulates focus for every page, so a
    // second tab cannot take it away; this is the predicate main.mjs asks, answered "not here".
    // Everything after it is real: chrome.notifications and chrome.action, in a real Chrome.
    await app.evaluate(() => { document.hasFocus = () => false; });
    await app.click('#start');
    await waitForOutcome(app);

    const seen = await app.evaluate(async () => ({
      watched: document.visibilityState === 'visible' && document.hasFocus(),
      notes: await chrome.notifications.getAll(),
      badge: await chrome.action.getBadgeText({}),
    }));
    const { job } = await storage(app);
    assert.equal(seen.watched, false, 'the test must really have left the tab');
    assert.deepEqual(Object.keys(seen.notes), [`wav-export-${job.jobId}`], 'exactly one notification, and it is ours');
    assert.equal(seen.badge, '✓');
    assert.equal(await app.title(), '✓ Done · WAV Exporter for Suno');
  } finally {
    await h.close();
  }
});

test('a header that lost its first billing read shows the run’s own reading once the run ends', async () => {
  // Found on a live run (2026-12-03): the boot's billing read was lost and the header said "—"
  // for route and allowance through two whole exports, although every run read billing itself
  // twice. On the counted route the same gap means a header still showing the allowance from
  // before the run. The run's last reading is the freshest the page has, so the header takes it.
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', billingBehaviour: (n) => (n === 1 ? { __http: 500 } : null),
    });
    await openSuno(h);
    const app = await openAppOnLakeside(h);
    assert.equal((await app.textContent('#route .v')).trim(), '—', 'the staged failure must really have landed');
    await app.click('#start');
    await waitForOutcome(app);
    assert.equal((await app.textContent('#route .v')).trim(), 'Studio · uncounted');
    assert.match(await app.textContent('#allowance .v'), /^3\/60/);
  } finally {
    await h.close();
  }
});

test('exporting the same workspace again downloads nothing, and the screen does not claim it did', async () => {
  // Found on a live run (2026-12-03): the second export of a 19-take workspace found every take
  // already saved, transferred 0 bytes, and still said "Downloaded 555.3 MB" — the size of what
  // was already on disk. The same sum fed the speed, so a resume would have shown a speed no
  // connection has. Only bytes this run moved count.
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openAppOnLakeside(h);
    await app.click('#start');
    await waitForOutcome(app);
    assert.match(await app.textContent('#stat-bytes .v'), /MB/);

    const wavGets = () => mock.requests.filter((r) => r.path.startsWith('/wav/')).length;
    const before = wavGets();
    await app.click('#progress-close');
    await app.click('#start');
    await waitForOutcome(app);
    assert.equal(wavGets(), before, 'nothing is fetched twice');
    assert.deepEqual(await resultTexts(app), ['Already saved', 'Already saved', '', 'Already saved']);
    assert.equal(await app.textContent('#stat-bytes .v'), '0 kB');
    assert.equal(await app.textContent('#stat-speed .v'), '—');
  } finally {
    await h.close();
  }
});

test('E-5: a take that is still rendering is waited for rather than silently skipped', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    // The app lists the workspace once and the engine lists it once; from the third listing on,
    // the mock reports the streaming take as finished — so the run only reaches 4/4 by waiting.
    const mock = await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', completeAfterListCalls: 2,
    });
    await openSuno(h);
    const app = await openAppOnLakeside(h);

    await app.click('#sel-all');
    await app.click('#start');
    await waitForOutcome(app);

    assert.equal(await app.textContent('#prog-count'), '4/4 exported');
    assert.deepEqual(await resultTexts(app), ['Saved', 'Saved', 'Saved', 'Saved']);

    const listCalls = mock.requests.filter((r) => /^\/api\/project\/[^/]+$/.test(r.path) && r.query.page === '1');
    assert.ok(listCalls.length >= 3, `the render wait must re-list; saw ${listCalls.length} listing(s)`);

    const names = await opfsNames(app);
    assert.equal(names.filter((n) => n.endsWith('.wav')).length, 4);
    assert.equal((await opfsJson(app, RESULT_FILE)).ok, 4);
  } finally {
    await h.close();
  }
});

test('E-5: stopping a run still writes a result file, and no take is reported as finished', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    // Every poll answers "processing", so the run parks in `downloading` until the test moves it.
    const mock = await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', studioBehaviour: () => ({ ok: true, status: 'processing' }),
    });
    await openSuno(h);
    const app = await openAppOnLakeside(h);

    await app.click('#start');
    await app.waitForFunction(
      () => document.querySelector('#prog-phase .text').textContent === 'Downloading',
      null, { timeout: 60000 });
    // A live run stays in sight: it opens as a strip and cannot be closed until it is over.
    assert.equal(await app.getAttribute('#progress', 'data-view'), 'strip');
    assert.equal(await app.isVisible('#progress-close'), false);

    await app.click('#stop');
    // Let the WAVs become available now: the engine asks for a signed URL before it looks at the
    // cancel again, and this is what proves the cancel wins over an URL that has just arrived.
    mock.setStudioBehaviour('ready-after:1');
    await waitForOutcome(app);

    assert.match(await app.textContent('#outcome-line'), /stopped/i);
    assert.equal(await app.textContent('#prog-phase .text'), 'Stopped');

    // Nothing may be reported as saved, and the result file must exist anyway — a cancelled run
    // still has to answer "what did I get".
    assert.deepEqual(await opfsNames(app), [RESULT_FILE]);
    const result = await opfsJson(app, RESULT_FILE);
    assert.equal(result.ok, 0);
    assert.ok(result.clips.every((c) => c.ok === false), JSON.stringify(result.clips));
  } finally {
    await h.close();
  }
});

test('E-5: while a run is in flight, every control that could change what it is doing is locked', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', studioBehaviour: () => ({ ok: true, status: 'processing' }),
    });
    await openSuno(h);
    const app = await openAppOnLakeside(h);

    await app.click('#start');
    await app.waitForFunction(
      () => document.querySelector('#prog-phase .text').textContent === 'Downloading',
      null, { timeout: 60000 });

    const locked = await app.evaluate(() => ({
      workspaces: document.getElementById('ws-panel').classList.contains('locked'),
      search: document.getElementById('ws-search').disabled,
      only: document.getElementById('only').disabled,
      selAll: document.getElementById('sel-all').disabled,
      ticks: [...document.querySelectorAll('#clip-rows input[type=checkbox]')].every((c) => c.disabled),
      pickDir: document.getElementById('pick-dir').disabled,
      changeDir: document.getElementById('change-dir').disabled,
      wait: document.getElementById('wait').disabled,
      waitMin: document.getElementById('wait-min').disabled,
      preview: document.getElementById('preview').disabled,
      start: document.getElementById('start').disabled,
      stop: !document.getElementById('stop').hidden,
    }));
    for (const [what, on] of Object.entries(locked)) {
      assert.equal(on, true, `${what} must be locked while a run is in flight`);
    }

    // ...and unlocked again once it is over, or the screen is dead after one export.
    await app.click('#stop');
    mock.setStudioBehaviour('ready-after:1');
    await waitForOutcome(app);
    assert.equal(await app.evaluate(() => document.getElementById('ws-search').disabled), false);
    assert.equal(await app.evaluate(() => document.getElementById('stop').hidden), true);
  } finally {
    await h.close();
  }
});

test('E-5: the running job is in storage under the single-run lock, so 4.3 can offer a resume', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', studioBehaviour: () => ({ ok: true, status: 'processing' }),
    });
    await openSuno(h);
    const app = await openAppOnLakeside(h);

    await app.click('#start');
    await app.waitForFunction(
      () => document.querySelector('#prog-phase .text').textContent === 'Downloading',
      null, { timeout: 60000 });

    const during = await storage(app);
    assert.ok(during.job, 'the job must be persisted while it runs');
    assert.notEqual(during.job.phase, 'idle');
    assert.equal(during.job.workspace.name, LAKESIDE);
    assert.equal(during.activeJob.jobId, during.job.jobId, 'the lock must name the running job');

    await app.click('#stop');
    mock.setStudioBehaviour('ready-after:1');
    await waitForOutcome(app);

    const after = await storage(app);
    assert.equal(after.job.phase, 'stopped');
    assert.equal(after.activeJob, undefined);
  } finally {
    await h.close();
  }
});

/**
 * The narrow layout and a running export are each fine on their own — which is exactly why this
 * intersection needs its own guard. `#progress` is hidden until Start, so a narrow
 * `grid-template-areas` that forgets its `prog` area looks correct in every screenshot taken
 * before a run and only collapses once the panel appears: the forgotten area gets an implicit
 * column, and the three real panels are squeezed into a sliver beside it. Nothing throws, no
 * count is wrong, and the bug is invisible to every other test in this file.
 */
test('E-5: at narrow width, starting a run must not squeeze the panels into a sliver', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);

    const app = await h.context.newPage();
    await app.setViewportSize({ width: 800, height: 1000 });
    await app.goto(`${h.appUrl}&fast=1`);
    await app.waitForSelector('#workspaces li', { timeout: 60000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });

    // The default selection is the finished takes, so the run completes without waiting.
    await app.click('#start');
    await waitForOutcome(app);

    // The take sheet is the panel the user reads filenames in; at 800px it must still have most
    // of the width, not a column left over after an implicit one.
    const width = await app.evaluate(
      () => document.getElementById('clips-panel').getBoundingClientRect().width);
    assert.ok(width > 400, `#clips-panel collapsed to ${Math.round(width)}px at an 800px viewport`);

    // And the stack must not have pushed the page sideways to make room for it.
    const overflow = await app.evaluate(() => ({
      scroll: document.documentElement.scrollWidth,
      client: document.documentElement.clientWidth,
    }));
    assert.ok(overflow.scroll <= overflow.client,
      `the page scrolls sideways: ${overflow.scroll} > ${overflow.client}`);
  } finally {
    await h.close();
  }
});
