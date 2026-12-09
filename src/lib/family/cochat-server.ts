// Family console, Phase 4 (docs/specs/family-console.md): the ONE writer of
// co-chat state: conversations.cochat_for / paused_at / closed_at and
// conversation_participants.seat_for. Rules: ./cochat.ts. Routes authorise;
// this reads the facts and does the move. The chat tables take no browser
// write (325), so nothing else can change these.

import type { SupabaseClient } from '@supabase/supabase-js';
import { isKidAccount } from './controls';
import { readControlsState } from './controls-server';
import { groupNeedsSeat, oneToOneNeedsCoChat } from './cochat';

type Admin = SupabaseClient;

/** Is "Chats with adults" a SAVED Together for this athlete? Never throws:
 *  a failed read answers false here (today's first-contact hold then applies,
 *  which is the stricter door for a new adult). */
async function adultsTogether(admin: Admin, athleteId: string): Promise<boolean> {
  try {
    const state = await readControlsState(admin, athleteId);
    return !!state && state.supervised && state.saved && state.controls.chats_adults === 'together';
  } catch {
    return false;
  }
}

interface PersonFacts { id: string; isKid: boolean; isGuardian: boolean }

async function personFacts(admin: Admin, athleteId: string, ids: string[]): Promise<Map<string, PersonFacts>> {
  const out = new Map<string, PersonFacts>();
  if (ids.length === 0) return out;
  const [{ data: profiles }, { data: guardians }] = await Promise.all([
    admin.from('profiles').select('id, user_type, dob, supervision_state').in('id', ids),
    admin.from('profile_access').select('user_id').eq('profile_id', athleteId).eq('role', 'guardian').in('user_id', ids),
  ]);
  const guardianIds = new Set((guardians ?? []).map(g => g.user_id as string));
  const now = new Date();
  for (const id of ids) {
    const p = (profiles ?? []).find(row => row.id === id);
    out.set(id, {
      id,
      // No profile row read = an adult: when unsure, the stricter row.
      isKid: p ? isKidAccount(p.user_type ?? null, (p.dob as string | null) ?? null, now, p.supervision_state ?? null) : false,
      isGuardian: guardianIds.has(id),
    });
  }
  return out;
}

/** Must a one-to-one between these two be a co-chat? `athleteId` is the
 *  supervised one of the pair (null when neither is). */
export async function oneToOneCoChat(
  admin: Admin,
  aId: string,
  bId: string
): Promise<{ cochat: false } | { cochat: true; athleteId: string; adultId: string }> {
  const { data: pair } = await admin.from('profiles').select('id, supervision_state').in('id', [aId, bId]);
  const supervised = (pair ?? []).filter(p => p.supervision_state === 'supervised').map(p => p.id as string);
  // Two managed athletes are kid to kid here, whatever their ages say:
  // each one's own guardian decides through "Chats with kids".
  if (supervised.length !== 1) return { cochat: false };
  const athleteId = supervised[0];
  const adultId = athleteId === aId ? bId : aId;
  const [together, facts] = await Promise.all([
    adultsTogether(admin, athleteId),
    personFacts(admin, athleteId, [adultId]),
  ]);
  const person = facts.get(adultId);
  const needs = oneToOneNeedsCoChat({
    enabled: true,
    athleteSupervised: true,
    adultsTogether: together,
    contactIsKid: !!person?.isKid,
    contactIsGuardian: !!person?.isGuardian,
  });
  return needs ? { cochat: true, athleteId, adultId } : { cochat: false };
}

async function seatedFor(admin: Admin, conversationId: string, athleteId: string): Promise<boolean> {
  const { data } = await admin
    .from('conversation_participants')
    .select('id')
    .eq('conversation_id', conversationId)
    .eq('seat_for', athleteId)
    .is('left_at', null)
    .limit(1);
  return (data ?? []).length > 0;
}

async function notifyRequest(admin: Admin, athleteId: string, actorId: string, conversationId: string, group: boolean): Promise<void> {
  const { notifyGuardians, profileFirstName } = await import('../guardian-notify');
  const name = await profileFirstName(admin, athleteId);
  await notifyGuardians(admin, athleteId, {
    type: 'cochat_request',
    title: group ? `${name} is in a group chat with an adult. Join to open it` : `An adult and ${name} want to chat. Join to open it`,
    actionUrl: '/app/guardian',
    actorId,
    metadata: { conversation_id: conversationId, group },
  });
}

