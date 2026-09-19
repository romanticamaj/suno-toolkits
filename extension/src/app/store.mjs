/**
 * Persistence for the job state machine, and the single-job lock.
 *
 * Two storage rows, both local-only (§0 principle 3 — download progress and UI preferences, never
 * a token, and nothing leaves the machine):
 *
 *   job        the whole Job object from core/job.mjs, rewritten after every event
 *   activeJob  { jobId, at } — C20's "exactly one job at a time" flag
 *
 * The browser API arrives as the first argument rather than off the global, the same way
 * SunoClient takes it: that is what lets this file run under node:test with a Map-backed fake.
 */
import { JOB_VERSION } from '../core/job.mjs';

const JOB_KEY = 'job';
const ACTIVE_KEY = 'activeJob';

/**
 * How long a lock survives without a heartbeat. C20 as written ("an activeJob that is not mine →
 * refuse") has no way out: a tab that crashes mid-run leaves the flag behind and every later run,
 * in every tab, forever, is refused with nothing to undo it. So the holder re-stamps `at` as each
 * clip lands and a lock nobody has touched for a minute is considered abandoned. A minute is far
 * longer than the gap between two clips and far shorter than a user's patience.
 */
export const ACTIVE_TTL_MS = 60_000;

export async function loadJob(browser) {
  const got = await browser.storage.local.get(JOB_KEY);
  const job = got?.[JOB_KEY];
  if (!job) return null;
  // A row from an older schema would render as a resumable job whose fields the current UI reads
  // as undefined — a ghost offering a "resume" that cannot work. Drop it instead.
  if (job.v !== JOB_VERSION) {
    await clearJob(browser);
    return null;
  }
  return job;
}

export async function saveJob(browser, job) {
  await browser.storage.local.set({ [JOB_KEY]: job });
}

export async function clearJob(browser) {
  await browser.storage.local.remove(JOB_KEY);
}

/**
 * Take the single-job lock for `jobId`. True when it is ours (or was free, or had gone stale).
 * Re-acquiring our own lock refreshes the stamp, which is what a reloaded app page resuming its
 * own job does.
 *
 * Known limitation — storage.local has no compare-and-swap. get and set are two separate async
 * calls, so two tabs can both read "free / stale" inside the same window and both write. The TTL
 * above solves *abandoned* locks, not *simultaneous* ones. What this function can do is read the
 * row back after writing it and only claim the lock when the row still names us: of two tabs
 * racing, the later write wins and the earlier writer sees itself overwritten and stands down.
 * That shrinks the window to the gap between our own set and get rather than closing it — the
 * residual case is two tabs pressing Start within a few milliseconds of each other. Two things
 * keep that harmless: the UI (task 4.2) disables Start in a tab that is not the holder, and two
 * engines on the same workspace only waste bandwidth, because C7 makes every download idempotent —
 * no file is corrupted.
 */
export async function acquireActive(browser, jobId, now = Date.now()) {
  const got = await browser.storage.local.get(ACTIVE_KEY);
  const cur = got?.[ACTIVE_KEY];
  if (cur && cur.jobId !== jobId && now - (cur.at ?? 0) < ACTIVE_TTL_MS) return false;
  await browser.storage.local.set({ [ACTIVE_KEY]: { jobId, at: now } });
  // Read back: the only way to notice that somebody else's set landed after ours.
  const after = await browser.storage.local.get(ACTIVE_KEY);
  return after?.[ACTIVE_KEY]?.jobId === jobId;
}

/**
 * Refresh our stamp; never stamp over a lock somebody else holds. Called as each clip finishes.
 * Same non-atomicity as acquireActive (see its note): this check-then-act cannot be made atomic on
 * storage.local, and it is the *acquire* path that has to detect a lost race. Here the semantics
 * stay deliberately simple — a row that is not ours means we no longer hold the lock, so `false`.
 */
export async function heartbeat(browser, jobId, now = Date.now()) {
  const got = await browser.storage.local.get(ACTIVE_KEY);
  const cur = got?.[ACTIVE_KEY];
  if (cur && cur.jobId !== jobId) return false;
  await browser.storage.local.set({ [ACTIVE_KEY]: { jobId, at: now } });
  return true;
}

export async function releaseActive(browser) {
  await browser.storage.local.remove(ACTIVE_KEY);
}
