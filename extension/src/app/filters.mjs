/**
 * What a workspace can be narrowed by: everything Suno's listing already says about a clip, read
 * once into a flat "fact" and then filtered, sorted and summarised without touching the network.
 *
 * Pure on purpose (plain data in, plain data out), for the same reason core/ is — but it lives in
 * app/ because only the extension's screen uses it; core/ is the part shared with the Node runner.
 *
 * Every field below was read off a real listing (168 clips across three workspaces, 2026-11-06),
 * and every one is optional: Suno adds and drops metadata keys without notice, so a missing value
 * has to mean "unknown", never a crash.
 *
 * A filter only ever changes what is SHOWN. What gets exported is the tick list, and that stays
 * the user's: a filter that quietly unticked takes, or a tick that quietly survived being hidden,
 * would both be a run that does not match the screen — so the renderer reports hidden ticks.
 */

/** Measured on real exports: 48 kHz, 16-bit, stereo. A planning figure, never a verification. */
export const WAV_BYTES_PER_SECOND = 192000;

/** Upper bounds in seconds. Songs cluster at 2–4 minutes, so that is where the buckets are cut. */
const LENGTHS = [['short', 120], ['mid', 180], ['long', 240], ['xlong', Infinity]];
export const LENGTH_ORDER = LENGTHS.map(([k]) => k);

const lengthBucket = (s) => (LENGTHS.find(([, max]) => s < max) || LENGTHS[0])[0];

/**
 * Only an https address on Suno's own hosts is ever put in an <img>. This value comes off the
 * network, and §0 principle 3 says nothing leaves for anywhere but Suno — an image is a request.
 */
export function safeImage(url) {
  if (typeof url !== 'string') return null;
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return null;
    return /(^|\.)suno\.(ai|com)$/.test(u.hostname) ? url : null;
  } catch {
    return null;
  }
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

const splitTags = (s) => String(s || '').split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);

/** One clip, flattened. `hay` is the single lower-cased string a search runs against. */
export function clipFacts(clip) {
  const c = clip || {};
  const m = c.metadata || {};
  const sliders = m.control_sliders || {};
  const style = String(m.tags || '');
  const exclude = String(m.negative_tags || '');
  const lyrics = String(m.prompt || '');
  const title = String(c.title || '');
  const duration = Number(m.duration) || 0;
  const created = Date.parse(c.created_at);
  return {
    id: c.id,
    title,
    style,
    exclude,
    lyrics,
    tags: splitTags(c.display_tags),
    status: String(c.status || ''),
    model: String(c.major_model_version || ''),
    duration,
    length: lengthBucket(duration),
    voice: m.make_instrumental === true ? 'instrumental' : 'vocal',
    flags: [
      c.is_liked ? 'liked' : null,
      c.is_public ? 'public' : null,
      m.has_stem ? 'stems' : null,
      m.is_remix ? 'remix' : null,
    ].filter(Boolean),
    createdAt: Number.isNaN(created) ? 0 : created,
    plays: num(c.play_count) || 0,
    styleWeight: num(sliders.style_weight),
    weirdness: num(sliders.weirdness_constraint),
    creativity: num(sliders.aug_creativity),
    cover: safeImage(c.image_url),
    coverLarge: safeImage(c.image_large_url) || safeImage(c.image_url),
    hay: `${title}\n${style}\n${lyrics}\n${exclude}`.toLowerCase(),
  };
}

export const GROUPS = ['model', 'voice', 'length', 'status', 'flags', 'tags'];

/** A blank filter. One Set per group: OR inside a group, AND between groups. */
export const emptyFilter = () => ({
  q: '',
  model: new Set(),
  voice: new Set(),
  length: new Set(),
  status: new Set(),
  flags: new Set(),
  tags: new Set(),
});

export const activeCount = (f) => GROUPS.reduce((n, g) => n + f[g].size, 0) + (f.q.trim() ? 1 : 0);

const inGroup = (want, values) => {
  if (!want.size) return true;
  for (const v of values) if (want.has(v)) return true;
  return false;
};