/** An existing co-chat between this athlete and this adult that has not ended. */
export async function findCoChat(admin: Admin, athleteId: string, adultId: string): Promise<string | null> {
  const { data: mine } = await admin
    .from('conversation_participants')
    .select('conversation_id, conversation:conversations!inner (id, cochat_for, closed_at)')
    .eq('profile_id', adultId)
    .eq('conversation.cochat_for', athleteId)
    .is('conversation.closed_at', null);
  return ((mine ?? [])[0]?.conversation_id as string | undefined) ?? null;
}

/**
 * Make this conversation a co-chat for the athlete (idempotent). With a
 * guardian already seated it simply stays open. Otherwise:
 *  - a NEW thread: the one who did not start it does not see it yet (the
 *    initiator can keep writing; it delivers when a guardian joins);
 *  - an EXISTING thread: paused for everyone until a guardian joins.
 * The guardians are told once, on the change.
 */
export async function openCoChat(
  admin: Admin,
  input: { conversationId: string; athleteId: string; adultId: string; initiatorId: string; isNew: boolean }
): Promise<{ waiting: boolean; paused: boolean }> {
  const { conversationId, athleteId, adultId, initiatorId, isNew } = input;
  const now = new Date().toISOString();
  const { data: conv } = await admin.from('conversations').select('cochat_for, paused_at, closed_at').eq('id', conversationId).maybeSingle();
  const wasCoChat = conv?.cochat_for === athleteId;
  if (!wasCoChat) {
    await admin.from('conversations').update({ type: 'group', cochat_for: athleteId, updated_at: now }).eq('id', conversationId);
  }
  // Either side may have left an old thread (a block lifted, or a guardian
  // declined it before): both are back in it, and it is asked for afresh,
  // like a new one, so a declined chat never reappears for the athlete.
  const { data: before } = await admin
    .from('conversation_participants')
    .select('left_at')
    .eq('conversation_id', conversationId)
    .in('profile_id', [athleteId, adultId]);
  const revived = (before ?? []).some(r => !!r.left_at);
  if (revived) {
    await admin.from('conversation_participants').update({ left_at: null }).eq('conversation_id', conversationId).in('profile_id', [athleteId, adultId]);
  }
  const fresh = isNew || revived;

  if (await seatedFor(admin, conversationId, athleteId)) {
    await admin.from('conversations').update({ paused_at: null }).eq('id', conversationId);
    await admin.from('conversation_participants').update({ held_at: null }).eq('conversation_id', conversationId).not('held_at', 'is', null);
    return { waiting: false, paused: false };
  }

  // Club-verified adults (328): the guardians pre-approved coaches at the
  // athlete's club, so the chat opens now with every guardian in it. Nobody
  // is asked; the adult is told a parent is in the chat, as on any join.
  {
    const { coachPreApproved } = await import('./safety-server');
    if (await coachPreApproved(admin, athleteId, adultId)) {
      const { data: guardians } = await admin.from('profile_access').select('user_id').eq('profile_id', athleteId).eq('role', 'guardian');
      let seated = false;
      for (const g of guardians ?? []) {
        const joined = await joinCoChat(admin, { conversationId, athleteId, guardianId: g.user_id as string });
        seated = seated || joined.ok;
      }
      if (seated) return { waiting: false, paused: false };
    }
  }

  const recipientId = initiatorId === athleteId ? adultId : athleteId;
  const { data: rows } = await admin
    .from('conversation_participants')
    .select('profile_id, held_at')
    .eq('conversation_id', conversationId)
    .in('profile_id', [athleteId, adultId]);
  const alreadyWaiting = !!conv?.paused_at || (rows ?? []).some(r => !!r.held_at);
  if (fresh) {
    await admin.from('conversation_participants').update({ held_at: now }).eq('conversation_id', conversationId).eq('profile_id', recipientId).is('held_at', null);
  } else if (!(rows ?? []).some(r => !!r.held_at)) {
    await admin.from('conversations').update({ paused_at: now }).eq('id', conversationId).is('paused_at', null);
  }
  if (!alreadyWaiting || !wasCoChat || revived) await notifyRequest(admin, athleteId, initiatorId, conversationId, false);
  return { waiting: true, paused: !fresh };
}

