/**
 * Unit tests for `describeError` in extension/src/app/ui.mjs — the one place a machine's sentence
 * is turned into something the user can act on.
 *
 * Why this file exists at all: the table it drives (`ERROR_TEXT`) is a deliberate coupling to
 * wording that lives in three OTHER files — core/wav.mjs, engine.mjs and core/job.mjs. Nothing
 * fails when that wording drifts; the match simply stops firing and the machine's own English
 * appears on a 繁體中文 screen. So every rule is exercised here against a sentence built from, or
 * pinned against, the source that actually produces it, and the fallthrough is asserted to be
 * verbatim rather than a generic apology.
 *
 * The anchored rules get a second assertion each: a pattern that matched in the MIDDLE of a
 * sentence would quietly relabel any future error that happened to quote one of these phrases.
 *
 * ui.mjs is importable under node:test because nothing in it touches a global `document` at load
 * time — the DOM comes in through `createUi`'s factory argument. That contract is what keeps this
 * file possible, and a regression against it shows up here as an import failure.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describeError } from '../extension/src/app/ui.mjs';
import { en, zh_TW } from '../extension/src/app/strings.mjs';
import { verifyWav } from '../extension/src/core/wav.mjs';
import { makeWav } from './helpers/make-wav.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const src = (...p) => fs.readFileSync(path.join(HERE, '..', 'extension', 'src', ...p), 'utf8');

const CLIP = '11111111-2222-3333-4444-555555555555';
const OTHER = '99999999-8888-7777-6666-555555555555';

/** core/wav.mjs's own refusals, produced by running it rather than by quoting it. */
async function wavReason({ bytesOf, size, duration, clipId }) {
  const bytes = bytesOf;
  const v = await verifyWav({
    size: size ?? bytes.length,
    duration,
    clipId,
    readAt: async (off, len) => bytes.slice(off, Math.min(off + len, bytes.length)),
  });
  assert.equal(v.ok, false, 'this fixture was supposed to be refused');
  return v.reason;
}

test('core/wav.mjs: a short file and a wrong take each reach their own sentence, in both languages', async () => {
  // A transfer cut off halfway keeps a valid RIFF header, so the size-against-duration check is
  // the only thing that catches it — and "The download came through incomplete" is the only form
  // of it a user can act on.
  const truncated = await wavReason({
    bytesOf: makeWav({ clipId: CLIP, seconds: 1 }), duration: 130, clipId: CLIP,
  });
  assert.equal(describeError(truncated, en), en.errors.truncated);
  assert.equal(describeError(truncated, zh_TW), zh_TW.errors.truncated);

  // The right number of bytes, the wrong take inside them.
  const different = await wavReason({
    bytesOf: makeWav({ clipId: OTHER, seconds: 2 }), duration: 2, clipId: CLIP,
  });
  assert.equal(describeError(different, en), en.errors.differentTake);
  assert.equal(describeError(different, zh_TW), zh_TW.errors.differentTake);
});

/**
 * The four sentences the engine and the job build themselves. They are written out here because
 * that is what the renderer will actually be handed — and each one is pinned against the file
 * that produces it, so a reworded engine fails this test instead of silently falling through to
 * its own English.
 */
const ENGINE_SENTENCES = [
  ['convert_wav HTTP 401', 'wavNeedsPaid', ['app', 'engine.mjs'], 'convert_wav HTTP '],
  ['convert_wav HTTP 403', 'wavNeedsPaid', ['app', 'engine.mjs'], 'convert_wav HTTP '],
  ['status=streaming', 'stillRendering', ['app', 'engine.mjs'], 'status=${p.status}'],
  [`filename rejected by filesystem: ${CLIP}.wav`, 'filenameRejected', ['app', 'engine.mjs'],
    'filename rejected by filesystem: '],
  ['not attempted — quota tripwire', 'tripwire', ['core', 'job.mjs'], "'not attempted — quota tripwire'"],
  ['not attempted', 'notAttempted', ['core', 'job.mjs'], "'not attempted'"],
];

for (const [sentence, key, file, literal] of ENGINE_SENTENCES) {
  test(`"${sentence}" reads as ${key} in both languages, and ${file[1]} still says it that way`, () => {
    assert.equal(describeError(sentence, en), en.errors[key]);
    assert.equal(describeError(sentence, zh_TW), zh_TW.errors[key]);
    assert.ok(src(...file).includes(literal),
      `${file.join('/')} no longer contains ${JSON.stringify(literal)} — the mapping above is now dead`);
  });
}

test('a 500 on the conversion is NOT an entitlement problem and is shown as the machine said it', () => {
  // Only 401 and 403 mean "your plan cannot export WAV". Telling a user with a server error to
  // upgrade would send them to the billing page to fix something no money can fix.
  assert.equal(describeError('convert_wav HTTP 500', en), 'convert_wav HTTP 500');
});

test('a sentence nothing matches is shown verbatim — a worse message, never a wrong one', () => {
  const raw = 'billing unreadable: download_usage is missing';
  assert.equal(describeError(raw, en), raw);
  assert.equal(describeError(raw, zh_TW), raw);
  assert.equal(describeError(null, en), '');
  assert.equal(describeError('', en), '');
});

test('the anchored rules do not fire from inside a longer sentence', () => {
  // Every one of these QUOTES a mapped phrase while meaning something else. An unanchored match
  // would answer them with a confident, wrong instruction.
  const quoting = [
    'the file did not land in the output folder (filename rejected by filesystem: a.wav?)',
    'HTTP 502 while asking convert_wav HTTP 403',
    'the clip reported status=complete but status=streaming was listed',
    'this take was not attempted — quota tripwire is not the reason',
  ];
  for (const raw of quoting) {
    assert.equal(describeError(raw, en), raw, `mid-sentence match fired on: ${raw}`);
  }
});
