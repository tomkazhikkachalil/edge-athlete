import { notFound } from 'next/navigation';
import { getCachedSite } from '@/lib/org-sites/cached';
import type { PublicSite } from '@/lib/org-sites/server';

/** Subpage gate: the site must be published AND the module enabled —
 *  disabled modules don't exist (the R1 rule), so their subpages 404.
 *  Reads the same cached site entry as the layout, so a console toggle
 *  + revalidateTag flips home and subpages together. */
export async function requireSiteModule(slug: string, key: string): Promise<PublicSite> {
  const site = await getCachedSite(slug);
  if (!site || !site.modules.some(m => m.module_key === key && m.enabled)) notFound();
  return site;
}

/** A page two sections share (the Player page: Stats and Members, Dec 19
 *  2026): it exists while ANY of its modules is on. Answers the first one
 *  that is on, in the order given, so the caller reads that module's audience. */
export async function requireAnySiteModule(slug: string, keys: readonly string[]): Promise<{ site: PublicSite; key: string }> {
  const site = await getCachedSite(slug);
  const key = site ? keys.find(k => site.modules.some(m => m.module_key === k && m.enabled)) : undefined;
  if (!site || !key) notFound();
  return { site, key };
}
