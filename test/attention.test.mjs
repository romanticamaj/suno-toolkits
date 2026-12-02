/**
 * Unit tests for extension/src/app/attention.mjs — what a run shows when the user is NOT looking
 * at the app tab: the toolbar badge, the tab title, and one system notification when it ends.
 *
 * The browser side is injected (`api`), so every decision here is asserted without Chrome:
 * which badge text a phase gets, that progress follows the same "settled" count as the in-app
 * bar, that a notification fires once per run and only when the tab is not being watched, and
 * that a Stop the user pressed themselves is not announced back to them.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { badgeFor, titleFor, notificationFor, createAttention } from '../extension/src/app/attention.mjs';
import * as strings from '../extension/src/app/strings.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EN = strings.pick('en');
const ZH = strings.pick('zh_TW');

/** A job with `n` takes; `statuses` overrides the first few. */
function job(phase, statuses = [], n = 4, extra = {}) {
  const order = Array.from({ length: n }, (_, i) => `c${i}`);
  const clips = Object.fromEntries(order.map((id, i) => [id, { id, status: statuses[i] || 'pending' }]));
  return { jobId: 'J1', phase, order, clips, outDirName: 'Suno', fatal: null, log: [], ...extra };
}

function fakeApi({ watched = false } = {}) {
  const calls = { badge: [], title: [], notify: [], focus: 0, cleared: [] };
  let onClick = null;
  let onVisible = null;
  return {
    calls,
    click: (id) => onClick && onClick(id),
    becomeVisible: () => onVisible && onVisible(),
    api: {
      setBadge: (b) => calls.badge.push(b),
      setTitle: (t) => calls.title.push(t),
      notify: (n) => calls.notify.push(n),
      clearNotification: (id) => calls.cleared.push(id),
      isWatched: () => watched,
      onNotificationClick: (fn) => { onClick = fn; },
      onVisible: (fn) => { onVisible = fn; },
      focusSelf: () => { calls.focus += 1; },
    },
  };
}

// ───────────────────────────────────────────────────────────────── badge

test('badge: nothing idle, an ellipsis before downloading, the settled percentage while downloading', () => {
  assert.equal(badgeFor(job('idle')).text, '');
  for (const p of ['billing', 'listing', 'waiting', 'planning', 'resuming', 'preparing']) {
    assert.equal(badgeFor(job(p)).text, '…', p);
  }
  // Settled = anything no longer pending, exactly as the in-app bar counts it: 1 ok + 1 failed of 4.
  assert.equal(badgeFor(job('downloading', ['ok', 'failed'])).text, '50%');
  assert.equal(badgeFor(job('finishing', ['ok', 'ok', 'ok', 'ok'])).text, '100%');
});

test('badge: a verdict once the run ends — ✓ all saved, ! for anything that needs the user', () => {
  assert.equal(badgeFor(job('done', ['ok', 'skipped', 'ok', 'ok'])).text, '✓');
  assert.equal(badgeFor(job('done', ['ok', 'failed', 'ok', 'ok'])).text, '!');
  assert.equal(badgeFor(job('failed', [], 4, { fatal: 'boom' })).text, '!');
  assert.equal(badgeFor(job('stopped', ['ok'], 4, { fatal: 'not signed in' })).text, '!');
  assert.equal(badgeFor(job('stopped', ['ok'])).text, '‖', 'the user pressed Stop: paused, not an error');
  const colours = new Set(['done', 'failed'].map((p) => badgeFor(job(p, p === 'done' ? ['ok', 'ok', 'ok', 'ok'] : [])).color));
  assert.equal(colours.size, 2, 'success and failure are told apart by colour too');
});

// ───────────────────────────────────────────────────────────────── title

test('title: the in-app progress words in front of the app name while running, the verdict after', () => {
  assert.equal(titleFor(job('downloading', ['ok', 'skipped', 'failed']), ZH), `已匯出 2/4 · ${ZH.appName}`);
  assert.equal(titleFor(job('downloading', ['ok']), EN), `1/4 exported · ${EN.appName}`);
  assert.equal(titleFor(job('done', ['ok', 'ok', 'ok', 'ok']), ZH), `✓ ${ZH.run.phase.done} · ${ZH.appName}`);
  assert.equal(titleFor(job('idle'), ZH), ZH.appName);
  // Before the workspace is listed the run has no takes yet. A live run (2026-12-03) titled its
  // tab "已匯出 0/0" for that second, which reads as "nothing to export"; the stage is said instead.
  assert.equal(titleFor(job('billing', [], 0), ZH), `${ZH.run.phase.billing} · ${ZH.appName}`);
  assert.equal(titleFor(job('listing', [], 0), EN), `${EN.run.phase.listing} · ${EN.appName}`);
});

