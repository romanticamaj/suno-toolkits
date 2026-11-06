/**
 * E-0 smoke. Before any feature E2E can mean anything, three things have to be true at once:
 * Chrome really loads the unpacked extension, its MV3 service worker really starts, and the
 * mock of suno.com / studio-api / S3 really intercepts. Each of those has its own way of
 * failing silently (a flag Playwright strips, a worker that never registers, a route pattern
 * that never matches), so they are pinned here rather than discovered halfway through Task 2.1.
 *
 * Scope note: the fetch below is issued by the PAGE. That proves context.route() reaches page
 * traffic. It does NOT prove it reaches a content script's ISOLATED-world fetch — that is
 * V-E2E-1 and cannot be known until Task 2.1 ships the content scripts.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';
import { readEmbeddedId } from '../../extension/src/core/wav.mjs';

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

// wav.mjs reads through an injected `readAt` so the same code works over a file and over a Blob;
// here the "file" is just the bytes the mock served.
const readerOf = bytes => (off, len) => bytes.subarray(off, Math.min(bytes.length, off + len));

test('E-0: the unpacked extension loads, its SW starts, and the mocked suno.com + studio-api answer', async () => {
  const h = await launchWithExtension();
  try {
    const mock = await installMockSuno(h.context, { fixturesDir });

    assert.match(h.extensionId, /^[a-p]{32}$/, 'extension id should come from the service worker URL');

    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    assert.match(await app.title(), /WAV Exporter/);

    // The mock has to replace the real suno.com, not merely sit next to it, and it has to be no
    // kinder than the real one: no session object on the page, only a signed request of its own.
    const suno = await h.context.newPage();
    await suno.goto('https://suno.com/create');
    assert.equal(await suno.evaluate(() => typeof window.Clerk), 'undefined');
    await suno.waitForLoadState('load');
    const signed = mock.requests.find(r => r.path === '/a/api/mock/page-session');
    assert.equal(signed?.headers.authorization, `Bearer ${mock.lastToken()}`);

    const billing = await suno.evaluate(
      () => fetch('https://studio-api-prod.suno.com/api/billing/info/').then(r => r.json()));
    assert.ok(billing.accessible_features.some(f => f.name === 'studio'));
    assert.equal(typeof billing.download_usage.current_period_downloads_used, 'number');

    // Every request is recorded so later E2Es can assert the auth headers (§3.2) without
    // re-plumbing the mock.
    const hit = mock.requests.find(r => r.path === '/api/billing/info/');
    assert.ok(hit, `billing request was not recorded; saw ${JSON.stringify(mock.requests.map(r => r.path))}`);
    assert.equal(hit.method, 'GET');
    assert.equal(typeof hit.headers, 'object');
  } finally {
    await h.close();
  }
});

test('E-0: loggedIn:false serves a suno.com that signs nothing, so the signed-out path can be exercised', async () => {
  const h = await launchWithExtension();
  try {
    const mock = await installMockSuno(h.context, { fixturesDir, loggedIn: false });
    const suno = await h.context.newPage();
    await suno.goto('https://suno.com/create');
    await suno.waitForLoadState('load');
    assert.equal(mock.requests.some(r => r.headers.authorization), false);
  } finally {
    await h.close();
  }
});

test('E-0: the S3 mock serves real RIFF bytes stamped with the clip id the URL asked for', async () => {
  const h = await launchWithExtension();
  try {
    await installMockSuno(h.context, { fixturesDir, wavSeconds: 1 });
    const clipId = '11111111-1111-4111-8111-111111111111';

    const page = await h.context.newPage();
    await page.goto('https://suno.com/create');
    const arr = await page.evaluate(async (id) => {
      const r = await fetch(`https://suno-data-uploads.s3.amazonaws.com/wav/${id}.wav`);
      return Array.from(new Uint8Array(await r.arrayBuffer()));
    }, clipId);
    const bytes = Uint8Array.from(arr);

    assert.equal(new TextDecoder().decode(bytes.subarray(0, 4)), 'RIFF');
    // A WAV that plays but holds the wrong take is the failure this project fears most, so the
    // mock must be able to reproduce it — which means its bytes carry a real embedded id.
    assert.equal(await readEmbeddedId(readerOf(bytes), bytes.length), clipId);
  } finally {
    await h.close();
  }
});
