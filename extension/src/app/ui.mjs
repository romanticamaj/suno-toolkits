/**
 * The app page's renderer: everything that reads or writes the DOM lives here, and nothing else
 * does — main.mjs is wiring only.
 *
 * DOM ACCESS CONTRACT (Global Constraints, pick-one): `document` is INJECTED through the factory
 * below. This module never touches a global `document`, `window`, `location` or `chrome`; the
 * three things it needs from the extension (the manifest version, a way to open suno.com, the
 * Doctor runner) are handed in as values by main.mjs. That is what keeps main.mjs the single file
 * with a global dependency, and it is what would let a future test drive this file over a fake
 * document without a browser.
 *
 * Two further rules it keeps, both of them guarded by the E2E and the review checklist:
 *   - Every visible word comes from the injected locale table, read through the single binding
 *     `S`. No literal prose in this file, and test/strings.test.mjs resolves every lookup below
 *     against the table, so a typo in one is a failed test rather than a blank label on screen.
 *   - Every piece of runtime content goes in through `textContent`. Titles and workspace names
 *     come off the network, and a renderer that put them in with innerHTML would be an injection
 *     hole in a page that holds a Clerk session.
 *
 * `S` is a `let`, not a parameter: the language switch in the header rebinds it and repaints the
 * page in place. That is why nothing in here captures a *string* for later — the deferred pieces
 * of text (every note, every caught-error sentence) are stored as thunks that re-read `S` when
 * they run, so a message already on screen changes language along with the rest of it.
 *
 * 站長決策 §0 principle 2: there is no control here that can flip the route to legacy or skip the
 * allowance guard. The route is *displayed*, computed with `legacyFlag: false` as a literal, the
 * same way engine.mjs computes the one it acts on.
 */
import {
  applyOnly, collectPages, matchWorkspace, planFiles, fmtDur,
  billingShape, decideWavRoute, newJob, summary,
} from '../core/download-core.mjs';

/** planFiles' ceiling for the extension: it cannot see the output folder's path. See core/naming.mjs. */
const MAX_FILE_CHARS = 180;
const WS_MAX_PAGES = 20;
const CLIP_MAX_PAGES = 60;

/**
 * engine.mjs builds this sentence when quotaGuard refuses a batch, and it is the ONLY place the
 * numbers survive — the job records the message, not the shortfall. Matching it here is a
 * deliberate coupling to that one string (engine.mjs, phase 'preparing'); when it does not match,
 * the fatal is shown verbatim instead, so the coupling can only ever cost a nicer sentence.
 */
const QUOTA_RE = /^(\d+) download\(s\) left this period, (\d+) needed/;

/**
 * engine.mjs's STOP_REASONS, mapped to the locale key that tells the user what to do about each.
 *
 * These two `job.fatal` values are TOKENS, not sentences: the engine sets them exactly so the
 * renderer can translate them, because neither is a failure the user caused or can debug — both
 * mean "nothing is lost, reconnect and press Resume". The coupling to those two literals is
 * pinned from the other side in test/engine.test.mjs, so a reason added there and not here is a
 * failed test rather than English prose on a 繁體中文 screen.
 *
 * Thunks rather than strings, like every other deferred piece of text in this file: the language
 * switch rebinds `S` and repaints in place, and a sentence captured at map-definition time would
 * be the one message on screen that refused to change language.
 */
const STOP_TEXT = {
  'suno tab lost': (S) => S.run.lostTabSummary,
  'not signed in': (S) => S.run.signedOutSummary,
};

const msgOf = (e) => String((e && e.message) || e);

/**
 * core/naming.mjs's structured warnings, in words. Core has no locale and must not grow one, so
 * it returns `{ kind, ... }` and the sentence is chosen here. test/strings.test.mjs pins every
 * kind naming.mjs can return to a locale entry, so a new kind fails the suite rather than
 * rendering an empty bullet on the clips panel.
 */
const WARNING_TEXT = {
  'prefix-dropped': (w, S) => S.clips.warnPrefixDropped(w.maxFileChars),
};

/**
 * The engine's per-clip error sentences, matched to a sentence the user can act on.
 *
 * These patterns are a deliberate coupling to wording in three files - engine.mjs
 * (`convert_wav HTTP <n>`, `status=<s>`), core/wav.mjs (`... truncated?`, `a different take is
 * under this name`) and core/job.mjs (the tripwire's `not attempted` line). The coupling is safe
 * in one direction only, and that is the direction it is built for: when a sentence drifts the
 * match stops firing and the MACHINE's own words are shown instead. That is a worse message,
 * never a wrong one - which is why the fallthrough at the bottom of `describeError` is verbatim
 * rather than a generic "something went wrong".
 *
 * 401 and 403 on the WAV conversion are entitlement, not session: the client has already retried
 * a 401 with a fresh Clerk token by the time the engine records one (suno-client.mjs apiRetry),
 * so what is left is an account that may not export WAV. Telling that user to sign in again would
 * send them round a loop that cannot end.
 */
const ERROR_TEXT = [
  [/truncated\?$/, (S) => S.errors.truncated],
  [/a different take is under this name$/, (S) => S.errors.differentTake],
  [/^convert_wav HTTP (401|403)$/, (S) => S.errors.wavNeedsPaid],
  [/^status=/, (S) => S.errors.stillRendering],
  [/^not attempted — quota tripwire$/, (S) => S.errors.tripwire],
  // engine.mjs's worker, where `out.writeStream` throws: the sentence is that prefix followed by
  // `: <name>`, so the anchor is what keeps this from relabelling any other error that happens to
  // quote the phrase.
  [/^filename rejected by filesystem: /, (S) => S.errors.filenameRejected],
  [/^not attempted$/, (S) => S.errors.notAttempted],
];

/**
 * @param {string|null} error the engine's own sentence
 * @param {object} S the live locale table
 * @returns {string} what to SHOW. The caller keeps `error` on a `title` so the report survives.
 */
export function describeError(error, S) {
  const raw = String(error == null ? '' : error);
  if (!raw) return '';
  for (const [re, text] of ERROR_TEXT) if (re.test(raw)) return text(S);
  return raw;
}

/**
 * @param {object} deps
 * @param {Document} deps.document
 * @param {object} deps.strings                 the ./strings.mjs module: `pick`, `defaultLang`, `LANGS`
 * @param {string} deps.uiLanguage              chrome.i18n.getUILanguage(), the first-run default
 * @param {import('./suno-client.mjs').SunoClient} deps.client
 * @param {string} deps.outMode                 app.html's `?out=`: 'opfs' or 'fsa'
 * @param {object} deps.outputDir               ./output-dir.mjs (injected so it can be faked)
 * @param {string} deps.version                 the running build, from the manifest
 * @param {string[]} deps.probes                doctor.mjs PROBES, in order
 * @param {(o: {onProbe: Function}) => Promise<{allOk: boolean}>} deps.runDoctor
 * @param {{run: Function}} deps.engine         ./engine.mjs (injected so a test can fake a run)
 * @param {object} deps.store                   ./store.mjs, already bound to `chrome` by main.mjs
 * @param {{fetchWav: Function, sleep: Function, now: Function, newJobId: Function}} deps.runtime
 * @returns {{init: () => Promise<void>}}
 */
