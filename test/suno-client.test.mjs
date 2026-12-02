/**
 * Unit tests for extension/src/app/suno-client.mjs — the app page's half of the bridge port.
 *
 * Why this is worth a fake-chrome harness rather than an E2E: everything that can go wrong here
 * goes wrong *silently*. An id that is not correlated hands clip B's WAV url to clip A. A missing
 * `autoDiscardable:false` lets Memory Saver drop the suno.com tab an hour into a 60-clip run and
 * every later call fails for no visible reason. A reconnect loop that never stops turns a signed
 * -out session into an infinite spinner. None of those throw; all of them are checkable here.
 *
 * The `chrome` object is injected through the constructor precisely so this file can run under
 * node:test — see the Global Constraints note in the plan (U-25).
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { SunoClient } from '../extension/src/app/suno-client.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_PATH = path.join(HERE, '..', 'extension', 'src', 'app', 'suno-client.mjs');

// ───────────────────────────────────────────────────────────────── fake chrome

/**
 * A fake runtime Port. `disconnect()` deliberately does NOT fire onDisconnect, because Chrome
 * does not either — only the *other* end going away does, which `drop()` models.
 */
class FakePort {
  constructor(handler, tabId) {
    this.handler = handler;
    this.tabId = tabId;
    this.sent = [];
    this.connected = true;
    this._msg = [];
    this._disc = [];
    this.onMessage = { addListener: (f) => this._msg.push(f) };
    this.onDisconnect = { addListener: (f) => this._disc.push(f) };
  }

  postMessage(msg) {
    if (!this.connected) throw new Error('Attempting to use a disconnected port object');
    this.sent.push(msg);
    if (this.handler) this.handler(msg, this);
  }

  /** Bridge → app. */
  emit(msg) {
    if (!this.connected) return;
    for (const f of this._msg) f(msg);
  }

  /** App → bridge, local close. */
  disconnect() {
    this.connected = false;
  }

  /** The tab navigated away / was discarded: the far end vanished. */
  drop() {
    if (!this.connected) return;
    this.connected = false;
    for (const f of this._disc) f();
  }
}

/** Reply to `msg` on the next macrotask, the way a real port round trip lands. */
const later = (port, body) => setTimeout(() => port.emit(body), 0);

/** The default bridge: answers ping, answers token, answers api with an echo of the path. */
function defaultHandler(msg, port) {
  if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
  if (msg.op === 'token') return later(port, { id: msg.id, token: 'test-token' });
  if (msg.op === 'api') return later(port, { id: msg.id, result: { echo: msg.path } });
}

function makeChrome({ tabs: initial = [{ id: 7, url: 'https://suno.com/create' }], handler = defaultHandler, state = {} } = {}) {
  const tabs = [...initial];
  const calls = { query: [], create: [], update: [], connect: [], remove: [], reload: [] };
  const ports = [];
  // Navigating a tab takes its content script with it, so whatever was connected to it drops —
  // and that is the only way the client can learn the old document is really gone.
  const dropPortsOf = (id) => { for (const p of ports) if (p.tabId === id) p.drop(); };
  const created = new Set();
  const fake = { nextTabId: 99 };
  const chrome = {
    tabs: {
      async query(q) {
        calls.query.push(q);
        // `noTabs` means the USER has none open; a tab the client created itself is still there.
        return state.noTabs ? tabs.filter((t) => created.has(t.id)) : tabs;
      },
      async get(id) {
        const tab = tabs.find((t) => t.id === id);
        if (!tab) throw new Error(`No tab with id: ${id}`);
        return tab;
      },
      async reload(id) {
        calls.reload.push(id);
        dropPortsOf(id);
      },
      async create(opts) {
        calls.create.push(opts);
        if (state.createFails) throw new Error('Chrome refused to create a tab');
        const tab = { id: fake.nextTabId, ...opts };
        created.add(tab.id);
        tabs.push(tab);
        return tab;
      },
      async update(id, props) {
        calls.update.push([id, props]);
        if (props.url) dropPortsOf(id);
        return { id, ...props };
      },
      async remove(id) {
        calls.remove.push(id);
        if (state.removeFails) throw new Error('Chrome refused to close the tab');
        const i = tabs.findIndex((t) => t.id === id);
        if (i >= 0) tabs.splice(i, 1);
      },
      connect(id, info) {
        calls.connect.push([id, info]);
        const p = new FakePort(handler, id);
        ports.push(p);
        return p;
      },
    },
  };
  return {
    chrome, calls, ports, state,
    set nextTabId(id) { fake.nextTabId = id; },
  };
}

/**
 * A sleep that records what it was asked for and yields one macrotask. Yielding matters: the
 * fake port replies on setTimeout(0), so a sleep that resolved synchronously would make the
 * ping race non-deterministic and these tests flaky for reasons the code does not have.
 */
function makeSleep() {
  const calls = [];
  // `slow.on` stands in for real time passing, for the one race a zero-length wait always loses.
  const slow = { on: false };
  return { calls, slow, sleep: async (ms) => { calls.push(ms); await new Promise((r) => setTimeout(r, slow.on ? 20 : 0)); } };
}

