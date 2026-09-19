/**
 * E-9. The three Chrome Web Store listing screenshots, generated from the mock.
 *
 * This file is both a test and a *generator*, and the split is deliberate:
 *
 *   - As a test it proves the three product moments still render at the listing size (1280×800).
 *     A listing image is the only part of this extension a stranger sees before installing it, and
 *     a layout that breaks at exactly that viewport would otherwise be found by a reviewer.
 *   - As a generator it produces extension/store/screenshots/0{1,2,3}-*.png — but only when
 *     UPDATE_SCREENSHOTS=1 is set. Playwright PNGs are not byte-stable (font hinting and
 *     anti-aliasing differ per machine and per Chromium build), so writing them on every run
 *     would leave a dirty working tree after `npm run test:e2e` and make every diff noise.
 *
 *       PowerShell:  $env:UPDATE_SCREENSHOTS='1'; npm run test:e2e; $env:UPDATE_SCREENSHOTS=''
 *       Git Bash:    UPDATE_SCREENSHOTS=1 npm run test:e2e
 *
 *     Check `git diff --stat` on extension/store/screenshots/ before committing a regeneration.
 *
 * 站長決策 §0 principle 3: every pixel here comes from test/fixtures/suno-api — invented
 * workspaces, invented takes, an invented 3/60 allowance. No screenshot may ever be taken
 * against a real signed-in account, which is the other reason this runs against the mock and
 * not against suno.com.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno, studioReadyUrl } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));
const REPO_DIR = path.resolve(fileURLToPath(new URL('../../extension/store/screenshots', import.meta.url)));

const LAKESIDE = 'Lakeside Nocturne';
const NIGHT_A = '11111111-1111-4111-8111-111111111111';
const NIGHT_B = '22222222-2222-4222-8222-222222222222';

const VIEWPORT = { width: 1280, height: 800 };
const SHOTS = ['01-select.png', '02-progress.png', '03-done.png'];

/** PNG IHDR: width at byte 16, height at 20, both big-endian uint32. */
function pngSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', `${file} is not a PNG`);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

/** The mocked suno.com must be open BEFORE the app connects — see the note in select.e2e.mjs. */
async function openSuno(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
}

/** Exactly the listing viewport, not merely "big enough": the image is cropped to it. */
const shoot = (page, file) => page.screenshot({ path: file, clip: { x: 0, y: 0, ...VIEWPORT } });

test('E-9: the three listing screenshots render at 1280x800 against the mock', async () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suno-wav-shots-'));
  // Two of the three ticked takes are ready at once and the third never is, which is what
  // freezes the run mid-export long enough to photograph it: two Saved rows, one still working.
  const stalled = (id) => (NIGHT_A === id || NIGHT_B === id
    ? { ok: true, status: 'ready', download_url: studioReadyUrl(id) }
    : { ok: true, status: 'processing' });

  const h = await launchWithExtension({ outMode: 'opfs', lang: 'en', theme: 'dark' });
  try {
    const mock = await installMockSuno(h.context, {
      fixturesDir, wavSeconds: 'clip', completeAfterListCalls: 2, studioBehaviour: stalled,
    });
    await openSuno(h);

    const app = await h.context.newPage();
    await app.setViewportSize(VIEWPORT);
    await app.goto(`${h.appUrl}&fast=1`);

    // ── 01: the decision screen. One workspace picked, its takes listed, the finished ones
    // already ticked — which is the state the user meets and the thing the listing must show.
    await app.waitForSelector('#workspaces li', { timeout: 60000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    await app.waitForFunction(
      () => [...document.querySelectorAll('#clip-rows input[type=checkbox]')].filter((c) => c.checked).length === 3,
      null, { timeout: 30000 });
    await shoot(app, path.join(outDir, SHOTS[0]));

    // ── 02: mid-export. Wait for the phase AND for the two ready takes to have landed, so the
    // image shows progress that has actually happened rather than an empty progress bar.
    await app.click('#start');
    await app.waitForFunction(
      () => document.querySelector('#prog-phase .text').textContent === 'Downloading'
        && [...document.querySelectorAll('#clip-rows .result-text')]
          .filter((el) => el.textContent.trim() === 'Saved').length === 2,
      null, { timeout: 60000 });
    await shoot(app, path.join(outDir, SHOTS[1]));

    // ── 03: the finished run — counts, bytes, allowance and where the files went.
    mock.setStudioBehaviour('ready-after:1');
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 120000 });
    assert.equal(await app.textContent('#prog-count'), '3/3 exported');
    await shoot(app, path.join(outDir, SHOTS[2]));

    for (const n of SHOTS) {
      const f = path.join(outDir, n);
      assert.ok(fs.existsSync(f), `${n} was not written`);
      assert.deepEqual(pngSize(f), { w: 1280, h: 800 }, n);
    }

    // The only step that touches the checkout, and only on request — see the header.
    if (process.env.UPDATE_SCREENSHOTS === '1') {
      fs.mkdirSync(REPO_DIR, { recursive: true });
      for (const n of SHOTS) fs.copyFileSync(path.join(outDir, n), path.join(REPO_DIR, n));
      console.log(`UPDATE_SCREENSHOTS=1 — refreshed ${SHOTS.length} files in extension/store/screenshots/`);
    }
  } finally {
    await h.close();
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
