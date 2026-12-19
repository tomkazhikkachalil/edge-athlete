// ── One handler for both kinds: the body of /api/{leagues,clubs}/[id]/site/address ──
// The two route files are shims that pass their kind; the gates live HERE.

import { NextRequest, NextResponse } from 'next/server';
import { type OrgKind, ORG_LABEL } from '@/lib/orgs/org-ref';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { parseBody } from '@/lib/validation';
import { SiteAddressSchema } from '@/lib/org-sites/address-server';
import { siteAddressChangePOST } from '@/lib/org-sites/server';
import { requireOrgManager } from '@/lib/orgs/structure-server';
import { UUID_RE } from '@/lib/golf/course-catalog';
import { reportRouteError } from '@/lib/observability/report';

// ── /api/{leagues,clubs}/[id]/site/address — change the web address (Dec 19 2026) ──
// The organization's own act, like making the site: manage_org (the default
// gate), never the Website section's manage_site. The `org-site` bucket meters it.

export async function siteAddressRoutePOST(request: NextRequest, kind: OrgKind, params: { id: string }) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'org-site', { userId: user.id });
    if (limited) return limited;
    const { id } = params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: `${ORG_LABEL[kind]} not found` }, { status: 404 });
    }
    const admin = getSupabaseAdmin();
    const gate = await requireOrgManager(admin, user, kind, id);
    if (!gate.ok) return gate.response;
    const parsed = await parseBody(request, SiteAddressSchema);
    if (!parsed.success) return parsed.response;
    return await siteAddressChangePOST(admin, kind, id, user.id, parsed.data.subdomain);
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError(`[ORG SITE ADDRESS] ${kind} POST error:`, error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
