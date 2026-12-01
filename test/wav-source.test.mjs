/**
 * Unit tests for extension/src/app/wav-source.mjs — kicking off the WAV render and polling for
 * the signed URL, on both routes (U-27).
 *
 * Why this layer gets a fake-clock harness rather than a live run: every failure mode here is a
 * *timing* failure, and timing failures are invisible in a passing E2E. Sleeping 3 s where the
 * contract says 1–2 s resynchronises a pool of five workers onto the same rate-limited second.
 * Treating a legacy 404 as fatal aborts a clip that was merely still converting. Recording a 429
 * as a permanent `convertError` tells the user their plan does not allow WAV export when in fact
 * they just asked too fast. None of those throw on their own; all of them are asserted below by
 * pinning the exact sleep sequence, the exact paths and the exact throw text.
 *
 * `sleep`, `now` and `random` are injected (Global Constraints: extension/src/app/** must run
 * under node:test), which is what makes a 4-minute timeout a 5 ms test.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { kickOff, waitWavUrl, KICK_GAP_MS, KICK_JITTER_MS } from '../extension/src/app/wav-source.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.join(HERE, '..', 'extension', 'src', 'app', 'wav-source.mjs');

// ───────────────────────────────────────────────────────────────── fakes

/**
 * A client whose `apiRetry` replays a queued response per path and records every call.
 * The last queued response for a path repeats forever, so "always processing" needs one entry.
 */
function fakeClient(responses = {}) {
  const calls = [];
  const queues = new Map(Object.entries(responses).map(([k, v]) => [k, [...v]]));
  return {
    calls,
    apiRetry(path_, init) {
      calls.push({ path: path_, init });
      const q = queues.get(path_);
      if (!q || !q.length) return Promise.resolve(null);
      return Promise.resolve(q.length > 1 ? q.shift() : q[0]);
    },
  };
}

/** A clock: `sleep` records the requested ms and advances `now` by it. */
function fakeClock(start = 0) {
  let t = start;
  const slept = [];
  return {
    slept,
    now: () => t,
    sleep: async (ms) => {
      slept.push(ms);
      t += ms;
    },
  };
}

const STUDIO = (id) => `/api/studio/clip/${id}/download?format=wav`;
const LEGACY_WAIT = (id) => `/api/gen/${id}/wav_file/`;
const LEGACY_KICK = (id) => `/api/gen/${id}/convert_wav/`;

// ───────────────────────────────────────────────────────────────── waitWavUrl · studio

test('studio: polls past "processing" and returns the url, sleeping 3 s between attempts', async () => {
  const c = fakeClient({
    [STUDIO('abc')]: [
      { ok: true, status: 'processing' },
      { ok: true, status: 'processing' },
      { ok: true, status: 'ready', download_url: 'https://cdn.example/abc.wav' },
    ],
  });
  const clock = fakeClock();

  const url = await waitWavUrl(c, 'studio', 'abc', { sleep: clock.sleep, now: clock.now });

  assert.equal(url, 'https://cdn.example/abc.wav');
  assert.deepEqual(clock.slept, [3000, 3000]);
  assert.deepEqual(c.calls.map((x) => x.path), [STUDIO('abc'), STUDIO('abc'), STUDIO('abc')]);
});

test('studio: a rate_limited answer backs off 1–2 s at random, so a pool of workers does not resynchronise', async () => {
  const mk = async (random) => {
    const c = fakeClient({
      [STUDIO('r')]: [
        { ok: true, reason: 'rate_limited' },
        { ok: true, status: 'ready', download_url: 'u' },
      ],
    });
    const clock = fakeClock();
    await waitWavUrl(c, 'studio', 'r', { sleep: clock.sleep, now: clock.now, random });
    return clock.slept;
  };

  assert.deepEqual(await mk(() => 0), [1000]);
  assert.deepEqual(await mk(() => 0.999), [1999]);
});

test('studio: a server-side render error throws immediately rather than burning the 4-minute budget', async () => {
  const c = fakeClient({ [STUDIO('e')]: [{ ok: false, status: 'error', detail: 'x' }] });
  const clock = fakeClock();

  await assert.rejects(
    () => waitWavUrl(c, 'studio', 'e', { sleep: clock.sleep, now: clock.now }),
    /^Error: studio download failed: x$/,
  );
  assert.deepEqual(clock.slept, []);
});

