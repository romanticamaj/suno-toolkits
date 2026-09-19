/**
 * Selection helpers — pure, environment-neutral.
 *
 * Extracted from skills/suno-download/scripts/download.mjs. The error branches return a result
 * object instead of printing and throwing, so the extension can render the same candidate list
 * in its UI that the CLI prints to stderr.
 */

/**
 * `--only` filter. A selector matches a clip by EXACT id or by case-insensitive title substring.
 *
 * The id comparison is against the lower-cased selector, so an upper-cased id does not match —
 * that is the long-standing behaviour and callers (and the sidecars) depend on it.
 *
 * DIVERGENCE FROM download.mjs — the third one, alongside the thrown paging error and the
 * returned-instead-of-printed workspace errors: an EMPTY list returns the SAME array, i.e. every
 * clip. The CLI's copy guards with `if (!only) return clips`, so `[]` falls through to the filter
 * and yields NOTHING. Returning the original array is what the plan's interface specifies
 * ("only 為 null/[] 時回傳原陣列") and it is kept on purpose: `applyOnly(clips, [])` and
 * `applyOnly(clips, null)` are both the "no filter requested" case.
 *
 * `[]` is reachable on the CLI side. `ONLY` is parsed only when the raw flag value is truthy,
 * then `split(',').map(trim).filter(Boolean)` — so `--only ""` yields `null`, while `--only ","`
 * yields `[]`, which the CLI turns into its `nothing matched --only` exit.
 *
 * So: THE CALLER OWNS THE "at least one selected" RULE; applyOnly does not.
 *   - Task 0.3, when download.mjs starts importing this: keep the CLI's outcome for `[]` (exit
 *     with `nothing matched --only`) by checking the selector list before calling in here.
 *   - Task 4.1, in the extension UI: with zero rows ticked the start button must be disabled —
 *     never hand `[]` to this function, or the whole workspace starts downloading.
 */
export function applyOnly(clips, only) {
  if (!only || !only.length) return clips;
  const ol = only.map(s => s.toLowerCase());
  return clips.filter(c => ol.some(s => c.id === s || (c.title || '').toLowerCase().includes(s)));
}

/**
 * Resolve a workspace name typed by the user against the full listing.
 *
 * Tiers: exact unique name wins outright; several exact matches are unresolvable (this code
 * cannot tell them apart, so it refuses rather than guessing); otherwise a case-insensitive
 * substring match, which must be unique.
 *
 * → `{ hit }` on success, or `{ error: 'duplicate'|'none'|'ambiguous', candidates }` — the
 * candidates are what the caller should show the user to narrow the query.
 */
export function matchWorkspace(all, q) {
  const exact = all.filter(p => p.name === q);
  if (exact.length === 1) return { hit: exact[0] };
  if (exact.length > 1) return { error: 'duplicate', candidates: exact };
  const ql = String(q).toLowerCase();
  const hits = all.filter(p => (p.name || '').toLowerCase().includes(ql));
  if (hits.length === 1) return { hit: hits[0] };
  if (!hits.length) return { error: 'none', candidates: [] };
  return { error: 'ambiguous', candidates: hits };
}
