/**
 * E-3. The same contract the Node suite runs against the in-memory twin, run inside the extension
 * page against OPFS — the one real `FileSystemDirectoryHandle` implementation that can be driven
 * without a human clicking a folder picker.
 *
 * This is where the semantics actually get verified: swap-file writes, short reads past EOF, and
 * whether core/wav.mjs can verify a landed file through `readAt` at all. The memory twin can only
 * ever agree with itself.
 *
 * How the contract gets into the page: the extension page's CSP forbids inline script and eval, so
 * `addScriptTag({content})`, `new Function` and a `data:` import are all out. Playwright's
 * `page.evaluate` compiles through CDP, which is not subject to page CSP, so the contract source is
 * read from disk, stripped of its `export` keywords and evaluated as one expression. The WAV bytes
 * are handed over as base64 because a 384 KB JSON array of numbers is an order of magnitude bigger
 * over the wire.
 *
 * The second test covers the `?out=fsa` branch of Doctor D5. The picker itself cannot be driven
 * from a test (it needs a real user gesture and a real folder), but the state the user is actually
 * in on first run — nothing chosen yet — must not read as a pass.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchWithExtension } from './_harness.mjs';
import { installMockSuno } from './mock-suno.mjs';
import { makeWav } from '../helpers/make-wav.mjs';

const contractSrc = fs
  .readFileSync(fileURLToPath(new URL('../helpers/output-dir-contract.mjs', import.meta.url)), 'utf8')
  // Anchored per line: a bare replaceAll would also maim the word inside a comment or a string.
  .replace(/^export /gm, '');

const fixturesDir = path.resolve(fileURLToPath(new URL('../fixtures/suno-api', import.meta.url)));

const CLIP_ID = '11111111-2222-3333-4444-555555555555';

test('E-3: the OPFS OutputDir satisfies the same contract as the in-memory twin', async () => {
  const h = await launchWithExtension({ outMode: 'opfs' });
  try {
    const app = await h.context.newPage();
    await app.goto(h.appUrl);

    const wavB64 = Buffer.from(makeWav({ seconds: 2, clipId: CLIP_ID })).toString('base64');
    const result = await app.evaluate(`(async () => {
      ${contractSrc}
      const outputDir = await import(chrome.runtime.getURL('src/app/output-dir.mjs'));
      const { verifyWav } = await import(chrome.runtime.getURL('src/core/wav.mjs'));
      const dir = await outputDir.opfsDir();
      const bin = atob(${JSON.stringify(wavB64)});
      const wavBytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) wavBytes[i] = bin.charCodeAt(i);
      const run = await runContract(dir, {
        wavBytes, wavSeconds: 2, clipId: ${JSON.stringify(CLIP_ID)}, verifyWav,
      });
      return { name: dir.name, ...run };
    })()`);

    assert.deepEqual(result.failures, []);
    assert.equal(result.ok, true);
    // The name is what Doctor D5 and the header show; 'OPFS' is how the user knows the files are
    // in the browser's private storage rather than in a folder they can open.
    assert.equal(result.name, 'OPFS');
  } finally {
    await h.close();
  }
});

test('E-3: with ?out=fsa and no folder chosen, Doctor D5 fails with "no folder chosen yet" rather than passing', async () => {
  const h = await launchWithExtension({ outMode: 'fsa' });
  try {
    await installMockSuno(h.context, { fixturesDir });
    // The bridge probe opens a suno.com tab; pre-opening the mocked one keeps this test off the
    // network entirely (see doctor.e2e.mjs for why context.route cannot catch a tab it opens).
    const suno = await h.context.newPage();
    await suno.goto('https://suno.com/create');
    await suno.waitForLoadState('load');

    const app = await h.context.newPage();
    await app.goto(h.appUrl);
    // Task 4.1 folded Doctor into a collapsed <details>; it has to be opened before it can be clicked.
    await app.evaluate(() => { document.getElementById('doctor').open = true; });
    await app.click('#doctor-run');
    await app.waitForFunction(() => {
      const el = document.getElementById('doctor-summary');
      return !!el && el.textContent.trim().length > 0;
    }, null, { timeout: 60000 });

    const row = await app.evaluate(() => {
      const tr = document.querySelector('#doctor-results tr[data-probe="output-dir"]');
      return { status: tr.querySelector('.status').textContent.trim(), detail: tr.querySelector('.detail').textContent.trim() };
    });
    assert.equal(row.status, '✗');
    assert.match(row.detail, /no folder chosen/);
  } finally {
    await h.close();
  }
});
