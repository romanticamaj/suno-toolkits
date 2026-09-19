#!/usr/bin/env node
/**
 * download.mjs — download a whole Suno workspace as lossless WAV + full-metadata sidecar JSON.
 *
 * WHY THIS EXISTS
 * ---------------
 * The Claude-in-Chrome path costs ~25 model turns for a 60-clip workspace: list, convert, poll,
 * export the URL map through a browser download (the tool channel blocks signed URLs), curl,
 * rename, verify, export the sidecars, split them. Every turn re-sends the whole conversation.
 * This script runs the identical sequence in ONE process — the model launches it and reads
 * `_download_result.json`, nothing else.
 *
 * It shares the persistent Chrome profile with submit.mjs (see ../../../lib/session.mjs), so one
 * `--login` serves both. No API key, no exported cookies, no password.
 *
 * WHAT IT DOES
 * ------------
 *   1. resolve the workspace (exact name, else case-insensitive substring; ambiguity stops)
 *   2. list every clip via /api/project/{id} — those clip objects ARE the sidecar metadata
 *      (verified identical to /api/feed/, so that extra round-trip is gone)
 *   3. wait until every selected clip is `complete` (--no-wait to skip)
 *   4. name files `{workspace} - {title}_{a|b}` — takes ordered by (created_at, id), never by
 *      batch_index, which Suno drops from the listing a day later
 *   5. skip files already on disk that pass the size check — re-runs never re-download
 *   6. resolve each WAV through the Suno Studio download endpoint
 *      (GET /api/studio/clip/{id}/download?format=wav, polled to `ready`; 5-wide while kicking the
 *      renders off, then up to 8 as the download pool polls for its own URLs; 429 backoff throughout).
 *      Since the 2026-09-03 download caps this is the documented-unlimited route for Premier +
 *      Studio accounts and it does not touch `download_usage` (see docs/2026-09-suno-download-
 *      limits.md). `--legacy-wav` keeps the old convert_wav + wav_file/ pair; accounts without
 *      Studio access fall back to it automatically with a warning.
 *   7. stream each WAV to disk in Node (8 in flight), retrying with a FRESH signed URL
 *   8. verify RIFF header + size ≈ duration×192000+44 — a truncated download keeps a valid
 *      header and only shows up as a short file, so the header check alone is not enough
 *   9. write the sidecar JSON and `_download_result.json`
 *
 * Usage:
 *   node download.mjs "<workspace name or substring>" --out "<dir>" [options]
 *
 *   --out <dir>            where WAV + JSON land (default: current directory)
 *   --only a,b,c           subset — each item matches a clip id exactly or a title substring
 *   --dry-run              resolve + list + show planned filenames; convert/download nothing
 *   --no-wait              do not wait for rendering clips; download what is complete
 *   --wait-timeout <min>   how long to wait for rendering clips (default 20)
 *   --legacy-wav           use convert_wav + wav_file/ instead of the Studio download endpoint
 *   --force                run even when the batch exceeds the remaining download allowance, and
 *                          (with --legacy-wav) even when the allowance cannot be read at all
 *   --login                sign in once for this profile, then exit
 *   --profile "<dir>"      override the Chrome profile directory
 *   --headless             headed is the default (same fingerprint reasoning as submit.mjs)
 *
 * Exit codes: 0 = every selected clip is on disk and verified, 1 = anything else.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import {
  defaultProfileDir, launchSession, ensureLoggedIn, api, apiRetry, pool, sleep,
} from '../../../lib/session.mjs';
// The pure logic (naming, selection, paging, WAV verification, billing/quota, poll reading) lives
// in extension/src/core/ so the Chrome extension and this script cannot drift into two different
// answers for the same clip. lib/download-core.mjs is the shim that re-exports it for Node.
import {
  planFiles, fmtDur, applyOnly, matchWorkspace, collectPages, verifyWav,
  billingShape, decideWavRoute, quotaGuard, tripwire,
  interpretStudioPoll, interpretLegacyPoll,
} from '../../../lib/download-core.mjs';

// ---------------------------------------------------------------- args

const argv = process.argv.slice(2);
const IS_LOGIN = argv.includes('--login');
if (!IS_LOGIN && (!argv.length || argv[0].startsWith('--'))) {
  console.error('Usage: node download.mjs "<workspace>" --out "<dir>" [--only sel] [--dry-run] [--no-wait]');
  console.error('       node download.mjs --login          # one-time sign-in for this profile');
  process.exit(1);
}
// Third parser, same guard. submit.mjs and queue.mjs each got this separately; without it here,
// `download.mjs "ws" --out` wrote into a folder literally named "true", and a trailing
// `--wait-timeout` became NaN, which made `Date.now() < deadline` false and skipped the wait
// entirely — silently downloading only whatever had already rendered.
const VALUE_FLAGS = new Set(['out', 'only', 'profile', 'wait-timeout']);
const flag = (name, def = null) => {
  const i = argv.indexOf('--' + name);
  if (i < 0) return def;
  const v = argv[i + 1];
  if (VALUE_FLAGS.has(name) && (v === undefined || v.startsWith('--'))) {
    console.error(`✗ --${name} needs a value`);
    process.exit(1);
  }
  return v ?? true;
};
const has = name => argv.includes('--' + name);

const WORKSPACE_Q = IS_LOGIN && (!argv.length || argv[0].startsWith('--')) ? null : argv[0];
const OUT_DIR = path.resolve(String(flag('out', process.cwd())));
const ONLY = flag('only') ? String(flag('only')).split(',').map(s => s.trim()).filter(Boolean) : null;
const DRY_RUN = has('dry-run');
const NO_WAIT = has('no-wait');
const WAIT_TIMEOUT_MS = Number(flag('wait-timeout', 20)) * 60 * 1000;
const LEGACY_WAV = has('legacy-wav');
const FORCE = has('force');
const HEADLESS = has('headless');
const PROFILE_DIR = path.resolve(String(flag('profile', defaultProfileDir())));

const log = (...a) => console.log(...a);
const MB = n => (n / 1e6).toFixed(1) + 'MB';

// Windows MAX_PATH rule, expressed as a cap on the filename COMPONENT so the shared planFiles can
// apply it without knowing the folder: the old test was
// `path.join(OUT_DIR, file + '.wav').length > 240`, and OUT_DIR is already path.resolve()d (so it
// carries no trailing separator) — hence 1 separator + 4 for `.wav` = 5.
const MAX_FILE_CHARS = 240 - OUT_DIR.length - 5;

if (!IS_LOGIN) {
  log(`Workspace : ${WORKSPACE_Q}`);
  log(`Output    : ${OUT_DIR}`);
  if (ONLY) log(`Only      : ${ONLY.join(', ')}`);
}
log(`Profile   : ${PROFILE_DIR}`);
if (IS_LOGIN) log('MODE      : LOGIN — sign in once, then exit');
else if (DRY_RUN) log('MODE      : DRY RUN — list and plan filenames, download nothing');
log('');

// ---------------------------------------------------------------- browser

const { ctx, page } = await launchSession({ profileDir: PROFILE_DIR, headless: HEADLESS });

const results = [];
let failed = 0;
let projectId = null, workspaceName = null;
let wavPath_ = null;            // 'studio' | 'legacy' — decided in run() from the account's features
let usageBefore = null, usageAfter = null;

// Quota-tripwire state (logic in checkQuotaTripwire below). Declared HERE, not beside that
// function: run() and the finally-block's writeResult() both execute before the helper section
// further down is evaluated, so a `let` there sits in the temporal dead zone — the same trap that
// has now bitten this repo four times (brief(), sanitize(), the session wrappers, and this).
const TRIPWIRE_AFTER = [1, 5];  // re-read the allowance once the Nth file has landed
const tripwireFired = new Set();
let tripped = null;             // once set, every remaining worker bails out

try {
  await ensureLoggedIn(page, { profileDir: PROFILE_DIR, loginOnly: IS_LOGIN, log });
  if (IS_LOGIN) {
    log('');
    log('✓ this profile is signed in — download.mjs and submit.mjs can now run unattended');
  } else {
    await run();
  }
} catch (e) {
  console.error('\n✗ aborted: ' + (e && e.message || e));
  failed = failed || 1;
} finally {
  if (!IS_LOGIN && !DRY_RUN) {
    // Re-read the allowance so the result file shows whether this run was counted.
    if (wavPath_) { try { usageAfter = (await api(page, '/api/billing/info/')).download_usage || null; } catch {} }
    writeResult();
  }
  await ctx.close();
}
process.exit(failed ? 1 : 0);

// ================================================================ steps

async function run() {
  // Which WAV route, and how much download allowance is left. Suno caps downloads per plan
  // since 2026-09-03; the Studio endpoint is documented as unlimited for Premier and measured
  // not to touch download_usage, so it is the default whenever the account has Studio access.
  const bill = await apiRetry(page, '/api/billing/info/');
  // The shape check (and WHY it refuses rather than guesses) is billingShape() in
  // extension/src/core/billing.mjs — this is the money surface, so the extension must run the
  // identical rule. Only the reporting stays here.
  const shape = billingShape(bill);
  if (!shape.ok) {
    const why = shape.why;
    if (!(LEGACY_WAV && FORCE)) {
      throw new Error(
        `could not read /api/billing/info/ (${why}) — cannot tell which WAV route is safe or how much ` +
        `download allowance is left. Re-run in a moment; to proceed anyway on the counted legacy ` +
        `route, pass --legacy-wav --force explicitly.`);
    }
    console.error(`  ⚠ billing info unreadable (${why}) — proceeding on the legacy route unguarded, as forced`);
  }
  // Read straight off `bill` rather than off `shape`: on the forced-legacy path above, `shape` has
  // no usable fields and the old code read these two from the raw response.
  const features = new Set((bill.accessible_features || []).map(f => f.name));
  const hasStudio = features.has('studio');
  wavPath_ = decideWavRoute({ legacyFlag: LEGACY_WAV, features });
  usageBefore = bill.download_usage || null;
  if (usageBefore) {
    const u = usageBefore;
    log(`Downloads : ${u.current_period_downloads_used}/${u.current_period_downloads_limit} used this period` +
        (u.additional_download_remaining ? ` · +${u.additional_download_remaining} in a separate "additional" bucket, semantics unconfirmed, not counted by the guard` : ''));
  }
  log(`WAV route : ${wavPath_ === 'studio' ? 'Studio download endpoint (uncounted for Premier+Studio)' : 'legacy convert_wav + wav_file/'}`);
  if (!LEGACY_WAV && !hasStudio) console.error('  ⚠ this account has no Studio access — falling back to the legacy WAV route');

  ({ id: projectId, name: workspaceName } = await resolveWorkspace(WORKSPACE_Q));
  log(`✓ workspace "${workspaceName}" (${projectId})`);

  let clips = await listClips(projectId);
  log(`✓ ${clips.length} clips listed`);

  let selected = select(clips);
  if (!selected.length) throw new Error('nothing matched --only');
  if (ONLY) log(`  ${selected.length} selected by --only`);

  // Wait for rendering clips. Suno's listing is eventually consistent and a clip can sit in
  // `streaming` for a couple of minutes after its siblings finish — polling here is what lets
  // the skill be launched right after submit and still come back with everything.
  const pending = () => selected.filter(c => c.status !== 'complete' && c.status !== 'error');
  if (pending().length && !NO_WAIT && !DRY_RUN) {
    log(`  ${pending().length} still rendering — waiting (up to ${WAIT_TIMEOUT_MS / 60000} min)…`);
    const deadline = Date.now() + WAIT_TIMEOUT_MS;
    let consecutiveFailures = 0;
    while (pending().length && Date.now() < deadline) {
      await sleep(10000);
      // This is a poll over minutes, so a single transient failure is expected and must not abort
      // the run — listClips throws by design, which is right for the ONE listing the plan is built
      // from, but too harsh for ~120 repeats. Keep the last good list and try again; give up only
      // if the API stays down.
      try {
        clips = await listClips(projectId);
        selected = select(clips);
        consecutiveFailures = 0;
      } catch (e) {
        if (++consecutiveFailures >= 6) throw new Error(`the workspace listing has failed 6 times in a row while ` +
          `waiting for renders — last error: ${e.message}`);
        console.error(`  ⚠ listing hiccup (${consecutiveFailures}/6), retrying: ${e.message}`);
      }
    }
    if (pending().length) console.error(`  ⚠ ${pending().length} clip(s) still not complete after timeout — they will be skipped`);
    else log('  ✓ all rendered');
  }

  const { plan, warnings } = planFiles(selected, workspaceName, { maxFileChars: MAX_FILE_CHARS });
  // One line, not one per warning: the old code printed a single summary from a `dropped` flag.
  if (warnings.length) console.error('  ⚠ some paths exceeded 240 chars — workspace prefix dropped from those filenames');

  if (DRY_RUN) {
    log('');
    for (const p of plan) log(`  ${p.status.padEnd(9)} ${fmtDur(p.duration)}  ${p.file}.wav`);
    log('');
    log(`${plan.length} file(s) would be written to ${OUT_DIR}`);
    return;
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Resume: anything already on disk and verified is done. Sidecars are cheap — always rewrite.
  const todo = [];
  for (const p of plan) {
    if (p.status !== 'complete') {
      results.push({ ...brief(p), ok: false, error: `status=${p.status}` });
      failed++;
      continue;
    }
    const v = await verifyLocalWav(wavPath(p), p.duration, p.id);
    if (v.ok) {
      writeSidecar(p);
      results.push({ ...brief(p), ok: true, skipped: true, size: v.size });
      continue;
    }
    todo.push(p);
  }
  const skipped = results.filter(r => r.skipped).length;
  if (skipped) log(`✓ ${skipped} already on disk and verified — skipped`);
  if (!todo.length) { log('✓ nothing to download'); return; }

  // Quota guard. The legacy route is counted server-side (measured 2026-09-09: 2 clips →
  // downloads_used 0→2); a batch larger than the remaining allowance is refused there unless
  // --force. The Studio route is documented unlimited and measured uncounted, so it only informs.
  // (The reasoning, including why `additional_download_remaining` is deliberately not counted,
  // now lives with quotaGuard in extension/src/core/billing.mjs.)
  const guard = quotaGuard({ todoCount: todo.length, usage: usageBefore, route: wavPath_, force: FORCE });
  if (!guard.ok) {
    throw new Error(`${todo.length} clips to download but only ${guard.remaining} download(s) left this period on the legacy route — use the Studio route, --only to pick takes, or --force`);
  }

  // Kick off conversions. Studio: the first poll on an unconverted clip starts the render
  // server-side. Legacy: explicit convert_wav (204 = queued or already converted).
  log(`▶ preparing ${todo.length} WAV(s) via ${wavPath_} route…`);
  await pool(todo, 5, async p => {
    if (wavPath_ === 'studio') {
      const r = await apiRetry(page, `/api/studio/clip/${p.id}/download?format=wav`);
      if (r && r.__error && r.__error !== 429) p.convertError = r.__error;
    } else {
      const r = await apiRetry(page, `/api/gen/${p.id}/convert_wav/`, { method: 'POST' });
      if (r && r.__error) p.convertError = r.__error;
    }
  });
  const convFailed = todo.filter(p => p.convertError);
  if (convFailed.length) {
    console.error(`  ✗ ${convFailed.length} clip(s) refused (HTTP ${convFailed[0].convertError}) — WAV export needs a paid plan${wavPath_ === 'studio' ? '; try --legacy-wav' : ''}`);
  }

  // Download as each URL becomes ready, 8 in flight. A failed transfer retries with a FRESH
  // signed URL — the old one may have expired mid-batch, and reusing it just fails again.
  log(`▶ downloading (${todo.length} files, 8 in flight)…`);
  let n = 0;
  await pool(todo.filter(p => !p.convertError), 8, async p => {
    if (tripped) { results.push({ ...brief(p), ok: false, skippedByTripwire: true, error: 'not attempted — quota tripwire' }); failed++; return; }
    let lastErr = null;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const url = await waitWavUrl(p.id);
        await streamToFile(url, wavPath(p) + '.part');
        fs.renameSync(wavPath(p) + '.part', wavPath(p));
        const v = await verifyLocalWav(wavPath(p), p.duration, p.id);
        if (!v.ok) throw new Error(v.reason);
        writeSidecar(p);
        n++;
        log(`  ✓ ${String(n).padStart(3)}/${todo.length}  ${MB(v.size).padStart(7)}  ${fmtDur(p.duration)}  ${p.file}`);
        results.push({ ...brief(p), ok: true, size: v.size, attempts: attempt });
        await checkQuotaTripwire(n);
        return;
      } catch (e) {
        lastErr = e;
        try { fs.rmSync(wavPath(p) + '.part', { force: true }); } catch {}
        if (attempt < 3) await sleep(3000 * attempt);
      }
    }
    console.error(`  ✗ ${p.file}: ${lastErr && lastErr.message}`);
    results.push({ ...brief(p), ok: false, error: String(lastErr && lastErr.message || lastErr) });
    failed++;
  });
  for (const p of convFailed) {
    results.push({ ...brief(p), ok: false, error: `convert_wav HTTP ${p.convertError}` });
    failed++;
  }
}

function brief(p) {
  return { id: p.id, title: p.title, variant: p.variant, file: p.file + '.wav', duration: p.duration };
}

// ---------------------------------------------------------------- quota tripwire

/**
 * The Studio route is uncounted TODAY. That is a measurement, not a promise: Suno closed the
 * legacy route's counting gap within five days of the caps starting. If the same happens to this
 * route mid-batch, learning it from the closing summary means the month is already gone — 60 clips
 * is a whole Premier period. So re-read the allowance right after the first files land, and stop
 * the moment it moves. Blast radius becomes the ~8 transfers already in flight instead of 60.
 *
 * Checked at two points because the counter may be eventually consistent: one file might not have
 * registered yet when the first check runs.
 *
 * State (TRIPWIRE_AFTER / tripwireFired / tripped) lives in the top block — see the note there.
 *
 * The re-read has to be shape-checked HERE, before core's `tripwire()` sees it. That function
 * compares two numbers with `!(spent > 0)`, so a `download_usage` that came back `{}` or
 * non-numeric mid-batch yields `spent = NaN` and does NOT trip — the batch would keep spending
 * while nobody can tell whether downloads are being charged. The pre-core version stopped in that
 * case only by accident (its `spent <= 0` is false for NaN, so it fired with a "NaN download(s)
 * charged" message); this guard keeps the same outcome — stop — and says why instead. Unreadable
 * billing = stop, the same rule `billingShape` is built around.
 */
