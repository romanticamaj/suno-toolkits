/**
 * Launch Chrome with the unpacked extension loaded, the way Playwright actually permits it.
 *
 * Every flag below is load-bearing and was measured, not guessed:
 *
 *   - launchPersistentContext, not launch(): an extension needs a real user profile directory.
 *   - channel: 'chromium' — the branded Chrome channel and the headless *shell* both refuse
 *     --load-extension outright. Only Playwright's full chromium build accepts it.
 *   - ignoreDefaultArgs: ['--disable-extensions'] — Playwright passes that flag by default, and
 *     with it present the extension loads and is then immediately disabled, which shows up as a
 *     service worker that never appears rather than as an error.
 *   - headless: true works here (the new headless mode supports extensions), so CI needs no head.
 *
 * The profile lives in os.tmpdir(), never in the checkout: a profile holds real credentials in
 * production use and a stray one inside the repo is exactly the thing CLAUDE.md forbids.
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const EXTENSION_DIR = path.resolve(fileURLToPath(new URL('../../extension', import.meta.url)));

/**
 * The first install opens app.html by itself (sw.js), and that page boots like any other: it finds
 * no suno.com tab and opens one of its own, on the REAL suno.com, because the mock's routes do not
 * exist yet and Playwright cannot route a tab created that way until its second load anyway. Left
 * running it is a second client in every test, with a second tab in the list the test is looking
 * at, so it is closed before the test starts, along with whatever it managed to open.
 */
async function dismissInstallPage(context, extensionId, sw) {
  const isInstallPage = (p) => p.url().startsWith(`chrome-extension://${extensionId}/`);
  const page = context.pages().find(isInstallPage)
    || await context.waitForEvent('page', { predicate: isInstallPage, timeout: 5000 }).catch(() => null);
  if (!page) return;
  await page.waitForLoadState('load').catch(() => {});
  // Its tabs.create is a couple of awaits behind the load event.
  await new Promise((r) => setTimeout(r, 300));
  await page.close();
  await sw.evaluate(async () => {
    const tabs = await chrome.tabs.query({ url: 'https://suno.com/*' });
    await Promise.all(tabs.map((t) => chrome.tabs.remove(t.id)));
  });
}

/**
 * @param {object} [o]
 * @param {string} [o.outMode] value for app.html's `?out=` — 'opfs' keeps E2E writes inside the
 *   browser's own origin-private file system, so no test ever touches the real Downloads folder.
 * @param {boolean} [o.consent] pre-answer the first-run explanation dialog (§0 principle 3).
 *   Defaults to true: that dialog is modal, so without this EVERY test in every other file would
 *   have to dismiss it before it could click anything, and each of those clicks would be testing
 *   the dialog rather than the thing the test is about. resume.e2e.mjs passes false — it is the
 *   file whose job is to prove the dialog appears at all.
 * @param {string} [o.lang] the UI language to pin. Defaults to English, and pinning it is not a
 *   convenience: without a stored preference the app follows `chrome.i18n.getUILanguage()`, so
 *   every assertion about a visible word in this suite would pass or fail depending on the
 *   Windows display language of whoever is running it. (It does; that is how this was found.)
 * @param {string} [o.theme] likewise — 'dark' is the product's default and the recording format.
 * @returns {Promise<{context: import('playwright').BrowserContext, extensionId: string,
 *   serviceWorker: import('playwright').Worker, appUrl: string, close: () => Promise<void>}>}
 */
export async function launchWithExtension({ outMode = 'opfs', consent = true, lang = 'en', theme = 'dark' } = {}) {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'suno-wav-e2e-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: 'chromium',
    headless: true,
    ignoreDefaultArgs: ['--disable-extensions'],
    args: [
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
    ],
  });

  // The MV3 worker may already have registered by the time we look; if not, wait for it. Its URL
  // is chrome-extension://<id>/sw.js, and that <id> is the only way to address app.html.
  const sw = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  const extensionId = new URL(sw.url()).host;

  // Written from the SERVICE WORKER rather than from an app page: it has to be in storage before
  // app.html's first paint, and the app page is the thing whose first paint we are arranging.
  await sw.evaluate((ui) => chrome.storage.local.set({ ui }),
    { lang, theme, ...(consent ? { consentAt: Date.now() } : {}) });

  await dismissInstallPage(context, extensionId, sw);

  return {
    context,
    extensionId,
    serviceWorker: sw,
    appUrl: `chrome-extension://${extensionId}/app.html?out=${outMode}`,
    async close() {
      await context.close();
      // Windows-only wrinkle: Chrome's process sometimes still holds a handle inside the profile
      // for a moment after close() resolves, and the unlink then throws EBUSY/EPERM. The directory
      // is in the OS temp dir, so leaking one on that race is harmless — failing the test is not.
      try { fs.rmSync(userDataDir, { recursive: true, force: true }); } catch {}
    },
  };
}
