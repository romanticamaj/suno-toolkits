/**
 * Integration tests for extension/src/app/engine.mjs — the whole download run (I-1…I-13, I-16,
 * I-17), driven by fakes and a fake clock, with nothing on the network and nothing on disk.
 *
 * Why integration and not units: every contract this file guards is about ORDER and STATE ACROSS
 * STEPS, and each one has a matching silent failure in download.mjs's history.
 *   - a clip that is still rendering when the listing is first read (C5) — miss it and the run
 *     reports success having downloaded three of four takes;
 *   - a file already on disk that is actually half a WAV (C7) — trust the resume and the user
 *     keeps a truncated file forever, because every later run skips it too;
 *   - a signed URL reused on retry (C12) — it has expired, so attempt 2 and 3 fail the same way
 *     and the clip is reported as a server problem;
 *   - the allowance moving mid-batch (C15) — learning that from the closing summary means the
 *     month is already spent.
 * None of those throw on their own. They are only visible as a sequence, which is what a fake
 * client that counts its own calls can be asked about afterwards.
 *
 * 站長決策 §0 is asserted structurally at the bottom: the engine's source must contain
 * `force: false` and `legacyFlag: false` as literals, and must import nothing but core and
 * wav-source — an extension that can be talked into bypassing the guard is the failure mode that
 * costs real money.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { run, STOP_REASONS } from '../extension/src/app/engine.mjs';
import { newJob, toResultFile } from '../extension/src/core/job.mjs';
import { MemOutputDir } from './helpers/mem-output-dir.mjs';
import {
  fakeClient, fakeFetchWav, fixtureClips, billingWith, wavBytes, WORKSPACE, CLIP_IDS,
  PROJECT_PAGE1,
} from './helpers/fake-suno.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.join(HERE, '..', 'extension', 'src', 'app', 'engine.mjs');
const UI_PATH = path.join(HERE, '..', 'extension', 'src', 'app', 'ui.mjs');
const DOWNLOAD_MJS = path.join(HERE, '..', 'skills', 'suno-download', 'scripts', 'download.mjs');
const SAMPLE_PATH = path.join(HERE, 'fixtures', 'result', 'node_download_result.sample.json');

const [A, B, C, D] = CLIP_IDS;            // Night Air a/b, Emberlight (streaming), untitled

/** What planFiles names them — pinned here so a naming regression fails loudly, not silently. */
const FILE = {
  [A]: 'Lakeside Nocturne - Night Air_a',
  [B]: 'Lakeside Nocturne - Night Air_b',
  [C]: 'Lakeside Nocturne - Emberlight_a',
  [D]: 'Lakeside Nocturne - (untitled)_a',
};
const wav = (id) => `${FILE[id]}.wav`;
const json = (id) => `${FILE[id]}.json`;
const RESULT = '_download_result.json';

// ───────────────────────────────────────────────────────────────── harness

/** A clock whose `sleep` is instant and recorded, optionally parked on a barrier the test owns. */
function mkClock(barrier = null) {
  let t = 0;
  const slept = [];
  // The spacing between conversion requests (wav-source KICK_GAP_MS) is kept apart: it is not a
  // poll or a backoff, every pinned `slept` sequence below predates it, and it must not stall on
  // a test's barrier — that barrier exists to park retry backoffs, not the kick-off.
  const kickGaps = [];
  return {
    slept,
    kickGaps,
    now: () => t,
    sleep: async (ms, why) => {
      if (why === 'kick-gap') { kickGaps.push(ms); t += ms; return; }
      slept.push(ms);
      t += ms;
      if (barrier) await barrier.promise;
    },
  };
}

/**
 * A barrier that a test opens from `onChange`. The unref'd timer is a deadman's switch: if the
 * engine never reaches the state the test is waiting for, the run finishes and the assertions
 * report what actually happened instead of the suite hanging forever.
 */
function mkBarrier(ms = 2000) {
  let open;
  const promise = new Promise((r) => { open = r; });
  setTimeout(() => open(), ms).unref();
  return { promise, open: () => open() };
}

/**
 * MemOutputDir plus the two behaviours of the REAL HandleOutputDir that the engine has to cope
 * with: `writeStream()` creates the entry the moment it is called (so a failed transfer leaves a
 * 0-byte file unless the engine removes it), and every removal is recorded so "the engine cleaned
 * up after itself" is assertable rather than inferred from an empty Map.
 */
function mkOut() {
  const out = new MemOutputDir();
  const openStream = out.writeStream.bind(out);
  const removeFile = out.remove.bind(out);
  out.removed = [];
  out.writeStream = async (name) => {
    if (!out.files.has(name)) out.files.set(name, new Uint8Array(0));
    return openStream(name);
  };
  out.remove = async (name) => {
    out.removed.push(name);
    return removeFile(name);
  };
  return out;
}

const mkJob = (options = {}) => newJob({
  workspace: WORKSPACE, outDirName: 'memory', options, version: '1.0.0', now: 0, id: 'job-1',
});

/** Phases in the order the UI would have painted them, de-duplicated. */
function phaseRecorder() {
  const phases = [];
  return {
    phases,
    onChange: (j) => {
      if (phases[phases.length - 1] !== j.phase) phases.push(j.phase);
    },
  };
}

const resultOf = (out) => JSON.parse(new TextDecoder().decode(out.files.get(RESULT)));
const sidecarOf = (out, id) => JSON.parse(new TextDecoder().decode(out.files.get(json(id))));

// ───────────────────────────────────────────────────────────────── 1. happy path