async function checkQuotaTripwire(doneCount) {
  if (tripped || FORCE || !usageBefore || wavPath_ !== 'studio') return;
  if (!TRIPWIRE_AFTER.includes(doneCount) || tripwireFired.has(doneCount)) return;
  tripwireFired.add(doneCount);

  const bill = await apiRetry(page, '/api/billing/info/');
  const now = bill && !bill.__error ? bill.download_usage : null;
  if (!now) return;               // a transient read failure is not evidence of charging
  if (typeof now.current_period_downloads_used !== 'number') {
    tripped = `billing re-read is unreadable (download_usage.current_period_downloads_used is not a number) ` +
      `— stopping rather than guessing whether downloads are being charged`;
    console.error(`\n✗ ${tripped}\n`);
    return;
  }
  const t = tripwire({ before: usageBefore, now });
  if (!t.tripped) return;
  const spent = t.spent;

  tripped = `the Studio route is being COUNTED — ${spent} download(s) charged after ${doneCount} file(s) ` +
    `(now ${now.current_period_downloads_used}/${now.current_period_downloads_limit}). Stopping so the rest ` +
    `of the batch does not spend the period's allowance. Re-check docs/2026-09-suno-download-limits.md; ` +
    `--only lets you fetch just the takes you need, --force overrides this stop.`;
  console.error(`\n✗ ${tripped}\n`);
}

