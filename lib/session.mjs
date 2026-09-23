/**
 * session.mjs — the logged-in Suno browser session shared by submit.mjs and download.mjs.
 *
 * Lives at the repo root, not inside either skill: both import it as `../../../lib/session.mjs`.
 * It used to sit under suno-submit/scripts/lib/, which made suno-download depend on another
 * skill's directory layout — copy or relocate one skill and the import broke. Shared
 * infrastructure belongs beside the skills, not inside one of them.
 *
 * Everything here was learned on the submit path and is documented in suno-submit/SKILL.md
 * ("Login model", "Why headed, and why real Chrome"). Both scripts open the SAME persistent
 * profile, so one `--login` serves both.
 *
 *   defaultProfileDir()                 → OS-appropriate profile path, outside any repo
 *   launchSession({...})                → { ctx, page } on the persistent profile
 *   ensureLoggedIn(page, {...})         → resolves once a bearer token has been seen, or throws
 *                                         with the exact --login command to run (no-TTY safe)
 *   freshToken(page)                    → the session JWT, captured off the app's own requests
 *   api(page, path, init)               → authenticated studio-api call from inside the page
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

// The directory holding package.json — a git checkout, or the plugin cache
// (~/.claude/plugins/cache/<marketplace>/suno-toolkits/<version>/) for a marketplace install,
// where there is no "repo root" to speak of. Printed verbatim so nobody has to guess it.
const PLUGIN_ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

export const sleep = ms => new Promise(r => setTimeout(r, ms));

export function defaultProfileDir() {
  if (process.platform === 'win32') {
    return path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'suno-toolkits-profile');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'suno-toolkits-profile');
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'suno-toolkits-profile');
}

/**
 * Open the persistent profile in real Chrome.
 * `clipboard: true` grants page-clipboard permissions on suno.com (submit needs it for the
 * Lexical lyrics paste; download does not).
 */
export async function launchSession({ profileDir, headless = false, slowMo = 0, clipboard = false } = {}) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    console.error('✗ playwright is not installed.');
    console.error('  Needed on first use, and again after every plugin update (each version installs');
    console.error('  into its own directory, so node_modules does not carry over). Run:');
    console.error('');
    console.error(`    cd "${PLUGIN_ROOT}" && npm install && npx playwright install chrome`);
    console.error('');
    process.exit(1);
  }

  fs.mkdirSync(profileDir, { recursive: true });

  const ctx = await chromium.launchPersistentContext(profileDir, {
    channel: 'chrome',            // the real Chrome, not bundled Chromium — closer fingerprint
    headless,
    slowMo,
    viewport: null,
    // Google's OAuth screen refuses to sign in from a browser flagged as automated
    // ("this browser or app may not be secure"). Playwright ships --enable-automation and
    // sets navigator.webdriver; dropping both is what lets the one-time --login succeed.
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--start-maximized', '--disable-blink-features=AutomationControlled'],
  });
  // Belt and braces: some Chrome builds still expose navigator.webdriver after the flag above.
  await ctx.addInitScript(() => {
    Object.defineProperty(navigator, 'webdriver', { get: () => undefined });
  });
  if (clipboard) {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://suno.com' });
  }

  const page = ctx.pages()[0] || await ctx.newPage();
  page.setDefaultTimeout(30000);
  watchForToken(page);
  return { ctx, page };
}

/**
 * Bearer-token capture.
 *
 * Suno's build no longer exposes `window.Clerk`, so `Clerk.session.getToken()` resolves to
 * undefined on a perfectly signed-in page. That made `isLoggedIn` report "not signed in" and sent
 * users round the --login loop forever, with `api()` unable to authenticate at all (2026-09-23).
 * The app still signs every studio-api call with `Authorization: Bearer <jwt>`, so read the token
 * off its own requests instead of asking Clerk for one.
 *
 * Measured TTL is 3600s — longer than a submit or download run — so one capture covers a batch.
 * `freshToken()` reloads near expiry rather than assuming.
 */
const tokens = new WeakMap();

function watchForToken(page) {
  page.on('request', req => {
    const auth = req.headers()['authorization'];
    if (auth && auth.startsWith('Bearer ')) tokens.set(page, auth.slice(7));
  });
}

function tokenExpiry(jwt) {
  try {
    const p = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64').toString());
    return typeof p.exp === 'number' ? p.exp * 1000 : 0;
  } catch { return 0; }
}

/** Captured token, refreshed by a reload when missing or expiring within 5 minutes. */
export async function freshToken(page) {
  const have = tokens.get(page);
  if (have && tokenExpiry(have) - Date.now() > 5 * 60 * 1000) return have;
  await page.goto('https://suno.com/create', { waitUntil: 'domcontentloaded' });
  await sleep(6000);
  return tokens.get(page) || null;
}

