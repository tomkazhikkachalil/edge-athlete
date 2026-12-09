import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { emergencyFromAnswers, emergencyWindowOpen, type EmergencyInfo } from '@/lib/family/rides';

// Family console, Phase 6b (329): a managed athlete's emergency contact and
// medical notes (from their club registration), for the event's coach, from
// one hour before the event to one hour after it, and only when a guardian
// chose "During events". This is the ONE door wider than the registrar's
// (registration-server.ts): staff who may schedule for the event's own
// scope, inside the window, one athlete at a time, every view recorded in
// the family's Recent.
// The athlete must be on this very event (a guest of it, or on the roster
// of the team it is for), and the window never counts more than twelve
// hours of an event, whatever end the event carries.
//
// GET   who has info available now (names only; nothing sensitive).
// POST  { profileId }: that athlete's info. Records the view.
// Anyone else, any other time: 404 (never confirm an event exists).

const NO_STORE = { 'Cache-Control': 'private, no-store' };
const NOT_FOUND = () => NextResponse.json({ error: 'Not found' }, { status: 404, headers: NO_STORE });
const available = () => FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;

interface Candidate { profileId: string; name: string; info: EmergencyInfo }

async function candidates(eventId: string, coachId: string): Promise<{ title: string; open: boolean; rows: Candidate[] } | null> {
  const admin = getSupabaseAdmin();
  const { data: event } = await admin
    .from('events')
    .select('id, title, starts_at, ends_at, status, org_id, division_id, team_id, created_at, starts_at_changed_at')
    .eq('id', eventId)
    .maybeSingle();
  if (!event || event.status !== 'active') return null;
  const { resolveEventScope } = await import('@/lib/calendar/event-scope');
  const scope = await resolveEventScope(admin, event);
  if (!scope) return null;
  const { canScheduleForScope } = await import('@/lib/calendar/scope-authz-server');
  if (!(await canScheduleForScope(admin, scope, coachId))) return null;
  const title = (event.title as string) || 'an event';
  // An event made, or whose start was moved, in the last thirty minutes does not open the window.
  if (!emergencyWindowOpen(event.starts_at as string | null, event.ends_at as string | null, Date.now(), (event.created_at as string | null) ?? null, (event.starts_at_changed_at as string | null) ?? null)) {
    return { title, open: false, rows: [] };
  }

  // Registered at this org, managed, and their guardians said "During events".
  const { data: regs } = await admin
    .from('registrations')
    .select('profile_id, answers, created_at')
    .eq('org_id', scope.orgId)
    .is('withdrawn_at', null)
    .order('created_at', { ascending: false });
  const newest = new Map<string, unknown>();
  for (const r of regs ?? []) if (!newest.has(r.profile_id as string)) newest.set(r.profile_id as string, r.answers);
  const ids = [...newest.keys()];
  if (ids.length === 0) return { title, open: true, rows: [] };
  const [{ data: allowed }, { data: people }] = await Promise.all([
    admin.from('athlete_family_settings').select('profile_id').in('profile_id', ids).eq('emergency_info', 'during_events'),
    admin.from('profiles').select('id, first_name, last_name, full_name, supervision_state').in('id', ids).eq('supervision_state', 'supervised'),
  ]);
  const yes = new Set((allowed ?? []).map(a => a.profile_id as string));
  // On THIS event, exactly: invited to it, or on the roster of the very
  // team / division / club it is for. (Not "can see the event": any member
  // of the club can see a team's event.)
  const candidateIds = (people ?? []).map(p => p.id as string).filter(id => yes.has(id));
  const onEvent = new Set<string>();
  if (candidateIds.length > 0) {
    const { data: guests } = await admin.from('event_guests').select('profile_id').eq('event_id', eventId).in('profile_id', candidateIds);
    for (const g of guests ?? []) onEvent.add(g.profile_id as string);
    const roster = admin.from('memberships').select('profile_id').eq('kind', 'roster').in('status', ['active', 'placed']).in('profile_id', candidateIds);
    const { data: rostered } = await (scope.scopeType === 'org'
      ? roster.eq('org_id', scope.orgId)
      : roster.eq('scope_type', scope.scopeType).eq('scope_id', scope.scopeId as string));
    for (const m of rostered ?? []) onEvent.add(m.profile_id as string);
  }
  const rows: Candidate[] = [];
  for (const p of people ?? []) {
    const id = p.id as string;
    if (!yes.has(id)) continue;
    const info = emergencyFromAnswers(newest.get(id));
    if (!info) continue;
    if (!onEvent.has(id)) continue;
    rows.push({ profileId: id, name: (p.full_name || [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Athlete') as string, info });
  }
  return { title, open: true, rows };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'emergency-info', { userId: user.id });
    if (limited) return limited;
    const { id } = await params;
    if (!available() || !isUuid(id)) return NOT_FOUND();
    const found = await candidates(id, user.id);
    if (!found) return NOT_FOUND();
    return NextResponse.json({ open: found.open, athletes: found.rows.map(r => ({ profileId: r.profileId, name: r.name })) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[CALENDAR] emergency list error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'emergency-info', { userId: user.id });
    if (limited) return limited;
    const { id } = await params;
    if (!available() || !isUuid(id)) return NOT_FOUND();
    const body = (await request.json().catch(() => null)) as { profileId?: unknown } | null;
    const athleteId = typeof body?.profileId === 'string' && isUuid(body.profileId) ? body.profileId : null;
    if (!athleteId) return NextResponse.json({ error: 'Invalid request' }, { status: 400 });
    // The gate is the coach's own standing on this event (candidates), never
    // a seat on the athlete: the athlete id only picks one row of that list.
    const found = await candidates(id, user.id);
    const row = found?.rows.find(r => r.profileId === athleteId);
    if (!found || !row) return NOT_FOUND();
    const admin = getSupabaseAdmin();
    const { data: me } = await admin.from('profiles').select('first_name, last_name, full_name').eq('id', user.id).maybeSingle();
    const { recordFamilyActivity } = await import('@/lib/family/managers-server');
    await recordFamilyActivity(admin, athleteId, user.id, 'emergency_viewed', {
      name: (me?.full_name || [me?.first_name, me?.last_name].filter(Boolean).join(' ') || 'A coach') as string,
      event: found.title,
      event_id: id,
    });
    return NextResponse.json({ profileId: athleteId, name: row.name, ...row.info }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[CALENDAR] emergency view error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
