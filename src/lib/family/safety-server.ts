// Family console, Phase 6a (328, docs/specs/family-console.md): the ONE
// writer for Lock now, quiet hours and the club-verified setting, and the
// readers the gates use. Rules: ./safety.ts. Relative imports only (the e2e
// suite imports this file).

import type { SupabaseClient } from '@supabase/supabase-js';
import { FEATURE_FLAGS } from '../features';
import {
  LOCKED_SETTINGS,
  isClubVerified,
  isClubVerifiedSetting,
  messageWaits,
  parseQuietHours,
  parseSnapshot,
  unlockNeedsAgreement,
  type ClubVerifiedSetting,
  type MembershipFacts,
  type QuietHours,
} from './safety';
import { publicListingOf, storedPublicListing, type PublicListing } from './public-listing';
import { familyWatchAllows, hidesLocation, mayWatchLive, liveLocationOf, liveWatchOf, storedLocation, storedWatch, type LiveLocation, type LiveWatch } from './live';
import { isEmergencySetting, type EmergencySetting } from './rides';
import { guardianCount, readLoosenNeedsBoth, recordFamilyActivity, requestAgreement } from './managers-server';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- schema-agnostic admin client, as the other family writers
type Admin = SupabaseClient<any, 'public', any>;

const enabled = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;

export type SafetyWrite = { ok: true; waiting?: boolean } | { ok: false; status: 400 | 404 | 409 | 500; error: string };

async function nameOf(admin: Admin, id: string): Promise<string> {
  const { data } = await admin.from('profiles').select('first_name, full_name').eq('id', id).maybeSingle();
  return (data?.first_name || data?.full_name || 'A guardian') as string;
}

// ── Lock now ────────────────────────────────────────────────────────────────

export interface LockState { lockedBy: string | null; lockedAt: string }

/** The lock on this athlete, or null. Never throws. NOT behind the switch
 *  (Dec 8 2026): a lock that exists holds whatever build is serving; with no
 *  row the answer is null, which is what the switch-off build always said. */
export async function readLock(admin: Admin, profileId: string): Promise<LockState | null> {
  try {
    const { data } = await admin.from('athlete_locks').select('locked_by, locked_at').eq('profile_id', profileId).maybeSingle();
    return data ? { lockedBy: (data.locked_by as string | null) ?? null, lockedAt: data.locked_at as string } : null;
  } catch {
    return null;
  }
}

export async function isLocked(admin: Admin, profileId: string): Promise<boolean> {
  return !!(await readLock(admin, profileId));
}

async function tellGuardians(admin: Admin, profileId: string, actorId: string, title: string): Promise<void> {
  const { notifyGuardians } = await import('../guardian-notify');
  await notifyGuardians(admin, profileId, {
    type: 'safety_alert',
    title,
    actionUrl: `/app/guardian/athlete/${profileId}`,
    actorId,
    metadata: { profile_id: profileId, lock: true },
  }, actorId);
}

/** Lock: the settings from before are kept, the profile closes, messages stop. */
export async function lockAthlete(admin: Admin, actorId: string, profileId: string): Promise<SafetyWrite> {
  const { data: profile } = await admin.from('profiles').select('visibility, messaging_permission, supervision_state, first_name').eq('id', profileId).maybeSingle();
  if (!profile || profile.supervision_state !== 'supervised') return { ok: false, status: 409, error: 'Only a managed athlete can be locked.' };
  const { error } = await admin.from('athlete_locks').insert({
    profile_id: profileId,
    locked_by: actorId,
    snapshot: { visibility: profile.visibility ?? null, messaging_permission: profile.messaging_permission ?? null },
  });
  // 23505: already locked. The first lock's snapshot is the one to keep.
  if (error && error.code === '23505') return { ok: true };
  if (error) {
    console.error('[safety] lock failed:', error);
    return { ok: false, status: 500, error: 'Could not lock the account. Please try again.' };
  }
  const { error: setError } = await admin.from('profiles').update({ ...LOCKED_SETTINGS }).eq('id', profileId);
  if (setError) {
    console.error('[safety] lock settings failed:', setError);
    await admin.from('athlete_locks').delete().eq('profile_id', profileId);
    return { ok: false, status: 500, error: 'Could not lock the account. Please try again.' };
  }
  // Nothing that was waiting survives a lock: an open request to unlock
  // belongs to an earlier lock, and an open request to loosen Controls would
  // otherwise be agreed to in the middle of this one.
  await withdrawOpenRequests(admin, profileId);
  const actor = await nameOf(admin, actorId);
  await tellGuardians(admin, profileId, actorId, `${actor} locked ${profile.first_name || 'the athlete'}'s account`);
  await recordFamilyActivity(admin, profileId, actorId, 'locked');
  return { ok: true };
}

