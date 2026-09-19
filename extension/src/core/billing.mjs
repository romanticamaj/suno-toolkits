/**
 * Billing shape, WAV route, allowance guard and quota tripwire — pure, environment-neutral.
 *
 * Extracted from skills/suno-download/scripts/download.mjs (the `/api/billing/info/` block, the
 * legacy allowance guard and checkQuotaTripwire). This is the money surface: nothing here throws
 * or prints, it only decides, and every caller is expected to STOP on a refusal.
 *
 * Extension note (站長決策 §0): the extension has no `--force`. Wherever a `force` parameter
 * appears below it exists only so the Node runner can keep its existing flag; the extension's
 * call sites pass `false` unconditionally and the tripwire is therefore always armed.
 */

/**
 * Never GUESS this. A failed read used to leave accessible_features undefined, which looked
 * exactly like "no Studio access" — so the script silently picked the COUNTED legacy route and,
 * with download_usage also missing, skipped the allowance guard as well. A 60-clip batch would
 * have spent a whole Premier month without a word. Unreadable billing = stop.
 *
 * Both halves matter. An HTTP error is the obvious case; a 200 whose SHAPE has drifted is the
 * dangerous one, because a missing `accessible_features` looks exactly like "no Studio access"
 * (→ the counted legacy route) and a missing `download_usage` silently disables both the
 * allowance guard and the tripwire. Same consequence, so same refusal.
 *
 * Validate BOTH counters. With only `used` checked, a drifted `limit` made `remaining` NaN,
 * `todo.length > NaN` false — so the legacy allowance guard passed silently — and the summary
 * printed "NaN/NaN used".
 *
 * @returns {{ok:true, features:Set<string>, usage:object}|{ok:false, why:string}}
 */
export function billingShape(bill) {
  const shapeOk = bill && !bill.__error
    && Array.isArray(bill.accessible_features)
    && bill.download_usage
    && typeof bill.download_usage.current_period_downloads_used === 'number'
    && typeof bill.download_usage.current_period_downloads_limit === 'number';
  if (!shapeOk) {
    const why = !bill ? 'no response'
      : bill.__error ? `HTTP ${bill.__error}`
      : `unexpected shape (accessible_features=${typeof bill.accessible_features}, download_usage=${typeof bill.download_usage})`;
    return { ok: false, why };
  }
  return {
    ok: true,
    features: new Set(bill.accessible_features.map(f => f && f.name)),
    usage: bill.download_usage,
  };
}

/**
 * Suno caps downloads per plan since 2026-09-03; the Studio endpoint is stated as unlimited for
 * Premier and measured not to touch download_usage, so it is the default whenever the account has
 * Studio access. An explicit legacy flag always wins.
 *
 * @returns {'studio'|'legacy'}
 */
export function decideWavRoute({ legacyFlag, features }) {
  if (legacyFlag) return 'legacy';
  return features && features.has('studio') ? 'studio' : 'legacy';
}

/**
 * The legacy route is counted server-side (measured 2026-09-09: 2 clips → downloads_used 0→2); a
 * batch larger than the remaining allowance is refused there unless forced. The Studio route is
 * stated unlimited and measured uncounted, so it only informs.
 *
 * Deliberately NOT adding `additional_download_remaining` here. Investigated 2026-09-16: it sat
 * at 7 while `current_period_downloads_used` went 0 → 2 → 3, so it is not the bucket being drawn
 * down; `current_period_download_top_ups_purchased` was 0, so it is not purchased top-ups either;
 * and no loaded frontend chunk references the field at all. Whether those 7 become usable once
 * the period limit is exhausted is unknown without exhausting it. Counting them would let 7 too
 * many through if the answer is no; leaving them out only makes the guard ask for --force
 * slightly early. Fail safe.
 *
 * `force` is the Node runner's `--force`; the extension always passes false.
 *
 * @returns {{ok:true}|{ok:false, remaining:number}}
 */
export function quotaGuard({ todoCount, usage, route, force }) {
  if (route !== 'legacy' || !usage) return { ok: true };
  const remaining = usage.current_period_downloads_limit - usage.current_period_downloads_used;
  if (todoCount > remaining && !force) return { ok: false, remaining };
  return { ok: true };
}

/**
 * The Studio route is uncounted TODAY. That is a measurement, not a promise: Suno closed the
 * legacy route's counting gap within five days of the caps starting. If the same happens to this
 * route mid-batch, learning it from the closing summary means the month is already gone — 60 clips
 * is a whole Premier period. So re-read the allowance right after the first files land, and stop
 * the moment it moves. Blast radius becomes the transfers already in flight instead of 60.
 *
 * `now` is null when the re-read failed: a transient read failure is NOT evidence of charging, so
 * it must not trip the batch either way.
 *
 * @returns {{tripped:false}|{tripped:true, spent:number}}
 */
export function tripwire({ before, now }) {
  if (!before || !now) return { tripped: false };
  const spent = now.current_period_downloads_used - before.current_period_downloads_used;
  if (!(spent > 0)) return { tripped: false };
  return { tripped: true, spent };
}
