// Family console, Phase 6b (329, docs/specs/family-console.md): the ONE
// writer of `event_takers` ("who's taking them"), and the reader of a
// registration's emergency info for an event's coach. Rules: ./rides.ts.
// Relative imports only (the e2e suite imports this file).

import type { SupabaseClient } from '@supabase/supabase-js';
import { FEATURE_FLAGS } from '../features';
import { managerCan } from './managers';
import { recordFamilyActivity } from './managers-server';
import { rideNeedsCard, rideState, type RidePerson, type RideRow, type RideState } from './rides';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- schema-agnostic admin client, as the other family writers
type Admin = SupabaseClient<any, 'public', any>;

const enabled = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
const RIDE_COLS = 'event_id, profile_id, taker_id, asked_id, set_by';

export type RideWrite = { ok: true } | { ok: false; status: 400 | 404 | 409 | 500; error: string };

/** The managers who can do Schedule for this athlete: guardians first. */
export async function scheduleManagers(admin: Admin, athleteId: string): Promise<RidePerson[]> {
  const { data } = await admin
    .from('profile_access')
    .select('user_id, role, can_schedule, granted_at, profiles!profile_access_user_id_fkey(first_name, full_name)')
    .eq('profile_id', athleteId)
    .in('role', ['guardian', 'viewer'])
    .order('granted_at', { ascending: true });
  const rows = (data ?? []).filter(r => managerCan({ role: r.role as string, can_schedule: !!r.can_schedule }, 'schedule', true));
  rows.sort((a, b) => Number(b.role === 'guardian') - Number(a.role === 'guardian'));
  return rows.map(r => {
    const raw = (r as { profiles: unknown }).profiles;
    const p = (Array.isArray(raw) ? raw[0] : raw) as { first_name: string | null; full_name: string | null } | null;
    return { id: r.user_id as string, firstName: p?.first_name || p?.full_name?.split(/\s+/)[0] || 'A manager' };
  });
}

export async function readRides(admin: Admin, athleteId: string, eventIds: string[]): Promise<Map<string, RideRow>> {
  const out = new Map<string, RideRow>();
  if (eventIds.length === 0) return out;
  const { data } = await admin.from('event_takers').select(RIDE_COLS).eq('profile_id', athleteId).in('event_id', eventIds);
  for (const r of (data ?? []) as RideRow[]) out.set(r.event_id, r);
  return out;
}

/**
 * "I will" / "Ask [name]" / clear. The event must be on the athlete's
 * calendar; the one asked must be a manager who can do Schedule. Taking it
 * yourself answers an ask. The one asked is told.
 */
export async function setRide(
  admin: Admin,
  actorId: string,
  athleteId: string,
  eventId: string,
  action: 'take' | 'ask' | 'clear',
  askedId?: string | null
): Promise<RideWrite> {
  const { loadEventForViewer } = await import('../calendar/detail-server');
  const loaded = await loadEventForViewer(admin, eventId, athleteId);
  if (!loaded) return { ok: false, status: 404, error: 'Event not found' };
  const title = ((loaded.event as { title?: string | null }).title || 'an event') as string;
  const now = new Date().toISOString();

  if (action === 'clear') {
    const { error } = await admin.from('event_takers').delete().eq('event_id', eventId).eq('profile_id', athleteId);
    if (error) return { ok: false, status: 500, error: 'Could not save the change. Please try again.' };
    await recordFamilyActivity(admin, athleteId, actorId, 'ride_cleared', { event: title });
    return { ok: true };
  }

  let asked: RidePerson | null = null;
  if (action === 'ask') {
    asked = (await scheduleManagers(admin, athleteId)).find(p => p.id === askedId && p.id !== actorId) ?? null;
    if (!asked) return { ok: false, status: 400, error: 'Choose another manager who can do Schedule.' };
  }
  const { error } = await admin.from('event_takers').upsert(
    {
      event_id: eventId,
      profile_id: athleteId,
      taker_id: action === 'take' ? actorId : null,
      asked_id: action === 'ask' ? asked!.id : null,
      set_by: actorId,
      updated_at: now,
    },
    { onConflict: 'event_id,profile_id' }
  );
  if (error) {
    console.error('[rides] save failed:', error);
    return { ok: false, status: 500, error: 'Could not save the change. Please try again.' };
  }
  if (asked) {
    const { notifyUser, profileFirstName } = await import('../guardian-notify');
    const [{ data: me }, athlete] = await Promise.all([
      admin.from('profiles').select('first_name, full_name').eq('id', actorId).maybeSingle(),
      profileFirstName(admin, athleteId),
    ]);
    await notifyUser(admin, asked.id, {
      type: 'carpool_update',
      title: `${me?.first_name || me?.full_name || 'A manager'} asked you to take ${athlete} to ${title}`,
      actionUrl: '/app/guardian',
      actorId,
      metadata: { event_id: eventId, profile_id: athleteId, ride_ask: true },
    });
    await recordFamilyActivity(admin, athleteId, actorId, 'ride_asked', { event: title, name: asked.firstName, target: asked.id });
  } else {
    await recordFamilyActivity(admin, athleteId, actorId, 'ride_taken', { event: title });
  }
  return { ok: true };
}

