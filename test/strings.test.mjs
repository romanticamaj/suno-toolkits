/**
 * U-28. The two locale tables, and the paths the renderers actually ask them for.
 *
 * Both of these failures are silent in a way a browser test cannot catch cheaply:
 *
 *   (a) A key present in `en` and missing from `zh_TW` renders as `undefined` — the word
 *       "undefined" in a button, on the one screen no English-speaking reviewer of this repo
 *       will ever look at. A key whose *type* drifts (a string where the other locale has a
 *       function that takes two arguments) is worse: `S.run.progress(3, 4)` on a plain string
 *       throws inside the engine's onChange, and ui.mjs swallows that on purpose so a broken
 *       repaint is never charged to a transfer. The screen simply stops moving.
 *
 *   (b) A path the renderer asks for that no locale defines. `set(el, S.run.tilte)` is not a
 *       syntax error and not a runtime error — it is an empty label. So every `S.a.b.c` in the
 *       three files that read the table is extracted from source and resolved here.
 *
 * Zero browser, zero dependencies: this is a text-and-object test and it has to stay fast enough
 * to run on every save.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { en, zh_TW, LANGS, pick, defaultLang } from '../extension/src/app/strings.mjs';

const APP_DIR = path.resolve(fileURLToPath(new URL('../extension/src/app', import.meta.url)));

/** Every leaf path in the table, `a.b.c` style, with the leaf's typeof alongside it. */
function flatten(obj, prefix = '', out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    // A function is a leaf: it is the locale's own interpolation, not a nested table.
    if (v && typeof v === 'object' && !Array.isArray(v)) flatten(v, key, out);
    else out.set(key, typeof v);
  }
  return out;
}

test('every locale defines exactly the same keys — a missing one renders the word "undefined"', () => {
  const a = flatten(en);
  const b = flatten(zh_TW);
  assert.deepEqual([...b.keys()].sort(), [...a.keys()].sort());
});

test('a key is the same kind in every locale — a string where the other has a function throws mid-run', () => {
  const a = flatten(en);
  const b = flatten(zh_TW);
  const drift = [...a].filter(([k, t]) => b.get(k) !== t).map(([k, t]) => `${k}: en=${t} zh_TW=${b.get(k)}`);
  assert.deepEqual(drift, []);
});

test('an interpolating string takes the same number of arguments in every locale', () => {
  const a = flatten(en);
  const bad = [];
  for (const [k, t] of a) {
    if (t !== 'function') continue;
    const fa = k.split('.').reduce((o, s) => o[s], en);
    const fb = k.split('.').reduce((o, s) => o[s], zh_TW);
    if (fa.length !== fb.length) bad.push(`${k}: en/${fa.length} zh_TW/${fb.length}`);
  }
  assert.deepEqual(bad, []);
});

test('pick() falls back to English for a language nobody has translated yet', () => {
  assert.equal(pick('zh_TW'), zh_TW);
  assert.equal(pick('en'), en);
  assert.equal(pick('ja'), en);
  assert.equal(pick(undefined), en);
  assert.deepEqual(LANGS, ['en', 'zh_TW']);
});

test('the default language follows the browser: any zh- locale gets zh_TW, everything else English', () => {
  for (const ui of ['zh-TW', 'zh-CN', 'zh']) assert.equal(defaultLang(ui), 'zh_TW');
  for (const ui of ['en-US', 'ja', '', undefined]) assert.equal(defaultLang(ui), 'en');
});

/**
 * The renderers read the table through one binding called `S` (ui.mjs's injected locale, and the
 * local alias doctor.mjs makes of its `strings` argument). Anchored on a non-word character so
 * `THINGS.foo` cannot be mistaken for a lookup.
 */
const LOOKUP_RE = /(?<![\w$.])S\.([A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*)/g;

test('every S.<path> the renderers ask for resolves in the locale table — an unknown one is a blank label', () => {
  const missing = [];
  for (const file of ['ui.mjs', 'doctor.mjs', 'main.mjs']) {
    const src = fs.readFileSync(path.join(APP_DIR, file), 'utf8');
    for (const m of src.matchAll(LOOKUP_RE)) {
      const p = m[1];
      let node = en;
      for (const part of p.split('.')) {
        if (node === undefined || node === null || typeof node !== 'object') { node = undefined; break; }
        node = node[part];
      }
      // A table (S.run.phase), a string and a function are all legitimate resolutions: the
      // renderer indexes some of them with a runtime key. Only `undefined` is a bug.
      if (node === undefined) missing.push(`${file}: S.${p}`);
    }
  }
  assert.deepEqual([...new Set(missing)], []);
});

/**
 * core/naming.mjs returns warnings as `{ kind }` tokens rather than sentences, exactly so the
 * extension can translate them. A kind added there and not here is the same silent failure as a
 * missing key: the warnings list renders one empty <li> and the user is never told the workspace
 * name was dropped from their filenames.
 */
test('every warning kind core can return has a sentence in the locale table', () => {
  const src = fs.readFileSync(path.join(APP_DIR, '..', 'core', 'naming.mjs'), 'utf8');
  const kinds = [...src.matchAll(/kind:\s*'([^']+)'/g)].map((m) => m[1]);
  assert.ok(kinds.length > 0, 'naming.mjs should still return structured warnings');
  // 'prefix-dropped' → clips.warnPrefixDropped, the camel-cased name ui.mjs looks up.
  const camel = (k) => 'warn' + k.split('-').map((s) => s[0].toUpperCase() + s.slice(1)).join('');
  for (const k of kinds) {
    for (const [name, table] of [['en', en], ['zh_TW', zh_TW]]) {
      assert.equal(typeof table.clips[camel(k)], 'function',
        `${name}.clips.${camel(k)} is missing for warning kind ${k}`);
    }
  }
});
