// Family console, Phase 4 (docs/specs/family-console.md): co-chat.
// With "Chats with adults" at Together, an adult reaches a managed athlete
// only in a chat a guardian sits in. Pure rules, no imports.

/** Does a ONE-TO-ONE chat between this athlete and this person have to be a
 *  co-chat? Tom, Dec 3–4 2026: either direction; a kid (under 16) and the
 *  athlete's own guardian never count. A follow is NO exception (Tom, Dec 4:
 *  reversed, because the presets' messaging setting only lets followers in,
 *  so the exception left nothing for co-chat to cover). */
export function oneToOneNeedsCoChat(input: {
  /** The redesign is on (without it a guardian has no screen to join from). */
  enabled: boolean;
  athleteSupervised: boolean;
  /** A guardian SAVED Controls and "Chats with adults" is Together. */
  adultsTogether: boolean;
  contactIsKid: boolean;
  contactIsGuardian: boolean;
}): boolean {
  if (!input.enabled || !input.athleteSupervised || !input.adultsTogether) return false;
  return !input.contactIsKid && !input.contactIsGuardian;
}

/** Does a GROUP need one of this athlete's guardians in it before the
 *  athlete can see it? Any adult in the group who is not their guardian
 *  (Tom, Dec 4: all groups). A follow is no exception here. */
export function groupNeedsSeat(input: {
  enabled: boolean;
  athleteSupervised: boolean;
  adultsTogether: boolean;
  /** Members other than the athlete: are they a kid, are they the athlete's guardian. */
  others: Array<{ isKid: boolean; isGuardian: boolean }>;
  guardianSeated: boolean;
}): boolean {
  if (!input.enabled || !input.athleteSupervised || !input.adultsTogether) return false;
  if (input.guardianSeated) return false;
  return input.others.some(o => !o.isKid && !o.isGuardian);
}

export interface CoChatState {
  cochat_for?: string | null;
  paused_at?: string | null;
  closed_at?: string | null;
}

/** Why nobody can send, or null when they can. Closed wins over paused. */
export function sendRefusal(chat: CoChatState): { code: 'cochat_closed' | 'cochat_paused'; error: string } | null {
  if (chat.closed_at) return { code: 'cochat_closed', error: 'This chat has ended.' };
  if (chat.paused_at) return { code: 'cochat_paused', error: 'This chat is paused until a parent joins.' };
  return null;
}

export interface CoChatMember {
  profile_id: string;
  seat_for?: string | null;
  held_at?: string | null;
  /** 328: staff at a club whose roster the athlete is on. */
  club_verified?: boolean;
  profile?: { first_name?: string | null; full_name?: string | null } | null;
}

const first = (m: CoChatMember | undefined, fallback: string) =>
  m?.profile?.first_name?.trim() || m?.profile?.full_name?.trim().split(/\s+/)[0] || fallback;
const full = (m: CoChatMember | undefined, fallback: string) =>
  m?.profile?.full_name?.trim() || m?.profile?.first_name?.trim() || fallback;

function list(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Who is who in a one-to-one co-chat (conversations.cochat_for set). */
export function coChatRoles(chat: CoChatState, members: CoChatMember[]) {
  const athlete = members.find(m => m.profile_id === chat.cochat_for);
  const guardians = members.filter(m => !!m.seat_for);
  const adult = members.find(m => m.profile_id !== chat.cochat_for && !m.seat_for);
  return { athlete, guardians, adult };
}

/** The thread's header (design screen 6): the adult's name, and who else is
 *  in it from the viewer's side ("With Maya and you"). */
export function coChatHeader(chat: CoChatState, members: CoChatMember[], viewerId: string): { title: string; subtitle: string } | null {
  if (!chat.cochat_for) return null;
  const { athlete, guardians, adult } = coChatRoles(chat, members);
  const others = [athlete, ...guardians, adult]
    .filter((m): m is CoChatMember => !!m && m !== adult)
    .map(m => (m.profile_id === viewerId ? 'you' : first(m, 'a member')));
  // "you" reads best last.
  others.sort((a, b) => Number(a === 'you') - Number(b === 'you'));
  const title = adult?.profile_id === viewerId ? full(athlete, 'Chat') : full(adult, 'Chat');
  const withNames = adult?.profile_id === viewerId ? others.filter(n => n !== first(athlete, '')) : others;
  return { title, subtitle: withNames.length ? `With ${list(withNames)}` : '' };
}

/** The line under the header. Null when there is nothing to say. */
export function coChatBanner(chat: CoChatState, members: CoChatMember[], viewerId: string): { tone: 'ok' | 'wait'; text: string } | null {
  const seated = members.filter(m => !!m.seat_for);
  if (chat.cochat_for) {
    const { athlete } = coChatRoles(chat, members);
    const name = first(athlete, 'them');
    if (chat.closed_at) {
      return { tone: 'wait', text: viewerId === chat.cochat_for ? 'This chat ended when you took over your account. You can start a new one.' : 'This chat has ended.' };
    }
    if (seated.length === 0) {
      return { tone: 'wait', text: viewerId === chat.cochat_for ? 'Waiting for a parent to join. Nobody can reply until one does.' : `Waiting for a parent to join. ${name} sees this chat once one does.` };
    }
    if (chat.paused_at) return { tone: 'wait', text: 'Paused until a parent joins.' };
    if (seated.some(m => m.profile_id === viewerId)) return { tone: 'ok', text: `Adults only reach ${name} with you in the chat` };
    return { tone: 'ok', text: viewerId === chat.cochat_for ? `${list(seated.map(m => first(m, 'A parent')))} is in this chat with you` : `A parent is in this chat with ${name}` };
  }
  // An ordinary group: say so when parents are present.
  if (seated.length > 0 && !seated.some(m => m.profile_id === viewerId)) return { tone: 'ok', text: 'Parents are in this chat' };
  if (seated.some(m => m.profile_id === viewerId)) return { tone: 'ok', text: 'You are here as a parent. You see the whole group.' };
  return null;
}

/** The small word after a sender's name on a bubble. */
export function bubbleRole(member: CoChatMember | undefined, opts: { isCoach?: boolean } = {}): string | null {
  if (member?.seat_for) return 'Guardian';
  return opts.isCoach || member?.club_verified ? 'Coach' : null;
}

export const COCHAT_PLACEHOLDER = 'Message the group';

/** The guardian's Needs you card. */
export function requestLine(input: { athleteFirstName: string; group: boolean; title: string }): { title: string; detail: string } {
  return input.group
    ? {
        title: `${input.athleteFirstName} is in a group chat with an adult`,
        detail: `"${input.title}". ${input.athleteFirstName} sees it once you join. You will see the whole group.`,
      }
    : {
        title: `${input.title} and ${input.athleteFirstName} want to chat`,
        detail: `Join the chat to open it. You see everything said in it.`,
      };
}
