/**
 * E-7. What happens when the thing everything depends on — one suno.com tab with a live
 * session — goes away, comes back, or was never there.
 *
 * This is the failure mode the extension cannot avoid, only handle well. The bridge lives in a
 * tab the user owns: they can close it, Chrome's Memory Saver can discard it, and the session can
 * expire inside it while a 60-clip export is half done. Each of those is invisible
 * from the app page until a call fails, and each used to end the run in a way that cost the user
 * something real:
 *
 *   - A lost tab arrived as a per-clip error, so the pool retried three times against a dead port
 *     and then marked every remaining take `failed`. That is a verdict the user believes, and a
 *     resume never revisits it — the takes are gone until they work out which ones by hand.
 *   - A run that ends `failed` is not offered back at all (4.3's banner ignores that phase), so
 *     the only route forward was to re-tick the workspace and re-download what was already on
 *     disk, out of a monthly allowance.
 *   - An expired token (they live an hour) looked exactly like being signed out, on a session that
 *     was in fact perfectly valid.
 *
 * So all three are asserted from the screen: signing in elsewhere and coming back must lead into
 * the app, losing the tab mid-run must end `stopped` with a result file and an offer to resume,
 * and a single 401 must be survivable without the user noticing at all.
 *
 * `&fast=1` is main.mjs's E2E clock compression — it shortens waits and changes no decision.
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

const openApp = async (h) => {
  const app = await h.context.newPage();
  await app.goto(`${h.appUrl}&fast=1`);
  return app;
};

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

// ───────────────────────────────────────────── (a) signed out, then signed in elsewhere

test('E-7: a signed-out session shows the sign-in screen, and "check again" lets the user back in without a reload', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip', loggedIn: false });
    const suno = await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#signin:not([hidden])', { timeout: 60000 });
    // Nothing that could spend a download may be reachable from here — the browser half of the
    // page is not merely empty, it is not on screen at all.
    assert.equal(await app.evaluate(() => document.getElementById('browser').hidden), true);
    assert.equal(await app.isVisible('#start'), false);
    assert.equal(await app.textContent('#session .text'), 'Not signed in');

    // The user signs in on the other tab. Nothing tells this page about it: that is the point.
    mock.setLoggedIn(true);
    await suno.reload();
    await suno.waitForLoadState('load');

    await app.click('#signin-recheck');
    await app.waitForSelector('#workspaces li', { timeout: 60000 });
    assert.equal(await app.evaluate(() => document.getElementById('signin').hidden), true);
    assert.equal(await app.textContent('#session .text'), 'Signed in');
  } finally {
    await h.close();
  }
});

// ───────────────────────────────────────────── (b) the tab goes away mid-export

test('E-7 / M-5: closing the suno.com tab mid-export stops the run, writes the result, and offers a resume', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    // Every take stays `processing` for fifty polls, which under &fast=1 is a couple of seconds of
    // steady bridge traffic — long enough to pull the tab out from under a run that is genuinely
    // in flight rather than one that has already finished.
    const mock = await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', studioBehaviour: 'ready-after:50',
    });
    const suno = await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#workspaces li', { timeout: 60000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    await app.click('#start');
    // Wait for the pool to be actually transferring before taking the tab away.
    await app.waitForFunction(
      () => document.querySelector('#prog-phase .text')?.textContent === 'Downloading',
      null, { timeout: 60000 });

    // A take a pool worker has picked up says so. Before the engine announced each attempt, every
    // pending row read "Queued" for the whole run, which is what a stalled pool looks like too.
    await app.waitForFunction(
      () => [...document.querySelectorAll('#clip-rows .result-text')]
        .some((el) => el.textContent.trim() === 'Downloading'),
      null, { timeout: 60000 });

    // A tab the extension re-opens would load the mock and sign straight back in, which is not
    // what M-5 is about; signing the account out first makes "the bridge is gone" the only
    // outcome, whichever way the client discovers it.
    mock.setLoggedIn(false);
    await suno.close();

    // 30 s is the promise in the test plan: the user must be told inside half a minute, not at
    // the end of the four-minute URL wait each worker was sitting in.
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 30000 });

    const line = await app.textContent('#outcome-line');
    assert.match(line, /(suno\.com tab was lost|session ended)/, line);
    assert.match(line, /press Resume/, 'the summary has to say what to do next');
    assert.equal(await app.textContent('#prog-phase .text'), 'Stopped');

    // "What did I get" has to be answerable from the folder, not only from the screen.
    assert.ok((await opfsNames(app)).includes(RESULT_FILE), 'a stopped run still writes its result file');

    // And the run has to be resumable — which is exactly what a `failed` phase would have denied.
    await app.waitForSelector('#resume:not([hidden])', { timeout: 30000 });
    assert.match(await app.textContent('#resume-line'), new RegExp(LAKESIDE));
    const stored = await app.evaluate(() => chrome.storage.local.get('job'));
    assert.equal(stored.job.phase, 'stopped');
  } finally {
    await h.close();
  }
});

// ───────────────────────────────────────────── (c) a token that expired mid-run

test('E-7 / I-17: one 401 is an expired token, not a signed-out session — the export finishes anyway', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    // Read 1 is the page's own billing read at boot; read 2 is the engine's, and that is the one
    // staged to fail. The client's single retry is what carries it — if it did not, this run would
    // end on the sign-in instruction.
    await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', billingBehaviour: (n) => (n === 2 ? { __http: 401 } : null),
    });
    await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#workspaces li', { timeout: 60000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    await app.click('#start');
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 120000 });

    assert.equal(await app.textContent('#prog-count'), '3/3 exported');
    assert.match(await app.textContent('#outcome-line'), /Done/);
    assert.equal((await opfsNames(app)).filter((n) => n.endsWith('.wav')).length, 3);
  } finally {
    await h.close();
  }
});

// ───────────────────────────────────────────── (d) Resume pressed before the tab is back

test('E-7 / 5.1: a resume pressed with no live suno.com tab fails visibly and keeps the offer, then works once the tab is back', async () => {
  // Two bugs met here, and together they cost the user the whole export.
  //
  //   - The banner was taken down at the START of resumeRun, so a resume that could not list the
  //     workspace removed the only route back to the unfinished job. The user was left with a page
  //     that said nothing, and no way to reach the job again short of reloading.
  //   - The client held the port to the tab that had just died — and, after signing back in on a
  //     NEW tab, still asked the old one, which answered 401 forever. So the second press failed
  //     the same way as the first, and the export was unrecoverable without restarting the browser.
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', studioBehaviour: 'ready-after:50',
    });
    let suno = await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#workspaces li', { timeout: 60000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    await app.click('#start');
    await app.waitForFunction(
      () => document.querySelector('#prog-phase .text')?.textContent === 'Downloading',
      null, { timeout: 60000 });

    // Signed out first so a tab the client re-opens by itself cannot quietly sign back in: what
    // is being tested is the press that happens BEFORE the user has fixed anything.
    mock.setLoggedIn(false);
    await suno.close();
    await app.waitForSelector('#resume:not([hidden])', { timeout: 30000 });

    // The impatient press. It must fail, it must say so, and the offer must survive it.
    await app.click('#resume-go');
    await app.waitForFunction(
      () => !document.getElementById('clips-note').hidden
        && /Could not list the clips/.test(document.getElementById('clips-note').textContent),
      null, { timeout: 60000 });
    assert.equal(await app.evaluate(() => document.getElementById('resume').hidden), false,
      'the banner is spent when a run starts, not when the button is pressed');
    assert.equal(await app.evaluate(() => document.getElementById('progress').hidden), false);

    // Now the user actually fixes it: signs in, opens suno.com again.
    mock.setLoggedIn(true);
    mock.setStudioBehaviour('ready-after:1');
    suno = await openSuno(h);

    await app.click('#resume-go');
    // NOT `#outcome:not([hidden])`: the stopped run's summary is still on screen, so that selector
    // matches the previous report immediately and asserts nothing about this one.
    await app.waitForFunction(
      () => document.getElementById('outcome').hidden === false
        && /Done/.test(document.getElementById('outcome-line').textContent),
      null, { timeout: 120000 });
    assert.match(await app.textContent('#outcome-line'), /Done — 3 of 3 exported/);
    assert.equal((await opfsNames(app)).filter((n) => n.endsWith('.wav')).length, 3);
  } finally {
    await h.close();
  }
});

test('E-7: after an extension reload a leftover suno.com tab costs nothing on chrome://extensions', async () => {
  // The old tab's content script is orphaned by the reload, so every probe of it fails to connect.
  // The app recovers through a tab of its own; what this pins is that doing so is not reported to
  // the user as an extension error. developerPrivate is what chrome://extensions itself reads.
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const manager = await h.context.newPage();
    await manager.goto('chrome://extensions/');
    await manager.evaluate(() => new Promise((r) => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, r)));
    await openSuno(h);

    await manager.evaluate((id) => new Promise((r) => chrome.developerPrivate.reload(id, { failQuietly: true }, r)), h.extensionId);
    await manager.waitForTimeout(1500);

    const app = await openApp(h);
    await app.waitForSelector('#workspaces li', { timeout: 60000 });

    const info = await manager.evaluate((id) => new Promise((r) => chrome.developerPrivate.getExtensionInfo(id, r)), h.extensionId);
    assert.deepEqual(info.runtimeErrors.map((e) => e.message), []);
  } finally {
    await h.close();
  }
});
