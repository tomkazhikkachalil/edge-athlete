// ── Training's views (Training tab redesign, Task A, Dec 14 2026) ────────────
// Pure, zero-import. Training is four views behind one row of tabs (Tom's
// spec, docs/specs/training-tab-redesign.md): Overview, Progress, Calendar and
// Routines. They replace the five of Nov 11 – Dec 9 2026 (Overview, History,
// Exercises, Muscles, Body & tests). The view lives in the URL
// (`?tab=training&view=progress`) so a link, a refresh and a remount land
// where the athlete was.
//
// Routines is the athlete's ALONE (`ownerOnly`): the tab is not drawn for
// anyone else, and `?view=routines` on someone else's page is the Overview.
//
// Progress holds what three old views held. What it shows rides the address:
//   &lift=<ref>      one lift (an exercise identity)
//   &show=muscles    the muscle map — the athlete's alone
//   &show=body       the body and the tests
//   &show=records    every personal best (Task B), with &filter=lifts|tests|month
// A lift and a `show` never share an address: `show` wins. A lift and the
// muscle map also carry &range=1m|1y|all (3M, the default, is not written);
// the range and the filter are read by progress.ts, never here.
//
// Every address the five old views wrote still lands (`legacy` below): a link
// in a message, a bookmark and the app's own older screens keep working.

export type TrainingView = 'overview' | 'progress' | 'calendar' | 'routines';

export const TRAINING_VIEWS: ReadonlyArray<{ id: TrainingView; label: string; ownerOnly?: boolean }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'progress', label: 'Progress' },
  { id: 'calendar', label: 'Calendar' },
  { id: 'routines', label: 'Routines', ownerOnly: true },
];

/** The tabs a viewer is shown: all four for the athlete, the first three for anyone else. */
export function trainingViewsFor(owner: boolean): ReadonlyArray<{ id: TrainingView; label: string }> {
  return TRAINING_VIEWS.filter(v => owner || !v.ownerOnly);
}

/** What Progress shows besides one lift. Muscles is the athlete's alone. */
export type ProgressShow = 'muscles' | 'body' | 'records';

export interface TrainingAddress {
  view: TrainingView;
  /** Progress only: the muscle map or the body; null = the lifts. */
  show: ProgressShow | null;
  /** Progress only, and only without a `show`: the lift whose page is open. */
  lift: string | null;
}

export interface TrainingQuery {
  tab?: string | null;
  view?: string | null;
  show?: string | null;
  lift?: string | null;
  /** The old name of `lift` (the Exercises view's `&exercise=`). */
  exercise?: string | null;
}

/** An exercise identity from the URL: letters, digits and underscores (exercise-identity.ts), at most 80; anything else is no exercise. */
export function parseExerciseParam(value: string | null | undefined): string | null {
  return value && /^[\p{L}\p{N}_]{1,80}$/u.test(value) ? value : null;
}

const OVERVIEW: TrainingAddress = { view: 'overview', show: null, lift: null };

/**
 * Where a URL lands. Everything arrives from the query string, so anything
 * unrecognised is the Overview. `owner` is the athlete on their own page: an
 * owner-only place asked for by anyone else is the nearest shared one
 * (Routines → Overview, the muscle map → Progress).
 *
 * The old addresses:
 *   view=history                → Calendar (its &year= / &month= / &week= / &session= ride along untouched)
 *   view=exercises [&exercise=] → Progress [that lift]
 *   view=muscles                → Progress, the muscle map
 *   view=body                   → Progress, the body
 *   tab=activities              → Calendar (the activity screen and shared links use it)
 */
export function parseTrainingAddress(q: TrainingQuery, owner = false): TrainingAddress {
  const view = q.view ?? '';
  if (view === 'progress' || view === 'exercises') {
    const show: ProgressShow | null =
      view !== 'progress' ? null : q.show === 'body' ? 'body' : q.show === 'records' ? 'records' : q.show === 'muscles' && owner ? 'muscles' : null;
    // A `show` the viewer may not have (or a word that is none) drops with its lift: the plain Progress.
    const asked = view === 'progress' ? q.show : null;
    const lift = show || asked ? null : parseExerciseParam(view === 'progress' ? q.lift : q.exercise);
    return { view: 'progress', show, lift };
  }
  if (view === 'muscles') return { view: 'progress', show: owner ? 'muscles' : null, lift: null };
  if (view === 'body') return { view: 'progress', show: 'body', lift: null };
  if (view === 'calendar' || view === 'history') return { view: 'calendar', show: null, lift: null };
  if (view === 'routines') return owner ? { view: 'routines', show: null, lift: null } : OVERVIEW;
  if (view === 'overview') return OVERVIEW;
  return q.tab === 'activities' ? { view: 'calendar', show: null, lift: null } : OVERVIEW;
}

/**
 * The query string that names a place: the Overview is the bare tab (the
 * address every old link already has). Calendar's levels (a month, a week, a
 * session) are written by timeline.ts `historyScopeSearch`.
 */
export function trainingViewSearch(
  view: TrainingView,
  at?: {
    show?: ProgressShow | null;
    lift?: string | null;
    /** Task B: the chart's range (progress.ts `ProgressRange`); the default, 3M, is not written. A lift's and the muscle map's. */
    range?: string | null;
    /** Task B: the Records filter (progress.ts `RecordsFilter`); "all" is not written. */
    filter?: string | null;
    /** Task C: the muscle map's selected area (`chest`, `shoulders`, `arms`, `core`, `back`, `legs`); none is not written. */
    area?: string | null;
  }
): string {
  if (view === 'overview') return '?tab=training';
  if (view !== 'progress') return `?tab=training&view=${view}`;
  const range = at?.range && at.range !== '3m' ? `&range=${encodeURIComponent(at.range)}` : '';
  if (at?.show === 'records') return `?tab=training&view=progress&show=records${at.filter && at.filter !== 'all' ? `&filter=${encodeURIComponent(at.filter)}` : ''}`;
  if (at?.show === 'body') return '?tab=training&view=progress&show=body';
  if (at?.show) return `?tab=training&view=progress&show=${at.show}${range}${at.area ? `&area=${encodeURIComponent(at.area)}` : ''}`;
  return `?tab=training&view=progress${at?.lift ? `&lift=${encodeURIComponent(at.lift)}` : ''}${range}`;
}

/** The address as this file writes it. */
export function trainingAddressSearch(a: TrainingAddress): string {
  return trainingViewSearch(a.view, { show: a.show, lift: a.lift });
}

/**
 * True when the URL names a Training place in words this file no longer
 * writes (an old view, the old `exercise`, the old tab) or asks for a place
 * this viewer may not have: the tab then rewrites the address in place, so
 * what is shown and what the address says agree.
 */
export function isStaleTrainingQuery(q: TrainingQuery, owner = false): boolean {
  if (q.tab === 'activities' || q.tab === 'vitals') return true;
  const view = q.view ?? null;
  if (view === null) return false;
  if (view === 'history' || view === 'exercises' || view === 'muscles' || view === 'body') return true;
  if (!TRAINING_VIEWS.some(v => v.id === view)) return true;
  const at = parseTrainingAddress(q, owner);
  if (at.view !== view) return true;
  if (view === 'overview') return true;
  if (view !== 'progress') return false;
  return (q.show ?? null) !== at.show || (at.show === null && (q.lift ?? null) !== at.lift) || (q.exercise ?? null) !== null;
}
