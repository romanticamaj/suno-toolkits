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
 * @param {object} [o]
 * @param {string} [o.outMode] value for app.html's `?out=` — 'opfs' keeps E2E writes inside the
 *   browser's own origin-private file system, so no test ever touches the real Downloads folder.
 * @returns {Promise<{context: import('playwright').BrowserContext, extensionId: string,
 *   appUrl: string, close: () => Promise<void>}>}
 */
export async function launchWithExtension({ outMode = 'opfs' } = {}) {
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

  return {
    context,
    extensionId,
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