test('a clip still rendering at listing time is waited for, then the whole batch lands verified', async () => {
  // C5: Emberlight is `streaming` in the fixture and only reads `complete` on the third listing,
  // which is exactly the case that used to be reported as a successful 3-of-4 run.
  const client = fakeClient({ completeFromListCall: 3 });
  const out = mkOut();
  const clock = mkClock();
  const rec = phaseRecorder();
  const fetchWav = fakeFetchWav(client);

  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, random: () => 0.5, version: '1.0.0',
  }, { onChange: rec.onChange });

  assert.equal(job.phase, 'done');
  assert.deepEqual(clock.slept, [10000, 10000], 'one 10 s render poll per listing, no more');
  for (const id of CLIP_IDS) assert.equal(job.clips[id].status, 'ok', `${FILE[id]} should be ok`);

  // 4 WAVs + 4 sidecars + the result file, and nothing else.
  assert.deepEqual(
    [...out.files.keys()].sort(),
    [RESULT, ...CLIP_IDS.map(wav), ...CLIP_IDS.map(json)].sort(),
  );

  const res = resultOf(out);
  assert.equal(res.ok, 4);
  assert.equal(res.selected, 4);
  assert.equal(res.wavRoute, 'studio');
  assert.equal(res.stoppedByQuotaTripwire, null);

  // C10: kickOff hits each clip's download endpoint exactly once; the second hit is waitWavUrl's
  // single `ready` poll. Two per clip is the proof that no id was kicked off twice or skipped.
  for (const id of CLIP_IDS) assert.equal(client.studioPolls.get(id), 2, `studio polls for ${id}`);

  // C16: the sidecar is the clip object verbatim — including the status it had when finally listed.
  assert.deepEqual(sidecarOf(out, C), client.servedClip(C));
  assert.equal(sidecarOf(out, C).status, 'complete');
  assert.deepEqual(sidecarOf(out, D), client.servedClip(D));
  assert.equal(sidecarOf(out, D).title, null, 'the untitled clip keeps its null title in metadata');

  // 'idle' never reaches onChange: the first event the app sees is the run actually starting.
  assert.deepEqual(rec.phases, [
    'billing', 'listing', 'waiting', 'planning', 'resuming', 'preparing', 'downloading',
    'finishing', 'done',
  ]);
});

// ───────────────────────────────────────────────────────────────── 2. resume

test('a verified file on disk is skipped and a truncated one is downloaded again (C7)', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();

  out.files.set(wav(A), wavBytes(client, A));                       // whole and stamped: skip it
  out.files.set(wav(B), wavBytes(client, B, { truncateTo: 150000 })); // half a WAV: fetch it again
  // Sidecars are cheap and always rewritten — a stale one from an older run must not survive.
  await out.writeText(json(A), '{"stale":true}');
  await out.writeText(json(B), '{"stale":true}');

  const fetchWav = fakeFetchWav(client);
  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.clips[A].status, 'skipped');
  assert.equal(job.clips[B].status, 'ok');
  assert.equal(job.clips[B].attempts, 1);
  assert.equal(fetchWav.calls.filter((c) => c.id === A).length, 0, 'the good file is never fetched');
  assert.equal(client.studioPolls.get(A) ?? 0, 0, 'a skipped clip is not even kicked off');

  assert.deepEqual(sidecarOf(out, A), client.servedClip(A), 'the skipped clip rewrites its sidecar');
  assert.deepEqual(sidecarOf(out, B), client.servedClip(B));

  const res = resultOf(out);
  assert.equal(res.ok, 4);
  assert.equal(res.skipped, 1);
});

// ───────────────────────────────────────────────────────────────── 3. retry with a fresh URL

test('a truncated transfer retries with a freshly minted URL and leaves no half file (C12, C13)', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();
  const fetchWav = fakeFetchWav(client, (id, n) => (id === A && n === 1 ? 'truncated' : 'ok'));

  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.clips[A].status, 'ok');
  assert.equal(job.clips[A].attempts, 2);
  assert.ok(clock.slept.includes(3000), 'the first retry waits 3000 ms');

  // The URL is re-minted per attempt, never cached: 1 kickOff + 2 waits = 3 polls for this clip.
  assert.equal(client.studioPolls.get(A), 3);
  const urls = fetchWav.calls.filter((c) => c.id === A).map((c) => c.url);
  assert.equal(urls.length, 2);
  assert.equal(new Set(urls).size, 2, 'the second attempt used a different signature, not the dead one');

  // Nothing half-written survives: the failed attempt's file was removed, the good one is whole.
  assert.ok(out.removed.includes(wav(A)));
  assert.equal((await out.stat(wav(A))).size, wavBytes(client, A).length);
});

// ───────────────────────────────────────────────────────────────── 4. three truncations

test('three truncated attempts fail the clip and delete the last partial file', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();
  const fetchWav = fakeFetchWav(client, (id) => (id === A ? 'truncated' : 'ok'));

  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.clips[A].status, 'failed');
  assert.equal(job.clips[A].attempts, 3);
  assert.match(job.clips[A].error, /truncated/);
  assert.equal(await out.stat(wav(A)), null, 'no 0-byte or partial file is left behind');
  assert.equal(out.files.has(json(A)), false, 'a failed clip gets no sidecar');
  assert.deepEqual(clock.slept, [3000, 6000], 'backoff is 3000 × attempt, and none after the last');
  assert.equal(resultOf(out).failed, 1);
});

// ───────────────────────────────────────────────────────────────── 5. the wrong take

test('a WAV stamped with another clip id is refused — size alone would have passed it', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();
  const fetchWav = fakeFetchWav(client, (id) => (id === A ? 'wrong-take' : 'ok'));

  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.clips[A].status, 'failed');
  assert.match(job.clips[A].error, /different take/);
  assert.equal(await out.stat(wav(A)), null);
});

// ───────────────────────────────────────────────────────────────── 6. billing unreadable