test('studio: an HTTP error throws with the status and the body excerpt, so a 403 is diagnosable', async () => {
  const c = fakeClient({ [STUDIO('h')]: [{ __error: 403, body: 'nope' }] });
  const clock = fakeClock();

  await assert.rejects(
    () => waitWavUrl(c, 'studio', 'h', { sleep: clock.sleep, now: clock.now }),
    /^Error: studio download HTTP 403 nope$/,
  );
  assert.deepEqual(clock.slept, []);
});

test('studio: gives up after the deadline with the render-timeout message', async () => {
  const c = fakeClient({ [STUDIO('t')]: [{ ok: true, status: 'processing' }] });
  const clock = fakeClock(0);

  await assert.rejects(
    () => waitWavUrl(c, 'studio', 't', { sleep: clock.sleep, now: clock.now, timeoutMs: 10_000 }),
    /^Error: WAV render did not finish in time$/,
  );
  // now = 0, 3000, 6000, 9000 are all under the deadline; 12000 is not.
  assert.deepEqual(clock.slept, [3000, 3000, 3000, 3000]);
  assert.equal(c.calls.length, 4);
});

// ───────────────────────────────────────────────────────────────── waitWavUrl · legacy

test('legacy: a 404 is the normal "not converted yet" answer and keeps the loop waiting 5 s', async () => {
  const c = fakeClient({
    [LEGACY_WAIT('L')]: [
      { __error: 404 },
      { __error: 404 },
      { __error: 404 },
      { wav_file_url: 'https://cdn.example/L.wav' },
    ],
  });
  const clock = fakeClock();

  const url = await waitWavUrl(c, 'legacy', 'L', { sleep: clock.sleep, now: clock.now });

  assert.equal(url, 'https://cdn.example/L.wav');
  assert.deepEqual(clock.slept, [5000, 5000, 5000]);
  assert.deepEqual(new Set(c.calls.map((x) => x.path)), new Set([LEGACY_WAIT('L')]));
});

test('legacy: a non-404 HTTP error is real and throws', async () => {
  const c = fakeClient({ [LEGACY_WAIT('x')]: [{ __error: 500 }] });
  const clock = fakeClock();

  await assert.rejects(
    () => waitWavUrl(c, 'legacy', 'x', { sleep: clock.sleep, now: clock.now }),
    /^Error: wav_file HTTP 500$/,
  );
  assert.deepEqual(clock.slept, []);
});

test('legacy: gives up after the deadline with the conversion-timeout message', async () => {
  const c = fakeClient({ [LEGACY_WAIT('t')]: [{ __error: 404 }] });
  const clock = fakeClock(0);

  await assert.rejects(
    () => waitWavUrl(c, 'legacy', 't', { sleep: clock.sleep, now: clock.now, timeoutMs: 10_000 }),
    /^Error: WAV conversion did not finish in time$/,
  );
  assert.deepEqual(clock.slept, [5000, 5000]);
  assert.equal(c.calls.length, 2);
});

test('the url is never cached: a second wait re-polls for a freshly signed url', async () => {
  const c = fakeClient({
    [STUDIO('n')]: [{ ok: true, status: 'ready', download_url: 'https://cdn.example/n.wav?sig=1' }],
  });
  const clock = fakeClock();

  const a = await waitWavUrl(c, 'studio', 'n', { sleep: clock.sleep, now: clock.now });
  const b = await waitWavUrl(c, 'studio', 'n', { sleep: clock.sleep, now: clock.now });

  assert.equal(a, b);
  // Two calls, not one: a signed url expires, and a retried transfer must mint a new one.
  assert.equal(c.calls.length, 2);
});

// ───────────────────────────────────────────────────────────────── kickOff

