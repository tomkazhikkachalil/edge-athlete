// What a managed athlete is told when a guardian does something to their
// account (Tom, Dec 8 2026: "tell them, plainly"). Zero imports.
//
// One short, calm sentence per action, in the athlete's own second person.
// Written from the SAME record that Recent is written from (family_activity:
// kind + detail), so nothing a guardian does can be recorded for the adults
// and left unsaid to the child.
//
// Never here: a guardian's private note or reason, message or post content,
// who else manages them, or anything the adults decide between themselves
// (requests to agree, "both must agree", alerts, exports). Approvals of the
// athlete's own posts, comments, fans, asks and co-posts already have their
// own notices and are not repeated.

export interface AthleteNotice {
  title: string;
  message: string | null;
  /** Where the notice opens. */
  actionUrl: string;
}

const SETTINGS = '/settings?section=privacy';
const MESSAGES = '/messages';
const CALENDAR = '/calendar';

/** The athlete's word for a level ("Their own" is the guardian's). */
export const ATHLETE_LEVEL: Record<string, string> = {
  together: 'Together',
  heads_up: 'Heads up',
  their_own: 'Your own',
};
const ROW_WORD: Record<string, string> = {
  posts: 'Posts',
  comments: 'Comments',
  chats_kids: 'Chats with kids',
  chats_adults: 'Chats with adults',
  notifications: 'Notifications',
};

const LIVE_WATCH_WORD: Record<string, string> = { nobody: 'nobody', managers: 'your guardians only', fans: 'your fans only', everyone: 'everyone who can see your profile' };
const LIVE_LOCATION_WORD: Record<string, string> = { hidden: 'never shown', after: 'shown after the game', live: 'shown while you play' };