/**
 * A group's managed members: hold the row of each one whose guardian has to
 * be in the room first (an adult is in the group, none of their guardians
 * sits in it). Called after a group is created and after people are added.
 */
export async function holdAthletesInGroup(admin: Admin, conversationId: string, actorId: string): Promise<string[]> {
  const { data: conv } = await admin.from('conversations').select('type, cochat_for').eq('id', conversationId).maybeSingle();
  if (!conv || conv.type !== 'group' || conv.cochat_for) return [];
  const { data: rows } = await admin
    .from('conversation_participants')
    .select('profile_id, held_at, seat_for, profile:profiles (supervision_state)')
    .eq('conversation_id', conversationId)
    .is('left_at', null);
  const members = (rows ?? []).map(r => {
    const raw = (r as { profile: unknown }).profile;
    const p = (Array.isArray(raw) ? raw[0] : raw) as { supervision_state: string | null } | null;
    return { id: r.profile_id as string, held: !!r.held_at, seatFor: (r.seat_for as string | null) ?? null, supervised: p?.supervision_state === 'supervised' };
  });
  const held: string[] = [];
  for (const athlete of members.filter(m => m.supervised && !m.held)) {
    const others = members.filter(m => m.id !== athlete.id);
    const [together, facts] = await Promise.all([
      adultsTogether(admin, athlete.id),
      personFacts(admin, athlete.id, others.map(o => o.id)),
    ]);
    const needs = groupNeedsSeat({
      enabled: true,
      athleteSupervised: true,
      adultsTogether: together,
      // Another managed athlete is a kid here (see oneToOneCoChat).
      others: others.map(o => ({ isKid: o.supervised || !!facts.get(o.id)?.isKid, isGuardian: !!facts.get(o.id)?.isGuardian })),
      // Their guardian already being a member counts as the seat.
      guardianSeated: others.some(o => o.seatFor === athlete.id || !!facts.get(o.id)?.isGuardian),
    });
    if (!needs) continue;
    await admin
      .from('conversation_participants')
      .update({ held_at: new Date().toISOString() })
      .eq('conversation_id', conversationId)
      .eq('profile_id', athlete.id)
      .is('held_at', null);
    await notifyRequest(admin, athlete.id, actorId, conversationId, true);
    held.push(athlete.id);
  }
  return held;
}

export type SeatResult = { ok: true } | { ok: false; status: 404 | 409; error: string };

/** Is this conversation one the athlete is in (visible or waiting)? */
async function athleteRow(admin: Admin, conversationId: string, athleteId: string) {
  const { data } = await admin
    .from('conversation_participants')
    .select('id, left_at, held_at, conversation:conversations!inner (id, type, cochat_for, closed_at)')
    .eq('conversation_id', conversationId)
    .eq('profile_id', athleteId)
    .maybeSingle();
  if (!data) return null;
  const raw = (data as { conversation: unknown }).conversation;
  const conversation = (Array.isArray(raw) ? raw[0] : raw) as { id: string; type: string; cochat_for: string | null; closed_at: string | null };
  return { id: data.id as string, leftAt: data.left_at as string | null, heldAt: data.held_at as string | null, conversation };
}

