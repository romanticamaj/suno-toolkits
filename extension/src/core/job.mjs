/**
 * The job state machine — one plain object describing a whole download run, plus a reducer that
 * advances it and a projection that turns it into `_download_result.json`.
 *
 * Why a reducer and not a pile of mutable fields on the engine: the extension persists the job to
 * storage.local after every clip and every phase change (plan §3.8), so a reopened app page can
 * offer "resume". That only works if the whole state is one serialisable value and every
 * transition is a pure function of (state, event) — nothing derived, nothing living in a closure.
 * It also means the engine can be driven by a test with a list of events and no browser at all.
 *
 * `reduce` returns a new object at every level it touches. A shallow copy that reuses the clips
 * map would be invisible in a unit test and fatal in the UI: a render that diffs old against new
 * sees the same reference and skips the repaint, so the progress list quietly stops moving.
 *
 * This file is in core, so it stays environment-neutral: plain data in, plain data out.
 *
 * §0 principle 2: `options` is built from a fixed allow-list of four keys. There is deliberately
 * no `force` and no `legacy` — the WAV route is decided from the account's own features by
 * decideWavRoute({ legacyFlag: false, features }), and a user-flippable bypass must not be able to
 * reach it through a stored job, a hand-edited storage row, or a future UI checkbox.
 */

export const JOB_VERSION = 1;

/** Storage is written on every event, so the log needs a ceiling or a long run bloats the row. */
export const LOG_LIMIT = 500;

const TRIPWIRE_ERROR = 'not attempted — quota tripwire';

/** Clip statuses. `not-attempted` is the tripwire's; `pending` is "the job ended before this one". */
const PENDING = 'pending';

export function newJob({ workspace, outDirName, options = {}, version = '0.0.0', now = 0, id } = {}) {
  return {
    v: JOB_VERSION,
    // Core files avoid non-deterministic sources, and this is the one exception: the random suffix
    // is a *fallback* used only when the caller passes no `id`. The engine and the tests always
    // pass one, so nothing that has to be reproducible depends on it. It is kept so that newJob
    // still works on its own where no crypto-grade id generator is available.
    jobId: id || `${now}-${Math.random().toString(36).slice(2, 10)}`,
    createdAt: now,
    updatedAt: now,
    client: `extension@${version}`,
    workspace: workspace ? { id: workspace.id ?? null, name: workspace.name ?? null } : null,
    outDirName: outDirName ?? null,
    // Allow-list, not spread: see the §0 note above.
    options: {
      onlyIds: options.onlyIds ?? null,
      wait: options.wait ?? true,
      waitTimeoutMin: options.waitTimeoutMin ?? 20,
      dryRun: options.dryRun ?? false,
    },
    phase: 'idle',
    wavRoute: null,
    usageBefore: null,
    usageAfter: null,
    tripped: null,
    fatal: null,
    projectId: null,
    clips: {},
    // Object key order is not a contract in any spec that matters here, and the result file has to
    // list clips the way planFiles ordered them (created_at, then id — the same order the a/b
    // variant letters came from). So the order is stored explicitly.
    order: [],
    log: [],
  };
}

/** A clip row as `plan` creates it: the planFiles columns plus the mutable download verdict. */
function clipRow(p) {
  return {
    id: p.id,
    title: p.title,
    variant: p.variant,
    file: p.file,
    duration: p.duration ?? 0,
    status: PENDING,
    error: null,
    size: null,
    attempts: 0,
    convertError: null,
  };
}

/**
 * (job, event) → job. Never mutates; an unknown event type still returns a new object with a
 * refreshed `updatedAt`, because the caller has already decided something happened.
 */
