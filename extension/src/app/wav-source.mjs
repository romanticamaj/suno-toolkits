/**
 * Where a WAV comes from: start the render, then wait for Suno to hand back a signed URL.
 *
 * 站長決策 §0 principle 1 makes this the only place a download address is obtained, and it obtains
 * it exclusively from Suno's own endpoints — `/api/studio/clip/{id}/download?format=wav` on the
 * studio route, `/api/gen/{id}/convert_wav/` + `/api/gen/{id}/wav_file/` on the legacy one. The
 * URL is read out of the response and nothing else: never guessed from a clip id, never assembled
 * from a bucket name, never stored. There is no "force" or "bypass" path (principle 2), and every
 * call goes through the caller's signed-in session (principle 3).
 *
 * And never cached. A signed URL expires, so a transfer that fails twenty minutes into a batch
 * must come back here for a fresh one rather than retry a dead signature — which is why
 * `waitWavUrl` re-polls on every call instead of memoising per clip id. The engine calls it once
 * per attempt on purpose.
 *
 * `sleep`, `now` and `random` are injected so the whole 4-minute contract is testable in
 * milliseconds; `client` is the only way out to the network, and it owns the host.
 */
import { interpretStudioPoll, interpretLegacyPoll, pool as corePool } from '../core/poll.mjs';
import { API_POOL, URL_WAIT_MS } from '../core/constants.mjs';

// C11's cadences. Studio re-renders on demand and answers fast; legacy converts in the background
// and is polled more gently.
const STUDIO_POLL_MS = 3000;
const LEGACY_POLL_MS = 5000;
// A rate_limited answer is a *random* 1–2 s, not a fixed one: five pooled workers that all back
// off by the same amount would arrive together again on the next attempt and stay throttled.
const RATE_LIMIT_MIN_MS = 1000;
const RATE_LIMIT_SPREAD_MS = 1000;

/**
 * Spacing between conversion requests (owner, 2026-12-01: "不能太頻繁，怕使用者被 ban"). The
 * conversion runs on Suno's servers, so what this protects is the request rate their API sees,
 * not anything local. 100 takes cost roughly three extra minutes; the transfers are unaffected.
 */
export const KICK_GAP_MS = 1500;
export const KICK_JITTER_MS = 1000;

/**
 * The user pressed Stop. Named `AbortError` because that is what a cancelled `fetch` throws and
 * the engine already treats the two identically — a second vocabulary for the same event would
 * only be one more thing for a caller to forget.
 */
const abortError = () => Object.assign(new Error('the wait was stopped'), { name: 'AbortError' });

/**
 * A 401 here is the session, not the render. It is given the same `code` SunoClient.token() uses
 * so the engine can stop the run as RESUMABLE from either source: told as "studio download HTTP
 * 401" it would look like this one clip's problem, the batch would carry on, and every remaining
 * take would fail the same way while the user watched a progress bar fill with failures.
 */
const notSignedIn = (what, status) =>
  Object.assign(new Error(`${what} HTTP ${status} — not signed in`), { code: 'not-logged-in' });

const studioPath = (id) => `/api/studio/clip/${id}/download?format=wav`;
const legacyWaitPath = (id) => `/api/gen/${id}/wav_file/`;
const legacyKickPath = (id) => `/api/gen/${id}/convert_wav/`;

/**
 * C10 — start the conversion for every clip, `API_POOL` wide but spaced `KICK_GAP_MS` + jitter apart.
 *
 * Studio has no separate "convert" call: the first request for the download IS the trigger, so
 * this is the same path `waitWavUrl` then polls. A 429 there is deliberately not recorded —
 * `client.apiRetry` has already backed off six times, and the clip is throttled, not refused;
 * calling it a convertError would tell the user their plan cannot export WAV when it can.
 *
 * Legacy's kick-off is a one-shot POST, so any error (429 included) means the conversion was
 * never queued and has to be surfaced. 204 is a success — `api()` only reports `!ok` as
 * `__error`, so "queued or already converted" arrives as an empty `{}`.
 *
 * @param {{apiRetry:(path:string, init?:object)=>Promise<any>}} client
 * @param {'studio'|'legacy'} route
 * @param {string[]} clipIds
 * @returns {Promise<Record<string, number|null>>} clip id → convertError status, or null
 */