/** A guardian takes the seat: the chat opens for the athlete. */
export async function joinCoChat(admin: Admin, input: { conversationId: string; athleteId: string; guardianId: string }): Promise<SeatResult> {
  const { conversationId, athleteId, guardianId } = input;
  const row = await athleteRow(admin, conversationId, athleteId);
  if (!row || row.leftAt || row.conversation.type !== 'group') return { ok: false, status: 404, error: 'Chat not found' };
  if (row.conversation.closed_at) return { ok: false, status: 409, error: 'This chat has ended.' };
  const oneToOne = row.conversation.cochat_for === athleteId;
  // Only a chat that is WAITING for a guardian (or already has one seated
  // for this athlete) can be joined. Any other group the athlete is in, a
  // chat between kids above all, is not a guardian's to open.
  if (!oneToOne && !row.heldAt && !(await seatedFor(admin, conversationId, athleteId))) return { ok: false, status: 404, error: 'Chat not found' };
  const now = new Date().toISOString();

  // A guardian who is already in the group (the team's manager, say) keeps
  // their row and its role; they only take the seat.
  const { data: mine } = await admin
    .from('conversation_participants')
    .select('id')
    .eq('conversation_id', conversationId)
    .eq('profile_id', guardianId)
    .maybeSingle();
  const { error: seatError } = mine
    ? await admin.from('conversation_participants').update({ seat_for: athleteId, left_at: null, held_at: null }).eq('id', mine.id)
    : await admin.from('conversation_participants').insert({ conversation_id: conversationId, profile_id: guardianId, role: 'member', seat_for: athleteId, joined_at: now });
  if (seatError) return { ok: false, status: 409, error: 'Could not join the chat. Try again.' };

  if (oneToOne) {
    await admin.from('conversations').update({ paused_at: null, updated_at: now }).eq('id', conversationId);
    await admin.from('conversation_participants').update({ held_at: null }).eq('conversation_id', conversationId).not('held_at', 'is', null);
    // The roster keeps meaning "a guardian said yes to this person".
    const { data: adult } = await admin
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conversationId)
      .is('seat_for', null)
      .neq('profile_id', athleteId)
      .limit(1)
      .maybeSingle();
    if (adult?.profile_id) {
      await admin.from('approved_contacts').upsert(
        { child_profile_id: athleteId, contact_profile_id: adult.profile_id, status: 'approved', source: 'guardian_decision', decided_by: guardianId, decided_at: now, updated_at: now },
        { onConflict: 'child_profile_id,contact_profile_id' }
      );
      const { notifyUser, profileFirstName } = await import('../guardian-notify');
      const name = await profileFirstName(admin, athleteId);
      await notifyUser(admin, adult.profile_id as string, {
        type: 'cochat_result',
        title: `A parent joined your chat with ${name}`,
        actionUrl: `/messages/${conversationId}`,
        actorId: guardianId,
        metadata: { conversation_id: conversationId, result: 'joined' },
      });
    }
  } else {
    await admin.from('conversation_participants').update({ held_at: null }).eq('id', row.id);
  }
  return { ok: true };
}

/** A guardian says no. One-to-one: both leave, the contact is denied (what
 *  Deny has always done). A group: the athlete leaves it; nobody is told. */
export async function declineCoChat(admin: Admin, input: { conversationId: string; athleteId: string; guardianId: string }): Promise<SeatResult> {
  const { conversationId, athleteId, guardianId } = input;
  const row = await athleteRow(admin, conversationId, athleteId);
  if (!row || row.conversation.type !== 'group') return { ok: false, status: 404, error: 'Chat not found' };
  // The same door as join: a co-chat, or a group waiting for (or holding) a guardian's seat.
  if (row.conversation.cochat_for !== athleteId && !row.heldAt && !(await seatedFor(admin, conversationId, athleteId))) return { ok: false, status: 404, error: 'Chat not found' };
  const now = new Date().toISOString();
  if (row.conversation.cochat_for === athleteId) {
    const { data: adult } = await admin
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conversationId)
      .is('seat_for', null)
      .neq('profile_id', athleteId)
      .limit(1)
      .maybeSingle();
    await admin.from('conversation_participants').update({ left_at: now, held_at: null }).eq('conversation_id', conversationId).is('left_at', null);
    await admin.from('conversations').update({ paused_at: null }).eq('id', conversationId);
    if (adult?.profile_id) {
      await admin.from('approved_contacts').upsert(
        { child_profile_id: athleteId, contact_profile_id: adult.profile_id, status: 'denied', source: 'guardian_decision', decided_by: guardianId, decided_at: now, updated_at: now },
        { onConflict: 'child_profile_id,contact_profile_id' }
      );
    }
  } else {
    await admin.from('conversation_participants').update({ left_at: now, held_at: null }).eq('id', row.id);
  }
  return { ok: true };
}

/** A participant left. If they held a guardian's seat and it was the last
 *  one for that athlete: a co-chat pauses; in a group the athlete's row is
 *  held again. Either way the guardians are asked again. */
