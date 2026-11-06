/**
 * ISOLATED-world content script: the app page's only route to studio-api.
 *
 * Why the call is made from here rather than from the app page or the service worker: issued
 * from a suno.com frame the request carries Origin/Referer suno.com, exactly like the official
 * front end (站長決策 §0 principle 1), and the extension therefore needs no host permission for
 * studio-api at all. This is the same trick lib/session.mjs api() plays with page.evaluate.
 * origin/referer are forbidden headers — the browser sets them and ignores ours, so C18 omits them.
 */
(() => {
  const STUDIO_API = 'https://studio-api-prod.suno.com';
  const PORT_NAME = 'suno-wav-bridge';

  /** Ask the MAIN world for its token. Resolves null on error or timeout. */
  function askToken(timeoutMs = 8000) {
    return new Promise((resolve) => {
      const id = crypto.randomUUID();
      let settled = false;
      const finish = (v) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        resolve(v);
      };
      const onMessage = (ev) => {
        if (ev.source !== window || !ev.data || ev.data.__sunoWav !== 'res' || ev.data.id !== id) return;
        finish(ev.data.token || null);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      window.addEventListener('message', onMessage);
      window.postMessage({ __sunoWav: 'req', id, op: 'token' }, location.origin);
    });
  }

  /** Same contract as lib/session.mjs api(): JSON, {} for an empty body, else { __error, body }. */
  async function api(path, init) {
    const token = await askToken();
    // 401/no-token is its own answer so the app can say "sign in" instead of "Suno is down".
    if (!token) return { __error: 401, body: 'no-token' };
    const headers = {
      ...((init && init.headers) || {}),
      accept: '*/*',
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
      'browser-token': JSON.stringify({ token: btoa(JSON.stringify({ timestamp: Date.now() })) }),
      'device-id': '00000000-0000-4000-8000-000000000001',
    };
    try {
      const r = await fetch(STUDIO_API + path, { ...(init || {}), headers });
      if (!r.ok) return { __error: r.status, body: (await r.text()).slice(0, 200) };
      const t = await r.text();
      return t ? JSON.parse(t) : {};
    } catch (e) {
      return { __error: 0, body: String((e && e.message) || e) };
    }
  }

  chrome.runtime.onConnect.addListener((port) => {
    // The manifest sets no externally_connectable, so only this extension's own pages can reach
    // us; the name check keeps even those to the one protocol defined here.
    if (port.name !== PORT_NAME) return;
    let open = true;
    port.onDisconnect.addListener(() => { open = false; });
    port.onMessage.addListener(async (msg) => {
      if (!msg || msg.id === undefined) return;
      const reply = (body) => { if (open) try { port.postMessage({ id: msg.id, ...body }); } catch {} };
      // hasToken is a boolean on purpose, and 300 ms keeps it inside the app's 500 ms ping window.
      if (msg.op === 'ping') return reply({ ok: true, version: chrome.runtime.getManifest().version, hasToken: !!(await askToken(300)) });
      if (msg.op === 'token') {
        const token = await askToken();
        return reply(token ? { token } : { error: 'no-token' });
      }
      if (msg.op === 'api') return reply({ result: await api(msg.path, msg.init) });
      reply({ error: 'unknown-op' });
    });
  });
})();
