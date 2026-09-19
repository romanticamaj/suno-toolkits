#!/usr/bin/env node
// Checks and packs extension/ into dist/wav-exporter-for-suno-<version>.zip.
//
//   node scripts/build-extension.mjs --check           # verify only, creates nothing
//   node scripts/build-extension.mjs                   # verify, then pack
//   node scripts/build-extension.mjs --root <dir>      # operate on another copy (tests)
//
// Zero dependencies and no bundler, like the rest of this repo: what Chrome loads is
// exactly what is on disk, which is also what a Web Store reviewer reads.
//
// Why a *system* zip tool: Node ships zlib but no archive writer, and taking an npm
// dependency to produce the one artifact that gets signed and shipped is the wrong
// trade. So: Compress-Archive on Windows, `zip -r` elsewhere. Reading the result back
// is done in-process instead (see listZipEntries) — the zip central directory is a
// dozen lines to parse, and the listing is the assertion that the packaging worked, so
// it must not depend on the same tool that produced the file.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const PKG_NAME = 'wav-exporter-for-suno';

// §0 principle 3, made mechanical. These are promises to the user, so they are compared
// with exact deep equality — not "contains" — including order: any drift, in either
// direction, is a policy change that a human must look at before a zip leaves the machine.
const EXPECTED_PERMISSIONS = ['storage'];
const EXPECTED_HOST_PERMISSIONS = ['https://suno.com/*', 'https://suno-data-uploads.s3.amazonaws.com/*'];

// src/core/** is the pure layer: plain data in, plain data out. Keeping these strings out
// of it is what lets the same files run under node:test and inside the service worker.
const CORE_FORBIDDEN = ['node:', 'chrome.', 'window', 'document', 'fetch('];

function parseArgs(argv) {
  const args = { check: false, root: 'extension' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--check') args.check = true;
    else if (argv[i] === '--root') args.root = argv[++i];
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(path.relative(dir, path.join(e.parentPath, e.name)));
  }
  return out.sort();
}

