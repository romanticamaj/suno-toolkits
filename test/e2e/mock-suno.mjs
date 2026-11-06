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

/**
 * Where the mocked page sends its own signed request, which is where the real app sends them: the
 * same-origin proxy under suno.com/a/. Answered with `{}`; only the header matters. The extension's
 * own calls still go to studio-api, so the two hosts are mocked separately on purpose.
 */
export const PAGE_REQUEST_PATH = '/a/api/mock/page-session';
const PAGE_REQUEST_URL = `https://suno.com${PAGE_REQUEST_PATH}`;
/** The same path on studio-api, which cs-main still watches. */
const STUDIO_PAGE_REQUEST_PATH = '/api/mock/page-session';

/** What a mocked `window.Clerk` answers, for the one branch that still looks for it. */
export const CLERK_TOKEN = 'clerk-session-token';

const base64url = (s) => Buffer.from(s).toString('base64url');

/**
 * A real JWT's shape with a fake signature: cs-main.js reads `exp` out of the payload and nothing
 * checks the signature. `serial` makes each page load's token a different string, as a real renewal
 * is, so a test can tell the old one from the new one.
 */
export const fakeJwt = ({ expiresIn = 3600, serial = 1 } = {}) => [
  base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' })),
  base64url(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + expiresIn, sid: `sess_${serial}` })),
  'mock-signature',
].join('.');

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

/**
 * The page's own first authenticated request, written out in each shape the real app could use.
 *
 * This is the whole of what the extension depends on from Suno now, so the mock does what the real
 * site does and nothing kinder: no session object, just a signed request from an inline script. It
 * runs while the document is still being parsed, which is the point — a content script injected any
 * later than document_start would miss it, exactly as it would miss the real app's.
 */
function pageRequestScript({ token, transport, headersForm }) {
  const url = JSON.stringify(PAGE_REQUEST_URL);
  const auth = JSON.stringify(`Bearer ${token}`);
  if (transport === 'xhr') {
    return `const x = new XMLHttpRequest(); x.open('GET', ${url}); x.setRequestHeader('Authorization', ${auth}); x.send();`;
  }
  const calls = {
    // What the real app's openapi-fetch client does at its ~350 call sites, read out of the bundle.
    bundle: `fetch(new Request(${url}), { headers: new Headers({ Authorization: ${auth} }) })`,
    object: `fetch(${url}, { headers: { Authorization: ${auth} } })`,
    array: `fetch(${url}, { headers: [['authorization', ${auth}]] })`,
    map: `fetch(${url}, { headers: new Map([['Authorization', ${auth}]]) })`,
    headers: `fetch(${url}, { headers: new Headers({ Authorization: ${auth} }) })`,
    foreignHeaders: `const f = document.createElement('iframe'); document.body.append(f);`
      + ` fetch(${url}, { headers: new f.contentWindow.Headers({ Authorization: ${auth} }) })`,
    request: `fetch(new Request(${url}, { headers: { Authorization: ${auth} } }))`,
  };
  if (!calls[headersForm]) throw new Error(`mock-suno: unknown headersForm ${JSON.stringify(headersForm)}`);
  return calls[headersForm];
}

function sunoHtml({ pageScript, clerk }) {
  const session = clerk
    ? `<script>window.Clerk = { session: { getToken: async () => ${JSON.stringify(CLERK_TOKEN)} } };</script>`
    : '';
  const request = pageScript ? `<script>${pageScript}</script>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Suno (mock)</title></head>`
    + `<body><div id="__mock_suno">mock suno</div>${session}${request}</body></html>`;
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
 * @param {boolean} [o.loggedIn]        false serves a page that makes no signed request at all
 * @param {'fetch'|'xhr'} [o.pageTransport]  how the page sends its signed request
 * @param {'bundle'|'object'|'array'|'map'|'headers'|'foreignHeaders'|'request'} [o.headersForm]
 *   the shape of fetch's headers; 'bundle' is the real app's
 * @param {number} [o.tokenExpiresIn]   seconds the page's token has to live, for staging an expiry
 * @param {boolean} [o.clerk]           also define window.Clerk, which the real site no longer does
 * @param {((n:number)=>object|null)} [o.billingBehaviour]  return `{ __http: 401 }` to fail the
 *   n-th billing read (1-based). That is how a rejected token is staged: the client asks again, so
 *   a run that survives this is a run whose retry actually works.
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
 *   setLoggedIn: (on: boolean) => void, setTokenExpiresIn: (seconds: number) => void,
 *   lastToken: () => string|null}>}
 */
export async function installMockSuno(context, {
  fixturesDir,
  wavSeconds = 2,
  completeAfterListCalls = null,
  loggedIn = true,
  pageTransport = 'fetch',
  headersForm = 'bundle',
  tokenExpiresIn = 3600,
  clerk = false,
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
  let expiresIn = tokenExpiresIn;
  let serial = 0;
  let lastToken = null;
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
    if (url.pathname.startsWith('/a/')) return json(route, {});
    // A new token per page load, the way a real load would be handed the current one. Anything but
    // a navigation (a favicon, a real page's script chunks) is not a load and mints nothing.
    let pageScript = null;
    if (signedIn && route.request().isNavigationRequest()) {
      lastToken = fakeJwt({ expiresIn, serial: ++serial });
      pageScript = pageRequestScript({ token: lastToken, transport: pageTransport, headersForm });
    }
    await route.fulfill({ status: 200, contentType: 'text/html', body: sunoHtml({ pageScript, clerk }) });
  });

  await context.route('https://studio-api-prod.suno.com/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    record(request, url);
    const p = url.pathname;
    const page = Number(url.searchParams.get('page') || '1');

    if (p === STUDIO_PAGE_REQUEST_PATH) return json(route, {});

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

  // The API's other spelling. Answered so that a test of it never leaves the machine.
  await context.route('https://studio-api.prod.suno.com/**', (route) => json(route, {}));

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
    /** How long tokens minted by LATER page loads live. */
    setTokenExpiresIn(seconds) { expiresIn = seconds; },
    /** The token the most recent signed-in page load signed its request with. */
    lastToken: () => lastToken,
    /** Which clips come back truncated from here on — `[]` heals them, which is what a retry needs. */
    setTruncateClips(ids) { truncated = new Set(ids); },
  };
}