test('a billing response of the wrong shape stops the run before anything is spent (C8)', async () => {
  // A 200 whose shape drifted is the dangerous one: a missing accessible_features reads exactly
  // like "no Studio access" and would silently pick the COUNTED route.
  const client = fakeClient({ billing: () => ({ accessible_features: 'nope' }) });
  const out = mkOut();
  const clock = mkClock();
  const rec = phaseRecorder();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, { onChange: rec.onChange });

  assert.equal(job.phase, 'failed');
  assert.match(job.fatal, /unreadable/);
  assert.equal(job.wavRoute, null);
  assert.equal(client.listings, 0, 'the workspace was never listed');

  // The result file is still written — the UI reads the reason out of it (documented divergence
  // from download.mjs, which has no file to show when it dies this early).
  assert.deepEqual([...out.files.keys()], [RESULT]);
  const res = resultOf(out);
  assert.deepEqual(res.clips, []);
  assert.equal(res.selected, 0);
  assert.ok(rec.phases.includes('failed'));
});

// ───────────────────────────────────────────────────────────────── 7. the legacy allowance

test('on the legacy route a batch larger than the allowance is refused, and a fitting one runs (C9)', async () => {
  const noStudio = { features: ['stems'], used: 58, limit: 60 };   // 2 left, 4 wanted
  const client = fakeClient({ completeFromListCall: 1, billing: () => billingWith(noStudio) });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.wavRoute, 'legacy');
  assert.equal(job.phase, 'failed');
  assert.match(job.fatal, /2 download\(s\) left this period, 4 needed/);
  assert.equal(client.convertPosts.size, 0, 'nothing was converted');

  // The same batch with exactly enough allowance goes through, on the legacy endpoints.
  const client2 = fakeClient({ completeFromListCall: 1, billing: () => billingWith({ ...noStudio, used: 56 }) });
  const out2 = mkOut();
  const clock2 = mkClock();
  const job2 = await run(mkJob(), {
    client: client2, out: out2, fetchWav: fakeFetchWav(client2), sleep: clock2.sleep, now: clock2.now, version: '1.0.0',
  }, {});

  assert.equal(job2.phase, 'done');
  assert.equal(resultOf(out2).ok, 4);
  assert.equal(client2.convertPosts.size, 4, 'legacy kick-off POSTs convert_wav once per clip');
});

// ───────────────────────────────────────────────────────────────── 8. the quota tripwire

test('the allowance moving after the first file stops the batch and marks the rest not-attempted (C15)', async () => {
  const barrier = mkBarrier();
  // Read 1 is the pre-flight; from read 2 the counter has moved by one — the Studio route turning
  // out to be metered, which is the whole reason this tripwire exists.
  const client = fakeClient({
    completeFromListCall: 1,
    billing: (read) => billingWith({ used: read === 1 ? 3 : 4 }),
  });
  const out = mkOut();
  const clock = mkClock(barrier);
  // Every clip but A fails its first attempt, so it is parked in the retry backoff (on the
  // barrier) while A lands and the re-read fires. That makes the ordering deterministic instead
  // of depending on how the pool happens to interleave.
  const fetchWav = fakeFetchWav(client, (id, n) => (id === A || n > 1 ? 'ok' : { status: 500 }));

  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, { onChange: (j) => { if (j.tripped) barrier.open(); } });

  assert.ok(job.tripped, 'the run records why it stopped');
  assert.match(job.tripped, /COUNTED/);
  assert.equal(job.clips[A].status, 'ok');
  for (const id of [B, C, D]) assert.equal(job.clips[id].status, 'not-attempted', `${FILE[id]}`);

  const res = resultOf(out);
  assert.equal(typeof res.stoppedByQuotaTripwire, 'string');
  assert.equal(res.ok, 1);
  assert.equal(res.failed, 3, 'not-attempted counts as failed, exactly as download.mjs counts it');
  assert.ok(res.clips.every((c) => c.ok || c.skippedByTripwire));
});

// ───────────────────────────────────────────────────────────────── 9. conversion refused

test('a clip whose conversion is refused fails alone, the rest of the batch still runs (C10)', async () => {
  const client = fakeClient({
    completeFromListCall: 1,
    studio: (id) => (id === A ? { __error: 403, body: 'upgrade required' } : null),
  });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.clips[A].status, 'failed');
  assert.equal(job.clips[A].error, 'convert_wav HTTP 403');
  assert.equal(client.studioPolls.get(A), 1, 'a refused clip is not then polled for a URL');
  assert.equal(clock.kickGaps.length, 3, 'four conversion requests, spaced: a gap before each but the first');
  for (const id of [B, C, D]) assert.equal(job.clips[id].status, 'ok');
  assert.equal(resultOf(out).ok, 3);
});

// ───────────────────────────────────────────────────────────────── 10. render wait timeout

test('a clip that never finishes rendering is skipped with its status, not silently dropped (C5)', async () => {
  const client = fakeClient({ completeFromListCall: 0 });   // Emberlight streams forever
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob({ waitTimeoutMin: 0.01 }), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.phase, 'done');
  assert.equal(job.clips[C].status, 'failed');
  assert.equal(job.clips[C].error, 'status=streaming');
  for (const id of [A, B, D]) assert.equal(job.clips[id].status, 'ok');
  assert.equal(out.files.has(wav(C)), false);
});

// ───────────────────────────────────────────────────────────────── 11. the listing goes down

test('six listing failures in a row abort the wait; five do not (C5)', async () => {
  const down = fakeClient({ completeFromListCall: 0, listFail: (n) => (n >= 2 && n <= 7 ? 500 : null) });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob(), {
    client: down, out, fetchWav: fakeFetchWav(down), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.phase, 'failed');
  assert.match(job.fatal, /6 times/);

  // Five hiccups then a good listing: a poll over minutes must survive transient failures.
  const flaky = fakeClient({ completeFromListCall: 7, listFail: (n) => (n >= 2 && n <= 6 ? 500 : null) });
  const out2 = mkOut();
  const clock2 = mkClock();
  const job2 = await run(mkJob(), {
    client: flaky, out: out2, fetchWav: fakeFetchWav(flaky), sleep: clock2.sleep, now: clock2.now, version: '1.0.0',
  }, {});

  assert.equal(job2.phase, 'done');
  assert.equal(resultOf(out2).ok, 4);
});

