// The app page's entry point, and the only file in the extension that touches a global.
//
// `document`, `chrome`, `location`, `fetch` and `crypto` are read here and nowhere else: ui.mjs
// takes the document through its factory, doctor.mjs and suno-client.mjs take `chrome` as a
// parameter, store.mjs takes the browser API as its first argument, and engine.mjs takes the
// transfer itself as an injected `fetchWav`. That is what keeps all of them runnable outside the
// extension, which is where the silent failures in this project get caught — and it means this
// file has no logic of its own to get wrong. It is wiring.
import { SunoClient } from './suno-client.mjs';
import { PROBES, runDoctor } from './doctor.mjs';
import { createUi } from './ui.mjs';
import * as strings from './strings.mjs';
import * as outputDir from './output-dir.mjs';
import * as engine from './engine.mjs';
import { saveJob, clearJob, loadJob, acquireActive, heartbeat, releaseActive } from './store.mjs';
import { createAttention } from './attention.mjs';

const params = new URL(location).searchParams;

// `?out=` picks where finished files go. 'opfs' is the E2E mode: it keeps every write inside the
// browser's own origin-private file system, so no test can touch the real Downloads folder. The
// default is the File System Access directory the user picks (§3.3).
const outMode = params.get('out') || 'fsa';

/**
 * `?fast=1` — an E2E-only clock compression, and deliberately the ONLY thing in the extension
 * that knows tests exist.
 *
 * The engine's waits are minutes long by design (a render poll is 10 s, a retry backoff 3 s), so
 * an honest end-to-end run of the render wait would take a quarter of an hour. This shortens any
 * wait of a second or more to 50 ms. It changes nothing else: not the route, not the allowance
 * guard, not a retry count, not what lands on disk — every decision the engine makes is taken on
 * the same values either way, so a test that passes under it is a test of the real code path.
 *
 * It is gated on `out=opfs` so it cannot be reached in the mode that writes to the user's own
 * folder: a URL someone pasted with `&fast=1` on it must not be able to make a real export
 * hammer Suno's API.
 */
const fast = outMode === 'opfs' && params.get('fast') === '1';
const FAST_FLOOR_MS = 1000;
const FAST_MS = 50;
const sleep = (ms) => new Promise((r) => setTimeout(r, fast && ms >= FAST_FLOOR_MS ? FAST_MS : ms));

// One client for the page: connecting opens (or adopts) a suno.com tab, and doing that per probe
// run — or per panel — would leave a trail of tabs behind the user's back.
const client = new SunoClient({ chrome });

/** storage.local's third row, beside store.mjs's `job` and `activeJob`. */
const UI_KEY = 'ui';

/**
 * The whole locale module, not one table: the page offers a language switch, so ui.mjs needs
 * `pick` and the list of languages, not a table chosen once at load time.
 */
/**
 * What a run shows outside this tab (attention.mjs): the toolbar badge, this tab's title, and one
 * system notification when it ends. `chrome.action` and `chrome.notifications` are read here so
 * attention.mjs never names a browser global. A click on our notification brings this tab back.
 */
// These chrome.* calls return promises in MV3; a rejected one (say, the permission was removed
// by policy) must not surface as an unhandled rejection from what is only a side show.
const quiet = (p) => { if (p && typeof p.catch === 'function') p.catch(() => {}); };
const attention = createAttention({
  setBadge: ({ text, color }) => {
    quiet(chrome.action.setBadgeText({ text }));
    if (color) quiet(chrome.action.setBadgeBackgroundColor({ color }));
  },
  setTitle: (t) => { document.title = t; },
  notify: ({ id, title, message }) => quiet(chrome.notifications.create(id, {
    type: 'basic', iconUrl: chrome.runtime.getURL('icons/icon128.png'), title, message, priority: 0,
  })),
  clearNotification: (id) => quiet(chrome.notifications.clear(id)),
  isWatched: () => document.visibilityState === 'visible' && document.hasFocus(),
  onNotificationClick: (fn) => chrome.notifications.onClicked.addListener(fn),
  onVisible: (fn) => document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') fn();
  }),
  focusSelf: () => chrome.tabs.getCurrent((tab) => {
    if (!tab) return;
    quiet(chrome.tabs.update(tab.id, { active: true }));
    quiet(chrome.windows.update(tab.windowId, { focused: true }));
  }),
});
attention.reset();

const ui = createUi({
  document,
  strings,
  // Which language to start in when the user has never chosen. `chrome.i18n` is only consulted
  // for this one question — every visible word comes from strings.mjs (see its header).
  uiLanguage: chrome.i18n.getUILanguage(),
  client,
  outMode,
  outputDir,
  version: chrome.runtime.getManifest().version,
  // The author's page, for the "powered by" credit. It lives in manifest.json (the one file the
  // URL guard exempts), so no address is written in the app's own sources.
  homepage: chrome.runtime.getManifest().homepage_url || '',
  probes: PROBES,
  runDoctor: ({ onProbe, strings: table }) => runDoctor({ chrome, client, outMode, onProbe, strings: table }),
  engine,
  // store.mjs takes the browser API as an argument so it can run under node:test; binding it here
  // is what keeps that argument out of ui.mjs.
  store: {
    loadJob: () => loadJob(chrome),
    saveJob: (job) => saveJob(chrome, job),
    clearJob: () => clearJob(chrome),
    acquireActive: (jobId) => acquireActive(chrome, jobId),
    heartbeat: (jobId) => heartbeat(chrome, jobId),
    releaseActive: () => releaseActive(chrome),
    // The UI preferences row — language, theme, and the timestamp of the first-run explanation.
    // Deliberately NOT in store.mjs: that file is the job state machine's persistence and its
    // two keys are part of C20's contract, while this is three scalars no other file reads.
    // §0 principle 3 — local only, and nothing here is ever sent anywhere.
    loadUi: async () => (await chrome.storage.local.get(UI_KEY))?.[UI_KEY] || {},
    saveUi: async (patch) => {
      const cur = (await chrome.storage.local.get(UI_KEY))?.[UI_KEY] || {};
      await chrome.storage.local.set({ [UI_KEY]: { ...cur, ...patch } });
    },
  },
  runtime: {
    // The one `fetch` in the app half of the extension. The engine gets the Response whole so it
    // can stream the body straight into the output folder rather than buffer a 500 MB WAV.
    fetchWav: (url, init) => fetch(url, init),
    sleep,
    now: Date.now,
    newJobId: () => crypto.randomUUID(),
  },
  attention,
});

ui.init();
