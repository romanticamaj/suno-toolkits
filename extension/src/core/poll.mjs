/**
 * Poll-response interpretation, 429 backoff and the concurrency pool — pure, environment-neutral.
 *
 * Extracted from skills/suno-download/scripts/download.mjs (waitWavUrlStudio / waitWavUrlLegacy)
 * and lib/session.mjs (apiRetry / pool). The waiting loops themselves stay with the caller,
 * because only the caller owns a clock; what is captured here is the decision each response
 * forces, which is where a misread silently turns "still rendering" into "give up".
 */

/**
 * Studio route: {ok, status:"processing"|"ready"|"error", download_url?, reason?, detail?}.
 * The endpoint renders the WAV itself on first request; "rate_limited" asks for a short backoff
 * (the caller sleeps 1–2 s at random so a pool of workers does not resynchronise).
 *
 * A null response is 'wait', not an error: the transport hiccupped, the render did not fail.
 *
 * @returns {{kind:'wait'|'ready'|'rate_limited'|'error'|'http', url?:string, status?:number, detail?:string}}
 */
export function interpretStudioPoll(r) {
  if (!r) return { kind: 'wait' };
  if (r.__error) {
    const out = { kind: 'http', status: r.__error };
    if (r.body) out.detail = String(r.body).slice(0, 80);
    return out;
  }
  if (r.reason === 'rate_limited') return { kind: 'rate_limited' };
  if (r.status === 'ready' && r.download_url) return { kind: 'ready', url: r.download_url };
  if (r.status === 'error') return { kind: 'error', detail: r.detail || r.message || 'unknown' };
  return { kind: 'wait' };
}

/**
 * Legacy route: wav_file/ answers 404 (or 200 {}) until convert_wav has produced the file, so a
 * 404 is the NORMAL state and must keep the loop waiting. Every other HTTP error is real.
 *
 * @returns {{kind:'wait'|'ready'|'http', url?:string, status?:number}}
 */
export function interpretLegacyPoll(r) {
  if (r && !r.__error && r.wav_file_url) return { kind: 'ready', url: r.wav_file_url };
  if (r && r.__error && r.__error !== 404) return { kind: 'http', status: r.__error };
  return { kind: 'wait' };
}

/**
 * `apiRetry`'s 429 backoff (2 s → 30 s, 6 tries), with the call and the clock injected. Suno's
 * studio-api throttles aggressive clients; use this for anything called in a loop or a pool.
 *
 * Note the tail: exactly as in lib/session.mjs, a 429 on the LAST try still sleeps before the
 * loop ends, so six 429s produce six waits and the final 429 is returned to the caller rather
 * than thrown. Kept identical on purpose — the two implementations must not diverge.
 *
 * @param {(attempt:number) => Promise<any>} call
 * @param {{sleep:(ms:number)=>Promise<void>, tries?:number}} o
 */
export async function withBackoff429(call, { sleep, tries = 6 }) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    last = await call(i);
    if (last && last.__error === 429) { await sleep(Math.min(2000 * 2 ** i, 30000)); continue; }
    return last;
  }
  return last;
}

/** Run `fn` over `items` with at most `limit` in flight. Results keep input order. */
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); }
  }));
  return out;
}
