/**
 * Every user-visible word on the app page, in one object per language.
 *
 * Why a module and not `chrome.i18n.getMessage`: the page offers an in-page language switch, and
 * a switch means re-rendering with a *different* table at runtime — which the static `_locales`
 * lookup cannot do (Chrome picks the locale at install time and never changes it). `_locales`
 * still exists, and still has to: it is what names the extension in the Chrome toolbar and in the
 * Web Store listing, neither of which this page can reach. So the split is deliberate — manifest
 * strings live in `_locales`, screen strings live here.
 *
 * The rule ui.mjs lives by: no visible text is written anywhere but here. That is what makes a new
 * language a translation job rather than an audit of every `textContent` in the renderer.
 *
 * A few entries are functions rather than strings because they interpolate. `chrome.i18n` would
 * spell those as `$1` placeholders; a function keeps the substitution in the locale table instead
 * of scattering template literals through the renderer, and it lets a language put the pieces in
 * a different order — which zh_TW does, repeatedly.
 *
 * What is deliberately NOT translated: Doctor's technical details. `route=studio`, `HTTP 401` and
 * a slice of a server response body are things the user pastes into an issue, and a translated
 * `route=工作室` would be a worse bug report. The sentences *around* them are translated; the
 * machine's own words are not. test/strings.test.mjs pins the two tables key-for-key and
 * arity-for-arity, because a missing key renders the word "undefined" on the one screen no
 * English-speaking reader of this repo will ever look at.
 */

