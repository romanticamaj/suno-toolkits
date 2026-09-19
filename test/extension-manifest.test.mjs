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
  assert.deepEqual(m.permissions, ['storage']);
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

test('suno-client.mjs names only suno.com, and only as a tab to find or open', () => {
  const src = fs.readFileSync('extension/src/app/suno-client.mjs', 'utf8');
  const hosts = [...new Set((src.match(/https?:\/\/[^'"\s`)]+/g) || []))].sort();
  assert.deepEqual(hosts, ['https://suno.com/*', 'https://suno.com/create']);
});

// §3.2. Two content scripts, one per world, on suno.com only. A third entry, a wider
// `matches`, or a world flipped to MAIN would each change what the extension can touch
// without changing a single line of the permission arrays above.
test('manifest: exactly two content scripts, suno.com only, one MAIN + one ISOLATED', () => {
  const cs = JSON.parse(fs.readFileSync('extension/manifest.json', 'utf8')).content_scripts;
  assert.equal(cs.length, 2);
  for (const e of cs) {
    assert.deepEqual(e.matches, ['https://suno.com/*']);
    assert.equal(e.run_at, 'document_idle');
    assert.equal(e.js.length, 1);
  }
  assert.deepEqual(cs.map(e => [e.js[0], e.world]), [['cs-main.js', 'MAIN'], ['cs-bridge.js', 'ISOLATED']]);
});

// Content scripts are classic scripts (MV3 has no module content script), so an `import` is a
// runtime syntax error that no test but this one would catch. The size cap and the console ban
// are policy, not style: this is the code that touches the Clerk token, so it must stay small
// enough to read in one sitting and must never print what it is holding (§0 principle 3).
test('content scripts stay small, classic, and silent about the token', () => {
  for (const f of ['cs-main.js', 'cs-bridge.js']) {
    const src = fs.readFileSync('extension/' + f, 'utf8');
    assert.ok(src.split('\n').length < 80, `${f} is ${src.split('\n').length} lines`);
    assert.ok(!/\bimport\s/.test(src) && !/\brequire\(/.test(src), `${f} must be a classic script`);
    assert.ok(!/console\.log\(/.test(src), `${f} must not log`);
  }
});

// U-21. The checks in build-extension.mjs are the same promises as the tests above, but
// enforced at packaging time — the moment a .zip is about to leave this machine. These
// tests exercise the gate itself: a gate that never says no is not a gate.
//
// Only --check is exercised here. Full packaging spawns PowerShell and writes dist/,
// which is too slow and too side-effecting for a unit suite; it is verified by hand.
function runBuild(args) {
  try {
    return {
      status: 0,
      out: execFileSync(process.execPath, ['scripts/build-extension.mjs', ...args], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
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
