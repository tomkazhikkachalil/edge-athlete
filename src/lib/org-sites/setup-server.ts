// ── The five-step website setup — the server side (Dec 19 2026) ─────────────
// ONE call writes a whole setup: it makes the site when the organization has
// none (the same `siteCreatePOST` the console's old card used, so the address
// rules are today's), then applies the sections and the look to the DRAFT as
// one write (`applyDraftActions`). Nothing goes live here.
//
// Running it again on a site that exists is "Edit site": the address is not
// touched, and only the switches and the look are written.
//
// The actions come from `setup.ts setupActions`, the same pure function the
// screen reads, so what the owner saw is what is stored.

import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { ORG_ID, type OrgKind } from '@/lib/orgs/org-ref';
import { ACCENT_MAX_LUMINANCE, HEX_COLOR_RE, THEME_APPEARANCES, WORDMARK_MAX, hexLuminance } from './validate';
import { loadOrgSport, siteCreatePOST } from './server';
import { applyDraftActions } from './revisions-server';
import {
  GOLF_SETUP_OFF_MODULES,
  SETUP_SECTION_IDS,
  defaultSectionState,
  setupActions,
  setupReadyFor,
  setupSectionsFor,
  type SetupSectionState,
} from '@/lib/site-builder/setup';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches the server.ts Admin alias; schema-agnostic helper
type Admin = SupabaseClient<any, 'public', any>;

const TAG = '[ORG SITE SETUP]';

const colour = z
  .string()
  .regex(HEX_COLOR_RE, 'Must be a #rrggbb color')
  .refine(v => hexLuminance(v) <= ACCENT_MAX_LUMINANCE, 'Choose a darker color');

export const SiteSetupSchema = z.object({
  /** Needed only when the site does not exist yet. */
  subdomain: z.string().trim().toLowerCase().max(63).optional(),
  /** The name on the site; stored only when it differs from the organization's. */
  name: z.string().trim().max(WORDMARK_MAX).optional(),
  main: colour,
  second: colour,
  appearance: z.enum(THEME_APPEARANCES),
  sections: z.record(z.enum(SETUP_SECTION_IDS), z.boolean()),
});
export type SiteSetupInput = z.infer<typeof SiteSetupSchema>;

/** Does this organization have a site? The route picks its gate from it. */
export async function siteExists(admin: Admin, orgId: string): Promise<boolean> {
  const { data } = await admin.from('org_sites').select('id').eq(ORG_ID, orgId).maybeSingle();
  return !!data;
}

export async function siteSetupPOST(
  admin: Admin,
  side: OrgKind,
  orgId: string,
  orgName: string,
  input: SiteSetupInput,
  userId: string
): Promise<NextResponse> {
  const sportKey = await loadOrgSport(admin, side, orgId);
  if (!setupReadyFor(sportKey)) {
    return NextResponse.json({ error: 'This setup is not ready for your sport yet' }, { status: 400 });
  }

  let created = false;
  if (!(await siteExists(admin, orgId))) {
    if (!input.subdomain) return NextResponse.json({ error: 'Pick a web address' }, { status: 400 });
    const made = await siteCreatePOST(admin, side, orgId, orgName, input.subdomain, userId);
    // The address rules answer in their own words (taken, reserved, the reason).
    if (!made.ok) return made;
    created = true;
  }

  const sections = setupSectionsFor(sportKey);
  const state: SetupSectionState = { ...defaultSectionState(sections), ...input.sections };
  const name = input.name?.trim();
  const actions = setupActions(sections, GOLF_SETUP_OFF_MODULES, {
    sections: state,
    main: input.main.toLowerCase(),
    second: input.second.toLowerCase(),
    appearance: input.appearance,
    ...(name && name !== orgName.trim() ? { wordmark: name } : {}),
  });

  const result = await applyDraftActions(admin, side, orgId, userId, actions, { side, sportKey });
  if (result.status === 'not_found') return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  if (result.status === 'conflict') {
    return NextResponse.json({ error: 'The site changed while you were setting it up. Try again.', created }, { status: 409 });
  }
  if (result.status === 'error') {
    console.error(`${TAG} apply error for ${side} ${orgId}`);
    // The site exists (when it was just made); the screen says so and the owner presses the button again.
    return NextResponse.json({ error: 'Your site was made, but its sections and colours were not saved. Try again.', created }, { status: 500 });
  }

  const { data: site } = await admin.from('org_sites').select('id, subdomain, published_at').eq(ORG_ID, orgId).maybeSingle();
  return NextResponse.json({ ok: true, created, site: site ?? null }, { status: created ? 201 : 200 });
}
