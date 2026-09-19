/**
 * Unit tests for extension/src/core/* — the pure logic shared by the Node downloader and the
 * Chrome extension.
 *
 * Scope is deliberate, same reasoning as queue-core.test.mjs: download.mjs drives a real browser
 * and is covered by live runs, but everything here is pure and can be wrong SILENTLY. The two
 * recorded silent failures in this repo both live in this file's surface area — a variant letter
 * derived from a transient field (re-runs swapped a/b under existing files) and a listing that
 * treated a failed page as "that is all of them".
 *
 * These files must also stay environment-neutral: Chrome loads them verbatim, so a stray
 * `node:path` import would break the extension without breaking `npm test`. U-0 below guards that.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { sanitize, fmtDur, planFiles } from '../extension/src/core/naming.mjs';
import { applyOnly, matchWorkspace } from '../extension/src/core/select.mjs';
import { collectPages } from '../extension/src/core/paging.mjs';
import { DOWNLOAD_POOL } from '../extension/src/core/constants.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CORE_DIR = path.join(HERE, '..', 'extension', 'src', 'core');

const clip = (id, title, created_at, status = 'complete', duration = 120) =>
  ({ id, title, created_at, status, metadata: { duration } });

// ───────────────────────────────────────────────── U-0 environment neutrality

test('core: no file touches node:, chrome., window, document or fetch( — Chrome loads these verbatim', () => {
  const banned = /node:|chrome\.|window|document|fetch\(/;
  const files = fs.readdirSync(CORE_DIR).filter(f => f.endsWith('.mjs'));
  assert.ok(files.length >= 4, `expected the core modules to exist, found ${files.length}`);
  for (const f of files) {
    const src = fs.readFileSync(path.join(CORE_DIR, f), 'utf8');
    const hit = src.match(banned);
    assert.equal(hit, null, `${f} references "${hit && hit[0]}" — core must stay environment-neutral`);
  }
});

// ───────────────────────────────────────── U-0b the two pools are NOT the same number

test('constants: DOWNLOAD_POOL is 6 for the extension while download.mjs keeps 8 — different on purpose', () => {
  // Plan §3.6: the extension transfers 6 in flight because it shares the connection pool with the
  // session the user is browsing in and writes through a main-thread stream; the Node runner owns
  // its process and stays at 8. If Task 0.3 "tidies up" by pointing download.mjs at this constant,
  // the CLI silently gets 25% less transfer concurrency and no test would otherwise notice.
  assert.equal(DOWNLOAD_POOL, 6);
  const cli = fs.readFileSync(path.join(HERE, '..', 'skills', 'suno-download', 'scripts', 'download.mjs'), 'utf8');
  assert.ok(cli.includes('8 in flight'), 'download.mjs no longer says "8 in flight" — did its pool change?');
  assert.ok(!cli.includes('DOWNLOAD_POOL'), 'download.mjs now imports DOWNLOAD_POOL (6); it must keep its own 8');
});

// ─────────────────────────────────────────────────────────────────── sanitize

test('sanitize: illegal Windows characters become _ and trailing dots/spaces are dropped', () => {
  assert.equal(sanitize('a/b\\c:d*e?f"g<h>i|j. '), 'a_b_c_d_e_f_g_h_i_j');
});

// ───────────────────────────────────────────────────────────────────── fmtDur

test('fmtDur: rounds to whole seconds BEFORE splitting, so 59.6 is 1:00 not 0:60', () => {
  assert.equal(fmtDur(59.6), '1:00');
  assert.equal(fmtDur(0), '  ?:??');
  assert.equal(fmtDur(undefined), '  ?:??');
  assert.equal(fmtDur(185), '3:05');
});

// ─────────────────────────────────────────────────────────────────── planFiles

test('planFiles: variants come from (created_at, id) order, never batch_index', () => {
  const clips = [
    { ...clip('b-id', 'Song', '2026-01-02T00:00:00Z'), metadata: { duration: 100, batch_index: 0 } },
    { ...clip('a-id', 'Song', '2026-01-01T00:00:00Z'), metadata: { duration: 100, batch_index: 1 } },
  ];
  const { plan } = planFiles(clips, 'WS');
  assert.equal(plan.find(p => p.id === 'a-id').file, 'WS - Song_a');
  assert.equal(plan.find(p => p.id === 'b-id').file, 'WS - Song_b');
});

test('planFiles: a third take of one title gets _c instead of overwriting', () => {
  const clips = ['1', '2', '3'].map(i => clip('id' + i, 'T', '2026-01-0' + i));
  assert.deepEqual(planFiles(clips, 'W').plan.map(p => p.variant), ['a', 'b', 'c']);
});

test('planFiles: over maxFileChars the workspace prefix is dropped and a warning is returned', () => {
  const { plan, warnings } = planFiles([clip('x', 'T'.repeat(170), '2026')], 'WS', { maxFileChars: 175 });
  assert.equal(plan[0].file, 'T'.repeat(170) + '_a');
  assert.equal(warnings.length, 1);
});

test('planFiles: within maxFileChars the prefix stays and no warning is raised', () => {
  const { plan, warnings } = planFiles([clip('x', 'Short', '2026')], 'WS');
  assert.equal(plan[0].file, 'WS - Short_a');
  assert.deepEqual(warnings, []);
});

test('planFiles: untitled clips group under "(untitled)"', () => {
  assert.equal(planFiles([clip('x', null, '2026')], 'W').plan[0].file, 'W - (untitled)_a');
});

test('planFiles: a name collision after sanitising gets an _ suffix, so no file is overwritten', () => {
  // "A/B" and "A_B" both sanitise to "A_B" — distinct titles, so both are variant a.
  const clips = [clip('1', 'A/B', '2026-01-01'), clip('2', 'A_B', '2026-01-02')];
  const files = planFiles(clips, 'W').plan.map(p => p.file);
  assert.deepEqual(files, ['W - A_B_a', 'W - A_B_a_']);
});

test('planFiles: each row carries id/title/status/duration/clip for the caller', () => {
  const c = clip('x', 'T', '2026', 'streaming', 91);
  const [row] = planFiles([c], 'W').plan;
  assert.equal(row.id, 'x');
  assert.equal(row.title, 'T');
  assert.equal(row.status, 'streaming');
  assert.equal(row.duration, 91);
  assert.equal(row.clip, c);
});

// ─────────────────────────────────────────────────────────────────── applyOnly

test('applyOnly: exact id or case-insensitive title substring; null selector returns the same array', () => {
  const clips = [clip('abc', 'Night Air', '1'), clip('def', 'Lakeside', '2')];
  assert.equal(applyOnly(clips, null), clips);
  assert.deepEqual(applyOnly(clips, ['abc']).map(c => c.id), ['abc']);
  assert.deepEqual(applyOnly(clips, ['ABC']).map(c => c.id), ['abc']);  // selector 先被 lower-case
  assert.deepEqual(applyOnly(clips, ['night']).map(c => c.id), ['abc']);
  assert.deepEqual(applyOnly(clips, ['NIGHT']).map(c => c.id), ['abc']);
  assert.deepEqual(applyOnly(clips, ['zzz']).map(c => c.id), []);
});

test('applyOnly: the id side is compared to the LOWER-CASED selector, so an upper-case id never matches by id', () => {
  // Quirk carried over verbatim from download.mjs: `ol` is lower-cased, then compared with
  // `c.id === s`. Suno ids are lower-case hex so this has never bitten, but changing it here
  // would make the extension select clips the CLI would not.
  const clips = [clip('ABC-Upper', 'Night Air', '1')];
  assert.deepEqual(applyOnly(clips, ['ABC-Upper']).map(c => c.id), []);
  assert.deepEqual(applyOnly(clips, ['abc-upper']).map(c => c.id), []);
});

test('applyOnly: an empty selector list also returns the same array, not an empty one', () => {
  // A deliberate divergence from download.mjs, which yields NOTHING for `[]`. The JSDoc on
  // applyOnly spells out why it is kept and who must guard "at least one selected" instead.
  const clips = [clip('abc', 'Night Air', '1')];
  assert.equal(applyOnly(clips, []), clips);
});

// ──────────────────────────────────────────────────────────────── matchWorkspace

test('matchWorkspace: exact unique wins, exact duplicates are an error listing ids', () => {
  const all = [{ id: '1', name: 'Camp', clip_count: 2 }, { id: '2', name: 'Camp', clip_count: 4 }, { id: '3', name: 'Campfire', clip_count: 1 }];
  assert.deepEqual(matchWorkspace(all, 'Campfire'), { hit: all[2] });
  const dup = matchWorkspace(all, 'Camp');
  assert.equal(dup.error, 'duplicate');
  assert.deepEqual(dup.candidates.map(c => c.id), ['1', '2']);
});

test('matchWorkspace: substring is case-insensitive; 0 hits → none, >1 → ambiguous with candidates', () => {
  const all = [{ id: '1', name: 'Night Air' }, { id: '2', name: 'Lakeside Nocturne' }];
  assert.deepEqual(matchWorkspace(all, 'lakeside'), { hit: all[1] });
  assert.equal(matchWorkspace(all, 'zzz').error, 'none');
  assert.deepEqual(matchWorkspace(all, 'zzz').candidates, []);
  const amb = matchWorkspace(all, 'n');
  assert.equal(amb.error, 'ambiguous');
  assert.deepEqual(amb.candidates.map(c => c.id), ['1', '2']);
});

// ─────────────────────────────────────────────────────────────── collectPages

test('collectPages: stops on empty page, no new ids, or reaching the total; de-dups by id', async () => {
  const pages = { 1: { items: [{ id: 'a' }, { id: 'b' }], total: 3 }, 2: { items: [{ id: 'b' }, { id: 'c' }], total: 3 } };
  const got = await collectPages(async n => pages[n] || { items: [], total: 3 }, { itemsOf: j => j.items, totalOf: j => j.total, maxPages: 20 });
  assert.deepEqual(got.map(x => x.id), ['a', 'b', 'c']);
});

test('collectPages: an empty first page ends the walk instead of burning all maxPages requests', async () => {
  let calls = 0;
  const got = await collectPages(async () => { calls++; return { items: [], total: 99 }; },
    { itemsOf: j => j.items, totalOf: j => j.total, maxPages: 20 });
  assert.deepEqual(got, []);
  assert.equal(calls, 1);
});

test('collectPages: a page of only already-seen ids stops the walk — a server that loops cannot hang us', async () => {
  let calls = 0;
  const got = await collectPages(async () => { calls++; return { items: [{ id: 'a' }], total: 99 }; },
    { itemsOf: j => j.items, totalOf: j => j.total, maxPages: 20 });
  assert.deepEqual(got.map(x => x.id), ['a']);
  assert.equal(calls, 2);
});

test('collectPages: a failed page THROWS with the page number — a partial list must never look complete', async () => {
  await assert.rejects(
    collectPages(async n => n === 2 ? { __error: 502 } : { items: [{ id: 'a' }], total: 5 }, { itemsOf: j => j.items, totalOf: j => j.total, maxPages: 5 }),
    /page 2.*HTTP 502/);
});

test('collectPages: no response at all is also a throw, not an empty list read as "none pending"', async () => {
  await assert.rejects(
    collectPages(async () => null, { itemsOf: j => j.items, totalOf: j => j.total, maxPages: 5 }),
    /page 1.*no response/);
});
