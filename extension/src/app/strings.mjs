/**
 * Every user-visible word on the app page, in one object.
 *
 * Why a module and not `chrome.i18n.getMessage` yet: Task 4.3 adds zh_TW and an in-page language
 * switch, and a switch means re-rendering with a *different* table at runtime — which the static
 * `_locales` lookup cannot do (Chrome picks the locale at install time and never changes it).
 * So the shape here is already the shape 4.3 needs: a plain locale table that ui.mjs reads through
 * one injected reference. `en` is the only entry until then.
 *
 * The rule ui.mjs lives by: no visible text is written anywhere but here. That is what makes the
 * 4.3 diff a translation job rather than an audit of every `textContent` in the file.
 *
 * A few entries are functions rather than strings because they interpolate. `chrome.i18n` would
 * spell those as `$1` placeholders; a function keeps the substitution in the locale table instead
 * of scattering template literals through the renderer, and it lets a language put the pieces in
 * a different order.
 *
 * doctor.mjs keeps its own STRINGS for now — those are diagnostic details, they are produced deep
 * inside the probe logic, and folding them in here before 4.3 would touch a file this task has no
 * other reason to open.
 */

export const en = {
  appName: 'WAV Exporter for Suno',
  version: (v) => `v${v}`,

  session: {
    in: 'Signed in',
    out: 'Not signed in',
  },
  routeLabel: 'Route',
  route: {
    studio: 'Studio',
    legacy: 'Legacy',
  },
  allowanceLabel: 'Downloads used',
  allowance: (used, limit) => `${used}/${limit}`,
  // Shown in place of the route and allowance while billing is still being read, and if it cannot
  // be read at all — never a guess, because core/billing.mjs refuses to guess this one.
  unknown: '—',
  billingUnreadable: (why) => `Could not read your plan (${why}). Reload once Suno answers again.`,

  signIn: {
    title: 'Sign in to Suno first',
    body: 'This exports songs from your own Suno account, so it needs your signed-in session. '
      + 'Sign in at suno.com, then come back to this tab.',
    open: 'Open suno.com',
    // The underlying error, kept small and beneath the instruction: it matters when the cause is
    // a missing content script rather than a missing session, and not otherwise.
    detail: (why) => `Details: ${why}`,
  },

  workspaces: {
    title: 'Workspaces',
    search: 'Search workspaces',
    searchHint: 'Type part of a name',
    loading: 'Reading your workspaces…',
    none: 'No workspace matches that.',
    empty: 'This account has no workspaces yet.',
    failed: (why) => `Could not list your workspaces: ${why}`,
    clipCount: (n) => (n === 1 ? '1 clip' : `${n} clips`),
  },

  clips: {
    title: 'Clips',
    pick: 'Nothing selected yet — choose a workspace on the left.',
    loading: 'Reading clips…',
    empty: 'This workspace has no clips.',
    failed: (why) => `Could not list the clips: ${why}`,
    selectAll: 'Select all',
    selectComplete: 'Only finished',
    onlyLabel: 'Select by id or title (comma separated)',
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
  },

  start: 'Start export',
  // Task 4.2 wires the engine; until then the button explains its own greyed-out state rather
  // than leaving the user clicking at nothing.
  startPending: 'Downloading is wired up in the next step',

  doctor: {
    title: 'Doctor',
    run: 'Run doctor',
    summary: (allOk) => (allOk ? 'All checks passed' : 'Something failed — see the rows above'),
    crashed: (why) => `Doctor itself crashed: ${why}`,
  },

  glyph: {
    ok: '✓',
    bad: '✗',
    na: '–',
  },
};
