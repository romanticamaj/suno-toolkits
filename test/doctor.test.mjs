/**
 * Unit tests for extension/src/app/doctor.mjs — the seven probes, and what each of them is
 * allowed to conclude.
 *
 * Doctor exists because the failures this project cares about look like success, so a Doctor that
 * itself reports the wrong thing is worse than no Doctor at all. The three things pinned here are
 * the ones a reader of the panel would act on and could be misled by:
 *
 *   - A dead bridge must SKIP D2–D4 rather than fail them. Four red rows send the user hunting for
 *     a session problem when the only fault is a suno.com tab that needs reloading — and three
 *     more connect() attempts would open three more tabs behind their back.
 *   - D1 must name the version that ANSWERED, not the one in the manifest. They differ exactly
 *     when the open suno.com tab is still running the previous build's content script, which is
 *     the failure that presents as "Suno changed something" and wastes an afternoon.
 *   - D5's answers are not interchangeable: "no folder yet" needs the picker, "needs re-grant"
 *     needs one click and must not send the user back through the picker, and OPFS is neither.
 *
 * Everything is injected — `chrome`, the client, the output directory — so none of this needs a
 * browser, which is the same reason doctor.mjs takes them as parameters in the first place.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { PROBES, runDoctor } from '../extension/src/app/doctor.mjs';
import { en, zh_TW } from '../extension/src/app/strings.mjs';
import { BILLING } from './helpers/fake-suno.mjs';

const MANIFEST_VERSION = '1.2.3';
const S3 = 'https://suno-data-uploads.s3.amazonaws.com/*';

const fakeChrome = ({ s3Origin = S3, granted = true, version = MANIFEST_VERSION } = {}) => ({
  runtime: {
    getManifest: () => ({
      version,
      host_permissions: ['https://suno.com/*', ...(s3Origin ? [s3Origin] : [])],
    }),
  },
  permissions: { contains: async () => granted },
});

/**
 * A client shaped like SunoClient's public surface. `connect` either resolves or throws an error
 * carrying the same `code` the real one uses — that code is the whole of D1's vocabulary.
 */
function fakeClient({ connectFails = null, tabId = 7, bridgeVersion = MANIFEST_VERSION, token = 'clerk-token-abcdef-rest', api = null } = {}) {
  return {
    tabId,
    bridgeVersion,
    async connect() {
      if (connectFails) throw Object.assign(new Error(`connect failed: ${connectFails}`), { code: connectFails });
    },
    async token() {
      if (token === null) throw Object.assign(new Error('not signed in on suno.com'), { code: 'not-logged-in' });
      return token;
    },
    async api(path) {
      if (api) return api(path);
      if (path === '/api/billing/info/') return BILLING;
      return { projects: [{ id: 'w1' }, { id: 'w2' }], num_total_results: 2 };
    },
  };
}

const fakeOutputDir = (over = {}) => ({
  opfsDir: async () => ({ name: 'OPFS' }),
  restoreFsaDir: async () => null,
  ...over,
});

const byId = (results) => Object.fromEntries(results.map((r) => [r.id, r]));

const runIt = (o = {}) => runDoctor({
  chrome: fakeChrome(o.chrome),
  client: fakeClient(o.client),
  outMode: o.outMode ?? 'opfs',
  outputDir: fakeOutputDir(o.outputDir),
  strings: o.strings ?? en,
  onProbe: o.onProbe,
});

// ───────────────────────────────────────────────────────────── the whole panel

test('a healthy machine answers all seven probes in order, and the pending one is not a failure', async () => {
  const seen = [];
  const { results, allOk } = await runIt({ onProbe: (r) => seen.push(r.id) });

  assert.deepEqual(seen, PROBES, 'the panel fills top to bottom as each probe lands');
  assert.equal(allOk, true);
  // D7 cannot be answered without a real download, so it reports null — and `allOk` has to ignore
  // it, or a perfectly healthy install would always read as broken.
  assert.equal(byId(results)['wav-host'].ok, null);
});

// ───────────────────────────────────────────────────────────── D1 · the bridge

test('signed out with our own tab already closed, D1 still passes and does not print "tab null"', async () => {
  // The client looked in a tab of its own and closed it again on finding nobody signed in. A bridge
  // did answer, so D1 is green, and D2 is the row that tells the user what is actually wrong.
  const { results } = await runIt({ client: { tabId: null, token: null } });
  const r = byId(results);
  assert.equal(r['suno-tab'].ok, true);
  assert.equal(r['suno-tab'].detail.includes('null'), false, r['suno-tab'].detail);
  assert.equal(r.token.ok, false);
  assert.equal(r.token.detail, en.doctor.detail.notLoggedIn);
});

