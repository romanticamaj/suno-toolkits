#!/usr/bin/env node
/**
 * api-probe — has Suno's API drifted away from what this repo's code reads?
 *
 * Maintainer tool behind the `suno-api-repair` skill (.claude/skills/suno-api-repair/). It opens
 * the SAME signed-in persistent Chrome profile the skills use (lib/session.mjs; one `--login`
 * serves all), watches which hosts the page itself sends its bearer token to, makes the read-only
 * calls the extension and download.mjs make, and compares each response's SHAPE with:
 *
 *   1. CONTRACT below — every field the code actually reads, marked `hard` (a run breaks or
 *      refuses without it) or `soft` (the screen, filters or the .txt note lose a detail), and
 *   2. the fixture the unit and E2E tests are built on (test/fixtures/suno-api/*.json).
 *
 * It spends nothing: no credits, no download, no render. `--wav <clipId>` additionally asks the
 * Studio download endpoint about ONE clip — on that route the first request is what starts the
 * WAV render (uncounted on Studio, per billing.mjs), so it is opt-in, never default.
 *
 * Raw responses are saved for the repair step, OUTSIDE the checkout (they hold the account's own
 * songs and plan; CLAUDE.md: nothing from a real account goes into the repo). Nothing printed
 * contains a value — only paths, types and verdicts. The token is never written or printed.
 *
 *   node scripts/api-probe.mjs                    # all read-only probes
 *   node scripts/api-probe.mjs --workspace <id>   # list this workspace instead of the newest
 *   node scripts/api-probe.mjs --wav <clipId>     # + the Studio WAV endpoint for one clip
 *   node scripts/api-probe.mjs --out <dir> --profile <dir> --headless
 *
 * Exit: 0 every hard field present · 1 a hard field missing or retyped · 2 not signed in / no token.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchSession, ensureLoggedIn, defaultProfileDir, api, freshToken } from '../lib/session.mjs';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const FIX = path.join(ROOT, 'test', 'fixtures', 'suno-api');

// ─────────────────────────────────────────────── the contract: what the code reads, and where

/** [path, type, hard|soft, who reads it]. `[]` = every element of an array. */
const CONTRACT = {
  billing: {
    fixture: 'billing.json',
    fields: [
      ['accessible_features', 'array', 'hard', 'core/billing.mjs billingShape → route (studio vs counted legacy)'],
      ['accessible_features[].name', 'string', 'hard', 'core/billing.mjs decideWavRoute: has("studio")'],
      ['download_usage', 'object', 'hard', 'core/billing.mjs billingShape'],
      ['download_usage.current_period_downloads_used', 'number', 'hard', 'billingShape, quotaGuard, tripwire'],
      ['download_usage.current_period_downloads_limit', 'number', 'hard', 'billingShape, quotaGuard'],
    ],
  },
  workspaces: {
    fixture: 'project-me.page1.json',
    fields: [
      ['projects', 'array', 'hard', 'app/ui.mjs workspace list, download.mjs matchWorkspace, doctor D4'],
      ['projects[].id', 'string', 'hard', 'workspace selection → /api/project/{id}'],
      ['projects[].name', 'string', 'hard', 'list, file names (core/naming.mjs), project folder'],
      ['num_total_results', 'number', 'hard', 'core/paging.mjs collectPages totalOf'],
    ],
  },
  clips: {
    fixture: 'project.page1.json',
    fields: [
      ['project_clips', 'array', 'hard', 'engine.mjs / ui.mjs / download.mjs itemsOf'],
      ['project_clips[].clip', 'object', 'hard', 'itemsOf: pc.clip'],
      ['project_clips[].clip.id', 'string', 'hard', 'everything: paths, verifyWav embedded id'],
      ['project_clips[].clip.title', 'string', 'hard', 'core/naming.mjs planFiles'],
      ['project_clips[].clip.status', 'string', 'hard', "render wait: 'complete' vs streaming/queued"],
      ['project_clips[].clip.created_at', 'string', 'hard', 'planFiles a/b order (immutable)'],
      ['project_clips[].clip.metadata.duration', 'number', 'hard', 'core/wav.mjs verifyWav size check'],
      ['project_clips[].clip.metadata.tags', 'string', 'soft', 'filters/details/.txt: style prompt'],
      ['project_clips[].clip.metadata.negative_tags', 'string', 'soft', 'details/.txt: excluded styles'],
      ['project_clips[].clip.metadata.prompt', 'string', 'soft', 'details/.txt: lyrics'],
      ['project_clips[].clip.metadata.control_sliders', 'object', 'soft', 'details/.txt: sliders'],
      ['project_clips[].clip.major_model_version', 'string', 'soft', 'filters/details/.txt: model'],
      ['project_clips[].clip.is_liked', 'boolean', 'soft', 'filters.mjs reactionOf (liked filter)'],
      ['project_clips[].clip.image_url', 'string', 'soft', 'cover art in the list'],
    ],
  },
  studioWav: {
    fixture: null,
    fields: [
      ['status', 'string', 'hard', "core/poll.mjs interpretStudioPoll: processing|ready|error"],
    ],
  },
};

// ─────────────────────────────────────────────── shape helpers (values never leave this file)

const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);

/** path → Set(types), with `[]` standing for "any element". Depth-capped; lyrics are just a string. */
function shapeOf(value, prefix = '', out = new Map(), depth = 0) {
  const add = (p, t) => { if (!out.has(p)) out.set(p, new Set()); out.get(p).add(t); };
  if (prefix) add(prefix, typeOf(value));
  if (depth > 6) return out;
  if (Array.isArray(value)) for (const el of value.slice(0, 50)) shapeOf(el, `${prefix}[]`, out, depth + 1);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) shapeOf(v, prefix ? `${prefix}.${k}` : k, out, depth + 1);
  }
  return out;
}

