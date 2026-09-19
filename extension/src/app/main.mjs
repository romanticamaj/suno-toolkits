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
import { en as strings } from './strings.mjs';
import * as outputDir from './output-dir.mjs';
import * as engine from './engine.mjs';
import { saveJob, clearJob, loadJob, acquireActive, heartbeat, releaseActive } from './store.mjs';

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

const ui = createUi({
  document,
  strings,
  client,
  outMode,
  outputDir,
  version: chrome.runtime.getManifest().version,
  probes: PROBES,
  runDoctor: ({ onProbe }) => runDoctor({ chrome, client, outMode, onProbe }),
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
  },
  runtime: {
    // The one `fetch` in the app half of the extension. The engine gets the Response whole so it
    // can stream the body straight into the output folder rather than buffer a 500 MB WAV.
    fetchWav: (url, init) => fetch(url, init),
    sleep,
    now: Date.now,
    newJobId: () => crypto.randomUUID(),
  },
});

ui.init();
