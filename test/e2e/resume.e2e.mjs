/**
 * E-6, plus M-1/M-13's browser half. Four promises the app page makes before a single byte moves,
 * and every one of them fails quietly:
 *
 *   - RESUME. 4.2 leaves a half-finished job in storage after a crash or a closed tab. If the next
 *     open does not offer it, the user's only route back is to re-tick the workspace by hand and
 *     re-download what is already on disk — the download allowance is monthly and finite, so a
 *     forgotten resume costs real money. The banner must also say how far it got: "resume" with no
 *     number is a button the user cannot decide about.
 *   - DISCARD. The other half of the same offer. A banner that cannot be dismissed is a banner the
 *     user learns to look past, and the stale row would outlive every later run.
 *   - CONSENT (站長決策 §0 principle 3). The first open must say what this reads, where it writes
 *     and what it never sends — *before* the page can be used, and exactly once. A dialog that
 *     re-appears every load is one the user clicks through blind; one that never appears at all
 *     means the promise was made only in a policy document nobody opened.
 *   - LANGUAGE and THEME. Both are read back from storage on the next open. A switch that works
 *     until reload is indistinguishable from one that does not work at all.
 *
 * `&fast=1` is main.mjs's E2E clock compression (see the note there): it shortens waits and
 * changes no decision.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';
import { newJob, reduce } from '../../extension/src/core/job.mjs';
import { planFiles } from '../../extension/src/core/download-core.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

const LAKESIDE = 'Lakeside Nocturne';
const LAKESIDE_ID = '4c3e1b82-2d5f-4b9c-9c30-8b2e3f4a5c62';
const DARK_BG = 'rgb(17, 18, 20)';
const LIGHT_BG = 'rgb(244, 245, 246)';

/** The mocked suno.com must be open BEFORE the app connects — see the note in select.e2e.mjs. */
async function openSuno(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
}

/**
 * The job 4.2 would have left behind: the whole Lakeside workspace planned, one take saved, the
 * phase still `downloading`. Built with the real newJob/reduce rather than hand-written JSON so a
 * schema change breaks this test instead of silently producing a row loadJob throws away.
 */
function seededJob() {
  const fixture = JSON.parse(fs.readFileSync(path.join(fixturesDir, 'project.page1.json'), 'utf8'));
  const clips = fixture.project_clips.map((pc) => pc.clip).filter(Boolean);
  const { plan } = planFiles(clips, LAKESIDE, { maxFileChars: 180 });
  let job = newJob({
    workspace: { id: LAKESIDE_ID, name: LAKESIDE },
    outDirName: 'OPFS',
    options: { onlyIds: plan.map((p) => p.id) },
    version: '0.0.0',
    now: Date.now(),
    id: 'seeded-e6-job',
  });
  job = reduce(job, { type: 'plan', plan });
  job = reduce(job, { type: 'clip', id: plan[0].id, patch: { status: 'ok', size: 1024, attempts: 1 } });
  job = reduce(job, { type: 'phase', phase: 'downloading' });
  return job;
}

/**
 * Every run writes into its workspace's own folder inside the one picked (1.0.1). `folder: null`
 * reads the picked folder itself — where a job from before project folders keeps writing.
 */
const opfsNames = (app, folder = LAKESIDE) => app.evaluate(async (f) => {
  let dir = await navigator.storage.getDirectory();
  if (f) {
    try {
      dir = await dir.getDirectoryHandle(f);
    } catch {
      return [];
    }
  }
  const names = [];
  for await (const [name, h] of dir.entries()) if (h.kind === 'file') names.push(name);
  return names.sort();
}, folder);

const storage = (app) => app.evaluate(() => chrome.storage.local.get(['job', 'ui']));

/** Open the app with the clock compressed and wait for the workspace shelf. */
async function openApp(h, extra = '') {
  const app = await h.context.newPage();
  await app.goto(`${h.appUrl}&fast=1${extra}`);
  return app;
}

test('E-6: a job started with a project folder resumes into that same folder', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip', completeAfterListCalls: 2 });
    await h.serviceWorker.evaluate((job) => chrome.storage.local.set({ job }), { ...seededJob(), folder: LAKESIDE });
    await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#resume:not([hidden])', { timeout: 120000 });
    await app.click('#resume-go');
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 120000 });

    assert.equal(await app.textContent('#prog-count'), '4/4 exported');
    assert.equal((await opfsNames(app)).filter((n) => n.endsWith('.wav')).length, 4);
    assert.deepEqual((await opfsNames(app, null)), [], 'nothing loose in the picked folder');
  } finally {
    await h.close();
  }
});

test('E-6: an unfinished job from a previous session is offered back, with how far it got', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip', completeAfterListCalls: 2 });
    await h.serviceWorker.evaluate((job) => chrome.storage.local.set({ job }), seededJob());
    await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#resume:not([hidden])', { timeout: 120000 });
    const line = await app.textContent('#resume-line');
    assert.match(line, new RegExp(LAKESIDE), line);
    // One of four takes was already saved. A resume offer with no count is undecidable.
    assert.match(line, /1\s*\/\s*4/, line);

    await app.click('#resume-go');
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 120000 });

    // The engine re-lists and picks up the three that were still outstanding, including the take
    // the mock only finishes mid-run — so the resumed run has to reach the whole four.
    assert.equal(await app.textContent('#prog-count'), '4/4 exported');
    assert.equal(await app.evaluate(() => document.getElementById('resume').hidden), true);
    // The seeded job predates project folders (it has no `folder`), so it resumes where it began:
    // in the picked folder itself. A new subfolder would hide every take it had already saved
    // from C7's on-disk check, and they would all be downloaded a second time.
    assert.equal((await opfsNames(app, null)).filter((n) => n.endsWith('.wav')).length, 4);
    assert.deepEqual(await opfsNames(app), [], 'no project folder was made for an old job');
  } finally {
    await h.close();
  }
});