// ───────────────────────────────────────────────────────────────── 12. dry run

test('a dry run plans the filenames and writes absolutely nothing (C19)', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();
  const rec = phaseRecorder();

  const job = await run(mkJob({ dryRun: true }), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, { onChange: rec.onChange });

  assert.equal(job.phase, 'done');
  assert.equal(out.files.size, 0, 'not even the result file');
  assert.equal(job.order.length, 4);
  for (const id of CLIP_IDS) {
    assert.equal(job.clips[id].status, 'pending');
    assert.equal(job.clips[id].file, FILE[id]);
  }
  assert.ok(rec.phases.includes('planning'));
  assert.equal(rec.phases.includes('downloading'), false);
  assert.equal(rec.phases.includes('preparing'), false);
  assert.equal(client.studioPolls.size, 0, 'nothing was converted and nothing was fetched');
});

// ───────────────────────────────────────────────────────────────── 13. cancellation

test('an abort mid-batch keeps what landed, cleans up what did not, and still writes the result', async () => {
  const barrier = mkBarrier();
  const controller = new AbortController();
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();
  // A lands; the others are held until the abort, then their transfer dies the way a real aborted
  // one does — after the output stream has been opened, which is what leaves a 0-byte file.
  const fetchWav = fakeFetchWav(client, async (id) => {
    if (id === A) return 'ok';
    await barrier.promise;
    return 'stream-error';
  });

  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0', signal: controller.signal,
  }, {
    onChange: (j) => {
      if (j.clips[A]?.status === 'ok' && !controller.signal.aborted) {
        controller.abort();
        barrier.open();
      }
    },
  });

  assert.equal(job.phase, 'stopped');
  assert.equal(job.clips[A].status, 'ok', 'a finished clip keeps its verdict');
  for (const id of [B, C, D]) {
    assert.equal(job.clips[id].status, 'pending', 'an abandoned clip is not called failed');
    assert.equal(out.files.has(wav(id)), false, 'the 0-byte file it opened was removed');
    assert.ok(out.removed.includes(wav(id)));
  }
  assert.ok(out.files.has(RESULT), 'the result file is written even on a stop');
  assert.equal(resultOf(out).ok, 1);
});

// ───────────────────────────────────────────────────────────────── 14. unreadable re-read

test('a billing re-read that is unreadable stops the batch rather than guessing (C15)', async () => {
  const barrier = mkBarrier();
  const client = fakeClient({
    completeFromListCall: 1,
    billing: (read) => (read === 2 ? { ...billingWith(), download_usage: {} } : billingWith()),
  });
  const out = mkOut();
  const clock = mkClock(barrier);
  const fetchWav = fakeFetchWav(client, (id, n) => (id === A || n > 1 ? 'ok' : { status: 500 }));

  const job = await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, { onChange: (j) => { if (j.tripped) barrier.open(); } });

  assert.ok(job.tripped);
  assert.match(job.tripped, /unreadable/);
  for (const id of [B, C, D]) assert.equal(job.clips[id].status, 'not-attempted');
});

// ───────────────────────────────────────────────────────────────── 16. re-read that 500s

test('a billing re-read that simply fails is not evidence of charging — the batch continues', async () => {
  const client = fakeClient({
    completeFromListCall: 1,
    billing: (read) => (read === 2 ? { __error: 500, body: 'oops' } : billingWith()),
  });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.tripped, null);
  assert.equal(job.phase, 'done');
  assert.equal(resultOf(out).ok, 4);
});

// ───────────────────────────────────────────────────────────────── 17. signed out

test('a 401 that survived the retry in the client stops the run as resumable, not as failed (I-17)', async () => {
  // The client already asked a second time with a freshly minted token (suno-client.mjs), so a
  // 401 arriving here means the session is genuinely gone. That is not a failure of the batch:
  // the takes already on disk are fine and the user can sign in and press Resume, which only
  // works if the phase is `stopped` — 4.3's banner ignores a job that says `failed`.
  const client = fakeClient({ billing: () => ({ __error: 401, body: 'no-token' }) });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.phase, 'stopped');
  assert.equal(job.fatal, STOP_REASONS.signedOut);
  assert.ok(out.files.has(RESULT), 'the result file is written even when the session died first');
});

// ───────────────────────────────────────────────────────────────── selection

test('an explicit selection narrows the batch, and an empty one is a no-op the UI must prevent', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob({ onlyIds: [A, D] }), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.deepEqual(job.order, [A, D]);
  assert.equal(resultOf(out).selected, 2);

  // `applyOnly([])` returns everything by design (core/select.mjs), so the engine treats an empty
  // tick list as "no filter" — the UI's start button is what must be disabled, per that note.
  const client2 = fakeClient({ completeFromListCall: 1 });
  const out2 = mkOut();
  const clock2 = mkClock();
  const job2 = await run(mkJob({ onlyIds: [] }), {
    client: client2, out: out2, fetchWav: fakeFetchWav(client2), sleep: clock2.sleep, now: clock2.now, version: '1.0.0',
  }, {});
  assert.equal(job2.order.length, 4);
});

test('a selection that matches nothing is fatal, not an empty successful run', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob({ onlyIds: ['no-such-clip'] }), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.phase, 'failed');
  assert.match(job.fatal, /nothing matched/);
});

// ───────────────────────────────────────────────────────────────── the §0 guardrails

