// ── A site's old addresses — the ONE writer and reader (Dec 19 2026) ────────
// Tom's website spec (v2, 5.3): an address can be changed; the old one
// forwards to the new one and is kept for that site for twelve months. The
// table is `org_site_old_addresses` (350); the rules are `address-change.ts`.
//
// Safe before 350 has run: every read treats a missing table as "no old
// address", and the change answers 503 in plain words. The table is also the
// record of the change (who, when) — no authority-log action exists for it.

import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { ORG_ID, type OrgKind } from '@/lib/orgs/org-ref';
import { canLeaveAnother, oldAddressBlocks, reservedUntil, ADDRESS_HELD_MAX, type OldAddressRow } from './address-change';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- matches the server.ts Admin alias; schema-agnostic helper
type Admin = SupabaseClient<any, 'public', any>;

const TAG = '[ORG SITE ADDRESS]';
const TABLE = 'org_site_old_addresses';
const COLS = 'subdomain, site_id, reserved_until';

/** PostgREST's "no such table" (the schema cache has not seen 350). */
const missingTable = (error: { code?: string } | null): boolean => error?.code === 'PGRST205' || error?.code === '42P01';

export const SiteAddressSchema = z.object({ subdomain: z.string().trim().toLowerCase().min(3).max(63) });

/** The old-address rows for these addresses. Empty before 350. */
export async function readOldAddresses(admin: Admin, slugs: readonly string[]): Promise<OldAddressRow[]> {
  if (slugs.length === 0) return [];
  const { data, error } = await admin.from(TABLE).select(COLS).in('subdomain', [...slugs]);
  if (error) {
    if (!missingTable(error)) console.error(`${TAG} read error: ${error.code ?? 'unknown'}`);
    return [];
  }
  return (data ?? []) as OldAddressRow[];
}

/** Is this address closed to `siteId` (null = no site yet) because another
 *  site left it within the last twelve months? */
export async function heldByAnotherSite(admin: Admin, slug: string, siteId: string | null): Promise<boolean> {
  const [row] = await readOldAddresses(admin, [slug]);
  return oldAddressBlocks(row ?? null, siteId, new Date());
}

/** The public read: where does an address nobody has NOW forward to? The
 *  site's current address, or null. Live sites only — a draft has no public
 *  page to forward to. */
export async function forwardedAddress(admin: Admin, slug: string): Promise<string | null> {
  const [row] = await readOldAddresses(admin, [slug]);
  if (!row) return null;
  const { data } = await admin.from('org_sites').select('subdomain, published_at').eq('id', row.site_id).maybeSingle();
  const site = data as { subdomain: string | null; published_at: string | null } | null;
  return site?.published_at && site.subdomain ? site.subdomain : null;
}

export type AddressCheck = (admin: Admin, slug: string, siteId: string | null) => Promise<'available' | 'reserved' | 'taken' | 'invalid'>;
export type AddressJudge = (slug: string) => Promise<{ verdict: 'ok' | 'flagged' } | { verdict: 'refused'; reason: string }>;

/** Change the address. `check` and `judge` are the SAME rules a new site's
 *  address passes (server.ts passes its own), so nothing is easier to get by
 *  changing than by creating. */
export async function siteAddressPOST(
  admin: Admin,
  side: OrgKind,
  orgId: string,
  userId: string,
  requested: string,
  check: AddressCheck,
  judge: AddressJudge
): Promise<NextResponse> {
  const { data: current } = await admin.from('org_sites').select('id, subdomain').eq(ORG_ID, orgId).maybeSingle();
  const site = current as { id: string; subdomain: string } | null;
  if (!site) return NextResponse.json({ error: 'Site not found' }, { status: 404 });
  const next = requested.toLowerCase().trim();
  if (next === site.subdomain) return NextResponse.json({ ok: true, changed: false, subdomain: site.subdomain });

  const availability = await check(admin, next, site.id);
  if (availability !== 'available') {
    const msg =
      availability === 'invalid'
        ? 'That address has an invalid format (lowercase letters, digits and hyphens)'
        : availability === 'reserved'
          ? 'That address is reserved'
          : 'That address is already taken';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  const judged = await judge(next);
  if (judged.verdict === 'refused') return NextResponse.json({ error: judged.reason }, { status: 400 });

  // The site's own old addresses: the ceiling, and whether it is going back to one.
  const mine = await admin.from(TABLE).select(COLS).eq('site_id', site.id);
  if (mine.error) {
    if (missingTable(mine.error)) {
      return NextResponse.json({ error: 'Changing an address is not available yet. Try again later.' }, { status: 503 });
    }
    console.error(`${TAG} own rows error for ${side} ${orgId}: ${mine.error.code ?? 'unknown'}`);
    return NextResponse.json({ error: 'Failed to change the address' }, { status: 500 });
  }
  const now = new Date();
  if (!canLeaveAnother((mine.data ?? []) as OldAddressRow[], next, now)) {
    return NextResponse.json(
      { error: `This site already keeps ${ADDRESS_HELD_MAX} old addresses. One of them has to run out before the address can change again.` },
      { status: 400 }
    );
  }

  // 1. Keep the address being left (written FIRST: until the site moves, the
  //    site's own row wins every lookup, so an early row is harmless).
  const kept = await admin
    .from(TABLE)
    .upsert({ subdomain: site.subdomain, site_id: site.id, retired_at: now.toISOString(), reserved_until: reservedUntil(now).toISOString(), retired_by: userId }, { onConflict: 'subdomain' });
  if (kept.error) {
    console.error(`${TAG} keep error for ${side} ${orgId}: ${kept.error.code ?? 'unknown'}`);
    return NextResponse.json({ error: 'Failed to change the address' }, { status: 500 });
  }
  // 2. Free the row of the address being taken (the site's own old address,
  //    or one whose twelve months are over — `check` let it through).
  const freed = await admin.from(TABLE).delete().eq('subdomain', next);
  if (freed.error) console.error(`${TAG} free error for ${side} ${orgId}: ${freed.error.code ?? 'unknown'}`);
  // 3. Move the site. The unique index on the address is the last word on "taken".
  const moved = await admin.from('org_sites').update({ subdomain: next }).eq('id', site.id).eq('subdomain', site.subdomain).select('id');
  if (moved.error || !moved.data || moved.data.length === 0) {
    await admin.from(TABLE).delete().eq('subdomain', site.subdomain).eq('site_id', site.id);
    if (moved.error?.code === '23505') return NextResponse.json({ error: 'That address is already taken' }, { status: 400 });
    console.error(`${TAG} move error for ${side} ${orgId}: ${moved.error?.code ?? 'no row'}`);
    return NextResponse.json({ error: 'Failed to change the address' }, { status: moved.error ? 500 : 409 });
  }

  // Both addresses are cached: the old one as the site, the new one maybe as "no site here".
  revalidateTag(`org-site:${site.subdomain}`, { expire: 0 });
  revalidateTag(`org-site:${next}`, { expire: 0 });
  revalidateTag('org-sitemap', { expire: 0 });
  return NextResponse.json({ ok: true, changed: true, subdomain: next, previous: site.subdomain });
}
