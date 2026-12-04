import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { enforceRateLimit } from '@/lib/rate-limit';
import { isControlRow } from '@/lib/family/controls';
import { reportRouteError } from '@/lib/observability/report';

// POST /api/profile/controls/asks { row } — a managed athlete asks their
// guardians for one step more freedom on a Controls row (Family console,
// SPEC 2.4). One open ask per row; every guardian is told and answers from
// Needs you.

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES || !FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    // An ask rings every guardian: a few a day is far past real use.
    const limited = await enforceRateLimit(request, 'control-ask', { userId: user.id });
    if (limited) return limited;

    const body = (await request.json().catch(() => ({}))) as { row?: unknown };
    if (!isControlRow(body.row)) {
      return NextResponse.json({ error: 'Invalid row' }, { status: 400 });
    }
    const { createAsk } = await import('@/lib/family/controls-server');
    const result = await createAsk(getSupabaseAdmin(), user.id, body.row);
    if (!result.ok) {
      if (result.reason === 'not_supervised') {
        return NextResponse.json({ error: 'Only a managed athlete can ask.' }, { status: 403 });
      }
      if (result.reason === 'nothing_to_ask') {
        return NextResponse.json({ error: 'This is already as free as it goes.' }, { status: 409 });
      }
      if (result.reason === 'already_asked') {
        return NextResponse.json({ error: 'You already asked. Your guardian has not answered yet.' }, { status: 409 });
      }
      return NextResponse.json({ error: 'Could not send your ask. Please try again.' }, { status: 500 });
    }
    return NextResponse.json({ ok: true, row: result.ask.row }, { status: 201 });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[PROFILE] controls ask error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
