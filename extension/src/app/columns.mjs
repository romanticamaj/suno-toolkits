/**
 * The clip table's resizable columns: which ones, how narrow each may go, the width each starts
 * from once the user has resized anything, and the check that a stored row of widths is sane.
 *
 * Pure: no DOM, no storage. ui.mjs applies the widths and persists them through persistUi; this
 * file only decides what a valid width is, so a hand-edited or stale storage row can never put
 * the table into a shape no one chose.
 */

/** Keyed by the <th>'s class. Take (checkbox) and the cover are fixed and not listed. */
export const COLUMNS = {
  title: { min: 140, def: 280 },
  style: { min: 100, def: 200 },
  model: { min: 56, def: 64 },
  dur: { min: 56, def: 64 },
  status: { min: 90, def: 112 },
  file: { min: 140, def: 260 },
  result: { min: 100, def: 132 },
};

/** No column grows past this, auto-fit included: a 3,000px file name is not worth a 3,000px column. */
export const COLUMN_MAX = 800;

/** A width for that column, rounded and held between its minimum and COLUMN_MAX. */
export function clampColumn(key, px) {
  const c = COLUMNS[key];
  if (!c) return null;
  const n = Number(px);
  if (!Number.isFinite(n)) return c.def;
  return Math.round(Math.min(COLUMN_MAX, Math.max(c.min, n)));
}

/**
 * The stored widths, kept only where they are numbers in range for a known column. Anything else
 * (an unknown key, a string, a negative, a NaN, a width past the maximum) is dropped, not repaired:
 * a column the user never sized should fall back to its default, not to a guess.
 *
 * @returns {Record<string, number>}
 */
export function validColumnWidths(raw) {
  const out = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [key, v] of Object.entries(raw)) {
    const c = COLUMNS[key];
    if (!c || typeof v !== 'number' || !Number.isFinite(v)) continue;
    if (v < c.min || v > COLUMN_MAX) continue;
    out[key] = Math.round(v);
  }
  return out;
}
