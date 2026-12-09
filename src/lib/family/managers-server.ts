// Family console, Phase 5 (docs/specs/family-console.md): co-managers.
// The ONE writer of a helper's abilities, a manager's alert choice, the
// "both must agree" switch, control agreements and the shared record.
// Rules: ./managers.ts. Routes authorise the ACTOR (guardian for everything
// that changes someone else); this reads the facts and does the move.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  abilitiesOf, helperSeatKept, actionNeedsAgreement, agreementWords, managerCan, type AccessFacts, type AgreementChange, type ActivityKind, type AlertChoice, type ManagerAbility,
} from './managers';

type Admin = SupabaseClient;

export interface AccessRow extends AccessFacts {
  role: string;
  label: string | null;
  athleteSupervised: boolean;
}

const ACCESS_COLUMNS = 'role, can_schedule, can_approvals, can_chats, label, alerts';

/** This person's access to this athlete, with whether the athlete is still
 *  managed. Null when they have none. A failed read answers null (closed). */
export async function readAccess(admin: Admin, userId: string, profileId: string): Promise<AccessRow | null> {
  const [{ data: row, error }, { data: profile }] = await Promise.all([
    admin.from('profile_access').select(ACCESS_COLUMNS).eq('user_id', userId).eq('profile_id', profileId).maybeSingle(),
    admin.from('profiles').select('supervision_state').eq('id', profileId).maybeSingle(),
  ]);
  if (error || !row) return null;
  return { ...(row as unknown as AccessRow), athleteSupervised: profile?.supervision_state === 'supervised' };
}

/** May this person use this ability for the athlete? (managerCan, with the reads.) */
export async function canManage(admin: Admin, userId: string, profileId: string, ability: ManagerAbility): Promise<boolean> {
  const row = await readAccess(admin, userId, profileId);
  return managerCan(row, ability, !!row?.athleteSupervised);
}

/**
 * The athletes whose held posts and comments this person may review: every
 * athlete they are a guardian of, and every MANAGED athlete they hold a
 * helper seat on with Approvals (Dec 8 2026: the review screen was empty for
 * a helper, whose card in Needs you led to it).
 */
export async function reviewableAthleteIds(admin: Admin, userId: string): Promise<string[]> {
  const { data, error } = await admin
    .from('profile_access')
    .select('profile_id, role, can_approvals')
    .eq('user_id', userId)
    .in('role', ['guardian', 'viewer']);
  if (error) throw error;
  const guardianOf = (data ?? []).filter(r => r.role === 'guardian').map(r => r.profile_id as string);
  const helperOf = (data ?? []).filter(r => r.role === 'viewer' && r.can_approvals === true).map(r => r.profile_id as string);
  if (helperOf.length === 0) return guardianOf;
  const { data: managed } = await admin.from('profiles').select('id').in('id', helperOf).eq('supervision_state', 'supervised');
  return [...new Set([...guardianOf, ...(managed ?? []).map(p => p.id as string)])];
}

/** The shared record. Best-effort: a failed write never fails the action it
 *  describes. Never put message or post content in `detail`. */
export async function recordFamilyActivity(
  admin: Admin,
  profileId: string,
  actorId: string | null,
  kind: ActivityKind,
  detail: Record<string, unknown> = {}
): Promise<void> {
  try {
    const { error } = await admin.from('family_activity').insert({ profile_id: profileId, actor_id: actorId, kind, detail });
    if (error) console.error('[managers] activity insert failed:', error);
  } catch (e) {
    console.error('[managers] activity insert failed:', e);
  }
  await tellAthlete(admin, profileId, actorId, kind, detail);
}

/**
 * The athlete is told, plainly (Tom, Dec 8 2026): written from the same
 * record as Recent, so no action is recorded for the adults and left unsaid
 * to the child. The words are athlete-notice.ts. Best-effort; never for the
 * athlete's own action, and only while they are managed.
 */
