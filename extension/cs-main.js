/**
 * MAIN-world content script. Its entire job is to hand out a fresh Clerk token.
 *
 * It has to run in the page's own world because window.Clerk is a page object — an ISOLATED
 * content script sees a clean window and would find nothing there. Nothing else belongs here:
 * the less code runs with page privileges, the smaller the surface.
 *
 * 站長決策 §0 principle 3: the token is read per request and passed straight back. It is never
 * cached, never written to storage, never logged.
 */
(() => {
  window.addEventListener('message', async (ev) => {
    // Only same-window messages: a framed page or another origin must not be able to ask.
    if (ev.source !== window || !ev.data || ev.data.__sunoWav !== 'req' || ev.data.op !== 'token') return;
    let token = null;
    let error = null;
    try {
      token = (await window.Clerk?.session?.getToken()) || null;
      if (!token) error = 'no-session';
    } catch (e) {
      error = String((e && e.message) || e);
    }
    window.postMessage({ __sunoWav: 'res', id: ev.data.id, token, error }, location.origin);
  });
})();
