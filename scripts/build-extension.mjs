#!/usr/bin/env node
// Checks and packs extension/ into dist/wav-exporter-for-suno-<version>.zip.
//
//   node scripts/build-extension.mjs --check           # verify only, creates nothing
//   node scripts/build-extension.mjs                   # verify, then pack
//   node scripts/build-extension.mjs --release         # pack only from a clean, untagged commit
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
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

const PKG_NAME = 'wav-exporter-for-suno';

// §0 principle 3, made mechanical. These are promises to the user, so they are compared
// with exact deep equality — not "contains" — including order: any drift, in either
// direction, is a policy change that a human must look at before a zip leaves the machine.
const EXPECTED_PERMISSIONS = ['storage', 'notifications'];
const EXPECTED_HOST_PERMISSIONS = ['https://suno.com/*', 'https://suno-data-uploads.s3.amazonaws.com/*'];

// src/core/** is the pure layer: plain data in, plain data out. Keeping these strings out
// of it is what lets the same files run under node:test and inside the service worker.
const CORE_FORBIDDEN = ['node:', 'chrome.', 'window', 'document', 'fetch('];

const toPosix = (rel) => rel.split(path.sep).join('/');

// What lives under extension/ but must never reach a user or a reviewer's download:
// store/** is listing material uploaded to the dashboard by hand, and the .md files are
// internal notes (DESIGN.md, store/README.md). The privacy policy is a *URL* in the
// listing, not a file in the package.
function isPackaged(relPosix) {
  if (relPosix.endsWith('.md')) return false;
  if (relPosix === 'store' || relPosix.startsWith('store/')) return false;
  return true;
}

function parseArgs(argv) {
  const args = { check: false, release: false, root: 'extension' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--check') args.check = true;
    else if (argv[i] === '--release') args.release = true;
    else if (argv[i] === '--root') {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error('--root needs a directory');
      args.root = v;
    } else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return args;
}

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (e.isFile()) out.push(toPosix(path.relative(dir, path.join(e.parentPath, e.name))));
  }
  return out.sort();
}

function check(root) {
  const fail = [];
  const files = walk(root);
  const packaged = files.filter(isPackaged);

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
    if (!rel.startsWith('src/core/')) continue;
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

  return { fail, files, packaged, manifest };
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
    const flags = buf.readUInt16LE(off + 8);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const raw = buf.subarray(off + 46, off + 46 + nameLen);
    // Bit 11 is the only thing in a zip that declares the name is UTF-8. Without it the
    // name is CP437 by spec, and decoding it as UTF-8 would silently mangle any
    // non-ASCII filename — so the two-way set comparison below would compare a name
    // against a corrupted copy of itself and blame the wrong thing. Everything shipped
    // here is ASCII, where the two encodings agree; this refuses the day that changes.
    if (!(flags & 0x800) && raw.some((b) => b >= 0x80)) {
      throw new Error(`${zipPath}: entry name is not ASCII and the archive does not flag UTF-8 names (bit 11)`);
    }
    names.push(raw.toString('utf8').replaceAll('\\', '/'));
    off += 46 + nameLen + extraLen + commentLen;
  }
  return names.sort();
}

// A path, as a PowerShell single-quoted literal. Doubling is the only escape such a
// literal has, and it is needed even under -EncodedCommand: the encoding stops the
// *argv* from being re-split, but PowerShell still parses the script it decodes, where
// a bare `'` in the middle of a path ends the string and makes the rest of it syntax.
const psQuote = (s) => `'${s.replaceAll("'", "''")}'`;