const connected = ({ now, ...over } = {}) => {
  const h = makeChrome(over);
  const { calls: sleeps, slow, sleep } = makeSleep();
  const logs = [];
  const client = new SunoClient({ chrome: h.chrome, sleep, log: (m) => logs.push(m), ...(now ? { now } : {}) });
  // Object.assign, not spread: the fake's `nextTabId` setter has to stay a setter.
  return Object.assign(h, { sleeps, slowSleep: slow, logs, client });
};

// ───────────────────────────────────────── (a) find or open the suno.com tab

test('connect reuses an existing suno.com tab, so the user never gets a surprise second tab', async () => {
  const h = connected();
  await h.client.connect();
  assert.deepEqual(h.calls.query[0], { url: 'https://suno.com/*' });
  assert.equal(h.calls.create.length, 0);
  assert.equal(h.client.tabId, 7);
});

test('connect opens a background suno.com tab and pins it against Memory Saver when none is open', async () => {
  // autoDiscardable:false is the whole point: Chrome discards background tabs under memory
  // pressure, and a discarded tab takes the content script — and every queued call — with it.
  const h = connected({ state: { noTabs: true } });
  await h.client.connect();
  assert.deepEqual(h.calls.create[0], { url: 'https://suno.com/create', active: false });
  assert.deepEqual(h.calls.update[0], [99, { autoDiscardable: false }]);
  assert.equal(h.client.tabId, 99);
  assert.equal(h.calls.connect[0][1].name, 'suno-wav-bridge');
});

test('connect throws code no-tab when Chrome refuses to open the tab, not a bare TypeError', async () => {
  const h = connected({ state: { noTabs: true, createFails: true } });
  await assert.rejects(() => h.client.connect(), (e) => e.code === 'no-tab' && typeof e.stack === 'string');
});

test('connect picks the suno.com tab the user is actually on, not the first one Chrome happens to list', async () => {
  // 5.1 Finding 1: after a suno.com tab is closed mid-run the query can still hand back a torn-down
  // or long-abandoned one, and the client would bind to it and fail every call from then on. The
  // tab the user is looking at is the one with a live page in it, so `active` wins outright.
  const tabs = [
    { id: 7, url: 'https://suno.com/library', lastAccessed: 100 },
    { id: 8, url: 'https://suno.com/create', active: true, lastAccessed: 50 },
  ];
  const h = connected({ tabs });
  await h.client.connect();
  assert.equal(h.client.tabId, 8);
  assert.equal(h.calls.create.length, 0, 'an existing tab is still never duplicated');
});

test('with no active suno.com tab the most recently used one is taken, not the first in the list', async () => {
  const tabs = [
    { id: 7, url: 'https://suno.com/library', lastAccessed: 100 },
    { id: 8, url: 'https://suno.com/create', lastAccessed: 900 },
    { id: 9, url: 'https://suno.com/song/x', lastAccessed: 300 },
  ];
  const h = connected({ tabs });
  await h.client.connect();
  assert.equal(h.client.tabId, 8);
});

test('a tab this client opened is closed again when its bridge never answers, so failed connects leave no litter', async () => {
  // The user did not ask for this tab and cannot see it — it is opened in the background. Leaving
  // one behind per failed connect means a signed-out session slowly fills the tab strip with
  // suno.com pages nobody opened.
  const silent = (msg, port) => { if (msg.op !== 'ping') return defaultHandler(msg, port); };
  const h = connected({ state: { noTabs: true }, handler: silent });
  await assert.rejects(() => h.client.connect(), (e) => e.code === 'no-bridge');
  assert.deepEqual(h.calls.remove, [99], 'the tab the client created is the tab it cleans up');
});

test('a suno.com tab the USER had open is left alone when its bridge never answers', async () => {
  // The mirror of the rule above, and the more important half: closing a tab the user opened
  // would throw away whatever they had on screen because our content script was not injected.
  // 99 is the client's OWN attempt at a tab; 7, the user's, must come through all of this untouched.
  const silent = (msg, port) => { if (msg.op !== 'ping') return defaultHandler(msg, port); };
  const h = connected({ handler: silent });
  await assert.rejects(() => h.client.connect(), (e) => e.code === 'no-bridge');
  assert.deepEqual(h.calls.remove, [99]);
  assert.deepEqual(h.calls.reload, []);
});

// ─────────────────────────────────────────────── (b) id correlation under load

test('three concurrent api calls answered out of order each get their own result — no crossed wires', async () => {
  // The download engine runs six of these in flight; a reply matched by arrival order instead of
  // by id would hand one clip another clip's download url, and nothing would look broken.
  const seen = [];
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    seen.push(msg);
    if (seen.length === 3) {
      for (const m of [...seen].reverse()) port.emit({ id: m.id, result: { echo: m.path } });
    }
  };
  const h = connected({ handler });
  await h.client.connect();
  const paths = ['/api/one/', '/api/two/', '/api/three/'];
  const out = await Promise.all(paths.map((p) => h.client.api(p)));
  assert.deepEqual(out, paths.map((p) => ({ echo: p })));
});

// ──────────────────────────────────────────────────── (c) 429 backoff

test('apiRetry rides out two 429s with the documented 2s/4s backoff instead of failing the clip', async () => {
  let n = 0;
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    n++;
    later(port, { id: msg.id, result: n <= 2 ? { __error: 429, body: 'slow down' } : { ok: true } });
  };
  const h = connected({ handler });
  await h.client.connect();
  assert.deepEqual(await h.client.apiRetry('/api/feed/'), { ok: true });
  assert.equal(n, 3);
  // connect's ping timer also uses the injected sleep, so filter to the backoff waits.
  assert.deepEqual(h.sleeps.filter((ms) => ms >= 1000), [2000, 4000]);
});