function compare(name, live, fixture) {
  const spec = CONTRACT[name];
  const L = shapeOf(live);
  const F = fixture ? shapeOf(fixture) : new Map();
  const rows = [];
  for (const [p, want, level, who] of spec.fields) {
    const got = L.get(p);
    let verdict = 'ok';
    if (!got) verdict = 'MISSING';
    else if (!got.has(want)) verdict = `TYPE ${[...got].join('|')} (want ${want})`;
    else if (got.size > 1 && level === 'hard' && !(got.size === 2 && got.has('null') && want !== 'null')) verdict = `MIXED ${[...got].join('|')}`;
    rows.push({ path: p, level, want, verdict, who });
  }
  // What the live API has that the fixture does not — where a renamed field usually shows up.
  const added = fixture ? [...L.keys()].filter((p) => !F.has(p) && p.split('.').length <= 4).sort() : [];
  const dropped = fixture ? [...F.keys()].filter((p) => !L.has(p)).sort() : [];
  return { rows, added, dropped };
}

// ─────────────────────────────────────────────── run

const argv = process.argv.slice(2);
const flag = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : null; };
const has = (k) => argv.includes(`--${k}`);

const outDir = path.resolve(flag('out') || path.join(os.tmpdir(), `suno-api-probe-${new Date().toISOString().replace(/[:.]/g, '-')}`));
if (path.resolve(outDir).toLowerCase().startsWith(ROOT.toLowerCase())) {
  console.error('✗ --out points inside the checkout. Raw responses hold the account\'s own songs; pick a folder outside it.');
  process.exit(2);
}
fs.mkdirSync(outDir, { recursive: true });

const { ctx, page } = await launchSession({ profileDir: path.resolve(flag('profile') || defaultProfileDir()), headless: has('headless') });
const authHosts = new Set();
page.on('request', (req) => {
  const a = req.headers().authorization;
  if (a && a.startsWith('Bearer ')) { try { authHosts.add(new URL(req.url()).host); } catch { /* ignore */ } }
});

let exit = 0;
const report = { at: new Date().toISOString(), outDir, probes: {} };
try {
  try {
    await ensureLoggedIn(page, { profileDir: path.resolve(flag('profile') || defaultProfileDir()) });
  } catch (e) {
    console.error(`✗ ${e.message}`);
    process.exitCode = 2;
    throw e;
  }
  if (!(await freshToken(page))) {
    console.error('✗ signed in, but no bearer token was seen on any request — the token capture is what broke.');
    process.exitCode = 2;
    throw new Error('no token');
  }

  const save = (name, body) => fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(body, null, 2));
  const fixture = (f) => (f ? JSON.parse(fs.readFileSync(path.join(FIX, f), 'utf8')) : null);
  const probe = async (name, apiPath) => {
    const body = await api(page, apiPath);
    save(name, body);
    if (body && body.__error) {
      report.probes[name] = { path: apiPath, http: body.__error };
      console.log(`\n■ ${name}  ${apiPath}\n  ✗ HTTP ${body.__error}`);
      exit = 1;
      return body;
    }
    const r = compare(name, body, fixture(CONTRACT[name].fixture));
    report.probes[name] = { path: apiPath, ...r };
    console.log(`\n■ ${name}  ${apiPath}`);
    for (const row of r.rows) {
      const mark = row.verdict === 'ok' ? '✓' : row.level === 'hard' ? '✗' : '△';
      if (row.verdict !== 'ok' && row.level === 'hard') exit = 1;
      console.log(`  ${mark} ${row.level.padEnd(4)} ${row.path} — ${row.verdict}${row.verdict === 'ok' ? '' : `   ← ${row.who}`}`);
    }
    if (r.added.length) console.log(`  + new vs fixture: ${r.added.slice(0, 25).join(', ')}${r.added.length > 25 ? ' …' : ''}`);
    if (r.dropped.length) console.log(`  − gone vs fixture: ${r.dropped.slice(0, 25).join(', ')}${r.dropped.length > 25 ? ' …' : ''}`);
    return body;
  };

  await probe('billing', '/api/billing/info/');
  const ws = await probe('workspaces', '/api/project/me?page=1&sort=created_at&show_trashed=false');
  const wsId = flag('workspace') || (ws && Array.isArray(ws.projects) && ws.projects[0] && ws.projects[0].id);
  if (wsId) await probe('clips', `/api/project/${wsId}?page=1`);
  else console.log('\n■ clips  skipped — no workspace id (pass --workspace <id>)');
  const clipId = flag('wav');
  if (clipId) await probe('studioWav', `/api/studio/clip/${clipId}/download?format=wav`);

  // The extension's cs-main.js only learns the token from requests to these hosts (or suno.com/a/).
  const watched = ['studio-api-prod.suno.com', 'studio-api.prod.suno.com', 'suno.com'];
  const seen = [...authHosts].sort();
  report.authHosts = seen;
  console.log(`\n■ token capture  bearer seen on: ${seen.join(', ') || '(none)'}`);
  if (!seen.some((h) => watched.includes(h))) {
    console.log('  ✗ none of these is a host extension/cs-main.js watches (API_HOSTS / SITE_API_PATH) — the extension will report "no token"');
    exit = 1;
  } else console.log('  ✓ includes a host the extension watches');
} catch (e) {
  report.error = e.message;
} finally {
  fs.writeFileSync(path.join(outDir, 'probe-report.json'), JSON.stringify(report, null, 2));
  console.log(`\nraw responses + probe-report.json: ${outDir}`);
  await ctx.close().catch(() => {});
}
if (!process.exitCode) process.exitCode = exit;
