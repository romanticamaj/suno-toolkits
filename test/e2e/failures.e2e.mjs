/**
 * E-8, with M-11 and M-12. What a run that did not save everything actually SAYS, and what the
 * user can do about it without leaving the page.
 *
 * Every assertion here is about a sentence, which is unusual for an E2E and is the point. The
 * engine's own vocabulary is correct and useless:
 *
 *   - `size 0.3 MB vs expected 22.1 MB for 2:11 — truncated?` is a fact about bytes. What the
 *     user needs to know is that the file is incomplete and that it was already retried, so the
 *     next move is to try again rather than to go looking for a corrupt download.
 *   - `convert_wav HTTP 403` (M-12) reads as a bug. It is an entitlement: the account cannot
 *     export WAV. Told as a 403 the user checks their connection, signs out and in, and files an
 *     issue — every one of those a wasted hour against a plan that will never answer differently.
 *   - `status=streaming` (M-11) is the take that never finished rendering. The engine is right to
 *     keep going past it; the report has to say so in words rather than leave a row that looks
 *     like a crash.
 *
 * So each is shown as a sentence and the machine's own words are kept on the element's `title` —
 * asserted below in both directions, because a readable list that has thrown the original away is
 * a list nobody can file a bug from. Both locales are checked on the SAME run, through the
 * language switch, which also pins that a report already on screen re-renders (the reason ui.mjs
 * keeps `state.outcome` at all).
 *
 * Then the other half: "Retry the ones that failed" is 站長決策 §0 principle 2 in a button. It is
 * the same startRun with `onlyIds` narrowed — same billing read, same guard, same tripwire — so
 * the test heals the mock and asserts the two takes land, rather than asserting any bypass.
 *
 * `&fast=1` is main.mjs's E2E clock compression: it shortens waits and changes no decision.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno, studioReadyUrl } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

const LAKESIDE = 'Lakeside Nocturne';
/** Night Air take a — staged to arrive truncated. */
const TRUNCATED = '11111111-1111-4111-8111-111111111111';
/** The untitled take — staged to be refused by the WAV conversion with a 403 (M-12). */
const FORBIDDEN = '44444444-4444-4444-8444-444444444444';
/** Emberlight, `streaming` in the fixture: the take M-11 says must not block the other three. */
const STILL_RENDERING = '33333333-3333-4333-8333-333333333333';

const openSuno = async (h) => {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
};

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

/** The failure list as the user sees it: the sentence, and the machine's words behind it. */
const failures = (app) => app.evaluate(() => [...document.querySelectorAll('#outcome-fails li')]
  .map((li) => ({ text: li.textContent, title: li.getAttribute('title') || '' })));