export async function kickOff(client, route, clipIds, {
  pool = corePool, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random, signal = null,
} = {}) {
  const out = {};
  // One shared gate: up to API_POOL requests may be outstanding, but they START one at a time,
  // KICK_GAP_MS + jitter apart. Without it a 100-take batch opened with five requests per instant.
  let gate = Promise.resolve();
  let first = true;
  const turn = () => {
    gate = gate.then(async () => {
      if (first) { first = false; return; }
      // The second argument names the wait for a test clock; a real sleep ignores it.
      if (!(signal && signal.aborted)) await sleep(KICK_GAP_MS + Math.floor(random() * KICK_JITTER_MS), 'kick-gap');
    });
    return gate;
  };
  await pool(clipIds, API_POOL, async (id) => {
    await turn();
    // Stop: send nothing more, and do not throw — the engine would report a throw as a failed
    // run, while the downloads after this already check the signal and end it as 'stopped'.
    if (signal && signal.aborted) { out[id] = null; return; }
    if (route === 'studio') {
      const r = await client.apiRetry(studioPath(id));
      out[id] = r && r.__error && r.__error !== 429 ? r.__error : null;
    } else {
      const r = await client.apiRetry(legacyKickPath(id), { method: 'POST' });
      out[id] = r && r.__error ? r.__error : null;
    }
  });
  return out;
}

/**
 * C11 — poll until Suno hands over a signed URL, or the deadline passes.
 *
 * The decision each response forces lives in core/poll.mjs; what is here is the clock, which is
 * the half that cannot be pure. A studio `status:'error'` and any non-404 HTTP answer are fatal
 * immediately: waiting out four minutes on a render that already failed just delays the report.
 *
 * @param {{apiRetry:(path:string, init?:object)=>Promise<any>}} client
 * @param {'studio'|'legacy'} route
 * @param {string} id
 * @param {AbortSignal} [o.signal] the user's Stop. Checked before every wait — without it this
 *   loop is the longest uninterruptible stretch in the whole engine (URL_WAIT_MS, four minutes),
 *   and Stop appears to do nothing for as long as it lasts.
 * @returns {Promise<string>} the signed URL, valid now and not stored anywhere
 */
export async function waitWavUrl(client, route, id, { sleep, now, random = Math.random, timeoutMs = URL_WAIT_MS, signal = null } = {}) {
  // Every pause goes through here, so there is exactly one place the signal can be forgotten.
  const pause = async (ms) => {
    if (signal && signal.aborted) throw abortError();
    await sleep(ms);
  };
  if (signal && signal.aborted) throw abortError();

  const deadline = now() + timeoutMs;
  while (now() < deadline) {
    if (route === 'studio') {
      const d = interpretStudioPoll(await client.apiRetry(studioPath(id)));
      if (d.kind === 'http') {
        if (d.status === 401) throw notSignedIn('studio download', d.status);
        throw new Error(`studio download HTTP ${d.status}${d.detail ? ' ' + d.detail : ''}`);
      }
      if (d.kind === 'rate_limited') { await pause(RATE_LIMIT_MIN_MS + Math.floor(random() * RATE_LIMIT_SPREAD_MS)); continue; }
      if (d.kind === 'ready') return d.url;
      if (d.kind === 'error') throw new Error(`studio download failed: ${d.detail}`);
      await pause(STUDIO_POLL_MS);
    } else {
      const d = interpretLegacyPoll(await client.apiRetry(legacyWaitPath(id)));
      if (d.kind === 'ready') return d.url;
      if (d.kind === 'http') {
        if (d.status === 401) throw notSignedIn('wav_file', d.status);
        throw new Error(`wav_file HTTP ${d.status}`);
      }
      await pause(LEGACY_POLL_MS);
    }
  }
  throw new Error(route === 'studio' ? 'WAV render did not finish in time' : 'WAV conversion did not finish in time');
}
