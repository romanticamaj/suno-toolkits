import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

// U-20. The manifest is the one file a Chrome Web Store reviewer reads first, and
// every permission in it is a promise to the user (§0 principle 3: only the signed-in
// user's own data, nothing leaves the machine). A permission added by accident is a
// silent policy regression, so it is pinned here exactly, not loosely.
test('manifest: MV3, minimal permissions, module SW, all icon files exist', () => {
  const m = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8'));
  assert.equal(m.manifest_version, 3);
  assert.deepEqual(m.permissions, ['storage', 'notifications']);
  assert.deepEqual(m.host_permissions, ['https://suno.com/*', 'https://suno-data-uploads.s3.amazonaws.com/*']);
  assert.equal(m.background.type, 'module');
  assert.equal(m.minimum_chrome_version, '122');
  assert.equal(m.default_locale, 'en');
  for (const p of Object.values(m.icons)) assert.ok(fs.existsSync('extension/' + p), p);
  for (const loc of ['en', 'zh_TW']) {
    const msgs = JSON.parse(fs.readFileSync(`extension/_locales/${loc}/messages.json`, 'utf8'));
    assert.ok(msgs.extName?.message && msgs.extDesc?.message);
  }
});

// PNG 的 IHDR chunk 固定在檔案 offset 16（width）與 20（height），big-endian uint32
export function pngSize(file) {
  const b = fs.readFileSync(file);
  assert.equal(b.subarray(1, 4).toString('latin1'), 'PNG', file + ' is not a PNG');
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
}

// Chrome scales a mis-sized icon silently and the toolbar just looks blurry, so the
// only way to catch a broken generator is to read the pixel size back out of the file.
test('icons: each PNG has the pixel size its filename claims', () => {
  for (const n of [16, 32, 48, 128]) assert.deepEqual(pngSize(`extension/icons/icon${n}.png`), { w: n, h: n });
});

// A key present in one locale but missing in the other makes Chrome fall back to the
// raw __MSG_…__ placeholder at install time — visible to every reviewer and user.
test('locales: en and zh_TW define exactly the same message keys', () => {
  const keys = (loc) =>
    Object.keys(JSON.parse(fs.readFileSync(`extension/_locales/${loc}/messages.json`, 'utf8'))).sort();
  assert.deepEqual(keys('zh_TW'), keys('en'));
});

// §6 審核風險：零遠端程式碼、零 CDN。The cheapest way to keep that true is to forbid
// any absolute URL from appearing in shipped extension sources at all; manifest.json is
// exempt because host_permissions must name the two origins we fetch from, and cs-bridge.js
// because the studio-api base URL has to live somewhere — see the next test, which pins that
// exemption down to exactly one host so it cannot quietly become a CDN loophole.
// src/app/suno-client.mjs is exempt for the same reason in the other direction: it has to name
// the suno.com tab it looks for and opens. Those are navigation targets, never a script source,
// and the test after the next one pins them to suno.com so this cannot become a loophole either.
const URL_EXEMPT = new Set(['manifest.json', 'cs-bridge.js', 'suno-client.mjs']);