test('E-8 / M-11 / M-12: each failed take says what went wrong in words, keeps the raw error on its tooltip, and can be retried', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, {
      fixturesDir,
      wavSeconds: 'clip',
      truncateClips: [TRUNCATED],
      // Per clip, because the whole question is whether ONE bad take is reported as itself while
      // the rest of the batch lands. A global failure mode would pass a UI that says nothing
      // useful about which file is which.
      studioBehaviour: (id) => (id === FORBIDDEN
        ? { __http: 403 }
        : { ok: true, status: 'ready', download_url: studioReadyUrl(id) }),
    });
    await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#workspaces li', { timeout: 120000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
    // The default selection is "only finished", so Emberlight is never picked — M-11's point is
    // that its presence in the workspace costs the other three nothing.
    assert.equal(await app.textContent('#clips-count'), '3 of 4 selected');

    await app.click('#start');
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 120000 });

    // One of three landed. The other two are named, in the user's words.
    assert.equal(await app.textContent('#prog-count'), '1/3 exported');
    const rows = await failures(app);
    assert.equal(rows.length, 2, JSON.stringify(rows));

    const truncated = rows.find((r) => r.text.includes('Night Air_a'));
    assert.ok(truncated, JSON.stringify(rows));
    assert.match(truncated.text, /came through incomplete \(retried 3 times\)/);
    assert.match(truncated.title, /truncated\?$/, 'the engine\'s own sentence is still reachable');

    const forbidden = rows.find((r) => r.text.includes('(untitled)_a'));
    assert.ok(forbidden, JSON.stringify(rows));
    assert.match(forbidden.text, /needs a paid plan/);
    assert.equal(forbidden.title, 'convert_wav HTTP 403');

    // The row's own hint carries both: the sentence first, the machine's words underneath.
    const rowTitle = await app.getAttribute(`#clip-rows tr[data-id="${FORBIDDEN}"]`, 'title');
    assert.match(rowTitle, /needs a paid plan/);
    assert.match(rowTitle, /convert_wav HTTP 403/);

    // M-11: the take that never finished rendering was not selected, so it has no verdict at all
    // and above all no failure — it is simply not part of this export.
    assert.equal(await app.getAttribute(`#clip-rows tr[data-id="${STILL_RENDERING}"]`, 'title'), null);

    // ── the same report, in the other language, without re-running anything
    await app.selectOption('#lang', 'zh_TW');
    const zh = await failures(app);
    assert.ok(zh.some((r) => r.text.includes('下載不完整（已重試 3 次）')), JSON.stringify(zh));
    assert.ok(zh.some((r) => r.text.includes('WAV 匯出需要付費方案')), JSON.stringify(zh));
    // The tooltip is the machine's, so it does NOT change language — that is what makes it
    // quotable in an issue written in any language.
    assert.ok(zh.some((r) => r.title === 'convert_wav HTTP 403'), JSON.stringify(zh));
    assert.equal(await app.textContent('#retry-failed'), '重試失敗項');
    await app.selectOption('#lang', 'en');

    // ── retry: the same run, narrowed to what did not land
    mock.setTruncateClips([]);
    mock.setStudioBehaviour('ready-after:1');
    assert.equal(await app.isVisible('#retry-failed'), true);
    await app.click('#retry-failed');
    await app.waitForFunction(
      () => document.getElementById('outcome').hidden === false
        && document.getElementById('prog-count').textContent === '2/2 exported',
      null, { timeout: 120000 });

    assert.match(await app.textContent('#outcome-line'), /Done — 2 of 2 exported/);
    assert.deepEqual(await failures(app), [], 'nothing is left to report');
    assert.equal(await app.isVisible('#retry-failed'), false);

    // And the folder agrees: all three takes, each with its sidecar.
    const names = await opfsNames(app);
    assert.equal(names.filter((n) => n.endsWith('.wav')).length, 3, names.join(', '));
    assert.equal(names.filter((n) => n.endsWith('.json') && n !== '_download_result.json').length, 3);
  } finally {
    await h.close();
  }
});

test('E-8: the workspace name dropped from a long filename is said on the panel, in the page\'s language', async () => {
  // M-10 through the renderer rather than through planFiles. core/naming.mjs returns
  // `{ kind: 'prefix-dropped' }` and owns no prose, so this is the only place the user-facing
  // half of that warning exists — and an unmapped kind renders nothing at all, silently.
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    // A title long enough to blow the 180-char ceiling planFiles uses in the extension.
    await installMockSuno(h.context, {
      fixturesDir,
      wavSeconds: 'clip',
      clipPatch: (clip) => { clip.title = 'L'.repeat(200); },
    });
    await openSuno(h);
    const app = await openApp(h);

    await app.waitForSelector('#workspaces li', { timeout: 120000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#warnings li', { timeout: 60000 });
    assert.match(await app.textContent('#warnings li'), /Some filenames were longer than 180 characters/);

    // A warning already on screen has to change language with everything else.
    await app.selectOption('#lang', 'zh_TW');
    assert.match(await app.textContent('#warnings li'), /有些檔名超過 180 個字/);
  } finally {
    await h.close();
  }
});
