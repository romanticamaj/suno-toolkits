/**
 * The page's chrome: the header's info tooltips, the "powered by" credit, the Doctor rows' names,
 * the dock's folder and wait popovers, and the resizable workspace column. Everything here runs
 * against the mocked suno.com and spends nothing.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));
const manifest = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../extension/manifest.json', import.meta.url)), 'utf8'));

async function openApp(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  const app = await h.context.newPage();
  await app.setViewportSize({ width: 1440, height: 860 });
  await app.goto(h.appUrl);
  await app.waitForSelector('#workspaces li', { timeout: 60000 });
  return app;
}

test('the route tooltip opens on hover and on keyboard focus, and Esc closes it', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    await app.waitForFunction(() => /Studio/.test(document.querySelector('#route .v').textContent));
    // The readout is words, and says what the route means for the allowance.
    assert.match(await app.textContent('#route .v'), /Studio · uncounted/);
    assert.match(await app.textContent('#allowance .v'), /3\/60 used · not used by Studio/);

    const tip = '#tip-route';
    assert.equal(await app.isVisible(tip), false);
    await app.hover('#route .info-btn');
    assert.equal(await app.isVisible(tip), true);
    assert.match(await app.textContent(tip), /does not use your monthly downloads/);
    assert.equal(await app.getAttribute(tip, 'role'), 'tooltip');
    await app.mouse.move(5, 500);
    assert.equal(await app.isVisible(tip), false);

    await app.focus('#route .info-btn');
    assert.equal(await app.isVisible(tip), true, 'keyboard focus opens it too');
    await app.keyboard.press('Escape');
    assert.equal(await app.isVisible(tip), false, 'Esc closes it');
  } finally {
    await h.close();
  }
});

test('"powered by" links to the manifest homepage_url, in a new tab', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    assert.ok(manifest.homepage_url, 'manifest.json carries homepage_url');
    assert.equal(await app.isVisible('#powered'), true);
    assert.match(await app.textContent('#powered'), /Gary Hsieh/);
    assert.equal(await app.getAttribute('#powered', 'aria-label'), 'powered by Gary Hsieh');
    assert.equal(await app.getAttribute('#powered', 'href'), manifest.homepage_url);
    assert.equal(await app.getAttribute('#powered', 'target'), '_blank');
    assert.match(await app.getAttribute('#powered', 'rel'), /noopener/);
  } finally {
    await h.close();
  }
});

test('every Doctor row says what it checks', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    await app.click('#doctor summary');
    const steps = await app.evaluate(() => [...document.querySelectorAll('#doctor-results tr[data-probe]')]
      .map((tr) => tr.cells[0].textContent.trim()));
    assert.deepEqual(steps, [
      'D1Connection to the suno.com tab',
      'D2Signed-in session',
      'D3Account & billing read',
      'D4Workspace list',
      'D5Output folder',
      'D6WAV host permission',
      'D7Where the bytes came from',
    ]);
  } finally {
    await h.close();
  }
});

test('the wait option lives in a popover that Esc closes, and its button says what it will do', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    assert.match(await app.textContent('#wait-btn'), /Wait ≤20 min/);
    assert.equal(await app.isVisible('#wait-min'), false);
    await app.click('#wait-btn');
    assert.equal(await app.isVisible('#wait-min'), true);
    assert.equal(await app.getAttribute('#wait-btn', 'aria-expanded'), 'true');
    await app.click('#wait');
    assert.match(await app.textContent('#wait-btn'), /Don't wait/);
    await app.keyboard.press('Escape');
    assert.equal(await app.isVisible('#wait-pop'), false);
    // Only one popover at a time.
    await app.click('#outdir-btn');
    assert.equal(await app.isVisible('#outdir-pop'), true);
    await app.click('#wait-btn');
    assert.equal(await app.isVisible('#outdir-pop'), false);
    assert.equal(await app.isVisible('#wait-pop'), true);
  } finally {
    await h.close();
  }
});

test('dragging the divider widens the workspace column, and the width survives a reload', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    const width = (page) => page.evaluate(() => Math.round(document.getElementById('ws-panel').getBoundingClientRect().width));
    const before = await width(app);
    const box = await app.locator('#ws-resize').boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await app.mouse.move(x, y);
    await app.mouse.down();
    await app.mouse.move(x + 60, y, { steps: 6 });
    await app.mouse.move(x + 120, y, { steps: 6 });
    await app.mouse.up();
    const after = await width(app);
    assert.ok(after >= before + 100, `the column grew: ${before} → ${after}`);
    assert.equal(await app.getAttribute('#ws-resize', 'role'), 'separator');

    // The keyboard moves it too.
    await app.focus('#ws-resize');
    await app.keyboard.press('ArrowLeft');
    await app.waitForTimeout(300); // the column eases over 160ms when moved by key
    const keyed = await width(app);
    assert.ok(Math.abs(keyed - (after - 16)) <= 2, `ArrowLeft takes 16px: ${after} → ${keyed}`);

    // Give the write a moment, then reopen: the column comes back at the same width.
    await app.waitForTimeout(300);
    const reopened = await h.context.newPage();
    await reopened.setViewportSize({ width: 1440, height: 860 });
    await reopened.goto(h.appUrl);
    await reopened.waitForSelector('#workspaces li', { timeout: 60000 });
    assert.ok(Math.abs((await width(reopened)) - keyed) <= 2, 'the width is remembered');
  } finally {
    await h.close();
  }
});

test('a column divider widens Saves as into a sideways scroll, auto-fits on double-click, is remembered, and resets', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    await app.locator('#workspaces li', { hasText: 'Lakeside' }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    const fileW = (page) => page.evaluate(() => Math.round(document.querySelector('#clips thead th.file').getBoundingClientRect().width));
    const scrolls = (page) => page.evaluate(() => {
      const w = document.getElementById('table-wrap');
      return w.scrollWidth > w.clientWidth + 1;
    });

    // The default layout fits: no sideways scroll at 1440, and no reset offered.
    assert.equal(await scrolls(app), false);
    assert.equal(await app.isVisible('#cols-reset'), false);

    const before = await fileW(app);
    const box = await app.locator('#clips thead th.file .col-resize').boundingBox();
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await app.mouse.move(x, y);
    await app.mouse.down();
    await app.mouse.move(x + 200, y, { steps: 5 });
    await app.mouse.move(x + 400, y, { steps: 5 });
    await app.mouse.up();
    const wide = await fileW(app);
    assert.ok(wide >= before + 350, `Saves as grew: ${before} → ${wide}`);
    assert.equal(await scrolls(app), true, 'the table now scrolls sideways inside its pane');
    assert.equal(await app.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'never the page');
    assert.equal(await app.isVisible('#cols-reset'), true);

    // Double-click fits the column to its longest file name: nothing in it is cut any more.
    await app.dblclick('#clips thead th.file .col-resize');
    const cut = await app.evaluate(() => [...document.querySelectorAll('#clip-rows td.file')]
      .filter((td) => td.scrollWidth > td.clientWidth + 1).length);
    assert.equal(cut, 0, 'no file name is truncated after auto-fit');
    const fitted = await fileW(app);

    // Remembered across a reload.
    await app.waitForTimeout(300);
    const reopened = await h.context.newPage();
    await reopened.setViewportSize({ width: 1440, height: 860 });
    await reopened.goto(h.appUrl);
    await reopened.waitForSelector('#workspaces li', { timeout: 60000 });
    await reopened.locator('#workspaces li', { hasText: 'Lakeside' }).click();
    await reopened.waitForSelector('#clip-rows tr', { timeout: 60000 });
    assert.ok(Math.abs((await fileW(reopened)) - fitted) <= 2, 'the width survives a reload');

    // Reset puts every column back to the fluid default.
    await reopened.click('#cols-reset');
    assert.equal(await reopened.evaluate(() => document.getElementById('clips').classList.contains('sized')), false);
    assert.equal(await scrolls(reopened), false);
    assert.equal(await reopened.isVisible('#cols-reset'), false);
  } finally {
    await h.close();
  }
});

test('before a workspace is open the list pane holds only its prompt; opening one replaces it', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    assert.equal(await app.isVisible('#clips-empty-text'), true);
    assert.equal(await app.textContent('#clips-empty-text'), 'Pick a workspace on the left to choose takes to work with');
    for (const sel of ['#clips thead', '#filterbar', '#selbar', '#keys']) {
      assert.equal(await app.isVisible(sel), false, `${sel} waits for a workspace`);
    }
    await app.locator('#workspaces li', { hasText: 'Lakeside' }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    assert.equal(await app.isVisible('#clips-empty'), false);
    assert.equal(await app.isVisible('#clips thead'), true);
  } finally {
    await h.close();
  }
});

/** A copy of the fixtures with one file rewritten: the states below need data the shared set lacks. */
function fixturesWith(file, patch) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fx-'));
  for (const f of fs.readdirSync(fixturesDir)) fs.copyFileSync(path.join(fixturesDir, f), path.join(dir, f));
  const p = path.join(dir, file);
  fs.writeFileSync(p, JSON.stringify(patch(JSON.parse(fs.readFileSync(p, 'utf8')))));
  return dir;
}

