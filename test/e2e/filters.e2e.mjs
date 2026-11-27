/**
 * The browsing layer: search, facets, sort, details, keyboard.
 *
 * What is worth a browser here is the promise filters.mjs cannot keep alone: a filter changes what
 * is SHOWN and never what is EXPORTED. A filter that quietly dropped ticks would export less than
 * the user chose; a tick hidden without a word would export more than the screen shows. Both are
 * silent, and on the counted route both cost real allowance.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

const NIGHT_A = '11111111-1111-4111-8111-111111111111';
const NIGHT_B = '22222222-2222-4222-8222-222222222222';
const STREAMING = '33333333-3333-4333-8333-333333333333';
const UNTITLED = '44444444-4444-4444-8444-444444444444';

/** The listing's real shape: v5.5 and v6 side by side, lyrics, style, sliders, a hostile image. */
function clipPatch(clip) {
  const a = clip.id === NIGHT_A;
  clip.major_model_version = a ? 'v6' : 'v5.5';
  clip.display_tags = a ? 'jazz, chanson' : 'ambient';
  clip.image_url = a ? 'https://cdn2.suno.ai/a.jpeg' : 'https://evil.example/track.gif';
  clip.metadata = {
    ...clip.metadata,
    tags: a ? 'slow French chanson' : 'dark ambient drone',
    prompt: a ? '[Verse]\nthe harbor lights lean on the rain' : '',
    negative_tags: 'metal',
    control_sliders: { style_weight: 0.7, weirdness_constraint: 0.35 },
  };
}

async function open(h) {
  await installMockSuno(h.context, { fixturesDir, clipPatch, wavSeconds: 'clip' });
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  const app = await h.context.newPage();
  await app.setViewportSize({ width: 1440, height: 860 });
  await app.goto(`${h.appUrl}&fast=1`);
  await app.waitForSelector('#workspaces li', { timeout: 60000 });
  await app.locator('#workspaces li', { hasText: 'Lakeside Nocturne' }).click();
  await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
  return app;
}

const visibleIds = (app) => app.evaluate(
  () => [...document.querySelectorAll('#clip-rows tr:not([hidden])')].map((tr) => tr.dataset.id));
const checkedIds = (app) => app.evaluate(
  () => [...document.querySelectorAll('#clip-rows tr')]
    .filter((tr) => tr.querySelector('input').checked).map((tr) => tr.dataset.id).sort());

test('a search reaches the lyrics and says so on the row; a filter never moves a tick', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const app = await open(h);
    const before = await checkedIds(app);
    assert.equal(before.length, 3, 'the default selection is the finished takes');

    await app.fill('#q', 'harbor');
    assert.deepEqual(await visibleIds(app), [NIGHT_A]);
    assert.match(await app.textContent(`#clip-rows tr[data-id="${NIGHT_A}"] td.style`), /Lyrics.*harbor/);
    assert.equal(await app.textContent(`#clip-rows tr[data-id="${NIGHT_A}"] mark`), 'harbor');

    assert.deepEqual(await checkedIds(app), before, 'filtering must not change the ticks');
    assert.match(await app.textContent('#hidden-picks'), /2 selected takes are hidden/);
    assert.match(await app.textContent('#batch-count'), /^3 takes$/);

    await app.click('#filters-clear');
    assert.equal((await visibleIds(app)).length, 4);
    assert.equal(await app.isVisible('#hidden-picks'), false);
    assert.equal(await app.inputValue('#q'), '');
  } finally {
    await h.close();
  }
});

test('facets narrow by group, Select shown adds, and an empty result says so', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const app = await open(h);
    await app.click('#sel-none');
    assert.deepEqual(await checkedIds(app), []);

    await app.click('#facets-toggle');
    await app.locator('.chip', { hasText: 'v6' }).click();
    assert.deepEqual(await visibleIds(app), [NIGHT_A]);
    await app.click('#sel-shown');
    assert.deepEqual(await checkedIds(app), [NIGHT_A]);
    assert.match(await app.textContent('#facets-toggle'), /Filters \(1\)/);
    // Shut, the panel leaves a tag per value in force; removing it lifts the real chip too.
    await app.click('#facets-toggle');
    assert.equal(await app.isVisible('#facets'), false);
    assert.match(await app.textContent('#active-tags'), /Model.*v6/);
    await app.click('#active-tags .tag');
    assert.equal(await app.locator('.chip[aria-pressed=true]').count(), 0);
    assert.equal((await visibleIds(app)).length, 4);
    assert.equal(await app.isVisible('#active-filters'), false);

    await app.fill('#q', 'zzz-no-such-take');
    assert.deepEqual(await visibleIds(app), []);
    assert.match(await app.textContent('#clips-note'), /No take matches/);
  } finally {
    await h.close();
  }
});

