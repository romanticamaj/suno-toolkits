/**
 * E-8. Where the session token comes from now that Suno's build no longer exposes one on the page.
 *
 * cs-main.js watches the requests the page signs for itself. That turns two things into the whole
 * of this file's job. The capture has to work for every way the real app might send a request,
 * because one that is missed reads as "not signed in" on a page that plainly is. And the watching
 * has to be invisible, because it sits in the path of every fetch and XHR on a site we do not own:
 * a wrapper that changes one return value breaks Suno's own page, and the extension gets the blame.
 *
 * The mock serves no window.Clerk unless asked, and sends its signed request from an inline script
 * while the document is still parsing, so a cs-main injected any later than document_start fails
 * here the way it would fail on the real site. Its request has the real app's shape and goes where
 * the real app's go, to the same-origin proxy under suno.com/a/.
 *
 * The first load in each test is not this file's doing: see dismissInstallPage in _harness.mjs,
 * which explains why the install page reaches the real suno.com before the mock is in place.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno, fakeJwt, CLERK_TOKEN } from './mock-suno.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

const LAKESIDE = 'Lakeside Nocturne';
const API = 'https://studio-api-prod.suno.com/api';
const SITE_API = 'https://suno.com/a/api';

async function openSuno(h) {
  const suno = await h.context.newPage();
  await suno.goto('https://suno.com/create');
  await suno.waitForLoadState('load');
  return suno;
}

/** The app page, used here only as a place that may hold a port to the bridge. */
async function openApp(h, query = '') {
  const app = await h.context.newPage();
  await app.goto(`${h.appUrl}${query}`);
  return app;
}

/** One request over a fresh port to the suno.com tab; the raw reply, or null on timeout. */
function ask(app, msg, { timeoutMs = 10000 } = {}) {
  return app.evaluate(async ([msg, timeoutMs]) => {
    const [tab] = await chrome.tabs.query({ url: 'https://suno.com/*' });
    return new Promise((resolve) => {
      const port = chrome.tabs.connect(tab.id, { name: 'suno-wav-bridge' });
      const done = (v) => { clearTimeout(timer); try { port.disconnect(); } catch {} resolve(v); };
      const timer = setTimeout(() => done(null), timeoutMs);
      port.onMessage.addListener(done);
      port.onDisconnect.addListener(() => done(null));
      port.postMessage(msg);
    });
  }, [msg, timeoutMs]);
}

const bridgeToken = async (app) => (await ask(app, { id: 1, op: 'token' })).token ?? null;

async function exportLakeside(app, { timeout = 120000 } = {}) {
  await app.waitForSelector('#workspaces li', { timeout: 60000 });
  await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
  await app.waitForSelector('#clip-rows tr', { timeout: 60000 });
  await app.click('#start');
  await app.waitForSelector('#outcome:not([hidden])', { timeout });
}

const opfsWavs = (app) => app.evaluate(async () => {
  // Every run writes into its workspace's own folder inside the one picked (1.0.1).
  let dir;
  try {
    dir = await (await navigator.storage.getDirectory()).getDirectoryHandle('Lakeside Nocturne');
  } catch {
    return [];
  }
  const names = [];
  for await (const name of dir.keys()) if (name.endsWith('.wav')) names.push(name);
  return names;
});

// ───────────────────────────────────────────── the whole job, with no session object anywhere

test('E-8: a full export finishes 3/3 on a page with no window.Clerk, signed with the token the page used', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip' });
    const suno = await openSuno(h);
    assert.equal(await suno.evaluate(() => typeof window.Clerk), 'undefined');

    const app = await openApp(h, '&fast=1');
    await exportLakeside(app);

    assert.equal(await app.textContent('#prog-count'), '3/3 exported');
    assert.equal((await opfsWavs(app)).length, 3);

    const token = mock.lastToken();
    const calls = mock.requests.filter(r => r.path.startsWith('/api/') && !r.path.startsWith('/api/mock/'));
    assert.ok(calls.length > 3);
    for (const r of calls) assert.equal(r.headers.authorization, `Bearer ${token}`, r.path);

    // §0 principle 3, after a whole run: the string is in neither the extension's storage nor the
    // page's. A closure is not something a test can look into, but where it must not be, it can.
    const stored = await app.evaluate(() => chrome.storage.local.get(null));
    assert.ok(!JSON.stringify(stored).includes(token), 'the token reached chrome.storage');
    const pageStorage = await suno.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]));
    assert.ok(!pageStorage.includes(token), 'the token reached the page\'s storage');
    const onWindow = await suno.evaluate((t) => Object.keys(window).filter((k) => {
      try { return String(window[k]).includes(t); } catch { return false; }
    }), token);
    assert.deepEqual(onWindow, []);
  } finally {
    await h.close();
  }
});