// ───────────────────────────────────────────── (d) disconnect and reconnect

test('a dropped port is reconnected exactly once on the next api call and the call still succeeds', async () => {
  const h = connected();
  await h.client.connect();
  const before = h.calls.connect.length;
  h.ports.at(-1).drop();
  assert.deepEqual(await h.client.api('/api/after/'), { echo: '/api/after/' });
  assert.equal(h.calls.connect.length, before + 1, 'exactly one reconnect');
  assert.equal(h.calls.query.length, 2, 'reconnect re-finds the tab (it may be a different one)');
  assert.ok(h.logs.includes('reconnecting'));
});

test('calls in flight when the port drops reject with code disconnected rather than hanging forever', async () => {
  // A hung promise is worse than an error here: the download engine would sit on a worker slot
  // for the rest of the run with nothing to show the user.
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    // api: never answers.
  };
  const h = connected({ handler });
  await h.client.connect();
  const pending = h.client.api('/api/never/');
  h.ports.at(-1).drop();
  await assert.rejects(() => pending, (e) => e.code === 'disconnected');
});

test('connect() again while a call is in flight lets that call finish, so Doctor never cuts a read off', async () => {
  // Found on a live run (2026-12-03): pressing Doctor while the page was still booting called
  // connect() a second time, which tore the working port down; the boot's billing read rejected
  // `disconnected`, its note was overwritten by the workspace list's, and the header showed
  // route and allowance as "—" for the rest of the session. A run's polls would die the same way.
  const held = [];
  const handler = (msg, port) => {
    if (msg.op === 'api' && msg.path === '/api/billing/info/') { held.push(() => port.emit({ id: msg.id, result: { ok: 1 } })); return; }
    return defaultHandler(msg, port);
  };
  const h = connected({ handler });
  await h.client.connect();
  const billing = h.client.apiRetry('/api/billing/info/');
  await new Promise((r) => setTimeout(r, 0));
  await h.client.connect();          // Doctor's D1
  for (const answer of held) answer();
  assert.deepEqual(await billing, { ok: 1 });
  // …and the new connection works too.
  assert.deepEqual(await h.client.api('/api/after/'), { echo: '/api/after/' });
});

test('when the reconnect also fails the error is code disconnected, not a second silent retry', async () => {
  const h = connected();
  await h.client.connect();
  h.ports.at(-1).drop();
  h.state.noTabs = true;
  h.state.createFails = true;
  await assert.rejects(() => h.client.api('/api/after/'), (e) => e.code === 'disconnected');
});

// ──────────────────────────────────────── (e) signed-out: two different answers

test('token throws code not-logged-in so the UI can say "sign in" instead of "Suno is down"', async () => {
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    if (msg.op === 'token') return later(port, { id: msg.id, error: 'no-token' });
  };
  const h = connected({ handler });
  await h.client.connect();
  await assert.rejects(() => h.client.token(), (e) => e.code === 'not-logged-in');
});

test('api returns the bridge 401/no-token shape verbatim — deciding what it means is the caller\'s job', async () => {
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    if (msg.op === 'api') return later(port, { id: msg.id, result: { __error: 401, body: 'no-token' } });
  };
  const h = connected({ handler });
  await h.client.connect();
  assert.deepEqual(await h.client.api('/api/billing/info/'), { __error: 401, body: 'no-token' });
});

// ─────────────────────────────────────────────── (f) bridge never answers

test('connect gives up with code no-bridge after retrying the ping, rather than waiting forever', async () => {
  const h = connected({ handler: () => {} });
  await assert.rejects(() => h.client.connect(), (e) => e.code === 'no-bridge');
  assert.ok(h.sleeps.length >= 2, 'the ping is retried while the content script boots');
  assert.ok(h.sleeps.every((ms) => ms <= 1000), `ping retries stay snappy, got ${h.sleeps}`);
  assert.ok(h.calls.connect.length >= 2, 'each retry opens a fresh port');
});

// ───────────────────────────────────── (g) §0 principle 3: the token never leaks

test('nothing the client logs contains a token or an Authorization header (站長決策 §0.3)', async () => {
  const h = connected();
  await h.client.connect();
  assert.equal(await h.client.token(), 'test-token');
  await h.client.api('/api/feed/');
  h.ports.at(-1).drop();
  await h.client.api('/api/feed/');
  await h.client.close();
  assert.ok(h.logs.length > 0, 'the client reports its lifecycle events');
  for (const line of h.logs) {
    assert.equal(typeof line, 'string');
    assert.ok(!/Bearer|test-token|authorization/i.test(line), `log line leaks credentials: ${line}`);
  }
  assert.ok(h.logs.includes('connected'));
});

test('close drops the port but never the tab — the suno.com tab belongs to the user', async () => {
  const h = connected();
  await h.client.connect();
  await h.client.close();
  assert.equal(h.ports.at(-1).connected, false);
  assert.equal(h.calls.create.length, 0);
  assert.deepEqual(h.calls.remove, []);
});

// ────────────────────────────────── structural: injected chrome, one import

