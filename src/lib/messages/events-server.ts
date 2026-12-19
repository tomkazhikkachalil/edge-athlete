// ── The ONE writer and reader of a group chat's notices (migration 349) ──
// The rules are in ./notices (pure). A notice is best-effort: the rename, the
// picture, the add or the leave it records has already happened, so a failed
// write here is reported and never fails the request.
//
// Only an ordinary GROUP has notices. A one-to-one chat has nothing to
// rename or join; a co-chat (326) keeps its own rules — its name is the
// people in it, nobody is added, and its banner already says who is there.

import type { SupabaseClient } from '@supabase/supabase-js';
import { reportRouteError } from '@/lib/observability/report';
import { NOTICE_DETAIL_MAX, addedNotification, type NoticeKind } from './notices';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client's schema-agnostic alias (authz.ts)
type Admin = SupabaseClient<any, 'public', any>;

export interface ConversationEventRow {
  id: string;
  conversation_id: string;
  kind: string;
  actor_id: string | null;
  target_id: string | null;
  detail: string | null;
  created_at: string;
  actor: { id: string; first_name: string | null; last_name: string | null; full_name: string | null } | null;
  target: { id: string; first_name: string | null; last_name: string | null; full_name: string | null } | null;
}

const EVENT_SELECT = `
  id, conversation_id, kind, actor_id, target_id, detail, created_at,
  actor:profiles!conversation_events_actor_id_fkey ( id, first_name, last_name, full_name ),
  target:profiles!conversation_events_target_id_fkey ( id, first_name, last_name, full_name )
`;

/** Whether this conversation has notices at all: an ordinary group. */
export function hasNotices(conversation: { type?: string | null; cochat_for?: string | null } | null | undefined): boolean {
  return conversation?.type === 'group' && !conversation.cochat_for;
}

/** Records notices (one row each). Never throws. */
export async function recordConversationEvents(
  admin: Admin,
  conversationId: string,
  actorId: string,
  events: ReadonlyArray<{ kind: NoticeKind; targetId?: string | null; detail?: string | null }>
): Promise<void> {
  if (events.length === 0) return;
  try {
    const { error } = await admin.from('conversation_events').insert(
      events.map(e => ({
        conversation_id: conversationId,
        actor_id: actorId,
        kind: e.kind,
        target_id: e.targetId ?? null,
        detail: e.detail ? e.detail.slice(0, NOTICE_DETAIL_MAX) : null,
      }))
    );
    if (error) reportRouteError('[CHAT NOTICES] write failed:', error);
  } catch (e) {
    reportRouteError('[CHAT NOTICES] write threw:', e);
  }
}

/** The notices between two times (either end open), oldest first. At most `limit`, the newest of the window. */
export async function readConversationEvents(
  admin: Admin,
  conversationId: string,
  window: { after?: string | null; before?: string | null },
  limit = 200
): Promise<ConversationEventRow[]> {
  let query = admin.from('conversation_events').select(EVENT_SELECT).eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(limit);
  if (window.after) query = query.gte('created_at', window.after);
  if (window.before) query = query.lt('created_at', window.before);
  const { data, error } = await query;
  if (error) {
    reportRouteError('[CHAT NOTICES] read failed:', error);
    return [];
  }
  const one = <T,>(v: T | T[] | null): T | null => (Array.isArray(v) ? v[0] ?? null : v);
  return ((data ?? []) as unknown as Array<Omit<ConversationEventRow, 'actor' | 'target'> & { actor: ConversationEventRow['actor'] | ConversationEventRow['actor'][]; target: ConversationEventRow['target'] | ConversationEventRow['target'][] }>)
    .map(row => ({ ...row, actor: one(row.actor), target: one(row.target) }))
    .reverse();
}

/**
 * The one notice that is not quiet (Tom): a person who is added gets a normal
 * notification, or they may never know the chat exists. It is a `new_message`
 * bell — the type the conversation list already listens for, so the chat
 * appears in their list at once. A person the chat is held from (a managed
 * athlete waiting for a guardian, 326) is not told about a chat they cannot
 * see yet. Never throws.
 */
export async function notifyAdded(admin: Admin, args: { conversationId: string; actorId: string; addedIds: readonly string[] }): Promise<void> {
  if (args.addedIds.length === 0) return;
  try {
    const [{ data: actor }, { data: conversation }, { data: rows }] = await Promise.all([
      admin.from('profiles').select('first_name, last_name, full_name').eq('id', args.actorId).maybeSingle(),
      admin.from('conversations').select('name').eq('id', args.conversationId).maybeSingle(),
      admin.from('conversation_participants').select('profile_id').eq('conversation_id', args.conversationId).in('profile_id', [...args.addedIds]).is('left_at', null).is('held_at', null),
    ]);
    const visibleTo = ((rows ?? []) as Array<{ profile_id: string }>).map(r => r.profile_id);
    if (visibleTo.length === 0) return;
    const actorName = actor?.full_name || [actor?.first_name, actor?.last_name].filter(Boolean).join(' ') || null;
    const copy = addedNotification(actorName, (conversation as { name?: string | null } | null)?.name ?? null);
    const { error } = await admin.from('notifications').insert(
      visibleTo.map(id => ({
        user_id: id,
        type: 'new_message',
        actor_id: args.actorId,
        title: copy.title,
        message: copy.message,
        action_url: `/messages?c=${args.conversationId}`,
        is_read: false,
        metadata: { conversation_id: args.conversationId, added: true },
      }))
    );
    if (error) reportRouteError('[CHAT NOTICES] added bell failed:', error);
  } catch (e) {
    reportRouteError('[CHAT NOTICES] added bell threw:', e);
  }
}