/** A manager is removed: what they were taking or asked about is open again. */
export async function clearRidesFor(admin: Admin, athleteId: string, userId: string): Promise<void> {
  await admin.from('event_takers').delete().eq('profile_id', athleteId).or(`taker_id.eq.${userId},asked_id.eq.${userId}`);  // hardening-ok: DB-sourced UUID
}

export interface RideNeededRow {
  athleteId: string;
  event: { id: string; title: string; starts_at: string };
  state: RideState;
  askedName: string | null;
  askTarget: RidePerson | null;
}

/**
 * Events in the next 24 hours that nobody is taking these athletes to. One
 * guest read for all of them, then the org / team merge per athlete (it is
 * several reads each: only asked in a redesign build, only for managed
 * athletes). Never throws: the queue must load.
 */
export async function readRidesNeeded(admin: Admin, athleteIds: string[], viewerId: string, nowMs: number = Date.now()): Promise<RideNeededRow[]> {
  if (!enabled() || athleteIds.length === 0) return [];
  try {
    const until = nowMs + 24 * 3_600_000;
    const from = new Date(nowMs).toISOString();
    const to = new Date(until).toISOString();
    const { data: guestRows } = await admin
      .from('event_guests')
      .select('profile_id, events!inner(id, title, starts_at, all_day, status)')
      .in('profile_id', athleteIds)
      .in('status', ['accepted', 'maybe'])
      .eq('events.status', 'active')
      .gt('events.starts_at', from)
      .lte('events.starts_at', to);
    type Ev = { id: string; title: string; starts_at: string; all_day?: boolean | null };
    const byAthlete = new Map<string, Map<string, Ev>>();
    const add = (athleteId: string, ev: Ev | null | undefined) => {
      if (!ev || ev.all_day) return;
      if (!byAthlete.has(athleteId)) byAthlete.set(athleteId, new Map());
      byAthlete.get(athleteId)!.set(ev.id, ev);
    };
    for (const g of guestRows ?? []) {
      const raw = (g as { events: unknown }).events;
      add(g.profile_id as string, (Array.isArray(raw) ? raw[0] : raw) as Ev);
    }
    const { fetchOrgEventsForViewer } = await import('../calendar/org-merge-server');
    for (const athleteId of athleteIds) {
      try {
        for (const ev of await fetchOrgEventsForViewer(admin, athleteId, nowMs, until)) {
          const e = ev as unknown as Ev & { status?: string | null };
          if (e.status && e.status !== 'active') continue;
          if (Date.parse(e.starts_at) > nowMs) add(athleteId, e);
        }
      } catch {
        // The merge degrades to nothing (its own contract).
      }
    }
    const eventIds = [...new Set([...byAthlete.values()].flatMap(m => [...m.keys()]))];
    if (eventIds.length === 0) return [];
    const { data: takers } = await admin.from('event_takers').select(RIDE_COLS).in('profile_id', athleteIds).in('event_id', eventIds);
    const taken = new Map(((takers ?? []) as RideRow[]).map(r => [`${r.profile_id}:${r.event_id}`, r]));
    const out: RideNeededRow[] = [];
    for (const [athleteId, events] of byAthlete) {
      const people = await scheduleManagers(admin, athleteId);
      for (const ev of events.values()) {
        const state = rideState(taken.get(`${athleteId}:${ev.id}`));
        if (!rideNeedsCard(Date.parse(ev.starts_at), nowMs, state)) continue;
        // Someone else was asked: it is theirs to answer, not everyone's card.
        if (state.kind === 'asked' && state.askedId !== viewerId) continue;
        const { askTarget } = await import('./rides');
        out.push({
          athleteId,
          event: { id: ev.id, title: ev.title, starts_at: ev.starts_at },
          state,
          askedName: state.kind === 'asked' ? people.find(p => p.id === state.askedId)?.firstName ?? null : null,
          askTarget: askTarget(people, viewerId, state),
        });
      }
    }
    return out.sort((a, b) => a.event.starts_at.localeCompare(b.event.starts_at));
  } catch (e) {
    console.error('[rides] needed read failed:', e);
    return [];
  }
}
