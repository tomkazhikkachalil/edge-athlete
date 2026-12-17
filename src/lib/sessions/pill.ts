// ── The resume pill's rules (resume pill program, Oct 12 2026) — pure ───────
// Tom: "while a workout or activity is in progress, show a small pill on
// every page … the activity type, the elapsed time counting live, and one
// key metric … tapping it opens the active session." The component
// (components/sessions/ResumePill.tsx) renders what these decide; nothing
// here touches the DOM. Two imports, both pure: the tab bar's allowlist
// (where the app's signed-in places are, minus every screen that owns its
// bottom edge) and the session-screen list the reopen prompt shares.

import type { DraftItem } from '@/lib/drafts/list';
import { showsTabBar } from '@/lib/tab-bar';
import { isSessionScreen } from './paths';
import type { SessionProgress } from './progress-store';
import { faDumbbell } from '@/lib/icons/fa/dumbbell';
import { faGolfBallTee } from '@/lib/icons/fa/golf-ball-tee';
import { faPersonWalking } from '@/lib/icons/fa/person-walking';
import type { FaIconDef } from '@/lib/icons/fa-icon';

/** The ONE thing the pill shows: the most recently touched in-progress item (the list is already newest-first) — else, from `drafts`, an unposted workout waiting for its Post (Training fixes PR 4, Oct 21 2026). */
export function pickPillSession(inProgress: ReadonlyArray<DraftItem>, drafts: ReadonlyArray<DraftItem> = []): DraftItem | null {
  return inProgress.find(i => i.state === 'in_progress') ?? drafts.find(d => d.kind === 'workout' && d.state === 'draft') ?? null;
}

/**
 * Where the pill shows: the signed-in places the tab bar knows (the same
 * allowlist at every width — a thread's composer, the event wizard and the
 * live stat strip own their bottom edge and go without), never on a
 * session's own screen, never signed out or while auth boots.
 *
 * An open conversation on `/messages` (`conversationParam`, the `c` search
 * param): under 1024 px the pill floats at the bottom, where the message box
 * is, so it goes without (Dec 16 2026: it sat over the box on a phone and on
 * an upright tablet). On a large screen the pill is under the header and stays.
 */
export function pillShows(input: { pathname: string | null | undefined; signedIn: boolean; conversationParam?: string | null; largeScreen?: boolean }): boolean {
  if (!input.signedIn) return false;
  if (isSessionScreen(input.pathname)) return false;
  return showsTabBar(input.pathname, input.largeScreen ? null : input.conversationParam);
}

/** Seconds on the clock since `clockStartAt` — derived from the timestamp, never counted (a closed app or a locked phone changes nothing). A paused recording's clock stands at `clockPausedAt`. */
export function pillElapsedS(clockStartAt: string | null, now: number, clockPausedAt?: string | null): number | null {
  if (!clockStartAt) return null;
  const t = Date.parse(clockStartAt);
  if (Number.isNaN(t)) return null;
  const paused = clockPausedAt ? Date.parse(clockPausedAt) : Number.NaN;
  const end = Number.isNaN(paused) ? now : paused;
  return Math.max(0, Math.floor((end - t) / 1000));
}

/** The one metric beside the clock, or null when there is nothing honest to say. */
export function pillMetric(item: Pick<DraftItem, 'kind'> & Partial<Pick<DraftItem, 'state'>>, progress: SessionProgress | null, formatDistance?: (m: number) => string): string | null {
  // An unposted workout: finished, waiting for its Post — the one thing to say.
  if (item.kind === 'workout' && item.state === 'draft') return 'Finish posting';
  if (item.kind === 'round') {
    const thru = progress?.holesCompleted;
    if (typeof thru !== 'number') return null;
    if (thru <= 0) return 'No scores yet';
    return typeof progress?.holesPlayed === 'number' && progress.holesPlayed > 0 ? `Thru ${thru}/${progress.holesPlayed}` : `Thru ${thru}`;
  }
  if (item.kind === 'workout') {
    const sets = progress?.setsCompleted;
    if (typeof sets !== 'number') return null;
    if (sets <= 0) return 'No sets yet';
    return `${sets} ${sets === 1 ? 'set' : 'sets'}`;
  }
  const m = progress?.distanceM;
  if (typeof m !== 'number' || !Number.isFinite(m) || !formatDistance) return null;
  return formatDistance(m);
}

export const PILL_KIND_ICON: Readonly<Record<DraftItem['kind'], FaIconDef>> = {
  round: faGolfBallTee,
  workout: faDumbbell,
  recording: faPersonWalking,
};

/** The accessible name: what it is, how long, how far. */
export function pillLabel(item: Pick<DraftItem, 'kind' | 'title'>, elapsed: string | null, metric: string | null): string {
  const what = item.kind === 'round' ? `your round at ${item.title}` : item.kind === 'workout' ? `your workout${item.title && item.title !== 'Workout' ? ` ${item.title}` : ''}` : `your ${item.title.replace(/ \(on this phone\)$/, '').toLowerCase()}`;
  const verb = metric === 'Finish posting' ? 'Finish posting ' : 'Resume ';
  return [verb + what, elapsed, metric === 'Finish posting' ? null : metric].filter(Boolean).join(' · ');
}