async function tellAthlete(admin: Admin, profileId: string, actorId: string | null, kind: ActivityKind, detail: Record<string, unknown>): Promise<void> {
  try {
    if (!actorId || actorId === profileId) return;
    const { athleteNotice } = await import('./athlete-notice');
    // Asked before any read: most kinds have no notice.
    if (!athleteNotice(kind, 'x', detail)) return;
    const [{ data: athlete }, actor] = await Promise.all([
      admin.from('profiles').select('supervision_state').eq('id', profileId).maybeSingle(),
      nameOf(admin, actorId),
    ]);
    if (athlete?.supervision_state !== 'supervised') return;
    const notice = athleteNotice(kind, actor, detail);
    if (!notice) return;
    const { notifyUser } = await import('../guardian-notify');
    await notifyUser(admin, profileId, {
      type: 'family_notice',
      title: notice.title,
      message: notice.message,
      actionUrl: notice.actionUrl,
      actorId,
      metadata: { kind },
    });
  } catch (e) {
    console.error('[managers] athlete notice failed:', e);
  }
}

async function nameOf(admin: Admin, userId: string): Promise<string> {
  const { data } = await admin.from('profiles').select('first_name, full_name').eq('id', userId).maybeSingle();
  return data?.first_name || data?.full_name || 'Someone';
}

export type ManagerWrite = { ok: true } | { ok: false; status: 400 | 404 | 409; error: string };

/** A guardian sets what a helper can do, and their role word. Guardians'
 *  own rows are never changed here: a guardian has every ability. */
export async function setHelper(
  admin: Admin,
  actorId: string,
  profileId: string,
  targetUserId: string,
  change: { abilities?: ManagerAbility[]; label?: string | null }
): Promise<ManagerWrite> {
  const target = await readAccess(admin, targetUserId, profileId);
  if (!target || target.role !== 'viewer') return { ok: false, status: 404, error: 'This person is not a helper for this athlete.' };
  if (!target.athleteSupervised) return { ok: false, status: 409, error: 'This athlete runs their own account now.' };
  const patch: Record<string, unknown> = {};
  if (change.abilities) {
    patch.can_schedule = change.abilities.includes('schedule');
    patch.can_approvals = change.abilities.includes('approvals');
    patch.can_chats = change.abilities.includes('chats');
  }
  if (change.label !== undefined) patch.label = change.label;
  if (Object.keys(patch).length === 0) return { ok: false, status: 400, error: 'Nothing to update' };
  const { error } = await admin.from('profile_access').update(patch).eq('user_id', targetUserId).eq('profile_id', profileId).eq('role', 'viewer');
  if (error) {
    console.error('[managers] helper update failed:', error);
    return { ok: false, status: 409, error: 'Could not save the change. Please try again.' };
  }
  // Chats switched off: they leave the chats they sat in for this athlete.
  if (change.abilities && abilitiesOf(target).includes('chats') && !change.abilities.includes('chats')) {
    try {
      const { removeGuardianSeats } = await import('./cochat-server');
      await removeGuardianSeats(admin, profileId, targetUserId);
    } catch (e) {
      console.error('[managers] seats not removed:', e);
    }
  }
  await recordFamilyActivity(admin, profileId, actorId, 'abilities_changed', {
    target: targetUserId, name: await nameOf(admin, targetUserId), abilities: change.abilities ?? abilitiesOf(target),
  });
  return { ok: true };
}

/** Any manager chooses their own notices for one athlete. */
export async function setAlerts(admin: Admin, userId: string, profileId: string, choice: AlertChoice): Promise<ManagerWrite> {
  const { data, error } = await admin
    .from('profile_access')
    .update({ alerts: choice })
    .eq('user_id', userId)
    .eq('profile_id', profileId)
    .in('role', ['guardian', 'viewer'])
    .select('user_id');
  if (error || !data?.length) return { ok: false, status: 404, error: 'Not found' };
  return { ok: true };
}

// ── How guardians decide ────────────────────────────────────────────────────

export async function readLoosenNeedsBoth(admin: Admin, profileId: string): Promise<boolean> {
  const { data } = await admin.from('athlete_family_settings').select('loosen_needs_both').eq('profile_id', profileId).maybeSingle();
  return !!data?.loosen_needs_both;
}

