import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { resolveActivityAccess } from '@/lib/activities/read-server';
import { aspectHidden } from '@/lib/training-privacy';
import { fetchTrainingPrivacy } from '@/lib/training-privacy-server';
import { readTrainingCalendar } from '@/lib/training/calendar-server';

/**
 * GET /api/profile/[profileId]/training/calendar — one month of Training's
 * Calendar (Training tab redesign, Task D, Dec 15 2026).
 *
 *   ?from=<ISO instant>&to=<ISO instant>   the reader's month in THEIR time zone
 *                                          (first midnight to the next month's)
 *   ?first=YYYY-MM-DD&last=YYYY-MM-DD      the same month as calendar days
 *                                          (tests and weigh-ins are stored by day)
 *   → { entries: [workout | activity | test | weighin], capped, isOwner }
 *
 * The gate is the Training readers' ONE gate (resolveActivityAccess: blocks, a
 * departed athlete, supervision, guardians as the owner), then the Training
 * privacy `workouts` aspect: `hidden: 'workouts'` and nothing else (hidden is
 * said, never shown as an empty month). A non-owner never receives a workout
 * the owner hid or has not decided, an "Only me" activity, or a weigh-in; their
 * tests follow the `records` switch. A workout row is narrow (name, time,
 * sets, volume, a best flag, one clip): no rest, effort or note is read out.
 * Viewer-dependent: `private, no-store`.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };
const DAY = /^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
/** A month and the hours a time zone can add on either side: a longer window is refused. */
const MAX_WINDOW_MS = 33 * 86_400_000;

export async function GET(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!isUuid(profileId)) return NextResponse.json({ error: 'Profile not found' }, { status: 404, headers: NO_STORE });
    const { user } = await getServerAuth(request);
    const admin = getSupabaseAdmin();
    const access = await resolveActivityAccess(admin, user?.id ?? null, profileId);
    if (!access.ok) return NextResponse.json({ error: 'Profile not found' }, { status: 404, headers: NO_STORE });

    const query = new URL(request.url).searchParams;
    const from = Date.parse(query.get('from') ?? '');
    const to = Date.parse(query.get('to') ?? '');
    const first = query.get('first') ?? '';
    const last = query.get('last') ?? '';
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_WINDOW_MS || !DAY.test(first) || !DAY.test(last) || last < first) {
      return NextResponse.json({ error: 'Invalid month' }, { status: 400, headers: NO_STORE });
    }

    const isOwner = access.audience === 'owner';
    const privacy = await fetchTrainingPrivacy(admin, profileId);
    if (!isOwner && aspectHidden(privacy, 'workouts', isOwner)) {
      return NextResponse.json({ entries: [], isOwner: false, hidden: 'workouts' }, { headers: NO_STORE });
    }

    const read = await readTrainingCalendar(admin, profileId, access.audience, privacy, {
      from: new Date(from).toISOString(),
      to: new Date(to).toISOString(),
      firstDay: first,
      lastDay: last,
    });
    if (!read.ok) return NextResponse.json({ error: 'Could not load the calendar' }, { status: 500, headers: NO_STORE });
    return NextResponse.json({ entries: read.entries, capped: read.capped, isOwner }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[training/calendar] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