test('suno-client imports only core/poll.mjs and touches chrome only through the constructor', async () => {
  const src = fs.readFileSync(CLIENT_PATH, 'utf8');
  const imports = [...src.matchAll(/^import .*? from '([^']+)';/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['../core/poll.mjs']);
  // A bare `chrome.` would work in the tab and break every test here — and, worse, would make the
  // client untestable exactly where the silent bugs live.
  assert.equal(src.match(/(^|[^.#\w])chrome\./m), null, 'chrome must come from the constructor');
  assert.equal(src.includes('console.log'), false, 'no console.log in shipped extension code');
});

// ─────────────────────────────────── openSunoTab: the signed-out screen's only offer

test('openSunoTab opens suno.com in the foreground — the same address connect() adopts, from one constant', async () => {
  // Two copies of the URL is the failure worth guarding: the user signs in on one page while the
  // bridge keeps waiting for a tab matching the other, and the screen never changes.
  const h = connected();
  const tab = await h.client.openSunoTab();
  assert.deepEqual(h.calls.create.at(-1), { url: 'https://suno.com/create', active: true });
  assert.equal(tab.id, 99);
});

test('openSunoTab returns null instead of throwing when Chrome refuses, so a click handler cannot break the page', async () => {
  const h = connected({ state: { createFails: true } });
  assert.equal(await h.client.openSunoTab(), null);
  for (const line of h.logs) assert.ok(!/test-token/.test(line));
});

// ───────────────────────────── (h) an expired token is one retry, not a dead run

test('apiRetry asks a second time after a 401, because the page may already hold a newer token (I-17)', async () => {
  // The page signs its own requests with a token that rotates and the bridge takes the newest one
  // on every call, so a 401 in the middle of a long batch is far more often "that token aged out"
  // than "signed out". Retrying once costs one round trip; not retrying costs the rest of the run.
  let n = 0;
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    n++;
    later(port, { id: msg.id, result: n === 1 ? { __error: 401, body: 'no-token' } : { ok: true } });
  };
  const h = connected({ handler });
  await h.client.connect();

  assert.deepEqual(await h.client.apiRetry('/api/billing/info/'), { ok: true });
  assert.equal(n, 2, 'exactly one extra call');
  // A 401 is not a rate limit: backing off here would add seconds to every signed-out run.
  assert.deepEqual(h.sleeps.filter((ms) => ms >= 1000), []);
});

test('a second 401 is handed back verbatim — only the caller knows whether that means "sign in"', async () => {
  let n = 0;
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    n++;
    later(port, { id: msg.id, result: { __error: 401, body: 'no-token' } });
  };
  const h = connected({ handler });
  await h.client.connect();

  assert.deepEqual(await h.client.apiRetry('/api/billing/info/'), { __error: 401, body: 'no-token' });
  assert.equal(n, 2, 'retried once and then stopped — not a loop against a signed-out session');
});

test('a second 401 drops the port, so the next call goes looking for the suno.com tab again', async () => {
  // 5.1 Finding 1 again, from the session side. A tab that has been navigated away from Suno (or
  // signed out inside) keeps answering the port — with 401 forever. Holding that port means every
  // later call, including the one the user makes after signing in on a NEW tab, asks the dead one.
  // Dropping it costs one re-query and is the only thing that lets a resume actually reconnect.
  let n = 0;
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken: true });
    n++;
    later(port, { id: msg.id, result: n <= 2 ? { __error: 401, body: 'no-token' } : { ok: true } });
  };
  const h = connected({ handler });
  await h.client.connect();
  const queriesAfterConnect = h.calls.query.length;

  await h.client.apiRetry('/api/billing/info/');
  assert.equal(h.calls.query.length, queriesAfterConnect, 'the teardown itself makes no query');

  assert.deepEqual(await h.client.api('/api/billing/info/'), { ok: true });
  assert.ok(h.calls.query.length > queriesAfterConnect, 'the next call re-finds the tab');
});

// ───────────────────────────── (i) which bridge is actually answering

test('bridgeVersion reports the version the content script answered with, not the manifest\'s', async () => {
  // The two differ exactly when the suno.com tab is still running the previous build's content
  // script after an extension update — the failure that looks like "Suno changed something".
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.0.9', hasToken: true });
    if (msg.op === 'api') return later(port, { id: msg.id, result: {} });
  };
  const h = connected({ handler });
  assert.equal(h.client.bridgeVersion, null, 'nothing is known before the first ping');
  await h.client.connect();
  assert.equal(h.client.bridgeVersion, '0.0.9');
});

// ───────────────────────────── (j) getting a token out of a real suno.com
//
// Suno's build no longer exposes the session on the page, so a token exists only once the page has
// made an authenticated request of its own, and only in a page whose content script was there to
// see it. Everything below is what follows from that. Tab 7 is always the USER's; 99 is the
// client's own.

const USER_TAB = 7;
const OWN_TAB = 99;

// Every attempt on a tab costs one 500 ms step, whichever way it ends, so ports opened IS the clock.
// (Summing the fake sleep would count each ping's timeout timer as well, which real time does not:
// that timer runs alongside the ping rather than after it.)
const STEP = 500;
const tick = () => new Promise((r) => setTimeout(r, 0));