// ───────────────────────────────────────────── every way the app might send it

for (const [name, options] of [
  ['XMLHttpRequest', { pageTransport: 'xhr' }],
  ['fetch(new Request(url), { headers: new Headers() }), as the real app does', { headersForm: 'bundle' }],
  ['fetch with a plain object', { headersForm: 'object' }],
  ['fetch with a Headers object', { headersForm: 'headers' }],
  ['fetch with a Headers object from another frame', { headersForm: 'foreignHeaders' }],
  ['fetch with an array of pairs', { headersForm: 'array' }],
  ['fetch with a Map', { headersForm: 'map' }],
  ['fetch(new Request(...))', { headersForm: 'request' }],
]) {
  test(`E-8: a token sent with ${name} is captured`, async () => {
    const h = await launchWithExtension({ outMode: 'opfs' });
    try {
      const mock = await installMockSuno(h.context, { fixturesDir, ...options });
      await openSuno(h);
      const app = await openApp(h);
      assert.equal(await bridgeToken(app), mock.lastToken());
    } finally {
      await h.close();
    }
  });
}

test('E-8: the newest token wins, either API host counts, and a Bearer sent anywhere else is ignored', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, { fixturesDir });
    const suno = await openSuno(h);
    const app = await openApp(h);
    const send = (url, token, how = 'fetch') => suno.evaluate(async ([url, token, how]) => {
      const authorization = `bearer ${token}`;
      if (how === 'xhr') {
        await new Promise((done) => {
          const x = new XMLHttpRequest();
          x.onloadend = done;
          x.open('GET', url);
          x.setRequestHeader('AUTHORIZATION', authorization);
          x.send();
        });
      } else {
        await fetch(url, { headers: { authorization } }).catch(() => {});
      }
    }, [url, token, how]);

    const newer = fakeJwt({ serial: 50 });
    await send(`${API}/mock/page-session`, newer);
    assert.equal(await bridgeToken(app), newer);

    const alias = fakeJwt({ serial: 51 });
    await send('https://studio-api.prod.suno.com/api/x', alias);
    assert.equal(await bridgeToken(app), alias);

    // Another host's credentials are none of our business, however much they look like a token.
    await send('https://suno.com/not-the-api', fakeJwt({ serial: 52 }));
    await send('https://suno.com/not-the-api', fakeJwt({ serial: 53 }), 'xhr');
    assert.equal(await bridgeToken(app), alias);

    // Not a JWT, or one with no readable expiry: there is no telling it is live, so it is not kept.
    await send(`${API}/mock/page-session`, 'not-a-jwt');
    assert.equal(await bridgeToken(app), alias);
    assert.equal(mock.lastToken() === alias, false);
  } finally {
    await h.close();
  }
});

test('E-8: on suno.com only /a/ is the API, a relative URL counts, and no other host does', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, { fixturesDir });
    // Neither of these may leave the machine, even with a fake token on it.
    await h.context.route('https://clerk.suno.com/**', (route) => route.abort());
    await h.context.route('https://example.invalid/**', (route) => route.abort());
    const suno = await openSuno(h);
    const app = await openApp(h);
    const send = (url, token, how) => suno.evaluate(async ([url, token, how]) => {
      const Authorization = `Bearer ${token}`;
      if (how === 'xhr') {
        await new Promise((done) => {
          const x = new XMLHttpRequest();
          x.onloadend = done;
          x.open('GET', url);
          x.setRequestHeader('Authorization', Authorization);
          x.send();
        });
      } else if (how === 'request') {
        await fetch(new Request(url), { headers: new Headers({ Authorization }) }).catch(() => {});
      } else {
        await fetch(url, { headers: { Authorization } }).catch(() => {});
      }
    }, [url, token, how]);

    assert.equal(await bridgeToken(app), mock.lastToken());

    let serial = 100;
    for (const [url, how] of [
      [`${SITE_API}/x`, 'request'],
      [`${SITE_API}/x`, 'fetch'],
      [`${SITE_API}/x`, 'xhr'],
      ['/a/api/x', 'request'],
      ['/a/api/x', 'fetch'],
      ['/a/api/x', 'xhr'],
    ]) {
      const token = fakeJwt({ serial: ++serial });
      await send(url, token, how);
      assert.equal(await bridgeToken(app), token, `${how} ${url}`);
    }
    const kept = await bridgeToken(app);

    for (const url of [
      '/foo',
      'https://suno.com/foo',
      'https://suno.com/a',
      'https://suno.com/about/',
      'https://suno.com/a/../foo',
      'https://clerk.suno.com/a/api/x',
      'https://example.invalid/a/api/x',
    ]) {
      for (const how of ['fetch', 'request', 'xhr']) {
        await send(url, fakeJwt({ serial: ++serial }), how);
        assert.equal(await bridgeToken(app), kept, `${how} ${url}`);
      }
    }
  } finally {
    await h.close();
  }
});