export function createUi({
  document, strings, uiLanguage, client, outMode, outputDir, version, probes, runDoctor,
  engine, store, runtime,
}) {
  /** The live locale table. Rebound by the language switch; see the note at the top of the file. */
  let S = strings.en;

  /** The three answers to "what should this look like". Dark is the default — see app.css. */
  const THEMES = ['dark', 'light', 'system'];

  const $ = (sel) => document.querySelector(sel);
  const set = (el, text) => { if (el) el.textContent = text; };
  const show = (el, on) => { if (el) el.hidden = !on; };

  // ── the whole of the page's state.
  const state = {
    lang: 'en',
    theme: 'dark',
    signedIn: false,
    // A session re-check is in flight. Kept in state rather than in a closure because the button's
    // own label changes with it, and paintLabels is what a language switch re-runs.
    rechecking: false,
    workspaces: [],
    // What is on the shelf right now, which the search box narrows. Kept so a language switch can
    // re-render the list the user is actually looking at rather than resetting their search.
    wsList: [],
    ws: null,
    clips: [],
    plan: [],
    // planFiles' structured warnings for the workspace on screen. Kept for the same reason as
    // wsList and outcome: a language switch has to repaint a warning already on the panel, and
    // it cannot be recomputed without re-listing the workspace.
    warnings: [],
    picked: new Set(),
    out: null,
    rows: new Map(),      // clip id → { tr, cb, dot, text }
    running: false,
    job: null,
    // The finished run's report, kept for the same reason as wsList: a report already on screen
    // has to change language too, and it cannot be recomputed from anything else.
    outcome: null,
    // The half-finished job from a previous session, if there is one worth offering back.
    resume: null,
    // The takes the finished run did not save, for the one button on the closing report.
    retryIds: [],
    // The billing read, kept rather than only painted, so a repaint does not have to spend a
    // second API call to put the same two numbers back on the screen.
    route: null,
    usage: null,
    controller: null,
    // The last verdict painted into each row, so a repaint touches only the cells that moved.
    // Repainting the whole table on every engine event makes a 60-clip list flicker for minutes.
    painted: new Map(),
  };

  // ───────────────────────────────────────────────────────────────── chrome (the static labels)

  function paintLabels() {
    set($('#app-name'), S.appName);
    set($('#version'), S.version(version));
    set($('#route .k'), S.routeLabel);
    set($('#allowance .k'), S.allowanceLabel);
    paintBilling();

    set($('#signin h2'), S.signIn.title);
    set($('#signin .body'), S.signIn.body);
    set($('#open-suno'), S.signIn.open);
    set($('#signin-recheck'), state.rechecking ? S.signIn.checking : S.signIn.recheck);

    set($('#ws-title'), S.workspaces.title);
    $('#ws-search').placeholder = S.workspaces.searchHint;
    $('#ws-search').setAttribute('aria-label', S.workspaces.search);

    set($('#clips-title'), S.clips.title);
    set($('#sel-all'), S.clips.selectAll);
    set($('#sel-complete'), S.clips.selectComplete);
    set($('#only-label'), S.clips.onlyLabel);
    $('#only').placeholder = S.clips.onlyHint;

    const cols = S.clips.columns;
    set($('#clips thead .pick'), cols.pick);
    set($('#clips thead .status'), cols.status);
    set($('#clips thead .dur'), cols.duration);
    set($('#clips thead .title'), cols.title);
    set($('#clips thead .file'), cols.file);
    set($('#clips thead .result'), S.run.resultColumn);

    set($('#outdir .k'), S.output.title);
    set($('#pick-dir'), S.output.pick);
    set($('#regrant-dir'), S.output.regrant);
    set($('#change-dir'), S.output.change);
    set($('#start'), S.start);
    set($('#preview'), S.run.preview);
    set($('#stop'), S.run.stop);
    set($('#wait-text'), S.run.waitFor);
    set($('#wait-min-text'), S.run.waitMinutes);
    $('#wait-min').setAttribute('aria-label', S.run.waitMinutes);

    set($('#progress-title'), S.run.title);
    set($('#stat-bytes .k'), S.run.bytesLabel);
    set($('#stat-route .k'), S.run.routeLabel);
    set($('#stat-allow .k'), S.run.allowanceLabel);
    set($('#quota-open'), S.run.quotaOpen);
    set($('#retry-failed'), S.run.retryFailed);

    set($('#doctor summary'), S.doctor.title);
    set($('#doctor-run'), S.doctor.run);

    // The bar has no visible label of its own — the phase pill beside it names what is happening,
    // and a screen reader gets the same fact from here rather than from a percentage with no noun.
    $('#prog-bar').setAttribute('aria-label', S.run.progressLabel);

    paintPrefs();
    paintConsent();
    paintDoctorSteps();
  }

  /**
   * Language and theme, as two native <select>s. Native because the control is keyboard- and
   * screen-reader-complete for free; a hand-built segmented button would be a second focus idiom
   * on a page whose entire focus treatment is one accent ring.
   */
  function paintPrefs() {
    fillSelect($('#lang'), strings.LANGS, (l) => S.lang[l], state.lang, S.lang.label);
    fillSelect($('#theme'), THEMES, (t) => S.theme[t], state.theme, S.theme.label);
  }

  function fillSelect(el, values, labelOf, current, ariaLabel) {
    el.replaceChildren();
    for (const v of values) {
      const option = document.createElement('option');
      option.value = v;
      option.textContent = labelOf(v);
      el.append(option);
    }
    el.value = current;
    el.setAttribute('aria-label', ariaLabel);
  }

  /**
   * 站長決策 §0 principle 3, in four sentences: what is read, that a tab is opened, what is
   * written where, and that nothing leaves for anywhere but Suno. The markup carries four empty
   * <li>s so this cannot silently show three — a promise that lost a line is still a promise.
   */
  function paintConsent() {
    set($('#consent-title'), S.consent.title);
    const points = [S.consent.p1, S.consent.p2, S.consent.p3, S.consent.p4];
    const items = [...$('#consent-points').children];
    for (const [i, li] of items.entries()) set(li, points[i] || '');
    set($('#consent-ok'), S.consent.ok);
  }

  /** The document's own two pieces of text, which no element on the page shows. */
  function applyLang() {
    S = strings.pick(state.lang);
    document.documentElement.lang = S.htmlLang;
    document.title = S.appName;
  }

  /** app.css reads this attribute; 'system' is the only value that defers to the OS. */
  function applyTheme() {
    document.documentElement.dataset.theme = state.theme;
  }

  /**
   * A language switch has to repaint what is ALREADY on screen, not merely what is drawn next.
   * Everything below is rebuilt from state rather than from the DOM — which is the reason the
   * state object carries `wsList`, `outcome`, `route` and `usage` at all: a label the renderer
   * cannot rebuild is a label that stays in the old language until the user reloads, and a page
   * that is half-translated is worse than one that is not translated.
   */
  function repaintAll() {
    applyLang();
    paintLabels();
    paintSession(state.signedIn);
    paintBilling();
    repaintNotes();
    renderWorkspaces(state.wsList);
    renderClips();
    renderWarnings(state.warnings);
    syncPicks();
    paintResume();
    if (state.job) {
      // renderClips built fresh cells, so every verdict has to be written again.
      state.painted.clear();
      paintJob(state.job);
    }
    if (state.outcome) paintOutcome(state.outcome.job, state.outcome.dryRun);
    paintOutput();
  }

  // ───────────────────────────────────────────────────────────────── the status line

  function paintSession(signedIn) {
    const pill = $('#session');
    pill.classList.toggle('ok', signedIn);
    pill.classList.toggle('bad', !signedIn);
    set(pill.querySelector('.glyph'), signedIn ? S.glyph.ok : S.glyph.bad);
    set(pill.querySelector('.text'), signedIn ? S.session.in : S.session.out);
  }

  /**
   * Route and allowance, from the same read engine.mjs makes. `billingShape` refuses a drifted or
   * unreadable response rather than guessing — an unreadable plan shown as "Studio, 0/60" would be
   * the exact failure core/billing.mjs exists to prevent, so a refusal stays visible as "—".
   */
  async function loadBilling() {
    let bill;
    try {
      bill = await client.apiRetry('/api/billing/info/');
    } catch (e) {
      state.usage = null;
      paintBilling();
      return note($('#ws-note'), () => S.billingUnreadable(msgOf(e)));
    }
    const shape = billingShape(bill);
    if (!shape.ok) {
      state.usage = null;
      paintBilling();
      return note($('#ws-note'), () => S.billingUnreadable(shape.why));
    }
    state.route = decideWavRoute({ legacyFlag: false, features: shape.features });
    state.usage = {
      used: shape.usage.current_period_downloads_used,
      limit: shape.usage.current_period_downloads_limit,
    };
    paintBilling();

    // The one bit of non-interactive motion on the page: the meter fills from empty, once.
    const fill = $('#allowance .meter-fill');
    const pct = state.usage.limit > 0
      ? Math.min(100, Math.round((state.usage.used / state.usage.limit) * 100)) : 0;
    requestAnimationFrame(() => { fill.style.width = `${pct}%`; });
  }

  /**
   * Route and allowance from whatever the last billing read produced. The meter is HIDDEN until
   * there is a reading: an empty track next to "—" looks like an account with nothing spent on
   * it, which is a different and much more reassuring claim than "we could not ask".
   */
  function paintBilling() {
    set($('#route .v'), state.route ? (S.route[state.route] || state.route) : S.unknown);
    set($('#allowance .v'), state.usage ? S.allowance(state.usage.used, state.usage.limit) : S.unknown);
    show($('#allowance .meter'), !!state.usage);
  }

  /**
   * A note is a line of text that may or may not be there. It is stored as a THUNK, not as the
   * string it produced: the language switch has to repaint a sentence that is already on screen,
   * including one built from a caught error ("Could not list the clips: HTTP 401"), and the only
   * way to do that without a second translation layer is to re-run the closure that made it.
   * Keyed by element, so the newest note for a line replaces the last.
   */
  const noteFns = new Map();
  const note = (el, text) => {
    if (!el) return;
    const fn = typeof text === 'function' ? text : () => text;
    noteFns.set(el, fn);
    const t = fn();
    set(el, t || '');
    show(el, !!t);
  };
  const repaintNotes = () => { for (const [el, fn] of noteFns) note(el, fn); };

  // ───────────────────────────────────────────────────────────────── workspaces

  async function loadWorkspaces() {
    note($('#ws-note'), () => S.workspaces.loading);
    let all;
    try {
      all = await collectPages(
        (pg) => client.apiRetry(`/api/project/me?page=${pg}&sort=created_at&show_trashed=false`),
        { itemsOf: (j) => j.projects || [], totalOf: (j) => j.num_total_results, maxPages: WS_MAX_PAGES },
      );
    } catch (e) {
      return note($('#ws-note'), () => S.workspaces.failed(msgOf(e)));
    }
    state.workspaces = all;
    note($('#ws-note'), () => (all.length ? '' : S.workspaces.empty));
    renderWorkspaces(all);
  }

  /**
   * One row per workspace. The id prefix is added ONLY to names that repeat: core/select.mjs
   * refuses to resolve two identically-named workspaces, so the eight characters are the only
   * thing that lets the user tell them apart — and printing an id next to a unique name would be
   * noise that teaches the user to ignore the one place it means something.
   */
  function renderWorkspaces(list) {
    state.wsList = list;
    const counts = new Map();
    for (const w of state.workspaces) counts.set(w.name, (counts.get(w.name) || 0) + 1);

    const ul = $('#workspaces');
    ul.replaceChildren();
    for (const w of list) {
      const li = document.createElement('li');
      li.dataset.id = w.id;
      li.tabIndex = 0;
      // The CSS already dims and de-points the shelf during a run; this is the same fact said to
      // a screen reader, which cannot see either of those.
      li.setAttribute('aria-disabled', String(state.running));
      if (state.ws && state.ws.id === w.id) li.classList.add('selected');

      const name = document.createElement('span');
      name.className = 'ws-name';
      name.textContent = w.name;
      li.append(name);

      if ((counts.get(w.name) || 0) > 1) {
        const id = document.createElement('span');
        id.className = 'ws-id';
        id.textContent = String(w.id).slice(0, 8);
        li.append(id);
      }

      const meta = document.createElement('span');
      meta.className = 'ws-meta';
      meta.textContent = S.workspaces.clipCount(Number(w.clip_count) || 0);
      li.append(meta);

      const when = document.createElement('span');
      when.className = 'ws-when';
      when.textContent = shortDate(w.created_at);
      li.append(when);

      // C20's belt: the storage lock stops a second *tab*, this stops the same tab from
      // re-listing the clips out from under a run that is using them.
      const pick = () => { if (!state.running) selectWorkspace(w); };
      li.addEventListener('click', pick);
      li.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
      ul.append(li);
    }
  }

  /** A date, not a timestamp: which day the workspace was made is the only part anyone scans for. */
  function shortDate(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? S.unknown : d.toLocaleDateString();
  }

  /**
   * The search box resolves through core/select.mjs, the same tiers the CLI uses. A query that
   * resolves to exactly one workspace selects it outright — making the user type a name and then
   * click the single remaining row is a step the data does not require.
   */
  function onSearch(q) {
    if (state.running) return;
    const query = q.trim();
    if (!query) {
      note($('#ws-note'), () => (state.workspaces.length ? '' : S.workspaces.empty));
      return renderWorkspaces(state.workspaces);
    }
    const res = matchWorkspace(state.workspaces, query);
    if (res.hit) {
      note($('#ws-note'), '');
      renderWorkspaces([res.hit]);
      if (!state.ws || state.ws.id !== res.hit.id) selectWorkspace(res.hit);
      else renderWorkspaces([res.hit]);
      return;
    }
    // 'duplicate' and 'ambiguous' both mean "you must narrow this yourself"; 'none' has nothing
    // to show, and saying so beats an empty list that looks like it is still loading.
    note($('#ws-note'), () => (res.candidates.length ? '' : S.workspaces.none));
    renderWorkspaces(res.candidates);
  }

  async function selectWorkspace(w) {
    state.ws = w;
    for (const li of $('#workspaces').querySelectorAll('li')) {
      li.classList.toggle('selected', li.dataset.id === w.id);
    }
    return loadClips(w);
  }

  // ───────────────────────────────────────────────────────────────── clips

  /** @returns {Promise<boolean>} false when the listing did not land - see `resumeRun`. */
  async function loadClips(w) {
    state.clips = [];
    state.plan = [];
    state.warnings = [];
    state.picked = new Set();
    state.rows.clear();
    $('#clip-rows').replaceChildren();
    note($('#clips-note'), () => S.clips.loading);
    // Emptied as a LIST, not as a line of text: `note` would leave the <ul> in noteFns, and the
    // next repaint would blank out warnings renderWarnings had since put back into it.
    $('#warnings').replaceChildren();
    show($('#warnings'), false);
    syncPicks();

    let clips;
    try {
      clips = await collectPages(
        async (pg) => {
          const j = await client.apiRetry(`/api/project/${w.id}?page=${pg}`);
          // A failed page must throw, not end the listing — a short list reads as "that is all of
          // them" and the user would tick a fraction of the workspace believing it was whole.
          if (!j || j.__error) {
            throw new Error(j ? `HTTP ${j.__error}` : S.unknown);
          }
          return j;
        },
        {
          itemsOf: (j) => (j.project_clips || []).map((pc) => pc.clip).filter(Boolean),
          totalOf: (j) => j.clip_count,
          maxPages: CLIP_MAX_PAGES,
        },
      );
    } catch (e) {
      note($('#clips-note'), () => S.clips.failed(msgOf(e)));
      return false;
    }
    // The user may have clicked another workspace while this was in flight.
    if (!state.ws || state.ws.id !== w.id) return false;

    state.clips = clips;
    const { plan, warnings } = planFiles(clips, w.name, { maxFileChars: MAX_FILE_CHARS });
    state.plan = plan;
    state.warnings = warnings;
    renderWarnings(warnings);
    note($('#clips-note'), () => (clips.length ? '' : S.clips.empty));
    renderClips();
    pickComplete();
    return true;
  }

  /** M-10: a title long enough to lose its workspace prefix is a surprise unless it is said out loud. */
  function renderWarnings(warnings) {
    const ul = $('#warnings');
    ul.replaceChildren();
    for (const w of warnings || []) {
      const text = WARNING_TEXT[w && w.kind];
      if (!text) continue;
      const li = document.createElement('li');
      li.textContent = text(w, S);
      ul.append(li);
    }
    show(ul, ul.childElementCount > 0);
  }

  /** complete → the meter's green, a hard failure → red, anything else is still working. */
  const dotClass = (status) => (status === 'complete' ? 'ok' : status === 'error' ? 'bad' : 'work');

  function renderClips() {
    const tbody = $('#clip-rows');
    tbody.replaceChildren();
    state.rows.clear();

    for (const p of state.plan) {
      const tr = document.createElement('tr');
      tr.dataset.id = p.id;
      // Not 'complete' means not a candidate yet. The row is dimmed rather than removed: the user
      // needs to see that the take exists and is still rendering, or they will think it was lost.
      if (p.status !== 'complete') tr.classList.add('pending');

      const pick = document.createElement('td');
      pick.className = 'pick';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.setAttribute('aria-label', p.title);
      cb.addEventListener('change', () => {
        if (cb.checked) state.picked.add(p.id);
        else state.picked.delete(p.id);
        syncPicks();
      });
      pick.append(cb);

      const status = document.createElement('td');
      status.className = 'status';
      const dot = document.createElement('span');
      dot.className = `dot ${dotClass(p.status)}`;
      const label = document.createElement('span');
      label.className = 'status-text';
      label.textContent = S.clips.status[p.status] || S.clips.statusUnknown(p.status);
      status.append(dot, label);

      const dur = document.createElement('td');
      dur.className = 'dur';
      dur.textContent = fmtDur(p.duration).trim();

      const title = document.createElement('td');
      title.className = 'title';
      title.textContent = p.title;

      const file = document.createElement('td');
      file.className = 'file';
      file.textContent = p.file + S.clips.wavExt;

      // The run's verdict for this take. Built empty and kept empty until a job exists — the
      // column itself is folded away by CSS until `#clips` is marked as having run.
      const result = document.createElement('td');
      result.className = 'result';
      const rdot = document.createElement('span');
      rdot.className = 'dot';
      const rtext = document.createElement('span');
      rtext.className = 'result-text';
      result.append(rdot, rtext);

      cb.disabled = state.running;
      tr.append(pick, status, dur, title, file, result);
      tbody.append(tr);
      state.rows.set(p.id, { tr, cb, dot: rdot, text: rtext });
    }
  }

  /** The default: everything Suno has finished rendering, and nothing it has not. */
  function pickComplete() {
    state.picked = new Set(state.plan.filter((p) => p.status === 'complete').map((p) => p.id));
    syncPicks();
  }

  function pickAll() {
    state.picked = new Set(state.plan.map((p) => p.id));
    syncPicks();
  }

  /**
   * The paste box, resolved through core/select.mjs applyOnly — the same matcher as the CLI's
   * `--only`, so a selector that works in one works in the other. An EMPTY box is not an empty
   * filter: applyOnly would return every clip, and silently widening a deliberate narrowing to
   * the whole workspace is how an accidental 60-clip run starts. Empty means "back to default".
   */
  function onOnly(raw) {
    const list = raw.split(',').map((s) => s.trim()).filter(Boolean);
    if (!list.length) return pickComplete();
    state.picked = new Set(applyOnly(state.clips, list).map((c) => c.id));
    syncPicks();
  }

  function syncPicks() {
    for (const [id, row] of state.rows) {
      const on = state.picked.has(id);
      row.cb.checked = on;
      row.tr.classList.toggle('picked', on);
    }
    const n = state.picked.size;
    set($('#clips-count'), state.plan.length ? S.clips.selected(n, state.plan.length) : '');
    syncActions();
  }

  /**
   * Start and Preview, and the one sentence that says why they are grey. Three reasons, and each
   * one has to be nameable — a disabled button with no explanation is the commonest way a user
   * decides an extension is broken.
   *
   * The zero-ticks rule is core/select.mjs's, not a nicety: an empty `onlyIds` means "no filter"
   * to applyOnly, so starting with nothing ticked would export the entire workspace.
   */
  function syncActions() {
    const n = state.picked.size;
    const why = state.running ? S.run.running
      : !state.out ? S.run.needFolder
        : n === 0 ? S.run.needPicks : '';
    for (const sel of ['#start', '#preview']) {
      const b = $(sel);
      b.disabled = !!why;
      b.title = why || S.run.ready(n);
    }
  }

  // ───────────────────────────────────────────────────────────────── output folder

  async function paintOutput() {
    const v = $('#outdir .v');
    const buttons = { pick: $('#pick-dir'), regrant: $('#regrant-dir'), change: $('#change-dir') };
    const only = (which) => {
      for (const [k, b] of Object.entries(buttons)) show(b, k === which);
    };

    if (outMode === 'opfs') {
      // The E2E mode. It is a real OutputDir — the same HandleOutputDir the FSA path uses — so
      // the engine runs against it unchanged; it just lives inside the browser's own origin.
      try {
        state.out = await outputDir.opfsDir();
        set(v, S.output.opfs);
      } catch (e) {
        state.out = null;
        set(v, S.output.failed(msgOf(e)));
      }
      only(null);
      return syncActions();
    }
    let res;
    try {
      res = await outputDir.restoreFsaDir();
    } catch (e) {
      set(v, S.output.failed(msgOf(e)));
      return only('pick');
    }
    if (!res) {
      state.out = null;
      set(v, S.output.none);
      only('pick');
      return syncActions();
    }
    if (res.needsGesture) {
      // Deliberately not folded into the restore: requestPermission() throws outside a user
      // gesture, which is exactly why output-dir.mjs splits the two.
      state.out = null;
      set(v, `${res.name} — ${S.output.regrantNeeded}`);
      only('regrant');
      return syncActions();
    }
    state.out = res;
    set(v, res.name);
    only('change');
    syncActions();
  }

  function wireOutput() {
    const guard = (fn) => async () => {
      try {
        await fn();
      } catch (e) {
        set($('#outdir .v'), S.output.failed(msgOf(e)));
      }
      await paintOutput();
    };
    $('#pick-dir').addEventListener('click', guard(() => outputDir.pickFsaDir()));
    $('#regrant-dir').addEventListener('click', guard(() => outputDir.regrantFsaDir()));
    $('#change-dir').addEventListener('click', guard(() => outputDir.forgetFsaDir()));
  }

  // ───────────────────────────────────────────────────────────────── the run

  /**
   * Everything that must not move while the engine is using it. The storage lock (C20) stops a
   * second TAB; this stops the same tab — re-listing a workspace, unticking a take or swapping
   * the output folder mid-run would all change the ground under a job already reading it.
   */
  function setLocked(on) {
    state.running = on;
    $('#ws-panel').classList.toggle('locked', on);
    $('#ws-search').disabled = on;
    $('#only').disabled = on;
    $('#sel-all').disabled = on;
    $('#sel-complete').disabled = on;
    $('#pick-dir').disabled = on;
    $('#regrant-dir').disabled = on;
    $('#change-dir').disabled = on;
    $('#wait').disabled = on;
    $('#wait-min').disabled = on;
    for (const row of state.rows.values()) row.cb.disabled = on;
    show($('#stop'), on);
    $('#stop').disabled = false;
    for (const li of $('#workspaces').querySelectorAll('li')) li.setAttribute('aria-disabled', String(on));
    paintResume();
    syncActions();
  }

  const optionsFromForm = () => ({
    wait: $('#wait').checked,
    // A blank or a zero would turn "wait" into "do not wait" while the checkbox still says it
    // will — so the box has the floor core/job.mjs documents, not whatever was typed.
    waitTimeoutMin: Math.max(1, Math.round(Number($('#wait-min').value) || 20)),
  });

  /**
   * storage.local writes, serialised and coalesced.
   *
   * The engine emits an event per log line and six transfer workers log at once, so unserialised
   * `set` calls would interleave and an older job could be the last writer — the resume Task 4.3
   * offers would then be built on a stale row. One chain, and only the newest job is ever
   * written. The heartbeat rides along whenever another file has landed, which is exactly the
   * cadence store.mjs's ACTIVE_TTL_MS was sized for.
   */
  let saveTail = Promise.resolve();
  let savePending = null;
  let savedOk = -1;
  function persist(job) {
    savePending = job;
    saveTail = saveTail.then(async () => {
      const j = savePending;
      savePending = null;
      if (!j) return;
      await store.saveJob(j);
      const ok = summary(j).ok;
      if (ok !== savedOk) {
        savedOk = ok;
        await store.heartbeat(j.jobId);
      }
    }).catch(() => { /* a failed write must never take the run down with it */ });
  }

  const phaseDot = (phase) => (phase === 'done' ? 'ok' : phase === 'failed' ? 'bad'
    : phase === 'stopped' ? 'muted' : 'work');

  /**
   * `pending` is one job state and it means three different things to the person watching, and
   * the phase plus the attempt count is what tells them apart. The engine announces each attempt
   * before it starts (`{ attempts: n }` while the clip is still pending), so a row that has been
   * picked up by a pool worker can say "Downloading" as a FACT rather than as a guess; one that
   * has not says "Queued", which is all the pool being alive proves about it.
   */
  const OVER = new Set(['done', 'stopped', 'failed']);

  function verdictOf(clip, phase) {
    if (clip.status !== 'pending') return clip.status;
    if (phase === 'downloading') return clip.attempts > 0 ? 'downloading' : 'queued';
    // The run is over and this take never happened. "Waiting" here would promise a transfer that
    // nothing is going to start — the commonest way a cancelled run is misread as still going.
    if (OVER.has(phase)) return 'not-run';
    return 'waiting';
  }

  const verdictDot = {
    ok: 'ok', skipped: 'muted', failed: 'bad', 'not-attempted': 'bad',
    queued: 'work', downloading: 'work', waiting: 'muted', 'not-run': 'muted',
  };

  const usageText = (u) => (u && typeof u.current_period_downloads_used === 'number'
    ? S.allowance(u.current_period_downloads_used, u.current_period_downloads_limit)
    : S.unknown);

  function paintJob(job) {
    const s = summary(job);
    set($('#prog-phase .text'), S.run.phase[job.phase] || job.phase);
    $('#prog-phase .dot').className = `dot ${phaseDot(job.phase)}`;
    set($('#prog-count'), S.run.progress(s.ok, s.selected));

    // Settled, NOT summary.ok + summary.failed: `failed` counts everything that is not ok,
    // including the takes the run has not reached yet, so that sum reads 100 % from the first
    // event onwards. The bar has to mean "how much of this is decided".
    let settled = 0;
    let bytes = 0;
    for (const id of job.order) {
      const c = job.clips[id];
      if (!c) continue;
      if (c.status !== 'pending') settled += 1;
      if (c.size) bytes += c.size;
    }
    const pct = s.selected ? Math.round((settled / s.selected) * 100) : 0;
    $('#prog-fill').style.width = `${pct}%`;
    $('#prog-bar').setAttribute('aria-valuenow', String(pct));

    set($('#stat-bytes .v'), S.run.bytes(bytes));
    set($('#stat-route .v'), job.wavRoute ? (S.route[job.wavRoute] || job.wavRoute) : S.unknown);
    set($('#stat-allow .v'), job.usageBefore
      ? S.run.allowanceMove(usageText(job.usageBefore), usageText(job.usageAfter))
      : S.unknown);

    const last = job.log[job.log.length - 1];
    set($('#prog-log'), last ? last.msg : '');

    // Only the cells that actually moved. A 60-row table repainted on every log event flickers
    // for the whole run, and the row the user is watching jumps under the pointer.
    for (const id of job.order) {
      const row = state.rows.get(id);
      const c = job.clips[id];
      if (!row || !c) continue;
      const verdict = verdictOf(c, job.phase);
      const key = `${verdict}|${c.error || ''}`;
      if (state.painted.get(id) === key) continue;
      state.painted.set(id, key);
      row.dot.className = `dot ${verdictDot[verdict] || 'muted'}`;
      row.text.textContent = S.run.clipStatus[verdict] || verdict;
      // The hint on the row is the readable sentence with the engine's own words underneath it:
      // the first is what tells the user what to do, the second is what they paste into a report.
      // Both on the row that failed rather than in a dialog that hides which take it was.
      if (c.error) {
        const readable = describeError(c.error, S);
        row.tr.title = readable === c.error ? readable : `${readable}\n${c.error}`;
      } else {
        row.tr.removeAttribute('title');
      }
    }
  }

  function paintOutcome(job, dryRun) {
    state.outcome = { job, dryRun };
    const s = summary(job);
    const quota = job.fatal ? QUOTA_RE.exec(job.fatal) : null;

    const stopText = job.fatal ? STOP_TEXT[job.fatal] : null;
    // The header pill is set at boot and would otherwise keep claiming "Signed in" over a summary
    // that says the session ended — the one contradiction on this screen the user cannot resolve.
    // Clearing the flag also re-arms the automatic re-check, so coming back from signing in on the
    // other tab leads straight back to the workspace shelf with the resume offer still standing.
    if (job.fatal === 'not signed in') {
      state.signedIn = false;
      paintSession(false);
    }

    let line;
    if (dryRun) line = S.run.previewSummary(s.selected, job.outDirName || '');
    else if (stopText) line = stopText(S);
    else if (job.fatal) line = S.run.failedSummary(job.fatal);
    else if (job.phase === 'stopped') line = S.run.stoppedSummary(s.ok, s.selected);
    else line = S.run.doneSummary(s.ok, s.selected, s.skipped);
    set($('#outcome-line'), line);

    note($('#outcome-tripped'), () => (job.tripped ? S.run.trippedSummary(job.tripped) : ''));
    // A dry run writes nothing at all (engine C19), so there is no result file to point at.
    note($('#outcome-file'), () => (dryRun ? '' : S.run.resultFile(job.outDirName || '')));

    const fails = $('#outcome-fails');
    fails.replaceChildren();
    const retryIds = [];
    if (!dryRun) {
      for (const id of job.order) {
        const c = job.clips[id];
        if (!c || c.status === 'ok' || c.status === 'skipped' || c.status === 'pending') continue;
        retryIds.push(id);
        const li = document.createElement('li');
        li.textContent = S.run.failure(`${c.file}${S.clips.wavExt}`, describeError(c.error, S));
        // The engine's own sentence, kept where a report can still get at it. A translated
        // "needs a paid plan" is what the user acts on; `convert_wav HTTP 403` is what an issue
        // needs, and throwing it away to make the list read nicely would cost the next debug.
        if (c.error) li.title = c.error;
        fails.append(li);
      }
    }
    // Offered for everything the run did not save, the tripwire's `not-attempted` takes included:
    // those are genuinely retryable, and a tripwire that fires again simply stops again (see §0
    // principle 2 - there is nothing here that can argue it out of the way).
    state.retryIds = retryIds;
    show($('#retry-failed'), retryIds.length > 0);
    $('#retry-failed').disabled = state.running;
    // The list of filenames says nothing on its own about whether these are the takes that were
    // saved or the ones that were not, so it gets a heading — and only when it has entries.
    const anyFails = fails.childElementCount > 0;
    note($('#outcome-fails-title'), () => (anyFails ? S.run.failuresTitle : ''));
    show(fails, anyFails);

    // §0 principle 2: running out of allowance is told as a number and a way to the account page.
    // There is no "continue anyway" here, and nowhere in this file one could be added — the route
    // and the guard are decided by the engine from the account's own features.
    if (quota) set($('#quota-msg'), S.run.quotaShort(Number(quota[2]) - Number(quota[1])));
    show($('#quota'), !!quota);
    show($('#outcome'), true);
  }

  /**
   * engine.mjs calls `onChange` from INSIDE its per-clip try/catch, so a renderer that throws is
   * recorded as a failed transfer — a UI bug reported to the user as a download error, with a
   * retry and possibly a download spent on it. Nothing in here may escape.
   */
  function onJobChange(job, dryRun) {
    try {
      state.job = job;
      paintJob(job);
      if (!dryRun) persist(job);
    } catch { /* see above: a broken repaint must not be charged to the transfer */ }
  }

  /**
   * @param {object} o
   * @param {boolean} o.dryRun
   * @param {string[]} [o.onlyIds] a narrower selection than the ticks - "retry the failures".
   *   §0 principle 2: this is the SAME run down the SAME path, only shorter. There is no flag
   *   here that changes the route, the guard or the tripwire, and engine C7 skips anything
   *   already verified on disk, so re-running a selection costs nothing for what is saved.
   */
  async function startRun({ dryRun, onlyIds = null }) {
    const ids = onlyIds && onlyIds.length
      ? onlyIds.filter((id) => state.rows.has(id)) : [...state.picked];
    if (state.running || !state.out || !ids.length || !state.ws) return;
    note($('#run-note'), '');

    const opts = optionsFromForm();
    const job = newJob({
      workspace: { id: state.ws.id, name: state.ws.name },
      outDirName: state.out.name,
      options: { onlyIds: ids, wait: opts.wait, waitTimeoutMin: opts.waitTimeoutMin, dryRun },
      version,
      now: runtime.now(),
      id: runtime.newJobId(),
    });

    // C20. A preview writes no file and touches no stored job, so it takes no lock: refusing a
    // read-only plan because another tab is downloading would be a refusal with nothing behind it.
    if (!dryRun) {
      // Two different faults land in this one `false`: the lock is genuinely held by another tab,
      // or extension storage could not be read or written at all. Collapsing both into "do not
      // start" is the safe default either way — never open a second writer onto the same folder,
      // and a storage layer that cannot record the run cannot be trusted to hand back the lock.
      // The message stays S.run.busy, which names the common case; the rarer storage failure is
      // mis-described by it, and that is the price of not inventing a diagnosis the UI does not
      // have. If it ever needs telling apart, it has to be told apart *here*, not in the string.
      let mine = false;
      try {
        mine = await store.acquireActive(job.jobId);
      } catch {
        mine = false;
      }
      if (!mine) return note($('#run-note'), () => S.run.busy);
    }

    // The ticks follow the run, so the count under the table and the summary agree about what is
    // being exported. A retry narrows both; it never runs more than the user can see.
    state.picked = new Set(ids);
    syncPicks();

    state.painted.clear();
    state.job = job;
    $('#clips').classList.add('has-run');
    show($('#retry-failed'), false);
    show($('#outcome'), false);
    show($('#quota'), false);
    show($('#progress'), true);
    paintJob(job);
    setLocked(true);

    const controller = new AbortController();
    state.controller = controller;

    let final = job;
    try {
      final = await engine.run(job, {
        client,
        out: state.out,
        fetchWav: runtime.fetchWav,
        sleep: runtime.sleep,
        now: runtime.now,
        version,
        signal: controller.signal,
      }, { onChange: (j) => onJobChange(j, dryRun) });
    } catch (e) {
      // engine.run folds its own failures into job.fatal and still returns; reaching here means
      // the call itself broke, and the screen must say so rather than sit on a stage forever.
      final = { ...state.job, fatal: msgOf(e), phase: 'failed' };
      if (!dryRun) persist(final);
    } finally {
      state.controller = null;
      setLocked(false);
      if (!dryRun) {
        try {
          await store.releaseActive();
        } catch { /* the TTL in store.mjs clears an abandoned lock anyway */ }
      }
    }
    state.job = final;
    paintJob(final);
    paintOutcome(final, dryRun);
    // Offered straight away when something the user asked for is still missing — most of all when
    // the run stopped because the tab or the session went away, which is the case the banner and
    // the "press Resume" wording in the summary are both written for.
    if (!dryRun) offerResume(final);
  }

  // ───────────────────────────────────────────────────────────────── doctor

  // Hoisted out of wireDoctor so a language switch can relabel the rows without re-running the
  // probes: `paintDoctorSteps` is called from paintLabels, which runs on every repaint.
  const doctorRows = new Map();

  function paintDoctorSteps() {
    for (const [i, id] of probes.entries()) {
      const row = doctorRows.get(id);
      if (row) set(row.step, S.doctor.step(i + 1));
    }
  }

  function wireDoctor() {
    const table = $('#doctor-results');
    const summary = $('#doctor-summary');
    const button = $('#doctor-run');

    const rows = doctorRows;
    for (const id of probes) {
      const tr = document.createElement('tr');
      tr.dataset.probe = id;
      const cells = ['', '', ''].map((text, col) => {
        const td = document.createElement('td');
        td.textContent = text;
        if (col === 1) td.className = 'status';
        if (col === 2) td.className = 'detail';
        tr.append(td);
        return td;
      });
      rows.set(id, { step: cells[0], status: cells[1], detail: cells[2] });
      table.append(tr);
    }
    paintDoctorSteps();

    // '–' for a probe that answered null: not checked is not the same as passing. Details go in as
    // textContent — some of it is a slice of a server response body, and a diagnostic that rendered
    // that as HTML would be a diagnostic with an injection hole in it.
    const render = ({ id, ok, detail }) => {
      const row = rows.get(id);
      if (!row) return;
      row.status.textContent = ok === null ? S.glyph.na : ok ? S.glyph.ok : S.glyph.bad;
      row.detail.textContent = detail;
    };

    button.addEventListener('click', async () => {
      button.disabled = true;
      note(summary, '');
      for (const row of rows.values()) {
        row.status.textContent = '';
        row.detail.textContent = '';
      }
      try {
        // The probe details are prose about the user's own machine, so they are produced in the
        // language the page is in. The values inside them are not translated — see doctor.mjs.
        const { allOk } = await runDoctor({ onProbe: render, strings: S });
        note(summary, () => S.doctor.summary(allOk));
      } catch (e) {
        // runDoctor catches per probe, so reaching here means the panel itself broke.
        note(summary, () => S.doctor.crashed(msgOf(e)));
      } finally {
        button.disabled = false;
      }
    });
  }

  // ───────────────────────────────────────────────────────────────── resume

  /**
   * The offer to pick up what a closed tab or a crash left behind.
   *
   * What makes a job worth offering is the COUNT, not the phase. `done` is the one phase that
   * settles it — the run reached the end of its own list — and everything else (stopped, failed,
   * or still `downloading` because the tab went away mid-run) is offered when takes are missing.
   * `summary().ok` already counts the ones that were skipped because they were on disk, so
   * `ok < selected` reads exactly as "something the user asked for is still not saved".
   *
   * A job that is already whole is cleared rather than shown: a banner offering to resume a
   * finished run is a banner that teaches the user to dismiss banners.
   */
  const resumable = (job) => {
    if (!job || !job.workspace) return false;
    const s = summary(job);
    return s.selected > 0 && s.ok < s.selected && job.phase !== 'done';
  };

  async function loadResume() {
    let job = null;
    try {
      job = await store.loadJob();
    } catch {
      job = null;
    }
    state.resume = resumable(job) ? job : null;
    paintResume();
  }

  /**
   * The same offer, made without a round trip through storage.
   *
   * A run that ends because the suno.com tab went away leaves exactly the job this banner exists
   * for — but `loadResume` only runs at boot, so without this the user would have to reload the
   * page to be told that the thing they just watched stop can be picked up. Reading it back from
   * storage instead would race the debounced write in `persist`.
   */
  function offerResume(job) {
    if (!resumable(job)) return;
    state.resume = job;
    paintResume();
  }

  function paintResume() {
    const job = state.resume;
    // Never during a run: it would be offering to start a second one over the same folder.
    show($('#resume'), !!job && !state.running);
    if (!job) return;

    const s = summary(job);
    set($('#resume-line'), S.resume.line(job.workspace.name || S.unknown, s.ok, s.selected));
    set($('#resume-go'), S.resume.go);
    set($('#resume-drop'), S.resume.drop);

    // A folder permission does not necessarily survive the restart that made this resume
    // necessary (§3.3), and requestPermission() only works inside a user gesture — so the grant
    // gets its own button and Resume stays out of reach until it has been answered. Resuming into
    // a folder the page cannot write to would fail on the first take, after the user had already
    // decided the export was under way.
    const needsGrant = outMode !== 'opfs' && !state.out;
    show($('#resume-regrant'), needsGrant);
    if (needsGrant) set($('#resume-regrant'), S.resume.regrant(job.outDirName || S.unknown));
    $('#resume-go').disabled = needsGrant;
  }

  /**
   * Resume is the same workspace and the same takes as a NEW job, not a continuation of the
   * stored one. The workspace has to be re-listed either way (a take may have finished rendering,
   * or been deleted, since), and engine C7 makes every download idempotent — a file already on
   * disk and verified is skipped, not fetched again. So "run this selection again and let the
   * engine work out what is missing" is both the simplest resume and a free one: nothing already
   * saved costs a second download.
   */
  async function resumeRun() {
    const job = state.resume;
    if (!job || state.running) return;
    state.resume = null;
    paintResume();

    // The stored job holds only an id and a name. Preferring the live row matters because the
    // shelf's own object is what selectWorkspace highlights and what loadClips pages through.
    const ws = state.workspaces.find((w) => w.id === job.workspace.id) || job.workspace;
    const listed = await selectWorkspace(ws);

    // 5.1 Finding 1: a resume pressed before the suno.com tab is back cannot list the workspace,
    // and the banner had already been taken down by then - so the one route back to the unfinished
    // job disappeared on the very press meant to use it, and only a page reload brought it back.
    // The offer is spent when a run actually starts, and not before.
    const wanted = new Set(job.order);
    // loadClips ends on the default selection (everything finished); the resume's selection is
    // what the interrupted run was told to do, minus anything that has since left the workspace.
    const picked = listed ? state.plan.filter((pl) => wanted.has(pl.id)).map((pl) => pl.id) : [];
    if (!picked.length) {
      state.resume = job;
      paintResume();
      return;
    }
    state.picked = new Set(picked);
    syncPicks();
    await startRun({ dryRun: false });
  }

  function wireResume() {
    $('#resume-go').addEventListener('click', () => { resumeRun(); });
    $('#resume-drop').addEventListener('click', async () => {
      state.resume = null;
      paintResume();
      try {
        await store.clearJob();
      } catch { /* the row is already out of the UI; a failed remove is not worth a message */ }
    });
    $('#resume-regrant').addEventListener('click', async () => {
      try {
        await outputDir.regrantFsaDir();
      } catch { /* paintOutput below reports whatever state the folder is actually in */ }
      await paintOutput();
      paintResume();
    });
  }

  // ─────────────────────────────────────────────────────── preferences and the first open

  /**
   * Language and theme come out of storage; when they are not there yet, the language follows the
   * browser and the theme is dark outright. Values are checked against the lists rather than
   * trusted: a hand-edited storage row must not be able to put the page into a locale that does
   * not exist, or a `data-theme` no stylesheet answers.
   */
  async function loadPrefs() {
    let prefs = {};
    try {
      prefs = (await store.loadUi()) || {};
    } catch { /* first run, or storage is unreadable: the defaults below are the whole fallback */ }
    state.lang = strings.LANGS.includes(prefs.lang) ? prefs.lang : strings.defaultLang(uiLanguage);
    state.theme = THEMES.includes(prefs.theme) ? prefs.theme : 'dark';
    return prefs;
  }

  /** A preference that fails to save is not worth taking the page down for. */
  function persistUi(patch) {
    try {
      Promise.resolve(store.saveUi(patch)).catch(() => {});
    } catch { /* see above */ }
  }

  function wirePrefs() {
    $('#lang').addEventListener('change', (e) => {
      state.lang = e.target.value;
      repaintAll();
      persistUi({ lang: state.lang });
    });
    $('#theme').addEventListener('change', (e) => {
      state.theme = e.target.value;
      applyTheme();
      persistUi({ theme: state.theme });
    });
  }

  /**
   * 站長決策 §0 principle 3. Shown once, before the page can be used — a modal <dialog> makes the
   * rest of the document inert, so "you cannot start an export before reading this" needs no
   * JavaScript of its own. The timestamp is written when the button is pressed and nothing reads
   * it but this check: what matters is that the explanation was shown and answered, not when.
   */
  function showConsent() {
    const dialog = $('#consent');
    $('#consent-ok').addEventListener('click', () => {
      dialog.close();
      persistUi({ consentAt: runtime.now() });
    }, { once: true });
    dialog.showModal();
  }

  // ───────────────────────────────────────────────────────────────── boot

  function showSignIn(why) {
    state.signedIn = false;
    state.route = null;
    state.usage = null;
    paintSession(false);
    show($('#signin'), true);
    show($('#browser'), false);
    paintBilling();
    note($('#signin .detail'), () => (why ? S.signIn.detail(why) : ''));
  }

  async function boot() {
    try {
      await client.connect();
      await client.token();
    } catch (e) {
      return showSignIn(msgOf(e));
    }
    state.signedIn = true;
    paintSession(true);
    show($('#signin'), false);
    show($('#browser'), true);
    note($('#clips-note'), () => S.clips.pick);
    syncPicks();
    await paintOutput();
    await loadBilling();
    await loadWorkspaces();
    // Last, deliberately: the offer needs the workspace shelf to have landed, because resuming
    // selects a row on it — and it needs paintOutput to have decided whether the saved folder is
    // still writable, which is what the re-authorize button in the banner depends on.
    await loadResume();
  }

  /**
   * Signing in happens in ANOTHER tab, which is the whole difficulty: by the time it has worked,
   * this page is looking at a stale answer and has no way to know. So it is re-asked twice over.
   *
   * Explicitly, from the button, because a screen that says "sign in" and offers no way to say "I
   * did" is a dead end — and because the automatic path below is silent, so a user who has just
   * signed in needs something to press to believe the page noticed.
   *
   * Automatically, when the tab becomes visible again, because that is exactly the moment the
   * user comes back from the other tab and the commonest thing they do next is nothing at all.
   * Throttled to one attempt per RECHECK_THROTTLE_MS: `visibilitychange` fires on every alt-tab,
   * and boot() opens a bridge, reads billing and pages the workspace list.
   *
   * Only while signed out, and never while one is already in flight: re-listing the workspaces
   * under a user who is mid-selection would throw their ticks away.
   */
  const RECHECK_THROTTLE_MS = 10000;
  let lastRecheck = 0;

  async function recheckSession({ force }) {
    if (state.signedIn || state.rechecking || state.running) return;
    const t = runtime.now();
    if (!force && t - lastRecheck < RECHECK_THROTTLE_MS) return;
    lastRecheck = t;
    state.rechecking = true;
    set($('#signin-recheck'), S.signIn.checking);
    try {
      await boot();
    } finally {
      state.rechecking = false;
      set($('#signin-recheck'), S.signIn.recheck);
    }
  }

  return {
    async init() {
      const prefs = await loadPrefs();
      applyLang();
      applyTheme();
      // Before paintLabels: it relabels the Doctor rows, and they have to exist by then.
      wireDoctor();
      paintLabels();
      paintSession(false);
      wireOutput();
      wirePrefs();
      wireResume();
      // The only URL in the app half of the extension lives in suno-client.mjs, which is why this
      // goes through the client rather than naming suno.com here (the zero-URL guard, U-20).
      $('#open-suno').addEventListener('click', () => { client.openSunoTab(); });
      $('#signin-recheck').addEventListener('click', () => { recheckSession({ force: true }); });
      // `document` is the injected one (see the DOM access contract at the top of this file), so
      // this is still the only module that touches a global — main.mjs.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') recheckSession({ force: false });
      });
      $('#ws-search').addEventListener('input', (e) => onSearch(e.target.value));
      $('#only').addEventListener('input', (e) => onOnly(e.target.value));
      $('#sel-all').addEventListener('click', pickAll);
      $('#sel-complete').addEventListener('click', pickComplete);
      $('#preview').addEventListener('click', () => { startRun({ dryRun: true }); });
      $('#start').addEventListener('click', () => { startRun({ dryRun: false }); });
      $('#stop').addEventListener('click', () => {
        // Disabled on the way out so a second click cannot land while the engine unwinds;
        // setLocked() enables it again for the next run.
        $('#stop').disabled = true;
        if (state.controller) state.controller.abort();
      });
      // The account page is suno.com, and only suno-client.mjs may name that URL (U-20).
      $('#quota-open').addEventListener('click', () => { client.openSunoTab(); });
      $('#retry-failed').addEventListener('click', () => {
        startRun({ dryRun: false, onlyIds: [...state.retryIds] });
      });
      // Not awaited: the dialog is modal, so the page behind it is inert either way, and making
      // boot() wait for a click would leave the user reading the explanation over an empty page.
      if (!prefs.consentAt) showConsent();
      await boot();
    },
  };
}