test('the engine cannot be talked into a bypass: no force, no legacy flag, no way out but core', () => {
  const src = fs.readFileSync(SOURCE_PATH, 'utf8');

  // §0 principle 2 — both literals, so no variable, option or stored job can flip them.
  assert.match(src, /force:\s*false/);
  assert.match(src, /legacyFlag:\s*false/);
  assert.equal(/force:(?!\s*false\b)/.test(src), false, 'force is only ever passed as the literal false');
  assert.equal(/legacyFlag:(?!\s*false\b)/.test(src), false);

  // Imports: the pure core and the WAV source, nothing else. No DOM, no chrome, no global fetch.
  const imports = [...src.matchAll(/^import[^;]*?from\s+'([^']+)';/gm)].map((m) => m[1]);
  assert.deepEqual([...new Set(imports)].sort(), ['../core/download-core.mjs', './wav-source.mjs']);
  for (const forbidden of ['chrome.', 'document', 'window', 'localStorage', 'console.']) {
    assert.equal(src.includes(forbidden), false, `engine.mjs must not mention ${forbidden}`);
  }
  assert.equal(/[^A-Za-z]fetch\s*\(/.test(src), false, 'transfers go through the injected fetchWav only');
});

test('every download address comes from Suno, through the client (§0 principle 1)', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();
  const fetchWav = fakeFetchWav(client);

  await run(mkJob(), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  // Each fetched URL was handed over by a studio poll on that clip — none was assembled locally.
  for (const call of fetchWav.calls) {
    assert.ok(client.studioPolls.get(call.id) >= 1, `${call.id} was asked for before being fetched`);
    assert.ok(call.url.startsWith(`https://suno-data-uploads.s3.amazonaws.com/${call.id}.wav`));
  }
  // Every path the engine touched is a suno.com API path the fake knows.
  for (const c of client.calls) assert.match(c.path, /^\/api\//);
});

test('toResultFile of the finished job is exactly what landed in the folder (C17)', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.deepEqual(resultOf(out), toResultFile(job));
  assert.equal(resultOf(out).client, 'extension@1.0.0');
});

// ───────────────────────────────────────────────────────────── I-14. result + sidecar parity

/**
 * I-14. The result file and the sidecars, pinned against download.mjs — in both directions.
 *
 * Why a checked-in sample rather than asserting a literal in here: `_download_result.json` is the
 * one artefact a human actually opens after a run, and two runners writing "the same" file that
 * differ by a key, a key ORDER or a type is a diff that reads as "everything changed". The sample
 * is the Node shape written down once (test/fixtures/result/README.md says how it was built);
 * this test says the extension's file has exactly those keys, in that order, with `client`
 * appended, and that every clip row matches the sample row of the SAME outcome key-for-key.
 *
 * The reverse pin at the bottom is the half that catches the other side: it reads writeResult()'s
 * own source and compares its key order to toResultFile()'s. Change the Node shape and this test
 * goes red, which is the only thing that stops the two files drifting apart unnoticed.
 */

const SAMPLE = JSON.parse(fs.readFileSync(SAMPLE_PATH, 'utf8'));

/** null is its own kind here — `typeof null === 'object'` would let a null title match {}. */
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/**
 * Which results.push() in download.mjs produced this row. The five outcomes are distinguished the
 * way a human reading the file would: the tripwire flag first (it is also `ok: false`), then
 * `skipped`, then the error's own prefix.
 */
function outcomeOf(c) {
  if (c.skippedByTripwire) return 'tripwire';
  if (c.skipped) return 'skipped';
  if (c.ok) return 'ok';
  if (String(c.error).startsWith('status=')) return 'status';
  if (String(c.error).startsWith('convert_wav HTTP ')) return 'convert';
  return 'failed';
}

const sampleRow = (outcome) => {
  const row = SAMPLE.clips.find((c) => outcomeOf(c) === outcome);
  assert.ok(row, `the sample must carry a ${outcome} row`);
  return row;
};

/** A fifth clip, so one run can show all of ok / skipped / status= / convert_wav / truncated. */
const EXTRA_ID = '55555555-5555-4555-8555-555555555555';
function fiveClips() {
  const base = fixtureClips();
  return [...base, {
    ...base[0],
    id: EXTRA_ID,
    title: 'Signal Drift',
    created_at: '2026-09-01T12:30:00.000Z',
    metadata: { ...base[0].metadata, duration: 1.9 },
  }];
}

test("I-14: the result file carries writeResult()'s keys in writeResult()'s order, plus client", async () => {
  // Run 1 — four of the five outcomes at once. C never finishes rendering (`status=streaming`),
  // D's conversion is refused (403), the extra clip is truncated on all three attempts, B is
  // already on disk and verified (skipped), A simply lands.
  const client = fakeClient({
    clips: fiveClips(),
    completeFromListCall: 0,
    studio: (id) => (id === D ? { __error: 403, body: 'upgrade required' } : null),
  });
  const out = mkOut();
  const clock = mkClock();
  out.files.set(wav(B), wavBytes(client, B));
  const fetchWav = fakeFetchWav(client, (id) => (id === EXTRA_ID ? 'truncated' : 'ok'));

  const job = await run(mkJob({ waitTimeoutMin: 0.01 }), {
    client, out, fetchWav, sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});
  const res = resultOf(out);

  // Every outcome the sample describes is actually present, or the parity below proves nothing.
  const byOutcome = new Map(res.clips.map((c) => [outcomeOf(c), c]));
  assert.deepEqual([...byOutcome.keys()].sort(), ['convert', 'failed', 'ok', 'skipped', 'status']);
  assert.equal(byOutcome.get('ok').id, A);
  assert.equal(byOutcome.get('skipped').id, B);
  assert.equal(byOutcome.get('status').error, 'status=streaming');
  assert.equal(byOutcome.get('convert').error, 'convert_wav HTTP 403');
  assert.match(byOutcome.get('failed').error, /truncated/);

  // Run 2 — the tripwire's row, which cannot coexist with run 1: tripping is what CREATES it.
  const barrier = mkBarrier();
  const client2 = fakeClient({
    completeFromListCall: 1,
    billing: (read) => billingWith({ used: read === 1 ? 3 : 4 }),
  });
  const out2 = mkOut();
  const clock2 = mkClock(barrier);
  const fetchWav2 = fakeFetchWav(client2, (id, n) => (id === A || n > 1 ? 'ok' : { status: 500 }));
  await run(mkJob(), {
    client: client2, out: out2, fetchWav: fetchWav2, sleep: clock2.sleep, now: clock2.now, version: '1.0.0',
  }, { onChange: (j) => { if (j.tripped) barrier.open(); } });
  const res2 = resultOf(out2);
  const tripRow = res2.clips.find((c) => outcomeOf(c) === 'tripwire');
  assert.ok(tripRow, 'the tripwire run must produce a not-attempted row');

  // ── (b) top level: the sample's keys in the sample's order, with `client` appended last.
  const sampleKeys = Object.keys(SAMPLE);
  assert.deepEqual(Object.keys(res), [...sampleKeys, 'client']);
  assert.deepEqual(Object.keys(res2), [...sampleKeys, 'client']);
  assert.equal(res.client, 'extension@1.0.0');
  assert.deepEqual(Object.keys(res.downloadUsage), ['before', 'after']);
  assert.deepEqual(Object.keys(res.downloadUsage.before), Object.keys(SAMPLE.downloadUsage.before));

  // Types, key by key. `stoppedByQuotaTripwire` is a string only when a run actually tripped, so
  // it is taken from run 2 — the sample's row is a tripped one.
  const typed = { ...res, stoppedByQuotaTripwire: res2.stoppedByQuotaTripwire };
  for (const k of sampleKeys) {
    if (k === 'clips') continue;
    assert.equal(typeOf(typed[k]), typeOf(SAMPLE[k]), `top-level ${k} type`);
  }
  assert.equal(typeOf(res.stoppedByQuotaTripwire), 'null', 'a run that did not trip writes null');

  // ── (b) clip rows: same key set and same types as the sample row of the same outcome.
  for (const c of [...res.clips, tripRow]) {
    const outcome = outcomeOf(c);
    const expect = sampleRow(outcome);
    assert.deepEqual(Object.keys(c), Object.keys(expect), `${outcome} row keys (${c.file})`);
    for (const k of Object.keys(expect)) {
      assert.equal(typeOf(c[k]), typeOf(expect[k]), `${outcome}.${k} type (${c.file})`);
    }
  }
  // A clip with no title is '(untitled)' in the RESULT file — naming.mjs substitutes it before
  // brief() ever sees the row, on both runners — while its sidecar keeps the API's null (below).
  assert.equal(res.clips.find((c) => c.id === D).title, '(untitled)');

  // ── (c) C16: each sidecar is the listing's clip object verbatim, nothing added or dropped.
  const fixtureKeys = Object.keys(PROJECT_PAGE1.project_clips[0].clip);
  const written = res.clips.filter((c) => c.ok);
  assert.equal(written.length, 2, 'one downloaded and one skipped clip wrote a sidecar');
  for (const c of written) {
    const name = `${c.file.replace(/\.wav$/, '')}.json`;
    const sidecar = JSON.parse(new TextDecoder().decode(out.files.get(name)));
    assert.deepEqual(sidecar, client.servedClip(c.id), `${name} is the clip object verbatim`);
    assert.deepEqual(Object.keys(sidecar), fixtureKeys, `${name} keys are the API's, unchanged`);
  }
  for (const c of res.clips.filter((x) => !x.ok)) {
    const name = `${c.file.replace(/\.wav$/, '')}.json`;
    assert.equal(out.files.has(name), false, `${name} must not exist for a clip that never landed`);
  }
  // The job projection and the file on disk are still the same object (C17, with five clips).
  assert.deepEqual(res, toResultFile(job));
});

test('I-14: writeResult() in download.mjs still builds the same key order — the pin works both ways', () => {
  const src = fs.readFileSync(DOWNLOAD_MJS, 'utf8');
  const start = src.indexOf('const out = {', src.indexOf('function writeResult('));
  assert.ok(start > 0, 'writeResult() must still build its file from a `const out = {` literal');

  // Brace-match rather than regex to the first `};`: the literal contains a nested object.
  let depth = 0;
  let end = -1;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) { end = i; break; }
  }
  assert.ok(end > start);

  // Flatten nested literals to a placeholder, then read the top-level keys in source order.
  const flat = src.slice(src.indexOf('{', start) + 1, end).replace(/\{[^{}]*\}/g, '0');
  const keys = flat
    .split(',')
    .map((seg) => /^\s*([A-Za-z_$][\w$]*)\s*(?::|$)/.exec(seg))
    .filter(Boolean)
    .map((m) => m[1]);

  assert.deepEqual(keys, Object.keys(SAMPLE), 'the sample no longer matches writeResult()');
  assert.deepEqual([...keys, 'client'], Object.keys(toResultFile(newJob({ version: '1.0.0' }))),
    'toResultFile() and writeResult() have drifted apart');
});