export async function afterLeave(admin: Admin, conversationId: string, leaverId: string): Promise<void> {
  const { data: row } = await admin
    .from('conversation_participants')
    .select('seat_for')
    .eq('conversation_id', conversationId)
    .eq('profile_id', leaverId)
    .maybeSingle();
  const athleteId = (row?.seat_for as string | null) ?? null;
  if (!athleteId) {
    // No seat: but a guardian who was an ORDINARY member of a group counted
    // as the seat for their athlete (holdAthletesInGroup). With them gone
    // (left, or removed by the group's admin) the group is judged again: an
    // athlete left alone with an adult waits for a guardian.
    await holdAthletesInGroup(admin, conversationId, leaverId);
    return;
  }
  if (await seatedFor(admin, conversationId, athleteId)) return;
  const { data: conv } = await admin.from('conversations').select('cochat_for, closed_at').eq('id', conversationId).maybeSingle();
  if (!conv || conv.closed_at) return;
  const now = new Date().toISOString();
  if (conv.cochat_for === athleteId) {
    await admin.from('conversations').update({ paused_at: now }).eq('id', conversationId).is('paused_at', null);
    await notifyRequest(admin, athleteId, leaverId, conversationId, false);
  } else {
    await holdAthletesInGroup(admin, conversationId, leaverId);
  }
}

/**
 * "Chats with adults" was just saved as Together: the athlete's existing
 * chats follow it. One-to-one chats with an adult become paused co-chats;
 * group chats with an adult in them wait for a guardian. Best-effort.
 */
export async function sweepForTogether(admin: Admin, athleteId: string, actorId: string): Promise<void> {
  if (!(await adultsTogether(admin, athleteId))) return;
  const { data: rows } = await admin
    .from('conversation_participants')
    .select('conversation_id, conversation:conversations!inner (id, type, cochat_for, closed_at)')
    .eq('profile_id', athleteId)
    .is('left_at', null)
    .is('held_at', null);
  for (const r of rows ?? []) {
    const raw = (r as { conversation: unknown }).conversation;
    const conv = (Array.isArray(raw) ? raw[0] : raw) as { id: string; type: string; cochat_for: string | null; closed_at: string | null };
    if (conv.closed_at || conv.cochat_for) continue;
    if (conv.type === 'group') {
      await holdAthletesInGroup(admin, conv.id, actorId);
      continue;
    }
    const { data: other } = await admin
      .from('conversation_participants')
      .select('profile_id')
      .eq('conversation_id', conv.id)
      .neq('profile_id', athleteId)
      .is('left_at', null)
      .limit(1)
      .maybeSingle();
    if (!other?.profile_id) continue;
    const decision = await oneToOneCoChat(admin, athleteId, other.profile_id as string);
    if (decision.cochat) {
      await openCoChat(admin, { conversationId: conv.id, athleteId, adultId: decision.adultId, initiatorId: actorId, isNew: false });
    }
  }
}

/** The chats a guardian sits in for this athlete that are still open: what
 *  the athlete chooses from at the handover. `title` is the other people. */
export async function listOpenCoChats(admin: Admin, athleteId: string): Promise<Array<{ id: string; title: string }>> {
  const { data: convs } = await admin.from('conversations').select('id, name').eq('cochat_for', athleteId).is('closed_at', null).order('created_at', { ascending: true }).limit(50);
  const rows = convs ?? [];
  if (rows.length === 0) return [];
  const { data: people } = await admin
    .from('conversation_participants')
    .select('conversation_id, profile_id, seat_for, profile:profiles(first_name, full_name)')
    .in('conversation_id', rows.map(r => r.id as string))
    .is('left_at', null);
  return rows.map(r => {
    const names = (people ?? [])
      .filter(p => p.conversation_id === r.id && !p.seat_for && p.profile_id !== athleteId)
      .map(p => {
        const raw = (p as { profile: unknown }).profile;
        const prof = (Array.isArray(raw) ? raw[0] : raw) as { first_name: string | null; full_name: string | null } | null;
        return prof?.full_name || prof?.first_name || 'Someone';
      });
    return { id: r.id as string, title: (r.name as string | null)?.trim() || names.join(', ') || 'A chat' };
  });
}

/** The athlete took over their account: guardians leave every chat they sat
 *  in for them; nothing stays hidden. A co-chat becomes read-only history,
 *  unless the athlete chose to keep it (333, `keep`): then it simply carries
 *  on as an ordinary chat without the guardian. */
