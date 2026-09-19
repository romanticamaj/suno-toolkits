/**
 * The app page's half of the content-script bridge: find (or open) a suno.com tab, hold one port
 * to `cs-bridge.js`, and turn its message protocol into promises.
 *
 * 站長決策 §0 principle 1 says every studio-api call goes out from a suno.com page, so this class
 * is the only way the app talks to Suno — there is no fetch() here and no host permission for
 * studio-api to fall back on. Principle 3 says the token stays put: `token()` asks the bridge
 * each time and hands the string to the caller, and nothing in this file writes it to storage or
 * to `log`. The bridge re-reads it from Clerk per call anyway (they expire in ~60 s), so caching
 * one here would buy a stale token and an unexplainable 401 an hour into a long run.
 *
 * `chrome` comes through the constructor rather than off the global: that is what lets the whole
 * file run under node:test, which is where the silent failures in this layer get caught — a reply
 * matched by arrival order instead of by id crosses two clips' results without erroring.
 */
import { withBackoff429 } from '../core/poll.mjs';

const PORT_NAME = 'suno-wav-bridge';
const SUNO_TAB_URL = 'https://suno.com/create';
const SUNO_TAB_GLOB = 'https://suno.com/*';

// Content scripts are injected at document_idle, so a tab we just created is not listening yet.
// 500 ms × 40 = 20 s, which covers a cold suno.com load on a slow connection.
const PING_INTERVAL_MS = 500;
const PING_TRIES = 40;

/** Errors carry a `code` the UI can branch on, and a stack for the ones it cannot. */
const failure = (message, code) => Object.assign(new Error(message), { code });

export class SunoClient {
  #chrome;
  #sleep;
  #log;
  #port = null;
  #tabId = null;
  #seq = 0;
  #pending = new Map();
  #bridgeVersion = null;

