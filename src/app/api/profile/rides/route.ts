import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';

// GET /api/profile/rides?eventIds=a,b — a managed athlete's OWN rides: the
// first name of whoever is taking them to each event (Dec 8 2026: the child
// sees who is taking them). Only the taker's first name; never who was asked
// and has not answered. Anyone not managed gets an empty map.

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const eventIds = (new URL(request.url).searchParams.get('eventIds') ?? '').split(',').filter(isUuid).slice(0, 60);
    if (eventIds.length === 0) return NextResponse.json({ rides: {} }, { headers: NO_STORE });
    const admin = getSupabaseAdmin();
    const { data: me } = await admin.from('profiles').select('supervision_state').eq('id', user.id).maybeSingle();
    if (me?.supervision_state !== 'supervised') return NextResponse.json({ rides: {} }, { headers: NO_STORE });
    const { readRides } = await import('@/lib/family/rides-server');
    const rows = [...(await readRides(admin, user.id, eventIds)).values()].filter(r => r.taker_id);
    const takerIds = [...new Set(rows.map(r => r.taker_id as string))];
    const names = new Map<string, string>();
    if (takerIds.length > 0) {
      const { data } = await admin.from('profiles').select('id, first_name, full_name').in('id', takerIds);
      for (const p of data ?? []) names.set(p.id as string, (p.first_name || (p.full_name as string | null)?.split(/\s+/)[0] || 'A guardian') as string);
    }
    const rides: Record<string, string> = {};
    for (const r of rows) rides[r.event_id] = names.get(r.taker_id as string) ?? 'A guardian';
    return NextResponse.json({ rides }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[PROFILE] own rides read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