/** The line on the athlete's own live game: what their guardians set. Null when nothing is limited. */
export function myLiveLine(live: { watch?: unknown; location?: unknown } | null | undefined): string | null {
  if (!live) return null;
  const parts: string[] = [];
  if (typeof live.watch === 'string' && live.watch !== 'everyone' && LIVE_WATCH_WORD[live.watch]) parts.push(`Who can watch live: ${LIVE_WATCH_WORD[live.watch]}`);
  if (typeof live.location === 'string' && live.location !== 'live' && LIVE_LOCATION_WORD[live.location]) parts.push(`the place is ${LIVE_LOCATION_WORD[live.location]}`);
  if (parts.length === 0) return null;
  const text = parts.join(', ');
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}. Set by your guardian.`;
}

function clock(hhmm: unknown): string | null {
  if (typeof hhmm !== 'string' || !/^\d{2}:\d{2}/.test(hhmm)) return null;
  const h = Number(hhmm.slice(0, 2));
  const m = hhmm.slice(3, 5);
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}${m === '00' ? '' : `:${m}`} ${h < 12 ? 'am' : 'pm'}`;
}

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** The notice for one recorded action, or null when the athlete is not told. */
export function athleteNotice(kind: string, actor: string, detail: Record<string, unknown> = {}): AthleteNotice | null {
  const event = text(detail.event);
  switch (kind) {
    case 'locked':
      return {
        title: `${actor} locked your account`,
        message: 'You can still look around. Posting, comments, messages and live games are paused until it is unlocked. Nothing was deleted.',
        actionUrl: SETTINGS,
      };
    case 'unlocked':
      return { title: `${actor} unlocked your account`, message: 'Everything is back to how it was.', actionUrl: SETTINGS };
    case 'quiet_changed': {
      if (detail.off) return { title: `${actor} turned off quiet hours`, message: 'Messages reach you at any time again.', actionUrl: SETTINGS };
      const start = clock(detail.start);
      const end = clock(detail.end);
      return {
        title: start && end ? `Quiet hours are ${start} to ${end}` : 'Your quiet hours changed',
        message: `Set by ${actor}. Messages sent to you in that time arrive when it ends. A guardian's message always gets through.`,
        actionUrl: SETTINGS,
      };
    }
    case 'controls_changed': {
      const to = (detail.to && typeof detail.to === 'object' ? detail.to : {}) as Record<string, unknown>;
      const lines = Object.keys(ROW_WORD)
        .filter(row => typeof to[row] === 'string' && ATHLETE_LEVEL[to[row] as string])
        .map(row => `${ROW_WORD[row]}: ${ATHLETE_LEVEL[to[row] as string]}`);
      // The weight suggestions switch (338) is a Controls change too, with its own two words.
      if (to.weight_suggestions === 'on') lines.push('Weight suggestions: allowed. Calibrate in a workout to turn them on');
      else if (to.weight_suggestions === 'off') lines.push('Weight suggestions: off');
      // The age switch (339): what visitors to the profile see.
      if (to.show_age === 'on') lines.push('Your age: shown on your profile, as a number. Your birth date is never shown');
      else if (to.show_age === 'off') lines.push('Your age: hidden from visitors');
      return {
        title: `${actor} changed your Controls`,
        message: lines.length > 0 ? `${lines.join('. ')}.` : 'See what changed in Settings.',
        actionUrl: SETTINGS,
      };
    }
    case 'chat_joined':
      return { title: `${actor} joined one of your chats`, message: 'They can see that chat from now on. You can always see who is in it.', actionUrl: MESSAGES };
    case 'chat_declined':
      return { title: `${actor} said no to a chat`, message: 'That chat stays closed. Talk to them if you think it should be open.', actionUrl: MESSAGES };
    case 'ride_taken':
      return { title: event ? `${actor} is taking you to ${event}` : `${actor} is taking you`, message: null, actionUrl: CALENDAR };
    case 'ride_cleared':
      return { title: event ? `${actor} is no longer taking you to ${event}` : `${actor} is no longer taking you`, message: 'Your guardians are sorting out who will.', actionUrl: CALENDAR };
    case 'share_card_made':
      return {
        title: `${actor} made a link to your stats card`,
        message: typeof detail.days === 'number' ? `Anyone they send it to can see your stats card for ${detail.days} days.` : 'Anyone they send it to can see your stats card until it is turned off.',
        actionUrl: SETTINGS,
      };
    case 'share_card_off':
      return { title: `${actor} turned off the link to your stats card`, message: null, actionUrl: SETTINGS };
    case 'live_changed': {
      // The setting itself, in words: the athlete should not have to guess.
      const watch = typeof detail.watch === 'string' ? LIVE_WATCH_WORD[detail.watch] : undefined;
      const location = typeof detail.location === 'string' ? LIVE_LOCATION_WORD[detail.location] : undefined;
      if (watch) return { title: `Who can watch your live games: ${watch}`, message: `Set by ${actor}. It applies to every sport, from your next game.`, actionUrl: SETTINGS };
      if (location) return { title: `The place of your live games: ${location}`, message: `Set by ${actor}. It applies to every sport, from your next game.`, actionUrl: SETTINGS };
      return { title: `${actor} changed your live game settings`, message: null, actionUrl: SETTINGS };
    }
    case 'public_listing_changed':
      return detail.setting === 'hidden'
        ? { title: 'You are no longer shown on public team pages', message: `Set by ${actor}. Your team still sees you in the app.`, actionUrl: SETTINGS }
        : { title: 'You are shown on public team pages again', message: `Set by ${actor}. First name and last initial only.`, actionUrl: SETTINGS };
    case 'emergency_changed':
      return detail.setting === 'during_events'
        ? { title: 'Coaches can see your emergency contact during events', message: `Set by ${actor}. Only the coach of that event, from an hour before to an hour after.`, actionUrl: SETTINGS }
        : { title: 'Coaches can no longer see your emergency contact', message: `Set by ${actor}.`, actionUrl: SETTINGS };
    case 'manager_added': {
      const name = text(detail.name);
      return name ? { title: `${name} now helps manage your account`, message: 'You can see who manages your account in Settings.', actionUrl: SETTINGS } : null;
    }
    case 'manager_removed': {
      const name = text(detail.name);
      return name ? { title: `${name} no longer manages your account`, message: null, actionUrl: SETTINGS } : null;
    }
    default:
      return null;
  }
}

// ── The banner (feed, profile, Messages) ────────────────────────────────────

export interface ManagedState {
  locked: { byFirstName: string | null } | null;
  quiet: { end: string; tz: string } | null;
}

/** "America/Toronto" → "Toronto time". */
export function zoneWord(tz: string): string {
  const city = tz.split('/').pop()?.replace(/_/g, ' ').trim();
  return city && city !== 'UTC' ? `${city} time` : 'UTC';
}

/**
 * The one line a managed athlete cannot miss, or null. A lock wins over quiet
 * hours (it is the bigger fact). `tone`: a lock is a warning, quiet is calm.
 */
export function managedBanner(state: ManagedState | null | undefined): { tone: 'locked' | 'quiet'; title: string; line: string } | null {
  if (!state) return null;
  if (state.locked) {
    return {
      tone: 'locked',
      title: state.locked.byFirstName ? `Locked by ${state.locked.byFirstName}` : 'Your account is locked',
      line: 'You can still look around. Posting, comments, messages and live games are paused until a guardian unlocks it.',
    };
  }
  if (state.quiet) {
    const end = clock(state.quiet.end);
    return {
      tone: 'quiet',
      title: end ? `Quiet hours until ${end} (${zoneWord(state.quiet.tz)})` : 'Quiet hours',
      line: 'Messages sent to you now arrive when quiet hours end. A guardian\'s message always gets through.',
    };
  }
  return null;
}