test('a bridge that never answers skips D2–D4 rather than failing them, and opens no further tabs', async () => {
  const { results, allOk } = await runIt({ client: { connectFails: 'no-bridge' } });
  const r = byId(results);

  assert.equal(r['suno-tab'].ok, false);
  assert.equal(r['suno-tab'].detail, en.doctor.detail.noBridge);
  for (const id of ['token', 'billing', 'workspaces']) {
    assert.equal(r[id].ok, false, `${id} must not be judged on its own`);
    assert.equal(r[id].detail, en.doctor.detail.skipped);
  }
  // The output folder and the host permission have nothing to do with the bridge, so they are
  // still answered: a user with two faults must be told about both in one run.
  assert.equal(r['output-dir'].ok, true);
  assert.equal(r['s3-permission'].ok, true);
  assert.equal(allOk, false);
});

test('D1 names the version that answered, so a tab still running the old content script is visible', async () => {
  const { results } = await runIt({ client: { bridgeVersion: '1.2.2' } });
  const detail = byId(results)['suno-tab'].detail;

  assert.match(detail, /1\.2\.2/, 'the bridge version, not the manifest version');
  assert.ok(detail.includes(en.doctor.detail.staleBridge),
    `a mismatch has to say what to do about it, got: ${detail}`);
});

test('D1 says nothing about staleness when the bridge is the build that is installed', async () => {
  const { results } = await runIt();
  const detail = byId(results)['suno-tab'].detail;
  assert.match(detail, /1\.2\.3/);
  assert.equal(detail.includes(en.doctor.detail.staleBridge), false);
});

// ───────────────────────────────────────────────────────────── D2 · the token

test('D2 proves a token exists by its length and first six characters, and never shows the rest (§0.3)', async () => {
  const { results } = await runIt();
  const detail = byId(results).token.detail;
  assert.match(detail, /^23 chars, clerk-…$/, detail);
  assert.equal(detail.includes('clerk-token-abcdef-rest'), false);
});

test('D2 tells a signed-out session apart from a broken one — the two need different actions', async () => {
  const { results } = await runIt({ client: { token: null } });
  assert.equal(byId(results).token.detail, en.doctor.detail.notLoggedIn);
});

// ───────────────────────────────────────────────────────────── D5 · the folder

test('D5 gives each folder state its own answer: OPFS, none, needs re-grant, granted, or unreadable', async () => {
  const cases = [
    ['opfs', {}, true, en.doctor.detail.outDirOpfs],
    ['fsa', { restoreFsaDir: async () => null }, false, en.doctor.detail.outDirNone],
    ['fsa', { restoreFsaDir: async () => ({ name: 'Takes', needsGesture: true }) }, false, en.doctor.detail.outDirRegrant],
    ['fsa', { restoreFsaDir: async () => ({ name: 'Takes' }) }, true, en.doctor.detail.outDirGranted],
    ['fsa', { restoreFsaDir: async () => { throw new Error('storage is gone'); } }, false, 'storage is gone'],
  ];

  for (const [outMode, outputDir, ok, needle] of cases) {
    const { results } = await runIt({ outMode, outputDir });
    const r = byId(results)['output-dir'];
    assert.equal(r.ok, ok, `${outMode} ${needle}`);
    assert.ok(r.detail.includes(needle), `${outMode}: expected ${needle}, got ${r.detail}`);
  }
});

// ───────────────────────────────────────────── D6 · the permission that moves bytes

test('D6 reads the S3 origin out of the manifest, and says so when the manifest has none', async () => {
  const denied = await runIt({ chrome: { granted: false } });
  assert.equal(byId(denied.results)['s3-permission'].ok, false);
  assert.ok(byId(denied.results)['s3-permission'].detail.includes(en.doctor.detail.s3Denied));

  const missing = await runIt({ chrome: { s3Origin: null } });
  assert.equal(byId(missing.results)['s3-permission'].detail, en.doctor.detail.noS3Origin);
});

// ───────────────────────────────────────────── the sentences translate, the values do not

test('the probe sentences follow the chosen locale while HTTP statuses and origins stay machine-readable', async () => {
  const { results } = await runIt({
    strings: zh_TW,
    client: { connectFails: 'no-tab' },
    outMode: 'fsa',
  });
  const r = byId(results);

  assert.equal(r['suno-tab'].detail, zh_TW.doctor.detail.noTab);
  assert.equal(r.token.detail, zh_TW.doctor.detail.skipped);
  // The origin is what gets pasted into a bug report; a translated one would be a worse report.
  assert.ok(r['s3-permission'].detail.includes(S3.replace('/*', '')));
});
