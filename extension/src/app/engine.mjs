/**
 * engine.mjs — one whole download run, from the billing read to `_download_result.json`.
 *
 * This is download.mjs's `run()` rebuilt for the extension, contract by contract (the C-numbers in
 * the comments below are the ones in that file's header). It is the same sequence in the same
 * order for the same reasons; what changed is that every edge of it is injected, so the whole
 * thing runs under node:test against fakes:
 *
 *   client   — the only way out to Suno (§0 principle 3: the user's own signed-in session)
 *   out      — the only place bytes land (§0 principle 3: the folder the user picked)
 *   fetchWav — the transfer itself, `(url, {signal}) => {ok, status, body}`
 *   sleep/now/random — the clock, so a 20-minute render wait is a 5 ms test
 *
 * State lives in the job, not in this module: every step is `reduce(job, event)` and `onChange` is
 * handed the new value, which is what lets the app persist after each clip and offer a resume.
 * Nothing is logged to a global sink either — a log line is an event like any other.
 *
 * 站長決策 §0 principle 2, made structural: `decideWavRoute` is called with `legacyFlag: false`
 * and `quotaGuard` with `force: false`, both as literals. There is no option, no job field and no
 * message that can flip either, so the counted-route bypass and the allowance bypass that the CLI
 * exposes through flags simply do not exist here. The tripwire is therefore always armed.
 */
import {
  DOWNLOAD_POOL, RENDER_POLL_MS, RENDER_WAIT_DEFAULT_MIN, TRANSFER_TIMEOUT_MS, TRIPWIRE_AFTER,
  planFiles, applyOnly, collectPages, verifyWav,
  billingShape, decideWavRoute, quotaGuard, tripwire,
  pool, reduce, toResultFile,
} from '../core/download-core.mjs';
import { kickOff, waitWavUrl } from './wav-source.mjs';

/**
 * The extension cannot see the output folder's path, so it uses planFiles' own ceiling rather than
 * the CLI's `240 - OUT_DIR.length - 5`. See the note in core/naming.mjs.
 */
const MAX_FILE_CHARS = 180;

const MAX_ATTEMPTS = 3;
const RETRY_BASE_MS = 3000;
const LIST_MAX_PAGES = 60;
/** A poll over minutes must survive a hiccup; only a listing that stays down is fatal. */
const LIST_FAIL_LIMIT = 6;
const RESULT_FILE = '_download_result.json';

const msgOf = (e) => String((e && e.message) || e);

/**
 * The two ways a run can end that are NOT the batch's fault, written as tokens rather than as
 * sentences.
 *
 * Both of them mean the same thing to the user — "nothing is broken, reconnect and press Resume" —
 * and neither is a failure of the takes, the folder or the account. They are set as `job.fatal`
 * *and* the phase is forced to `stopped`, which is what makes 4.3's resume banner offer the job
 * back: that banner deliberately ignores a job that says `failed`.
 *
 * Tokens, because ui.mjs maps them to a translated instruction. A sentence here would be English
 * on a 繁體中文 screen; engine.test.mjs pins the mapping in both directions.
 */
export const STOP_REASONS = {
  lostTab: 'suno tab lost',
  signedOut: 'not signed in',
};

/** A 401 the client already retried once (suno-client.mjs) — the session is genuinely gone. */
const notSignedIn = () =>
  Object.assign(new Error('not signed in to suno.com'), { code: 'not-logged-in' });

/**
 * Which of the two, or neither. `no-tab`/`no-bridge` arrive when the client's single reconnect
 * failed on the very first connect; from a run's point of view that is the same event as losing
 * the port mid-batch.
 */
const stopReasonFor = (e) => {
  const code = e && e.code;
  if (code === 'disconnected' || code === 'no-bridge' || code === 'no-tab') return STOP_REASONS.lostTab;
  if (code === 'not-logged-in') return STOP_REASONS.signedOut;
  return null;
};

