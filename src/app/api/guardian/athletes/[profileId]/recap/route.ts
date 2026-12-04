import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin, requireProfileRole } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { recapWorthShowing } from '@/lib/family/share-card';

// Family console, Phase 6c: one managed athlete's week (activities, new
// bests, posts, a photo). Read only, built from what is already recorded.
// Any manager of the athlete (a guardian or a helper). Redesign builds only.

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!(FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2) || !isUuid(profileId)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    await requireProfileRole(request, profileId, 'read');
    const admin = getSupabaseAdmin();
    const { data: p } = await admin.from('profiles').select('supervision_state').eq('id', profileId).maybeSingle();
    if (p?.supervision_state !== 'supervised') return NextResponse.json({ recap: null }, { headers: NO_STORE });
    const { readRecap } = await import('@/lib/family/extras-server');
    const recap = await readRecap(admin, profileId);
    return NextResponse.json({ recap: recapWorthShowing(recap) ? recap : null }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] recap read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