// ───────────────────────────────────────────── the wrapper must not be there

test('E-8: wrapping fetch and XHR leaves the page\'s requests, results and errors as they were', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const mock = await installMockSuno(h.context, { fixturesDir });
    const suno = await h.context.newPage();
    const pageErrors = [];
    suno.on('pageerror', (e) => pageErrors.push(String(e)));
    await suno.goto('https://suno.com/create');
    await suno.waitForLoadState('load');

    const seen = await suno.evaluate(async (API) => {
      const outcome = async (fn) => {
        try { return { ok: await fn() }; } catch (e) { return { name: e.name, message: e.message }; }
      };
      const xhrThis = await new Promise((done) => {
        const x = new XMLHttpRequest();
        const opened = x.open('GET', `${API}/billing/info/`);
        const set = x.setRequestHeader('Authorization', 'Bearer not-a-jwt');
        x.onloadend = () => done({ opened: opened === undefined, set: set === undefined, sent, status: x.status, body: x.responseText.length > 0 });
        const sent = x.send() === undefined;
      });
      const posted = new Request(`${API}/mock/page-session`, { method: 'POST', body: 'payload', headers: { Authorization: 'Bearer not-a-jwt' } });
      return {
        name: fetch.name,
        length: fetch.length,
        native: Function.prototype.toString.call(fetch).includes('[native code]'),
        xhrNative: ['open', 'setRequestHeader', 'send'].every((m) =>
          Function.prototype.toString.call(XMLHttpRequest.prototype[m]).includes('[native code]')),
        xhrNames: ['open', 'setRequestHeader', 'send'].map((m) => XMLHttpRequest.prototype[m].name),
        // A Response, not a look-alike, with its body still unread.
        response: await outcome(async () => {
          const r = await fetch(`${API}/billing/info/`);
          return { isResponse: r instanceof Response, bodyUsed: r.bodyUsed, status: r.status, hasBody: Array.isArray((await r.json()).accessible_features) };
        }),
        notFound: await outcome(async () => (await fetch(`${API}/nope/`)).status),
        // Reading a Request's headers must not have spent its body.
        postedRequest: await outcome(async () => (await fetch(posted)).status),
        // Everything that goes wrong has to go wrong the way it does without us.
        badUrl: await outcome(() => fetch('http://[')),
        badThis: await outcome(() => fetch.call({}, `${API}/billing/info/`)),
        aborted: await outcome(() => fetch(`${API}/billing/info/`, { signal: AbortSignal.abort() })),
        badHeaders: await outcome(() => fetch(`${API}/billing/info/`, { headers: [['only-a-name']] })),
        throwingInit: await outcome(() => fetch(`${API}/billing/info/`, { get headers() { throw new RangeError('from the page'); } })),
        odd: await outcome(async () => (await fetch({ toString: () => `${API}/billing/info/` })).status),
        // An iterator can be read once. If observing reads it, the page's request loses its headers.
        oneShot: await outcome(async () => (await fetch('/a/api/one-shot', {
          headers: (function* () { yield ['x-one-shot', 'kept']; })(),
        })).status),
        xhrThis,
        xhrBadThis: await outcome(() => XMLHttpRequest.prototype.open.call({}, 'GET', '/')),
        xhrSendBeforeOpen: await outcome(() => new XMLHttpRequest().send()),
      };
    }, API);

    assert.equal(seen.name, 'fetch');
    assert.equal(seen.length, 1);
    assert.equal(seen.native, true);
    assert.equal(seen.xhrNative, true);
    assert.deepEqual(seen.xhrNames, ['open', 'setRequestHeader', 'send']);
    assert.deepEqual(seen.response, { ok: { isResponse: true, bodyUsed: false, status: 200, hasBody: true } });
    assert.deepEqual(seen.notFound, { ok: 404 });
    assert.deepEqual(seen.postedRequest, { ok: 200 });
    assert.equal(seen.badUrl.name, 'TypeError');
    assert.equal(seen.badThis.name, 'TypeError');
    assert.equal(seen.aborted.name, 'AbortError');
    assert.equal(seen.badHeaders.name, 'TypeError');
    assert.deepEqual(seen.throwingInit, { name: 'RangeError', message: 'from the page' });
    assert.deepEqual(seen.odd, { ok: 200 });
    assert.deepEqual(seen.oneShot, { ok: 200 });
    assert.equal(mock.requests.find(r => r.path === '/a/api/one-shot').headers['x-one-shot'], 'kept');
    assert.deepEqual(seen.xhrThis, { opened: true, set: true, sent: true, status: 200, body: true });
    assert.equal(seen.xhrBadThis.name, 'TypeError');
    assert.equal(seen.xhrSendBeforeOpen.name, 'InvalidStateError');
    assert.deepEqual(pageErrors, []);
  } finally {
    await h.close();
  }
});

