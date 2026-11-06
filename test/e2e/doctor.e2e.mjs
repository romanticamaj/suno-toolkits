/**
 * E-2. The Doctor panel is how every open question in the plan gets a real answer from a real
 * Suno session instead of a guess — §3.2 D3 (does suno.com's CSP let the ISOLATED world reach
 * studio-api?), §3.3 D5 (is the output directory usable?), §6 D7 (which host served the WAV).
 * That makes it a diagnostic, so the thing worth pinning in E2E is not that it is pretty but
 * that it tells the truth in each of the three states the user can actually be in.
 *
 * Case 1 is the happy path, and it doubles as the §0 principle-3 guard: a diagnostic that helpfully
 * prints the session token is exactly the leak the whole design is built to avoid, so D2's detail is
 * asserted NOT to contain it.
 *
 * Case 2 is signed out. The distinction that matters there is "sign in" versus "Suno is down": a
 * Doctor that reports a generic failure for a signed-out session sends the user debugging the
 * wrong thing.
 *
 * Case 3 pins D6, which is the one probe whose answer comes from the manifest rather than the
 * network — if the S3 host permission is ever dropped, downloads break with no other symptom
 * until a job is already running.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

/**
 * Open the mocked suno.com BEFORE the app connects.
 *
 * Measured in Task 2.2: a tab opened by chrome.tabs.create navigates before Playwright attaches
 * to it, so context.route never sees it and the tab loads the REAL suno.com. Pre-opening the tab
 * is the only way the mock stays in charge, and SunoClient then finds it with tabs.query.
 */
async function openSuno(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
}

/**
 * Click Run doctor and wait for the run to finish (the summary is written last).
 *
 * Task 4.1 folded the panel into a collapsed <details>: it is a diagnostic, not the job. Opening
 * it here rather than asserting it is already open is deliberate — the default must stay closed,
 * and E-4 pins that.
 */
async function runDoctor(app) {
  await app.evaluate(() => { document.getElementById('doctor').open = true; });
  await app.click('#doctor-run');
  await app.waitForFunction(() => {
    const el = document.getElementById('doctor-summary');
    return !!el && el.textContent.trim().length > 0;
  }, null, { timeout: 60000 });
}

/** @returns {Promise<Record<string, {status: string, detail: string}>>} keyed by probe id. */
function readRows(app) {
  return app.evaluate(() => Object.fromEntries(
    [...document.querySelectorAll('#doctor-results tr[data-probe]')].map(tr => [
      tr.dataset.probe,
      {
        status: tr.querySelector('.status').textContent.trim(),
        detail: tr.querySelector('.detail').textContent.trim(),
      },
    ])));
}

test('E-2: with a signed-in suno.com every probe passes, and D2 reports the token without revealing it', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, { fixturesDir });
    await openSuno(h);

    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    await runDoctor(app);

    const rows = await readRows(app);
    for (const id of ['suno-tab', 'token', 'billing', 'workspaces', 'output-dir', 's3-permission']) {
      assert.equal(rows[id].status, '✓', `${id}: ${rows[id].detail}`);
    }
    // D7 is filled in by a download job (Task 3.4); until then it must read as "not applicable",
    // never as a pass — a green row for something that was never checked is worse than no row.
    assert.equal(rows['wav-host'].status, '–');

    // §0 principle 3. The panel may prove it HAS a token: six characters and a length, no more.
    const token = mock.lastToken();
    assert.ok(!rows.token.detail.includes(token), `D2 leaked the token: ${rows.token.detail}`);
    assert.ok(!rows.token.detail.includes(token.slice(0, 7)), `D2 shows too much: ${rows.token.detail}`);
    assert.equal(rows.token.detail, `${token.length} chars, ${token.slice(0, 6)}…`);

    // D3 doubles as the CSP answer (§3.2): a reply that parses into billingShape means the
    // ISOLATED-world fetch went out and came back.
    assert.match(rows.billing.detail, /route=studio/);
    assert.match(rows.billing.detail, /3\/60/); // fixtures/suno-api/billing.json

    assert.match(rows.workspaces.detail, /3/); // three projects, num_total_results 3
    assert.match(rows['output-dir'].detail, /OPFS/);

    // Task 4.1 replaced the developer-facing `allOk: true` with a sentence from strings.mjs; what
    // is pinned is the verdict, not the wording of the two halves being interchangeable.
    assert.match(await app.textContent('#doctor-summary'), /passed/i);
  } finally {
    await h.close();
  }
});

test('E-2: signed out, D2 says to sign in and the API probes report 401 rather than a generic failure', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, loggedIn: false });
    await openSuno(h);

    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    await runDoctor(app);

    const rows = await readRows(app);
    // The bridge is a content script, so it is there whether or not anyone is signed in. D1 must
    // stay green, or the user is told to reload a tab that is working fine.
    assert.equal(rows['suno-tab'].status, '✓', rows['suno-tab'].detail);

    assert.equal(rows.token.status, '✗');
    assert.match(rows.token.detail, /Sign in/i);

    assert.equal(rows.billing.status, '✗');
    assert.match(rows.billing.detail, /401/);
    assert.match(rows.billing.detail, /no-token/);

    assert.equal(rows.workspaces.status, '✗');

    assert.match(await app.textContent('#doctor-summary'), /failed/i);

    // The look for a token opened a tab of our own; finding nothing has to close it again.
    const sunoPages = h.context.pages().filter(p => p.url().startsWith('https://suno.com'));
    assert.equal(sunoPages.length, 1);
  } finally {
    await h.close();
  }
});

test('E-2: D6 names the S3 origin it found in the manifest, so a dropped host permission is visible before a job runs', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    await openSuno(h);

    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    await runDoctor(app);

    const rows = await readRows(app);
    assert.equal(rows['s3-permission'].status, '✓', rows['s3-permission'].detail);
    assert.match(rows['s3-permission'].detail, /s3/);
  } finally {
    await h.close();
  }
});