async function withdrawOpenRequests(admin: Admin, profileId: string): Promise<void> {
  await admin.from('control_agreements')
    .update({ status: 'withdrawn', decided_at: new Date().toISOString() })
    .eq('profile_id', profileId).eq('status', 'pending');
}

/** Put the settings back and lift the lock (no agreement check: callers decide). */
export async function liftLock(admin: Admin, actorId: string, profileId: string): Promise<SafetyWrite> {
  const { data: lock } = await admin.from('athlete_locks').select('snapshot').eq('profile_id', profileId).maybeSingle();
  if (!lock) return { ok: true };
  const snapshot = parseSnapshot(lock.snapshot);
  const back: Record<string, string> = {};
  if (snapshot.visibility) back.visibility = snapshot.visibility;
  if (snapshot.messaging_permission) back.messaging_permission = snapshot.messaging_permission;
  if (Object.keys(back).length > 0) {
    const { error } = await admin.from('profiles').update(back).eq('id', profileId);
    if (error) {
      console.error('[safety] unlock settings failed:', error);
      return { ok: false, status: 500, error: 'Could not unlock the account. Please try again.' };
    }
  }
  await admin.from('athlete_locks').delete().eq('profile_id', profileId);
  const [actor, { profileFirstName }] = await Promise.all([nameOf(admin, actorId), import('../guardian-notify')]);
  await tellGuardians(admin, profileId, actorId, `${actor} unlocked ${await profileFirstName(admin, profileId)}'s account`);
  await recordFamilyActivity(admin, profileId, actorId, 'unlocked');
  return { ok: true };
}

/** A guardian asks to unlock. With "both must agree" on and two guardians it
 *  waits for the other one (`waiting`); otherwise it unlocks now. */
export async function unlockAthlete(admin: Admin, actorId: string, profileId: string): Promise<SafetyWrite> {
  if (!(await readLock(admin, profileId))) return { ok: true };
  const [switchOn, guardians] = await Promise.all([readLoosenNeedsBoth(admin, profileId), guardianCount(admin, profileId)]);
  if (unlockNeedsAgreement({ switchOn, guardianCount: guardians })) {
    const agreement = await requestAgreement(admin, actorId, profileId, { unlock: true }, ['unlock']);
    if (!agreement) return { ok: false, status: 500, error: 'Could not send the request. Please try again.' };
    return { ok: true, waiting: true };
  }
  return liftLock(admin, actorId, profileId);
}

// ── Settings: club-verified adults, quiet hours ─────────────────────────────

export interface FamilySafety { clubVerified: ClubVerifiedSetting; quiet: QuietHours | null; liveWatch: LiveWatch; liveLocation: LiveLocation; emergencyInfo: EmergencySetting; publicListing: PublicListing }

const NO_SAFETY: FamilySafety = { clubVerified: 'ask', quiet: null, liveWatch: 'everyone', liveLocation: 'live', emergencyInfo: 'never', publicListing: 'masked' };

/** NOT behind the switch: saved settings hold whatever build is serving. */
export async function readFamilySafety(admin: Admin, profileId: string): Promise<FamilySafety> {
  try {
    const { data } = await admin.from('athlete_family_settings').select('club_verified, quiet_start, quiet_end, quiet_tz, live_watch, live_location, emergency_info, public_listing').eq('profile_id', profileId).maybeSingle();
    return {
      clubVerified: isClubVerifiedSetting(data?.club_verified) ? data.club_verified : 'ask',
      quiet: parseQuietHours(data),
      liveWatch: liveWatchOf(data?.live_watch),
      liveLocation: liveLocationOf(data?.live_location),
      emergencyInfo: isEmergencySetting(data?.emergency_info) ? data.emergency_info : 'never',
      publicListing: publicListingOf(data?.public_listing),
    };
  } catch {
    return NO_SAFETY;
  }
}

