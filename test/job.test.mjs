/**
 * Unit tests for extension/src/core/job.mjs (the reducer + result-file projection) and
 * extension/src/app/store.mjs (chrome.storage.local persistence + the single-job lock).
 *
 * Why these are worth testing rather than trusting: every failure mode here is silent.
 * A reducer that mutates its input looks correct in a single pass and then loses a
 * "resume" render, because the UI diffs old against new and sees no change. A clip patch
 * that replaces instead of merges drops the title, and the *result file* — the artifact a
 * user keeps after the tab is closed — is then missing the only human-readable field.
 * A toResultFile that drifts from the Node runner's writeResult() produces two
 * `_download_result.json` dialects for the same job, which nothing would ever throw about.
 * And a job lock with no expiry deadlocks the extension forever after one crashed tab.
 *
 * Reference for the shapes asserted below: skills/suno-download/scripts/download.mjs —
 * writeResult() for the top level, brief() + each results.push() for the clip rows.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { newJob, reduce, summary, toResultFile } from '../extension/src/core/job.mjs';
import {
  loadJob, saveJob, clearJob, acquireActive, heartbeat, releaseActive, ACTIVE_TTL_MS,
} from '../extension/src/app/store.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE_DIR = path.join(HERE, '..', 'extension', 'src', 'core');

// ───────────────────────────────────────────────────────────────────── helpers

const T0 = 1_700_000_000_000;

const base = (over = {}) => newJob({
  workspace: { id: 'ws1', name: 'My Workspace' },
  outDirName: 'Downloads/suno',
  options: { onlyIds: null, wait: true, waitTimeoutMin: 20, dryRun: false, ...over },
  version: '0.1.0',
  now: T0,
  id: 'job-fixed',
});

const PLAN = [
  { id: 'c1', title: 'Song One', variant: 'a', file: 'My Workspace - Song One_a', duration: 121, status: 'complete' },
  { id: 'c2', title: 'Song One', variant: 'b', file: 'My Workspace - Song One_b', duration: 119, status: 'complete' },
  { id: 'c3', title: 'Song Two', variant: 'a', file: 'My Workspace - Song Two_a', duration: 90, status: 'complete' },
];

const planned = () => reduce(base(), { type: 'plan', plan: PLAN, now: T0 + 1 });

/** Freeze every object and array reachable from `v`, so any in-place write throws in strict mode. */
function deepFreeze(v) {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const k of Object.keys(v)) deepFreeze(v[k]);
  }
  return v;
}

/** A Map-backed chrome.storage.local — get/set/remove only, which is all store.mjs uses. */
function fakeChrome(initial = {}) {
  const store = new Map(Object.entries(initial));
  const api = {
    _store: store,
    /** Set to a function to have it run once, inside the next set(), after the value lands. */
    _afterSet: null,
    storage: {
      local: {
        async get(keys) {
          const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys ?? {});
          const out = {};
          for (const k of list) if (store.has(k)) out[k] = store.get(k);
          return out;
        },
        async set(obj) {
          for (const [k, v] of Object.entries(obj)) store.set(k, v);
          // Hook point for the lost-race test: lets another tab's write land between our set and
          // the read-back, which is exactly the interleaving storage.local permits.
          const hook = api._afterSet;
          if (hook) { api._afterSet = null; await hook(store); }
        },
        async remove(keys) {
          for (const k of (typeof keys === 'string' ? [keys] : keys)) store.delete(k);
        },
      },
    },
  };
  return api;
}

// ────────────────────────────────────────────── U-0 job.mjs belongs to the pure layer

