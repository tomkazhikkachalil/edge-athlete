// ── A message the sender sees at once, and a message that arrives without a refetch (Dec 18 2026) ──
// Tom: group chats load and send slowly. Measured on staging: a send answered
// in about 0.9 s and the bubble waited for it; every incoming message made
// each open chat refetch the thread (about 1 s) before it drew.
//
// The rules here, pure and zero-import (the two hosts — the chat window and
// the dock's mini thread — only hold the list):
//   • the SENDER names the message's id, so the bubble on screen, the answer
//     and the live event are one message; a Retry sends the same id and can
//     never make a second message;
//   • a text message is on screen as "sending" before the server answers;
//   • a failed send stays, marked, with Retry — the words are never lost;
//   • a plain incoming text message is drawn from the live event itself and
//     the members the chat already holds; only a message that needs more
//     (media, a shared post or profile, a reply) asks the server.
//
// Types are structural so this file imports nothing.

export type PendingState = 'sending' | 'failed';

interface ProfileLike { id: string }
interface MessageLike {
  id: string;
  sender_id: string;
  type: string;
  content: string | null;
  media_url: string | null;
  shared_post_id: string | null;
  shared_profile_id: string | null;
  parent_message_id: string | null;
  created_at: string;
  pending?: PendingState;
  reply_to?: unknown;
}

/** The text message as the sender sees it before the server answers. */
export function pendingTextMessage<P extends ProfileLike>(input: { id: string; conversationId: string; sender: P; content: string; parentId: string | null; now: string }) {
  return {
    id: input.id,
    conversation_id: input.conversationId,
    sender_id: input.sender.id,
    type: 'text' as const,
    content: input.content,
    media_url: null,
    media_type: null,
    shared_post_id: null,
    shared_profile_id: null,
    parent_message_id: input.parentId,
    deleted_at: null,
    created_at: input.now,
    updated_at: input.now,
    sender: input.sender,
    reactions: [],
    pending: 'sending' as PendingState,
  };
}

/** What a pending text message sends — the first time and on every Retry: the same id. */
export function sendBodyOf(message: Pick<MessageLike, 'id' | 'content' | 'parent_message_id'>): Record<string, unknown> {
  return {
    id: message.id,
    type: 'text',
    content: message.content ?? '',
    ...(message.parent_message_id ? { parent_message_id: message.parent_message_id } : {}),
  };
}

const newestFirst = <M extends MessageLike>(list: M[]): M[] => [...list].sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

/**
 * A message joins the list (newest first): the sender's pending bubble, the
 * server's answer, or a live event — in any order. The same id is ONE
 * message: a stored copy replaces a pending one (keeping the reply preview
 * the sender's screen already built); a pending copy never replaces a stored
 * one; a second stored copy changes nothing.
 */
export function mergeMessage<M extends MessageLike>(list: M[], incoming: M): M[] {
  const at = list.findIndex(m => m.id === incoming.id);
  if (at === -1) return newestFirst([incoming, ...list]);
  const have = list[at];
  if (!have.pending) return list;
  if (incoming.pending) return list.map(m => (m.id === incoming.id ? incoming : m));
  const stored = { ...incoming, reply_to: incoming.reply_to ?? have.reply_to };
  return newestFirst(list.map(m => (m.id === incoming.id ? stored : m)));
}

/** The send failed: the bubble stays, marked. A message that is stored (the live event beat the error) is left alone. */
export function markFailed<M extends MessageLike>(list: M[], id: string): M[] {
  return list.map(m => (m.id === id && m.pending ? { ...m, pending: 'failed' as PendingState } : m));
}

/** Retry: the same bubble, sending again. */
export function markSending<M extends MessageLike>(list: M[], id: string): M[] {
  return list.map(m => (m.id === id && m.pending ? { ...m, pending: 'sending' as PendingState } : m));
}

/** The sender gave up on a failed message: it leaves their screen (it was never stored). */
export function dropPending<M extends MessageLike>(list: M[], id: string): M[] {
  return list.filter(m => !(m.id === id && m.pending));
}

/**
 * How many of the newest messages the read after a live event asks for. It
 * was 1: two messages a moment apart each read "the newest one", so the
 * first found nothing and was drawn from the bare row (no sender, its media
 * unproxied).
 */
export const EVENT_READ_LIMIT = 5;

/**
 * A live INSERT event's row as a drawn message, or null when the server must
 * be asked: anything but plain text (media is proxied per reader; a shared
 * post is privacy-checked; a reply needs its preview), or a sender the chat
 * does not hold (someone added a moment ago).
 */
export function messageFromEvent<P extends ProfileLike>(row: MessageLike, members: readonly P[]) {
  if (row.type !== 'text' || row.media_url || row.shared_post_id || row.shared_profile_id || row.parent_message_id) return null;
  const sender = members.find(p => p.id === row.sender_id);
  if (!sender) return null;
  return { ...row, sender, reactions: [], reply_to: null };
}
