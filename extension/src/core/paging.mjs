/**
 * Paged listing — pure, environment-neutral. The caller injects the page getter.
 *
 * A failed page must THROW, not end the listing. Returning a short list quietly used to read as
 * "that is all of them": the caller saw nothing pending, printed "all rendered", then "nothing to
 * download", and exited 0 having fetched nothing — a silent no-op reported as success.
 *
 * `fetchPage(pageNo)` resolves to the parsed response, or to `{ __error: <status> }`, or to a
 * falsy value when there was no response at all.
 */
export async function collectPages(fetchPage, { itemsOf, totalOf, maxPages }) {
  const seen = new Set(); const out = [];
  for (let pg = 1; pg <= maxPages; pg++) {
    const j = await fetchPage(pg);
    if (!j || j.__error) {
      throw new Error(`page ${pg} failed (${j ? 'HTTP ' + j.__error : 'no response'})` +
        `${out.length ? ` after ${out.length} item(s)` : ''} — stopping rather than treating a partial list as complete`);
    }
    const got = itemsOf(j) || [];
    let added = 0;
    for (const it of got) if (it && !seen.has(it.id)) { seen.add(it.id); out.push(it); added++; }
    if (!got.length || !added || out.length >= (totalOf(j) || 0)) break;
  }
  return out;
}