test('E-6: discarding the offer removes the stored job, so it is never offered again', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await h.serviceWorker.evaluate((job) => chrome.storage.local.set({ job }), seededJob());
    await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#resume:not([hidden])', { timeout: 120000 });
    await app.click('#resume-drop');
    // waitForSelector would wait for the banner to become *visible*; what is being waited for is
    // the opposite, so the condition is read off the element itself.
    await app.waitForFunction(() => document.getElementById('resume').hidden, null, { timeout: 10000 });

    assert.equal((await storage(app)).job, undefined, 'the discarded job must be gone from storage');
  } finally {
    await h.close();
  }
});

test('M-1: the first open explains what this reads and writes, blocks the page until acknowledged, and never asks twice', async () => {
  const h = await launchWithExtension({ outMode: 'opfs', consent: false });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#consent[open]', { timeout: 120000 });
    // Four facts, per §0 principle 3: what is read, that a suno.com tab opens, what is written
    // where, and that nothing leaves for anywhere but Suno.
    assert.equal(await app.evaluate(() => document.querySelectorAll('#consent-points li').length), 4);

    // A modal <dialog> makes the rest of the document inert — which is the whole mechanism, so it
    // is asserted rather than assumed: nothing outside the dialog can even take focus.
    const focused = await app.evaluate(() => {
      document.getElementById('start').focus();
      return document.activeElement.id;
    });
    assert.notEqual(focused, 'start', 'the page must be inert until the explanation is acknowledged');

    await app.click('#consent-ok');
    await app.waitForFunction(() => !document.getElementById('consent').open, null, { timeout: 10000 });
    // WAITED for, not read once: ui.mjs writes the acknowledgement fire-and-forget (a preference
    // that fails to save must not take the page down), so the dialog closes a tick before the row
    // lands. Reading it immediately is a coin toss, and it lost one in about every ten runs.
    await app.waitForFunction(
      async () => Number(((await chrome.storage.local.get('ui')).ui || {}).consentAt) > 0,
      null, { timeout: 10000 });
    assert.ok((await storage(app)).ui.consentAt > 0);

    // Re-opening must not ask again. Waiting on the workspace shelf proves the page finished
    // booting, so "no dialog" is a real observation rather than a race with a slow load.
    const again = await openApp(h);
    await again.waitForSelector('#workspaces li', { timeout: 120000 });
    assert.equal(await again.evaluate(() => document.getElementById('consent').open), false);
  } finally {
    await h.close();
  }
});

test('M-13: switching to 繁體中文 repaints the live page and survives a reload', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openApp(h);
    await app.waitForSelector('#workspaces li', { timeout: 120000 });

    // English is pinned by the harness rather than inherited from the machine — see its note.
    assert.equal(await app.textContent('#start'), 'Start export');
    assert.equal(await app.evaluate(() => document.documentElement.lang), 'en');

    await app.selectOption('#lang', 'zh_TW');
    await app.waitForFunction(
      () => document.documentElement.lang === 'zh-TW', null, { timeout: 10000 });

    assert.equal(await app.textContent('#start'), '開始匯出');
    assert.equal(await app.textContent('#stop'), '停止');
    assert.equal(await app.textContent('#preview'), '預覽');
    // The title is the tab's own label and is easy to forget, because nothing on the page shows it.
    assert.equal(await app.title(), 'Suno WAV 匯出工具');

    const reopened = await openApp(h);
    await reopened.waitForSelector('#workspaces li', { timeout: 120000 });
    assert.equal(await reopened.textContent('#start'), '開始匯出');
    assert.equal(await reopened.evaluate(() => document.documentElement.lang), 'zh-TW');
  } finally {
    await h.close();
  }
});

test('the theme is dark by default and answers all three choices, remembered across a reload', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    await openSuno(h);
    const app = await openApp(h);
    await app.waitForSelector('#workspaces li', { timeout: 120000 });

    const bg = () => app.evaluate(() => getComputedStyle(document.body).backgroundColor);
    const theme = () => app.evaluate(() => document.documentElement.dataset.theme);

    // Dark is the default REGARDLESS of the OS setting: this is the recording format, and a demo
    // that comes up white on the reviewer's machine is not the product that was designed.
    await app.emulateMedia({ colorScheme: 'light' });
    assert.equal(await theme(), 'dark');
    assert.equal(await bg(), DARK_BG);

    await app.selectOption('#theme', 'light');
    await app.waitForFunction((want) => getComputedStyle(document.body).backgroundColor === want,
      LIGHT_BG, { timeout: 10000 });

    // 'system' is the only setting that may follow the OS, and it must follow it in both directions.
    await app.selectOption('#theme', 'system');
    await app.waitForFunction((want) => getComputedStyle(document.body).backgroundColor === want,
      LIGHT_BG, { timeout: 10000 });
    await app.emulateMedia({ colorScheme: 'dark' });
    await app.waitForFunction((want) => getComputedStyle(document.body).backgroundColor === want,
      DARK_BG, { timeout: 10000 });

    const reopened = await openApp(h);
    await reopened.waitForSelector('#workspaces li', { timeout: 120000 });
    assert.equal(await reopened.evaluate(() => document.documentElement.dataset.theme), 'system');
  } finally {
    await h.close();
  }
});
