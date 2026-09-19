import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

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
// the single exception because host_permissions must name the two origins we fetch from.
test('extension sources contain no absolute URLs (no remote code, no CDN)', () => {
  const root = 'extension';
  const offenders = [];
  for (const rel of fs.readdirSync(root, { recursive: true })) {
    const p = path.join(root, rel);
    if (!fs.statSync(p).isFile()) continue;
    if (!/\.(html|css|js|mjs|json)$/.test(rel)) continue;
    if (path.basename(rel) === 'manifest.json') continue;
    if (/https?:\/\//.test(fs.readFileSync(p, 'utf8'))) offenders.push(rel);
  }
  assert.deepEqual(offenders, []);
});