export async function endCoChatsAtHandover(admin: Admin, athleteId: string, keep: readonly string[] = []): Promise<void> {
  const now = new Date().toISOString();
  await admin.from('conversation_participants').update({ left_at: now }).eq('seat_for', athleteId).is('left_at', null);
  if (keep.length > 0) {
    // Only a chat that IS this athlete's co-chat can be kept (the filter is the check).
    await admin.from('conversations').update({ cochat_for: null, paused_at: null }).eq('cochat_for', athleteId).is('closed_at', null).in('id', [...keep]);
  }
  await admin.from('conversations').update({ closed_at: now, paused_at: null }).eq('cochat_for', athleteId).is('closed_at', null);
  await admin.from('conversation_participants').update({ held_at: null }).eq('profile_id', athleteId).not('held_at', 'is', null);
}

export interface CoChatRequestRow {
  conversationId: string;
  athleteId: string;
  group: boolean;
  /** The adult's name, or the group's. */
  title: string;
  createdAt: string;
}

/** Chats waiting for one of these athletes' guardians to join: co-chats with
 *  no guardian seated, and groups whose athlete row is held. Never throws
 *  (the queue must load); two reads however many athletes. */
export async function readCoChatRequests(admin: Admin, athleteIds: string[]): Promise<CoChatRequestRow[]> {
  if (athleteIds.length === 0) return [];
  try {
    type Member = { profile_id: string; seat_for: string | null; left_at: string | null; held_at: string | null; profile: unknown };
    const name = (m: Member | undefined) => {
      const p = (Array.isArray(m?.profile) ? m?.profile[0] : m?.profile) as { first_name: string | null; last_name: string | null; full_name: string | null } | null;
      return p?.full_name?.trim() || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'Someone';
    };
    const [{ data: coChats }, { data: heldGroups }] = await Promise.all([
      admin
        .from('conversations')
        .select('id, cochat_for, paused_at, updated_at, members:conversation_participants (profile_id, seat_for, left_at, held_at, profile:profiles (first_name, last_name, full_name))')
        .in('cochat_for', athleteIds)
        .is('closed_at', null),
      admin
        .from('conversation_participants')
        .select('conversation_id, profile_id, held_at, conversation:conversations!inner (type, name, cochat_for, closed_at)')
        .in('profile_id', athleteIds)
        .is('left_at', null)
        .not('held_at', 'is', null),
    ]);
    const out: CoChatRequestRow[] = [];
    for (const c of coChats ?? []) {
      const members = ((c as { members: Member[] | null }).members ?? []);
      const athleteId = c.cochat_for as string;
      const athlete = members.find(m => m.profile_id === athleteId);
      const adult = members.find(m => m.profile_id !== athleteId && !m.seat_for);
      const seated = members.some(m => !!m.seat_for && !m.left_at);
      if (seated || !athlete || athlete.left_at || !adult || adult.left_at) continue;
      const since = (c.paused_at as string | null) ?? athlete.held_at ?? adult.held_at ?? (c.updated_at as string);
      out.push({ conversationId: c.id as string, athleteId, group: false, title: name(adult), createdAt: since });
    }
    for (const row of heldGroups ?? []) {
      const raw = (row as { conversation: unknown }).conversation;
      const conv = (Array.isArray(raw) ? raw[0] : raw) as { type: string; name: string | null; cochat_for: string | null; closed_at: string | null } | null;
      if (!conv || conv.type !== 'group' || conv.cochat_for || conv.closed_at) continue;
      out.push({ conversationId: row.conversation_id as string, athleteId: row.profile_id as string, group: true, title: conv.name?.trim() || 'Group chat', createdAt: row.held_at as string });
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch (e) {
    console.error('[cochat] request read failed:', e);
    return [];
  }
}

/** A guardian lost their access to this athlete: they leave every chat they
 *  sat in for them. Each chat then pauses (or hides again) if that was the
 *  last seat. Best-effort. */
export async function removeGuardianSeats(admin: Admin, athleteId: string, guardianId: string): Promise<void> {
  const { data: seats } = await admin
    .from('conversation_participants')
    .select('conversation_id')
    .eq('profile_id', guardianId)
    .eq('seat_for', athleteId)
    .is('left_at', null);
  for (const seat of seats ?? []) {
    await admin
      .from('conversation_participants')
      .update({ left_at: new Date().toISOString() })
      .eq('conversation_id', seat.conversation_id)
      .eq('profile_id', guardianId);
    await afterLeave(admin, seat.conversation_id as string, guardianId);
  }
}
