// ── A group chat's notices and its picture (Tom, Dec 18 2026) ──
// Pure and zero-import: the words of a notice, where a notice sits among the
// messages, and whose faces stand in for a group with no picture.
//
// Tom's rules:
//   • a notice appears in the chat when the name changes, the picture
//     changes, a person is added, removed, or leaves;
//   • notices are QUIET: never unread, never a bell — except that a person
//     who is ADDED gets a normal notification (or they may never know the
//     chat exists);
//   • the picture is the admins' (the name's rule); a group with no picture
//     shows its members' photos.
//
// A notice is a row of `conversation_events` (migration 349), not a message.

export const NOTICE_KINDS = ['renamed', 'picture_changed', 'picture_removed', 'added', 'removed', 'left'] as const;
export type NoticeKind = (typeof NOTICE_KINDS)[number];

interface NameLike { first_name?: string | null; last_name?: string | null; full_name?: string | null }

export interface ChatNoticeLike {
  id: string;
  kind: string;
  actor_id: string | null;
  target_id: string | null;
  detail: string | null;
  created_at: string;
  actor?: NameLike | null;
  target?: NameLike | null;
}

/** The longest group name a notice repeats (the table's own cap is 200). */
export const NOTICE_DETAIL_MAX = 200;

const nameOf = (p: NameLike | null | undefined): string | null => {
  const name = p?.full_name?.trim() || [p?.first_name, p?.last_name].filter(Boolean).join(' ').trim();
  return name || null;
};

/**
 * The line a notice draws, for this viewer ("You" where it is them). A person
 * whose account is gone is "Someone". Null for a kind this build does not
 * know (a newer server): it draws nothing rather than a wrong line.
 */
export function noticeText(event: ChatNoticeLike, viewerId: string): string | null {
  const byMe = !!event.actor_id && event.actor_id === viewerId;
  const actor = byMe ? 'You' : nameOf(event.actor) ?? 'Someone';
  const toMe = !!event.target_id && event.target_id === viewerId;
  const target = toMe ? 'you' : nameOf(event.target) ?? 'someone';
  switch (event.kind) {
    case 'renamed':
      return event.detail ? `${actor} named the group "${event.detail}"` : `${actor} changed the group name`;
    case 'picture_changed':
      return `${actor} changed the group picture`;
    case 'picture_removed':
      return `${actor} removed the group picture`;
    case 'added':
      return `${actor} added ${target}`;
    case 'removed':
      return `${actor} removed ${target}`;
    case 'left':
      return `${actor} left the group`;
    default:
      return null;
  }
}

/** The bell a person gets when they are added (the one notice that is not quiet). */
export function addedNotification(actorName: string | null, groupName: string | null): { title: string; message: string } {
  const who = actorName?.trim() || 'Someone';
  const group = groupName?.trim();
  return { title: group ? `${who} added you to ${group}` : `${who} added you to a group chat`, message: 'Open the chat to say hello' };
}

/** A rename worth a notice: a real change to a name with something in it. The stored name, trimmed and capped; null = no notice. */
export function renameDetail(before: string | null | undefined, after: unknown): string | null {
  if (typeof after !== 'string') return null;
  const next = after.trim().slice(0, NOTICE_DETAIL_MAX);
  if (!next || next === (before ?? '').trim()) return null;
  return next;
}

export type TimelineItem<M, E> = { kind: 'message'; message: M } | { kind: 'notice'; notice: E };

/**
 * Messages and notices as one list, oldest first, by time. A notice the same
 * instant as a message sits after it. Both lists come in any order.
 */
export function chatTimeline<M extends { id: string; created_at: string }, E extends { id: string; created_at: string }>(messages: readonly M[], notices: readonly E[]): Array<TimelineItem<M, E>> {
  const items: Array<TimelineItem<M, E> & { at: number; rank: number }> = [
    ...messages.map(message => ({ kind: 'message' as const, message, at: new Date(message.created_at).getTime(), rank: 0 })),
    ...notices.map(notice => ({ kind: 'notice' as const, notice, at: new Date(notice.created_at).getTime(), rank: 1 })),
  ];
  items.sort((a, b) => a.at - b.at || a.rank - b.rank);
  return items.map(item => (item.kind === 'message' ? { kind: 'message', message: item.message } : { kind: 'notice', notice: item.notice }));
}

/** One more notice into the list a chat holds: the same id is the same notice. */
export function mergeNotices<E extends { id: string }>(have: readonly E[], more: readonly E[]): E[] {
  const seen = new Set(have.map(e => e.id));
  const fresh = more.filter(e => !seen.has(e.id));
  return fresh.length === 0 ? (have as E[]) : [...have, ...fresh];
}

/** The edge, in pixels, of the square a group's picture is stored as. */
export const GROUP_PICTURE_EDGE = 512;

/** The centre square of a picture: what a round frame shows of it. */
export function centreSquare(width: number, height: number): { x: number; y: number; size: number } {
  const size = Math.max(1, Math.floor(Math.min(width, height)));
  return { x: Math.max(0, Math.floor((width - size) / 2)), y: Math.max(0, Math.floor((height - size) / 2)), size };
}

/** How many faces stand in for a group with no picture. */
export const GROUP_FACES_MAX = 3;

interface MemberLike { profile_id: string; left_at?: string | null; profile?: { avatar_url?: string | null } | null }

/**
 * The members whose faces stand in for a group with no picture: up to three,
 * the OTHER members before the viewer (your own face tells you nothing about
 * which chat it is), those with a photo before those without. Stable: the
 * order the chat lists its members in.
 */
export function groupFaces<P extends MemberLike>(participants: readonly P[] | null | undefined, viewerId: string): P[] {
  const active = (participants ?? []).filter(p => !p.left_at);
  const others = active.filter(p => p.profile_id !== viewerId);
  const mine = active.filter(p => p.profile_id === viewerId);
  const withPhoto = (list: P[]) => [...list.filter(p => !!p.profile?.avatar_url), ...list.filter(p => !p.profile?.avatar_url)];
  return [...withPhoto(others), ...mine].slice(0, GROUP_FACES_MAX);
}