// ───────────────────────────────────────────── 18. the suno.com tab goes away

/** What SunoClient throws once its port is gone and the reconnect did not bring it back. */
const disconnected = () => Object.assign(new Error('lost the suno.com bridge'), { code: 'disconnected' });

test('a bridge that dies during the listing stops the run as resumable rather than failing it', async () => {
  // Losing the tab is not the same kind of event as "Suno rejected this workspace". Nothing is
  // wrong with the takes, the folder or the account — the transport went away — so the run has to
  // end in the one state 4.3's banner offers back, and it still has to leave a result file behind.
  const client = fakeClient();
  const inner = client.apiRetry;
  client.apiRetry = async (p, init) => {
    if (/^\/api\/project\//.test(p)) throw disconnected();
    return inner(p, init);
  };
  const out = mkOut();
  const clock = mkClock();
  const rec = phaseRecorder();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, { onChange: rec.onChange });

  assert.equal(job.phase, 'stopped');
  assert.equal(job.fatal, STOP_REASONS.lostTab);
  assert.equal(rec.phases.at(-1), 'stopped');
  assert.ok(out.files.has(RESULT), 'the result file is written even when the bridge died');
});

test('a bridge that dies mid-batch keeps the takes already saved and abandons the rest as pending', async () => {
  // The retry loop must NOT run on a dead port: three attempts against a port that is gone spend
  // six seconds of backoff and then mark the clip `failed`, which is a verdict the user would
  // believe — and a resume would never revisit a take it had been told was broken.
  const barrier = mkBarrier();
  const client = fakeClient({
    completeFromListCall: 1,
    // Poll 1 for every clip is kickOff's; the failure is staged for B's first real wait, and held
    // until A has landed so "what survived" is a fact rather than a race between pool workers.
    studio: (id, n) => (id === B && n >= 2 ? barrier.promise.then(() => { throw disconnected(); }) : null),
  });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob({ onlyIds: [A, B] }), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, { onChange: (j) => { if (j.clips[A]?.status === 'ok') barrier.open(); } });

  assert.equal(job.phase, 'stopped');
  assert.equal(job.fatal, STOP_REASONS.lostTab);
  assert.equal(job.clips[A].status, 'ok', 'a finished take keeps its verdict');
  assert.equal(job.clips[B].status, 'pending', 'an abandoned take is not called failed');
  assert.ok(job.clips[B].attempts <= 1, 'a dead port is not retried three times');
  assert.equal(resultOf(out).ok, 1);
});

