// The browser side of a pending text message (chat speed, Dec 18 2026): the
// one POST both the first send and a Retry make, and the two impure reads a
// component's handler may not make itself (the clock, a new id). The rules
// are in `./pending` (pure).

import { newId } from '@/lib/ids';
import type { Message, ParticipantProfile } from '@/types/messages';
import { pendingTextMessage, sendBodyOf } from './pending';

/** The sender's own bubble, with a new id and the device's time. */
export function draftTextMessage(input: { conversationId: string; sender: ParticipantProfile; content: string; parentId: string | null }): Message {
  return pendingTextMessage({ ...input, id: newId(), now: new Date().toISOString() }) as Message;
}

/** The viewer's own profile among the chat's members; a bare one when the chat has not loaded them (an own bubble draws no name). */
export function ownProfile(members: readonly ParticipantProfile[] | undefined, id: string): ParticipantProfile {
  return members?.find(p => p.id === id) ?? ({ id, first_name: null, last_name: null, full_name: null, avatar_url: null, handle: null } as ParticipantProfile);
}

export type SendResult = { ok: true; message: Message } | { ok: false; error: string };

// One conversation's sends leave IN THE ORDER THEY WERE TYPED. The bubbles
// are on screen at once and the next message can be typed and sent, but two
// POSTs in flight together are stored in whichever order the server reaches
// them — everyone else would read the second message above the first. So
// each send waits for the one before it in the same conversation.
const sendLine = new Map<string, Promise<unknown>>();

/** Sends a pending text message, after the conversation's earlier sends. Never throws: a lost connection is a failed send like any other. */
export function postPendingMessage(conversationId: string, message: Pick<Message, 'id' | 'content' | 'parent_message_id'>): Promise<SendResult> {
  const before = sendLine.get(conversationId) ?? Promise.resolve();
  const mine = before.then(() => postNow(conversationId, message));
  sendLine.set(conversationId, mine);
  void mine.then(() => {
    if (sendLine.get(conversationId) === mine) sendLine.delete(conversationId);
  });
  return mine;
}

async function postNow(conversationId: string, message: Pick<Message, 'id' | 'content' | 'parent_message_id'>): Promise<SendResult> {
  try {
    const res = await fetch(`/api/messages/${conversationId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sendBodyOf(message)),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.message) return { ok: false, error: typeof data.error === 'string' ? data.error : 'Failed to send' };
    return { ok: true, message: data.message as Message };
  } catch {
    return { ok: false, error: 'Failed to send' };
  }
}
