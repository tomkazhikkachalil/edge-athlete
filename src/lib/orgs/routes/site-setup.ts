// ── One handler for both kinds: the body of /api/{leagues,clubs}/[id]/site/setup ──
// The two route files are shims that pass their kind; the gates live HERE.

import { NextRequest, NextResponse } from 'next/server';
import { type OrgKind, ORG_LABEL } from '@/lib/orgs/org-ref';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { parseBody } from '@/lib/validation';
import { SiteSetupSchema, siteExists, siteSetupPOST } from '@/lib/org-sites/setup-server';
import { requireOrgManager } from '@/lib/orgs/structure-server';
import { UUID_RE } from '@/lib/golf/course-catalog';
import { reportRouteError } from '@/lib/observability/report';

// ── /api/{leagues,clubs}/[id]/site/setup — the five-step setup's one write (Dec 19 2026) ──
// Making a site is the organization's own act (manage_org, as POST /site is);
// running the setup again on a site that exists is the Website section
// (manage_site). The `org-site` bucket meters it: one call per setup.

export async function siteSetupRoutePOST(request: NextRequest, kind: OrgKind, params: { id: string }) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'org-site', { userId: user.id });
    if (limited) return limited;
    const { id } = params;
    if (!UUID_RE.test(id)) {
      return NextResponse.json({ error: `${ORG_LABEL[kind]} not found` }, { status: 404 });
    }
    const admin = getSupabaseAdmin();
    const exists = await siteExists(admin, id);
    const gate = await requireOrgManager(admin, user, kind, id, exists ? { intent: 'manage_site' } : undefined);
    if (!gate.ok) return gate.response;
    const parsed = await parseBody(request, SiteSetupSchema);
    if (!parsed.success) return parsed.response;
    return await siteSetupPOST(admin, kind, id, gate.org.name, parsed.data, user.id);
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError(`[ORG SITE SETUP] ${kind} POST error:`, error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
