/**
 * A Suno account in a Map: the studio-api responses the download engine asks for, replayed from
 * the fixtures under test/fixtures/suno-api/ and steerable per test.
 *
 * Why a hand-written fake rather than a recorded transcript: every interesting failure in the
 * engine is a SEQUENCE — a clip that is still streaming on the first listing and complete on the
 * third, an allowance that moves only after the first file lands, a signed URL that has to be
 * minted again for the second attempt. A transcript can only replay one of those; a fake that
 * counts its own calls can be asked for all of them, and can then be *interrogated* afterwards
 * (how many times was this clip's download endpoint polled?), which is how "never cache a URL"
 * becomes an assertion instead of a comment.
 *
 * Test-only: it may use node: builtins, it is never loaded by the extension.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { makeWav } from './make-wav.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES = path.join(HERE, '..', 'fixtures', 'suno-api');
const load = (f) => JSON.parse(fs.readFileSync(path.join(FIXTURES, f), 'utf8'));
const clone = (v) => JSON.parse(JSON.stringify(v));

export const BILLING = load('billing.json');
export const PROJECT_PAGE1 = load('project.page1.json');
export const PROJECT_ME = load('project-me.page1.json');

/** The workspace the engine is pointed at — the unique-named one, so nothing depends on matching. */
export const WORKSPACE = { id: PROJECT_ME.projects[2].id, name: PROJECT_ME.projects[2].name };

export const CLIP_IDS = PROJECT_PAGE1.project_clips.map((pc) => pc.clip.id);

/**
 * The fixture clips with shortened durations.
 *
 * The real ones are ~130 s, i.e. 25 MB of WAV each, and the tests below build every byte in
 * memory. Two seconds keeps a file comfortably over verifyWav's 100 kB floor (0.52 s worth) while
 * a whole run stays under a megabyte, so `npm test` keeps its "about a second" promise. Nothing
 * else about the clip is touched: status, title, created_at and the null title are the fixtures'.
 */
export function fixtureClips(durations = [2.5, 2.4, 1.2, 2.0]) {
  return PROJECT_PAGE1.project_clips.map((pc, i) => {
    const c = clone(pc.clip);
    c.metadata = { ...c.metadata, duration: durations[i] ?? c.metadata.duration };
    return c;
  });
}

/** Billing with the shape the engine accepts, tuned per test. */
export function billingWith({ features = ['studio', 'stems'], used = 3, limit = 60 } = {}) {
  const b = clone(BILLING);
  b.accessible_features = features.map((name) => ({ name }));
  b.download_usage.current_period_downloads_used = used;
  b.download_usage.current_period_downloads_limit = limit;
  return b;
}

const S3 = 'https://suno-data-uploads.s3.amazonaws.com';

/**
 * The signed URL a poll hands back. The clip id is in it so the transfer fake can tell what was
 * asked for, and the `sig` counter makes every mint DIFFERENT — a real signed URL is, and that is
 * what makes "the retry did not reuse the dead one" an observable fact rather than a hope.
 */
export const signedUrl = (id, sig = 1) => `${S3}/${id}.wav?sig=${sig}`;
export const clipIdFromUrl = (url) => String(url).split('?')[0].split('/').pop().replace(/\.wav$/, '');

/**
 * @param {object} [opts]
 * @param {object[]} [opts.clips]                 what the project listing serves
 * @param {object|((read:number)=>any)} [opts.billing]  fixed response, or one per read (1-based)
 * @param {number} [opts.completeFromListCall]    from this listing on, every clip reads `complete`
 * @param {(listing:number, page:number)=>number|null} [opts.listFail]  HTTP status to fail a listing with
 * @param {(clipId:string, poll:number)=>any} [opts.studio]  override a studio download response
 * @param {(op:'convert'|'wav_file', clipId:string)=>any} [opts.legacy]
 */
