/**
 * A stand-in for suno.com, studio-api-prod.suno.com and the WAV host, installed as Playwright
 * routes on the test context only.
 *
 * 站長決策 §0: none of this lives in the extension. The extension always talks to the real
 * endpoints; the mock exists purely so E2E can exercise paging, polling, quota and WAV
 * verification without spending a real download from the account's monthly allowance.
 *
 * The fixtures deliberately use the field names download.mjs actually reads — `accessible_features`
 * / `download_usage.*` (billing.mjs billingShape), `projects` + `num_total_results`
 * (download.mjs resolveWorkspace), `project_clips[].clip` + `clip_count` (download.mjs listClips),
 * and per clip `id` / `title` / `created_at` / `status` / `metadata.duration` (naming.mjs
 * planFiles). A fixture that drifts from those names makes a green E2E meaningless.
 */
import fs from 'node:fs';
import path from 'node:path';
import { makeWav } from '../helpers/make-wav.mjs';

/** Where the mock tells the app its WAV is. Exported so a per-clip behaviour can still say "ready". */
export const studioReadyUrl = id => `https://suno-data-uploads.s3.amazonaws.com/wav/${id}.wav`;
const STUDIO_READY_URL = studioReadyUrl;

/** Turn a behaviour shorthand into the (clipId, callCount) => response function used internally. */
function behaviourFromSpec(spec) {
  if (typeof spec === 'function') return spec;
  const readyAfter = /^ready-after:(\d+)$/.exec(spec);
  if (readyAfter) {
    const n = Number(readyAfter[1]);
    // callCount is 1-based: 'ready-after:1' is ready immediately, which is the common case.
    return (id, callCount) => callCount < n
      ? { ok: true, status: 'processing' }
      : { ok: true, status: 'ready', download_url: STUDIO_READY_URL(id) };
  }
  if (spec === 'rate_limited-then-ready') {
    // poll.mjs treats `reason: 'rate_limited'` as its own kind, separate from a 429.
    return (id, callCount) => callCount === 1
      ? { ok: false, reason: 'rate_limited' }
      : { ok: true, status: 'ready', download_url: STUDIO_READY_URL(id) };
  }
  if (spec === 'error') return () => ({ ok: false, status: 'error', detail: 'mock error' });
  if (spec === 'http:403') return () => ({ __http: 403 });
  throw new Error(`mock-suno: unknown studioBehaviour ${JSON.stringify(spec)}`);
}

