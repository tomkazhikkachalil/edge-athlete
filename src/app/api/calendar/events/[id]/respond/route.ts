import { NextRequest, NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { requireAuth, getSupabaseAdmin, getProfileRole } from '@/lib/auth-server';
import { notifyEventResponse } from '@/lib/calendar/notifications';
import { reportRouteError } from '@/lib/observability/report';

// ── POST /api/calendar/events/[id]/respond ────────────────────────────────────
// Accept / decline / maybe. Responses are changeable any number of times
// ("I said yes but now I can't make it"). The organizer's attendance is
// fixed; callers with no row get a 404 (never reveal it) UNLESS the event
// belongs to one of their orgs — a member's first response creates their
// guest row (read-time merge round).
// body.scope: 'this' (default — per-occurrence decline is exactly this) |
// 'series' (update the caller's rows on every ACTIVE occurrence; one
// organizer notification with series wording).

const VALID = new Set(['accepted', 'declined', 'maybe']);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireAuth(request);
    const { id } = await params;
    if (!isUuid(id)) {
      return NextResponse.json({ error: 'Invalid event ID' }, { status: 400 });
    }
    const body = await request.json().catch(() => ({}));
    const status = typeof body.status === 'string' ? body.status : '';
    if (!VALID.has(status)) {
      return NextResponse.json({ error: "status must be 'accepted', 'declined', or 'maybe'" }, { status: 400 });
    }

    const scope = body.scope === 'series' ? 'series' : 'this';

    const admin = getSupabaseAdmin();

    // Round I: a guardian may respond on their managed athlete's behalf via
    // targetProfileId — the console's "Decline" on a child's invite. The
    // guest row stays the CHILD's (attribution doctrine: the child is the
    // invitee; the organizer sees the child's response).
    let respondAs = user.id;
    if (
      typeof body.targetProfileId === 'string' &&
      body.targetProfileId &&
      body.targetProfileId !== user.id
    ) {
      const role = await getProfileRole(user.id, body.targetProfileId);
      // Co-managers (327): a helper with Schedule answers invites too.
      if (role !== 'guardian' &&
          !(role === 'viewer' && await (await import('@/lib/family/managers-server')).canManage(getSupabaseAdmin(), user.id, body.targetProfileId, 'schedule'))) {
        return NextResponse.json(
          { error: 'You do not have permission to respond for this athlete' },
          { status: 403 }
        );
      }
      respondAs = body.targetProfileId;
    }

    const { data: guest } = await admin
      .from('event_guests')
      .select('id, role, status, events:event_id (id, organizer_id, title, status, series_id)')
      .eq('event_id', id)
      .eq('profile_id', respondAs)
      .maybeSingle();
    if (!guest) {
      // Fan-out round: an org MEMBER with no guest row may respond — their
      // first response CREATES their row, which from then on is the
      // authoritative calendar entry (suppresses the read-time merge,
      // powers reminders; a "declined" row is how a member hides an org
      // event). Everyone else keeps the 404 — never reveal existence.
      const { data: orgEvent } = await admin
        .from('events')
        .select('id, organizer_id, title, status, series_id, org_id, org:organizations(kind), division_id, team_id')
        .eq('id', id)
        .maybeSingle();
      const { hasEventScope, resolveEventScope } = await import('@/lib/calendar/event-scope');
      if (!orgEvent || !hasEventScope(orgEvent)) {
        return NextResponse.json({ error: 'Event not found' }, { status: 404 });
      }
      // Scoped events (146) resolve to their owning org; a membership row
      // AT the sub-org scope qualifies too (a team member need not hold an
      // org row — no invariant links them yet).
      const eventScope = await resolveEventScope(admin, orgEvent);
      if (!eventScope) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
      const { getOrgRole } = await import('@/lib/orgs/authz');
      // Membership must be respondAs's OWN (guardian path: the child is the
      // member; the guardian only relays their response).
      const role = await getOrgRole(admin, eventScope.side, eventScope.orgId, respondAs);
      let mayRespond = !!role;
      if (!mayRespond && eventScope.scopeType !== 'org') {
        const { scopedMembershipExists } = await import('@/lib/orgs/scoped-members');
        mayRespond = await scopedMembershipExists(
          admin,
          eventScope.scopeType,
          eventScope.scopeId as string,
          [respondAs]
        );
      }
      if (!mayRespond) return NextResponse.json({ error: 'Event not found' }, { status: 404 });
      if (orgEvent.organizer_id === respondAs) {
        return NextResponse.json({ error: "You're the organizer — your attendance is fixed." }, { status: 403 });
      }
      if (orgEvent.status === 'cancelled') {
        return NextResponse.json({ error: 'This event was cancelled' }, { status: 409 });
      }
      if (scope === 'series' && !orgEvent.series_id) {
        return NextResponse.json({ error: 'This event does not repeat' }, { status: 400 });
      }

      let targetIds = [id];
      if (scope === 'series' && orgEvent.series_id) {
        const { data: occurrences } = await admin
          .from('events')
          .select('id')
          .eq('series_id', orgEvent.series_id)
          .eq('status', 'active');
        if (occurrences?.length) targetIds = occurrences.map(o => o.id);
      }
      const respondedAt = new Date().toISOString();
      // Plain insert, NOT upsert: idx_event_guests_profile_unique is partial
      // (WHERE profile_id IS NOT NULL), which PostgREST's on_conflict cannot
      // target. A 23505 means a double-tap raced this branch — the rows now
      // exist, so fall through to the normal update shape.
      let { data: rows, error: writeError } = await admin
        .from('event_guests')
        .insert(targetIds.map(eventId => ({
          event_id: eventId,
          profile_id: respondAs,
          role: 'guest',
          status,
          responded_at: respondedAt,
        })))
        .select('id, status, responded_at, event_id');
      if (writeError?.code === '23505') {
        ({ data: rows, error: writeError } = await admin
          .from('event_guests')
          .update({ status, responded_at: respondedAt })
          .in('event_id', targetIds)
          .eq('profile_id', respondAs)
          .neq('role', 'organizer')
          .select('id, status, responded_at, event_id'));
      }
      if (writeError || !rows?.length) {
        reportRouteError('[CALENDAR] member respond failed:', writeError);
        return NextResponse.json({ error: 'Could not save your response. Please try again.' }, { status: 500 });
      }

      await notifyEventResponse(
        {
          supabase: admin,
          eventId: orgEvent.id,
          title: orgEvent.title,
          series: scope === 'series',
          seriesId: orgEvent.series_id ?? undefined,
        },
        orgEvent.organizer_id,
        respondAs,
        status as 'accepted' | 'declined' | 'maybe'
      );
      const anchor = rows.find(r => r.event_id === id) ?? rows[0];
      return NextResponse.json({
        guest: { id: anchor.id, status: anchor.status, responded_at: anchor.responded_at },
        updated_count: rows.length,
      });
    }
    if (guest.role === 'organizer') {
      return NextResponse.json({ error: "You're the organizer — your attendance is fixed." }, { status: 403 });
    }
    const event = guest.events as unknown as {
      id: string; organizer_id: string; title: string; status: string; series_id: string | null;
    };
    if (event.status === 'cancelled') {
      return NextResponse.json({ error: 'This event was cancelled' }, { status: 409 });
    }
    if (scope === 'series' && !event.series_id) {
      return NextResponse.json({ error: 'This event does not repeat' }, { status: 400 });
    }

    let updated: { id: string; status: string; responded_at: string | null } | null = null;
    let updatedCount = 1;
    if (scope === 'series' && event.series_id) {
      // The caller's rows across every ACTIVE occurrence of the series.
      const { data: occurrences } = await admin
        .from('events')
        .select('id')
        .eq('series_id', event.series_id)
        .eq('status', 'active');
      const occurrenceIds = (occurrences ?? []).map(o => o.id);
      const { data: rows, error } = await admin
        .from('event_guests')
        .update({ status, responded_at: new Date().toISOString() })
        .in('event_id', occurrenceIds)
        .eq('profile_id', respondAs)
        .neq('role', 'organizer')
        .select('id, status, responded_at, event_id');
      if (error || !rows?.length) {
        reportRouteError('[CALENDAR] series respond failed:', error);
        return NextResponse.json({ error: 'Could not save your response. Please try again.' }, { status: 500 });
      }
      updatedCount = rows.length;
      updated = rows.find(r => r.event_id === id) ?? rows[0];
    } else {
      const { data: row, error } = await admin
        .from('event_guests')
        .update({ status, responded_at: new Date().toISOString() })
        .eq('id', guest.id)
        .select('id, status, responded_at')
        .single();
      if (error || !row) {
        reportRouteError('[CALENDAR] respond failed:', error);
        return NextResponse.json({ error: 'Could not save your response. Please try again.' }, { status: 500 });
      }
      updated = row;
    }

    await notifyEventResponse(
      {
        supabase: admin,
        eventId: event.id,
        title: event.title,
        series: scope === 'series',
        seriesId: event.series_id ?? undefined,
      },
      event.organizer_id,
      respondAs,
      status as 'accepted' | 'declined' | 'maybe'
    );

    // Co-managers (327): an answer given FOR a managed athlete goes on the shared record.
    if (respondAs !== user.id && (status === 'accepted' || status === 'declined')) {
      await (await import('@/lib/family/managers-server')).recordFamilyActivity(getSupabaseAdmin(), respondAs, user.id, status === 'accepted' ? 'invite_accepted' : 'invite_declined', { event_id: id });
    }
    return NextResponse.json({ guest: updated, updated_count: updatedCount });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[CALENDAR] respond error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
