// Family console, Phase 6b and the closing phase (docs/specs/family-console.md):
// who can watch a managed athlete's live GAME, and whether the place is shown.
// One rule for every sport (Tom, Dec 8 2026): nothing here names a sport. Pure
// rules, no imports. The stored value NULL is today's behaviour ("everyone",
// "live"), so an athlete nobody set anything for is untouched.

export type LiveWatch = 'everyone' | 'fans' | 'managers' | 'nobody';
export type LiveLocation = 'live' | 'after' | 'hidden';

export const LIVE_WATCH: readonly LiveWatch[] = ['nobody', 'managers', 'fans', 'everyone'];
export const LIVE_LOCATION: readonly LiveLocation[] = ['hidden', 'after', 'live'];
export const LIVE_WATCH_LABEL: Record<LiveWatch, string> = { nobody: 'Nobody', managers: 'Managers', fans: 'Fans only', everyone: 'Everyone' };
export const LIVE_LOCATION_LABEL: Record<LiveLocation, string> = { hidden: 'Hidden', after: 'After the game', live: 'Live' };
export const LIVE_WATCH_LINE: Record<LiveWatch, string> = {
  nobody: 'Only the players in the game see them while it is live',
  managers: 'You and the other managers can watch',
  fans: 'Approved fans and managers can watch',
  everyone: 'Anyone who can open the game can watch',
};
export const LIVE_LOCATION_LINE: Record<LiveLocation, string> = {
  hidden: 'The place is never shown with their live game',
  after: 'The place shows once the game is finished',
  live: 'The place shows while they play',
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

/** The title shown in place of one that names the place. `sportName` is the
 *  sport's own display name when the caller knows it. */
export function hiddenGameTitle(sportName?: string | null): string {
  return sportName && sportName.trim() ? `${sportName.trim()} game` : 'Game';
}

/**
 * A SHARED game (one the athlete did not start, an event with many players):
 * may this viewer see the athlete in it while it is live? The game itself
 * stays as it is for everyone; only the athlete's own row is left out.
 * `isPlayer`: the viewer is in the same game. The athlete and their managers
 * always may.
 */
export function mayWatchLive(watch: LiveWatch, viewer: { isSelf: boolean; isManager: boolean; isFan: boolean; isPlayer: boolean }): boolean {
  if (viewer.isSelf || viewer.isManager || viewer.isPlayer) return true;
  if (watch === 'everyone') return true;
  if (watch === 'fans') return viewer.isFan;
  return false;
}

interface ScorecardLike {
  group_post: Record<string, unknown>;
  golf_data: Record<string, unknown>;
}

/** The same scorecard with every place the course shows through removed. */
export function stripScorecardLocation<T extends ScorecardLike>(scorecard: T, title: string = hiddenGameTitle()): T {
  return {
    ...scorecard,
    group_post: { ...scorecard.group_post, title, location: null },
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

interface StampedScorecard extends ScorecardLike {
  participants?: Array<{ participant?: { profile_id?: string | null } | null }> | null;
}

/**
 * A game's card as THIS viewer may see it wherever it is embedded (the feed,
 * a single post): the place is kept back when the family's stamp says so and
 * the viewer is not a player in it. `hidden` holds after the game too (the
 * stamp stays on the row); `after` only while it is live.
 */
export function scorecardForViewer<T extends StampedScorecard>(scorecard: T, viewerId: string | null, live: boolean): T {
  const stamp = scorecard.group_post.family_live_location as string | null | undefined;
  if (!hidesLocation(stamp, live)) return scorecard;
  const inGame = !!viewerId && (scorecard.group_post.creator_id === viewerId || (scorecard.participants ?? []).some(p => p?.participant?.profile_id === viewerId));
  return inGame ? scorecard : stripScorecardLocation(scorecard);
}
