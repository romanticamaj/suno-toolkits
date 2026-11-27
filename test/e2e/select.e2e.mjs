/**
 * E-4. The selection screen: the first thing a user actually does with this extension is decide
 * *which takes leave the studio*, and every way that decision can go wrong is silent.
 *
 * What is pinned here, and why each one is worth a browser:
 *   - The status line is read before anything is spent. A route shown as "studio" when the account
 *     has no Studio access would send a 60-clip batch down the COUNTED route and burn a Premier
 *     month with no error anywhere (core/billing.mjs says as much at length).
 *   - Two workspaces named "Camp" exist in the fixtures on purpose. matchWorkspace refuses to guess
 *     between them; the UI's job is to make them *tellable apart*, which is the id prefix.
 *   - The planned filename column is asserted character for character against what core/naming.mjs
 *     produces, because the whole point of sharing that module with the Node runner is that the two
 *     can never name the same clip differently. A UI that renders its own approximation of the name
 *     would look right and ship files the runner would not recognise on a re-run.
 *   - A clip that is still streaming must be visibly not-a-candidate and must NOT arrive pre-ticked.
 *   - Signed out, there must be no empty table to stare at — one instruction and one button.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

const STREAMING_ID = '33333333-3333-4333-8333-333333333333';
const NIGHT_A = '11111111-1111-4111-8111-111111111111';
const NIGHT_B = '22222222-2222-4222-8222-222222222222';
const UNTITLED = '44444444-4444-4444-8444-444444444444';

/**
 * The mocked suno.com must be open BEFORE the app connects — a tab opened by chrome.tabs.create
 * navigates before Playwright attaches to it, so context.route would never see it (measured in
 * Task 2.2, same note as doctor.e2e.mjs).
 */
async function openSuno(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
}

/** Open the app and wait for the workspace listing to land. */
async function openApp(h) {
  const app = await h.context.newPage();
  await app.goto(h.appUrl);
  await app.waitForSelector('#workspaces li', { timeout: 60000 });
  return app;
}

/** @returns {Promise<Array<{id:string,checked:boolean,cls:string,status:string,dur:string,title:string,file:string}>>} */
function readRows(app) {
  return app.evaluate(() => [...document.querySelectorAll('#clip-rows tr')].map((tr) => ({
    id: tr.dataset.id,
    checked: tr.querySelector('input[type=checkbox]').checked,
    cls: tr.className,
    status: tr.querySelector('.status-text').textContent.trim(),
    dur: tr.querySelector('.dur').textContent.trim(),
    title: tr.querySelector('.title').textContent.trim(),
    file: tr.querySelector('.file').textContent.trim(),
  })));
}