export async function isLoggedIn(page) {
  // Back-compat: if a future build puts Clerk back on window, believe it.
  try {
    const viaClerk = await page.evaluate(async () => {
      try { return !!(await window.Clerk?.session?.getToken()); } catch { return false; }
    });
    if (viaClerk) return true;
  } catch { /* fall through to the request-derived check */ }

  const t = tokens.get(page);
  return !!(t && tokenExpiry(t) > Date.now());
}

/**
 * Resolve once the profile holds a Suno session.
 *
 * Without a TTY there is nobody to answer the sign-in prompt — an agent or CI would hang with a
 * Chrome window open and no indication why. Fail fast and print the exact command to run instead.
 * The thrown error carries `skipDiagnostics: true` so callers that dump UI diagnostics on failure
 * know this one is not a UI problem.
 */
export async function ensureLoggedIn(page, { profileDir, loginOnly = false, log = console.log } = {}) {
  // The signed-in signal is now a Bearer header on one of the app's own requests, which can take
  // longer to appear than a single fixed wait — poll instead of deciding after 4s.
  if (await settleLogin(page)) { log('✓ already signed in'); return; }

  if (!process.stdin.isTTY) {
    const p = profileDir && profileDir !== defaultProfileDir() ? ` --profile "${profileDir}"` : '';
    log('');
    console.error('✗ not signed in to Suno, and there is no terminal to sign in from.');
    if (loginOnly) {
      console.error('  --login needs a real terminal. Run it from a shell, or in Claude Code prefix');
      console.error('  the line with "! " so it runs in your session:');
      console.error('');
      console.error(`    ! node "${process.argv[1]}" --login${p}`);
    } else {
      console.error('  Sign in once and the session persists in the profile. From a terminal:');
      console.error('');
      console.error(`    node "${process.argv[1]}" --login${p}`);
    }
    console.error('');
    throw Object.assign(new Error('sign-in required (no TTY)'), { skipDiagnostics: true });
  }

  log('');
  log('  ── First run on this profile ──');
  log('  A Chrome window is open. Sign in to Suno there, then press Enter here.');
  log('  This is one-time: the session persists in the profile directory from now on.');
  log('');
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  await new Promise(r => rl.question('  Press Enter once you are signed in… ', () => { rl.close(); r(); }));

  // skipDiagnostics: a sign-in that did not happen is not UI drift, and a caller that dumps
  // selector diagnostics on failure would otherwise litter the user's cwd with a .png and .json.
  if (!(await settleLogin(page))) {
    throw Object.assign(new Error('still not signed in to Suno — re-run once logged in'), { skipDiagnostics: true });
  }
  log('✓ signed in');
}

/**
 * Load /create and poll for the signed-in signal.
 *
 * Two reloads, because a cold profile's first navigation to /create is sometimes bounced to the
 * marketing homepage, where the app makes no authenticated request and nothing can be captured —
 * which reads identically to "signed out" if you only look once.
 */
async function settleLogin(page, { attempts = 2, pollMs = 1500, perAttemptMs = 15000 } = {}) {
  for (let a = 0; a < attempts; a++) {
    await page.goto('https://suno.com/create', { waitUntil: 'domcontentloaded' });
    const deadline = Date.now() + perAttemptMs;
    while (Date.now() < deadline) {
      if (await isLoggedIn(page)) return true;
      await sleep(pollMs);
    }
  }
  return false;
}

/**
 * Authenticated studio-api call, executed inside the page so the request carries the site's own
 * origin. Returns parsed JSON, `{}` for an empty body, or `{ __error: <status>, body }`.
 *
 * The token comes from `freshToken()` (captured off the app's own requests) because Suno's build
 * dropped `window.Clerk`; the in-page `window.Clerk` path is still tried first for the day it
 * comes back.
 */
export async function api(page, pathAndQuery, init = null) {
  const captured = await freshToken(page);
  return page.evaluate(async ([p, i, fallbackToken]) => {
    const token = (await window.Clerk?.session?.getToken?.().catch(() => null)) || fallbackToken;
    if (!token) return { __error: 'no-token', body: 'no bearer token available' };
    const H = {
      accept: '*/*', 'content-type': 'application/json', authorization: `Bearer ${token}`,
      'browser-token': JSON.stringify({ token: btoa(JSON.stringify({ timestamp: Date.now() })) }),
      'device-id': '00000000-0000-4000-8000-000000000001',
      origin: 'https://suno.com', referer: 'https://suno.com/',
    };
    const r = await fetch('https://studio-api-prod.suno.com' + p, { ...(i || {}), headers: H });
    if (!r.ok) return { __error: r.status, body: (await r.text()).slice(0, 200) };
    const t = await r.text();
    return t ? JSON.parse(t) : {};
  }, [pathAndQuery, init, captured]);
}

/**
 * `api()` with 429 backoff (2s → 30s, 6 tries). Suno's studio-api throttles aggressive clients;
 * use this for anything called in a loop or a pool.
 */
export async function apiRetry(page, pathAndQuery, init = null) {
  let last = null;
  for (let i = 0; i < 6; i++) {
    last = await api(page, pathAndQuery, init);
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