async function saveSettings(admin: Admin, actorId: string, profileId: string, values: Record<string, unknown>): Promise<SafetyWrite> {
  const { error } = await admin.from('athlete_family_settings').upsert(
    { profile_id: profileId, ...values, updated_by: actorId, updated_at: new Date().toISOString() },
    { onConflict: 'profile_id' }
  );
  if (error) {
    console.error('[safety] settings save failed:', error);
    return { ok: false, status: 500, error: 'Could not save the change. Please try again.' };
  }
  return { ok: true };
}

export async function setQuietHours(admin: Admin, actorId: string, profileId: string, quiet: QuietHours | null): Promise<SafetyWrite> {
  const result = await saveSettings(admin, actorId, profileId, quiet
    ? { quiet_start: quiet.start, quiet_end: quiet.end, quiet_tz: quiet.tz }
    : { quiet_start: null, quiet_end: null, quiet_tz: null });
  if (!result.ok) return result;
  if (!quiet) {
    // Nothing waits once quiet hours are off.
    await admin.from('messages').update({ deliver_after: new Date().toISOString() }).eq('quiet_for', profileId).gt('deliver_after', new Date().toISOString());
    // 333: and the group messages held for them.
    await admin.from('message_holds').delete().eq('profile_id', profileId);
  }
  await recordFamilyActivity(admin, profileId, actorId, 'quiet_changed', quiet ? { start: quiet.start, end: quiet.end } : { off: true });
  return { ok: true };
}

export async function setClubVerified(admin: Admin, actorId: string, profileId: string, setting: ClubVerifiedSetting): Promise<SafetyWrite> {
  const result = await saveSettings(admin, actorId, profileId, { club_verified: setting });
  if (!result.ok) return result;
  await recordFamilyActivity(admin, profileId, actorId, 'club_verified_changed', { setting });
  return { ok: true };
}

/**
 * Does a message from this sender to this managed athlete wait? Returns when
 * it is delivered, or null. One settings read and one guardian read, only
 * asked for a managed recipient. Never throws: a failed read delivers.
 */
export async function quietHoldFor(admin: Admin, athleteId: string, senderId: string, now: Date = new Date()): Promise<Date | null> {
  if (athleteId === senderId) return null;
  try {
    const { quiet } = await readFamilySafety(admin, athleteId);
    if (!quiet) return null;
    const { data: guardian } = await admin.from('profile_access').select('user_id').eq('profile_id', athleteId).eq('user_id', senderId).eq('role', 'guardian').maybeSingle();
    return messageWaits({ quiet, now, senderIsGuardian: !!guardian, recipientSupervised: true });
  } catch {
    return null;
  }
}

// ── Club-verified adults ────────────────────────────────────────────────────

const MEMBERSHIP_COLS = 'profile_id, org_id, kind, role, status, expires_at, joined_at';
type MembershipRow = MembershipFacts & { profile_id: string; joined_at?: string | null };

/** Which of these adults are staff at a club whose roster the athlete is on? */
export async function clubVerifiedAmong(admin: Admin, athleteId: string, adultIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  const ids = adultIds.filter(id => id !== athleteId);
  if (!enabled() || ids.length === 0) return out;
  try {
    const { data } = await admin.from('memberships').select(MEMBERSHIP_COLS).in('profile_id', [athleteId, ...ids]);
    const rows = (data ?? []) as MembershipRow[];
    const athleteRows = rows.filter(r => r.profile_id === athleteId);
    const now = new Date();
    for (const id of ids) {
      if (isClubVerified(rows.filter(r => r.profile_id === id), athleteRows, now)) out.add(id);
    }
  } catch (e) {
    console.error('[safety] club read failed:', e);
  }
  return out;
}

/** Pre-approved: the guardians chose it AND this adult is club verified. */
export async function coachPreApproved(admin: Admin, athleteId: string, adultId: string): Promise<boolean> {
  if (!enabled()) return false;
  const { clubVerified } = await readFamilySafety(admin, athleteId);
  if (clubVerified !== 'pre_approved') return false;
  return (await clubVerifiedAmong(admin, athleteId, [adultId])).has(adultId);
}

export interface NewCoachRow {
  athleteId: string;
  coachId: string;
  coachName: string;
  coachAvatarUrl: string | null;
  orgName: string;
  setting: ClubVerifiedSetting;
  joinedAt: string;
}