export const en = {
  appName: 'WAV Exporter for Suno',
  /** The `lang` attribute for the document: BCP-47, which is not the same spelling as the key. */
  htmlLang: 'en',
  version: (v) => `v${v}`,
  // The author credit under the name. Its address is manifest.json's homepage_url, never a string here.
  poweredBy: 'powered by Gary Hsieh',
  maker: 'Gary Hsieh',

  // The language names stay in their own language in every table — a list that says "Chinese
  // (Traditional)" is useless to the person who needs to find it.
  lang: {
    label: 'Language',
    en: 'English',
    zh_TW: '繁體中文',
  },
  theme: {
    label: 'Theme',
    dark: 'Dark',
    light: 'Light',
    system: 'System',
  },

  /**
   * 站長決策 §0 principle 3, said on the screen and not only in a policy document. The four points
   * are the four things this extension actually does with the user's account, in the order they
   * happen, and they must stay word-for-word compatible with the privacy policy.
   */
  consent: {
    title: 'What this tool does',
    p1: 'On suno.com it reads the session token Suno\'s own page sends to Suno\'s API, and uses it to call Suno\'s API on your behalf, to list your songs and get their download links. The token stays in that page\'s memory: it is not stored, not logged, and not sent anywhere but Suno.',
    p2: 'It opens one suno.com tab to do that. You can close it when the export is done.',
    p3: 'It writes the WAV files and their JSON sidecars into the folder you choose, and nowhere else.',
    p4: 'It keeps your download progress on this machine only. Nothing is sent anywhere but Suno.',
    ok: 'I understand',
  },

  /** The offer to pick up a job a closed tab or a crash left half-finished. */
  resume: {
    line: (name, ok, total) => `Unfinished from last time: ${name}, ${ok}/${total} done`,
    go: 'Resume',
    drop: 'Discard',
    regrant: (dir) => `Re-authorize ${dir}`,
  },

  session: {
    in: 'Signed in',
    out: 'Not signed in',
  },
  routeLabel: 'WAV source',
  route: {
    studio: 'Studio',
    legacy: 'Legacy',
  },
  allowanceLabel: 'Downloads used',
  allowance: (used, limit) => `${used}/${limit}`,
  // The header says what the route MEANS for the allowance, because that is the question a
  // reader has: Studio is measured uncounted (core/billing.mjs), the standard route counts 1 per
  // take. Facts only — no plan names, nothing the billing read does not show.
  routeShown: {
    studio: 'Studio · uncounted',
    legacy: 'Standard · 1 per take',
  },
  allowanceShown: {
    studioLabel: 'Downloads this period',
    studio: (used, limit) => `${used}/${limit} used · not used by Studio`,
    // The same, in two parts: the count, and a tail a narrow header may drop (the tooltip keeps it).
    studioCount: (used, limit) => `${used}/${limit}`,
    studioTail: ' used · not used by Studio',
    legacyLabel: 'Left this period',
    legacy: (left, limit) => `${left} of ${limit}`,
  },
  tips: {
    routeAbout: 'About the WAV source',
    allowanceAbout: 'About the download allowance',
    routeStudio: 'Your account has Suno\'s Studio feature, so the WAVs come from Studio. Measured: that does not use your monthly downloads. If Suno changes this and the counter starts to move, the export stops at once.',
    routeLegacy: 'Your account has no Studio feature, so the WAVs come through standard downloads: each take uses 1 of this period\'s downloads, and a batch larger than what is left is refused.',
    routeUnknown: 'Not read yet. The WAV source is decided from your account\'s features once its billing has been read.',
    allowance: 'The WAV downloads Suno gives you each period. Only standard downloads use them; the Studio route does not.',
  },
  // Shown in place of the route and allowance while billing is still being read, and if it cannot
  // be read at all — never a guess, because core/billing.mjs refuses to guess this one.
  unknown: '—',
  billingUnreadable: (why) => `Could not read your plan (${why}). Reload once Suno answers again.`,

  signIn: {
    title: 'Sign in to Suno first',
    body: 'This exports songs from your own Suno account, so it needs your signed-in session. '
      + 'Sign in at suno.com, then come back to this tab.',
    open: 'Open suno.com',
    // The second button, for the person who has just signed in somewhere else. The page also
    // re-checks by itself when it becomes visible again, but the automatic one is throttled and
    // invisible — and a screen that says "sign in" with no way to say "I did" is a dead end.
    recheck: 'I have signed in — check again',
    checking: 'Checking…',
    // The underlying error, kept small and beneath the instruction: it matters when the cause is
    // a missing content script rather than a missing session, and not otherwise.
    detail: (why) => `Details: ${why}`,
    // The next step in order, and a way out if it does not work.
    steps: [
      'Sign in at suno.com.',
      'Come back here and press “I have signed in — check again”.',
      'Still stuck? Press “Doctor” (top right) to see which step fails.',
    ],
    doctor: 'Run Doctor',
    // When the page cannot reach the suno.com tab at all: almost always a tab opened before the
    // extension was updated or reloaded. The client never reloads a tab the user opened, so this
    // is an instruction, not a button.
    bridgeTitle: 'Reload the suno.com tab',
    bridgeBody: 'This page cannot reach the suno.com tab, usually because the extension was updated or reloaded after that tab was opened.',
    bridgeSteps: [
      'Switch to the suno.com tab and reload it (F5).',
      'Come back here and press “I have signed in — check again”.',
      'Still stuck? Press “Doctor” (top right) to see which step fails.',
    ],
  },

  workspaces: {
    resize: 'Resize the workspace list',
    title: 'Workspaces',
    search: 'Search workspaces',
    searchHint: 'Type part of a name',
    loading: 'Reading your workspaces…',
    none: 'No workspace matches that.',
    empty: 'This account has no workspaces yet.',
    noneFor: (q) => `No workspace matches “${q}”.`,
    clearSearch: 'Clear search',
    // The list pane's big message when the account has none at all.
    emptyTitle: 'Your Suno has no workspaces yet',
    emptySub: 'Make some songs on suno.com, then come back and refresh the list.',
    openSuno: 'Open Suno',
    refresh: 'Refresh the list',
    failed: (why) => `Could not list your workspaces: ${why}`,
    clipCount: (n) => (n === 1 ? '1 clip' : `${n} clips`),
  },

  clips: {
    title: 'Clips',
    pick: 'Nothing selected yet — choose a workspace on the left.',
    // The whole pane, before any workspace is open: one sentence, nothing else.
    pickWorkspace: 'Pick a workspace on the left to choose takes to work with',
    loading: 'Reading clips…',
    empty: 'This workspace has no clips.',
    emptyTitle: 'This workspace has no takes',
    failed: (why) => `Could not list the clips: ${why}`,
    selectAll: 'Select all',
    selectComplete: 'Only finished',
    onlyLabel: 'Select by id or title (comma separated)',
    // The table's column dividers and the one way to undo them all.
    resizeColumn: (name) => `Resize ${name} column`,
    resetColumns: 'Reset column widths',
    onlyHint: 'night, 1111aaaa',
    selected: (n, total) => `${n} of ${total} selected`,
    columns: {
      pick: 'Take',
      status: 'Status',
      duration: 'Length',
      title: 'Title',
      file: 'Saves as',
    },
    status: {
      complete: 'Finished',
      streaming: 'Still rendering',
      submitted: 'Queued',
      queued: 'Queued',
      error: 'Failed',
    },
    // A status Suno has added since this was written: show it verbatim rather than inventing a
    // label, so an unfamiliar word on screen is a true report and not a mistranslation.
    statusUnknown: (raw) => raw,
    wavExt: '.wav',
    /**
     * core/naming.mjs's `{ kind: 'prefix-dropped' }`, in words. The surprise it names is that two
     * takes from different workspaces can now end up looking alike in the folder, so it has to be
     * said out loud rather than discovered later.
     */
    warnPrefixDropped: (n) => `Some filenames were longer than ${n} characters — the workspace `
      + 'name was left out of those.',
  },

  output: {
    title: 'Save to',
    opfs: 'OPFS (test mode)',
    none: 'No folder chosen yet',
    pick: 'Choose folder',
    change: 'Change folder',
    regrant: 'Re-authorize',
    regrantNeeded: 'needs permission again',
    failed: (why) => `Could not open that folder: ${why}`,
    // The folder popover's one line of state.
    state: {
      granted: 'Access granted. Files are written here.',
      regrant: 'Permission has expired. Re-authorize to write here.',
      opfs: 'Test mode: files stay inside the browser (OPFS).',
      none: 'No folder chosen yet.',
      failed: 'This folder could not be opened.',
    },
  },

  start: 'Start export',

  /** The browsing layer over a workspace: search, facets, sort, details and the batch summary. */
  view: {
    searchLabel: 'Search this workspace',
    searchHint: 'Search titles, styles and lyrics',
    sortLabel: 'Sort takes',
    sort: {
      listed: 'Suno order',
      newest: 'Newest first',
      oldest: 'Oldest first',
      title: 'Title A–Z',
      longest: 'Longest first',
      shortest: 'Shortest first',
      plays: 'Most played',
    },
    filters: 'Filters',
    filtersOn: (n) => `Filters (${n})`,
    clear: 'Clear filters',
    removeFilter: 'Remove filter',
    pickById: 'Pick by id',
    listen: 'Listen on Suno',
    shown: (n, total) => `${n} of ${total} shown`,
    hiddenPicks: (n) => (n === 1 ? '1 selected take is hidden by filters' : `${n} selected takes are hidden by filters`),
    noMatch: 'No take matches these filters.',
    group: {
      model: 'Model',
      voice: 'Voice',
      length: 'Length',
      status: 'Status',
      reaction: 'Reaction',
      flags: 'Marks',
      tags: 'Style',
    },
    voice: { vocal: 'Vocal', instrumental: 'Instrumental' },
    length: { short: 'Under 2:00', mid: '2:00–3:00', long: '3:00–4:00', xlong: 'Over 4:00' },
    flags: { liked: 'Liked', public: 'Public', stems: 'Has stems', remix: 'Remix' },
    reaction: { liked: 'Liked', disliked: 'Disliked', none: 'None' },
    selectShown: 'Select shown',
    selectNone: 'Clear selection',
    onePerTitle: 'One per title',
    onePerTitleHint: 'Keeps the first finished take of each title, in the order shown. Press again for the second take of each, and so on, then all of them.',
    onePerTitleStep: (n) => `One per title · take ${n}`,
    onePerTitleAll: 'One per title · all',
    columns: { style: 'Style', model: 'Model' },
    where: { style: 'Style', lyrics: 'Lyrics', exclude: 'Excluded' },
    keys: 'Keys: / search · K down, J up · X select · I details',
    details: {
      close: 'Close details',
      style: 'Style prompt',
      exclude: 'Excluded styles',
      lyrics: 'Lyrics',
      styleWeight: 'Style influence',
      weirdness: 'Weirdness',
      creativity: 'Creativity',
      file: 'Saves as',
      id: 'Clip ID',
      created: 'Created',
      plays: 'Plays',
      reaction: 'Reaction',
      copy: 'Copy',
      copied: 'Copied',
      empty: 'None',
    },
    batch: {
      takes: (n) => (n === 1 ? '1 take' : `${n} takes`),
      length: 'Total length',
      size: 'Estimated size',
    },
    cost: {
      // A lead (set in 600) and the rest, as two strings: no markup lives in this table.
      studioLead: 'Studio downloads don\'t use your monthly allowance.',
      studioBody: 'The export keeps checking, and stops at once if Suno starts counting them.',
      studio: 'Studio downloads don\'t use your monthly allowance. The export keeps checking, and stops at once if Suno starts counting them.',
      legacy: (n, left) => `Uses ${n} of your ${left} downloads left this period.`,
      over: (n, left) => `${n} selected, but only ${left} downloads left this period. Select fewer takes.`,
    },
    speedLabel: 'Speed',
    speed: (mbps) => `${mbps.toFixed(1)} MB/s`,
    etaLabel: 'Time left',
    eta: (min, sec) => (min > 0 ? `${min} min ${sec} s` : `${sec} s`),
  },

  /** The `<name>.txt` note beside each exported take (song-notes.mjs). Field labels reuse view.details. */
  notes: {
    byline: (app, version, when) => `Exported by ${app}${version ? ` ${version}` : ''}${when ? ` · ${when}` : ''}`,
    take: 'Take',
    length: 'Length',
    voice: 'Voice',
    type: 'Suno type',
    description: 'Song description',
    files: 'Files',
    audio: 'the audio, lossless WAV',
    metadata: 'everything Suno returned for this take',
  },
  /**
   * Seen outside the app tab (attention.mjs): one system notification when a run ends. Short —
   * Windows and macOS clip a notification body after about two lines.
   */
  attention: {
    doneTitle: 'Export finished',
    doneMessage: (n, folder) => `${n === 1 ? '1 take is' : `${n} takes are`} saved in “${folder}”`,
    partialTitle: (n) => (n === 1 ? '1 take did not export' : `${n} takes did not export`),
    partialMessage: 'Open the exporter to see which, and retry them in one click',
    pausedTitle: 'Export paused',
    signedOut: 'Sign in to suno.com again, then press Resume in the exporter',
    lostTab: 'The suno.com tab was closed. Open the exporter and press Resume',
    failedTitle: 'Export failed',
    failedMessage: 'Open the exporter to see why',
  },
  /**
   * The run: its two options, its three buttons, the live progress and the closing report.
   *
   * 站長決策 §0 principle 2 shows up here as an absence — there is no word in this table for a
   * "force" or a "legacy route" control, because there is no such control. When the account has
   * run out of downloads the user is told how many short they are and offered suno.com, and that
   * is the whole of it.
   */
  run: {
    title: 'Export',
    progressLabel: 'Export progress',
    // The Preview dialog. Every figure is the dry run's own: what it planned, what billing said,
    // what the selection holds. A preview writes nothing at all (engine C19).
    pv: {
      title: (n) => (n === 1 ? '1 take would be exported' : `${n} takes would be exported`),
      sub: 'Preview — nothing was downloaded.',
      takes: 'Takes',
      length: 'Total length',
      size: 'Estimated size',
      folder: 'Save to',
      routeStudio: 'Studio downloads don\'t use your monthly allowance. The export keeps checking, and stops at once if Suno starts counting them.',
      routeLegacy: (n, left) => `Standard downloads · uses ${n} of your ${left} downloads left this period (${left - n} after).`,
      routeOver: (n, left) => `Standard downloads · needs ${n}, but only ${left} are left this period. Start would be refused.`,
      rendering: (n, min) => `${n === 1 ? '1 take is' : `${n} takes are`} still rendering on Suno. The export waits for them up to ${min} min, then skips what is not ready.`,
      renderingNoWait: (n) => `${n === 1 ? '1 take is' : `${n} takes are`} still rendering on Suno and will be skipped (waiting is off).`,
      hidden: (n) => `${n === 1 ? '1 ticked take is' : `${n} ticked takes are`} hidden by the current filters. They are still exported.`,
      variants: (n) => `${n === 1 ? '1 title has' : `${n} titles have`} several takes; their files are told apart as _a, _b, ….`,
      filesTitle: (n) => `Files that would be written · ${n} .wav, each with a .json beside it`,
      result: 'Every take is saved as two files: the .wav, and a .json of the same name holding everything Suno has on it (style, lyrics, model, settings). When the export ends, _download_result.json records what was saved.',
      ok: 'Got it',
      start: 'Start export',
    },
    // The run panel's own controls. It opens as a strip; these expand it, fold it back, and
    // close it once the run is over (a finished result must never hold space for good).
    panel: {
      expand: 'Show run details',
      collapse: 'Hide run details',
      close: 'Close run panel',
      dismissPreview: 'Dismiss preview',
    },
    waitFor: 'Wait for takes that are still rendering',
    waitMinutes: 'for up to (minutes)',
    waitShort: (min) => `Wait ≤${min} min`,
    noWait: "Don't wait",
    waitHelp: 'A ticked take that is still rendering on Suno is waited for, up to this long.',
    waitAbout: 'Waiting for takes still rendering',
    folderAbout: 'Output folder',
    preview: 'Preview',
    stop: 'Stop',
    // Why Start is greyed out, on the button's own tooltip rather than in a message the user has
    // to go looking for.
    needFolder: 'Choose a folder to save into first',
    needPicks: 'Tick at least one take',
    running: 'An export is already running',
    ready: (n) => (n === 1 ? 'Export 1 take' : `Export ${n} takes`),
    busy: 'Another tab is already exporting. Finish or close it, then try again.',

    // The engine's phases, in the words of the thing the user is waiting for rather than the
    // words of the state machine.
    phase: {
      idle: 'Ready',
      billing: 'Reading your plan',
      listing: 'Listing the workspace',
      waiting: 'Waiting for renders',
      planning: 'Naming the files',
      resuming: 'Checking what is already saved',
      preparing: 'Asking Suno for the WAVs',
      downloading: 'Downloading',
      finishing: 'Writing the result file',
      done: 'Done',
      stopped: 'Stopped',
      failed: 'Failed',
    },
    progress: (ok, total) => `${ok}/${total} exported`,

    bytesLabel: 'Downloaded',
    bytes: (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`),
    routeLabel: 'Route',
    allowanceLabel: 'Downloads used',
    allowanceMove: (before, after) => `${before} → ${after}`,

    resultColumn: 'Export',
    /**
     * Per-take verdicts. `waiting` and `queued` are the same job state (`pending`) told apart by
     * the phase: the engine emits no per-attempt event, so the UI cannot honestly claim a take is
     * being transferred right now. "Queued" is what it can prove once the pool is running.
     */
    clipStatus: {
      waiting: 'Waiting',
      queued: 'Queued',
      downloading: 'Downloading',
      'not-run': 'Not exported',
      ok: 'Saved',
      skipped: 'Already saved',
      failed: 'Failed',
      'not-attempted': 'Not attempted',
    },

    previewSummary: (n, dir) => `${n === 1 ? '1 file' : `${n} files`} would be written to ${dir}. `
      + 'Nothing has been written yet — this was a preview.',
    doneSummary: (ok, total, skipped) => `Done — ${ok} of ${total} exported`
      + (skipped ? `, ${skipped} already on disk` : '') + '.',
    stoppedSummary: (ok, total) => `Stopped — ${ok} of ${total} exported before you stopped it.`,
    failedSummary: (why) => `The export stopped: ${why}`,
    /**
     * engine.mjs's two structured stop reasons (STOP_REASONS). Neither is a failure of the takes,
     * the folder or the account, so neither is phrased as one — each says what happened and what
     * the one next action is, because the job behind both of them is fully resumable.
     */
    lostTabSummary: 'The connection to the suno.com tab was lost. Reconnect, then press Resume — '
      + 'everything already saved is kept.',
    signedOutSummary: 'Your suno.com session ended. Sign in again, then press Resume — '
      + 'everything already saved is kept.',
    trippedSummary: (why) => `Stopped to protect your allowance: ${why}`,
    resultFile: (dir) => `Result file written to ${dir}/_download_result.json`,
    failuresTitle: 'Not exported:',
    failure: (file, why) => `${file} — ${why}`,
    /**
     * The one control on the closing report: run the takes that did not make it, and nothing else.
     *
     * §0 principle 2 — this is NOT a force, a bypass or a second route. It is the same startRun
     * with `onlyIds` narrowed to the failures, down the same billing path and past the same guard,
     * and engine C7 skips anything already verified on disk. So pressing it twice costs nothing,
     * and a tripwire that fired once will fire again rather than be argued out of the way.
     */
    retryFailed: 'Retry the ones that failed',

    // The allowance is short. No bypass is offered, because none exists (§0 principle 2).
    quotaShort: (n) => (n === 1
      ? 'You are 1 download short of this batch for this period.'
      : `You are ${n} downloads short of this batch for this period.`),
    quotaOpen: 'Open suno.com',
  },

  /**
   * Per-take failure reasons, in the user's words.
   *
   * The engine records the MACHINE's sentence (`convert_wav HTTP 403`, `size 1.2 MB vs expected
   * 21.0 MB for 2:04 — truncated?`), which is the right thing to keep: it is what gets pasted
   * into a bug report. But it is not an answer to "what do I do now", and on a 繁體中文 screen it
   * is not even in the right language. So ui.mjs's `describeError` matches the engine's wording
   * and shows the sentence below instead — with the original kept on the element's `title`, so
   * nothing needed for a report is lost. Anything unmatched falls through verbatim, which is the
   * safe direction: an honest machine sentence beats a wrong translation of one.
   */
  errors: {
    truncated: 'The download came through incomplete (retried 3 times).',
    differentTake: 'The file that arrived is a different take.',
    // 401 and 403 on the WAV conversion both mean the account is not entitled to it. Saying
    // "sign in" here would be wrong: the session is fine, the plan is not.
    wavNeedsPaid: 'Exporting WAV needs a paid plan.',
    stillRendering: 'Still being generated — skipped when the wait ran out.',
    tripwire: 'The Studio route started counting against your allowance, so the rest of the '
      + 'downloads were stopped.',
    filenameRejected: 'The filesystem rejected this filename.',
    notAttempted: 'Not started.',
  },

  doctor: {
    title: 'Doctor',
    run: 'Run doctor',
    step: (n) => `D${n}`,
    // What each probe checks, in a few words, in doctor.mjs's PROBES order.
    names: {
      'suno-tab': 'Connection to the suno.com tab',
      token: 'Signed-in session',
      billing: 'Account & billing read',
      workspaces: 'Workspace list',
      'output-dir': 'Output folder',
      's3-permission': 'WAV host permission',
      'wav-host': 'Where the bytes came from',
    },
    word: { ok: 'Passed', bad: 'Failed', na: 'Not checked' },
    summary: (allOk) => (allOk ? 'All checks passed' : 'Something failed — see the rows above'),
    crashed: (why) => `Doctor itself crashed: ${why}`,
    /**
     * The probe details doctor.mjs produces. These are sentences about the user's own machine, so
     * they are translated; the values they sit next to (`HTTP 401`, `route=studio`, an origin, a
     * token length) are not, and never should be.
     */
    detail: {
      noTab: 'could not open a suno.com tab',
      noBridge: 'the suno.com tab did not answer (content script not injected? reload that tab)',
      // The bridge answered, but with a different build's version: the tab has been open across
      // an extension update. Nothing else in the panel can show this, and every symptom of it
      // looks like Suno having changed something.
      staleBridge: 'stale content script — reload the suno.com tab',
      skipped: 'skipped: no bridge',
      notLoggedIn: 'Sign in to suno.com first',
      outDirOpfs: 'OPFS (test mode)',
      outDirNone: 'no folder chosen yet',
      outDirRegrant: 'permission needs re-grant (click "Re-authorize")',
      outDirGranted: 'granted',
      wavHostPending: 'filled in during a download',
      noS3Origin: 'no S3 origin in host_permissions',
      s3Denied: 'host permission not granted',
    },
  },

  glyph: {
    ok: '✓',
    bad: '✗',
    na: '–',
  },
};

/**
 * 繁體中文（台灣）。
 *
 * 翻譯原則：說「這台機器會做什麼」，不說介面術語。`take`→「take」在中文音樂圈通用，保留；
 * `workspace`→「工作區」；`clip`→「歌曲」（Suno 自己在中文介面用這個詞）。Doctor 的技術細節
 * （`HTTP 401`、`route=studio`、host 名稱）一律不翻，那是要貼進 issue 的東西。
 */
export const zh_TW = {
  appName: 'Suno WAV 匯出工具',
  htmlLang: 'zh-TW',
  version: (v) => `v${v}`,
  // The author credit under the name. Its address is manifest.json's homepage_url, never a string here.
  poweredBy: 'powered by Gary Hsieh',
  maker: 'Gary Hsieh',

  lang: {
    label: '語言',
    en: 'English',
    zh_TW: '繁體中文',
  },
  theme: {
    label: '外觀',
    dark: '暗色',
    light: '亮色',
    system: '跟隨系統',
  },

  consent: {
    title: '本工具會做什麼',
    p1: '在 suno.com 頁面內，讀取 Suno 自己的頁面送往 Suno API 的 session token，用它代你呼叫 Suno 的 API，取得你的歌曲清單與下載連結。token 只留在該頁面的記憶體：不寫入儲存、不記錄，也不會送往 Suno 以外的地方。',
    p2: '為此會開一個 suno.com 分頁。匯出結束後你可以關掉它。',
    p3: '把 WAV 與對應的 JSON 檔寫進你選的資料夾，不會寫到別的地方。',
    p4: '下載進度只保存在這台電腦上。除了 Suno 以外，不會把任何資料傳到別處。',
    ok: '我了解',
  },

  resume: {
    line: (name, ok, total) => `上次未完成：${name}，已完成 ${ok}/${total}`,
    go: '續傳',
    drop: '放棄',
    regrant: (dir) => `重新授權 ${dir}`,
  },

  session: {
    in: '已登入',
    out: '未登入',
  },
  routeLabel: 'WAV 下載方式',
  route: {
    studio: 'Studio',
    legacy: 'Legacy',
  },
  allowanceLabel: '本期已用下載',
  allowance: (used, limit) => `${used}/${limit}`,
  routeShown: {
    studio: 'Studio · 不計次',
    legacy: '一般下載 · 每首扣 1 次',
  },
  allowanceShown: {
    studioLabel: '本期下載',
    studio: (used, limit) => `${used}/${limit} · Studio 不使用`,
    studioCount: (used, limit) => `${used}/${limit}`,
    studioTail: ' · Studio 不使用',
    legacyLabel: '本期剩餘',
    legacy: (left, limit) => `${left} / ${limit} 次`,
  },
  tips: {
    routeAbout: '關於 WAV 下載方式',
    allowanceAbout: '關於下載次數',
    routeStudio: '你的帳號有 Suno Studio 功能，WAV 從 Studio 取得，實測不會用到每月下載次數。若 Suno 改了規則、計數開始變動，匯出會立刻停止。',
    routeLegacy: '你的帳號沒有 Studio 功能，WAV 走一般下載：每首扣本期下載次數 1 次；超過剩餘次數的批次會被拒絕。',
    routeUnknown: '尚未讀取：讀到帳號資訊後，才依帳號功能決定 WAV 下載方式。',
    allowance: 'Suno 每期給的 WAV 下載次數。只有一般下載會用到；Studio 路徑不扣。',
  },
  unknown: '—',
  billingUnreadable: (why) => `讀不到你的方案（${why}）。等 Suno 恢復回應後重新整理。`,

  signIn: {
    title: '請先在 suno.com 登入',
    body: '這個工具是從你自己的 Suno 帳號匯出歌曲，所以需要你在 suno.com 的登入狀態。'
      + '請先到 suno.com 登入，再回到這個分頁。',
    open: '開啟 suno.com',
    recheck: '我登入好了 — 重新檢查',
    checking: '檢查中…',
    detail: (why) => `細節：${why}`,
    steps: [
      '在 suno.com 登入。',
      '回到這裡，按「我登入好了 — 重新檢查」。',
      '還是不行？按右上角「診斷」看哪一步出問題。',
    ],
    doctor: '執行診斷',
    bridgeTitle: '請重新整理 suno.com 分頁',
    bridgeBody: '這個頁面連不到 suno.com 分頁，通常是擴充功能更新或重新載入後，那個分頁還沒重新整理。',
    bridgeSteps: [
      '切到 suno.com 分頁，按 F5 重新整理。',
      '回到這裡，按「我登入好了 — 重新檢查」。',
      '還是不行？按右上角「診斷」看哪一步出問題。',
    ],
  },

  workspaces: {
    resize: '調整工作區欄寬',
    title: '工作區',
    search: '搜尋工作區',
    searchHint: '輸入名稱的一部分',
    loading: '正在讀取你的工作區…',
    none: '沒有符合的工作區。',
    empty: '這個帳號還沒有任何工作區。',
    noneFor: (q) => `沒有符合「${q}」的工作區。`,
    clearSearch: '清除搜尋',
    emptyTitle: '你的 Suno 還沒有任何工作區',
    emptySub: '到 suno.com 建立歌曲後，回來按重新整理。',
    openSuno: '開啟 Suno',
    refresh: '重新整理清單',
    failed: (why) => `列出工作區失敗：${why}`,
    clipCount: (n) => `${n} 首`,
  },

  clips: {
    title: '歌曲',
    pick: '還沒選任何歌曲，請先從左邊挑一個工作區。',
    pickWorkspace: '請先從左側挑一個工作區，以選取歌曲進行操作',
    loading: '正在讀取歌曲…',
    empty: '這個工作區裡沒有歌曲。',
    emptyTitle: '這個工作區沒有歌曲',
    failed: (why) => `列出歌曲失敗：${why}`,
    selectAll: '全選',
    selectComplete: '只選已完成',
    onlyLabel: '用 id 或標題挑選（用逗號分隔）',
    resizeColumn: (name) => `調整「${name}」欄寬`,
    resetColumns: '重設欄寬',
    onlyHint: 'night, 1111aaaa',
    selected: (n, total) => `已選 ${n} / 共 ${total}`,
    columns: {
      pick: 'Take',
      status: '狀態',
      duration: '長度',
      title: '標題',
      file: '存成',
    },
    status: {
      complete: '已完成',
      streaming: '仍在生成',
      submitted: '排隊中',
      queued: '排隊中',
      error: '失敗',
    },
    statusUnknown: (raw) => raw,
    wavExt: '.wav',
    warnPrefixDropped: (n) => `有些檔名超過 ${n} 個字 — 那幾個檔名裡沒有放工作區名稱。`,
  },

  output: {
    title: '存到',
    opfs: 'OPFS（測試模式）',
    none: '還沒選資料夾',
    pick: '選擇資料夾',
    change: '換資料夾',
    regrant: '重新授權',
    regrantNeeded: '需要重新授權',
    failed: (why) => `無法開啟那個資料夾：${why}`,
    state: {
      granted: '已取得權限，檔案會寫到這裡。',
      regrant: '權限已過期，請重新授權才能寫入。',
      opfs: '測試模式：檔案留在瀏覽器內（OPFS）。',
      none: '還沒選資料夾。',
      failed: '無法開啟這個資料夾。',
    },
  },

  start: '開始匯出',

  view: {
    searchLabel: '搜尋這個工作區',
    searchHint: '搜尋標題、風格和歌詞',
    sortLabel: '排序',
    sort: {
      listed: 'Suno 原順序',
      newest: '最新優先',
      oldest: '最舊優先',
      title: '標題 A–Z',
      longest: '最長優先',
      shortest: '最短優先',
      plays: '播放最多',
    },
    filters: '過濾器',
    filtersOn: (n) => `過濾器（${n}）`,
    clear: '清除過濾',
    removeFilter: '移除過濾',
    pickById: '用 id 挑選',
    listen: '在 Suno 上聽',
    shown: (n, total) => `顯示 ${n}／${total}`,
    hiddenPicks: (n) => `有 ${n} 個已勾選的 take 被過濾器藏起來了`,
    noMatch: '沒有符合這些條件的 take。',
    group: {
      model: '模型',
      voice: '人聲',
      length: '長度',
      status: '狀態',
      reaction: '反應',
      flags: '標記',
      tags: '風格',
    },
    voice: { vocal: '有人聲', instrumental: '純音樂' },
    length: { short: '2:00 以下', mid: '2:00–3:00', long: '3:00–4:00', xlong: '4:00 以上' },
    flags: { liked: '已按讚', public: '公開', stems: '有分軌', remix: 'Remix' },
    reaction: { liked: '已按讚', disliked: '倒讚', none: '無' },
    selectShown: '勾選顯示中',
    selectNone: '全部取消',
    onePerTitle: '每個標題留一首',
    onePerTitleHint: '依目前的排序，保留每個標題第一個完成的 take。再按一次換成每個標題的第 2 首，依此類推，最後是全部。',
    onePerTitleStep: (n) => `每個標題留一首 · 第 ${n} 首`,
    onePerTitleAll: '每個標題留一首 · 全部',
    columns: { style: '風格', model: '模型' },
    where: { style: '風格', lyrics: '歌詞', exclude: '排除' },
    keys: '快捷鍵：/ 搜尋 · K 下移、J 上移 · X 勾選 · I 詳情',
    details: {
      close: '關閉詳情',
      style: '風格提示詞',
      exclude: '排除風格',
      lyrics: '歌詞',
      styleWeight: '風格影響力',
      weirdness: '怪異度',
      creativity: '創意度',
      file: '存檔名稱',
      id: 'Clip ID',
      created: '建立時間',
      plays: '播放次數',
      reaction: '反應',
      copy: '複製',
      copied: '已複製',
      empty: '無',
    },
    batch: {
      takes: (n) => `${n} 個 take`,
      length: '總長度',
      size: '預估大小',
    },
    cost: {
      studioLead: 'Studio 下載，不扣本期次數。',
      studioBody: '匯出時會持續核對，萬一 Suno 開始計次，會立刻停下。',
      studio: 'Studio 下載，不扣本期次數。匯出時會持續核對，萬一 Suno 開始計次，會立刻停下。',
      legacy: (n, left) => `會用掉本期剩餘 ${left} 次下載中的 ${n} 次。`,
      over: (n, left) => `已勾選 ${n} 個，但本期只剩 ${left} 次下載。請減少勾選。`,
    },
    speedLabel: '速度',
    speed: (mbps) => `${mbps.toFixed(1)} MB/s`,
    etaLabel: '剩餘時間',
    eta: (min, sec) => (min > 0 ? `${min} 分 ${sec} 秒` : `${sec} 秒`),
  },

  notes: {
    byline: (app, version, when) => `由 ${app}${version ? ` ${version}` : ''} 匯出${when ? ` · ${when}` : ''}`,
    take: 'Take',
    length: '長度',
    voice: '演唱',
    type: 'Suno 類型',
    description: '歌曲描述',
    files: '檔案',
    audio: '音檔，無損 WAV',
    metadata: 'Suno 回傳的完整原始資料',
  },
  attention: {
    doneTitle: '匯出完成',
    doneMessage: (n, folder) => `${n} 首已存進「${folder}」`,
    partialTitle: (n) => `匯出結束，有 ${n} 首沒成功`,
    partialMessage: '打開工具看是哪幾首，可以一鍵重試',
    pausedTitle: '匯出暫停了',
    signedOut: '請重新登入 suno.com，再回到工具按「續傳」',
    lostTab: 'suno.com 分頁被關掉了，回到工具按「續傳」',
    failedTitle: '匯出失敗',
    failedMessage: '打開工具看原因',
  },
  run: {
    title: '匯出',
    progressLabel: '匯出進度',
    pv: {
      title: (n) => `將匯出 ${n} 首`,
      sub: '這是預覽，沒有下載任何東西。',
      takes: '首數',
      length: '總長度',
      size: '預估大小',
      folder: '存到',
      routeStudio: 'Studio 下載，不扣本期次數。匯出時會持續核對，萬一 Suno 開始計次，會立刻停下。',
      routeLegacy: (n, left) => `一般下載 · 會用掉本期剩餘 ${left} 次中的 ${n} 次（之後剩 ${left - n} 次）。`,
      routeOver: (n, left) => `一般下載 · 需要 ${n} 次，但本期只剩 ${left} 次。按開始匯出會被拒絕。`,
      rendering: (n, min) => `有 ${n} 首還在 Suno 生成中。匯出會等它們最多 ${min} 分鐘，到時還沒好的會略過。`,
      renderingNoWait: (n) => `有 ${n} 首還在 Suno 生成中，會被略過（沒有開啟等待）。`,
      hidden: (n) => `有 ${n} 首已勾選的被目前的過濾器藏起來了，仍然會匯出。`,
      variants: (n) => `有 ${n} 個標題不只一首，檔名會用 _a、_b… 區分。`,
      filesTitle: (n) => `將寫入的檔案 · 共 ${n} 個 .wav，各附一個同名 .json`,
      result: '每首會存成兩個檔：.wav 音檔，加上同名的 .json，記錄 Suno 上這首的完整資料（風格、歌詞、模型、設定）。匯出結束時，另寫 _download_result.json 記錄這次存了哪些。',
      ok: '知道了',
      start: '開始匯出',
    },
    panel: {
      expand: '顯示匯出詳情',
      collapse: '收起匯出詳情',
      close: '關閉匯出面板',
      dismissPreview: '關閉預覽',
    },
    waitFor: '等待仍在生成的 take',
    waitMinutes: '最多等（分鐘）',
    waitShort: (min) => `等待生成中 ≤${min} 分`,
    noWait: '不等待',
    waitHelp: '勾選的 take 若還在 Suno 生成中，會等它到這個時間上限。',
    waitAbout: '等待生成中的 take',
    folderAbout: '輸出資料夾',
    preview: '預覽',
    stop: '停止',
    needFolder: '請先選一個要存檔的資料夾',
    needPicks: '至少要勾一個 take',
    running: '已經有一個匯出在跑了',
    ready: (n) => `匯出 ${n} 個 take`,
    busy: '另一個分頁正在匯出。請先讓它跑完或關掉，再試一次。',

    phase: {
      idle: '待命',
      billing: '正在讀取你的方案',
      listing: '正在列出工作區',
      waiting: '等待生成完成',
      planning: '正在決定檔名',
      resuming: '正在檢查哪些已經存過',
      preparing: '正在向 Suno 要 WAV',
      downloading: '下載中',
      finishing: '正在寫結果檔',
      done: '完成',
      stopped: '已停止',
      failed: '失敗',
    },
    progress: (ok, total) => `已匯出 ${ok}/${total}`,

    bytesLabel: '已下載',
    bytes: (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} kB`),
    routeLabel: '下載路徑',
    allowanceLabel: '本期已用下載',
    allowanceMove: (before, after) => `${before} → ${after}`,

    resultColumn: '匯出結果',
    clipStatus: {
      waiting: '等待中',
      queued: '排隊中',
      downloading: '下載中',
      'not-run': '未匯出',
      ok: '已存檔',
      skipped: '已在磁碟上',
      failed: '失敗',
      'not-attempted': '未嘗試',
    },

    previewSummary: (n, dir) => `會寫 ${n} 個檔案到 ${dir}。目前什麼都還沒寫 — 這只是預覽。`,
    doneSummary: (ok, total, skipped) => `完成 — ${total} 個中匯出了 ${ok} 個`
      + (skipped ? `，其中 ${skipped} 個原本就在磁碟上` : '') + '。',
    stoppedSummary: (ok, total) => `已停止 — 你按下停止前，${total} 個中匯出了 ${ok} 個。`,
    failedSummary: (why) => `匯出中斷：${why}`,
    lostTabSummary: '與 suno.com 分頁的連線中斷。重新連線後按續傳 — 已經存下來的都還在。',
    signedOutSummary: 'suno.com 的登入狀態失效了。請先在 suno.com 登入，再按續傳 — 已經存下來的都還在。',
    trippedSummary: (why) => `為了保護你的下載額度而停止：${why}`,
    resultFile: (dir) => `結果檔已寫到 ${dir}/_download_result.json`,
    failuresTitle: '沒有匯出的：',
    failure: (file, why) => `${file} — ${why}`,
    retryFailed: '重試失敗項',

    quotaShort: (n) => `這一批還差 ${n} 次下載，本期額度已經用完。`,
    quotaOpen: '開啟 suno.com',
  },

  errors: {
    truncated: '下載不完整（已重試 3 次）。',
    differentTake: '存下來的檔案內容是另一個 take。',
    wavNeedsPaid: 'WAV 匯出需要付費方案。',
    stillRendering: '仍在生成，等待逾時已略過。',
    tripwire: '偵測到 Studio 路線開始計入配額，已停止其餘下載。',
    filenameRejected: '檔名被檔案系統拒絕。',
    notAttempted: '未開始。',
  },

  doctor: {
    title: '診斷',
    run: '執行診斷',
    step: (n) => `D${n}`,
    names: {
      'suno-tab': '連線到 suno.com 分頁',
      token: '登入狀態',
      billing: '帳號與方案讀取',
      workspaces: '工作區清單',
      'output-dir': '輸出資料夾',
      's3-permission': 'WAV 下載主機權限',
      'wav-host': '實際下載來源',
    },
    word: { ok: '通過', bad: '失敗', na: '未檢查' },
    summary: (allOk) => (allOk ? '所有檢查都通過' : '有項目失敗 — 看上面的列'),
    crashed: (why) => `診斷本身壞掉了：${why}`,
    detail: {
      noTab: '開不了 suno.com 分頁',
      noBridge: 'suno.com 分頁沒有回應（content script 沒注入？重新整理那個分頁）',
      staleBridge: '舊版 content script — 請重新整理 suno.com 分頁',
      skipped: '已略過：沒有 bridge',
      notLoggedIn: '請先在 suno.com 登入',
      outDirOpfs: 'OPFS（測試模式）',
      outDirRegrant: '權限需要重新授權（按「重新授權」）',
      outDirNone: '還沒選資料夾',
      outDirGranted: '已授權',
      wavHostPending: '下載過程中才會填上',
      noS3Origin: 'host_permissions 裡沒有 S3 origin',
      s3Denied: 'host 權限未授權',
    },
  },

  glyph: {
    ok: '✓',
    bad: '✗',
    na: '–',
  },
};

/** The languages the switch offers, in the order it offers them. */
export const LANGS = ['en', 'zh_TW'];

const TABLES = { en, zh_TW };

/** A locale table for a key, falling back to English rather than to `undefined`. */
export function pick(lang) {
  return TABLES[lang] || en;
}

/**
 * Which table to start in when the user has never chosen. Any Chinese UI language gets zh_TW —
 * zh-CN is Simplified and this table is Traditional, but a Simplified reader can read it, and the
 * alternative for them is English. Everything else gets English.
 */
export function defaultLang(uiLanguage) {
  return /^zh\b/i.test(String(uiLanguage || '').replace('_', '-')) ? 'zh_TW' : 'en';
}
