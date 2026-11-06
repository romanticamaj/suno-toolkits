/**
 * MAIN-world content script. Its entire job is to hand out the page's session token.
 *
 * Suno's build does not expose a session object on the page, so there is nothing to ask; but the
 * app signs its calls to Suno's own API with `Authorization: Bearer <jwt>`. Those calls go to the
 * same-origin proxy under suno.com/a/, and studio-api is Suno's API too. So this script watches
 * both and keeps the newest token. That has two consequences for how it is loaded and written:
 *
 *   - It has to run at document_start, in the page's own world, so that it is in place before the
 *     app's first request. An ISOLATED script has its own copy of fetch and would see nothing.
 *   - It sits in the path of every request the page makes, so it must be invisible. Each wrapper
 *     is a Proxy around the original: `this`, arguments, the return value and anything thrown are
 *     the original's own, and it still reads as native code. Everything this script adds is inside
 *     a try/catch, so if it breaks, the page's request goes out regardless. Nothing is modified,
 *     and requests to anywhere but Suno's API are not looked at beyond their URL.
 *
 * 站長決策 §0 principle 3: the token lives in one closure variable in this page's memory. It is not
 * logged, not written to any storage, not put on the DOM or on `window`, and it is gone when the
 * page goes. Nothing else belongs here: the less code runs with page privileges, the smaller the
 * surface.
 */
(() => {
  // Host names and not URLs: both spellings have been seen for Suno's API.
  const API_HOSTS = ['studio-api-prod.suno.com', 'studio-api.prod.suno.com'];
  // The app's API client calls this proxy. The rest of suno.com is not the API and is not watched.
  const SITE_HOST = 'suno.com';
  const SITE_API_PATH = '/a/';
  // A token this close to expiring would die in flight; better to report none and get a new one.
  const EXPIRY_MARGIN_MS = 30000;

  let bearer = null; // { token, expiresAt }, newest seen

  const isSunoApi = (url) => {
    const u = new URL(url, location.href);
    if (u.protocol !== 'https:') return false;
    if (u.host === SITE_HOST) return u.pathname.startsWith(SITE_API_PATH);
    return API_HOSTS.includes(u.hostname);
  };

  /** Milliseconds, or 0 for anything that is not a JWT with an `exp`: we could not tell it is live. */
  const expiryOf = (jwt) => {
    try {
      const payload = JSON.parse(atob(jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
      return typeof payload.exp === 'number' ? payload.exp * 1000 : 0;
    } catch {
      return 0;
    }
  };

  const remember = (authorization) => {
    const m = /^Bearer\s+(\S+)$/i.exec(String(authorization));
    if (!m) return;
    const expiresAt = expiryOf(m[1]);
    if (expiresAt > Date.now()) bearer = { token: m[1], expiresAt };
  };

  /** The Authorization value out of any shape `fetch` accepts for its headers. */
  const authorizationIn = (headers) => {
    // An iterator can only be read once, and that one read belongs to the page's own request.
    if (!headers || typeof headers.next === 'function') return null;
    return new Headers(headers).get('authorization');
  };

  const watch = (owner, name, observe) => {
    owner[name] = new Proxy(owner[name], {
      apply(original, self, args) {
        try {
          observe(self, args);
        } catch { /* observing must never cost the page its request */ }
        return Reflect.apply(original, self, args);
      },
    });
  };

  watch(window, 'fetch', (self, [input, init]) => {
    const request = input instanceof Request ? input : null;
    if (!isSunoApi(request ? request.url : input)) return;
    // fetch(request, {headers}) replaces the request's headers outright, so the same goes here.
    remember(authorizationIn((init && init.headers) || (request && request.headers)));
  });

  const xhrs = new WeakMap(); // XMLHttpRequest to Suno's API → { authorization }
  const xhr = XMLHttpRequest.prototype;
  watch(xhr, 'open', (self, [, url]) => {
    xhrs.delete(self);
    if (isSunoApi(url)) xhrs.set(self, { authorization: null });
  });
  watch(xhr, 'setRequestHeader', (self, [name, value]) => {
    const seen = xhrs.get(self);
    if (seen && String(name).toLowerCase() === 'authorization') seen.authorization = value;
  });
  watch(xhr, 'send', (self) => {
    const seen = xhrs.get(self);
    if (seen && seen.authorization) remember(seen.authorization);
    xhrs.delete(self);
  });

  /** The session object if it ever comes back; otherwise the newest token seen, while it is live. */
  const currentToken = async () => {
    try {
      const fromSession = await window.Clerk?.session?.getToken?.();
      if (fromSession) return fromSession;
    } catch { /* fall through to what we have seen */ }
    return bearer && bearer.expiresAt - Date.now() > EXPIRY_MARGIN_MS ? bearer.token : null;
  };

  window.addEventListener('message', async (ev) => {
    // Only same-window messages: a framed page or another origin must not be able to ask.
    if (ev.source !== window || ev.origin !== location.origin) return;
    if (!ev.data || ev.data.__sunoWav !== 'req' || ev.data.op !== 'token') return;
    const token = await currentToken();
    window.postMessage({ __sunoWav: 'res', id: ev.data.id, token, error: token ? null : 'no-session' }, location.origin);
  });
})();