/** Ping replies per tab: absent never answers, 'tokenless' answers without one, 'token' with. */
function bridgeOf(state) {
  return (msg, port) => {
    const mode = state[port.tabId];
    if (!mode) return;
    const hasToken = mode === 'token';
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0', hasToken });
    if (msg.op === 'token') return later(port, hasToken ? { id: msg.id, token: 'test-token' } : { id: msg.id, error: 'no-token' });
    if (msg.op === 'api') {
      return later(port, { id: msg.id, result: hasToken ? { from: port.tabId, path: msg.path } : { __error: 401, body: 'no-token' } });
    }
  };
}

/** The user's tab was not reloaded, not navigated and not closed. */
function assertUserTabUntouched(h) {
  assert.ok(!h.calls.reload.includes(USER_TAB), 'the user tab was reloaded');
  assert.ok(!h.calls.remove.includes(USER_TAB), 'the user tab was closed');
  assert.ok(!h.calls.update.some(([id, props]) => id === USER_TAB && props.url), 'the user tab was navigated');
}

test('a tab opened before the extension loaded has no content script, so the client uses its own tab and leaves that one alone', async () => {
  // The first thing that happens after installing: suno.com is already open, signed in, and our
  // scripts were never injected into it. Reloading it would fix that and lose what the user typed.
  const h = connected({ handler: bridgeOf({ [OWN_TAB]: 'token' }) });
  await h.client.connect();
  assert.equal(h.client.tabId, OWN_TAB);
  assert.deepEqual(h.calls.create, [{ url: 'https://suno.com/create', active: false }]);
  assert.deepEqual(h.calls.update[0], [OWN_TAB, { autoDiscardable: false }], 'pinned against Memory Saver');
  assert.equal(await h.client.token(), 'test-token');
  assertUserTabUntouched(h);
});

test('a user tab is given about three seconds, then the client stops waiting on it', async () => {
  const h = connected({ handler: bridgeOf({ [USER_TAB]: 'tokenless', [OWN_TAB]: 'token' }) });
  let waited = null;
  const create = h.chrome.tabs.create;
  h.chrome.tabs.create = async (o) => {
    waited = h.calls.connect.length * STEP;
    return create(o);
  };
  await h.client.connect();
  assert.equal(h.client.tabId, OWN_TAB);
  assert.ok(waited >= 2000 && waited <= 3500, `waited ${waited} ms`);
  assertUserTabUntouched(h);
});

test('a token that shows up during that wait is used, and no tab is opened', async () => {
  // A page that has just loaded is about to sign its first request. Opening a second tab because
  // we asked a moment too early would be a surprise tab for no reason.
  const bridges = { [USER_TAB]: 'tokenless' };
  const h = connected({ handler: bridgeOf(bridges) });
  setTimeout(() => { bridges[USER_TAB] = 'token'; }, 3);
  await h.client.connect();
  assert.equal(h.client.tabId, USER_TAB);
  assert.equal(h.calls.create.length, 0);
});

test('a signed-out session keeps its meaning: connect succeeds, token says not-logged-in, api says 401 no-token, and our tab is closed', async () => {
  const h = connected({ handler: bridgeOf({ [USER_TAB]: 'tokenless', [OWN_TAB]: 'tokenless' }) });
  await h.client.connect();
  assert.deepEqual(h.calls.remove, [OWN_TAB], 'no litter: the tab we opened to look is closed again');
  assert.equal(h.client.tabId, USER_TAB, 'the tab that did answer is the one Doctor reports');
  assert.equal(h.client.bridgeVersion, '0.1.0');
  await assert.rejects(() => h.client.token(), (e) => e.code === 'not-logged-in');
  assert.deepEqual(await h.client.api('/api/billing/info/'), { __error: 401, body: 'no-token' });
  assert.equal(h.calls.create.length, 1, 'asking twice more must not open two more tabs');
  assertUserTabUntouched(h);
});

test('signed out with no suno.com tab at all ends the same way, with nothing left open', async () => {
  const h = connected({ handler: bridgeOf({ [OWN_TAB]: 'tokenless' }), state: { noTabs: true } });
  await h.client.connect();
  assert.deepEqual(h.calls.remove, [OWN_TAB]);
  assert.equal(h.client.tabId, null);
  await assert.rejects(() => h.client.token(), (e) => e.code === 'not-logged-in');
});

test('the signed-out verdict arrives in under twenty seconds, not the forty the old ping loop could take', async () => {
  // The whole budget, in the only clock this test has: every wait goes through the injected sleep.
  for (const bridges of [{ [USER_TAB]: 'tokenless', [OWN_TAB]: 'tokenless' }, {}]) {
    const h = connected({ handler: bridgeOf(bridges) });
    await h.client.connect().catch((e) => assert.equal(e.code, 'no-bridge'));
    const ms = h.calls.connect.length * STEP;
    assert.ok(ms >= 10000 && ms <= 19000, `took ${ms} ms`);
  }
});

test('a first load bounced to the marketing page gets a second load of /create, like settleLogin', async () => {
  // Nothing authenticated is requested on the homepage, so "no token yet" there says nothing about
  // the session. Reloading would only reload the homepage: it has to be sent back to /create.
  const bridges = { [OWN_TAB]: 'tokenless' };
  const h = connected({ handler: bridgeOf(bridges), state: { noTabs: true } });
  const update = h.chrome.tabs.update;
  h.chrome.tabs.update = async (id, props) => {
    if (props.url) bridges[OWN_TAB] = 'token';
    return update(id, props);
  };
  await h.client.connect();
  assert.equal(h.client.tabId, OWN_TAB);
  assert.deepEqual(h.calls.update.filter(([, p]) => p.url), [[OWN_TAB, { url: 'https://suno.com/create' }]]);
  assert.deepEqual(h.calls.remove, []);
});

