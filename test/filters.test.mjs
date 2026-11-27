import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clipFacts, emptyFilter, matches, buildFacets, sortFacts, onePerTitle, snippet, safeImage,
  nthPerTitle, maxTakesPerTitle, reactionOf,
  activeCount, WAV_BYTES_PER_SECOND,
} from '../extension/src/app/filters.mjs';

const clip = (id, o = {}) => ({
  id,
  title: o.title ?? `t${id}`,
  status: o.status ?? 'complete',
  major_model_version: o.model ?? 'v6',
  display_tags: o.tags ?? 'jazz, ambient',
  created_at: o.at ?? '2026-10-01T00:00:00Z',
  play_count: o.plays ?? 0,
  is_liked: o.liked ?? false,
  image_url: o.image,
  metadata: {
    duration: o.dur ?? 190,
    tags: o.style ?? 'slow jazz',
    prompt: o.lyrics ?? '',
    negative_tags: o.neg ?? 'metal',
    make_instrumental: o.inst ?? false,
    control_sliders: o.sliders,
  },
});

test('clipFacts survives a clip with no metadata at all', () => {
  const f = clipFacts({ id: 'x' });
  assert.equal(f.duration, 0);
  assert.deepEqual(f.tags, []);
  assert.equal(f.styleWeight, null);
  assert.equal(f.createdAt, 0);
});

test('sliders keep null apart from zero: 0 is a setting, a missing key is not', () => {
  const f = clipFacts(clip('a', { sliders: { style_weight: 0, aug_creativity: 1 } }));
  assert.equal(f.styleWeight, 0);
  assert.equal(f.creativity, 1);
  assert.equal(f.weirdness, null);
});

test('safeImage only lets Suno https hosts through', () => {
  assert.equal(safeImage('https://cdn2.suno.ai/image_1.jpeg'), 'https://cdn2.suno.ai/image_1.jpeg');
  assert.equal(safeImage('http://cdn2.suno.ai/a.jpg'), null);
  assert.equal(safeImage('https://suno.ai.evil.example/a.jpg'), null);
  assert.equal(safeImage('https://notsuno.ai/a.jpg'), null);
  assert.equal(safeImage('javascript:alert(1)'), null);
  assert.equal(safeImage(undefined), null);
});

test('search needs every word, and reaches style, lyrics and excluded styles', () => {
  const f = clipFacts(clip('a', { title: 'Moon', style: 'French chanson', lyrics: '[Verse] 月亮 rises', neg: 'heavy metal' }));
  const q = (s) => matches(f, { ...emptyFilter(), q: s });
  assert.ok(q('moon chanson'));
  assert.ok(q('月亮'));
  assert.ok(q('HEAVY'));
  assert.ok(!q('moon opera'));
  assert.ok(q('   '));
});

test('OR inside a group, AND between groups', () => {
  const a = clipFacts(clip('a', { model: 'v6', dur: 100 }));
  const b = clipFacts(clip('b', { model: 'v5.5', dur: 100 }));
  const c = clipFacts(clip('c', { model: 'v5.5', dur: 200 }));
  const f = emptyFilter();
  f.model = new Set(['v6', 'v5.5']);
  f.length = new Set(['short']);
  assert.deepEqual([a, b, c].filter((x) => matches(x, f)).map((x) => x.id), ['a', 'b']);
});

test('length buckets are cut at 2, 3 and 4 minutes', () => {
  assert.deepEqual([119, 120, 180, 240].map((s) => clipFacts(clip('a', { dur: s })).length),
    ['short', 'mid', 'long', 'xlong']);
});

test('buildFacets drops groups that cannot narrow anything, keeps a rare flag', () => {
  const facts = [clip('a', { liked: true }), clip('b')].map(clipFacts);
  const f = buildFacets(facts);
  assert.deepEqual(f.model, []);
  assert.deepEqual(f.flags, [], 'liked is a reaction now, not a flag');
  assert.deepEqual(f.reaction, [['liked', 1]]);
  assert.deepEqual(f.tags, [], 'a tag on every clip narrows nothing');
});

test('buildFacets sorts models newest first, numerically', () => {
  const facts = ['v5.5', 'v10', 'v6'].map((m, i) => clipFacts(clip(String(i), { model: m })));
  assert.deepEqual(buildFacets(facts).model.map(([k]) => k), ['v10', 'v6', 'v5.5']);
});

