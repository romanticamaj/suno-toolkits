/**
 * Doctor: seven probes, run in order, that answer on a real Suno session the questions the plan
 * could only leave open.
 *
 * Why this exists rather than "just try a download and see": the failures this project cares about
 * are the ones that look like success. A suno.com CSP that blocks the ISOLATED world's fetch
 * (§3.2 D2/D3), a workspace list that comes back 401 because the session quietly ended, an
 * S3 host permission dropped from the manifest — each of those surfaces mid-job as a stalled
 * progress bar. D3 in particular IS the CSP answer: a `__error: 0` with a network-layer message in
 * `body` is what a CSP block looks like from in here, so that detail is shown verbatim (minus the
 * token, which never appears in it) and the user is asked to report it.
 *
 * 站長決策 §0 principle 3 is enforced here by construction: D2 proves a token exists by reporting
 * its length and first six characters. Nothing logs it, nothing stores it, and the full string is
 * never put in the DOM.
 *
 * Every dependency is injected — `chrome`, the `client`, the output mode — so the probes stay
 * testable and so nothing in this file reaches for a global that only exists inside the extension.
 */
import { billingShape, decideWavRoute } from '../core/billing.mjs';
import { opfsDir, restoreFsaDir } from './output-dir.mjs';
// The probe details are user-facing sentences, so they live in the locale table with every other
// visible word. English is the DEFAULT rather than the only option: runDoctor is called straight
// from a test in one place and from the UI (which passes the language the user picked) in another,
// and neither should have to know about the other's locale handling.
import { en } from './strings.mjs';

export const PROBES = ['suno-tab', 'token', 'billing', 'workspaces', 'output-dir', 's3-permission', 'wav-host'];

/** `{__error, body}` rendered for a human: status plus a slice of the body, never the whole page. */
const httpDetail = (res) => `HTTP ${res.__error} ${String(res.body ?? '').slice(0, 80)}`.trim();

const message = (e) => (e && e.message) || String(e);

/**
 * Run D1–D7 in order, reporting each result as it lands so a slow probe cannot leave the panel
 * blank. Deliberately does NOT close the client: the app keeps using the same bridge afterwards,
 * and a Doctor that tore down the connection it just verified would be its own bug.
 *
 * @param {object} deps
 * @param {object} deps.chrome              the extension API object (injected for testability)
 * @param {import('./suno-client.mjs').SunoClient} deps.client
 * @param {string} deps.outMode             app.html's `?out=`: 'opfs' or the FSA folder (§3.3)
 * @param {(r: {id: string, ok: boolean|null, detail: string}) => void} [deps.onProbe]
 * @param {object} [deps.strings]          a locale table from ./strings.mjs; defaults to English.
 *   Only the sentences are translated — `HTTP 401`, `route=studio` and the S3 origin stay in the
 *   machine's own words, because those are what gets pasted into a bug report.
 * @param {{opfsDir: Function, restoreFsaDir: Function}} [deps.outputDir] injected like everything
 *   else here, so D5 can be exercised without a real directory handle
 * @returns {Promise<{results: Array<{id: string, ok: boolean|null, detail: string}>, allOk: boolean}>}
 *   `allOk` ignores probes that answered `null` — an unanswered question is not a failure.
 */
