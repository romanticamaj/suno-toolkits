# `node_download_result.sample.json` — **synthetic**

This is not a recorded run. It was hand-built from `skills/suno-download/scripts/download.mjs`
v0.10.0 — `writeResult()`'s `const out = {…}` for the top level, and each `results.push()` for the
six clip rows (ok / skipped / `status=<s>` / `convert_wav HTTP <n>` / `truncated` / tripwire).
No real account data is in it: uuids are `00000000-…`, titles and workspace are invented, `outDir`
is `<dir>`.

When a real de-identified `_download_result.json` is available, overwrite this file with it — the
tests in `test/engine.test.mjs` (I-14) only read key sets, key order and types, so they must stay
green across the swap. If they do not, the shapes have drifted and that is the finding.