  constructor({ chrome, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} } = {}) {
    this.#chrome = chrome;
    this.#sleep = sleep;
    this.#log = log;
  }

  get tabId() {
    return this.#tabId;
  }

  /**
   * The version the content script reported in its ping reply, or null before the first one.
   *
   * It is not the manifest's version, and the difference is the point: after an extension update
   * an already-open suno.com tab keeps running the PREVIOUS build's content script until it is
   * reloaded. Doctor shows this number so that failure reads as "reload the tab" rather than as
   * "Suno changed something".
   */
  get bridgeVersion() {
    return this.#bridgeVersion;
  }

  /**
   * Attach to the bridge: find or open the tab, then ping until it answers.
   *
   * @throws {Error & {code: 'no-tab'|'no-bridge'}}
   */
  async connect() {
    this.#teardown();
    const { id: tabId, created } = await this.#findOrOpenTab();
    this.#tabId = tabId;
    // Memory Saver discards background tabs under pressure, and a discarded tab loses its content
    // script. A 60-clip download would then fail in the middle with nothing on screen to explain
    // it, so the one tab we depend on is pinned. Failure here is not fatal — it is a nicety.
    try {
      await this.#chrome.tabs.update(tabId, { autoDiscardable: false });
    } catch {}

    for (let attempt = 0; attempt < PING_TRIES; attempt++) {
      const port = this.#openPort(tabId);
      if (port && (await this.#ping(port))) {
        this.#port = port;
        this.#log('connected');
        return;
      }
      if (port) port.disconnect();
      if (attempt < PING_TRIES - 1) await this.#sleep(PING_INTERVAL_MS);
    }
    // A tab WE opened and could not use is litter: it is in the background, the user never asked
    // for it, and a signed-out session retries this path every time the page re-checks — which is
    // how a failing connect quietly fills the tab strip with suno.com pages. A tab the user had
    // open is never touched: closing it would throw away whatever they had on screen because our
    // content script happened not to be injected.
    if (created) {
      try {
        await this.#chrome.tabs.remove(tabId);
      } catch { /* already gone, or Chrome refused — either way the error to report is no-bridge */ }
      this.#tabId = null;
    }
    throw failure(`the suno.com bridge in tab ${tabId} never answered a ping`, 'no-bridge');
  }

  /**
   * A fresh Clerk token. Deliberately not cached and never logged.
   *
   * @throws {Error & {code: 'not-logged-in'}}
   */
  async token() {
    const msg = await this.#call({ op: 'token' });
    if (msg && msg.token) return msg.token;
    throw failure('not signed in on suno.com', 'not-logged-in');
  }

  /**
   * One studio-api call, returning lib/session.mjs `api()`'s shape: parsed JSON, `{}` for an empty
   * body, `{__error, body}` otherwise. A signed-out `{__error: 401, body: 'no-token'}` is returned
   * as-is on purpose — only the caller knows whether that means "ask the user to sign in" or
   * "abandon this clip", and throwing here would flatten the two.
   *
   * @throws {Error & {code: 'disconnected'}} only when the port is gone and cannot be rebuilt.
   */
  async api(path, init) {
    const msg = await this.#call({ op: 'api', path, init });
    return msg.result;
  }

  /**
   * `api` with studio-api's 429 backoff (2 s → 30 s), plus ONE immediate retry on a 401.
   *
   * The 401 retry is here rather than in the engine because the reason for it belongs to this
   * layer: the bridge asks Clerk for a token on every single call and caches nothing, and a Clerk
   * token lives about a minute. So the overwhelmingly common 401 in a twenty-minute batch is one
   * that aged out between two calls, and asking again — which mints a fresh one — simply works.
   * Retrying once costs a round trip; not retrying costs the rest of the run. Once, not in a
   * loop: against a genuinely signed-out session an unbounded retry is an infinite spinner.
   *
   * No backoff on that retry: a 401 is not a rate limit, and a 2 s pause per call would be paid
   * by every signed-out run on its way to the sign-in screen.
   */
  async apiRetry(path, init) {
    const first = await withBackoff429(() => this.api(path, init), { sleep: this.#sleep });
    if (!first || first.__error !== 401) return first;
    const second = await withBackoff429(() => this.api(path, init), { sleep: this.#sleep });
    // Two 401s in a row is not an expired token; it is a port that cannot mint one any more —
    // a tab navigated away from Suno, or signed out inside. It will keep answering 401 forever,
    // so holding it means the call the user makes AFTER signing in on a new tab still goes to the
    // dead one and a resume can never reconnect. Dropping it costs one re-query on the next call
    // and is what makes `#findOrOpenTab` pick the tab the session actually lives in.
    if (second && second.__error === 401) this.#teardown();
    return second;
  }

  /**
   * Put suno.com in front of the user — the one thing the signed-out screen can offer.
   *
   * It lives here rather than in the UI because this file is the only place in the app half of the
   * extension allowed to name a URL (the zero-remote-code guard, U-20), and because the address is
   * already the one `connect()` opens: two copies of it could drift apart, and the copy the user
   * was sent to sign in on would then be a different page from the one the bridge looks for.
   *
   * Unlike `connect()`'s tab this one is FOREGROUND: the user asked to go there.
   *
   * @returns {Promise<object|null>} the created tab, or null if Chrome refused — the signed-out
   *   screen stays on screen either way, so a failure here must not throw into a click handler.
   */
  async openSunoTab() {
    try {
      return await this.#chrome.tabs.create({ url: SUNO_TAB_URL, active: true });
    } catch (e) {
      this.#log('could not open the suno.com tab');
      return null;
    }
  }

  /** Drop the port. The tab stays open: it is the user's tab, and we may not have opened it. */
  async close() {
    this.#teardown();
    this.#log('closed');
  }

  // ───────────────────────────────────────────────────────────────── internals

  /** @returns {Promise<{id:number, created:boolean}>} `created` is ours to clean up; theirs is not. */
  async #findOrOpenTab() {
    // tabs.query({url}) is allowed by our suno.com host permission alone (verified in the E-1
    // e2e run), so this needs no `tabs` permission and no ping scan across the user's tabs.
    let tabs = [];
    try {
      tabs = (await this.#chrome.tabs.query({ url: SUNO_TAB_GLOB })) || [];
    } catch {
      tabs = [];
    }
    // WHICH suno.com tab matters. `query` returns them in window order, so the first one can
    // easily be a stale background tab the user abandoned — and after a mid-run disconnect that
    // is exactly the tab that has just died. The one the user is looking at is the one with a
    // live page and a fresh Clerk session in it, so `active` wins outright and `lastAccessed`
    // (Chrome 121+) decides between the rest. Neither field is required: a Tab without them
    // simply never beats one that has them, which keeps the old "take the first" behaviour.
    const usable = tabs.filter((t) => t && t.id !== undefined && t.id !== null);
    if (usable.length) {
      const active = usable.find((t) => t.active === true);
      const best = active || usable.reduce((a, b) =>
        ((Number(b.lastAccessed) || 0) > (Number(a.lastAccessed) || 0) ? b : a));
      return { id: best.id, created: false };
    }

    let tab;
    try {
      tab = await this.#chrome.tabs.create({ url: SUNO_TAB_URL, active: false });
    } catch (e) {
      throw failure(`could not open ${SUNO_TAB_URL}: ${(e && e.message) || e}`, 'no-tab');
    }
    if (!tab || tab.id === undefined || tab.id === null) throw failure(`could not open ${SUNO_TAB_URL}`, 'no-tab');
    this.#log('tab created');
    return { id: tab.id, created: true };
  }

  #openPort(tabId) {
    let port;
    try {
      port = this.#chrome.tabs.connect(tabId, { name: PORT_NAME });
    } catch {
      return null; // The tab is still loading, or gone; the retry loop decides what that means.
    }
    port.onMessage.addListener((msg) => {
      if (!msg || msg.id === undefined) return;
      const waiter = this.#pending.get(msg.id);
      if (!waiter) return;
      this.#pending.delete(msg.id);
      waiter.resolve(msg);
    });
    port.onDisconnect.addListener(() => {
      if (this.#port === port) this.#port = null;
      this.#rejectAll();
    });
    return port;
  }

  /** True once the bridge answers. One ping per port: an unanswered port is assumed not to exist. */
  async #ping(port) {
    const { id, promise } = this.#send(port, { op: 'ping' });
    const TIMEOUT = Symbol('timeout');
    const answered = await Promise.race([
      promise.then((msg) => {
        // The reply's `version` is the only evidence of WHICH build is on the other end, and it
        // is thrown away everywhere else. Kept here, it is what Doctor's D1 reports.
        if (msg && msg.ok === true) {
          this.#bridgeVersion = msg.version || null;
          return true;
        }
        return false;
      }, () => TIMEOUT),
      this.#sleep(PING_INTERVAL_MS).then(() => TIMEOUT),
    ]);
    if (answered === true) return true;
    // Chrome does not fire onDisconnect for a port we close ourselves, so drop the waiter here or
    // it would sit in the map until the next real disconnect.
    this.#pending.delete(id);
    return false;
  }

  /** Send once over `port`, correlating the reply by a monotonically increasing id. */
  #send(port, body) {
    const id = ++this.#seq;
    let resolve;
    let reject;
    const promise = new Promise((res, rej) => {
      resolve = res;
      reject = rej;
    });
    this.#pending.set(id, { resolve, reject });
    let sendFailed = false;
    try {
      port.postMessage({ id, ...body });
    } catch (e) {
      sendFailed = true;
      this.#pending.delete(id);
      reject(failure(`the suno.com bridge port is gone: ${(e && e.message) || e}`, 'disconnected'));
      promise.catch(() => {}); // the caller may discard this one in favour of a retry
    }
    return { id, promise, sendFailed };
  }

  /**
   * Send, reconnecting at most once — and only when the send itself could not leave: either the
   * port was already known dead (onDisconnect nulled it) or postMessage threw on a stale one.
   *
   * A call that was genuinely in flight when the tab went away is NOT retried, because we cannot
   * know whether Suno acted on it; it rejects as `disconnected` and the caller decides. And once,
   * not in a loop: if the tab is really gone, an unbounded retry would keep opening tabs behind
   * the user's back instead of surfacing one honest error.
   */
  async #call(body) {
    if (!this.#port) await this.#reconnect();
    const attempt = this.#send(this.#port, body);
    if (!attempt.sendFailed) return attempt.promise;
    await this.#reconnect();
    return this.#send(this.#port, body).promise;
  }

  async #reconnect() {
    this.#log('reconnecting');
    try {
      await this.connect();
    } catch (e) {
      // no-tab / no-bridge collapse into disconnected here: from a caller's point of view the
      // distinction only matters on the first connect(), which it made itself.
      throw failure(`lost the suno.com bridge: ${(e && e.message) || e}`, 'disconnected');
    }
  }

  #rejectAll() {
    for (const [id, waiter] of this.#pending) {
      this.#pending.delete(id);
      waiter.reject(failure('the suno.com bridge port disconnected', 'disconnected'));
    }
  }

  #teardown() {
    const port = this.#port;
    this.#port = null;
    // Forgotten along with the port: reporting the version of a bridge that is no longer there
    // is how Doctor would claim a healthy content script on a tab that has been closed.
    this.#bridgeVersion = null;
    if (port) {
      try {
        port.disconnect();
      } catch {}
      this.#rejectAll();
    }
  }
}
