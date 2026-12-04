import { NextRequest, NextResponse } from 'next/server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';
import { COPOST_PENDING, firstNameOf } from '@/lib/family/copost';

// GET /api/profile/copost-requests — the signed-in athlete's OWN co-posts
// still waiting for their OK (Family console, Phase 3, screen 12). Not
// flag-gated: a waiting post must always be answerable. Empty for everyone
// who has none.

const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const { data, error } = await getSupabaseAdmin()
      .from('posts')
      .select('id, caption, created_at, created_by:created_by_user_id ( first_name, full_name )')
      .eq('profile_id', user.id)
      .eq('status', COPOST_PENDING)
      .order('created_at', { ascending: true })
      .limit(20);
    if (error) throw error;
    const requests = (data ?? []).map(row => {
      const raw = (row as { created_by: unknown }).created_by;
      const author = (Array.isArray(raw) ? raw[0] : raw) as { first_name: string | null; full_name: string | null } | null;
      return { id: row.id as string, caption: (row.caption as string | null) ?? null, from: firstNameOf(author, 'Your guardian') };
    });
    return NextResponse.json({ requests }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[PROFILE] copost requests read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
