/**
 * Filename planning — pure, environment-neutral.
 *
 * Extracted verbatim from skills/suno-download/scripts/download.mjs so the Node runner and the
 * Chrome extension can never drift into naming the same clip two different ways.
 */

export function sanitize(s) { return s.replace(/[\/\\:*?"<>|]/g, '_').replace(/[. ]+$/, ''); }

/**
 * `{workspace} - {title}_{a|b}`: the takes of one title are ordered by created_at, then id.
 *
 * NOT by `batch_index`. That field is transient — present in the listing right after a Create,
 * gone from the same endpoint a day later — so a name derived from it cannot be reproduced on a
 * re-run, and a re-run then silently swaps a/b under the existing files (it happened: 10 of 30
 * titles flipped). created_at + id are immutable, so this ordering is stable forever.
 * A title with more than two clips (a double submit) gets c, d, … so nothing is overwritten.
 *
 * `maxFileChars` caps the filename COMPONENT (without `.wav`). The Node runner knows the output
 * folder and passes `240 - OUT_DIR.length - 5` to reproduce its old Windows MAX_PATH rule; the
 * extension cannot see the download folder at all, so it uses the 180-char default.
 *
 * Returns `{ plan, warnings }` rather than printing: the caller decides where warnings go — and
 * each warning is a STRUCTURED token (`{ kind, ... }`), not a sentence. Core is the pure layer and
 * has no locale; a sentence built here would be English on the extension's 繁體中文 screen, and
 * the Node runner only ever counts these anyway. test/strings.test.mjs pins every kind to a
 * locale entry, so a kind added here without wording fails the suite rather than rendering blank.
 */
export function planFiles(clips, ws, { maxFileChars = 180 } = {}) {
  const byTitle = {};
  for (const c of clips) (byTitle[c.title || '(untitled)'] = byTitle[c.title || '(untitled)'] || []).push(c);
  for (const t in byTitle) {
    byTitle[t].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || '') || a.id.localeCompare(b.id));
  }
  const used = new Set();
  const plan = [];
  const warnings = [];
  let dropped = false;
  for (const c of clips) {
    const title = c.title || '(untitled)';
    const variant = String.fromCharCode(97 + byTitle[title].findIndex(x => x.id === c.id));
    let file = sanitize(`${ws} - ${title}_${variant}`);
    // Path-length ceiling: drop the workspace prefix rather than fail; the sidecar still records it.
    if (file.length > maxFileChars) { file = sanitize(`${title}_${variant}`); dropped = true; }
    while (used.has(file)) file += '_';
    used.add(file);
    plan.push({
      id: c.id, title, variant, file, status: c.status,
      duration: Number(c.metadata?.duration) || 0, clip: c,
    });
  }
  if (dropped) {
    warnings.push({ kind: 'prefix-dropped', maxFileChars });
  }
  return { plan, warnings };
}

// Round to whole seconds FIRST, then split. Doing it the other way lets 59.6s render as "2:60",
// because the minutes were taken from the unrounded value.
export function fmtDur(s) {
  if (!s) return '  ?:??';
  const t = Math.round(s);
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}