export async function setLoosenNeedsBoth(admin: Admin, actorId: string, profileId: string, on: boolean): Promise<ManagerWrite> {
  const { error } = await admin.from('athlete_family_settings').upsert(
    { profile_id: profileId, loosen_needs_both: on, updated_by: actorId, updated_at: new Date().toISOString() },
    { onConflict: 'profile_id' }
  );
  if (error) {
    console.error('[managers] decide switch failed:', error);
    return { ok: false, status: 409, error: 'Could not save the change. Please try again.' };
  }
  // Turning it off answers nothing that is waiting: an open request stays
  // for the other guardian to agree or decline.
  await recordFamilyActivity(admin, profileId, actorId, 'decide_switch', { on });
  return { ok: true };
}

export async function guardianCount(admin: Admin, profileId: string): Promise<number> {
  const { count } = await admin.from('profile_access').select('user_id', { count: 'exact', head: true }).eq('profile_id', profileId).eq('role', 'guardian');
  return count ?? 0;
}

export interface AgreementRow {
  id: string;
  profileId: string;
  requestedBy: string;
  /** `unlock` (328) lifts a Lock now; the other kinds are in AgreementChange. */
  change: AgreementChange;
  status: string;
  createdAt: string;
}

function toAgreement(r: Record<string, unknown>): AgreementRow {
  return {
    id: r.id as string,
    profileId: r.profile_id as string,
    requestedBy: r.requested_by as string,
    change: (r.change as AgreementRow['change']) ?? {},
    status: r.status as string,
    createdAt: r.created_at as string,
  };
}

/** One guardian's loosening waits for the other. A newer request replaces
 *  the open one (one open request per athlete). The other guardians are told. */
export async function requestAgreement(
  admin: Admin,
  actorId: string,
  profileId: string,
  change: AgreementRow['change'],
  loosened: string[]
): Promise<AgreementRow | null> {
  await admin.from('control_agreements').update({ status: 'withdrawn', decided_at: new Date().toISOString() }).eq('profile_id', profileId).eq('status', 'pending');
  const { data, error } = await admin
    .from('control_agreements')
    .insert({ profile_id: profileId, requested_by: actorId, change })
    .select('id, profile_id, requested_by, change, status, created_at')
    .single();
  if (error || !data) {
    console.error('[managers] agreement insert failed:', error);
    return null;
  }
  const { notifyGuardians, profileFirstName } = await import('../guardian-notify');
  const [actor, athlete] = await Promise.all([nameOf(admin, actorId), profileFirstName(admin, profileId)]);
  await notifyGuardians(admin, profileId, {
    type: 'control_agreement_request',
    title: `${agreementWords(change, actor, athlete).ask}. Agree?`,
    actionUrl: '/app/guardian',
    actorId,
    metadata: { agreement_id: data.id, rows: loosened },
  }, actorId);
  await recordFamilyActivity(admin, profileId, actorId, 'agreement_asked', { rows: loosened });
  return toAgreement(data);
}

export async function readAgreement(admin: Admin, id: string): Promise<AgreementRow | null> {
  const { data } = await admin.from('control_agreements').select('id, profile_id, requested_by, change, status, created_at').eq('id', id).maybeSingle();
  return data ? toAgreement(data) : null;
}

/** Open requests for these athletes (never throws: the queue must load). */
export async function readPendingAgreements(admin: Admin, profileIds: string[]): Promise<Array<AgreementRow & { requestedByName: string }>> {
  if (profileIds.length === 0) return [];
  try {
    const { data } = await admin
      .from('control_agreements')
      .select('id, profile_id, requested_by, change, status, created_at')
      .in('profile_id', profileIds)
      .eq('status', 'pending')
      .order('created_at', { ascending: true });
    const rows = (data ?? []).map(toAgreement);
    if (rows.length === 0) return [];
    const { data: people } = await admin.from('profiles').select('id, first_name, full_name').in('id', [...new Set(rows.map(r => r.requestedBy))]);
    const names = new Map((people ?? []).map(p => [p.id as string, (p.first_name || p.full_name || 'A guardian') as string]));
    return rows.map(r => ({ ...r, requestedByName: names.get(r.requestedBy) ?? 'A guardian' }));
  } catch (e) {
    console.error('[managers] agreements read failed:', e);
    return [];
  }
}

