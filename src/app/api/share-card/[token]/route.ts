import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/auth-server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { reportRouteError } from '@/lib/observability/report';

// Family console, Phase 6c (330): the card behind a share link. No account:
// the link IS the key (a 32-byte token; only its hash is stored). Unknown,
// expired, turned off, locked or no longer managed: one 404, no reason
// given. Never cached anywhere: turning the link off works at once.

const HEADERS = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' };

export async function GET(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  try {
    const limited = await enforceRateLimit(request, 'share-card');
    if (limited) return limited;
    const { token } = await params;
    const { readShareCard } = await import('@/lib/family/extras-server');
    const card = await readShareCard(getSupabaseAdmin(), token);
    if (!card) return NextResponse.json({ error: 'Not found' }, { status: 404, headers: HEADERS });
    return NextResponse.json({ card }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[SHARE CARD] read error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