export function fakeClient(opts = {}) {
  const clips = opts.clips || fixtureClips();
  const billing = typeof opts.billing === 'function'
    ? opts.billing
    : () => clone(opts.billing || billingWith());
  const completeFromListCall = opts.completeFromListCall ?? 0;
  const listFail = opts.listFail || (() => null);
  const studio = opts.studio || (() => null);
  const legacy = opts.legacy || (() => null);

  const self = {
    clips,
    calls: [],
    billingReads: 0,
    listings: 0,
    /** @type {Map<string, number>} clip id → how many times its studio download endpoint was hit */
    studioPolls: new Map(),
    /** @type {Map<string, number>} clip id → convert_wav POSTs */
    convertPosts: new Map(),
    /** @type {Map<string, object>} clip id → the object the listing served last (status moves) */
    lastServed: new Map(),
  };

  self.servedClip = (id) => self.lastServed.get(id) || clips.find((c) => c.id === id);
  self.durationOf = (id) => Number(self.servedClip(id)?.metadata?.duration) || 0;
  self.otherId = (id) => clips.find((c) => c.id !== id).id;

  self.apiRetry = async (p, init) => {
    self.calls.push({ path: p, init });

    if (p === '/api/billing/info/') {
      self.billingReads += 1;
      return billing(self.billingReads);
    }

    const proj = /^\/api\/project\/([^?]+)\?page=(\d+)$/.exec(p);
    if (proj) {
      const page = Number(proj[2]);
      if (page === 1) self.listings += 1;
      const failStatus = listFail(self.listings, page);
      if (failStatus) return { __error: failStatus };
      if (page > 1) return { project_clips: [], clip_count: clips.length };
      const rendered = completeFromListCall > 0 && self.listings >= completeFromListCall;
      const served = clips.map((c) => (rendered && c.status !== 'complete' ? { ...c, status: 'complete' } : c));
      for (const c of served) self.lastServed.set(c.id, c);
      return { project_clips: served.map((clip) => ({ clip })), clip_count: clips.length };
    }

    const st = /^\/api\/studio\/clip\/([^/]+)\/download\?format=wav$/.exec(p);
    if (st) {
      const id = st[1];
      const n = (self.studioPolls.get(id) || 0) + 1;
      self.studioPolls.set(id, n);
      return studio(id, n) || { ok: true, status: 'ready', download_url: signedUrl(id, n) };
    }

    const conv = /^\/api\/gen\/([^/]+)\/convert_wav\/$/.exec(p);
    if (conv) {
      const id = conv[1];
      self.convertPosts.set(id, (self.convertPosts.get(id) || 0) + 1);
      return legacy('convert', id) || {};
    }

    const wf = /^\/api\/gen\/([^/]+)\/wav_file\/$/.exec(p);
    if (wf) {
      const id = wf[1];
      const n = (self.studioPolls.get(id) || 0) + 1;
      self.studioPolls.set(id, n);
      return legacy('wav_file', id) || { wav_file_url: signedUrl(id, n) };
    }

    throw new Error(`fakeClient: nothing serves ${p}`);
  };
  self.api = self.apiRetry;
  return self;
}

// ───────────────────────────────────────────────────────────────── the transfer

const abortError = () => Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });

const streamOf = (bytes) => new ReadableStream({
  start(c) {
    c.enqueue(bytes);
    c.close();
  },
});

/** A body that dies after the stream has been opened — the case that leaves a 0-byte file behind. */
const brokenStream = () => new ReadableStream({
  start(c) {
    c.error(new Error('connection reset'));
  },
});

const okRes = (bytes) => ({ ok: true, status: 200, body: streamOf(bytes) });

/**
 * The S3 half, shaped like `fetch`: `(url, {signal}) => {ok, status, body}`.
 *
 * `respond(clipId, nth, url)` decides what this attempt gets, `nth` counting that clip's attempts.
 * Verdicts: 'ok' (a real WAV for the clip), 'truncated', 'wrong-take' (a valid WAV
 * stamped with a DIFFERENT clip id), 'abort', 'stream-error', `{status}` for an HTTP failure, or
 * raw bytes. Async verdicts are awaited, which is how a test holds a worker still.
 */
export function fakeFetchWav(client, respond = () => 'ok') {
  const calls = [];
  const perClip = new Map();

  const fn = async (url, init = {}) => {
    const id = clipIdFromUrl(url);
    // Counted per CLIP, not per URL: the engine mints a fresh URL for every attempt, so `nth` is
    // "which attempt is this" — which is what a test steering the first one needs.
    const n = (perClip.get(id) || 0) + 1;
    perClip.set(id, n);
    calls.push({ url, id, n });
    if (init && init.signal && init.signal.aborted) throw abortError();

    const verdict = await respond(id, n, url);
    if (verdict instanceof Uint8Array) return okRes(verdict);
    if (verdict && typeof verdict === 'object' && verdict.status) return { ok: false, status: verdict.status, body: null };
    if (verdict === 'abort') throw abortError();
    if (verdict === 'stream-error') return { ok: true, status: 200, body: brokenStream() };

    const seconds = client.durationOf(id);
    if (verdict === 'truncated') return okRes(makeWav({ seconds, clipId: id, truncateTo: 150000 }));
    if (verdict === 'wrong-take') return okRes(makeWav({ seconds, clipId: client.otherId(id) }));
    return okRes(makeWav({ seconds, clipId: id }));
  };
  fn.calls = calls;
  return fn;
}

/** The bytes a verified file on disk would hold — for seeding a resume. */
export function wavBytes(client, id, { truncateTo = null } = {}) {
  return makeWav({ seconds: client.durationOf(id), clipId: id, truncateTo });
}