/**
 * The OTHER guardian answers. Agree applies the stored change (compare and
 * set on the status, so two answers cannot both land). The asker cannot
 * answer their own request.
 */
export async function decideAgreement(
  admin: Admin,
  actorId: string,
  agreement: AgreementRow,
  agree: boolean
): Promise<{ ok: true } | { ok: false; reason: 'own' | 'gone' | 'failed' }> {
  if (agreement.requestedBy === actorId) return { ok: false, reason: 'own' };
  const { data: claimed } = await admin
    .from('control_agreements')
    .update({ status: agree ? 'agreed' : 'declined', decided_by: actorId, decided_at: new Date().toISOString() })
    .eq('id', agreement.id)
    .eq('status', 'pending')
    .select('id');
  if (!claimed?.length) return { ok: false, reason: 'gone' };
  if (agree) {
    const result = await applyAgreed(admin, agreement);
    if (!result.ok) {
      await admin.from('control_agreements').update({ status: 'pending', decided_by: null, decided_at: null }).eq('id', agreement.id);
      return { ok: false, reason: 'failed' };
    }
  }
  const { notifyUser, profileFirstName } = await import('../guardian-notify');
  const [actor, athlete] = await Promise.all([nameOf(admin, actorId), profileFirstName(admin, agreement.profileId)]);
  const words = agreementWords(agreement.change, actor, athlete);
  await notifyUser(admin, agreement.requestedBy, {
    type: 'control_agreement_result',
    title: agree ? `${actor} agreed. ${words.agreed}` : `${actor} said not yet to ${words.notYet}`,
    actionUrl: `/app/guardian/athlete/${agreement.profileId}`,
    actorId,
    metadata: { profile_id: agreement.profileId, agreement_id: agreement.id, agreed: agree },
  });
  await recordFamilyActivity(admin, agreement.profileId, actorId, agree ? 'agreement_agreed' : 'agreement_declined');
  return { ok: true };
}

/** The agreed change, applied as the one who asked. Each kind has ONE writer. */
async function applyAgreed(admin: Admin, agreement: AgreementRow): Promise<{ ok: boolean }> {
  const { change, requestedBy, profileId } = agreement;
  if (change.unlock) return (await import('./safety-server')).liftLock(admin, requestedBy, profileId);
  if (change.switchOff) return setLoosenNeedsBoth(admin, requestedBy, profileId, false);
  if (change.clubVerified) return (await import('./safety-server')).setClubVerified(admin, requestedBy, profileId, change.clubVerified);
  if (change.quietOff) return (await import('./safety-server')).setQuietHours(admin, requestedBy, profileId, null);
  if (change.publicListing) return (await import('./safety-server')).setPublicListing(admin, requestedBy, profileId, change.publicListing);
  if (change.removeGuardian) {
    const out = await removeManagerSeat(admin, requestedBy, profileId, change.removeGuardian);
    return { ok: out.ok };
  }
  return (await import('./controls-server')).applyControls(admin, requestedBy, profileId, change as never);
}

/** Does an action that is not a Controls change wait for the other guardian? */
export async function waitsForOtherGuardian(admin: Admin, profileId: string): Promise<boolean> {
  const [switchOn, count] = await Promise.all([readLoosenNeedsBoth(admin, profileId), guardianCount(admin, profileId)]);
  return actionNeedsAgreement({ switchOn, guardianCount: count });
}

/**
 * Remove a guardian's or a helper's seat: the ONE writer (the route, and an
 * agreed request). Never the last guardian. Audit first (append-only), then
 * the row; open requests are withdrawn, their rides open again, they leave
 * the co-chats they sat in.
 */