test('job.mjs lives in core and carries none of the banned platform strings — the reducer also runs in the service worker', () => {
  const src = fs.readFileSync(path.join(CORE_DIR, 'job.mjs'), 'utf8');
  const hit = src.match(/node:|chrome\.|window|document|fetch\(/);
  assert.equal(hit, null, `job.mjs references "${hit && hit[0]}"`);
});

// ─────────────────────────────────────────────────────────────────────── newJob

test('newJob: options carry no force/legacy escape hatch — §0 principle 2 is enforced by construction, not by the UI', () => {
  // A user-flippable bypass is the one thing this extension must never grow: the route is
  // decided from the account's features, so an unknown key must not survive into the job.
  const job = newJob({
    workspace: { id: 'w', name: 'W' },
    outDirName: 'd',
    options: { onlyIds: ['a'], force: true, legacy: true, dryRun: true },
    version: '0.1.0',
    now: T0,
    id: 'j',
  });
  assert.deepEqual(Object.keys(job.options).sort(), ['dryRun', 'onlyIds', 'wait', 'waitTimeoutMin']);
  assert.equal(job.options.force, undefined);
  assert.equal(job.options.legacy, undefined);
  assert.equal(JSON.stringify(job).includes('force'), false);
});

test('newJob: defaults fill wait/waitTimeoutMin/dryRun and the client string names the extension version', () => {
  const job = base();
  assert.equal(job.v, 1);
  assert.equal(job.jobId, 'job-fixed');
  assert.equal(job.createdAt, T0);
  assert.equal(job.updatedAt, T0);
  assert.equal(job.client, 'extension@0.1.0');
  assert.equal(job.phase, 'idle');
  assert.deepEqual(job.options, { onlyIds: null, wait: true, waitTimeoutMin: 20, dryRun: false });
  assert.deepEqual(job.clips, {});
  assert.deepEqual(job.order, []);
  assert.deepEqual(job.log, []);
  assert.equal(job.wavRoute, null);
  assert.equal(job.tripped, null);
  assert.equal(job.fatal, null);
});

test('newJob: without an explicit id the jobId is still derived from now, so two jobs a ms apart never collide', () => {
  const a = newJob({ workspace: { id: 'w', name: 'W' }, outDirName: 'd', options: {}, version: '0.1.0', now: T0 });
  const b = newJob({ workspace: { id: 'w', name: 'W' }, outDirName: 'd', options: {}, version: '0.1.0', now: T0 });
  assert.match(a.jobId, new RegExp(`^${T0}-`));
  assert.notEqual(a.jobId, b.jobId);
});

// ─────────────────────────────────────────────────── U-22 reduce never mutates

test('reduce: every event returns a fresh object graph — a mutated job makes the UI miss a render and the resume banner never appears', () => {
  const start = deepFreeze(reduce(planned(), { type: 'log', level: 'info', msg: 'hello', now: T0 + 2 }));
  const events = [
    { type: 'phase', phase: 'downloading', now: T0 + 3 },
    { type: 'route', wavRoute: 'studio', usageBefore: { used: 1 }, projectId: 'p1', now: T0 + 3 },
    { type: 'plan', plan: PLAN, now: T0 + 3 },
    { type: 'clip', id: 'c1', patch: { status: 'ok', size: 4096, attempts: 2 }, now: T0 + 3 },
    // (the unknown-id clip event is deliberately identity-returning — see its own test below)
    { type: 'tripped', reason: 'quota', now: T0 + 3 },
    { type: 'usageAfter', usage: { used: 9 }, now: T0 + 3 },
    { type: 'fatal', error: 'boom', now: T0 + 3 },
    { type: 'log', level: 'warn', msg: 'w', now: T0 + 3 },
    { type: 'nonsense', now: T0 + 3 },
  ];
  for (const ev of events) {
    const next = reduce(start, ev);
    assert.notEqual(next, start, `${ev.type} returned the same object`);
    assert.notEqual(next.clips, start.clips, `${ev.type} reused the clips object`);
    assert.notEqual(next.log, start.log, `${ev.type} reused the log array`);
  }
  // …and the frozen original is untouched.
  assert.equal(start.phase, 'idle');
  assert.equal(start.clips.c1.status, 'pending');
  assert.equal(start.log.length, 1);
  // The frozen job also survives the events that write nothing at all.
  assert.doesNotThrow(() => reduce(start, { type: 'clip', id: 'nope', patch: { status: 'ok' }, now: T0 + 3 }));
});

test('reduce: every event stamps updatedAt, which is what the resume banner sorts on', () => {
  const j = reduce(base(), { type: 'phase', phase: 'billing', now: T0 + 50 });
  assert.equal(j.updatedAt, T0 + 50);
  assert.equal(j.createdAt, T0);
});

// ──────────────────────────────────────────────────────────── plan / clip / order

test('reduce plan: builds clips keyed by id plus an explicit order array — object key order is not a contract', () => {
  const j = planned();
  assert.deepEqual(j.order, ['c1', 'c2', 'c3']);
  assert.deepEqual(j.clips.c1, {
    id: 'c1', title: 'Song One', variant: 'a', file: 'My Workspace - Song One_a', duration: 121,
    status: 'pending', error: null, size: null, attempts: 0, convertError: null,
  });
  assert.equal(j.clips.c3.status, 'pending');
});

test('reduce plan: a second plan replaces the previous one, because a resume re-lists the workspace', () => {
  const j = reduce(planned(), { type: 'plan', plan: [PLAN[2]], now: T0 + 2 });
  assert.deepEqual(j.order, ['c3']);
  assert.equal(j.clips.c1, undefined);
});

test('reduce clip: a patch merges into the row and leaves title/file/duration alone', () => {
  let j = reduce(planned(), { type: 'clip', id: 'c2', patch: { status: 'failed', error: 'HTTP 500' }, now: T0 + 2 });
  j = reduce(j, { type: 'clip', id: 'c2', patch: { attempts: 3 }, now: T0 + 3 });
  assert.deepEqual(j.clips.c2, {
    id: 'c2', title: 'Song One', variant: 'b', file: 'My Workspace - Song One_b', duration: 119,
    status: 'failed', error: 'HTTP 500', size: null, attempts: 3, convertError: null,
  });
  assert.equal(j.clips.c1.status, 'pending', 'sibling rows must not move');
});

test('reduce clip: an unknown id is returned unchanged rather than thrown — a late reply for a re-planned job must not kill the run', () => {
  const j = planned();
  const next = reduce(j, { type: 'clip', id: 'ghost', patch: { status: 'ok' }, now: T0 + 9 });
  assert.equal(next, j);
  assert.equal(next.clips.ghost, undefined);
});

// ──────────────────────────────────────────────────────────────────── tripped

test('reduce tripped: only pending rows become not-attempted; finished rows keep their verdict', () => {
  let j = planned();
  j = reduce(j, { type: 'clip', id: 'c1', patch: { status: 'ok', size: 10, attempts: 1 }, now: T0 + 2 });
  j = reduce(j, { type: 'clip', id: 'c2', patch: { status: 'failed', error: 'HTTP 500' }, now: T0 + 3 });
  j = reduce(j, { type: 'tripped', reason: 'download allowance would be exceeded', now: T0 + 4 });
  assert.equal(j.tripped, 'download allowance would be exceeded');
  assert.equal(j.clips.c1.status, 'ok');
  assert.equal(j.clips.c2.status, 'failed');
  assert.equal(j.clips.c2.error, 'HTTP 500');
  assert.equal(j.clips.c3.status, 'not-attempted');
  assert.equal(j.clips.c3.error, 'not attempted — quota tripwire');
});

// ───────────────────────────────────────────────────────── route / usage / fatal

test('reduce route: records the decided route, the pre-run usage snapshot and the project id in one event', () => {
  const j = reduce(base(), { type: 'route', wavRoute: 'legacy', usageBefore: { used: 3 }, projectId: 'p9', now: T0 + 1 });
  assert.equal(j.wavRoute, 'legacy');
  assert.deepEqual(j.usageBefore, { used: 3 });
  assert.equal(j.projectId, 'p9');
});

test('reduce fatal: sets the message AND moves the phase to failed, so one event cannot leave the two disagreeing', () => {
  const j = reduce(base(), { type: 'fatal', error: 'signed out', now: T0 + 1 });
  assert.equal(j.fatal, 'signed out');
  assert.equal(j.phase, 'failed');
});

// ─────────────────────────────────────────────────────── U-22 log ring buffer

test('reduce log: the log is capped at 500 and drops the OLDEST — storage.local is written on every event', () => {
  let j = base();
  for (let i = 0; i < 620; i++) j = reduce(j, { type: 'log', level: 'info', msg: `m${i}`, now: T0 + i });
  assert.equal(j.log.length, 500);
  assert.equal(j.log[0].msg, 'm120');
  assert.equal(j.log[499].msg, 'm619');
  assert.deepEqual(j.log[499], { t: T0 + 619, level: 'info', msg: 'm619' });
});

// ───────────────────────────────────────────────────────────────────── summary

test('summary: skipped rows count as ok (they are ok:true in the result file) and not-attempted counts as failed', () => {
  let j = reduce(base(), {
    type: 'plan',
    plan: [...PLAN, { id: 'c4', title: 'T4', variant: 'a', file: 'f4', duration: 60, status: 'complete' },
      { id: 'c5', title: 'T5', variant: 'a', file: 'f5', duration: 60, status: 'complete' }],
    now: T0 + 1,
  });
  j = reduce(j, { type: 'clip', id: 'c1', patch: { status: 'ok', size: 10, attempts: 1 }, now: T0 + 2 });
  j = reduce(j, { type: 'clip', id: 'c2', patch: { status: 'skipped', size: 20 }, now: T0 + 3 });
  j = reduce(j, { type: 'clip', id: 'c3', patch: { status: 'failed', error: 'x' }, now: T0 + 4 });
  j = reduce(j, { type: 'clip', id: 'c4', patch: { status: 'not-attempted', error: 'not attempted — quota tripwire' }, now: T0 + 5 });
  assert.deepEqual(summary(j), { selected: 5, ok: 2, skipped: 1, failed: 3, notAttempted: 1 });
});

// ──────────────────────────────────────────── U-23 toResultFile matches C17 / writeResult

const RESULT_KEYS = ['workspace', 'projectId', 'outDir', 'wavRoute', 'downloadUsage',
  'stoppedByQuotaTripwire', 'selected', 'ok', 'skipped', 'failed', 'at', 'clips', 'client'];

function finished() {
  let j = reduce(base(), {
    type: 'plan',
    plan: [...PLAN, { id: 'c4', title: 'T4', variant: 'a', file: 'f4', duration: 60, status: 'complete' },
      { id: 'c5', title: 'T5', variant: 'a', file: 'f5', duration: 60, status: 'complete' }],
    now: T0 + 1,
  });
  j = reduce(j, { type: 'route', wavRoute: 'studio', usageBefore: { current_period_downloads_used: 1 }, projectId: 'p1', now: T0 + 2 });
  j = reduce(j, { type: 'clip', id: 'c1', patch: { status: 'ok', size: 4096, attempts: 2 }, now: T0 + 3 });
  j = reduce(j, { type: 'clip', id: 'c2', patch: { status: 'skipped', size: 2048 }, now: T0 + 4 });
  j = reduce(j, { type: 'clip', id: 'c3', patch: { status: 'failed', error: 'convert_wav HTTP 500', convertError: 500, attempts: 3 }, now: T0 + 5 });
  j = reduce(j, { type: 'tripped', reason: 'quota', now: T0 + 6 });      // c4 + c5 → not-attempted
  j = reduce(j, { type: 'clip', id: 'c5', patch: { status: 'pending', error: null }, now: T0 + 7 });
  j = reduce(j, { type: 'usageAfter', usage: { current_period_downloads_used: 3 }, now: T0 + 8 });
  return reduce(j, { type: 'phase', phase: 'done', now: T0 + 9 });
}

test('toResultFile: the top-level keys are writeResult()\'s, in writeResult()\'s order, with client appended last', () => {
  const out = toResultFile(finished());
  assert.deepEqual(Object.keys(out), RESULT_KEYS);
  assert.equal(out.workspace, 'My Workspace');   // Node writes the workspace NAME, not the object
  assert.equal(out.projectId, 'p1');
  assert.equal(out.outDir, 'Downloads/suno');    // C17: the folder handle's name
  assert.equal(out.wavRoute, 'studio');
  assert.deepEqual(out.downloadUsage, { before: { current_period_downloads_used: 1 }, after: { current_period_downloads_used: 3 } });
  assert.equal(out.stoppedByQuotaTripwire, 'quota');
  assert.equal(out.client, 'extension@0.1.0');
  assert.equal(out.at, new Date(T0 + 9).toISOString());
});

test('toResultFile: counts agree with summary(), and clips are emitted in plan order not object order', () => {
  const j = finished();
  const out = toResultFile(j);
  const s = summary(j);
  assert.deepEqual([out.selected, out.ok, out.skipped, out.failed], [s.selected, s.ok, s.skipped, s.failed]);
  assert.deepEqual(out.clips.map(c => c.id), ['c1', 'c2', 'c3', 'c4', 'c5']);
});

test('toResultFile: each clip row carries exactly the keys download.mjs pushes for that outcome', () => {
  const out = toResultFile(finished());
  const [ok, skipped, failedRow, tripwired, pending] = out.clips;

  // results.push({ ...brief(p), ok: true, size: v.size, attempts: attempt })
  assert.deepEqual(Object.keys(ok), ['id', 'title', 'variant', 'file', 'duration', 'ok', 'size', 'attempts']);
  assert.deepEqual(ok, {
    id: 'c1', title: 'Song One', variant: 'a', file: 'My Workspace - Song One_a.wav', duration: 121,
    ok: true, size: 4096, attempts: 2,
  });

  // results.push({ ...brief(p), ok: true, skipped: true, size: v.size })  — no attempts
  assert.deepEqual(Object.keys(skipped), ['id', 'title', 'variant', 'file', 'duration', 'ok', 'skipped', 'size']);
  assert.equal(skipped.ok, true);
  assert.equal(skipped.skipped, true);

  // results.push({ ...brief(p), ok: false, error: … })  — download.mjs records NO attempts here
  assert.deepEqual(Object.keys(failedRow), ['id', 'title', 'variant', 'file', 'duration', 'ok', 'error']);
  assert.equal(failedRow.ok, false);
  assert.equal(failedRow.error, 'convert_wav HTTP 500', 'convertError is already spelled out in error, it gets no key of its own');

  // results.push({ ...brief(p), ok: false, skippedByTripwire: true, error: 'not attempted — quota tripwire' })
  assert.deepEqual(Object.keys(tripwired), ['id', 'title', 'variant', 'file', 'duration', 'ok', 'skippedByTripwire', 'error']);
  assert.equal(tripwired.skippedByTripwire, true);
  assert.equal(tripwired.error, 'not attempted — quota tripwire');

  // Still pending when the job stopped (or a --dry-run): no Node equivalent, so the plainest row.
  assert.deepEqual(Object.keys(pending), ['id', 'title', 'variant', 'file', 'duration', 'ok', 'error']);
  assert.equal(pending.ok, false);
  assert.equal(pending.error, 'not attempted');
});

test('toResultFile: file names end in .wav like brief() does, without doubling it if the plan already said so', () => {
  let j = reduce(base(), {
    type: 'plan',
    plan: [{ id: 'x', title: 'X', variant: 'a', file: 'X_a.wav', duration: 10, status: 'complete' }],
    now: T0 + 1,
  });
  j = reduce(j, { type: 'clip', id: 'x', patch: { status: 'ok', size: 1, attempts: 1 }, now: T0 + 2 });
  assert.equal(toResultFile(j).clips[0].file, 'X_a.wav');
});

test('toResultFile: a job that never reached the route decision still produces a well-formed file', () => {
  const out = toResultFile(base());
  assert.deepEqual(Object.keys(out), RESULT_KEYS);
  assert.deepEqual(out.downloadUsage, { before: null, after: null });
  assert.equal(out.stoppedByQuotaTripwire, null);
  assert.deepEqual(out.clips, []);
  assert.deepEqual([out.selected, out.ok, out.skipped, out.failed], [0, 0, 0, 0]);
});

// ──────────────────────────────────────────────────────────── store: load / save

test('store: saveJob then loadJob round-trips through chrome.storage.local', async () => {
  const chrome = fakeChrome();
  assert.equal(await loadJob(chrome), null);
  const j = planned();
  await saveJob(chrome, j);
  assert.deepEqual(await loadJob(chrome), j);
  await clearJob(chrome);
  assert.equal(await loadJob(chrome), null);
  assert.equal(chrome._store.has('job'), false);
});

test('store: a job written by an older schema is dropped, not handed to the UI — a v0 row would render as an unresumable ghost', async () => {
  const chrome = fakeChrome({ job: { v: 0, jobId: 'old', phase: 'downloading' } });
  assert.equal(await loadJob(chrome), null);
  assert.equal(chrome._store.has('job'), false, 'the stale row must also be cleared');
});

// ────────────────────────────────────────────────────── U-24 acquireActive / C20

test('acquireActive: a second tab is refused while the holder is fresh — C20 allows exactly one job at a time', async () => {
  const chrome = fakeChrome();
  assert.equal(await acquireActive(chrome, 'A', T0), true);
  assert.equal(await acquireActive(chrome, 'B', T0 + 1000), false);
  assert.deepEqual(chrome._store.get('activeJob'), { jobId: 'A', at: T0 });
});

test('acquireActive: the holder re-acquiring is fine and refreshes its own stamp — a reloaded app page resumes its own job', async () => {
  const chrome = fakeChrome();
  await acquireActive(chrome, 'A', T0);
  assert.equal(await acquireActive(chrome, 'A', T0 + 5000), true);
  assert.equal(chrome._store.get('activeJob').at, T0 + 5000);
});

test('acquireActive: a stale lock expires after the TTL — without this, one crashed tab would deadlock the extension forever', async () => {
  const chrome = fakeChrome();
  await acquireActive(chrome, 'A', T0);
  assert.equal(await acquireActive(chrome, 'B', T0 + ACTIVE_TTL_MS - 1), false);
  assert.equal(await acquireActive(chrome, 'B', T0 + ACTIVE_TTL_MS + 1000), true);
  assert.deepEqual(chrome._store.get('activeJob'), { jobId: 'B', at: T0 + ACTIVE_TTL_MS + 1000 });
});

test('heartbeat: keeps the holder alive across a long run and refuses to stamp over somebody else', async () => {
  const chrome = fakeChrome();
  await acquireActive(chrome, 'A', T0);
  assert.equal(await heartbeat(chrome, 'A', T0 + 30_000), true);
  assert.equal(chrome._store.get('activeJob').at, T0 + 30_000);
  // …so B, which was about to take over a "stale" lock, still cannot.
  assert.equal(await acquireActive(chrome, 'B', T0 + 61_000), false);
  assert.equal(await heartbeat(chrome, 'B', T0 + 62_000), false);
  assert.equal(chrome._store.get('activeJob').jobId, 'A');
});

test('acquireActive: a writer whose row is overwritten before the read-back stands down — storage.local has no compare-and-swap, so reading back is the only way to notice a lost race', async () => {
  const chrome = fakeChrome();
  // A finds the lock free and writes itself in. Between that set and A's read-back, B's own set
  // lands — the interleaving two tabs can really produce, since get/set are not one atomic step.
  chrome._afterSet = (store) => { store.set('activeJob', { jobId: 'B', at: T0 }); };
  assert.equal(await acquireActive(chrome, 'A', T0), false, 'A must not believe it holds a lock that now names B');
  assert.deepEqual(chrome._store.get('activeJob'), { jobId: 'B', at: T0 }, 'the later writer keeps the lock');
});

test('releaseActive: hands the lock back immediately, so a finished job does not make the next one wait out the TTL', async () => {
  const chrome = fakeChrome();
  await acquireActive(chrome, 'A', T0);
  await releaseActive(chrome);
  assert.equal(chrome._store.has('activeJob'), false);
  assert.equal(await acquireActive(chrome, 'B', T0 + 1), true);
});
