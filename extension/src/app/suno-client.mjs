/**
 * The app page's half of the content-script bridge: find (or open) a suno.com tab that holds a
 * session token, keep one port to its `cs-bridge.js`, and turn the message protocol into promises.
 *
 * 站長決策 §0 principle 1 says every studio-api call goes out from a suno.com page, so this class
 * is the only way the app talks to Suno — there is no fetch() here and no host permission for
 * studio-api to fall back on. Principle 3 says the token stays put: `token()` asks the bridge
 * each time and hands the string to the caller, and nothing in this file writes it to storage or
 * to `log`.
 *
 * WHICH tab is the hard part, because a token only exists inside a page that has already signed a
 * request of its own (cs-main.js watches those; Suno's build no longer offers one on request). So a
 * page can be open and signed in and still have nothing to give: it was opened before the extension
 * was loaded and has no content script, it is sitting on a page that requests nothing, or its token
 * ran out while it sat idle. The rules that follow from that, and the reason for each:
 *
 *   - A tab the USER opened is never reloaded, navigated or closed. They may be half way through a
 *     lyric on /create, and that outweighs anything this class could gain from a fresh page load.
 *   - So when their tab cannot help, the client opens a background tab of its OWN, and that is the
 *     only tab it ever reloads. A page load is what makes the app sign a request.
 *   - Giving up closes that tab again, so a signed-out session does not fill the tab strip.
 *
 * `chrome` comes through the constructor rather than off the global: that is what lets the whole
 * file run under node:test, which is where the silent failures in this layer get caught — a reply
 * matched by arrival order instead of by id crosses two clips' results without erroring.
 */
import { withBackoff429 } from '../core/poll.mjs';

const PORT_NAME = 'suno-wav-bridge';
const SUNO_TAB_URL = 'https://suno.com/create';
const SUNO_TAB_GLOB = 'https://suno.com/*';

/** Where suno.com shows one take, with its own player: the extension never streams audio itself. */
const SUNO_SONG_URL = 'https://suno.com/song/';
export const songUrl = (id) => SUNO_SONG_URL + encodeURIComponent(id);

// One step of every wait below. A ping that goes unanswered uses up its step by timing out, and any
// other outcome sleeps it, so a budget means the same number of milliseconds either way. (Timing
// out AND sleeping is how the old loop's 20 s budget came to be a 40 s wall clock.)
const STEP_MS = 500;
// How long a user's tab gets to answer with a token. A page that has only just loaded is about to
// sign its first request, so this is worth waiting for rather than opening a surprise tab.
const USER_TAB_WAIT_MS = 3000;
// Our own tab: about 15 s across two loads, the same shape as lib/session.mjs settleLogin — a cold
// first navigation to /create is sometimes bounced to the marketing homepage, where nothing
// authenticated is requested, and from one look that is indistinguishable from signed out.
const OWN_FIRST_LOAD_MS = 9000;
const OWN_SECOND_LOAD_MS = 6000;
// After asking for a reload, how long the old page gets to go away. Its content script still
// answers until the new document commits, so a ping before that would be a reply from a page that
// is about to die, and the call that trusted it would be cut off.
const OLD_PAGE_GONE_MS = 5000;
// How long a reload holds off for a POST in flight. See #reloadOwnTab.
const WRITE_SETTLE_MS = 5000;
// How long "nobody is signed in" stands before a call may spend another own-tab attempt on it.
const SIGNED_OUT_RECHECK_MS = 30000;

/** Errors carry a `code` the UI can branch on, and a stack for the ones it cannot. */
const failure = (message, code) => Object.assign(new Error(message), { code });

const isRead = (init) => String((init && init.method) || 'GET').toUpperCase() === 'GET';

/** What the bridge itself answers on a page with no token, for both ops; see #call. */
const signedOutReply = () => ({ error: 'no-token', result: { __error: 401, body: 'no-token' } });

export class SunoClient {
  #chrome;
  #sleep;
  #now;
  #log;
  #port = null;
  #tabId = null;
  #seq = 0;
  #pending = new Map();
  #bridgeVersion = null;
  /** The tab this client opened itself. The only one it may reload or close. */
  #ownTabId = null;
  /** When an own-tab attempt last found no session; null while that is not the verdict. */
  #signedOutAt = null;
  /** In-progress connect, shared: six workers on a dead port must not open six tabs. */
  #connecting = null;
  /** In-progress token refresh, shared the same way. Resolves to the error it ended on, or null. */
  #refreshing = null;
  /** Bumped whenever the session may have changed; tells a stale 401 from a current one. */
  #epoch = 0;
  /** Settling POSTs, which a reload has to give a chance to finish. */
  #writes = new Set();

