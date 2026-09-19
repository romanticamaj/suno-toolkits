/**
 * U-26. The in-memory OutputDir is what every later engine test writes through, so it is worth
 * pinning for one reason: if it diverges from the real directory handle, every test built on it
 * reports success about behaviour that does not exist. The cases therefore come from the shared
 * contract file, which the E2E suite runs unchanged against OPFS.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { MemOutputDir } from './helpers/mem-output-dir.mjs';
import { runContract } from './helpers/output-dir-contract.mjs';
import { makeWav } from './helpers/make-wav.mjs';
import { verifyWav } from '../extension/src/core/wav.mjs';
import { OutputDir } from '../extension/src/app/output-dir.mjs';

const CLIP_ID = '11111111-2222-3333-4444-555555555555';

test('U-26: the in-memory OutputDir satisfies the same contract as a real directory handle', async () => {
  const dir = new MemOutputDir();
  const { ok, failures } = await runContract(dir, {
    wavBytes: makeWav({ seconds: 2, clipId: CLIP_ID }),
    wavSeconds: 2,
    clipId: CLIP_ID,
    verifyWav,
  });
  assert.deepEqual(failures, []);
  assert.equal(ok, true);
});

// The base class exists to document the contract, not to be used. A method that silently returned
// undefined instead of throwing would let a half-finished implementation look like a working one.
test('U-26: the OutputDir base class refuses to pretend — every method throws until overridden', async () => {
  const bare = new OutputDir();
  assert.throws(() => bare.name, /not implemented/);
  for (const call of [
    () => bare.stat('a'),
    () => bare.readAt('a', 0, 1),
    () => bare.writeStream('a'),
    () => bare.writeText('a', 'b'),
    () => bare.remove('a'),
  ]) {
    await assert.rejects(Promise.resolve().then(call), /not implemented/);
  }
});
