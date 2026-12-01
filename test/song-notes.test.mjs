/**
 * Unit tests for extension/src/app/song-notes.mjs — the human-readable `<name>.txt` written beside
 * each exported take: what a producer keeps from it without opening the JSON.
 *
 * Run: npm test
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { songNotes } from '../extension/src/app/song-notes.mjs';
import * as strings from '../extension/src/app/strings.mjs';

const ZH = strings.pick('zh_TW');
const EN = strings.pick('en');

/** Shaped like a real listing row (fields as filters.mjs reads them off live data). */
const CLIP = {
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Night Air',
  created_at: '2026-09-01T12:00:00.000Z',
  major_model_version: 'v5',
  metadata: {
    duration: 131.44,
    tags: 'lo-fi city pop, female vocal, 92 bpm',
    negative_tags: 'metal, screaming',
    prompt: '[Verse]\nStreetlights hum\n[Chorus]\nNight air',
    gpt_description_prompt: 'a late-night city pop song',
    type: 'gen',
    make_instrumental: false,
    control_sliders: { style_weight: 0.65, weirdness_constraint: 0.3 },
  },
};
const AT = Date.UTC(2026, 11, 1, 5, 30);

test('the note carries what a producer keeps: style, excluded styles, sliders, model, lyrics, files', () => {
  const t = songNotes({ clip: CLIP, file: 'Lakeside Nocturne - Night Air_a', variant: 'a', S: ZH, exportedAt: AT, version: '1.0.1' });
  const lines = t.split('\n');
  assert.equal(lines[0], 'Night Air');
  assert.equal(lines[1], `由 ${ZH.appName} 1.0.1 匯出 · 2026-12-01 05:30 UTC`);
  for (const want of [
    'Take: a',
    `Clip ID: ${CLIP.id}`,
    `${ZH.view.details.created}: 2026-09-01 12:00 UTC`,
    `${ZH.view.columns.model}: v5`,
    `${ZH.notes.length}: 2:11`,
    `${ZH.notes.voice}: ${ZH.view.voice.vocal}`,
    `${ZH.view.details.styleWeight}: 65%`,
    `${ZH.view.details.weirdness}: 30%`,
    `== ${ZH.view.details.style} ==\nlo-fi city pop, female vocal, 92 bpm`,
    `== ${ZH.view.details.exclude} ==\nmetal, screaming`,
    `== ${ZH.notes.description} ==\na late-night city pop song`,
    `== ${ZH.view.details.lyrics} ==\n[Verse]\nStreetlights hum\n[Chorus]\nNight air`,
    `Lakeside Nocturne - Night Air_a.wav — ${ZH.notes.audio}`,
    `Lakeside Nocturne - Night Air_a.json — ${ZH.notes.metadata}`,
  ]) assert.ok(t.includes(want), `missing: ${want}\n---\n${t}`);
  assert.ok(t.endsWith('\n'));
});

test('a field Suno did not send is left out, never printed as undefined or an empty heading', () => {
  const bare = { id: 'x', title: '', metadata: {} };
  const t = songNotes({ clip: bare, file: 'WS - (untitled)_a', S: EN, exportedAt: AT });
  assert.equal(t.split('\n')[0], 'WS - (untitled)_a', 'no title: the file name stands in');
  assert.equal(/undefined|null|NaN/.test(t), false, t);
  for (const heading of [EN.view.details.style, EN.view.details.lyrics, EN.notes.description]) {
    assert.equal(t.includes(`== ${heading} ==`), false, heading);
  }
  assert.equal(t.includes(`${EN.view.details.styleWeight}:`), false);
  assert.ok(t.includes(`== ${EN.notes.files} ==`), 'the file list is always there');
});

test('the same take gives the same note anywhere — times are UTC, not the machine\'s zone', () => {
  const a = songNotes({ clip: CLIP, file: 'f', S: EN, exportedAt: AT });
  const b = songNotes({ clip: CLIP, file: 'f', S: EN, exportedAt: AT });
  assert.equal(a, b);
  assert.ok(a.includes('2026-09-01 12:00 UTC'));
});