const NEW_COACH_DAYS = 30;

/**
 * Staff who joined an athlete's club in the last 30 days and whom no
 * guardian has answered yet (the answer is a `coach_noted` line in
 * family_activity). Never throws: the queue must load.
 */
export async function readNewCoaches(admin: Admin, athleteIds: string[]): Promise<NewCoachRow[]> {
  if (!enabled() || athleteIds.length === 0) return [];
  try {
    const { data: rosterData } = await admin.from('memberships').select(MEMBERSHIP_COLS).in('profile_id', athleteIds).eq('kind', 'roster').in('status', ['active', 'placed']);
    const roster = (rosterData ?? []) as MembershipRow[];
    const orgIds = [...new Set(roster.map(r => r.org_id))];
    if (orgIds.length === 0) return [];
    const since = new Date(Date.now() - NEW_COACH_DAYS * 86_400_000).toISOString();
    const [{ data: staffData }, { data: noted }, { data: managers }, { data: settings }, { data: orgs }] = await Promise.all([
      admin.from('memberships').select(MEMBERSHIP_COLS).in('org_id', orgIds).eq('status', 'active').gte('joined_at', since),
      admin.from('family_activity').select('profile_id, detail').in('profile_id', athleteIds).eq('kind', 'coach_noted'),
      admin.from('profile_access').select('profile_id, user_id').in('profile_id', athleteIds),
      admin.from('athlete_family_settings').select('profile_id, club_verified').in('profile_id', athleteIds),
      admin.from('organizations').select('id, name').in('id', orgIds),
    ]);
    const now = new Date();
    const staff = ((staffData ?? []) as MembershipRow[]).filter(r => isClubVerified([r], [{ org_id: r.org_id, kind: 'roster', role: 'member', status: 'active' }], now));
    if (staff.length === 0) return [];
    const done = new Set((noted ?? []).map(n => `${n.profile_id}:${(n.detail as { coach?: string } | null)?.coach ?? ''}`));
    const family = new Set((managers ?? []).map(m => `${m.profile_id}:${m.user_id}`));
    const settingOf = new Map((settings ?? []).map(s => [s.profile_id as string, isClubVerifiedSetting(s.club_verified) ? s.club_verified : 'ask' as ClubVerifiedSetting]));
    const orgName = new Map((orgs ?? []).map(o => [o.id as string, (o.name as string) || 'the club']));
    const { data: people } = await admin.from('profiles').select('id, first_name, last_name, full_name, avatar_url').in('id', [...new Set(staff.map(s => s.profile_id))]);
    const person = new Map((people ?? []).map(p => [p.id as string, p]));
    const out: NewCoachRow[] = [];
    const seen = new Set<string>();
    for (const athleteId of athleteIds) {
      const mine = new Set(roster.filter(r => r.profile_id === athleteId).map(r => r.org_id));
      for (const s of staff) {
        const key = `${athleteId}:${s.profile_id}`;
        if (!mine.has(s.org_id) || s.profile_id === athleteId || athleteIds.includes(s.profile_id) || done.has(key) || family.has(key) || seen.has(key)) continue;
        seen.add(key);
        const p = person.get(s.profile_id);
        out.push({
          athleteId,
          coachId: s.profile_id,
          coachName: (p?.full_name || [p?.first_name, p?.last_name].filter(Boolean).join(' ') || 'A coach') as string,
          coachAvatarUrl: (p?.avatar_url as string | null) ?? null,
          orgName: orgName.get(s.org_id) ?? 'the club',
          setting: settingOf.get(athleteId) ?? 'ask',
          joinedAt: s.joined_at ?? now.toISOString(),
        });
      }
    }
    return out;
  } catch (e) {
    console.error('[safety] new coaches read failed:', e);
    return [];
  }
}

/** A guardian answers the "new coach" card: the choice is saved for every
 *  club-verified adult, and this coach is not asked about again. */
export async function noteCoach(admin: Admin, actorId: string, profileId: string, coachId: string, setting: ClubVerifiedSetting): Promise<SafetyWrite> {
  const result = await saveSettings(admin, actorId, profileId, { club_verified: setting });
  if (!result.ok) return result;
  await recordFamilyActivity(admin, profileId, actorId, 'coach_noted', { coach: coachId, name: await nameOf(admin, coachId), setting });
  return { ok: true };
}