test('E-4: signed in, the screen answers "what will this cost and which takes am I taking" before anything is spent', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    await openSuno(h);
    const app = await openApp(h);

    // ── status line. Route and allowance are read from /api/billing/info/ the same way the
    // engine reads them, so a mismatch here means the user is being shown the wrong money.
    assert.match(await app.textContent('#session'), /signed in/i);
    assert.match(await app.textContent('#route'), /studio/i);
    assert.match(await app.textContent('#allowance'), /3\/60/);

    // ── workspaces. Three in the fixture, and the two called "Camp" must be distinguishable.
    const ws = await app.evaluate(() => [...document.querySelectorAll('#workspaces li')].map((li) => ({
      id: li.dataset.id,
      text: li.textContent,
    })));
    assert.equal(ws.length, 3);
    const camps = ws.filter((w) => /Camp/.test(w.text));
    assert.equal(camps.length, 2);
    for (const c of camps) {
      assert.ok(c.text.includes(c.id.slice(0, 8)), `duplicate workspace must show its id prefix: ${c.text}`);
    }
    // ...and the unique name must NOT be carrying an id it does not need to disambiguate.
    const lakeside = ws.find((w) => /Lakeside/.test(w.text));
    assert.ok(!lakeside.text.includes(lakeside.id.slice(0, 8)), `unique workspace should stay clean: ${lakeside.text}`);

    // ── search. A unique substring resolves outright (core/select.mjs matchWorkspace), and a
    // resolved match selects itself: making the user type a name and then click it is a step the
    // data does not require.
    await app.fill('#ws-search', 'lakeside');
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    assert.equal(await app.locator('#workspaces li').count(), 1);
    assert.equal(await app.locator('#workspaces li.selected').count(), 1);

    // ── the clip table.
    let rows = await readRows(app);
    assert.equal(rows.length, 4);

    // Planned names, character for character, from core/naming.mjs planFiles + the .wav the
    // engine writes. The two Night Air takes are ordered by created_at → a before b.
    assert.deepEqual(rows.map((r) => r.file), [
      'Lakeside Nocturne - Night Air_a.wav',
      'Lakeside Nocturne - Night Air_b.wav',
      'Lakeside Nocturne - Emberlight_a.wav',
      // A clip with a null title is named '(untitled)' by planFiles — the workspace prefix stays,
      // because the name is nowhere near the 180-char ceiling.
      'Lakeside Nocturne - (untitled)_a.wav',
    ]);
    assert.equal(rows[0].dur, '2:11'); // fmtDur(131.44)
    assert.equal(rows[2].dur, '0:46'); // fmtDur(46.2)
    assert.ok(rows[3].title.includes('(untitled)'));

    // The streaming clip is not a download candidate yet: unticked, and marked as such.
    const streaming = rows.find((r) => r.id === STREAMING_ID);
    assert.equal(streaming.checked, false);
    assert.match(streaming.cls, /\bpending\b/);
    // ...while everything complete arrives ticked, which is the default the user wants.
    assert.deepEqual(rows.filter((r) => r.checked).map((r) => r.id).sort(), [NIGHT_A, NIGHT_B, UNTITLED].sort());

    // ── the --only box. `night` matches BOTH Night Air takes by title substring: applyOnly is
    // substring-on-title, and the fixture deliberately has two takes of that title. Asserting 1
    // here would be asserting a bug.
    await app.click('#only-toggle');
    await app.fill('#only', 'night');
    await app.waitForFunction(
      () => [...document.querySelectorAll('#clip-rows input[type=checkbox]')].filter((c) => c.checked).length === 2,
      null, { timeout: 10000 });
    rows = await readRows(app);
    assert.deepEqual(rows.filter((r) => r.checked).map((r) => r.id).sort(), [NIGHT_A, NIGHT_B].sort());

    // ── Start is live as of Task 4.2, and it is only live when both halves of the decision are
    // made: a folder to write into (OPFS here) and at least one take ticked. Untick everything
    // and it must go back to grey — an empty `onlyIds` means "no filter" to core/select.mjs, so
    // a Start that stayed enabled there would export the whole workspace.
    assert.equal(await app.locator('#start').isDisabled(), false);
    assert.equal(await app.locator('#preview').isDisabled(), false);
    await app.fill('#only', 'zzz-no-such-take');
    await app.waitForFunction(() => document.getElementById('start').disabled, null, { timeout: 10000 });
    await app.fill('#only', 'night');
    await app.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 10000 });

    // ── output folder. opfs is the E2E mode; it must say so rather than pretending to be a folder.
    assert.match(await app.textContent('#outdir'), /OPFS/);

    // Doctor survives, folded away.
    assert.equal(await app.locator('#doctor').count(), 1);
    assert.equal(await app.evaluate(() => document.getElementById('doctor').open), false);
  } finally {
    await h.close();
  }
});

test('E-4: signed out, the screen is one instruction and one button — never an empty table', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, loggedIn: false });
    await openSuno(h);

    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    await app.waitForSelector('#signin:not([hidden])', { timeout: 60000 });

    assert.match(await app.textContent('#signin'), /sign in/i);
    assert.equal(await app.locator('#open-suno').isVisible(), true);

    // The whole browsing half must be gone, not merely empty: an empty grid invites the user to
    // wait for data that is never coming.
    assert.equal(await app.locator('#workspaces').isVisible(), false);
    assert.equal(await app.locator('#clips').isVisible(), false);
    assert.equal(await app.locator('#start').isVisible(), false);
    assert.match(await app.textContent('#session'), /not signed in/i);
  } finally {
    await h.close();
  }
});

test('E-4: in fsa mode with nothing stored, the output row asks for a folder instead of failing later', async () => {
  const h = await launchWithExtension({ outMode: 'fsa' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    await openSuno(h);
    const app = await openApp(h);

    // Not clicked: showDirectoryPicker cannot be driven from automation. What matters is that the
    // affordance is there before a job starts, rather than a run that dies on its first write.
    // The dock's folder button says so in words, and its popover holds the action.
    assert.match(await app.textContent('#outdir-btn'), /No folder chosen/);
    await app.click('#outdir-btn');
    assert.equal(await app.locator('#pick-dir').isVisible(), true);
    assert.equal(await app.locator('#regrant-dir').isVisible(), false);
  } finally {
    await h.close();
  }
});