export function reduce(job, event) {
  const now = event?.now ?? job.updatedAt;
  const next = { ...job, updatedAt: now, clips: { ...job.clips }, order: [...job.order], log: [...job.log] };

  switch (event?.type) {
    case 'phase':
      next.phase = event.phase;
      break;

    case 'route':
      next.wavRoute = event.wavRoute ?? null;
      next.usageBefore = event.usageBefore ?? null;
      next.projectId = event.projectId ?? null;
      break;

    case 'plan': {
      // A resume re-lists the workspace, so the plan replaces rather than merges: a clip that is
      // no longer in the listing must not linger as a phantom row in the result file.
      next.clips = {};
      next.order = [];
      for (const p of event.plan || []) {
        next.clips[p.id] = clipRow(p);
        next.order.push(p.id);
      }
      break;
    }

    case 'clip': {
      const cur = job.clips[event.id];
      // A reply that arrives after a re-plan names an id nobody is tracking. Throwing there would
      // kill a run for a clip that no longer matters, so the event is simply ignored.
      if (!cur) return job;
      next.clips[event.id] = { ...cur, ...event.patch };
      break;
    }

    case 'tripped': {
      next.tripped = event.reason ?? null;
      // Everything already decided keeps its verdict; only work that was never started is
      // relabelled, with the same wording download.mjs uses so both result files read alike.
      for (const id of next.order) {
        const c = next.clips[id];
        if (c && c.status === PENDING) next.clips[id] = { ...c, status: 'not-attempted', error: TRIPWIRE_ERROR };
      }
      break;
    }

    case 'usageAfter':
      next.usageAfter = event.usage ?? null;
      break;

    case 'fatal':
      next.fatal = event.error ?? null;
      // Set together, always: a job with a fatal message but a phase of `downloading` would show
      // the UI a spinner that never resolves.
      next.phase = 'failed';
      break;

    case 'log':
      next.log.push({ t: now, level: event.level || 'info', msg: event.msg });
      if (next.log.length > LOG_LIMIT) next.log.splice(0, next.log.length - LOG_LIMIT);
      break;

    default:
      break;
  }
  return next;
}

/**
 * Counts, using download.mjs's definitions so the two runners never disagree about what "ok" is:
 * a skipped clip is already on disk and verified, so it is `ok: true` there AND counted in
 * `skipped`; everything not ok — failed, tripwired, still pending — is `failed`.
 */
export function summary(job) {
  let ok = 0, skipped = 0, failed = 0, notAttempted = 0;
  for (const id of job.order) {
    const s = job.clips[id]?.status;
    if (s === 'ok') ok++;
    else if (s === 'skipped') { ok++; skipped++; }
    else { failed++; if (s === 'not-attempted') notAttempted++; }
  }
  return { selected: job.order.length, ok, skipped, failed, notAttempted };
}

// brief() in download.mjs appends the extension, because the plan rows carry the bare stem.
const withExt = (f) => (String(f).endsWith('.wav') ? String(f) : `${f}.wav`);

/** The five row shapes, one per outcome — key-for-key what each results.push() in download.mjs builds. */
function resultClip(c) {
  const brief = { id: c.id, title: c.title, variant: c.variant, file: withExt(c.file), duration: c.duration };
  if (c.status === 'ok') return { ...brief, ok: true, size: c.size, attempts: c.attempts };
  if (c.status === 'skipped') return { ...brief, ok: true, skipped: true, size: c.size };
  if (c.status === 'not-attempted') return { ...brief, ok: false, skippedByTripwire: true, error: c.error || TRIPWIRE_ERROR };
  if (c.status === 'failed') return { ...brief, ok: false, error: c.error ?? null };
  // Still pending: the job was stopped, or this was a dry run. download.mjs has no such row
  // (it always finishes the list), so the plainest honest shape is used.
  return { ...brief, ok: false, error: 'not attempted' };
}

/**
 * C17. Key order matches writeResult() exactly — someone will diff an extension result against a
 * CLI one, and a reordered file diffs as entirely changed. `client` is the single addition, last,
 * so the shared prefix stays byte-comparable.
 *
 * `at` comes from `updatedAt` rather than the wall clock: this is a projection of the job, and it
 * must give the same answer whether it runs when the job finishes or when the user exports the
 * file an hour later.
 */
export function toResultFile(job) {
  const s = summary(job);
  return {
    workspace: job.workspace?.name ?? null,
    projectId: job.projectId ?? null,
    outDir: job.outDirName ?? null,
    wavRoute: job.wavRoute ?? null,
    downloadUsage: { before: job.usageBefore ?? null, after: job.usageAfter ?? null },
    stoppedByQuotaTripwire: job.tripped || null,
    selected: s.selected,
    ok: s.ok,
    skipped: s.skipped,
    failed: s.failed,
    at: new Date(job.updatedAt).toISOString(),
    clips: job.order.map((id) => resultClip(job.clips[id])),
    client: job.client,
  };
}