// ── Live event controls (329) ───────────────────────────────────────────────

export async function setLiveWatch(admin: Admin, actorId: string, profileId: string, watch: LiveWatch): Promise<SafetyWrite> {
  const result = await saveSettings(admin, actorId, profileId, { live_watch: storedWatch(watch) });
  if (!result.ok) return result;
  await recordFamilyActivity(admin, profileId, actorId, 'live_changed', { watch });
  return { ok: true };
}

export async function setLiveLocation(admin: Admin, actorId: string, profileId: string, location: LiveLocation): Promise<SafetyWrite> {
  const result = await saveSettings(admin, actorId, profileId, { live_location: storedLocation(location) });
  if (!result.ok) return result;
  await recordFamilyActivity(admin, profileId, actorId, 'live_changed', { location });
  return { ok: true };
}

/** How the athlete appears on public team pages (333). Read by the website builder through publicListingFor. */
export async function setPublicListing(admin: Admin, actorId: string, profileId: string, listing: PublicListing): Promise<SafetyWrite> {
  const result = await saveSettings(admin, actorId, profileId, { public_listing: storedPublicListing(listing) });
  if (!result.ok) return result;
  await recordFamilyActivity(admin, profileId, actorId, 'public_listing_changed', { setting: listing });
  return { ok: true };
}

export async function setEmergencyInfo(admin: Admin, actorId: string, profileId: string, setting: EmergencySetting): Promise<SafetyWrite> {
  const result = await saveSettings(admin, actorId, profileId, { emergency_info: setting });
  if (!result.ok) return result;
  await recordFamilyActivity(admin, profileId, actorId, 'emergency_changed', { setting });
  return { ok: true };
}

export interface FamilyRoundFacts { family_live_watch: string | null; family_live_location: string | null; family_live_restore: string | null; creator_id: string | null }

/** The stamps on these rounds (only the stamped ones come back). */
export async function readRoundStamps(admin: Admin, roundIds: string[]): Promise<Map<string, FamilyRoundFacts>> {
  const out = new Map<string, FamilyRoundFacts>();
  if (roundIds.length === 0) return out;
  try {
    const { data } = await admin.from('group_posts').select('id, creator_id, family_live_watch, family_live_location, family_live_restore').in('id', roundIds)
      .or('family_live_watch.not.is.null,family_live_location.not.is.null,family_live_restore.not.is.null');
    for (const r of data ?? []) out.set(r.id as string, { family_live_watch: r.family_live_watch as string | null, family_live_location: r.family_live_location as string | null, family_live_restore: r.family_live_restore as string | null, creator_id: r.creator_id as string | null });
  } catch (e) {
    console.error('[safety] round stamps read failed:', e);
  }
  return out;
}

/**
 * For a viewer who is NOT a player in the round: may they watch it by the
 * family's choice, and is the course kept from them? A manager of the
 * athlete always sees the course. One stamp read; the viewer's facts are
 * read only for a stamped round.
 */
export async function familyRoundView(
  admin: Admin,
  input: { roundId: string; viewerId: string | null; live: boolean }
): Promise<{ stamped: boolean; watchAllowed: boolean; hideLocation: boolean }> {
  const stamp = (await readRoundStamps(admin, [input.roundId])).get(input.roundId);
  if (!stamp) return { stamped: false, watchAllowed: false, hideLocation: false };
  let isManager = false;
  let isFan = false;
  if (input.viewerId && stamp.creator_id) {
    const [{ data: access }, { data: follow }] = await Promise.all([
      admin.from('profile_access').select('role').eq('profile_id', stamp.creator_id).eq('user_id', input.viewerId).maybeSingle(),
      admin.from('follows').select('status').eq('follower_id', input.viewerId).eq('following_id', stamp.creator_id).eq('status', 'accepted').maybeSingle(),
    ]);
    isManager = !!access;
    isFan = !!follow;
  }
  return {
    stamped: true,
    watchAllowed: input.live && familyWatchAllows(stamp.family_live_watch, { isManager, isFan }, stamp.family_live_restore),
    hideLocation: !isManager && hidesLocation(stamp.family_live_location, input.live),
  };
}