test('One per title keeps the first finished take of each title, in the order shown', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const app = await open(h);
    await app.click('#sel-one');
    const picked = await checkedIds(app);
    assert.ok(picked.includes(NIGHT_A));
    assert.ok(!picked.includes(NIGHT_B), 'the second Night Air take goes');
    assert.ok(!picked.includes(STREAMING), 'an unfinished take is never picked');
    assert.ok(picked.includes(UNTITLED));
  } finally {
    await h.close();
  }
});

test('shift-click ticks the range, the keyboard moves and ticks, typing in search does not', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const app = await open(h);
    await app.click('#sel-none');

    const box = (id) => `#clip-rows tr[data-id="${id}"] input[type=checkbox]`;
    await app.click(box(NIGHT_A));
    await app.click(box(UNTITLED), { modifiers: ['Shift'] });
    assert.equal((await checkedIds(app)).length, 4);
    await app.click('#sel-none');

    await app.evaluate(() => document.activeElement && document.activeElement.blur());
    // K moves down, J moves up: the first K lands on the first row, a second K on the next,
    // and J comes back.
    await app.keyboard.press('k');
    await app.keyboard.press('k');
    await app.keyboard.press('j');
    await app.keyboard.press('x');
    assert.deepEqual(await checkedIds(app), [NIGHT_A]);

    await app.keyboard.press('/');
    await app.keyboard.type('x');
    assert.equal(await app.inputValue('#q'), 'x');
    assert.deepEqual(await checkedIds(app), [NIGHT_A], 'a letter typed in search must not tick');
  } finally {
    await h.close();
  }
});

test('details show the prompt and lyrics, and an image off Suno hosts is never requested', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const hostile = [];
    h.context.on('request', (r) => { if (r.url().includes('evil.example')) hostile.push(r.url()); });
    const app = await open(h);
    assert.equal(await app.isVisible('#inspector'), false);

    await app.click(`#clip-rows tr[data-id="${NIGHT_A}"] td.title`);
    assert.equal(await app.isVisible('#inspector'), true);
    assert.equal(await app.textContent('#in-title'), 'Night Air');
    assert.equal(await app.getAttribute('#in-listen', 'href'), `https://suno.com/song/${NIGHT_A}`, 'listening is the Suno player, never a stream here');
    assert.equal(await app.getAttribute(`#clip-rows tr[data-id="${NIGHT_A}"] a.listen`, 'target'), '_blank');
    const body = await app.textContent('#in-blocks');
    assert.match(body, /slow French chanson/);
    assert.match(body, /harbor lights/);
    assert.equal(await app.locator('.slider-row').count(), 2, 'a slider Suno did not send gets no row');

    await app.keyboard.press('Escape');
    assert.equal(await app.isVisible('#inspector'), false);

    await app.click(`#clip-rows tr[data-id="${NIGHT_B}"] td.title`);
    assert.equal(await app.getAttribute('#in-art img', 'src'), null);
    assert.deepEqual(hostile, []);
  } finally {
    await h.close();
  }
});

test('the run exports the ticks, including one hidden by a filter', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const app = await open(h);
    await app.click('#sel-none');
    await app.click(`#clip-rows tr[data-id="${NIGHT_B}"] input[type=checkbox]`);
    await app.click('#facets-toggle');
    await app.locator('.chip', { hasText: 'v6' }).click();
    assert.deepEqual(await visibleIds(app), [NIGHT_A]);

    await app.click('#start');
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 120000 });
    assert.equal(await app.textContent('#prog-count'), '1/1 exported');
    assert.equal(await app.textContent('#stage-num'), '1');
    assert.equal(await app.isVisible('#facets'), false, 'the run takes the height the filters used');
  } finally {
    await h.close();
  }
});