test('a tab that has not even answered yet is still loading, so it is not sent back to the start', async () => {
  // Restarting a slow load at the nine-second mark is how a slow connection would never finish.
  const h = connected({ handler: bridgeOf({}), state: { noTabs: true } });
  await assert.rejects(() => h.client.connect(), (e) => e.code === 'no-bridge');
  assert.deepEqual(h.calls.update.filter(([, p]) => p.url), []);
});

test('six calls landing on a lost port open one tab between them, not six', async () => {
  const bridges = { [USER_TAB]: 'token', [OWN_TAB]: 'token' };
  const h = connected({ handler: bridgeOf(bridges) });
  await h.client.connect();
  h.ports.at(-1).drop();
  delete bridges[USER_TAB];
  await Promise.all([1, 2, 3, 4, 5, 6].map((n) => h.client.api(`/api/${n}/`)));
  assert.equal(h.calls.create.length, 1);
});

test('a port lost to our own tab is rebuilt on that tab rather than opening another', async () => {
  const h = connected({ handler: bridgeOf({ [OWN_TAB]: 'token' }), state: { noTabs: true } });
  await h.client.connect();
  h.ports.at(-1).drop();
  assert.deepEqual(await h.client.api('/api/x/'), { from: OWN_TAB, path: '/api/x/' });
  assert.equal(h.calls.create.length, 1);
});

// ───────────────────────────── (k) a token that runs out in the middle of a batch

/** Connected to OUR tab, with a fake reload that renews the token the way a real page load does. */
async function onOwnTab(wrap = (base) => base) {
  const bridges = { [OWN_TAB]: 'token' };
  const h = connected({ handler: wrap(bridgeOf(bridges)), state: { noTabs: true } });
  await h.client.connect();
  const reload = h.chrome.tabs.reload;
  h.chrome.tabs.reload = async (id) => {
    await reload(id);
    bridges[OWN_TAB] = 'token';
  };
  return { h, bridges };
}

test('an expired token on our own tab costs one reload, shared by every call that noticed', async () => {
  const { h, bridges } = await onOwnTab();
  bridges[OWN_TAB] = 'tokenless';
  const out = await Promise.all(['/a/', '/b/', '/c/'].map((p) => h.client.apiRetry(p)));
  assert.deepEqual(out.map((r) => r.path), ['/a/', '/b/', '/c/']);
  assert.deepEqual(h.calls.reload, [OWN_TAB], 'three 401s, one reload');
  assert.equal(h.calls.create.length, 1);
});

test('a 401 that was already on its way when the refresh finished does not reload again', async () => {
  // The slow worker: its request left with the old token and its answer lands after the refresh.
  // Reloading for it would cut off every call that had just recovered. Staged on a user tab, whose
  // port survives the move, because a reload would have cut this call off instead of answering it.
  const held = [];
  const bridges = { [USER_TAB]: 'token', [OWN_TAB]: 'token' };
  const base = bridgeOf(bridges);
  const h = connected({
    handler: (msg, port) => {
      if (msg.op === 'api' && msg.path === '/slow/' && !held.length) return held.push({ msg, port });
      return base(msg, port);
    },
  });
  await h.client.connect();
  const slow = h.client.apiRetry('/slow/');
  await tick();
  bridges[USER_TAB] = 'tokenless';
  await h.client.apiRetry('/fast/');
  assert.equal(h.client.tabId, OWN_TAB);
  held[0].port.emit({ id: held[0].msg.id, result: { __error: 401, body: 'expired' } });
  assert.deepEqual(await slow, { from: OWN_TAB, path: '/slow/' });
  assert.deepEqual(h.calls.reload, [], 'our tab has a good token; nothing needed reloading');
  assert.equal(h.calls.create.length, 1);
});

test('a GET in flight when our reload cuts the port is sent once more, so the run never reads it as a lost tab', async () => {
  let n = 0;
  const { h, bridges } = await onOwnTab((base) => (msg, port) => {
    if (msg.op === 'api' && msg.path === '/poll/' && ++n === 1) return; // cut off mid-flight
    return base(msg, port);
  });
  const poll = h.client.apiRetry('/poll/');
  await tick();
  bridges[OWN_TAB] = 'tokenless';
  await h.client.apiRetry('/other/');
  assert.deepEqual(await poll, { from: OWN_TAB, path: '/poll/' });
  assert.equal(n, 2, 'exactly one resend');
});

test('a POST still in flight when our reload finally cuts the port is NOT resent: Suno may already have acted on it', async () => {
  // convert_wav is a one-shot on the counted route. Sending it twice can spend the allowance twice,
  // so this is the one call that has to report the cut and let the run stop as resumable.
  let posts = 0;
  const { h, bridges } = await onOwnTab((base) => (msg, port) => {
    if (msg.op === 'api' && msg.path === '/convert/') { posts++; return; }
    return base(msg, port);
  });
  const post = h.client.apiRetry('/convert/', { method: 'POST' });
  post.catch(() => {});
  await tick();
  bridges[OWN_TAB] = 'tokenless';
  await h.client.apiRetry('/other/');
  await assert.rejects(() => post, (e) => e.code === 'disconnected');
  assert.equal(posts, 1);
});

