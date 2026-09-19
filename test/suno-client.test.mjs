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
  constructor(handler) {
    this.handler = handler;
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
  if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
  if (msg.op === 'token') return later(port, { id: msg.id, token: 'test-token' });
  if (msg.op === 'api') return later(port, { id: msg.id, result: { echo: msg.path } });
}

function makeChrome({ tabs = [{ id: 7, url: 'https://suno.com/create' }], handler = defaultHandler, state = {} } = {}) {
  const calls = { query: [], create: [], update: [], connect: [], remove: [] };
  const ports = [];
  const chrome = {
    tabs: {
      async query(q) {
        calls.query.push(q);
        return state.noTabs ? [] : tabs;
      },
      async create(opts) {
        calls.create.push(opts);
        if (state.createFails) throw new Error('Chrome refused to create a tab');
        const tab = { id: 99, ...opts };
        tabs.push(tab);
        return tab;
      },
      async update(id, props) {
        calls.update.push([id, props]);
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
        const p = new FakePort(handler);
        ports.push(p);
        return p;
      },
    },
  };
  return { chrome, calls, ports, state };
}

/**
 * A sleep that records what it was asked for and yields one macrotask. Yielding matters: the
 * fake port replies on setTimeout(0), so a sleep that resolved synchronously would make the
 * ping race non-deterministic and these tests flaky for reasons the code does not have.
 */
function makeSleep() {
  const calls = [];
  return { calls, sleep: async (ms) => { calls.push(ms); await new Promise((r) => setTimeout(r, 0)); } };
}

const connected = (over = {}) => {
  const h = makeChrome(over);
  const { calls: sleeps, sleep } = makeSleep();
  const logs = [];
  const client = new SunoClient({ chrome: h.chrome, sleep, log: (m) => logs.push(m) });
  return { ...h, sleeps, logs, client };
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
  const silent = (msg, port) => { if (msg.op !== 'ping') return defaultHandler(msg, port); };
  const h = connected({ handler: silent });
  await assert.rejects(() => h.client.connect(), (e) => e.code === 'no-bridge');
  assert.deepEqual(h.calls.remove, []);
});

// ─────────────────────────────────────────────── (b) id correlation under load

test('three concurrent api calls answered out of order each get their own result — no crossed wires', async () => {
  // The download engine runs six of these in flight; a reply matched by arrival order instead of
  // by id would hand one clip another clip's download url, and nothing would look broken.
  const seen = [];
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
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
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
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
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
    // api: never answers.
  };
  const h = connected({ handler });
  await h.client.connect();
  const pending = h.client.api('/api/never/');
  h.ports.at(-1).drop();
  await assert.rejects(() => pending, (e) => e.code === 'disconnected');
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
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
    if (msg.op === 'token') return later(port, { id: msg.id, error: 'no-token' });
  };
  const h = connected({ handler });
  await h.client.connect();
  await assert.rejects(() => h.client.token(), (e) => e.code === 'not-logged-in');
});

test('api returns the bridge 401/no-token shape verbatim — deciding what it means is the caller\'s job', async () => {
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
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

test('apiRetry asks a second time after a 401, because the bridge mints a fresh token per call (I-17)', async () => {
  // Clerk tokens expire in about a minute and the bridge never caches one, so a 401 in the middle
  // of a long batch is far more often "that token aged out between the two calls" than "signed
  // out". Retrying once costs one round trip; not retrying costs the rest of the run.
  let n = 0;
  const handler = (msg, port) => {
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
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
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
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
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.1.0' });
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
    if (msg.op === 'ping') return later(port, { id: msg.id, ok: true, version: '0.0.9' });
    if (msg.op === 'api') return later(port, { id: msg.id, result: {} });
  };
  const h = connected({ handler });
  assert.equal(h.client.bridgeVersion, null, 'nothing is known before the first ping');
  await h.client.connect();
  assert.equal(h.client.bridgeVersion, '0.0.9');
});