export interface LiveLimit { mayWatch: boolean; hidePlace: (live: boolean) => boolean }

/**
 * The ONE reader of live limits for a shared game of any sport: for each of
 * these athletes whose guardians set a limit, may this viewer see them while
 * the game is live, and is the place kept back. An athlete with nothing set
 * is not in the map (today's behaviour). `players`: everyone in the game (a
 * player sees the others). One settings read; the viewer's facts are read
 * only when a limit exists. Never throws: a failed read leaves the athlete
 * OUT of the live view (the safe side) only if a limit was found.
 */
export async function liveLimitsFor(admin: Admin, athleteIds: readonly string[], viewerId: string | null, players: readonly string[] = athleteIds): Promise<Map<string, LiveLimit>> {
  const out = new Map<string, LiveLimit>();
  const ids = [...new Set(athleteIds)].filter(Boolean);
  if (ids.length === 0) return out;
  try {
    const { data: settings } = await admin.from('athlete_family_settings').select('profile_id, live_watch, live_location').in('profile_id', ids)
      .or('live_watch.not.is.null,live_location.not.is.null');
    const limited = settings ?? [];
    if (limited.length === 0) return out;
    const limitedIds = limited.map(r => r.profile_id as string);
    const managerOf = new Set<string>();
    const fanOf = new Set<string>();
    if (viewerId) {
      const [{ data: access }, { data: follows }] = await Promise.all([
        admin.from('profile_access').select('profile_id').eq('user_id', viewerId).in('profile_id', limitedIds),
        admin.from('follows').select('following_id').eq('follower_id', viewerId).eq('status', 'accepted').in('following_id', limitedIds),
      ]);
      for (const a of access ?? []) managerOf.add(a.profile_id as string);
      for (const f of follows ?? []) fanOf.add(f.following_id as string);
    }
    const isPlayer = !!viewerId && players.includes(viewerId);
    for (const r of limited) {
      const id = r.profile_id as string;
      const close = id === viewerId || managerOf.has(id);
      const location = liveLocationOf(r.live_location);
      out.set(id, {
        mayWatch: mayWatchLive(liveWatchOf(r.live_watch), { isSelf: id === viewerId, isManager: managerOf.has(id), isFan: fanOf.has(id), isPlayer }),
        hidePlace: (live: boolean) => !close && hidesLocation(location, live),
      });
    }
  } catch (e) {
    console.error('[safety] live limits read failed:', e);
  }
  return out;
}

export interface LiveRoundRow { athleteId: string; roundId: string; title: string; startedAt: string; canWatch: boolean }

/**
 * Live rounds these managed athletes are playing in, for the guardian's
 * "[Athlete] is live" card. `canWatch`: a manager may open it (a public
 * round, or the athlete's own round set to Managers or Fans only). Never
 * throws: the queue must load.
 */
export async function readLiveRounds(admin: Admin, athleteIds: string[]): Promise<LiveRoundRow[]> {
  if (!enabled() || athleteIds.length === 0) return [];
  try {
    const { data } = await admin
      .from('group_post_participants')
      .select('profile_id, status, group_post:group_posts!inner(id, title, status, date, visibility, creator_id, family_live_watch, family_live_restore, created_at)')
      .in('profile_id', athleteIds)
      .in('group_post.status', ['pending', 'active']);
    const { isRoundLive } = await import('../golf/round-status');
    const out: LiveRoundRow[] = [];
    for (const row of data ?? []) {
      if (row.status === 'declined') continue;
      const raw = (row as { group_post: unknown }).group_post;
      const gp = (Array.isArray(raw) ? raw[0] : raw) as { id: string; title: string | null; status: string; date: string | null; visibility: string | null; creator_id: string | null; family_live_watch: string | null; family_live_restore: string | null; created_at: string } | null;
      if (!gp || !isRoundLive(gp)) continue;
      const own = gp.creator_id === row.profile_id;
      out.push({
        athleteId: row.profile_id as string,
        roundId: gp.id,
        title: gp.title || 'A round',
        startedAt: gp.created_at,
        canWatch: gp.visibility === 'public' || (own && familyWatchAllows(gp.family_live_watch, { isManager: true, isFan: false }, gp.family_live_restore)),
      });
    }
    return out;
  } catch (e) {
    console.error('[safety] live rounds read failed:', e);
    return [];
  }
}