test('our reload waits for a POST in flight to finish first, so the cut above is the rare case', async () => {
  const order = [];
  const { h, bridges } = await onOwnTab((base) => (msg, port) => {
    if (msg.op === 'api' && msg.path === '/convert/') {
      return setTimeout(() => { order.push('post answered'); port.emit({ id: msg.id, result: {} }); }, 5);
    }
    return base(msg, port);
  });
  // The fake sleep is instant, which would make the settle window lose this race every time.
  const reload = h.chrome.tabs.reload;
  h.chrome.tabs.reload = async (id) => { order.push('reload'); return reload(id); };
  const post = h.client.apiRetry('/convert/', { method: 'POST' });
  await tick();
  bridges[OWN_TAB] = 'tokenless';
  h.slowSleep.on = true;
  await h.client.apiRetry('/other/');
  assert.deepEqual(await post, {});
  assert.deepEqual(order, ['post answered', 'reload']);
});

test('an expired token on the USER tab opens our own tab and never reloads theirs', async () => {
  // A long batch outlives a token, and their page may be sitting idle with nothing renewing it. It
  // is still theirs: they may be half way through a lyric.
  const bridges = { [USER_TAB]: 'token', [OWN_TAB]: 'token' };
  const h = connected({ handler: bridgeOf(bridges) });
  await h.client.connect();
  bridges[USER_TAB] = 'tokenless';
  assert.deepEqual(await h.client.apiRetry('/api/feed/'), { from: OWN_TAB, path: '/api/feed/' });
  assert.equal(h.client.tabId, OWN_TAB);
  assert.equal(h.calls.create.length, 1);
  assertUserTabUntouched(h);
});

test('a 401 on a user tab that still holds a valid token is retried there, without opening anything', async () => {
  let n = 0;
  const base = bridgeOf({ [USER_TAB]: 'token' });
  const h = connected({
    handler: (msg, port) => {
      if (msg.op === 'api' && ++n === 1) return later(port, { id: msg.id, result: { __error: 401, body: 'expired' } });
      return base(msg, port);
    },
  });
  await h.client.connect();
  assert.deepEqual(await h.client.apiRetry('/api/feed/'), { from: USER_TAB, path: '/api/feed/' });
  assert.equal(h.calls.create.length, 0);
});

test('calls still in flight on the user tab finish there when the client moves to its own tab', async () => {
  // Moving is not a disconnect: the page is alive, so its answer is still coming, and calling it
  // lost would stop the run over a request that was going to succeed.
  const held = [];
  const bridges = { [USER_TAB]: 'token', [OWN_TAB]: 'token' };
  const base = bridgeOf(bridges);
  const h = connected({
    handler: (msg, port) => {
      if (msg.op === 'api' && msg.path === '/slow/') return held.push({ msg, port });
      return base(msg, port);
    },
  });
  await h.client.connect();
  const slow = h.client.apiRetry('/slow/');
  await tick();
  bridges[USER_TAB] = 'tokenless';
  await h.client.apiRetry('/api/feed/');
  assert.equal(h.client.tabId, OWN_TAB);
  held[0].port.emit({ id: held[0].msg.id, result: { ok: true } });
  assert.deepEqual(await slow, { ok: true });
});

test('a refresh that finds nobody signed in reports 401, closes our tab, and does not start over for every call', async () => {
  // kickOff walks every clip: without a verdict, sixty 401s would each cost a fifteen-second tab.
  const { h, bridges } = await onOwnTab();
  bridges[OWN_TAB] = 'tokenless';
  h.chrome.tabs.reload = async (id) => {
    h.calls.reload.push(id);
    for (const p of h.ports) if (p.tabId === id) p.drop();
  };
  assert.deepEqual(await h.client.apiRetry('/a/'), { __error: 401, body: 'no-token' });
  assert.deepEqual(h.calls.remove, [OWN_TAB]);
  for (const p of ['/b/', '/c/', '/d/']) assert.equal((await h.client.apiRetry(p)).__error, 401);
  assert.equal(h.calls.create.length, 1);
  assert.deepEqual(h.calls.reload, [OWN_TAB]);
});

test('after that verdict, signing in on a tab of their own is noticed on the next call', async () => {
  // The Resume button: the page never reconnects by itself, so without this the run could not come
  // back without reloading the app page.
  const bridges = { [USER_TAB]: 'tokenless', [OWN_TAB]: 'tokenless' };
  const h = connected({ handler: bridgeOf(bridges) });
  await h.client.connect();
  bridges[USER_TAB] = 'token';
  assert.deepEqual(await h.client.apiRetry('/api/feed/'), { from: USER_TAB, path: '/api/feed/' });
  assert.equal(h.calls.create.length, 1);
});

test('once the verdict is old the client looks properly again, opening its own tab', async () => {
  let t = 1000;
  const bridges = { [OWN_TAB]: 'tokenless' };
  const h = connected({ handler: bridgeOf(bridges), state: { noTabs: true }, now: () => t });
  await h.client.connect();
  t += 60000;
  bridges[OWN_TAB] = 'token';
  assert.deepEqual(await h.client.apiRetry('/api/feed/'), { from: OWN_TAB, path: '/api/feed/' });
  assert.equal(h.calls.create.length, 2);
});