// ───────────────────────────────────────────── a token that runs out

test('E-8: a token inside the 30 s margin is not handed out, and the page\'s next signed request replaces it', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, tokenExpiresIn: 20 });
    const suno = await openSuno(h);
    // The service worker, not the app page: the app would see no token and go and open its own
    // tab, which is the next test's subject and would only get in the way of this one.
    const app = h.serviceWorker;

    assert.equal(await bridgeToken(app), null);
    assert.equal((await ask(app, { id: 2, op: 'ping' })).hasToken, false);

    const renewed = fakeJwt({ serial: 90 });
    await suno.evaluate(([url, t]) => fetch(url, { headers: { Authorization: `Bearer ${t}` } }),
      [`${API}/mock/page-session`, renewed]);
    assert.equal(await bridgeToken(app), renewed);
    assert.equal((await ask(app, { id: 3, op: 'ping' })).hasToken, true);
  } finally {
    await h.close();
  }
});

test('E-8: when the user tab\'s token runs out mid-run the client gets a new one in a tab of its own, and the user tab is not reloaded', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    // Thirty-three seconds is three seconds of real life once the margin is taken off, which is
    // long enough for the app to boot on it and short enough to run out before the run starts.
    const mock = await installMockSuno(h.context, { fixturesDir, wavSeconds: 'clip', tokenExpiresIn: 33 });
    const suno = await openSuno(h);
    let navigations = 0;
    suno.on('framenavigated', () => { navigations += 1; });
    const first = mock.lastToken();

    const app = await openApp(h, '&fast=1');
    await app.waitForSelector('#workspaces li', { timeout: 60000 });
    await app.locator('#workspaces li', { hasText: LAKESIDE }).click();
    await app.waitForSelector('#clip-rows tr', { timeout: 60000 });

    mock.setTokenExpiresIn(3600);
    await new Promise((r) => setTimeout(r, 3500));
    await app.click('#start');
    await app.waitForSelector('#outcome:not([hidden])', { timeout: 120000 });

    assert.equal(await app.textContent('#prog-count'), '3/3 exported');
    assert.notEqual(mock.lastToken(), first);
    assert.equal(navigations, 0, 'the user\'s tab was navigated');
    const sunoPages = h.context.pages().filter(p => p.url().startsWith('https://suno.com'));
    assert.equal(sunoPages.length, 2, 'the new token came from a second tab');
    // Everything after the switch went out on the new token.
    const last = mock.requests.filter(r => r.path === '/api/billing/info/').at(-1);
    assert.equal(last.headers.authorization, `Bearer ${mock.lastToken()}`);
  } finally {
    await h.close();
  }
});

// ───────────────────────────────────────────── for the day it comes back

test('E-8: if the page does offer window.Clerk again its token is preferred over one seen in passing', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    await installMockSuno(h.context, { fixturesDir, clerk: true });
    await openSuno(h);
    const app = await openApp(h);
    assert.equal(await bridgeToken(app), CLERK_TOKEN);
  } finally {
    await h.close();
  }
});