function check(root) {
  const fail = [];
  const files = walk(root);

  // (1) manifest parses and carries a plain three-part version — the Web Store rejects
  // anything else, and it is the name of the file we are about to write.
  let manifest = null;
  const manifestPath = path.join(root, 'manifest.json');
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (e) {
    fail.push(`${manifestPath}: not parseable as JSON — ${e.message}`);
  }
  if (manifest && !/^\d+\.\d+\.\d+$/.test(String(manifest.version ?? ''))) {
    fail.push(`${manifestPath}: version ${JSON.stringify(manifest?.version)} is not <major>.<minor>.<patch>`);
  }

  // (2) core purity.
  for (const rel of files) {
    if (!rel.startsWith(`src${path.sep}core${path.sep}`) && !rel.startsWith('src/core/')) continue;
    if (!/\.mjs$/.test(rel)) continue;
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const needle of CORE_FORBIDDEN) {
      if (src.includes(needle)) fail.push(`${rel}: src/core must stay pure — contains ${JSON.stringify(needle)}`);
    }
  }

  // (3) no tests inside the shipped tree.
  for (const rel of files) {
    if (/\.test\.mjs$/.test(rel)) fail.push(`${rel}: test files must not ship inside the extension`);
  }

  // (4) every en message key exists in every other locale, or Chrome shows the raw
  // __MSG_…__ placeholder to those users at install time.
  const localesDir = path.join(root, '_locales');
  if (fs.existsSync(localesDir)) {
    const enPath = path.join(localesDir, 'en', 'messages.json');
    const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
    for (const loc of fs.readdirSync(localesDir)) {
      if (loc === 'en') continue;
      const p = path.join(localesDir, loc, 'messages.json');
      const other = JSON.parse(fs.readFileSync(p, 'utf8'));
      for (const key of Object.keys(en)) {
        if (!(key in other)) fail.push(`${p}: missing message key ${key} (present in en)`);
      }
    }
  }

  // (5) the permission surface, pinned exactly.
  if (manifest) {
    const cmp = (label, actual, expected) => {
      if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        fail.push(`${manifestPath}: ${label} must be exactly ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
      }
    };
    cmp('permissions', manifest.permissions, EXPECTED_PERMISSIONS);
    cmp('host_permissions', manifest.host_permissions, EXPECTED_HOST_PERMISSIONS);
  }

  return { fail, files, manifest };
}

// Minimal zip reader: find the End Of Central Directory record, then walk the central
// directory and collect entry names. Enough to prove what the archive contains, and it
// reads the bytes rather than trusting the tool that wrote them.
function listZipEntries(zipPath) {
  const buf = fs.readFileSync(zipPath);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error(`${zipPath}: no zip end-of-central-directory record`);
  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const names = [];
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error(`${zipPath}: corrupt central directory`);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    names.push(buf.toString('utf8', off + 46, off + 46 + nameLen).replaceAll('\\', '/'));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names.sort();
}

function pack(root, version) {
  const distDir = path.resolve('dist');
  fs.mkdirSync(distDir, { recursive: true });
  const zipPath = path.join(distDir, `${PKG_NAME}-${version}.zip`);
  fs.rmSync(zipPath, { force: true });

  const absRoot = path.resolve(root);
  let res;
  if (process.platform === 'win32') {
    // -Path <root>\* (not <root>) is what puts manifest.json at the zip root instead of
    // nesting everything under a folder. -Force overwrites; -Recurse is implied by the
    // wildcard. Empty directories are dropped and hidden files are skipped by the
    // wildcard — neither matters here, and listZipEntries below proves it.
    const ps = fs.existsSync(process.env.ProgramFiles + '\\PowerShell\\7\\pwsh.exe') ? 'pwsh' : 'powershell';
    res = spawnSync(
      ps,
      ['-NoProfile', '-NonInteractive', '-Command', `Compress-Archive -Path '${absRoot}\\*' -DestinationPath '${zipPath}' -Force`],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    );
  } else {
    // cwd = the extension dir so the stored paths are relative to it, same as above.
    res = spawnSync('zip', ['-r', '-X', zipPath, '.'], { cwd: absRoot, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  }
  if (res.error) throw new Error(`zip tool failed to start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`zip tool exited ${res.status}: ${res.stderr || res.stdout}`);

  return zipPath;
}

function assertZipShape(entries) {
  const fail = [];
  if (!entries.includes('manifest.json')) fail.push('zip: manifest.json is not at the archive root');
  for (const e of entries) {
    const segs = e.split('/');
    if (segs.includes('.DS_Store')) fail.push(`zip: contains ${e} (.DS_Store)`);
    if (segs.includes('test') || segs.includes('node_modules')) fail.push(`zip: contains ${e}`);
    if (/\.test\.mjs$/.test(e)) fail.push(`zip: contains ${e} (test file)`);
    // Icons are the only images that belong in the package. Everything under store/ is
    // listing material — the screenshots and the promo tile are uploaded to the Web Store
    // by hand, never shipped to a user — so it is tolerated here rather than named as a
    // stray; Task 6.3 drops the whole directory out of the archive.
    if (/\.png$/i.test(e) && !e.startsWith('icons/') && !e.startsWith('store/')) {
      fail.push(`zip: stray PNG ${e} — extension images belong in icons/`);
    }
  }
  return fail;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { fail, files, manifest } = check(args.root);
  if (fail.length) {
    for (const f of fail) console.error(`FAIL  ${f}`);
    process.exit(1);
  }
  console.log(`check OK (${files.length} files)`);
  if (args.check) return;

  const zipPath = pack(args.root, manifest.version);
  const entries = listZipEntries(zipPath);
  console.log(`\n${path.relative(process.cwd(), zipPath)} — ${entries.length} entries:`);
  for (const e of entries) console.log(`  ${e}`);

  const zipFail = assertZipShape(entries);
  if (zipFail.length) {
    for (const f of zipFail) console.error(`FAIL  ${f}`);
    process.exit(1);
  }
  console.log(`\npack OK (${(fs.statSync(zipPath).size / 1024).toFixed(1)} KiB)`);
}

try {
  main();
} catch (e) {
  console.error(`FAIL  ${e.message}`);
  process.exit(1);
}
