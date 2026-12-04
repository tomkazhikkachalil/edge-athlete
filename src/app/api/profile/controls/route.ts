import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { reportRouteError } from '@/lib/observability/report';

// GET /api/profile/controls — a managed athlete's OWN Controls, read-only
// (Family console, screen 9): the five levels, who set them and when, the
// guardians' first names, and the rows already asked about.

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES || !FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const admin = getSupabaseAdmin();
    const { readControlsState, readPendingAsks } = await import('@/lib/family/controls-server');
    const state = await readControlsState(admin, user.id);
    if (!state || !state.supervised) {
      return NextResponse.json({ managed: false }, { headers: NO_STORE });
    }
    const [asks, { data: guardianRows }] = await Promise.all([
      readPendingAsks(admin, [user.id]),
      admin
        .from('profile_access')
        .select('user_id, granted_at, profiles!profile_access_user_id_fkey(first_name, display_name, full_name)')
        .eq('profile_id', user.id)
        .eq('role', 'guardian')
        .order('granted_at', { ascending: true }),
    ]);
    const guardians = (guardianRows ?? []).map(r => {
      const raw = (r as { profiles: unknown }).profiles;
      const p = (Array.isArray(raw) ? raw[0] : raw) as { first_name: string | null; display_name: string | null; full_name: string | null } | null;
      return { id: r.user_id as string, firstName: p?.first_name || p?.display_name || p?.full_name || 'Your guardian' };
    });
    // Phase 6a (328): what the athlete is told about quiet hours and a lock.
    const { readFamilySafety, readLock } = await import('@/lib/family/safety-server');
    const [safety, lock] = await Promise.all([readFamilySafety(admin, user.id), readLock(admin, user.id)]);
    const setBy = guardians.find(g => g.id === state.updatedBy) ?? guardians[0] ?? null;
    return NextResponse.json({
      managed: true,
      controls: state.controls,
      preset: state.preset,
      updatedAt: state.updatedAt,
      setByFirstName: setBy?.firstName ?? 'Your guardian',
      guardianFirstNames: guardians.map(g => g.firstName),
      asked: asks.map(a => a.row),
      quiet: safety.quiet,
      locked: !!lock,
    }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[PROFILE] controls read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
