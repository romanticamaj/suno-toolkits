/**
 * Shared numeric constants for the Suno download path (Node runner + Chrome extension).
 *
 * Environment-neutral: no I/O, no platform globals. See extension/src/core/README of the plan —
 * every file in this folder is loaded verbatim by Chrome as well as by Node.
 */

// Suno's lossless export is 48 kHz · 16-bit · stereo. Used to sanity-check a transfer's size
// against the clip's reported duration, so a truncated download is caught instead of kept.
export const BYTES_PER_SEC = 48000 * 2 * 2;
export const WAV_HEADER = 44;

// Concurrency. API calls are cheap and rate-limited; transfers are big and bandwidth-bound.
export const API_POOL = 5;

// DOWNLOAD_POOL is the EXTENSION's transfer concurrency, and it is deliberately NOT the Node
// runner's. Plan §3.6: "傳輸：6 in flight（Node 版 8）" — the extension shares the connection
// pool with the browsing session the user is actively using, and its writes go through a
// main-thread file stream, so 6 is the conservative value. The Node runner owns its whole
// process and keeps 8 (see the "8 in flight" literal in skills/suno-download/scripts/download.mjs);
// it must NOT be rewired to this constant when that script adopts this folder in Task 0.3 —
// doing so would silently slow the CLI down. Raise 6 only after a live smoke run says it is safe.
export const DOWNLOAD_POOL = 6;

// Waiting on Suno-side rendering.
export const RENDER_POLL_MS = 10_000;
export const RENDER_WAIT_DEFAULT_MIN = 20;

// A signed WAV URL is minted on demand; this is how long we wait for one to appear.
export const URL_WAIT_MS = 4 * 60 * 1000;
export const TRANSFER_TIMEOUT_MS = 10 * 60 * 1000;

// Quota tripwire: re-check the account's download counter after this many completed files, so a
// route that turns out to be metered stops the batch early instead of spending the whole period.
export const TRIPWIRE_AFTER = [1, 5];