test('kickOff studio: records non-429 HTTP errors only, five wide', async () => {
  const c = fakeClient({
    [STUDIO('a')]: [{ ok: true, status: 'processing' }],
    [STUDIO('b')]: [{ __error: 403 }],
    [STUDIO('c')]: [{ __error: 429 }],
  });
  const seen = [];
  const spyPool = (items, limit, fn) => {
    seen.push(limit);
    return Promise.all(items.map((it, i) => fn(it, i)));
  };

  const out = await kickOff(c, 'studio', ['a', 'b', 'c'], { pool: spyPool, sleep: async () => {} });

  // A 429 is "ask again later", not "your plan cannot export WAV" — apiRetry already backed off
  // six times, and marking it a convertError would abort a clip that is merely throttled.
  assert.deepEqual(out, { a: null, b: 403, c: null });
  assert.deepEqual(seen, [5]);
  assert.deepEqual(c.calls.map((x) => x.path), [STUDIO('a'), STUDIO('b'), STUDIO('c')]);
  assert.deepEqual(c.calls.map((x) => x.init), [undefined, undefined, undefined]);
});

test('kickOff legacy: POSTs convert_wav and records any HTTP error (204 arrives as {} and is fine)', async () => {
  const c = fakeClient({
    [LEGACY_KICK('a')]: [{}], // 204 queued/already converted: api() only reports !ok as __error
    [LEGACY_KICK('b')]: [{ __error: 402 }],
    [LEGACY_KICK('c')]: [{ __error: 429 }],
  });

  const out = await kickOff(c, 'legacy', ['a', 'b', 'c'], { sleep: async () => {} });

  // Unlike studio, the legacy kick-off is a one-shot POST: a 429 here means the conversion was
  // never queued, so it has to be reported rather than silently waited out.
  assert.deepEqual(out, { a: null, b: 402, c: 429 });
  assert.deepEqual(c.calls.map((x) => x.path), [LEGACY_KICK('a'), LEGACY_KICK('b'), LEGACY_KICK('c')]);
  for (const call of c.calls) assert.equal(call.init.method, 'POST');
});

// ─────────────────────────────────────── kickOff · spacing (don't look like a flood to Suno)

test('kickOff spaces the conversion requests: none for the first, then gap + jitter before each', async () => {
  const log = [];
  const c = {
    apiRetry(p) { log.push(`call ${p.split('/')[4]}`); return Promise.resolve({ ok: true, status: 'processing' }); },
  };
  const sleep = async (ms) => { log.push(`sleep ${ms}`); };

  await kickOff(c, 'studio', ['a', 'b', 'c', 'd'], { sleep, random: () => 0.5 });

  // Five workers may be in flight, but they START one at a time: every request after the first
  // waits its turn at one shared gate, so 100 takes are ~1.5–2.5 s apart, not five per instant.
  const gap = KICK_GAP_MS + Math.floor(0.5 * KICK_JITTER_MS);
  assert.deepEqual(log, ['call a', `sleep ${gap}`, 'call b', `sleep ${gap}`, 'call c', `sleep ${gap}`, 'call d']);
  assert.ok(KICK_GAP_MS >= 1500, 'at least 1.5 s between conversion requests');
  assert.ok(KICK_JITTER_MS >= 1000, 'with up to 1 s of jitter, so the spacing is not a fixed beat');
});

test('kickOff after Stop sends no further conversion requests and does not throw', async () => {
  const ac = new AbortController();
  const called = [];
  const c = {
    apiRetry(p) {
      const id = p.split('/')[4];
      called.push(id);
      if (id === 'b') ac.abort();
      return Promise.resolve({ ok: true, status: 'processing' });
    },
  };

  const out = await kickOff(c, 'studio', ['a', 'b', 'c', 'd'], { sleep: async () => {}, signal: ac.signal });

  // Throwing here would reach the engine as a fatal error and paint a Stop as a failed run; the
  // downloads after it already check the signal, so returning quietly ends the run as 'stopped'.
  assert.deepEqual(called, ['a', 'b']);
  assert.deepEqual(out, { a: null, b: null, c: null, d: null });
});

test('the engine hands kickOff its clock and the Stop signal', () => {
  const src = fs.readFileSync(path.join(HERE, '..', 'extension', 'src', 'app', 'engine.mjs'), 'utf8');
  assert.match(src, /kickOff\(client, route, todo\.map\(\(p\) => p\.id\), \{ sleep, random, signal \}\)/);
});