// ───────────────────────────────────────────── 19. Stop lands inside one poll

test('Stop ends a run whose takes are still rendering within one poll gap, not at the URL deadline', async () => {
  // waitWavUrl used to ignore the signal entirely, so pressing Stop while every take was still
  // `processing` left the pool polling for the whole 4-minute URL budget — 80 sleeps per clip.
  //
  // The abort is fired from INSIDE the poll, not from the phase change. Aborting on `downloading`
  // lands before any worker has entered waitWavUrl at all, so the engine's own per-attempt
  // `aborted()` guard ends the run and the poll loop's signal handling is never exercised — the
  // test passed with that handling deleted. Here every take answers `processing` forever and the
  // FIRST second call for any clip (call 1 is kickOff, call 2 is the first poll inside
  // waitWavUrl) presses Stop, so the run can only end quickly if waitWavUrl itself obeys it.
  const controller = new AbortController();
  const client = fakeClient({
    completeFromListCall: 1,
    studio: (id, n) => {
      if (n >= 2 && !controller.signal.aborted) controller.abort();
      return { ok: true, status: 'processing' };
    },
  });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
    signal: controller.signal,
  });

  assert.equal(job.phase, 'stopped');
  const pollGaps = clock.slept.filter((ms) => ms === 3000).length;
  assert.ok(pollGaps <= 6, `at most one poll gap per in-flight worker, got ${pollGaps}`);
  assert.ok(out.files.has(RESULT));
});

// ───────────────────────────────────────────── 20. the row can say "Downloading"

test('each attempt announces itself before it starts, so a take in flight is not painted as queued', async () => {
  // Without this the UI can only say "Queued" for every pending take, which is indistinguishable
  // from a stalled pool — the commonest way a working run is reported as hung.
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();
  let announced = false;

  await run(mkJob({ onlyIds: [A] }), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {
    onChange: (j) => {
      const c = j.clips[A];
      if (c && c.status === 'pending' && c.attempts === 1) announced = true;
    },
  });

  assert.equal(announced, true, 'attempt 1 is visible while the take is still pending');
});

// ───────────────────────────────────────────── 21. a broken renderer is not a broken download

test('an onChange that throws is recorded in the log and charged to nobody — least of all the transfer', async () => {
  // onChange is called from inside the per-clip try/catch, so a renderer that throws used to be
  // reported to the user as a failed download, complete with two retries and the allowance they
  // might spend. The engine cannot fix the UI; it can refuse to blame the file for it.
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOut();
  const clock = mkClock();

  const job = await run(mkJob({ onlyIds: [A] }), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, { onChange: () => { throw new Error('renderer exploded'); } });

  assert.equal(job.clips[A].status, 'ok');
  assert.equal(job.phase, 'done');
  assert.ok(job.log.some((l) => /renderer exploded/.test(l.msg)), 'the failure is on the record');
  assert.equal(job.log.filter((l) => /renderer exploded/.test(l.msg)).length, 1,
    'recorded once: re-reporting it through the same broken onChange would recurse');
});

// ───────────────────────────────────────────── 22. the UI has a word for every stop reason

test('every structured stop reason the engine can set appears in ui.mjs — an unmapped one shows raw English', () => {
  // job.fatal is normally a sentence; these two are TOKENS the renderer maps to a translated
  // instruction ("reconnect, then press Resume"). A reason added here and not there would put the
  // engine's internal English on the screen of a 繁體中文 user.
  const ui = fs.readFileSync(UI_PATH, 'utf8');
  for (const reason of Object.values(STOP_REASONS)) {
    assert.ok(ui.includes(`'${reason}'`), `ui.mjs does not map the stop reason ${reason}`);
  }
});

// ───────────────────────────────────────────── 23. a filename the filesystem will not take

/**
 * `mkOut()` plus one name the folder refuses to open a stream for, the way a real
 * FileSystemDirectoryHandle refuses a reserved or otherwise illegal name: Chrome throws
 * `TypeError('Name is not allowed.')` from `getFileHandle`, and `NotAllowedError` /
 * `TypeMismatchError` from `createWritable`. planFiles has already capped the LENGTH (Task 0.1),
 * so what is left here is the shape of the name, which no amount of retrying can change.
 */
