import type { NextRequest } from 'next/server';
import { siteSetupRoutePOST } from '@/lib/orgs/routes/site-setup';

// ── /api/leagues/[id]/site/setup — a shim ──
// The body is src/lib/orgs/routes/site-setup.ts, one handler for both kinds;
// the gates live there (the route-authz audit follows the delegation).

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return siteSetupRoutePOST(request, 'league', await params);
}