  constructor({ chrome, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, log = () => {} } = {}) {
    this.#chrome = chrome;
    this.#sleep = sleep;
    this.#now = now;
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
   * Attach to a tab that has a token: the user's if it can, otherwise one of our own.
   *
   * Finding nobody signed in is NOT a rejection, because a bridge did answer. It resolves, and
   * `token()` and `api()` then give their usual signed-out answers — which is what lets Doctor pass
   * D1 and fail D2, and the app show the sign-in screen rather than a connection error.
   *
   * @throws {Error & {code: 'no-tab'|'no-bridge'}}
   */
  connect() {
    if (!this.#connecting) {
      this.#connecting = this.#establish().finally(() => {
        this.#connecting = null;
        this.#epoch += 1;
      });
    }
    return this.#connecting;
  }

  /**
   * A token from the page. Deliberately not cached here and never logged.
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
   * `api` with studio-api's 429 backoff (2 s → 30 s), plus ONE retry on a 401 after renewing the
   * session.
   *
   * The renewal is here rather than in the engine because the reason for it belongs to this layer.
   * A token lives an hour and a batch can outlast that, so the common 401 in a long run is one that
   * aged out, and getting a new one simply works. Retrying costs a round trip; not retrying costs
   * the rest of the run. Once, not in a loop: against a genuinely signed-out session an unbounded
   * retry is an infinite spinner.
   *
   * No backoff on that retry: a 401 is not a rate limit, and a 2 s pause per call would be paid
   * by every signed-out run on its way to the sign-in screen.
   */
  async apiRetry(path, init) {
    const first = await this.#sendThroughRefresh(path, init);
    if (!first.result || first.result.__error !== 401) return first.result;
    // A newer epoch means the session was renewed after this call left, so the 401 is about the
    // token it left with and renewing again would only cut off everything that just recovered.
    if (first.epoch === this.#epoch) {
      const stuck = await this.#renewSession();
      if (stuck) throw stuck;
    }
    const { result: second } = await this.#sendThroughRefresh(path, init);
    // Two 401s in a row is not an expired token; it is a port that cannot mint one any more —
    // a tab navigated away from Suno, or signed out inside. It will keep answering 401 forever,
    // so holding it means the call the user makes AFTER signing in on a new tab still goes to the
    // dead one and a resume can never reconnect. Dropping it costs one re-query on the next call
    // and is what makes `#findUserTab` pick the tab the session actually lives in.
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

  // ───────────────────────────────────────────────────────── finding a tab with a token

  async #establish() {
    // Retired, not torn down: connect() is also called on a live connection (Doctor's D1), and the
    // page behind the old port is still there to answer whatever is in flight on it. Dropping it
    // would reject those calls as `disconnected` — a boot's billing read, a run's polls.
    const old = this.#port;
    this.#port = null;
    this.#bridgeVersion = null;
    this.#retire(old);
    this.#signedOutAt = null;
    // In this order: a tab of ours the user has moved to must count as theirs in the search.
    const haveOwn = await this.#ownTabIsOurs();
    const user = await this.#findUserTab();

    if (haveOwn) {
      const seen = await this.#probe(this.#ownTabId, STEP_MS);
      if (seen.hasToken) return this.#attach(this.#ownTabId, seen.port);
    }
    let answered = false;
    if (user !== null) {
      const seen = await this.#probe(user, USER_TAB_WAIT_MS);
      if (seen.hasToken) return this.#attach(user, seen.port);
      answered = seen.answered;
    }
    // Asked again: the probes above take seconds, and the user may have gone to the tab meanwhile.
    if (haveOwn && (await this.#ownTabIsOurs())) {
      try {
        await this.#chrome.tabs.reload(this.#ownTabId);
      } catch {
        this.#ownTabId = null;
      }
    }
    return this.#useOwnTab({ userTab: user, answered });
  }

  /**
   * Open our tab if we have none, wait for it to produce a token, and if it never does, close it
   * and say what that means.
   *
   * @param {object} o
   * @param {number|null} [o.userTab] reported as the current tab if we end up signed out
   * @param {boolean} [o.answered] some bridge has already answered, so "no token" means signed out
   *   rather than "the content script is not there"
   */
  async #useOwnTab({ userTab = null, answered = false }) {
    if (this.#ownTabId === null) {
      try {
        await this.#openOwnTab();
      } catch (e) {
        if (!answered) throw e;
        return this.#concludeSignedOut(userTab);
      }
    }
    const id = this.#ownTabId;
    const seen = await this.#watchOwnTab(id);
    if (seen.hasToken) return this.#attach(id, seen.port);
    await this.#closeOwnTab();
    if (answered || seen.answered) return this.#concludeSignedOut(userTab);
    this.#dropPort();
    this.#tabId = null;
    throw failure(`the suno.com bridge in tab ${id} never answered a ping`, 'no-bridge');
  }

  async #openOwnTab() {
    let tab;
    try {
      tab = await this.#chrome.tabs.create({ url: SUNO_TAB_URL, active: false });
    } catch (e) {
      throw failure(`could not open ${SUNO_TAB_URL}: ${(e && e.message) || e}`, 'no-tab');
    }
    if (!tab || tab.id === undefined || tab.id === null) throw failure(`could not open ${SUNO_TAB_URL}`, 'no-tab');
    this.#ownTabId = tab.id;
    this.#log('tab created');
    await this.#pin(tab.id);
  }

  /** Two loads, like settleLogin — see OWN_FIRST_LOAD_MS. */
  async #watchOwnTab(id) {
    const first = await this.#probe(id, OWN_FIRST_LOAD_MS);
    if (first.hasToken) return first;
    // No answer at all means the page is still loading. Sending it back to the start would be how
    // a slow connection never gets there, so only a page that loaded and stayed quiet gets a second
    // go — and that go is a navigation, because reloading a bounced tab reloads the homepage.
    // If the user has gone to the tab it is theirs, so it is watched where it stands.
    if (first.answered && (await this.#ownTabIsOurs())) {
      try {
        await this.#chrome.tabs.update(id, { url: SUNO_TAB_URL });
      } catch {
        return first;
      }
    }
    const second = await this.#probe(id, OWN_SECOND_LOAD_MS);
    return { ...second, answered: first.answered || second.answered };
  }

  /**
   * A tab we opened that the user has since gone to is theirs now, whatever opened it: from here
   * on it gets the same treatment as any other tab of theirs. `active` is the one signal available
   * without the tabs permission, and it errs in the safe direction.
   */
  async #ownTabIsOurs() {
    if (this.#ownTabId === null) return false;
    try {
      const tab = await this.#chrome.tabs.get(this.#ownTabId);
      if (tab && tab.active !== true) return true;
    } catch { /* closed; forgotten below */ }
    this.#ownTabId = null;
    return false;
  }

  async #closeOwnTab() {
    if (!(await this.#ownTabIsOurs())) return;
    const id = this.#ownTabId;
    this.#ownTabId = null;
    try {
      await this.#chrome.tabs.remove(id);
    } catch { /* already gone, or Chrome refused — nothing further to report either way */ }
  }

  /** The best tab that is not ours, or null. */
  async #findUserTab() {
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
    // live page in it, so `active` wins outright and `lastAccessed` (Chrome 121+) decides between
    // the rest. Neither field is required: a Tab without them simply never beats one that has them,
    // which keeps the old "take the first" behaviour.
    const usable = tabs.filter((t) => t && t.id !== undefined && t.id !== null && t.id !== this.#ownTabId);
    if (!usable.length) return null;
    const active = usable.find((t) => t.active === true);
    const best = active || usable.reduce((a, b) =>
      ((Number(b.lastAccessed) || 0) > (Number(a.lastAccessed) || 0) ? b : a));
    return best.id;
  }

  /** Memory Saver discards background tabs and takes the content script with them. Best effort. */
  async #pin(tabId) {
    try {
      await this.#chrome.tabs.update(tabId, { autoDiscardable: false });
    } catch { /* the tab still works; it is only more likely to be discarded */ }
  }

  async #attach(tabId, port) {
    const old = this.#port;
    this.#port = port;
    this.#tabId = tabId;
    this.#signedOutAt = null;
    this.#retire(old);
    if (tabId !== this.#ownTabId) await this.#pin(tabId);
    this.#log('connected');
  }

  #concludeSignedOut(userTab) {
    this.#dropPort();
    this.#tabId = userTab;
    this.#signedOutAt = this.#now();
    this.#log('no session found');
  }

  // ───────────────────────────────────────────────────────── renewing the session

  /** One refresh for everybody who noticed. @returns the error it ended on, or null */
  #renewSession() {
    if (!this.#refreshing) {
      this.#refreshing = this.#refresh().then(() => null, (e) => e).finally(() => {
        this.#refreshing = null;
        this.#epoch += 1;
      });
    }
    return this.#refreshing;
  }

  async #refresh() {
    if (this.#signedOutAt !== null) {
      // Sixty clips in a row must not cost sixty fifteen-second tabs, but the Resume button has to
      // see the user's sign-in: a ping of their tab is cheap enough to do every time.
      if (this.#now() - this.#signedOutAt < SIGNED_OUT_RECHECK_MS) return this.#recheckUserTab();
      return this.#reconnect();
    }
    if (this.#tabId === null || !this.#port) return this.#reconnect();
    if ((await this.#ownTabIsOurs()) && this.#tabId === this.#ownTabId) return this.#reloadOwnTab();

    return this.#refreshFromUserTab();
  }

  /**
   * If the user's tab still has a token the 401 was about the one the call left with, and the page
   * has moved on; if it has none we cannot touch it, so the session has to come from ours.
   */
  async #refreshFromUserTab() {
    const here = await this.#probe(this.#tabId, STEP_MS);
    if (here.hasToken) return this.#attach(this.#tabId, here.port);
    return this.#useOwnTab({ userTab: this.#tabId, answered: true });
  }

  async #recheckUserTab() {
    const user = await this.#findUserTab();
    if (user === null) return;
    const seen = await this.#probe(user, STEP_MS);
    if (seen.hasToken) await this.#attach(user, seen.port);
  }

  /**
   * Reloading is the only way to make our tab's page sign a new request.
   *
   * The reload cuts the port, so anything in flight dies with it. GETs are simply sent again
   * (`#sendThroughRefresh`), but a POST cannot be: it may have reached Suno, and convert_wav on the
   * counted route costs the user a download. So a POST in flight gets a chance to finish first —
   * bounded, because one that never answers must not hold a whole batch behind it.
   */
  async #reloadOwnTab() {
    const id = this.#ownTabId;
    const port = this.#port;
    if (this.#writes.size) {
      await Promise.race([Promise.allSettled([...this.#writes]), this.#sleep(WRITE_SETTLE_MS)]);
    }
    // That wait can be long enough for the user to have gone to the tab, which makes it theirs.
    if (!(await this.#ownTabIsOurs())) return this.#refreshFromUserTab();
    try {
      await this.#chrome.tabs.reload(id);
    } catch {
      this.#ownTabId = null;
      this.#dropPort();
      return this.#reconnect();
    }
    for (let spent = 0; spent < OLD_PAGE_GONE_MS && this.#port === port; spent += STEP_MS) {
      await this.#sleep(STEP_MS);
    }
    this.#dropPort();
    return this.#useOwnTab({});
  }

  /**
   * Send, and if OUR reload cuts a GET off, send it once more on the other side of the refresh.
   * Without this every poll in flight would surface as `disconnected`, which the engine reads as
   * the tab being lost and stops a run that was about to carry on perfectly well.
   */
  async #sendThroughRefresh(path, init) {
    const send = () => withBackoff429(() => this.api(path, init), { sleep: this.#sleep });
    const epoch = this.#epoch;
    try {
      return { result: await send(), epoch };
    } catch (e) {
      if (!e || e.code !== 'disconnected' || !this.#refreshing || !isRead(init)) throw e;
    }
    await this.#refreshing;
    return { result: await send(), epoch: this.#epoch };
  }

  // ───────────────────────────────────────────────────────── the port

  /**
   * Ping `tabId` for up to `budgetMs`, each try on a fresh port.
   *
   * @returns {Promise<{hasToken:boolean, answered:boolean, port:object|null}>} `port` is set only
   *   with `hasToken`, and is then the caller's to keep; every other port is closed here.
   */
  async #probe(tabId, budgetMs) {
    let answered = false;
    for (let spent = 0; spent < budgetMs; spent += STEP_MS) {
      const port = this.#openPort(tabId);
      const reply = port ? await this.#ping(port) : null;
      if (reply && reply.hasToken) return { hasToken: true, answered: true, port };
      if (reply && reply.answered) answered = true;
      if (port) {
        try {
          port.disconnect();
        } catch { /* already closed, which is all this was for */ }
      }
      if (!reply || !reply.timedOut) await this.#sleep(STEP_MS);
    }
    return { hasToken: false, answered, port: null };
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
      // Read so Chrome counts it as handled: a port that reached nobody is routine here (#probe
      // retries a loading or orphaned tab), and unread it lands on chrome://extensions as an error.
      void this.#chrome.runtime?.lastError;
      if (this.#port === port) this.#port = null;
      this.#rejectPort(port);
    });
    return port;
  }

  /** One ping per port: an unanswered port is assumed not to exist. */
  async #ping(port) {
    const { id, promise } = this.#send(port, { op: 'ping' });
    const TIMEOUT = Symbol('timeout');
    const answer = await Promise.race([
      promise.then((msg) => msg, () => null),
      this.#sleep(STEP_MS).then(() => TIMEOUT),
    ]);
    if (answer !== TIMEOUT && answer && answer.ok === true) {
      // The reply's `version` is the only evidence of WHICH build is on the other end, and it is
      // thrown away everywhere else. Kept here, it is what Doctor's D1 reports.
      this.#bridgeVersion = answer.version || null;
      return { answered: true, hasToken: answer.hasToken === true, timedOut: false };
    }
    // Chrome does not fire onDisconnect for a port we close ourselves, so drop the waiter here or
    // it would sit in the map until the next real disconnect.
    this.#pending.delete(id);
    return { answered: false, hasToken: false, timedOut: answer === TIMEOUT };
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
    this.#pending.set(id, { resolve, reject, port, promise });
    let sendFailed = false;
    try {
      port.postMessage({ id, ...body });
    } catch (e) {
      sendFailed = true;
      this.#pending.delete(id);
      reject(failure(`the suno.com bridge port is gone: ${(e && e.message) || e}`, 'disconnected'));
      promise.catch(() => {}); // the caller may discard this one in favour of a retry
    }
    if (!sendFailed && body.op === 'api' && !isRead(body.init)) {
      const settled = promise.then(() => {}, () => {}).finally(() => this.#writes.delete(settled));
      this.#writes.add(settled);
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
   *
   * Nothing is sent while a refresh is running: it is about to replace the port anyway, and a
   * signed-out verdict is answered from here, with the bridge's own words, instead of asking a tab
   * that is no longer there.
   */
  async #call(body) {
    if (this.#refreshing) await this.#refreshing;
    if (!this.#port && this.#signedOutAt === null) await this.#reconnect();
    if (this.#signedOutAt !== null) return signedOutReply();
    const attempt = this.#send(this.#port, body);
    if (!attempt.sendFailed) return attempt.promise;
    await this.#reconnect();
    if (this.#signedOutAt !== null) return signedOutReply();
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

  #rejectPort(port) {
    for (const [id, waiter] of this.#pending) {
      if (waiter.port !== port) continue;
      this.#pending.delete(id);
      waiter.reject(failure('the suno.com bridge port disconnected', 'disconnected'));
    }
  }

  /** Forget the current port and fail what is on it. */
  #dropPort() {
    const port = this.#port;
    this.#port = null;
    if (!port) return;
    try {
      port.disconnect();
    } catch { /* already closed, which is all this was for */ }
    this.#rejectPort(port);
  }

  /**
   * Stop using a port whose page is still alive. Moving to another tab is not a disconnect: what
   * is in flight on the old port is still going to be answered, so it is left to finish.
   */
  #retire(port) {
    if (!port) return;
    const open = [...this.#pending.values()].filter((w) => w.port === port).map((w) => w.promise);
    Promise.allSettled(open).then(() => {
      try {
        port.disconnect();
      } catch { /* already closed, which is all this was for */ }
    });
  }

  #teardown() {
    // Forgotten along with the port: reporting the version of a bridge that is no longer there
    // is how Doctor would claim a healthy content script on a tab that has been closed.
    this.#bridgeVersion = null;
    this.#dropPort();
  }
}