/**
 * @param {object} job                    from core/job.mjs `newJob`
 * @param {object} deps
 * @param {{apiRetry:Function}} deps.client
 * @param {object} deps.out               an OutputDir
 * @param {(url:string, init:object)=>Promise<{ok:boolean,status:number,body:any}>} deps.fetchWav
 * @param {(ms:number)=>Promise<void>} deps.sleep
 * @param {()=>number} deps.now
 * @param {()=>number} [deps.random]
 * @param {string} [deps.version]
 * @param {AbortSignal} [deps.signal]     abort → phase 'stopped', finished clips keep their verdict
 * @param {(msg:string, level:string)=>void} [deps.log]
 * @param {{onChange?:(job:object)=>void}} [o]
 * @returns {Promise<object>} the final job
 */
export async function run(job, deps, { onChange = () => {} } = {}) {
  const {
    client, out: baseOut, fetchWav, sleep, now,
    random = Math.random, version = null, signal = null, log: sink = null,
    transferTimeoutMs = TRANSFER_TIMEOUT_MS, songNotes = null,
  } = deps;
  /**
   * Where this run writes. A job that names a `folder` (every run started since 1.0.1) writes into
   * that folder inside the one the user picked — one folder per workspace. A job without one was
   * started by an older build, and resumes where it began: moving it would make C7 miss the files
   * already saved and download them again, which on the counted route spends the user's allowance.
   */
  let out = baseOut;

  let current = job;
  /**
   * Set once, the first time `onChange` throws. The renderer is called from inside the per-clip
   * try/catch, so before this guard a repaint bug was reported to the user as a failed download —
   * two retries and possibly a download from their monthly allowance spent on a UI fault. The
   * engine cannot fix the renderer; it can refuse to charge the file for it, and it can say so
   * in the log. Recorded ONCE and without calling onChange again: a renderer that throws every
   * time would otherwise recurse until the stack ran out.
   */
  let rendererBroken = false;
  const emit = (event) => {
    current = reduce(current, { now: now(), ...event });
    try {
      onChange(current);
    } catch (e) {
      if (rendererBroken) return;
      rendererBroken = true;
      const msg = `the progress display failed and was ignored: ${msgOf(e)}`;
      current = reduce(current, { now: now(), type: 'log', level: 'error', msg });
      if (sink) sink(msg, 'error');
    }
  };
  const phase = (p) => emit({ type: 'phase', phase: p });
  const note = (msg, level = 'info') => {
    emit({ type: 'log', level, msg });
    if (sink) sink(msg, level);
  };
  const aborted = () => !!(signal && signal.aborted);

  const wsName = current.workspace ? current.workspace.name : null;
  const projectId = current.workspace ? current.workspace.id : null;
  // An empty tick list means "no filter" to applyOnly (core/select.mjs), and the UI is what must
  // stop a zero-selection run — so it is normalised to null here rather than quietly widened later.
  const only = current.options.onlyIds && current.options.onlyIds.length ? current.options.onlyIds : null;

  let route = null;
  let usageBefore = null;
  let tripped = null;
  const tripwireFired = new Set();
  let doneCount = 0;
  /** Set by the first worker that loses the bridge or the session; the rest stop rather than retry. */
  let lost = null;

  // ─────────────────────────────────────────────────────────── listing (C3)

  const listClips = () => collectPages(
    async (pg) => {
      const j = await client.apiRetry(`/api/project/${projectId}?page=${pg}`);
      // A failed page must THROW rather than end the listing: a short list reads as "that is all
      // of them", and the run then reports success having fetched a fraction of the workspace.
      // A 401 is told apart from every other listing failure: the client has already asked again
      // with a freshly minted token, so this one is the session and not the workspace, and the
      // run must end resumable rather than as "Suno rejected the listing".
      if (j && j.__error === 401) throw notSignedIn();
      if (!j || j.__error) {
        throw new Error(`listing the workspace failed on page ${pg} (${j ? `HTTP ${j.__error}` : 'no response'})`
          + ' — stopping rather than treating a partial list as the whole workspace');
      }
      return j;
    },
    {
      itemsOf: (j) => (j.project_clips || []).map((pc) => pc.clip).filter(Boolean),
      totalOf: (j) => j.clip_count,
      maxPages: LIST_MAX_PAGES,
    },
  );

  // ─────────────────────────────────────────────────────────── tripwire (C15)

  const trip = (reason) => {
    tripped = reason;
    emit({ type: 'tripped', reason });
    note(reason, 'error');
  };

  /**
   * The Studio route is uncounted TODAY — a measurement, not a promise. Re-read the allowance once
   * the first files have landed and stop the moment it moves, so the blast radius is the transfers
   * already in flight instead of the whole period.
   *
   * The shape of the re-read is checked HERE, before core's `tripwire()` sees it: that function
   * compares two numbers, so a `download_usage` that came back `{}` would yield NaN and NOT trip,
   * and the batch would keep spending while nobody can tell whether it is being charged.
   * Unreadable billing = stop, the same rule billingShape is built around. A failed READ is
   * different: it is not evidence of charging, so it must not stop the batch either way.
   */
  const checkTripwire = async (n) => {
    if (tripped || route !== 'studio' || !usageBefore) return;
    if (!TRIPWIRE_AFTER.includes(n) || tripwireFired.has(n)) return;
    tripwireFired.add(n);

    let bill = null;
    try {
      bill = await client.apiRetry('/api/billing/info/');
    } catch {
      return;
    }
    const usageNow = bill && !bill.__error ? bill.download_usage : null;
    if (!usageNow) return;
    if (typeof usageNow.current_period_downloads_used !== 'number') {
      trip('billing re-read is unreadable (download_usage.current_period_downloads_used is not a number)'
        + ' — stopping rather than guessing whether downloads are being charged');
      return;
    }
    const t = tripwire({ before: usageBefore, now: usageNow });
    if (!t.tripped) return;
    trip(`the Studio route is being COUNTED — ${t.spent} download(s) charged after ${n} file(s) `
      + `(now ${usageNow.current_period_downloads_used}/${usageNow.current_period_downloads_limit}). `
      + 'Stopping so the rest of the batch does not spend the period\'s allowance. '
      + 'Pick just the takes you need and start again if you want to continue.');
  };

  // ─────────────────────────────────────────────────────────── one clip (C12/C13/C16)

  /**
   * The transfer's deadline. Without it a stalled connection holds a pool slot forever and the run
   * simply never returns — no error, nothing to act on. The user's cancel is folded in here too,
   * because that is the signal the transfer itself has to see.
   */
  const transferSignal = () => {
    const timeout = AbortSignal.timeout(transferTimeoutMs);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  };

  const download = async (p) => {
    const wavName = `${p.file}.wav`;
    let lastErr = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      // Both bail-outs are re-checked per attempt, not once per clip: a worker parked in the retry
      // backoff must not wake up and spend another download after the batch has been stopped.
      if (tripped || aborted() || lost) return;
      // Announced BEFORE the work, so the UI can tell a take that is transferring right now from
      // one sitting in the queue. Both are `pending` in the job, and painting both as "Queued" is
      // what makes a working run look like a stalled pool.
      emit({ type: 'clip', id: p.id, patch: { attempts: attempt } });
      try {
        // C11/C12: a FRESH signed URL every attempt. Reusing the one from the failed attempt just
        // fails again — it may well have expired, which is why the transfer failed in the first place.
        const url = await waitWavUrl(client, route, p.id, { sleep, now, random, signal });
        const res = await fetchWav(url, { signal: transferSignal() });
        if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'no response'}`);
        if (!res.body) throw new Error(`HTTP ${res.status} with an empty body`);

        // Opening the stream is the one failure in here that RETRYING CANNOT CHANGE. planFiles has
        // already capped the length (core/naming.mjs) and sanitised the characters, so what is left
        // is a name the folder itself refuses — Chrome throws `TypeError: Name is not allowed.` out
        // of getFileHandle, and NotAllowedError/TypeMismatchError out of createWritable. Three
        // attempts would mint three signed URLs, spend nine seconds of backoff and hear the same
        // answer about the same name, so this one is settled on the spot. The message names the
        // file, because "which one?" is the only question the user can act on; ui.mjs matches it
        // from the front to say so in their language.
        let stream;
        try {
          stream = await out.writeStream(wavName);
        } catch (e) {
          // Whether an entry was created before the throw depends on which of the two calls failed,
          // so it is cleaned up unconditionally rather than guessed at.
          try {
            await out.remove(wavName);
          } catch { /* nothing was created, which is the outcome we wanted */ }
          // The body would otherwise sit unread behind a connection nothing is going to close.
          try {
            await res.body.cancel();
          } catch { /* already closed, or not cancellable */ }
          const why = `filename rejected by filesystem: ${wavName}`;
          emit({ type: 'clip', id: p.id, patch: { status: 'failed', error: why, attempts: attempt } });
          note(`${p.file}: ${why} (${msgOf(e)})`, 'error');
          return;
        }
        await res.body.pipeTo(stream);

        const st = await out.stat(wavName);
        if (!st) throw new Error('the file did not land in the output folder');
        // C13: size against duration catches a truncated transfer (which keeps a valid RIFF header
        // and plays for a few seconds), and the embedded id catches the wrong take under this name.
        const v = await verifyWav({
          size: st.size, duration: p.duration, clipId: p.id,
          readAt: (off, len) => out.readAt(wavName, off, len),
        });
        if (!v.ok) throw new Error(v.reason);

        await out.writeText(`${p.file}.json`, JSON.stringify(p.clip, null, 2));   // C16
        await writeNotes(p);
        emit({ type: 'clip', id: p.id, patch: { status: 'ok', size: v.size, attempts: attempt, error: null } });
        note(`${p.file} — ${v.size} bytes`);
        doneCount += 1;
        await checkTripwire(doneCount);
        return;
      } catch (e) {
        lastErr = e;
        // The real OutputDir creates the entry as soon as the stream is opened, so a failed or
        // cancelled transfer leaves a 0-byte file behind unless it is cleaned up here. Leaving it
        // would also be read as "already downloaded" on the next run — until verifyWav rejects it
        // as too small, which is the belt to this braces.
        try {
          await out.remove(wavName);
        } catch { /* already gone is the outcome we wanted */ }
        if (aborted()) return;
        // A dead bridge or a dead session is not a transient transfer fault: all three attempts
        // would go to the same gone port, spend six seconds of backoff, and then mark the clip
        // `failed` — a verdict the user would believe and a resume would never revisit. Hand it
        // up instead, and park every other worker on the way out.
        const reason = stopReasonFor(e);
        if (reason) {
          lost = reason;
          throw e;
        }
        if (attempt < MAX_ATTEMPTS) await sleep(RETRY_BASE_MS * attempt);
      }
    }
    emit({ type: 'clip', id: p.id, patch: { status: 'failed', error: msgOf(lastErr), attempts: MAX_ATTEMPTS } });
    note(`${p.file}: ${msgOf(lastErr)}`, 'error');
  };

  // ─────────────────────────────────────────────────────────── the run

  /** @returns {Promise<boolean>} true when this was a dry run and nothing may be written at all */
  /**
   * The human-readable `<name>.txt` beside the WAV and its JSON (song-notes.mjs, built by the UI in
   * its language). A note that cannot be written is logged, never a failed take: the WAV and the
   * JSON are what the run promised, and retrying a transfer over a text file would spend a download.
   */
  const writeNotes = async (p) => {
    if (!songNotes) return;
    try {
      await out.writeText(`${p.file}.txt`, songNotes(p));
    } catch (e) {
      note(`${p.file}.txt could not be written: ${msgOf(e)}`, 'warn');
    }
  };

  const drive = async () => {
    // Not for a preview: a plan writes nothing, and that includes an empty folder.
    if (current.folder && !(current.options && current.options.dryRun)) out = await baseOut.dir(current.folder);

    // C8 — which route, and how much allowance is left. Never guessed: a failed read used to leave
    // accessible_features undefined, which looks exactly like "no Studio access" and silently
    // picked the COUNTED route with the allowance guard disabled as well.
    phase('billing');
    const bill = await client.apiRetry('/api/billing/info/');
    // The client has already renewed the token and asked a second time by the time this is seen
    // (suno-client.mjs apiRetry), so a 401 here is the session, not an expiry.
    if (bill && bill.__error === 401) throw notSignedIn();
    const shape = billingShape(bill);
    if (!shape.ok) {
      throw new Error(`billing unreadable: ${shape.why} — cannot tell which WAV route is safe or how much `
        + 'download allowance is left. Try again in a moment.');
    }
    route = decideWavRoute({ legacyFlag: false, features: shape.features });
    usageBefore = shape.usage;
    emit({ type: 'route', wavRoute: route, usageBefore, projectId });
    note(`WAV route: ${route} · ${usageBefore.current_period_downloads_used}/`
      + `${usageBefore.current_period_downloads_limit} downloads used this period`);

    // C3
    phase('listing');
    let clips = await listClips();
    note(`${clips.length} clip(s) listed`);

    // C4
    let selected = applyOnly(clips, only);
    if (!selected.length) throw new Error('nothing matched selection');

    // C5 — Suno's listing is eventually consistent and a clip can sit in `streaming` for minutes
    // after its siblings finish. Polling here is what lets a run started right after a submit come
    // back with everything instead of with whatever happened to be ready.
    const pendingOf = (list) => list.filter((c) => c.status !== 'complete' && c.status !== 'error');
    if (current.options.wait && !current.options.dryRun && pendingOf(selected).length) {
      phase('waiting');
      const minutes = Number(current.options.waitTimeoutMin) || RENDER_WAIT_DEFAULT_MIN;
      const deadline = now() + minutes * 60 * 1000;
      let consecutiveFailures = 0;
      note(`${pendingOf(selected).length} clip(s) still rendering — waiting up to ${minutes} min`);
      while (pendingOf(selected).length && now() < deadline && !aborted()) {
        await sleep(RENDER_POLL_MS);
        try {
          clips = await listClips();
          selected = applyOnly(clips, only);
          consecutiveFailures = 0;
          note(`${pendingOf(selected).length} clip(s) still rendering`);
        } catch (e) {
          if (++consecutiveFailures >= LIST_FAIL_LIMIT) {
            throw new Error(`the workspace listing has failed ${LIST_FAIL_LIMIT} times in a row while `
              + `waiting for renders — last error: ${msgOf(e)}`);
          }
          note(`listing hiccup (${consecutiveFailures}/${LIST_FAIL_LIMIT}), retrying: ${msgOf(e)}`, 'warn');
        }
      }
      const stillPending = pendingOf(selected).length;
      if (stillPending) note(`${stillPending} clip(s) are still not complete — they will be skipped`, 'warn');
    }

    // C6
    phase('planning');
    const { plan, warnings } = planFiles(selected, wsName, { maxFileChars: MAX_FILE_CHARS });
    // The log is the machine's own record and stays English (it is what gets pasted into an
    // issue); the SCREEN's wording comes from ui.mjs's locale table off the same `kind`.
    for (const w of warnings) {
      note(`some filenames exceeded ${w.maxFileChars} chars — workspace prefix dropped from those`, 'warn');
    }
    emit({ type: 'plan', plan });

    // C19 — a dry run has now produced the whole plan and must write nothing at all.
    if (current.options.dryRun) {
      phase('done');
      return true;
    }

    // C7 — anything already on disk and verified is done. Sidecars are cheap: always rewrite, so a
    // stale one from an older run cannot survive a resume.
    phase('resuming');
    const todo = [];
    for (const p of plan) {
      if (p.status !== 'complete') {
        emit({ type: 'clip', id: p.id, patch: { status: 'failed', error: `status=${p.status}` } });
        continue;
      }
      const wavName = `${p.file}.wav`;
      let landed = null;
      try {
        landed = await out.stat(wavName);
      } catch {
        landed = null;
      }
      if (landed) {
        let v = { ok: false };
        try {
          v = await verifyWav({
            size: landed.size, duration: p.duration, clipId: p.id,
            readAt: (off, len) => out.readAt(wavName, off, len),
          });
        } catch { /* an unreadable file is simply not a finished one */ }
        if (v.ok) {
          await out.writeText(`${p.file}.json`, JSON.stringify(p.clip, null, 2));
          await writeNotes(p);
          emit({ type: 'clip', id: p.id, patch: { status: 'skipped', size: v.size } });
          continue;
        }
      }
      todo.push(p);
    }
    if (!todo.length) {
      note('nothing to download — everything selected is already on disk and verified');
      return false;
    }

    // C9 — the legacy route is counted server-side, so a batch larger than what is left is refused.
    // There is no override here on purpose (§0 principle 2).
    phase('preparing');
    const guard = quotaGuard({ todoCount: todo.length, usage: usageBefore, route, force: false });
    if (!guard.ok) {
      throw new Error(`${guard.remaining} download(s) left this period, ${todo.length} needed — `
        + 'pick fewer takes, or wait for the period to roll over');
    }

    // C10 — studio has no separate convert call: asking for the download IS the trigger.
    if (todo.length > 1) note(`requesting ${todo.length} conversions, about 2 s apart so Suno is not flooded`);
    const convertErrors = await kickOff(client, route, todo.map((p) => p.id), { sleep, random, signal });
    const ready = [];
    for (const p of todo) {
      const status = convertErrors[p.id];
      if (status) {
        emit({
          type: 'clip',
          id: p.id,
          patch: { status: 'failed', convertError: status, error: `convert_wav HTTP ${status}` },
        });
        continue;
      }
      ready.push(p);
    }
    if (!ready.length) return false;

    // C12
    phase('downloading');
    note(`downloading ${ready.length} file(s), ${DOWNLOAD_POOL} in flight`);
    await pool(ready, DOWNLOAD_POOL, download);
    return false;
  };

  let fatalErr = null;
  /** One of STOP_REASONS when the run ended because the transport or the session went away. */
  let stoppedBy = null;
  let dryRun = false;
  try {
    dryRun = await drive();
  } catch (e) {
    fatalErr = e;
    stoppedBy = stopReasonFor(e);
  }
  if (dryRun) return current;

  // C17 — the closing summary. It is written on the way out of a failure too: the app reads the
  // reason out of this file, and a run that died before the plan existed still has one to show.
  if (!fatalErr) phase('finishing');
  if (route) {
    try {
      const bill = await client.apiRetry('/api/billing/info/');
      emit({ type: 'usageAfter', usage: bill && !bill.__error ? (bill.download_usage || null) : null });
    } catch { /* the summary is nicer with it, but it is not worth failing the run over */ }
  }
  // The structured reason REPLACES the error text when there is one: what the user needs is the
  // instruction ("reconnect, then press Resume"), and the underlying "the suno.com bridge port
  // disconnected" adds nothing they can act on. The log still carries whatever was said on the way.
  if (fatalErr) emit({ type: 'fatal', error: stoppedBy || msgOf(fatalErr) });
  try {
    await out.writeText(RESULT_FILE, JSON.stringify(toResultFile(current), null, 2));
  } catch { /* the folder may have gone away; the job in storage is still the record */ }
  // `fatal` forces the phase to `failed` (core/job.mjs), which is correct for a real failure and
  // wrong for this one: a lost tab leaves a perfectly resumable job, and 4.3's banner only offers
  // back a job that is not `failed`. So the phase is set again, after the fatal, on purpose.
  if (stoppedBy) phase('stopped');
  else if (!fatalErr) phase(aborted() ? 'stopped' : 'done');
  return current;
}
