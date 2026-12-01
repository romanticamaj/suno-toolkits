// The human-readable note written beside each exported take (`<name>.txt`, owner 2026-12-01):
// what a producer wants to keep from the take, in words, without opening the JSON — the style
// prompt, the excluded styles, the sliders, the model, the lyrics, and which files belong to it.
//
// Pure: plain data in, a string out. The labels are the ones the app's own details panel uses,
// so the note and the screen never call the same thing two names. Every Suno field is optional
// (filters.mjs: Suno adds and drops metadata keys without notice); an absent one is left out
// rather than printed as "undefined".
import { clipFacts } from './filters.mjs';

const pad2 = (n) => String(n).padStart(2, '0');

/** `2026-09-01 12:00 UTC` — UTC on purpose: the same take must produce the same note anywhere. */
function utc(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())} `
    + `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())} UTC`;
}

const mmss = (s) => (s > 0 ? `${Math.floor(s / 60)}:${pad2(Math.round(s % 60))}` : '');
const pct = (v) => (v === null || v === undefined ? '' : `${Math.round(v * 100)}%`);

/**
 * @param {object} o
 * @param {object} o.clip          the clip exactly as Suno returned it (the same object as the .json)
 * @param {string} o.file          the planned file stem, without extension
 * @param {string} [o.variant]     a, b, c … as planFiles assigned it
 * @param {object} o.S             the locale table (strings.pick)
 * @param {number} o.exportedAt    ms since epoch
 * @param {string} [o.version]     this extension's version
 * @returns {string}
 */
export function songNotes({ clip, file, variant = '', S, exportedAt, version = '' }) {
  const f = clipFacts(clip);
  const m = (clip && clip.metadata) || {};
  const D = S.view.details;
  const N = S.notes;
  const lines = [];
  const field = (label, value) => { if (value !== '' && value !== null && value !== undefined) lines.push(`${label}: ${value}`); };
  const block = (title, body) => {
    const text = String(body || '').trim();
    if (!text) return;
    lines.push('', `== ${title} ==`, text);
  };

  lines.push(f.title || file);
  lines.push(N.byline(S.appName, version, utc(exportedAt)));
  lines.push('');

  field(N.take, variant);
  field(D.id, f.id);
  field(D.created, utc(f.createdAt));
  field(S.view.columns.model, f.model);
  field(N.length, mmss(f.duration));
  field(N.voice, S.view.voice[f.voice]);
  field(N.type, m.type ? String(m.type) : '');
  field(D.styleWeight, pct(f.styleWeight));
  field(D.weirdness, pct(f.weirdness));
  field(D.creativity, pct(f.creativity));

  block(D.style, f.style);
  block(D.exclude, f.exclude);
  block(N.description, m.gpt_description_prompt);
  block(D.lyrics, f.lyrics);

  lines.push('', `== ${N.files} ==`);
  lines.push(`${file}.wav — ${N.audio}`);
  lines.push(`${file}.json — ${N.metadata}`);
  return `${lines.join('\n')}\n`;
}