export function matches(fact, f) {
  const q = f.q.trim().toLowerCase();
  if (q && !q.split(/\s+/).every((word) => fact.hay.includes(word))) return false;
  return inGroup(f.model, [fact.model])
    && inGroup(f.voice, [fact.voice])
    && inGroup(f.length, [fact.length])
    && inGroup(f.status, [fact.status])
    && inGroup(f.flags, fact.flags)
    && inGroup(f.tags, fact.tags);
}

const tally = (m, k) => { if (k) m.set(k, (m.get(k) || 0) + 1); };

/**
 * The choices worth offering for this workspace, with counts. A group whose every clip agrees is
 * left out: a button that cannot narrow anything is one more thing to read. Flags and tags are
 * kept with a single value, because "3 of 60 are liked" is a real choice with only one option.
 */
export function buildFacets(facts, { maxTags = 14 } = {}) {
  const c = {
    model: new Map(), voice: new Map(), length: new Map(), status: new Map(), flags: new Map(), tags: new Map(),
  };
  for (const x of facts) {
    tally(c.model, x.model);
    tally(c.voice, x.voice);
    tally(c.length, x.length);
    tally(c.status, x.status);
    for (const k of x.flags) tally(c.flags, k);
    for (const k of x.tags) tally(c.tags, k);
  }
  const byCount = (m) => [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  const out = {
    model: [...c.model].sort((a, b) => String(b[0]).localeCompare(String(a[0]), undefined, { numeric: true })),
    voice: byCount(c.voice),
    length: LENGTH_ORDER.filter((k) => c.length.has(k)).map((k) => [k, c.length.get(k)]),
    status: byCount(c.status),
    flags: byCount(c.flags).filter(([, n]) => n < facts.length),
    tags: byCount(c.tags).filter(([, n]) => n < facts.length).slice(0, maxTags),
  };
  for (const g of ['model', 'voice', 'length', 'status']) if (out[g].length < 2) out[g] = [];
  return out;
}

const byText = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

export const SORTS = {
  listed: () => 0,
  newest: (a, b) => b.createdAt - a.createdAt,
  oldest: (a, b) => a.createdAt - b.createdAt,
  title: (a, b) => byText(a.title, b.title),
  longest: (a, b) => b.duration - a.duration,
  shortest: (a, b) => a.duration - b.duration,
  plays: (a, b) => b.plays - a.plays,
};

/** Every comparator falls back to the listing's own order, so equal rows do not shuffle. */
export function sortFacts(facts, key) {
  const cmp = SORTS[key] || SORTS.listed;
  return facts.map((x, i) => [x, i]).sort((p, q) => cmp(p[0], q[0]) || p[1] - q[1]).map(([x]) => x);
}

/**
 * Suno answers every prompt with several takes under one title. Keeping one of each is the most
 * common pruning there is, and "the first finished one shown" is the rule because it follows the
 * order the user has just sorted into: sort by longest, press this, keep the longest of each.
 */
export function onePerTitle(facts) {
  const seen = new Set();
  const ids = [];
  for (const x of facts) {
    if (x.status !== 'complete') continue;
    const key = x.title.trim().toLowerCase() || x.id;
    if (seen.has(key)) continue;
    seen.add(key);
    ids.push(x.id);
  }
  return ids;
}

/**
 * Where a search hit, for a clip whose title does not show it. Returned as three pieces so the
 * renderer can wrap the middle in <mark> through textContent — this text comes off the network.
 *
 * @returns {{where:'style'|'lyrics'|'exclude', before:string, hit:string, after:string}|null}
 */
export function snippet(fact, q, before = 12, after = 48) {
  const word = q.trim().toLowerCase().split(/\s+/)[0];
  if (!word) return null;
  const flat = (s) => s.replace(/\s+/g, ' ');
  for (const [where, value] of [['style', fact.style], ['lyrics', fact.lyrics], ['exclude', fact.exclude]]) {
    const at = value.toLowerCase().indexOf(word);
    if (at < 0) continue;
    const from = Math.max(0, at - before);
    return {
      where,
      before: (from > 0 ? '…' : '') + flat(value.slice(from, at)),
      hit: value.slice(at, at + word.length),
      after: flat(value.slice(at + word.length, at + word.length + after)),
    };
  }
  return null;
}