// ───────────────────────────────────────────────────────────────── notification text

test('notification: one for each ending that tells the user something, none for their own Stop', () => {
  const ok = notificationFor(job('done', ['ok', 'ok', 'skipped', 'ok']), ZH);
  assert.equal(ok.title, ZH.attention.doneTitle);
  assert.equal(ok.message, ZH.attention.doneMessage(4, 'Suno'));

  const partial = notificationFor(job('done', ['ok', 'failed', 'ok', 'not-attempted']), ZH);
  assert.equal(partial.title, ZH.attention.partialTitle(2));

  const signedOut = notificationFor(job('stopped', ['ok'], 4, { fatal: 'not signed in' }), ZH);
  assert.equal(signedOut.message, ZH.attention.signedOut);
  const lostTab = notificationFor(job('stopped', ['ok'], 4, { fatal: 'suno tab lost' }), ZH);
  assert.equal(lostTab.message, ZH.attention.lostTab);

  assert.equal(notificationFor(job('failed', [], 4, { fatal: 'x' }), ZH).title, ZH.attention.failedTitle);
  assert.equal(notificationFor(job('stopped', ['ok']), ZH), null, 'a Stop the user pressed is not announced back');
  assert.equal(notificationFor(job('downloading'), ZH), null);
});

test('both languages carry every notification string', () => {
  for (const S of [EN, ZH]) {
    for (const k of ['doneTitle', 'doneMessage', 'partialTitle', 'partialMessage', 'pausedTitle', 'signedOut', 'lostTab', 'failedTitle', 'failedMessage']) {
      assert.ok(S.attention && S.attention[k], `${S.htmlLang}: attention.${k}`);
    }
  }
});

// ───────────────────────────────────────────────────────────────── createAttention

test('progress writes the badge and title only when they change — onChange fires per log line', () => {
  const f = fakeApi();
  const a = createAttention(f.api);
  a.reset();
  const j = job('downloading', ['ok']);
  a.progress(j, ZH);
  a.progress({ ...j, log: [{ msg: 'x' }] }, ZH);
  a.progress(job('downloading', ['ok', 'ok']), ZH);
  assert.deepEqual(f.calls.badge.map((b) => b.text), ['', '25%', '50%']);
  assert.equal(f.calls.title.length, 2, 'the log line changed nothing the title shows');
});

test('finish notifies once, only when the tab is not being watched, and a click brings the tab back', () => {
  const away = fakeApi({ watched: false });
  const a = createAttention(away.api);
  const done = job('done', ['ok', 'ok', 'ok', 'ok']);
  a.finish(done, ZH);
  a.finish(done, ZH);
  assert.equal(away.calls.notify.length, 1, 'one notification per run');
  const id = away.calls.notify[0].id;
  away.click('someone-else');
  assert.equal(away.calls.focus, 0, 'another extension\'s notification is not ours to answer');
  away.click(id);
  assert.equal(away.calls.focus, 1);
  assert.deepEqual(away.calls.cleared, [id]);

  const here = fakeApi({ watched: true });
  createAttention(here.api).finish(done, ZH);
  assert.equal(here.calls.notify.length, 0, 'the user is looking at the result already');
  assert.equal(here.calls.badge.at(-1).text, '✓');
});

test('coming back to the tab after a run clears the badge and restores the title', () => {
  const f = fakeApi();
  const a = createAttention(f.api);
  a.finish(job('done', ['ok', 'ok', 'ok', 'ok']), ZH);
  f.becomeVisible();
  assert.equal(f.calls.badge.at(-1).text, '');
  assert.equal(f.calls.title.at(-1), ZH.appName);
});

test('a broken browser call never escapes — attention is a side show, the run must not pay for it', () => {
  const boom = () => { throw new Error('no permission'); };
  const a = createAttention({
    setBadge: boom, setTitle: boom, notify: boom, clearNotification: boom,
    isWatched: boom, onNotificationClick: boom, onVisible: boom, focusSelf: boom,
  });
  a.reset();
  a.progress(job('downloading', ['ok']), ZH);
  a.finish(job('done', ['ok', 'ok', 'ok', 'ok']), ZH);
});

// ───────────────────────────────────────────────────────────────── source-level guarantees

test('attention.mjs touches no browser global — main.mjs injects every call', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'extension', 'src', 'app', 'attention.mjs'), 'utf8')
    .replace(/^\s*(\*|\/\/).*$/gm, '');
  for (const g of ['chrome.', 'document.', 'window.', 'fetch(', 'console.']) {
    assert.equal(src.includes(g), false, `no ${g} in attention.mjs`);
  }
});
