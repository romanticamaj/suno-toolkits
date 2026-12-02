// What a run shows when the user is NOT looking at the app tab (owner, 2026-12-01): the toolbar
// badge and the tab title follow the run, and one system notification says how it ended.
//
// Every browser call is injected (`api`, built in main.mjs), so the decisions below run under
// node:test. Nothing here may throw into the run: the engine calls onChange from inside its
// per-clip try/catch, and a badge that failed to paint must never be charged to a transfer.
import { summary } from '../core/job.mjs';

/** Phases before any file moves: the badge cannot honestly show a percentage yet. */
const EARLY = new Set(['billing', 'listing', 'waiting', 'planning', 'resuming', 'preparing']);
const MOVING = new Set(['downloading', 'finishing']);

// The app's own palette (accent, success, warning, danger, muted).
const C = { accent: '#4c8dff', ok: '#2ea043', warn: '#d29922', bad: '#e5534b', muted: '#6e7681' };

/** Anything no longer pending, out of the selection — the same count as the in-app bar. */
function settledPct(job) {
  const n = job.order.length;
  if (!n) return 0;
  let settled = 0;
  for (const id of job.order) if (job.clips[id] && job.clips[id].status !== 'pending') settled += 1;
  return Math.round((settled / n) * 100);
}

/** @returns {{text: string, color: string|null}} */
export function badgeFor(job) {
  if (!job || !job.phase || job.phase === 'idle') return { text: '', color: null };
  if (EARLY.has(job.phase)) return { text: '…', color: C.accent };
  if (MOVING.has(job.phase)) return { text: `${settledPct(job)}%`, color: C.accent };
  if (job.phase === 'done') return summary(job).failed ? { text: '!', color: C.warn } : { text: '✓', color: C.ok };
  if (job.phase === 'failed') return { text: '!', color: C.bad };
  if (job.phase === 'stopped') return job.fatal ? { text: '!', color: C.warn } : { text: '‖', color: C.muted };
  return { text: '', color: null };
}

/** The tab title: the in-app progress words while running, the verdict after. */
export function titleFor(job, S) {
  if (!job || !job.phase || job.phase === 'idle') return S.appName;
  if (EARLY.has(job.phase) || MOVING.has(job.phase)) {
    const s = summary(job);
    // No takes yet (billing, listing): a count would read "0/0", so the stage is said instead.
    if (!s.selected) return `${S.run.phase[job.phase] || job.phase} · ${S.appName}`;
    return `${S.run.progress(s.ok, s.selected)} · ${S.appName}`;
  }
  const mark = badgeFor(job).text;
  return `${mark ? `${mark} ` : ''}${S.run.phase[job.phase] || job.phase} · ${S.appName}`;
}

/**
 * The one notification a run ends with, or null. A Stop the user pressed themselves is not
 * announced back to them; a stop the run hit (tab lost, signed out) is, because it waits on them.
 * @returns {{title: string, message: string}|null}
 */
export function notificationFor(job, S) {
  if (!job) return null;
  const A = S.attention;
  const s = summary(job);
  if (job.phase === 'done') {
    return s.failed
      ? { title: A.partialTitle(s.failed), message: A.partialMessage }
      : { title: A.doneTitle, message: A.doneMessage(s.ok, job.outDirName || '') };
  }
  if (job.phase === 'stopped' && job.fatal) {
    return { title: A.pausedTitle, message: job.fatal === 'not signed in' ? A.signedOut : A.lostTab };
  }
  if (job.phase === 'failed') return { title: A.failedTitle, message: A.failedMessage };
  return null;
}

/**
 * @param {object} api  built in main.mjs from `chrome` and `document`
 * @param {(b:{text:string,color:string|null})=>void} api.setBadge
 * @param {(t:string)=>void} api.setTitle
 * @param {(n:{id:string,title:string,message:string})=>void} api.notify
 * @param {(id:string)=>void} api.clearNotification
 * @param {()=>boolean} api.isWatched        the tab is visible AND its window has focus
 * @param {(fn:(id:string)=>void)=>void} api.onNotificationClick
 * @param {(fn:()=>void)=>void} api.onVisible
 * @param {()=>void} api.focusSelf           bring this tab and its window to the front
 */
export function createAttention(api) {
  const safe = (fn) => { try { return fn(); } catch { return undefined; } };
  let lastBadge = null;
  let lastTitle = null;
  let finished = false;
  let S = null;
  const notified = new Set();
  const ours = new Set();

  const badge = (b) => {
    if (lastBadge === b.text) return;
    lastBadge = b.text;
    safe(() => api.setBadge(b));
  };
  const title = (t) => {
    if (lastTitle === t) return;
    lastTitle = t;
    safe(() => api.setTitle(t));
  };

  safe(() => api.onNotificationClick((id) => {
    if (!ours.has(id)) return;
    safe(() => api.focusSelf());
    safe(() => api.clearNotification(id));
  }));
  // Back on the tab after a run: the badge has done its job; leave the toolbar clean.
  safe(() => api.onVisible(() => {
    if (!finished) return;
    finished = false;
    badge({ text: '', color: null });
    if (S) title(S.appName);
  }));

  return {
    /** A new run, or a fresh page: no stale ✓ from last time. */
    reset() {
      finished = false;
      badge({ text: '', color: null });
    },
    progress(job, table) {
      S = table;
      badge(badgeFor(job));
      title(titleFor(job, table));
    },
    finish(job, table) {
      S = table;
      finished = true;
      badge(badgeFor(job));
      title(titleFor(job, table));
      if (!job || notified.has(job.jobId)) return;
      const n = notificationFor(job, table);
      if (!n) return;
      notified.add(job.jobId);
      if (safe(() => api.isWatched()) === true) return;
      const id = `wav-export-${job.jobId}`;
      ours.add(id);
      safe(() => api.notify({ id, ...n }));
    },
  };
}