// ---------------------------------------------------------------- workspace & clips

async function resolveWorkspace(q) {
  // The failed page throws HERE, inside the fetcher, rather than letting collectPages raise its
  // own generic message: a 429 or 5xx used to surface as "no workspace matches", sending the user
  // off to check a name that was never the problem, and that wording is worth keeping.
  const all = await collectPages(async pg => {
    const j = await apiRetry(page, `/api/project/me?page=${pg}&sort=created_at&show_trashed=false`);
    if (!j || j.__error) {
      throw new Error(`could not list workspaces (${j ? 'HTTP ' + j.__error : 'no response'}) — this is a ` +
        `connection problem, not a wrong name.`);
    }
    return j;
  }, { itemsOf: j => j.projects || [], totalOf: j => j.num_total_results, maxPages: 20 });

  const m = matchWorkspace(all, q);
  if (m.hit) return m.hit;
  if (m.error === 'duplicate') {
    console.error(`✗ ${m.candidates.length} workspaces are named exactly "${q}" — this script cannot tell them apart:`);
    for (const h of m.candidates) console.error(`   ${h.id}  (${h.clip_count} clips)`);
    throw new Error('duplicate workspace name');
  }
  if (m.error === 'none') throw new Error(`no workspace matches "${q}" (${all.length} workspaces checked)`);
  console.error(`✗ "${q}" matches ${m.candidates.length} workspaces — be more specific:`);
  for (const h of m.candidates) console.error(`   ${h.name}  (${h.clip_count} clips)`);
  throw new Error('ambiguous workspace');
}