export async function removeManagerSeat(
  admin: Admin,
  actorId: string,
  profileId: string,
  targetUserId: string
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
  const { data: accessRows } = await admin.from('profile_access').select('user_id, role').eq('profile_id', profileId).in('role', ['guardian', 'viewer']);
  const rows = accessRows ?? [];
  const target = rows.find(g => g.user_id === targetUserId);
  if (!target) return { ok: false, status: 404, error: 'That person is not a guardian of this athlete.' };
  if (target.role === 'guardian' && rows.filter(g => g.role === 'guardian').length <= 1) {
    return { ok: false, status: 409, error: 'A supervised profile must always have a guardian. Invite a co-guardian first, or withdraw consent to delete the profile.' };
  }
  const { error: auditError } = await admin.from('profile_access_audit').insert({
    profile_id: profileId, user_id: targetUserId, action: 'revoked', old_role: target.role, actor_id: actorId,
  });
  if (auditError) console.error('[managers] revoke audit insert failed:', auditError);
  const { error: deleteError, count } = await admin
    .from('profile_access')
    .delete({ count: 'exact' })
    .eq('profile_id', profileId)
    .eq('user_id', targetUserId)
    .eq('role', target.role);
  if (deleteError || !count) {
    console.error('[managers] revoke delete failed:', deleteError);
    return { ok: false, status: 500, error: 'Could not remove the guardian. Please try again.' };
  }
  const { data: gone } = await admin.from('profiles').select('first_name, full_name').eq('id', targetUserId).maybeSingle();
  // A request that waited on (or came from) a guardian who is gone answers nothing.
  await admin.from('control_agreements').update({ status: 'withdrawn', decided_at: new Date().toISOString() }).eq('profile_id', profileId).eq('status', 'pending');
  // 329: what they were taking the athlete to is open again.
  await (await import('./rides-server')).clearRidesFor(admin, profileId, targetUserId);
  await recordFamilyActivity(admin, profileId, actorId, 'manager_removed', { target: targetUserId, name: gone?.first_name || gone?.full_name || 'someone' });
  // Co-chat (326): they leave the chats they sat in for this athlete.
  try {
    await (await import('./cochat-server')).removeGuardianSeats(admin, profileId, targetUserId);
  } catch (e) {
    console.error('[managers] co-chat seats not removed:', e);
  }
  return { ok: true };
}

// ── The Managers screen ─────────────────────────────────────────────────────

export interface RecentRow { id: string; kind: string; actorName: string; detail: Record<string, unknown>; createdAt: string }

export async function readRecent(admin: Admin, profileId: string, limit = 12): Promise<RecentRow[]> {
  const { data } = await admin
    .from('family_activity')
    .select('id, actor_id, kind, detail, created_at')
    .eq('profile_id', profileId)
    .order('created_at', { ascending: false })
    .limit(limit);
  const rows = data ?? [];
  const actorIds = [...new Set(rows.map(r => r.actor_id as string | null).filter((v): v is string => !!v))];
  const { data: people } = actorIds.length
    ? await admin.from('profiles').select('id, first_name, full_name').in('id', actorIds)
    : { data: [] as Array<{ id: string; first_name: string | null; full_name: string | null }> };
  const names = new Map((people ?? []).map(p => [p.id as string, (p.first_name || p.full_name || 'Someone') as string]));
  return rows.map(r => ({
    id: r.id as string,
    kind: r.kind as string,
    actorName: (r.actor_id && names.get(r.actor_id as string)) || 'Someone',
    detail: (r.detail as Record<string, unknown>) ?? {},
    createdAt: r.created_at as string,
  }));
}

/**
 * After a helper seat was written: is it inside the cap, counted in the
 * order the seats were granted? False = the caller takes its seat back.
 * A failed read keeps the seat (the route's own check already passed).
 */
export async function helperSeatHolds(admin: Admin, profileId: string, userId: string, cap: number): Promise<boolean> {
  const { data, error } = await admin.from('profile_access').select('user_id, granted_at, id').eq('profile_id', profileId).eq('role', 'viewer').order('granted_at', { ascending: true }).order('id', { ascending: true });
  if (error) return true;
  return helperSeatKept((data ?? []).map(r => r.user_id as string), userId, cap);
}