test('extension sources contain no absolute URLs (no remote code, no CDN)', () => {
  const root = 'extension';
  const offenders = [];
  for (const rel of fs.readdirSync(root, { recursive: true })) {
    const p = path.join(root, rel);
    if (!fs.statSync(p).isFile()) continue;
    if (!/\.(html|css|js|mjs|json)$/.test(rel)) continue;
    if (URL_EXEMPT.has(path.basename(rel))) continue;
    if (/https?:\/\//.test(fs.readFileSync(p, 'utf8'))) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});

test('cs-bridge.js names exactly one remote host, and it is studio-api', () => {
  const src = fs.readFileSync('extension/cs-bridge.js', 'utf8');
  const hosts = [...new Set((src.match(/https?:\/\/[^'"\s`)]+/g) || []))];
  assert.deepEqual(hosts, ['https://studio-api-prod.suno.com']);
});

test('suno-client.mjs names only suno.com: a tab to find or open, and a song page to link to', () => {
  const src = fs.readFileSync('extension/src/app/suno-client.mjs', 'utf8');
  const hosts = [...new Set((src.match(/https?:\/\/[^'"\s`)]+/g) || []))].sort();
  assert.deepEqual(hosts, ['https://suno.com/*', 'https://suno.com/create', 'https://suno.com/song/']);
});

// §3.2. Two content scripts, one per world, on suno.com only. A third entry, a wider
// `matches`, or a world flipped to MAIN would each change what the extension can touch
// without changing a single line of the permission arrays above. cs-main has to be at
// document_start: any later and the app's first signed requests have already gone past it.
test('manifest: exactly two content scripts, suno.com only, one MAIN + one ISOLATED', () => {
  const cs = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8')).content_scripts;
  assert.equal(cs.length, 2);
  for (const e of cs) {
    assert.deepEqual(e.matches, ['https://suno.com/*']);
    assert.equal(e.js.length, 1);
  }
  assert.deepEqual(cs.map(e => [e.js[0], e.world, e.run_at]),
    [['cs-main.js', 'MAIN', 'document_start'], ['cs-bridge.js', 'ISOLATED', 'document_idle']]);
});

// Content scripts are classic scripts (MV3 has no module content script), so an `import` is a
// runtime syntax error that no test but this one would catch. The size cap and the console ban
// are policy, not style: this is the code that touches the session token, so it must stay small
// enough to read in one sitting and must never print what it is holding (§0 principle 3).
// cs-main gets a larger cap because watching fetch and XHR in every header shape takes more lines
// than asking a session object did; the cap is still one sitting's reading.
const CONTENT_SCRIPT_MAX_LINES = { 'cs-main.js': 130, 'cs-bridge.js': 80 };
test('content scripts stay small, classic, and silent about the token', () => {
  for (const [f, max] of Object.entries(CONTENT_SCRIPT_MAX_LINES)) {
    const src = fs.readFileSync('extension/' + f, 'utf8');
    assert.ok(src.split('\n').length < max, `${f} is ${src.split('\n').length} lines`);
    assert.ok(!/\bimport\s/.test(src) && !/\brequire\(/.test(src), `${f} must be a classic script`);
    assert.ok(!/console\.log\(/.test(src), `${f} must not log`);
  }
});

// §0 principle 3, for the one file that holds the token at rest. These words are banned outright,
// comments included, because the rule is that the token goes nowhere: a test that had to tell
// "writes it" from "mentions it" would be a test somebody could talk their way past.
test('cs-main keeps the token in a closure: no logging, no storage, nothing on the DOM or window', () => {
  const src = fs.readFileSync('extension/cs-main.js', 'utf8');
  for (const banned of ['console.', 'localStorage', 'sessionStorage', 'indexedDB', 'chrome.storage', 'document.', 'cookie']) {
    assert.ok(!src.includes(banned), `cs-main.js mentions ${banned}`);
  }
  assert.equal(src.match(/window\.\w+\s*=[^=]/g), null, 'nothing is assigned onto window');
});

// U-21. The checks in build-extension.mjs are the same promises as the tests above, but
// enforced at packaging time — the moment a .zip is about to leave this machine. These
// tests exercise the gate itself: a gate that never says no is not a gate.
//
// Absolute, because the packaging tests further down run the script from a throwaway
// git repo as cwd — `dist/` is written relative to cwd, which is how they keep the
// real checkout clean.
const BUILD_SCRIPT = path.resolve('scripts/build-extension.mjs');

function runBuild(args, opts = {}) {
  try {
    return {
      status: 0,
      out: execFileSync(process.execPath, [BUILD_SCRIPT, ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        ...opts,
      }),
    };
  } catch (e) {
    return { status: e.status ?? 1, out: (e.stdout || '') + (e.stderr || '') };
  }
}

// Copies extension/ to a throwaway dir, lets `mutate` break it, and runs --check there.
function checkMutatedCopy(mutate) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-check-'));
  try {
    fs.cpSync('extension', tmp, { recursive: true });
    mutate(tmp);
    return runBuild(['--check', '--root', tmp]);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

test('build-extension --check passes on the real extension directory', () => {
  assert.equal(runBuild(['--check']).status, 0);
});

test('build-extension --check rejects a manifest whose permissions grew — the review gate must be automatic', () => {
  const r = checkMutatedCopy((tmp) => {
    const f = path.join(tmp, 'manifest.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    m.permissions.push('tabs');
    fs.writeFileSync(f, JSON.stringify(m));
  });
  assert.equal(r.status, 1);
  assert.match(r.out, /permissions/);
});

// src/core/** is the pure layer: it must stay runnable under plain node:test with no
// browser and no extension APIs, so a single stray `node:` import is a build failure.
test('build-extension --check rejects a core file that imports node:', () => {
  const r = checkMutatedCopy((tmp) => {
    fs.writeFileSync(path.join(tmp, 'src/core/bad.mjs'), "import fs from 'node:fs';\n");
  });
  assert.equal(r.status, 1);
  assert.match(r.out, /src[\\/]core[\\/]bad\.mjs/);
});

// Tests must never ship to the Web Store: they are dead weight in the package and they
// tell a reviewer the extension does things the manifest never declared.
test('build-extension --check rejects a stray *.test.mjs inside the extension tree', () => {
  const r = checkMutatedCopy((tmp) => {
    fs.writeFileSync(path.join(tmp, 'foo.test.mjs'), "import test from 'node:test';\n");
  });
  assert.equal(r.status, 1);
  assert.match(r.out, /foo\.test\.mjs/);
});

// A zh_TW key that silently disappears ships raw __MSG_…__ placeholders to every
// Chinese user, which no test above catches once the file is merely *shorter*.
test('build-extension --check rejects a locale missing an en key', () => {
  const r = checkMutatedCopy((tmp) => {
    const f = path.join(tmp, '_locales/zh_TW/messages.json');
    const m = JSON.parse(fs.readFileSync(f, 'utf8'));
    delete m.extDesc;
    fs.writeFileSync(f, JSON.stringify(m));
  });
  assert.equal(r.status, 1);
  assert.match(r.out, /extDesc/);
});

// U-29. The Web Store listing is rejected outright for a mis-sized asset, and the rejection
// arrives days later by email — long after whoever generated the file has moved on. The sizes
// are fixed by Chrome (screenshots 1280×800, small promo tile 440×280), so they are read back
// out of the IHDR here rather than trusted to whatever produced them. Only the *sizes* are
// pinned on purpose: the artwork is the site owner's to replace with a design of his own, and
// dropping a new file over these must not turn the suite red.
test('store: every listing screenshot is 1280x800, and at least one exists', () => {
  const dir = 'extension/store/screenshots';
  const shots = fs.readdirSync(dir).filter((n) => n.endsWith('.png'));
  assert.ok(shots.length >= 1, `${dir} holds no screenshots`);
  for (const n of shots) assert.deepEqual(pngSize(path.join(dir, n)), { w: 1280, h: 800 }, n);
});

test('store: the small promo tile is exactly 440x280', () => {
  assert.deepEqual(pngSize('extension/store/promo-440x280.png'), { w: 440, h: 280 });
});

// U-29, second half. The five files below are the text a Chrome Web Store reviewer reads and the
// text the user is shown before installing. They are copy, so nothing here judges their prose —
// what it pins is the handful of statements that are load-bearing for review and for §0:
// every declared permission is justified somewhere, the listing does not imply Suno endorses
// this, the policy names the actual storage and the actual hosts, and the two length limits
// Chrome silently truncates at are respected.
const STORE_DOCS = ['privacy-policy.md', 'listing.en.md', 'listing.zh_TW.md', 'permissions.md', 'README.md'];

const storeDoc = (name) => fs.readFileSync(path.join('extension/store', name), 'utf8');

test('store: the five listing documents exist and are not placeholders', () => {
  for (const n of STORE_DOCS) {
    const p = path.join('extension/store', n);
    assert.ok(fs.existsSync(p), `${p} is missing`);
    assert.ok(fs.statSync(p).size > 400, `${p} is too short to be real copy`);
  }
});

// §0 principle: no implication of an official relationship, in either language. The English
// disclaimer is the exact phrase the Web Store's own branding guidance asks for; the zh_TW one is
// checked loosely because there are two natural ways to say it.
test('store: neither listing implies Suno endorses this', () => {
  assert.match(storeDoc('listing.en.md'), /Not affiliated with, endorsed by, or sponsored by Suno, Inc\./);
  assert.ok(/非官方|無關聯/.test(storeDoc('listing.zh_TW.md')), 'zh_TW listing states no affiliation');
});

// Neither listing may promise what the code cannot deliver: WAV export needs a paid Suno plan,
// and the Studio route's uncounted behaviour is a measurement (docs/2026-09-suno-download-limits.md
// §6), never a guarantee. "Unlimited" in a listing is exactly the word a reviewer — and a
// disappointed user — reads as a promise.
test('store: no listing claims unlimited downloads', () => {
  for (const n of ['listing.en.md', 'listing.zh_TW.md']) {
    assert.ok(!/\bunlimited\b/i.test(storeDoc(n)), `${n} must not claim "unlimited"`);
    assert.ok(!/無限制|不限次數/.test(storeDoc(n)), `${n} must not claim 無限制`);
  }
});

// Read back out of the manifest rather than listed here: a permission added later must make this
// test fail until somebody has written the sentence a reviewer will ask for.
test('store: permissions.md justifies every permission the manifest declares', () => {
  const m = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8'));
  const doc = storeDoc('permissions.md');
  for (const p of [...m.permissions, ...m.host_permissions]) {
    // A *heading*, not a substring: `## \`storage\`` appearing inside a sentence is not a
    // justification section. `#{2,3}` because the permissions sit one level under
    // "## Permission justifications", and that nesting is free to change.
    const heading = new RegExp(String.raw`^#{2,3} \x60${p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\x60\s*$`, 'm');
    assert.match(doc, heading, `permissions.md has no "## \`${p}\`" heading`);
  }
});

/**
 * Splits a doc into the units the allowance test reasons over: a table row is its own unit,
 * anything else is a blank-line-separated paragraph with its wrapping undone. Line-by-line
 * would miss the common case where "refuse" and "allowance" land on two different lines of
 * one wrapped sentence, and the check would then pass by accident.
 */
function copyUnits(text) {
  const units = [];
  for (const block of text.split(/\r?\n\s*\r?\n/)) {
    const lines = block.split(/\r?\n/);
    if (lines.some((l) => l.trimStart().startsWith('|'))) units.push(...lines);
    else units.push(lines.join(' '));
  }
  return units;
}

// §0 principle 1 (the official billing path) is only half the story, and the half that is easy
// to overstate. `quotaGuard` guards the **legacy** route alone — on the Studio route there is no
// allowance to subtract from, so nothing is refused there; the tripwire watches the counter
// instead. Store copy that says "refuses a batch larger than your allowance" without naming the
// route promises a safety net that does not exist where most users will actually be, which is
// exactly the kind of sentence a reviewer quotes back. So: every sentence that pairs a refusal
// with an allowance must name the route it is talking about.
test('store: every "refuses an oversized batch" sentence says it is the counted legacy route', () => {
  for (const n of STORE_DOCS) {
    for (const unit of copyUnits(storeDoc(n))) {
      if (!/refus|拒絕/i.test(unit) || !/allowance|額度/i.test(unit)) continue;
      assert.match(unit, /legacy|counted|計數/i, `${n}: unqualified allowance refusal — ${unit.trim()}`);
    }
  }
});

// The privacy policy is the one document that is legally binding on the site owner, so it has to
// name the real mechanisms — not "your browser's storage" but the two stores that actually hold
// something, and not "Suno" but the two hosts bytes actually travel to.
test('store: the privacy policy names the real storage, the real hosts, and the disclaimer', () => {
  const doc = storeDoc('privacy-policy.md');
  for (const needle of [
    'chrome.storage.local',
    'IndexedDB',
    'studio-api-prod.suno.com',
    'suno-data-uploads.s3.amazonaws.com',
    'Not affiliated',
  ]) {
    assert.ok(doc.includes(needle), `privacy-policy.md does not mention ${needle}`);
  }
});

/** The listing fields Chrome length-limits, pulled out of HTML comment markers so a test can see them. */
function listingField(file, field) {
  // String.raw so the backslashes survive into the pattern, and \r? so a CRLF checkout still matches.
  const m = storeDoc(file).match(new RegExp(String.raw`<!-- ${field} -->\r?\n([\s\S]*?)\r?\n<!-- /${field} -->`));
  assert.ok(m, `${file} has no <!-- ${field} --> block`);
  return m[1].trim();
}

// Chrome truncates both of these without warning — the name at 45 characters and the short
// description at 132 — and what a user sees in search results is whatever survived.
test('store: listing name and short description fit the Web Store limits, in both languages', () => {
  for (const f of ['listing.en.md', 'listing.zh_TW.md']) {
    const name = listingField(f, 'name');
    const summary = listingField(f, 'summary');
    assert.ok(name.length <= 45, `${f} name is ${name.length} chars`);
    assert.ok(summary.length > 0 && summary.length <= 132, `${f} summary is ${summary.length} chars`);
  }
  assert.equal(listingField('listing.en.md', 'name'), 'WAV Exporter for Suno');
});

// ---------------------------------------------------------------------------
// U-30 / P-9 / P-12: real packaging.
//
// Everything below actually builds a .zip — it spawns PowerShell (or `zip`) and, for
// --release, a handful of `git` processes, so each test here costs a second or two
// rather than a millisecond. That is deliberate and it is kept to one block: the .zip
// is the only artifact of this repo that gets signed and handed to strangers, and the
// two things that can go wrong with it — shipping a file that should not ship, and
// shipping a build nobody can trace back to a commit — are invisible in every faster
// test. Each of these runs in its own throwaway git repo with its own cwd, so the real
// checkout is never made dirty and never has a tag written into it.
// ---------------------------------------------------------------------------

/** The files that belong in the package: everything under extension/ except internal docs. */
function expectedPackagedEntries() {
  const out = [];
  for (const rel of fs.readdirSync('extension', { recursive: true })) {
    const p = path.join('extension', rel);
    if (!fs.statSync(p).isFile()) continue;
    const posix = rel.split(path.sep).join('/');
    if (posix.endsWith('.md') || posix.startsWith('store/')) continue;
    out.push(posix);
  }
  return out.sort();
}

/** Pulls the `  <entry>` lines the script prints between its header and the trailing summary. */
function parseEntries(out) {
  return out
    .split(/\r?\n/)
    .filter((l) => /^ {2}\S/.test(l))
    .map((l) => l.trim())
    .sort();
}

/** A throwaway git repo with extension/ committed into it, so --release sees a clean tree. */
function makeTmpRepo(prefix = 'ext-rel-') {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'Test');
  fs.cpSync('extension', path.join(dir, 'extension'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.gitignore'), 'dist/\n');
  git('add', '.');
  git('commit', '-q', '-m', 'seed');
  return { dir, git, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const MANIFEST_VERSION = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8')).version;

// The count a human reads off a --check run is the promise about what ships. Printing only
// "40 files" hid the fact that a third of them were internal docs that must never be in the
// package, so the packaged number is now printed too — and pinned here against an independent
// walk of the tree rather than against a literal that would need editing on every new file.
test('build-extension --check reports how many files ship, excluding the internal docs', () => {
  const r = runBuild(['--check']);
  assert.equal(r.status, 0, r.out);
  const m = r.out.match(/check OK \((\d+) files, (\d+) packaged\)/);
  assert.ok(m, `unexpected --check output: ${r.out}`);
  assert.equal(Number(m[2]), expectedPackagedEntries().length);
  assert.ok(Number(m[1]) > Number(m[2]), 'the docs must be counted as present but not packaged');
});

// `--root` with nothing after it used to walk `undefined` and die inside fs with a stack
// trace about a path that the caller never typed.
test('build-extension --root with no directory after it says so instead of crashing', () => {
  const r = runBuild(['--check', '--root']);
  assert.equal(r.status, 1);
  assert.match(r.out, /--root needs a directory/);
});

// U-30. A .zip built from a dirty tree cannot be reproduced from any commit, so the version
// a user installs would correspond to no source anybody can read.
test('build-extension --release refuses a dirty working tree, and names what is dirty', () => {
  const repo = makeTmpRepo();
  try {
    fs.writeFileSync(path.join(repo.dir, 'scratch.txt'), 'uncommitted\n');
    const r = runBuild(['--release'], { cwd: repo.dir });
    assert.equal(r.status, 1);
    assert.match(r.out, /dirty/);
    assert.match(r.out, /scratch\.txt/);
  } finally {
    repo.cleanup();
  }
});

// Two different .zips under one version number is the failure P-12 exists to prevent: the
// SHA-256 recorded against `ext-v<version>` would no longer identify what was uploaded.
test('build-extension --release refuses a version that already has a tag', () => {
  const repo = makeTmpRepo();
  try {
    repo.git('tag', `ext-v${MANIFEST_VERSION}`);
    const r = runBuild(['--release'], { cwd: repo.dir });
    assert.equal(r.status, 1);
    assert.match(r.out, /already exists/);
    assert.match(r.out, /bump/);
  } finally {
    repo.cleanup();
  }
});

// P-9 + P-12. The zip's contents are asserted in both directions on purpose: "contains no
// test/" catches a stray file, but only "equals the expected set" catches the opposite and
// much quieter failure — a source file silently dropped from the package, which ships an
// extension that loads and then breaks on a code path nobody clicked before review.
test('build-extension --release packs exactly the shipped files and prints a SHA-256', () => {
  const repo = makeTmpRepo();
  try {
    const r = runBuild(['--release'], { cwd: repo.dir });
    assert.equal(r.status, 0, r.out);

    const zipPath = path.join(repo.dir, 'dist', `wav-exporter-for-suno-${MANIFEST_VERSION}.zip`);
    assert.ok(fs.existsSync(zipPath), `${zipPath} was not written`);

    assert.deepEqual(parseEntries(r.out), expectedPackagedEntries());
    for (const e of parseEntries(r.out)) {
      assert.ok(!e.endsWith('.md'), `${e} is an internal doc and must not ship`);
      assert.ok(!e.startsWith('store/'), `${e} is listing material and must not ship`);
    }

    const sha = r.out.match(/SHA-256\s+([0-9a-f]{64})/);
    assert.ok(sha, `no SHA-256 in --release output: ${r.out}`);
    assert.match(r.out, new RegExp(`git tag ext-v${MANIFEST_VERSION.replaceAll('.', '\\.')}`));
  } finally {
    repo.cleanup();
  }
});

// Windows packs through PowerShell, and a path is interpolated into the command it runs. A
// single quote in that path used to end the string argument early: on a machine whose temp
// directory sits under a name like `D'Angelo`, the build failed with a PowerShell parse error
// that pointed at nothing recognisable. Skipped off Windows, where no PowerShell is involved.
test("build-extension packs correctly from a path containing a single quote", { skip: process.platform !== 'win32' }, () => {
  const repo = makeTmpRepo("ext-q'uote-");
  try {
    assert.ok(repo.dir.includes("'"), `tmp dir ${repo.dir} has no quote to test`);
    const r = runBuild(['--root', path.join(repo.dir, 'extension')], { cwd: repo.dir });
    assert.equal(r.status, 0, r.out);
    assert.deepEqual(parseEntries(r.out), expectedPackagedEntries());
  } finally {
    repo.cleanup();
  }
});