/**
 * Every clip in the workspace.
 *
 * A failed page must THROW, not end the listing. Returning a short list quietly used to read as
 * "that is all of them": the caller saw nothing pending, printed "all rendered", then "nothing to
 * download", and exited 0 having fetched nothing — a silent no-op reported as success.
 */
async function listClips(pid) {
  // Same shape as resolveWorkspace: collectPages owns the walk and the de-duplication, the fetcher
  // owns the message. `sofar` mirrors collectPages' running count only so the "after N clip(s)"
  // half of that message survives the move.
  const seen = new Set();
  let sofar = 0;
  return collectPages(async pg => {
    const j = await apiRetry(page, `/api/project/${pid}?page=${pg}`);
    if (!j || j.__error) {
      throw new Error(`listing the workspace failed on page ${pg} (${j ? 'HTTP ' + j.__error : 'no response'})` +
        `${sofar ? ` after ${sofar} clip(s)` : ''} — stopping rather than treating a partial ` +
        `list as the whole workspace.`);
    }
    const got = (j.project_clips || []).map(pc => pc.clip).filter(Boolean);
    for (const c of got) if (!seen.has(c.id)) { seen.add(c.id); sofar++; }
    return { clips: got, clip_count: j.clip_count };
  }, { itemsOf: j => j.clips, totalOf: j => j.clip_count, maxPages: 60 });
}