export async function runDoctor({ chrome, client, outMode, onProbe = () => {}, strings: S = en, outputDir = { opfsDir, restoreFsaDir } }) {
  const results = [];
  const emit = (id, ok, detail) => {
    const r = { id, ok, detail };
    results.push(r);
    onProbe(r);
    return r;
  };

  // D1 — the bridge. Everything from D2 to D4 rides on this one port, so when it is down the
  // later probes are marked skipped rather than each opening their own tab: three more failed
  // connects would tell the user nothing new and could open three more tabs behind their back.
  let bridgeOk = false;
  try {
    await client.connect();
    bridgeOk = true;
    // The version the CONTENT SCRIPT answered with, not the manifest's. Before this the two were
    // the same string by construction, which made the one failure D1 is best placed to catch
    // invisible: a suno.com tab left open across an extension update keeps serving the previous
    // build's bridge, and every symptom of that reads as "Suno changed something".
    const installed = chrome.runtime.getManifest().version;
    const bridge = client.bridgeVersion;
    const stale = bridge && bridge !== installed ? ` (${S.doctor.detail.staleBridge})` : '';
    // No tab id means the bridge that answered was in a tab of ours, closed again on finding
    // nobody signed in. D1's question was whether a bridge answers; D2 reports the rest.
    const tab = client.tabId === null ? '' : `tab ${client.tabId}, `;
    emit('suno-tab', true, `${tab}bridge v${bridge || installed}${stale}`);
  } catch (e) {
    const detail = e && e.code === 'no-tab' ? S.doctor.detail.noTab
      : e && e.code === 'no-bridge' ? S.doctor.detail.noBridge
      : message(e);
    emit('suno-tab', false, detail);
  }

  if (!bridgeOk) {
    for (const id of ['token', 'billing', 'workspaces']) emit(id, false, S.doctor.detail.skipped);
  } else {
    // D2 — a token exists. Length and a six-character prefix are enough to tell "the page had one"
    // from "the page had something odd", and are not enough to use.
    try {
      const token = await client.token();
      emit('token', true, `${token.length} chars, ${token.slice(0, 6)}…`);
    } catch (e) {
      emit('token', false, e && e.code === 'not-logged-in' ? S.doctor.detail.notLoggedIn : message(e));
    }

    // D3 — billing, which is simultaneously the money read and the proof that a studio-api call
    // issued from the ISOLATED world actually reaches the network.
    try {
      const bill = await client.api('/api/billing/info/');
      if (bill && bill.__error !== undefined) {
        emit('billing', false, httpDetail(bill));
      } else {
        const shape = billingShape(bill);
        if (!shape.ok) emit('billing', false, shape.why);
        else {
          const u = shape.usage;
          emit('billing', true,
            // §0 principle 2: no legacy/force override exists in the extension, so the flag is
            // hard-wired false and the route shown is the one the account's features imply.
            `route=${decideWavRoute({ legacyFlag: false, features: shape.features })}, downloads `
            + `${u.current_period_downloads_used}/${u.current_period_downloads_limit}`);
        }
      }
    } catch (e) {
      emit('billing', false, message(e));
    }

    // D4 — the workspace list, the first paged read the app makes. It fails differently from
    // billing when a token is scoped oddly, which is why it is its own probe.
    try {
      const res = await client.api('/api/project/me?page=1&sort=created_at&show_trashed=false');
      if (res && res.__error !== undefined) emit('workspaces', false, httpDetail(res));
      else if (!res || !Array.isArray(res.projects)) emit('workspaces', false, `unexpected shape (projects=${typeof (res || {}).projects})`);
      else emit('workspaces', true, `${res.projects.length} workspace(s) on page 1, total ${res.num_total_results}`);
    } catch (e) {
      emit('workspaces', false, message(e));
    }
  }

  // D5 — somewhere to put the files, checked before a job rather than after the first clip has
  // already been fetched. The FSA branch has three distinct answers and they are not
  // interchangeable: "no folder yet" needs a picker, "needs re-grant" needs one click and must not
  // send the user back through the picker, and a grant that holds needs neither. §3.3 does not
  // assume the grant survives a restart on a chrome-extension:// origin, so this probe asks every
  // time instead of trusting what was stored.
  try {
    if (outMode === 'opfs') {
      await outputDir.opfsDir();
      emit('output-dir', true, S.doctor.detail.outDirOpfs);
    } else {
      const dir = await outputDir.restoreFsaDir();
      if (!dir) emit('output-dir', false, S.doctor.detail.outDirNone);
      else if (dir.needsGesture) emit('output-dir', false, `${dir.name}: ${S.doctor.detail.outDirRegrant}`);
      else emit('output-dir', true, `${dir.name} (${S.doctor.detail.outDirGranted})`);
    }
  } catch (e) {
    emit('output-dir', false, message(e));
  }

  // D6 — the WAV host permission, read back from the manifest rather than hard-coded, both so this
  // file names no URL (the zero-remote-code guard) and so renaming the host in the manifest cannot
  // leave a probe checking an origin the extension no longer uses.
  const s3Origin = (chrome.runtime.getManifest().host_permissions || []).find(o => o.includes('s3'));
  if (!s3Origin) {
    emit('s3-permission', false, S.doctor.detail.noS3Origin);
  } else {
    try {
      const granted = await chrome.permissions.contains({ origins: [s3Origin] });
      emit('s3-permission', !!granted, granted ? s3Origin : `${s3Origin} — ${S.doctor.detail.s3Denied}`);
    } catch (e) {
      emit('s3-permission', false, message(e));
    }
  }

  // D7 — which host actually served the bytes (§6). Only a real download can answer it, so it
  // reports `null`: shown as "–", and excluded from allOk.
  emit('wav-host', null, S.doctor.detail.wavHostPending);

  const judged = results.filter(r => r.ok !== null);
  return { results, allOk: judged.length > 0 && judged.every(r => r.ok === true) };
}
