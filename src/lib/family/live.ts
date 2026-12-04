// Family console, Phase 6b (docs/specs/family-console.md): who can watch a
// managed athlete's own live round, and whether the course is shown. Pure
// rules, no imports. The stored value NULL is today's behaviour ("everyone",
// "live"), so an athlete nobody set anything for is untouched.

export type LiveWatch = 'everyone' | 'fans' | 'managers' | 'nobody';
export type LiveLocation = 'live' | 'after' | 'hidden';

export const LIVE_WATCH: readonly LiveWatch[] = ['nobody', 'managers', 'fans', 'everyone'];
export const LIVE_LOCATION: readonly LiveLocation[] = ['hidden', 'after', 'live'];
export const LIVE_WATCH_LABEL: Record<LiveWatch, string> = { nobody: 'Nobody', managers: 'Managers', fans: 'Fans only', everyone: 'Everyone' };
export const LIVE_LOCATION_LABEL: Record<LiveLocation, string> = { hidden: 'Hidden', after: 'After the round', live: 'Live' };
export const LIVE_WATCH_LINE: Record<LiveWatch, string> = {
  nobody: 'Only the players in the round see it while it is live',
  managers: 'You and the other managers can watch',
  fans: 'Approved fans and managers can watch',
  everyone: 'Anyone who can open the round can watch',
};
export const LIVE_LOCATION_LINE: Record<LiveLocation, string> = {
  hidden: 'The course is never shown on the live round page',
  after: 'The course shows once the round is finished',
  live: 'The course shows while they play',
};

export function isLiveWatch(v: unknown): v is LiveWatch {
  return typeof v === 'string' && (LIVE_WATCH as readonly string[]).includes(v);
}
export function isLiveLocation(v: unknown): v is LiveLocation {
  return typeof v === 'string' && (LIVE_LOCATION as readonly string[]).includes(v);
}
/** Stored column → setting (NULL and anything unknown = today's behaviour). */
export function liveWatchOf(stored: unknown): LiveWatch {
  return stored === 'nobody' || stored === 'managers' || stored === 'fans' ? stored : 'everyone';
}
export function liveLocationOf(stored: unknown): LiveLocation {
  return stored === 'hidden' || stored === 'after' ? stored : 'live';
}
export const storedWatch = (w: LiveWatch) => (w === 'everyone' ? null : w);
export const storedLocation = (l: LiveLocation) => (l === 'live' ? null : l);

// The stamp itself is written by the database (329: the triggers
// family_live_stamp and family_live_restore), never by app code: a managed
// athlete's live golf round that would be public becomes participants_only
// with family_live_restore = 'public' when their guardians restricted who
// can watch OR kept the course back; family_live_watch stays NULL when
// everyone may watch. A round the athlete made private is left as it is.

/** May this viewer (not a player in it) watch a stamped round while it is live? */
export function familyWatchAllows(stampedWatch: string | null | undefined, viewer: { isManager: boolean; isFan: boolean }, stampedRestore?: string | null): boolean {
  if (stampedWatch === 'managers') return viewer.isManager;
  if (stampedWatch === 'fans') return viewer.isManager || viewer.isFan;
  // No watch stamp on a round that was public and goes back to public: only
  // the course is kept back, everyone may watch.
  if (!stampedWatch) return stampedRestore === 'public';
  return false;
}

/** Is the course kept from a viewer who is not a player or a manager? */
export function hidesLocation(stampedLocation: string | null | undefined, live: boolean): boolean {
  return stampedLocation === 'hidden' || (stampedLocation === 'after' && live);
}

export const HIDDEN_ROUND_TITLE = 'Golf round';

interface ScorecardLike {
  group_post: Record<string, unknown>;
  golf_data: Record<string, unknown>;
}

/** The same scorecard with every place the course shows through removed. */
export function stripScorecardLocation<T extends ScorecardLike>(scorecard: T): T {
  return {
    ...scorecard,
    group_post: { ...scorecard.group_post, title: HIDDEN_ROUND_TITLE, location: null },
    golf_data: {
      ...scorecard.golf_data,
      course: null,
      course_id: null,
      course_name: null,
      course_composition: null,
      weather_conditions: null,
      temperature: null,
      wind_speed: null,
    },
  };
}