/**
 * `--only`, with the CLI's own answer for an EMPTY selector list.
 *
 * `--only ","` parses to `[]`. The shared applyOnly treats `[]` as "no filter" and returns every
 * clip (documented divergence in extension/src/core/select.mjs — the extension's UI must never
 * hand it an empty tick list); the CLI has always exited with `nothing matched --only` instead,
 * so the empty case is decided here, before the call.
 */
function select(clips) {
  if (ONLY && !ONLY.length) return [];
  return applyOnly(clips, ONLY);
}

// ---------------------------------------------------------------- filenames

// planFiles / sanitize / fmtDur now come from the shared core — the naming rule is the one place
// where the Node runner and the extension must never disagree about the same clip.
// Hoisted `function`s below, not `const` arrows: the top-level try block runs `run()` before this
// part of the module is evaluated, and a const would sit in the temporal dead zone.
function wavPath(p) { return path.join(OUT_DIR, p.file + '.wav'); }

// ---------------------------------------------------------------- wav

/**
 * Resolve a fresh signed WAV URL (1 h TTL) for a clip. Called right before each transfer and
 * again on retry, never cached — a URL minted at the start of a long batch would be dead.
 */
async function waitWavUrl(id, timeoutMs = 4 * 60 * 1000) {
  return wavPath_ === 'studio' ? waitWavUrlStudio(id, timeoutMs) : waitWavUrlLegacy(id, timeoutMs);
}