test('an account with no workspaces says so, offers Suno and a re-list, and does not guide to an empty list', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const dir = fixturesWith('project-me.page1.json', (j) => ({ ...j, projects: [], num_total_results: 0 }));
    await installMockSuno(h.context, { fixturesDir: dir });
    const suno = await h.context.newPage();
    await suno.goto('https://suno.com/create');
    await suno.waitForLoadState('load');
    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    await app.waitForFunction(() => document.getElementById('clips-panel').dataset.empty === 'account', null, { timeout: 60000 });
    assert.equal(await app.textContent('#clips-empty-text'), 'Your Suno has no workspaces yet');
    assert.equal(await app.isVisible('#clips-empty-sub'), true);
    assert.equal(await app.isVisible('#empty-open'), true);
    assert.equal(await app.isVisible('#empty-refresh'), true);
    assert.equal(await app.isVisible('.guide-arrow'), false);
    assert.equal(await app.evaluate(() => document.getElementById('browser').classList.contains('guide')), false);
    assert.match(await app.textContent('#ws-note'), /no workspaces yet/i);
  } finally {
    await h.close();
  }
});

test('a workspace with no takes says so in place of an empty table', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const dir = fixturesWith('project.page1.json', (j) => ({ ...j, project_clips: [], clip_count: 0 }));
    await installMockSuno(h.context, { fixturesDir: dir });
    const app = await openAppWith(h);
    await app.locator('#workspaces li', { hasText: 'Lakeside' }).click();
    await app.waitForFunction(() => document.getElementById('clips-panel').dataset.empty === 'takes', null, { timeout: 60000 });
    assert.equal(await app.textContent('#clips-empty-text'), 'This workspace has no takes');
    assert.equal(await app.isVisible('#clips thead'), false);
    assert.equal(await app.textContent('#clips-ws'), 'Lakeside Nocturne', 'the title stays');
  } finally {
    await h.close();
  }
});