test('sort is stable and never mutates the listing', () => {
  const facts = [clip('a', { dur: 100 }), clip('b', { dur: 200 }), clip('c', { dur: 100 })].map(clipFacts);
  assert.deepEqual(sortFacts(facts, 'shortest').map((x) => x.id), ['a', 'c', 'b']);
  assert.deepEqual(sortFacts(facts, 'no-such-sort').map((x) => x.id), ['a', 'b', 'c']);
  assert.deepEqual(facts.map((x) => x.id), ['a', 'b', 'c']);
});

test('onePerTitle follows the order given and ignores unfinished takes', () => {
  const facts = [
    clip('a', { title: 'Song', status: 'streaming' }),
    clip('b', { title: 'song ' }),
    clip('c', { title: 'Song' }),
    { ...clip('d'), title: '' },
    { ...clip('e'), title: '' },
  ].map(clipFacts);
  assert.deepEqual(onePerTitle(facts), ['b', 'd', 'e']);
});

test('reactionOf: liked from is_liked or reaction L, disliked from reaction D, else null', () => {
  assert.equal(reactionOf({ is_liked: true }), 'liked');
  assert.equal(reactionOf({ is_liked: false, reaction: { reaction_type: 'L', play_count: 3 } }), 'liked');
  assert.equal(reactionOf({ reaction: { reaction_type: 'D' } }), 'disliked');
  assert.equal(reactionOf({ reaction: { play_count: 2, skip_count: 0, flagged: false } }), null);
  assert.equal(reactionOf({ reaction: null }), null);
  assert.equal(reactionOf({}), null);
  assert.equal(reactionOf(null), null);
});

test('the reaction facet filters, and lists liked before disliked', () => {
  const facts = [
    clip('a', { liked: true }),
    { ...clip('b'), reaction: { reaction_type: 'D' } },
    { ...clip('c'), reaction: { reaction_type: 'D' } },
    clip('d'),
  ].map(clipFacts);
  assert.deepEqual(facts.map((f) => f.reaction), ['liked', 'disliked', 'disliked', null]);
  assert.deepEqual(buildFacets(facts).reaction, [['liked', 1], ['disliked', 2]]);
  const f = { ...emptyFilter(), reaction: new Set(['disliked']) };
  assert.deepEqual(facts.filter((x) => matches(x, f)).map((x) => x.id), ['b', 'c']);
});

test('nthPerTitle steps through the takes of each title, then all of them', () => {
  const facts = [
    clip('a1', { title: 'A' }),
    clip('b1', { title: 'B' }),
    clip('a2', { title: 'a ' }),
    clip('a3', { title: 'A', status: 'streaming' }),
    clip('a4', { title: 'A' }),
    clip('c1', { title: 'C' }),
    clip('b2', { title: 'B' }),
  ].map(clipFacts);
  assert.equal(maxTakesPerTitle(facts), 3, 'A has three finished takes; the streaming one does not count');
  assert.deepEqual(nthPerTitle(facts, 1), ['a1', 'b1', 'c1']);
  assert.deepEqual(nthPerTitle(facts, 1), onePerTitle(facts), 'step 1 is the old One per title');
  assert.deepEqual(nthPerTitle(facts, 2), ['a2', 'b2', 'c1'], 'C has one take, so it keeps it');
  assert.deepEqual(nthPerTitle(facts, 3), ['a4', 'b2', 'c1']);
  assert.deepEqual(nthPerTitle(facts, 0), ['a1', 'a2', 'a4', 'b1', 'b2', 'c1'], '0 = every finished take');
  assert.equal(maxTakesPerTitle([]), 0);
});

test('snippet says where the hit is and keeps the original casing', () => {
  const f = clipFacts(clip('a', { title: 'x', style: 'pop', lyrics: 'first line\nsecond Moon line' }));
  const s = snippet(f, 'moon');
  assert.equal(s.where, 'lyrics');
  assert.equal(s.hit, 'Moon');
  assert.match(s.before, /second $/);
  assert.equal(snippet(f, 'zzz'), null);
  assert.equal(snippet(f, ' '), null);
});

test('activeCount counts the search box as one', () => {
  const f = emptyFilter();
  assert.equal(activeCount(f), 0);
  f.q = 'x';
  f.tags = new Set(['a', 'b']);
  assert.equal(activeCount(f), 3);
});

test('the size estimate matches a real export (178.6 s measured at 34,343,472 bytes)', () => {
  const est = 178.6 * WAV_BYTES_PER_SECOND;
  assert.ok(Math.abs(est - 34343472) / 34343472 < 0.01);
});