// Studio route. The loop, the clock and the sleeps stay here; what each response MEANS is
// interpretStudioPoll in the shared core (a misread there silently turns "still rendering" into
// "give up"). "rate_limited" asks for a short, jittered backoff so the pool does not resynchronise.
async function waitWavUrlStudio(id, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const d = interpretStudioPoll(await apiRetry(page, `/api/studio/clip/${id}/download?format=wav`));
    if (d.kind === 'http') throw new Error(`studio download HTTP ${d.status}${d.detail ? ' ' + d.detail : ''}`);
    if (d.kind === 'rate_limited') { await sleep(1000 + Math.random() * 1000); continue; }
    if (d.kind === 'ready') return d.url;
    if (d.kind === 'error') throw new Error(`studio download failed: ${d.detail}`);
    await sleep(3000);
  }
  throw new Error('WAV render did not finish in time');
}

// Legacy route: wav_file/ answers 404 (or 200 {}) until convert_wav has produced the file, so a
// 404 is the normal "keep waiting" state — see interpretLegacyPoll.
async function waitWavUrlLegacy(id, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const d = interpretLegacyPoll(await apiRetry(page, `/api/gen/${id}/wav_file/`));
    if (d.kind === 'ready') return d.url;
    if (d.kind === 'http') throw new Error(`wav_file HTTP ${d.status}`);
    await sleep(5000);
  }
  throw new Error('WAV conversion did not finish in time');
}