test('a workspace search that matches nothing says what was searched and offers to clear it', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    const app = await openApp(h);
    await app.fill('#ws-search', 'zzz');
    assert.equal(await app.textContent('#ws-note'), 'No workspace matches “zzz”.');
    assert.equal(await app.isVisible('#ws-clear'), true);
    assert.equal(await app.textContent('#clips-empty-text'), 'Pick a workspace on the left to choose takes to work with');
    await app.click('#ws-clear');
    assert.equal(await app.inputValue('#ws-search'), '');
    assert.ok((await app.locator('#workspaces li').count()) >= 3);
    assert.equal(await app.isVisible('#ws-clear'), false);
  } finally {
    await h.close();
  }
});

test('signed out: numbered steps, and a Doctor button that opens and runs the Doctor', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, loggedIn: false });
    const suno = await h.context.newPage();
    await suno.goto('https://suno.com/create');
    await suno.waitForLoadState('load');
    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    await app.waitForSelector('#signin:not([hidden])', { timeout: 60000 });
    assert.equal(await app.textContent('#signin h2'), 'Sign in to Suno first');
    assert.equal(await app.locator('#signin .signin-steps li').count(), 3);
    assert.match(await app.textContent('#signin .signin-steps'), /Doctor/);
    assert.equal(await app.evaluate(() => document.getElementById('bar').classList.contains('needs-doctor')), true);
    await app.click('#signin-doctor');
    assert.equal(await app.evaluate(() => document.getElementById('doctor').open), true);
    await app.waitForFunction(() => document.getElementById('doctor-summary').textContent.trim().length > 0, null, { timeout: 60000 });
  } finally {
    await h.close();
  }
});

async function openAppWith(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  const app = await h.context.newPage();
  await app.goto(h.appUrl);
  await app.waitForSelector('#workspaces li', { timeout: 60000 });
  return app;
}