function sunoHtml(loggedIn) {
  // Minimal, but it must carry window.Clerk exactly where the MAIN-world content script of
  // Task 2.1 looks for it; loggedIn:false leaves it undefined so the signed-out path is testable.
  const clerk = loggedIn
    ? '<script>window.Clerk = { session: { getToken: async () => "test-token" } };</script>'
    : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Suno (mock)</title></head>`
    + `<body><div id="__mock_suno">mock suno</div>${clerk}</body></html>`;
}

/**
 * @param {import('playwright').BrowserContext} context
 * @param {object} o
 * @param {string} o.fixturesDir        directory holding billing.json / project-me.page1.json / project.page1.json
 * @param {number|'clip'} [o.wavSeconds]  length of the WAV the S3 mock synthesises. `'clip'` uses
 *   the duration the clip fixture reports, which is what core/wav.mjs checks a landed file's size
 *   against — a fixed 2 s WAV for a 2-minute clip verifies as "truncated?" and fails the download.
 * @param {number|null} [o.completeAfterListCalls]  once the workspace listing has been served this
 *   many times, every later listing reports each clip as `complete`. That is how a take that is
 *   still rendering can be made to finish DURING a run, which is the only way to exercise the
 *   engine's render wait (C5) without a 20-minute test.
 * @param {boolean} [o.loggedIn]        false serves a suno.com page with no window.Clerk
 * @param {((n:number)=>object|null)} [o.billingBehaviour]  return `{ __http: 401 }` to fail the
 *   n-th billing read (1-based). That is how an expired Clerk token is staged: the bridge mints a
 *   fresh one on the retry, so a run that survives this is a run whose retry actually works.
 * @param {((clip:object)=>void)|null} [o.clipPatch]  called for every clip in every listing,
 *   in place, before it is served. One fixture cannot carry a 200-character title as well as the
 *   ordinary ones — the naming tests read the same file — so the awkward shapes are staged here
 *   rather than forked into a second fixture that would then drift from the first.
 * @param {Iterable<string>} [o.truncateClips]  clip ids whose WAV comes back as a 2-second file
 *   however long the take really is. That is what a half-finished transfer looks like on disk —
 *   a valid RIFF header and a few seconds of audio — and it is the one failure core/wav.mjs's
 *   size-against-duration check exists for, so it has to be stageable per clip rather than
 *   globally: a run where EVERY take is truncated never exercises "some landed, some did not".
 * @param {string|Function} [o.studioBehaviour]  'ready-after:N' | 'rate_limited-then-ready' | 'error' | 'http:403'
 * @returns {Promise<{requests: Array<{method:string,path:string,query:object,headers:object}>,
 *   setStudioBehaviour: (fn: (clipId: string, callCount: number) => object) => void,
 *   setLoggedIn: (on: boolean) => void}>}
 */
export async function installMockSuno(context, {
  fixturesDir,
  wavSeconds = 2,
  completeAfterListCalls = null,
  loggedIn = true,
  billingBehaviour = null,
  studioBehaviour = 'ready-after:1',
  truncateClips = [],
  clipPatch = null,
} = {}) {
  const requests = [];
  const studioCalls = new Map();
  let listCalls = 0;
  let billingCalls = 0;
  // Mutable, so a test can sign the user in (or out) DURING a run. Signing in on another tab is
  // the normal way this happens, and the app's whole re-check path exists for it.
  let signedIn = loggedIn;
  let behaviour = behaviourFromSpec(studioBehaviour);
  let truncated = new Set(truncateClips);

  const fixture = name => JSON.parse(fs.readFileSync(path.join(fixturesDir, name), 'utf8'));
  const json = (route, body, status = 200) =>
    route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });

  /** `'clip'` means "as long as the fixture says this take is" — see the wavSeconds note above. */
  const secondsFor = (clipId) => {
    // A truncated take is short whatever the fixture says, which is exactly how a cut-off
    // transfer reads: the header is fine and the bytes stop early.
    if (truncated.has(clipId)) return 2;
    if (wavSeconds !== 'clip') return wavSeconds;
    for (const pc of fixture('project.page1.json').project_clips) {
      if (pc.clip && pc.clip.id === clipId) return Number(pc.clip.metadata?.duration) || 2;
    }
    return 2;
  };

  const record = (request, url) => requests.push({
    method: request.method(),
    path: url.pathname,
    query: Object.fromEntries(url.searchParams),
    headers: request.headers(),
  });

  await context.route('https://suno.com/**', async (route) => {
    const url = new URL(route.request().url());
    record(route.request(), url);
    await route.fulfill({ status: 200, contentType: 'text/html', body: sunoHtml(signedIn) });
  });

  await context.route('https://studio-api-prod.suno.com/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    record(request, url);
    const p = url.pathname;
    const page = Number(url.searchParams.get('page') || '1');

    if (p === '/api/billing/info/') {
      billingCalls += 1;
      const staged = billingBehaviour ? billingBehaviour(billingCalls) : null;
      if (staged && staged.__http) return json(route, { detail: 'mock http error' }, staged.__http);
      return json(route, fixture('billing.json'));
    }

    if (p === '/api/project/me') {
      // collectPages keeps walking until a page comes back empty or the total is reached, so the
      // mock has to answer page 2 the way Suno does rather than repeating page 1 forever.
      return json(route, page >= 2
        ? { projects: [], num_total_results: 3 }
        : fixture('project-me.page1.json'));
    }

    const project = /^\/api\/project\/([^/]+)$/.exec(p);
    if (project) {
      // Any workspace id answers with the same clips: which workspace was asked for is already
      // asserted through `requests`, and one clip list keeps the fixtures honest about naming.
      if (page >= 2) return json(route, { project_clips: [], clip_count: 4 });
      const body = fixture('project.page1.json');   // re-read per call, so mutating it is safe
      if (clipPatch) for (const pc of body.project_clips) if (pc.clip) clipPatch(pc.clip);
      listCalls += 1;
      if (completeAfterListCalls !== null && listCalls > completeAfterListCalls) {
        // `error` is a terminal verdict in Suno's own vocabulary; only the still-rendering
        // statuses are allowed to finish, or the mock would resurrect a failed take.
        for (const pc of body.project_clips) {
          if (pc.clip && pc.clip.status !== 'error') pc.clip.status = 'complete';
        }
      }
      return json(route, body);
    }

    const studio = /^\/api\/studio\/clip\/([^/]+)\/download$/.exec(p);
    if (studio) {
      const id = studio[1];
      const n = (studioCalls.get(id) || 0) + 1;
      studioCalls.set(id, n);
      const res = behaviour(id, n);
      if (res && res.__http) return json(route, { detail: 'mock http error' }, res.__http);
      return json(route, res);
    }

    return json(route, { detail: 'mock: unknown path' }, 404);
  });

  await context.route('https://suno-data-uploads.s3.amazonaws.com/**', async (route) => {
    const url = new URL(route.request().url());
    record(route.request(), url);
    // The clip id is taken from the URL so the bytes are stamped with whatever take was asked
    // for — that stamp is what wav.mjs verifies, and it is how a "wrong take" can be staged.
    const clipId = path.basename(url.pathname).replace(/\.wav$/i, '');
    const bytes = makeWav({ seconds: secondsFor(clipId), clipId });
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: Buffer.from(bytes) });
  });

  return {
    requests,
    /** Swap in a custom (clipId, callCount) => response — return `{ __http: 403 }` for a raw HTTP error. */
    setStudioBehaviour(fn) { behaviour = behaviourFromSpec(fn); },
    /** Sign the mocked account in or out. Takes effect on the next suno.com page LOAD. */
    setLoggedIn(on) { signedIn = on; },
    /** Which clips come back truncated from here on — `[]` heals them, which is what a retry needs. */
    setTruncateClips(ids) { truncated = new Set(ids); },
  };
}