/**
 * Stream one WAV to disk. The timeout is not optional: without it a stalled connection holds a
 * pool slot forever, and a background run simply never returns — no error, no notification,
 * nothing to act on. AbortSignal.timeout covers the whole transfer, headers and body.
 */
async function streamToFile(url, dest, timeoutMs = 10 * 60 * 1000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok || !res.body) throw new Error(`download HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(dest));
}

/**
 * The shared verifyWav (size vs duration, RIFF header, embedded clip id — see the core module for
 * what each check catches) over a file on disk. Everything it needs arrives through `readAt`, so
 * this wrapper owns the only part that is Node-specific: the file descriptor.
 *
 * The existence check stays here too: the core takes a size and a reader, which a missing file
 * cannot provide, and `missing` is the reason the resume path expects for "not downloaded yet".
 */
async function verifyLocalWav(file, duration, clipId) {
  if (!fs.existsSync(file)) return { ok: false, reason: 'missing' };
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  try {
    const readAt = (off, len) => {
      const buf = Buffer.alloc(len);
      const read = fs.readSync(fd, buf, 0, len, off);
      return read === len ? buf : buf.subarray(0, read);
    };
    return await verifyWav({ size, duration, clipId, readAt });
  } finally {
    fs.closeSync(fd);
  }
}

function writeSidecar(p) {
  fs.writeFileSync(path.join(OUT_DIR, p.file + '.json'), JSON.stringify(p.clip, null, 2));
}

// ---------------------------------------------------------------- result

function writeResult() {
  const ok = results.filter(r => r.ok).length;
  const out = {
    workspace: workspaceName, projectId, outDir: OUT_DIR,
    wavRoute: wavPath_,
    downloadUsage: { before: usageBefore, after: usageAfter },
    stoppedByQuotaTripwire: tripped || null,
    selected: results.length, ok, skipped: results.filter(r => r.skipped).length, failed,
    at: new Date().toISOString(),
    clips: results,
  };
  const file = path.join(OUT_DIR, '_download_result.json');
  try { fs.writeFileSync(file, JSON.stringify(out, null, 2)); } catch {}
  log('');
  log(`${failed ? '✗' : '✓'} ${ok}/${results.length} on disk and verified`);
  if (usageBefore && usageAfter) {
    const d = usageAfter.current_period_downloads_used - usageBefore.current_period_downloads_used;
    log(`  download allowance: ${usageAfter.current_period_downloads_used}/${usageAfter.current_period_downloads_limit} used` +
        (d ? `  (this run counted ${d})` : '  (this run was not counted)'));
  }
  if (failed) {
    // One line for the tripwire's skips — listing 50 identical "not attempted" rows buries the
    // real failures underneath them.
    for (const r of results.filter(r => !r.ok && !r.skippedByTripwire)) console.error(`   ✗ ${r.file}: ${r.error}`);
    const skipped = results.filter(r => r.skippedByTripwire).length;
    if (skipped) console.error(`   ⏹ ${skipped} not attempted — stopped by the quota tripwire (re-run to resume what is safe)`);
  }
  log(`  result → ${file}`);
}