test('a tab of ours the user has switched to is theirs now: it is neither reloaded nor closed', async () => {
  const { h, bridges } = await onOwnTab();
  (await h.chrome.tabs.get(OWN_TAB)).active = true;
  bridges[OWN_TAB] = 'tokenless';
  const create = h.chrome.tabs.create;
  h.chrome.tabs.create = async (o) => {
    h.nextTabId = 100;
    bridges[100] = 'token';
    return create(o);
  };
  assert.deepEqual(await h.client.apiRetry('/a/'), { from: 100, path: '/a/' });
  assert.deepEqual(h.calls.reload, []);
  assert.deepEqual(h.calls.remove, []);
});

test('a tab of ours the user has switched to counts as theirs on the next connect too', async () => {
  // It holds a good token, so it is simply used; what must not happen is the search skipping it as
  // "ours" and opening yet another tab beside the one they are looking at.
  const { h } = await onOwnTab();
  (await h.chrome.tabs.get(OWN_TAB)).active = true;
  await h.client.connect();
  assert.equal(h.client.tabId, OWN_TAB);
  assert.equal(h.calls.create.length, 1);
  h.ports.at(-1).drop();
  await h.client.connect();
  assert.deepEqual(h.calls.reload, []);
});

// The check that decided to reload can be seconds old by the time the reload happens, and the user
// may have gone to the tab in between. Each of these moves them there at the last possible moment.

test('a tab the user switches to while we probe it is not reloaded on the way to a new tab', async () => {
  let armed = false;
  const { h, bridges } = await onOwnTab((base) => (msg, port) => {
    if (armed && msg.op === 'ping' && port.tabId === OWN_TAB) h.chrome.tabs.get(OWN_TAB).then((t) => { t.active = true; });
    return base(msg, port);
  });
  bridges[OWN_TAB] = 'tokenless';
  const create = h.chrome.tabs.create;
  h.chrome.tabs.create = async (o) => {
    h.nextTabId = 100;
    bridges[100] = 'token';
    return create(o);
  };
  armed = true;
  await h.client.connect();
  assert.equal(h.client.tabId, 100);
  assert.deepEqual(h.calls.reload, []);
  assert.deepEqual(h.calls.remove, []);
});

test('a tab the user switches to during its first load is not sent back to /create', async () => {
  const bridges = { [OWN_TAB]: 'tokenless' };
  const h = connected({
    handler: (msg, port) => {
      if (msg.op === 'ping') h.chrome.tabs.get(OWN_TAB).then((t) => { t.active = true; });
      return bridgeOf(bridges)(msg, port);
    },
    state: { noTabs: true },
  });
  await h.client.connect();
  assert.deepEqual(h.calls.update.filter(([, p]) => p.url), []);
  assert.deepEqual(h.calls.remove, []);
});

test('a tab the user switches to while our reload waits for a POST is not reloaded', async () => {
  let answerPost = null;
  const { h, bridges } = await onOwnTab((base) => (msg, port) => {
    if (msg.op === 'api' && msg.path === '/convert/') {
      answerPost = () => port.emit({ id: msg.id, result: {} });
      return undefined;
    }
    return base(msg, port);
  });
  const create = h.chrome.tabs.create;
  h.chrome.tabs.create = async (o) => {
    h.nextTabId = 100;
    bridges[100] = 'token';
    return create(o);
  };
  const post = h.client.apiRetry('/convert/', { method: 'POST' });
  await tick();
  bridges[OWN_TAB] = 'tokenless';
  // The first look at the tab says it is ours, which is what starts the wait. The user arrives
  // during that wait, so only a second look can know.
  const get = h.chrome.tabs.get;
  h.chrome.tabs.get = async (id) => {
    const tab = await get(id);
    h.chrome.tabs.get = get;
    setTimeout(() => { tab.active = true; answerPost(); }, 0);
    return tab;
  };
  h.slowSleep.on = true;
  assert.deepEqual(await h.client.apiRetry('/other/'), { from: 100, path: '/other/' });
  assert.deepEqual(await post, {});
  assert.deepEqual(h.calls.reload, []);
  assert.deepEqual(h.calls.remove, []);
});

test('a reload that fails because our tab has gone falls back to finding a tab again', async () => {
  const { h, bridges } = await onOwnTab();
  bridges[OWN_TAB] = 'tokenless';
  h.chrome.tabs.reload = async () => { throw new Error('No tab with id'); };
  const create = h.chrome.tabs.create;
  h.chrome.tabs.create = async (o) => {
    bridges[OWN_TAB] = 'token';
    return create(o);
  };
  assert.deepEqual(await h.client.apiRetry('/a/'), { from: OWN_TAB, path: '/a/' });
});

test('a port that reached nobody has its lastError read, or Chrome logs every retry as an extension error', async () => {
  // tabs.connect to a tab with no content script (still loading, or left over from before an
  // extension reload) is routine here: #probe retries it on purpose. Chrome reports that through
  // runtime.lastError and, if onDisconnect does not read it, files it on chrome://extensions as
  // "Unchecked runtime.lastError" once per retry, on a run that goes on to work.
  const h = connected();
  let reads = 0;
  h.chrome.runtime = { get lastError() { reads += 1; return { message: 'Receiving end does not exist.' }; } };
  await h.client.connect();
  h.ports.at(-1).drop();
  assert.equal(reads, 1);
});
