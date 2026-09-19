// The app page's entry point. Task 1.1 put the running build's version on screen so a stale
// unpacked load is obvious at a glance; Task 2.3 adds the Doctor panel.
//
// This file is the only place that touches the DOM and the only place that reads the global
// `chrome` — doctor.mjs and suno-client.mjs both take it as a parameter, which is what keeps
// them runnable outside the extension.
import { SunoClient } from './suno-client.mjs';
import { PROBES, runDoctor } from './doctor.mjs';

document.getElementById('version').textContent = 'v' + chrome.runtime.getManifest().version;

// `?out=` picks where finished files go. 'opfs' is the E2E mode: it keeps every write inside the
// browser's own origin-private file system, so no test can touch the real Downloads folder. The
// default is the File System Access directory the user will pick in Task 3.2.
const outMode = new URL(location).searchParams.get('out') || 'fsa';

// One client for the page: connecting opens (or adopts) a suno.com tab, and doing that per probe
// run would leave a trail of tabs behind the user's back.
const client = new SunoClient({ chrome });

const table = document.getElementById('doctor-results');
const summary = document.getElementById('doctor-summary');
const runButton = document.getElementById('doctor-run');

/** Row elements by probe id, built once so a re-run updates in place instead of reflowing. */
const rows = new Map();
for (const [i, id] of PROBES.entries()) {
  const tr = document.createElement('tr');
  tr.dataset.probe = id;
  const cells = ['D' + (i + 1), '', ''].map((text, col) => {
    const td = document.createElement('td');
    td.textContent = text;
    if (col === 1) td.className = 'status';
    if (col === 2) td.className = 'detail';
    tr.append(td);
    return td;
  });
  rows.set(id, { status: cells[1], detail: cells[2] });
  table.append(tr);
}

// '–' for a probe that answered null: it was not checked, which is not the same as passing. Every
// detail goes in as textContent — some of it is a slice of a server response body, and a Doctor
// that renders that as HTML would be a diagnostic with an injection hole in it.
const render = ({ id, ok, detail }) => {
  const row = rows.get(id);
  if (!row) return;
  row.status.textContent = ok === null ? '–' : ok ? '✓' : '✗';
  row.detail.textContent = detail;
};

runButton.addEventListener('click', async () => {
  runButton.disabled = true;
  summary.textContent = '';
  for (const row of rows.values()) {
    row.status.textContent = '';
    row.detail.textContent = '';
  }
  try {
    const { allOk } = await runDoctor({ chrome, client, outMode, onProbe: render });
    summary.textContent = `allOk: ${allOk}`;
  } catch (e) {
    // runDoctor catches per probe, so reaching here means the panel itself broke. Say so rather
    // than leaving the button spinning forever with no summary.
    summary.textContent = `doctor crashed: ${(e && e.message) || e}`;
  } finally {
    runButton.disabled = false;
  }
});
