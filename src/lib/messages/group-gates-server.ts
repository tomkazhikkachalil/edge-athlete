// Server half of group-gates.ts: reads the facts and answers with the
// refusal (status + words) or null. Used by both group doors.

import type { SupabaseClient } from '@supabase/supabase-js';
import { COPY } from '../copy';
import type { MessagingPermission } from '../supervised-gates';
import { firstGroupRefusal, type GroupCandidate, type GroupGateRefusal } from './group-gates';

export const GUARDIAN_BLOCK_COPY = "Your guardian's messaging setting doesn't allow this conversation.";

const REFUSAL: Record<GroupGateRefusal, { status: number; error: string }> = {
  blocked: { status: 403, error: 'Cannot message one or more selected users' },
  departed: { status: 404, error: COPY.ACCOUNT.DEPARTED_DM },
  not_accepting: { status: 403, error: 'One or more selected users are not accepting messages from you' },
  guardian_setting: { status: 403, error: GUARDIAN_BLOCK_COPY },
  needs_guardian_ok: {
    status: 403,
    error: "One of these athletes is managed by a guardian who hasn't approved you yet. Message them directly first.",
  },
  blocked_by_member: { status: 403, error: 'Cannot add one or more selected users to this group' },
};

/**
 * May `adderId` put `memberIds` into a group? `existingMemberIds` = the
 * people already in it (empty when the group is being created).
 * memberIds must already be validated UUIDs, without the adder.
 */
export async function checkGroupMembers(
  admin: SupabaseClient,
  adderId: string,
  memberIds: readonly string[],
  existingMemberIds: readonly string[] = []
): Promise<{ status: number; error: string } | null> {
  if (memberIds.length === 0) return null;
  const ids = [...memberIds];
  const idList = ids.join(',');

  const [{ data: adderRow }, { data: profiles }, { data: blocks }, { data: iFollowRows }, { data: followMeRows }, { data: existingSupervised }] =
    await Promise.all([
      admin.from('profiles').select('supervision_state, messaging_permission').eq('id', adderId).maybeSingle(),
      admin.from('profiles').select('id, messaging_permission, departed_at, supervision_state').in('id', ids),
      admin
        .from('user_blocks')
        .select('blocker_id, blocked_id')
        .or(`and(blocker_id.eq.${adderId},blocked_id.in.(${idList})),and(blocked_id.eq.${adderId},blocker_id.in.(${idList}))`), // hardening-ok: session UUID + validated UUID list
      admin.from('follows').select('following_id').eq('follower_id', adderId).in('following_id', ids).eq('status', 'accepted'),
      admin.from('follows').select('follower_id').eq('following_id', adderId).in('follower_id', ids).eq('status', 'accepted'),
      existingMemberIds.length > 0
        ? admin.from('profiles').select('id').in('id', [...existingMemberIds]).eq('supervision_state', 'supervised')
        : Promise.resolve({ data: [] as { id: string }[] }),
    ]);

  const adder = {
    supervised: adderRow?.supervision_state === 'supervised',
    permission: ((adderRow?.messaging_permission as MessagingPermission | null) || 'everyone') as MessagingPermission,
  };
  const blockedWithAdder = new Set((blocks || []).map(b => (b.blocker_id === adderId ? b.blocked_id : b.blocker_id)));
  const iFollow = new Set((iFollowRows || []).map(f => f.following_id));
  const followsMe = new Set((followMeRows || []).map(f => f.follower_id));

  // Supervised children among the people being added: their ledger row for
  // the adder, and whether the adder is their guardian.
  const supervisedIds = (profiles || []).filter(p => p.supervision_state === 'supervised').map(p => p.id as string);
  const [{ data: ledgerRows }, { data: guardianRows }] = supervisedIds.length > 0
    ? await Promise.all([
        admin.from('approved_contacts').select('child_profile_id, status').eq('contact_profile_id', adderId).in('child_profile_id', supervisedIds),
        admin.from('profile_access').select('profile_id').eq('user_id', adderId).eq('role', 'guardian').in('profile_id', supervisedIds),
      ])
    : [{ data: [] as { child_profile_id: string; status: string }[] }, { data: [] as { profile_id: string }[] }];
  const ledger = new Map((ledgerRows || []).map(r => [r.child_profile_id, r.status as 'approved' | 'denied']));
  const guardianOf = new Set((guardianRows || []).map(r => r.profile_id));

  // Blocks between the people being added and a supervised child already in.
  const childIds = (existingSupervised || []).map(r => r.id as string);
  const blockedWithChild = new Set<string>();
  if (childIds.length > 0) {
    const childList = childIds.join(',');
    const { data: childBlocks } = await admin
      .from('user_blocks')
      .select('blocker_id, blocked_id')
      .or(`and(blocker_id.in.(${childList}),blocked_id.in.(${idList})),and(blocked_id.in.(${childList}),blocker_id.in.(${idList}))`); // hardening-ok: DB-sourced + validated UUID lists
    const children = new Set(childIds);
    for (const b of childBlocks || []) blockedWithChild.add(children.has(b.blocker_id) ? b.blocked_id : b.blocker_id);
  }

  const byId = new Map((profiles || []).map(p => [p.id as string, p]));
  const candidates: (GroupCandidate & { id: string })[] = ids.map(id => {
    const p = byId.get(id);
    return {
      id,
      // An id with no profile row is treated as gone.
      departed: !p || !!p.departed_at,
      permission: ((p?.messaging_permission as MessagingPermission | null) || 'everyone') as MessagingPermission,
      adderFollowsThem: iFollow.has(id),
      theyFollowAdder: followsMe.has(id),
      blockedWithAdder: blockedWithAdder.has(id),
      supervised: p?.supervision_state === 'supervised',
      adderIsGuardian: guardianOf.has(id),
      contactStatus: ledger.get(id) ?? null,
      blockedWithSupervisedMember: blockedWithChild.has(id),
    };
  });

  const found = firstGroupRefusal(adder, candidates);
  return found ? REFUSAL[found.refusal] : null;
}
