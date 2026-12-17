import { faCalendarDays } from '@/lib/icons/fa/calendar-days';
import { faHouse } from '@/lib/icons/fa/house';
import { faMedal } from '@/lib/icons/fa/medal';
import { faTowerBroadcast } from '@/lib/icons/fa/tower-broadcast';
import { faUser } from '@/lib/icons/fa/user';
import type { FaIconDef } from '@/lib/icons/fa-icon';
import { SPORTS_HOME_PATH } from './sports-nav';
/**
 * The phone tab bar (Events program, phase 2b, B4 — Tom: FIVE tabs, Feed ·
 * Sports · Live · Calendar · Profile, mirroring the desktop header's places;
 * Create stays in the header at every width, Messages / Notifications stay
 * header icons). Pure: the five links and the one rule for where the bar
 * shows. `TabBar.tsx` renders it once from the root layout, below `lg`.
 *
 * Where it shows: an ALLOWLIST of signed-in places, minus the screens that
 * own their bottom edge — the scorer's screen (`/live/[id]`), a message
 * thread (the composer), the event wizard (its footer) and the BrandBar
 * funnels under /app. A route outside the list (the auth and legal pages)
 * never shows it.
 */
export interface TabBarLink {
  key: 'feed' | 'sports' | 'live' | 'calendar' | 'profile';
  path: string;
  label: string;
  icon: FaIconDef;
}

/** The header's `placeLinksWithLive` order — Live in the middle. */
export const TAB_BAR_LINKS: ReadonlyArray<TabBarLink> = [
  { key: 'feed', path: '/feed', label: 'Feed', icon: faHouse },
  { key: 'sports', path: SPORTS_HOME_PATH, label: 'Sports', icon: faMedal },
  { key: 'live', path: '/live', label: 'Live', icon: faTowerBroadcast },
  { key: 'calendar', path: '/calendar', label: 'Calendar', icon: faCalendarDays },
  { key: 'profile', path: '/athlete', label: 'Profile', icon: faUser },
];

const PLACES = ['/feed', '/sports', '/events', '/calendar', '/athlete', '/u', '/app', '/live', '/messages', '/notifications', '/settings', '/league', '/club', '/event', '/explore', '/dashboard'] as const;

/** Screens that own their bottom edge (or render BrandBar): no bar. */
// Live Activities (Oct 4 2026): the recorder owns its bottom edge (Start / Pause / Mark / Finish).
// Workout screen PR 4 (Oct 12 2026): the workout screen owns its bottom edge too (Rest · Stopwatch).
// Family console redesign (Dec 2026): the full-screen review owns its bottom edge (Reject / Send back / Approve).
const HIDDEN_PREFIXES = ['/live/', '/messages/', '/sports/events/new', '/activities/record', '/app/workout/', '/app/diag', '/app/transfer', '/app/guardian/consent', '/app/guardian/add-athlete', '/app/guardian/credentials', '/app/guardian/review'] as const;

/** Phase 4: the live stat screen owns its bottom edge too (the entry strip) — a pattern, since the id sits in the middle. */
const HIDDEN_PATTERNS: ReadonlyArray<RegExp> = [/^\/events\/[^/]+\/live$/];

/**
 * `conversationParam` is the `c` search param: an open thread on `/messages`
 * (the phone shows it full-screen) owns its bottom edge like `/messages/[id]`
 * does — the composer sits on the keyboard, not on the bar (Oct 14 2026).
 */
export function showsTabBar(pathname: string | null | undefined, conversationParam?: string | null): boolean {
  if (!pathname) return false;
  const clean = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  if (clean === '/messages' && conversationParam) return false;
  if (HIDDEN_PATTERNS.some(re => re.test(clean))) return false;
  for (const h of HIDDEN_PREFIXES) {
    if (h.endsWith('/') ? clean.startsWith(h) : clean === h || clean.startsWith(`${h}/`)) return false;
  }
  return PLACES.some(p => clean === p || clean.startsWith(`${p}/`));
}
