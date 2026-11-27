/**
 * E-1. The content-script bridge is the only path by which the app page can reach studio-api,
 * and it is the place where 站長決策 §0 is either kept or broken:
 *
 *   - principle 1 (use Suno's own endpoint with the official headers): the api op has to send
 *     exactly the C18 header set, issued from a suno.com page so the Origin is suno.com. The
 *     header assertions below read the mock's recorded request, not our own source.
 *   - principle 3 (token never leaves the machine, never hits storage or a log): the token is
 *     read off the page's own signed requests in the MAIN world and handed over window.postMessage.
 *     What this test can pin is the observable half — a signed-out page yields `no-token` rather
 *     than a stale or fabricated one.
 *
 * It also answers V-E2E-1, left open by the E-0 smoke: does context.route() intercept a fetch
 * issued from a content script's ISOLATED world, or only page traffic? Case 3 is the answer.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';

// The content script answers ping with the manifest's version; read it, so a release bump does not
// break a test that is about the bridge, not about the number.
const VERSION = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../../extension/manifest.json', import.meta.url)), 'utf8')).version;

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

/** Open the mocked suno.com and let its load finish, so cs-bridge (document_idle) is listening. */
async function openSuno(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
}

/**
 * Find the tab id the bridge lives in, from inside the app page.
 *
 * Two strategies, because it is not obvious which one an extension holding only `storage` (plus
 * host_permissions for suno.com) is allowed: tabs.query({url}) is documented to need either the
 * `tabs` permission or a matching host permission, while a plain tabs.query({}) returns Tab
 * objects stripped of `url`. Whichever one works here is the one Task 2.2's SunoClient must use,
 * so the result is returned rather than hidden.
 *
 * @returns {Promise<{tabId: number, method: 'query-url'|'probe-ping'}>}
 */
function findBridgeTab(app) {
  return app.evaluate(async () => {
    const byUrl = await chrome.tabs.query({ url: 'https://suno.com/*' });
    if (byUrl.length) return { tabId: byUrl[0].id, method: 'query-url' };

    for (const t of await chrome.tabs.query({})) {
      const answered = await new Promise((resolve) => {
        let port;
        try { port = chrome.tabs.connect(t.id, { name: 'suno-wav-bridge' }); } catch { return resolve(false); }
        const timer = setTimeout(() => { try { port.disconnect(); } catch {} resolve(false); }, 500);
        port.onMessage.addListener(() => { clearTimeout(timer); try { port.disconnect(); } catch {} resolve(true); });
        port.onDisconnect.addListener(() => { clearTimeout(timer); resolve(false); });
        port.postMessage({ id: 'probe', op: 'ping' });
      });
      if (answered) return { tabId: t.id, method: 'probe-ping' };
    }
    throw new Error('no tab answered the bridge ping');
  });
}

/** One request over a freshly opened port; resolves null if nothing answers inside timeoutMs. */
function ask(app, tabId, msg, { name = 'suno-wav-bridge', timeoutMs = 10000 } = {}) {
  return app.evaluate(([tabId, msg, name, timeoutMs]) => new Promise((resolve) => {
    const port = chrome.tabs.connect(tabId, { name });
    const done = (v) => { clearTimeout(timer); try { port.disconnect(); } catch {} resolve(v); };
    const timer = setTimeout(() => done(null), timeoutMs);
    port.onMessage.addListener(done);
    port.onDisconnect.addListener(() => done(null));
    port.postMessage(msg);
  }), [tabId, msg, name, timeoutMs]);
}