// Windows: -EncodedCommand takes the whole script as base64 UTF-16LE, so nothing in a
// path is re-parsed on the way in by cmd's own quoting rules.
function powershellEncoded(script) {
  const exe = fs.existsSync(`${process.env.ProgramFiles}\\PowerShell\\7\\pwsh.exe`) ? 'pwsh' : 'powershell';
  return spawnSync(exe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// Pack from a staging copy rather than from extension/ itself. Neither Compress-Archive
// nor `zip -r` has a usable exclude, and the alternative — passing a 30-item file list on
// a command line — hits Windows' length limit and loses the directory structure. Copying
// the packaged files into a temp tree first makes both platforms take the same path and
// makes the archive's contents a set we constructed, not a set we filtered afterwards.
function pack(root, version, packaged) {
  const distDir = path.resolve('dist');
  fs.mkdirSync(distDir, { recursive: true });
  const zipPath = path.join(distDir, `${PKG_NAME}-${version}.zip`);
  fs.rmSync(zipPath, { force: true });

  const absRoot = path.resolve(root);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-pack-'));
  try {
    for (const rel of packaged) {
      const dest = path.join(stage, rel);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(path.join(absRoot, rel), dest);
    }

    let res;
    if (process.platform === 'win32') {
      // -Path <stage>\* (not <stage>) is what puts manifest.json at the zip root instead
      // of nesting everything under a folder. -Force overwrites; -Recurse is implied.
      res = powershellEncoded(`Compress-Archive -Path ${psQuote(stage + '\\*')} -DestinationPath ${psQuote(zipPath)} -Force`);
    } else {
      // cwd = the staging dir so the stored paths are relative to it, same as above.
      res = spawnSync('zip', ['-r', '-X', zipPath, '.'], { cwd: stage, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    }
    if (res.error) throw new Error(`zip tool failed to start: ${res.error.message}`);
    if (res.status !== 0) throw new Error(`zip tool exited ${res.status}: ${res.stderr || res.stdout}`);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }

  return zipPath;
}

// Two-way. "Contains no test/" catches a stray file; only the set equality catches the
// quieter failure in the other direction — a source file the zip tool dropped, which
// ships an extension that installs and then breaks on a path nobody clicked before review.
function assertZipShape(entries, expected) {
  const fail = [];
  const have = new Set(entries);
  const want = new Set(expected);
  for (const e of expected) if (!have.has(e)) fail.push(`zip: missing ${e} — it is in the source tree but not in the archive`);
  for (const e of entries) if (!want.has(e)) fail.push(`zip: unexpected ${e} — not in the packaged file set`);

  if (!have.has('manifest.json')) fail.push('zip: manifest.json is not at the archive root');
  for (const e of entries) {
    const segs = e.split('/');
    if (segs.includes('.DS_Store')) fail.push(`zip: contains ${e} (.DS_Store)`);
    if (segs.includes('test') || segs.includes('node_modules')) fail.push(`zip: contains ${e}`);
    if (/\.test\.mjs$/.test(e)) fail.push(`zip: contains ${e} (test file)`);
    if (/\.md$/i.test(e)) fail.push(`zip: contains ${e} — internal docs must not ship`);
    if (e === 'store' || e.startsWith('store/')) fail.push(`zip: contains ${e} — store/ is listing material, uploaded by hand`);
    // Icons are the only images that belong in the package.
    if (/\.png$/i.test(e) && !e.startsWith('icons/')) fail.push(`zip: stray PNG ${e} — extension images belong in icons/`);
  }
  return fail;
}

function git(...args) {
  const res = spawnSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (res.error) throw new Error(`git failed to start: ${res.error.message}`);
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} exited ${res.status}: ${(res.stderr || res.stdout).trim()}`);
  return res.stdout;
}

// A release .zip that cannot be traced back to one commit is worthless: the Web Store keeps
// it forever, and "which source is this" has no answer. So the gate is mechanical — clean
// tree, unused version — and the SHA-256 is printed for P-12. Tagging stays manual on
// purpose: pushing a tag is the site owner's decision, not a side effect of building.
function releaseGate(version) {
  const dirty = git('status', '--porcelain').trim();
  if (dirty) {
    console.error('FAIL  working tree is dirty — a release zip must come from a commit you can point at:');
    for (const line of dirty.split(/\r?\n/)) console.error(`      ${line}`);
    process.exit(1);
  }
  const tag = `ext-v${version}`;
  if (git('tag', '-l', tag).trim()) {
    console.error(`FAIL  tag ${tag} already exists; bump manifest.version before releasing again`);
    process.exit(1);
  }
  return tag;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const { fail, files, packaged, manifest } = check(args.root);
  if (fail.length) {
    for (const f of fail) console.error(`FAIL  ${f}`);
    process.exit(1);
  }
  console.log(`check OK (${files.length} files, ${packaged.length} packaged)`);
  if (args.check) return;

  const tag = args.release ? releaseGate(manifest.version) : null;

  const zipPath = pack(args.root, manifest.version, packaged);
  const entries = listZipEntries(zipPath);
  console.log(`\n${path.relative(process.cwd(), zipPath)} — ${entries.length} entries:`);
  for (const e of entries) console.log(`  ${e}`);

  const zipFail = assertZipShape(entries, packaged);
  if (zipFail.length) {
    for (const f of zipFail) console.error(`FAIL  ${f}`);
    process.exit(1);
  }
  console.log(`\npack OK (${(fs.statSync(zipPath).size / 1024).toFixed(1)} KiB)`);

  if (tag) {
    const sha = crypto.createHash('sha256').update(fs.readFileSync(zipPath)).digest('hex');
    console.log(`SHA-256 ${sha}`);
    console.log(`\nnext: git tag ${tag} && git push --tags`);
  }
}

try {
  main();
} catch (e) {
  console.error(`FAIL  ${e.message}`);
  process.exit(1);
}