// ───────────────────────────────────────────────────────────────── source-level guarantees

test('wav-source imports only the pure core, logs nothing, and hard-codes no host', () => {
  const src = fs.readFileSync(SOURCE_PATH, 'utf8');
  const imports = [...src.matchAll(/^import .* from '(.+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['../core/constants.mjs', '../core/poll.mjs']);
  assert.equal(/console\./.test(src), false, 'no console.* in app code');
  // §0 principle 1: paths are relative and the client owns the host — no url is ever built here.
  assert.equal(/https?:\/\//.test(src.replace(/^\s*\*.*$/gm, '')), false, 'no url literals');
});

// ───────────────────────────────────────────────── waitWavUrl · the user pressed Stop

test('an already-aborted signal ends the wait before the first poll, so Stop is not a four-minute wait', async () => {
  // Without this the engine's only abort check is between ATTEMPTS, and an attempt parked in this
  // loop runs the whole URL_WAIT_MS budget — the user watches a "Stopped" button do nothing for
  // four minutes and concludes the extension is hung.
  const c = fakeClient({ [STUDIO('abc')]: [{ ok: true, status: 'processing' }] });
  const clock = fakeClock();
  const ac = new AbortController();
  ac.abort();

  await assert.rejects(
    () => waitWavUrl(c, 'studio', 'abc', { sleep: clock.sleep, now: clock.now, signal: ac.signal }),
    (e) => e.name === 'AbortError',
  );
  assert.deepEqual(c.calls, [], 'not one API call is spent on a run that is already over');
});

test('an abort during a poll ends the wait before the next sleep, not at the deadline', async () => {
  const ac = new AbortController();
  const c = fakeClient({ [STUDIO('abc')]: [{ ok: true, status: 'processing' }] });
  const inner = c.apiRetry.bind(c);
  c.apiRetry = (p, init) => {
    ac.abort();                       // the user presses Stop while this poll is in flight
    return inner(p, init);
  };
  const clock = fakeClock();

  await assert.rejects(
    () => waitWavUrl(c, 'studio', 'abc', { sleep: clock.sleep, now: clock.now, signal: ac.signal }),
    (e) => e.name === 'AbortError',
  );
  assert.equal(c.calls.length, 1, 'one poll, then out');
  assert.deepEqual(clock.slept, [], 'the 3 s poll gap is never entered');
});

test('legacy: an abort ends that wait too — both routes answer Stop the same way', async () => {
  const ac = new AbortController();
  const c = fakeClient({ [LEGACY_WAIT('abc')]: [{ __error: 404 }] });
  const inner = c.apiRetry.bind(c);
  c.apiRetry = (p, init) => { ac.abort(); return inner(p, init); };
  const clock = fakeClock();

  await assert.rejects(
    () => waitWavUrl(c, 'legacy', 'abc', { sleep: clock.sleep, now: clock.now, signal: ac.signal }),
    (e) => e.name === 'AbortError',
  );
  assert.deepEqual(clock.slept, []);
});

// ─────────────────────────────────────────── waitWavUrl · the session, not the render

test('studio: a 401 is a signed-out session and says so in a code — "render failed" would be a lie', async () => {
  // The engine branches on the code: a signed-out run must stop as resumable, whereas a genuine
  // render failure is this one clip's problem and the rest of the batch carries on.
  const c = fakeClient({ [STUDIO('abc')]: [{ __error: 401, body: 'no-token' }] });
  const clock = fakeClock();
  await assert.rejects(
    () => waitWavUrl(c, 'studio', 'abc', { sleep: clock.sleep, now: clock.now }),
    (e) => e.code === 'not-logged-in' && /401/.test(e.message),
  );
});

test('legacy: a 401 carries the same code, so neither route can strand a signed-out run', async () => {
  const c = fakeClient({ [LEGACY_WAIT('abc')]: [{ __error: 401, body: 'no-token' }] });
  const clock = fakeClock();
  await assert.rejects(
    () => waitWavUrl(c, 'legacy', 'abc', { sleep: clock.sleep, now: clock.now }),
    (e) => e.code === 'not-logged-in',
  );
});