test('E-1: ping/token/api over the bridge, with the C18 headers the official front end sends', async () => {
  const h = await launchWithExtension();
  try {
    const mock = await installMockSuno(h.context, { fixturesDir });
    await openSuno(h);
    const app = await h.context.newPage();
    await app.goto(h.appUrl);

    const found = await findBridgeTab(app);
    // Recorded, not asserted to one value: which strategy works is a finding about Chrome's
    // permission model, and Task 2.2 has to copy whichever one it is.
    assert.ok(['query-url', 'probe-ping'].includes(found.method));
    console.error(`[E-1] tab discovery method that worked: ${found.method}`);

    // 1. ping — proves the port is up and reports the manifest version the app can show.
    // hasToken is how the client chooses a tab, and it must be the boolean and never the string.
    assert.deepEqual(await ask(app, found.tabId, { id: 1, op: 'ping' }), { id: 1, ok: true, version: VERSION, hasToken: true });

    // 2. token — the one the page signed its own request with, not anything we stored.
    assert.deepEqual(await ask(app, found.tabId, { id: 2, op: 'token' }), { id: 2, token: mock.lastToken() });

    // 3. api — the V-E2E-1 answer *and* the §0 principle-1 check in one case.
    const res = await ask(app, found.tabId, { id: 3, op: 'api', path: '/api/billing/info/' });
    assert.equal(res.id, 3);
    assert.ok(Array.isArray(res.result.accessible_features), `api returned ${JSON.stringify(res.result)}`);
    assert.equal(typeof res.result.download_usage.current_period_downloads_used, 'number');

    const hit = mock.requests.filter(r => r.path === '/api/billing/info/').pop();
    assert.ok(hit, 'the ISOLATED-world fetch was not intercepted by context.route (V-E2E-1 = no)');
    assert.equal(hit.headers.authorization, `Bearer ${mock.lastToken()}`);
    assert.equal(hit.headers['device-id'], '00000000-0000-4000-8000-000000000001');
    assert.equal(hit.headers.accept, '*/*');
    assert.equal(hit.headers['content-type'], 'application/json');
    // browser-token is `{"token": btoa('{"timestamp":…}')}` — Suno rejects a malformed one, so
    // the shape is decoded rather than merely checked for presence.
    const bt = JSON.parse(hit.headers['browser-token']);
    assert.equal(typeof JSON.parse(atob(bt.token)).timestamp, 'number');

    // 5. an unknown path must surface as api()'s documented error shape, not as a thrown port error.
    const missing = await ask(app, found.tabId, { id: 5, op: 'api', path: '/api/nope/' });
    assert.equal(missing.result.__error, 404);
    assert.equal(typeof missing.result.body, 'string');

    // 6. a port opened under any other name must be ignored outright: the bridge's only defence
    // against a future stray connector is that it answers exactly one name.
    assert.equal(await ask(app, found.tabId, { id: 6, op: 'ping' }, { name: 'wrong-name', timeoutMs: 1000 }), null);
  } finally {
    await h.close();
  }
});

test('E-1: a signed-out suno.com yields no-token rather than a stale or fabricated one', async () => {
  const h = await launchWithExtension();
  try {
    await installMockSuno(h.context, { fixturesDir, loggedIn: false });
    await openSuno(h);
    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    const { tabId } = await findBridgeTab(app);

    // Nothing signed means cs-main answers immediately with an error, so this must NOT sit out
    // the 8 s token timeout; a 4 s budget here fails loudly if the error path regresses to one.
    assert.deepEqual(await ask(app, tabId, { id: 1, op: 'token' }, { timeoutMs: 4000 }), { id: 1, error: 'no-token' });
    assert.deepEqual(await ask(app, tabId, { id: 3, op: 'ping' }, { timeoutMs: 4000 }), { id: 3, ok: true, version: VERSION, hasToken: false });

    // The api op has to distinguish "not signed in" from a real 4xx, so SunoClient can tell the
    // user to log in instead of reporting a Suno outage.
    const res = await ask(app, tabId, { id: 2, op: 'api', path: '/api/billing/info/' }, { timeoutMs: 4000 });
    assert.deepEqual(res, { id: 2, result: { __error: 401, body: 'no-token' } });
  } finally {
    await h.close();
  }
});
