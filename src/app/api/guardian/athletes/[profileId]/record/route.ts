import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { getSupabaseAdmin, requireProfileRole } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import { recordCsv, recordFileName } from '@/lib/family/record';

// Family console, Phase 6c: the family record as a spreadsheet file (CSV):
// consent, approvals, control and manager changes, emergency info views.
// Guardians only (manage_access: the same people who see the Managers
// screen's switches). POST, so the export is a counted, recorded act and
// never a link someone can be sent.

export async function POST(request: NextRequest, { params }: { params: Promise<{ profileId: string }> }) {
  try {
    const { profileId } = await params;
    if (!(FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2) || !isUuid(profileId)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const { user } = await requireProfileRole(request, profileId, 'manage_access');
    const limited = await enforceRateLimit(request, 'family-record-export', { userId: user.id });
    if (limited) return limited;
    const admin = getSupabaseAdmin();
    const { data: p } = await admin.from('profiles').select('first_name').eq('id', profileId).maybeSingle();
    const first = (p?.first_name as string | null) || 'the athlete';
    const { readRecord } = await import('@/lib/family/extras-server');
    const { lines, truncated } = await readRecord(admin, profileId, first);
    const { recordFamilyActivity } = await import('@/lib/family/managers-server');
    await recordFamilyActivity(admin, profileId, user.id, 'record_exported', {});
    return new NextResponse(recordCsv(lines, truncated), {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${recordFileName(first, new Date().toISOString().slice(0, 10))}"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] record export error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