function mkOutRejecting(name, error) {
  const out = mkOut();
  const openStream = out.writeStream;
  out.writeStream = async (n) => {
    if (n === name) throw error();
    return openStream(n);
  };
  return out;
}

test('a filename the folder refuses fails that take once — retrying a name cannot change it', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOutRejecting(wav(A), () => new TypeError('Name is not allowed.'));
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.clips[A].status, 'failed');
  assert.equal(job.clips[A].error, `filename rejected by filesystem: ${wav(A)}`);
  // The whole point: one attempt. Three would spend six seconds of backoff and two more signed
  // URLs to be told the same thing by the same folder about the same name.
  assert.equal(job.clips[A].attempts, 1);
  assert.equal(client.studioPolls.get(A), 2, 'one kickOff and one URL — the name was never asked for twice');
  assert.deepEqual(clock.slept, [], 'no retry backoff is spent on a verdict that cannot change');

  for (const id of [B, C, D]) assert.equal(job.clips[id].status, 'ok', `${id} is unaffected`);
  assert.equal(out.files.has(json(A)), false, 'a refused name gets no sidecar either');
  assert.equal(job.phase, 'done', 'one impossible name is not a failed run');
  const result = resultOf(out);
  assert.equal(result.failed, 1);
  assert.equal(result.ok, 3);
});

test('a DOMException from createWritable is the same verdict — the two Chrome throws are one case', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const out = mkOutRejecting(wav(B), () => new DOMException('name not allowed', 'NotAllowedError'));
  const clock = mkClock();

  const job = await run(mkJob(), {
    client, out, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.0',
  }, {});

  assert.equal(job.clips[B].status, 'failed');
  assert.equal(job.clips[B].error, `filename rejected by filesystem: ${wav(B)}`);
  assert.equal(job.clips[B].attempts, 1);
  assert.equal(client.studioPolls.get(B), 2);
  assert.deepEqual(clock.slept, []);
  for (const id of [A, C, D]) assert.equal(job.clips[id].status, 'ok');
  assert.equal(resultOf(out).failed, 1);
});

// ─────────────────────────────────── project folder + the `<name>.txt` note (owner, 2026-12-01)

/** A root whose dir() hands out one mkOut() per name and remembers what was asked for. */
function mkRoot() {
  const root = mkOut();
  root.asked = [];
  root.subs = new Map();
  root.dir = async (name) => {
    root.asked.push(name);
    if (!root.subs.has(name)) root.subs.set(name, mkOut());
    return root.subs.get(name);
  };
  return root;
}
const txt = (id) => `${FILE[id]}.txt`;
const notesOf = (p) => `notes for ${p.file} (${p.variant}) — ${p.clip.title}`;

test('a job with a folder writes every file of the run into that folder, and a note beside each take', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const root = mkRoot();
  const clock = mkClock();
  const job = await run({ ...mkJob(), folder: 'Lakeside Nocturne' }, {
    client, out: root, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.1',
    songNotes: notesOf,
  }, {});

  assert.equal(job.phase, 'done');
  assert.deepEqual(root.asked, ['Lakeside Nocturne'], 'the folder is opened once, by name');
  assert.deepEqual([...root.files.keys()], [], 'nothing lands beside the project folder');
  const sub = root.subs.get('Lakeside Nocturne');
  for (const id of [A, B, C, D]) {
    for (const name of [wav(id), json(id), txt(id)]) assert.ok(sub.files.has(name), name);
  }
  assert.ok(sub.files.has(RESULT), 'the result file belongs with the files it describes');
  assert.equal(new TextDecoder().decode(sub.files.get(txt(A))), `notes for ${FILE[A]} (a) — Night Air`);
});

test('a preview with a folder creates nothing — not even the empty folder', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const root = mkRoot();
  const clock = mkClock();
  await run({ ...mkJob({ dryRun: true }), folder: 'Lakeside Nocturne' }, {
    client, out: root, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.1',
    songNotes: notesOf,
  }, {});
  assert.deepEqual(root.asked, []);
});

test('a job from before project folders resumes in the folder it began in, so nothing is downloaded twice', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const root = mkRoot();
  const clock = mkClock();
  const job = await run(mkJob(), {
    client, out: root, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.1',
    songNotes: notesOf,
  }, {});
  assert.equal(job.phase, 'done');
  assert.deepEqual(root.asked, []);
  assert.ok(root.files.has(wav(A)) && root.files.has(txt(A)));
});

test('a take already on disk gets its note too, and a note that cannot be written fails nothing', async () => {
  const client = fakeClient({ completeFromListCall: 1 });
  const root = mkRoot();
  const clock = mkClock();
  const failing = (p) => { if (p.id === B) throw new Error('disk said no'); return notesOf(p); };
  const job = await run({ ...mkJob(), folder: 'Lakeside Nocturne' }, {
    client, out: root, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.1',
    songNotes: failing,
  }, {});
  for (const id of [A, B, C, D]) assert.equal(job.clips[id].status, 'ok', FILE[id]);
  assert.ok(job.log.some((l) => l.level === 'warn' && l.msg.includes(txt(B))), 'the missing note is said in the log');

  // Run again over the same folder: every take is skipped as verified, and each still gets a note.
  const sub = root.subs.get('Lakeside Nocturne');
  sub.files.delete(txt(A));
  const again = await run({ ...mkJob(), jobId: 'job-2', folder: 'Lakeside Nocturne' }, {
    client, out: root, fetchWav: fakeFetchWav(client), sleep: clock.sleep, now: clock.now, version: '1.0.1',
    songNotes: notesOf,
  }, {});
  assert.equal(again.clips[A].status, 'skipped');
  assert.ok(sub.files.has(txt(A)));
});
