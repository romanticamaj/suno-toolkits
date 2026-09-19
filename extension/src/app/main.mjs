// The app page's entry point, and the only file in the extension that touches a global.
//
// `document` and `chrome` are read here and nowhere else: ui.mjs takes the document through its
// factory, doctor.mjs and suno-client.mjs take `chrome` as a parameter. That is what keeps all
// three runnable outside the extension, which is where the silent failures in this project get
// caught — and it means this file has no logic of its own to get wrong. It is wiring.
import { SunoClient } from './suno-client.mjs';
import { PROBES, runDoctor } from './doctor.mjs';
import { createUi } from './ui.mjs';
import { en as strings } from './strings.mjs';
import * as outputDir from './output-dir.mjs';

// `?out=` picks where finished files go. 'opfs' is the E2E mode: it keeps every write inside the
// browser's own origin-private file system, so no test can touch the real Downloads folder. The
// default is the File System Access directory the user picks (§3.3).
const outMode = new URL(location).searchParams.get('out') || 'fsa';

// One client for the page: connecting opens (or adopts) a suno.com tab, and doing that per probe
// run — or per panel — would leave a trail of tabs behind the user's back.
const client = new SunoClient({ chrome });

const ui = createUi({
  document,
  strings,
  client,
  outMode,
  outputDir,
  version: chrome.runtime.getManifest().version,
  probes: PROBES,
  runDoctor: ({ onProbe }) => runDoctor({ chrome, client, outMode, onProbe }),
});

ui.init();
