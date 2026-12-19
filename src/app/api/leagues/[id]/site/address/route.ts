import type { NextRequest } from 'next/server';
import { siteAddressRoutePOST } from '@/lib/orgs/routes/site-address';

// ── /api/leagues/[id]/site/address — a shim ──
// The body is src/lib/orgs/routes/site-address.ts, one handler for both kinds;
// the gates live there (the route-authz audit follows the delegation).

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return siteAddressRoutePOST(request, 'league', await params);
}
