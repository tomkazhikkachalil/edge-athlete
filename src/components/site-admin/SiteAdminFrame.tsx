'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import AppHeader from '@/components/AppHeader';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';
import { ORG_ROUTE_FAMILY, isOrgKind } from '@/lib/orgs/org-ref';
import { appBaseUrl, orgSitePath } from '@/lib/org-sites/urls';
import { parseThemeTokens } from '@/lib/org-sites/validate';
import { monogramOf } from '@/lib/site-builder/setup';

/**
 * Site admin — the frame every site admin screen sits in (Dec 19 2026): the
 * door, the top bar and the menu. Tom's website spec v2, section 7.
 *
 * The door is the site read (`manage_site`): it answers only to someone who
 * may enter the Website section, so a stranger is told who the screen is for
 * and a site that does not exist yet is said so. The screens inside read
 * their own lists through the routes the console uses.
 */

export const ADMIN_LABEL = 'text-xs font-semibold uppercase tracking-widest text-tertiary';
export const ADMIN_GHOST = 'ea-interactive inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-secondary disabled:opacity-50';
export const ADMIN_SOLID = 'ea-interactive inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-brand px-4 text-sm font-semibold text-white disabled:opacity-50';

export async function readJson<T>(url: string): Promise<{ status: number; body: T | null }> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    return { status: res.status, body: res.ok ? ((await res.json()) as T) : null };
  } catch {
    return { status: 0, body: null };
  }
}

export interface SiteAdminContext {
  /** `/api/{leagues|clubs}/{id}` */
  api: string;
  consoleHref: string;
  adminHref: string;
  memberCount: number | null;
}

export type SiteAdminTab = 'home' | 'lists';

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

interface SiteRow {
  subdomain: string;
  published_at: string | null;
  theme_token_set: unknown;
}

export default function SiteAdminFrame({ active, children }: { active: SiteAdminTab; children: (ctx: SiteAdminContext) => ReactNode }) {
  const params = useParams();
  const side = params.side as string;
  const orgId = params.id as string;
  const validSide = isOrgKind(side);
  const plural = ORG_ROUTE_FAMILY[validSide ? side : 'club'];
  const api = `/api/${plural}/${orgId}`;
  const consoleHref = `/app/org/${side}/${orgId}`;
  const adminHref = `${consoleHref}/site/admin`;

  const { user, initialAuthCheckComplete } = useAuth();
  const { showError, showNotice } = useToast();

  const [load, setLoad] = useState<LoadState>('loading');
  const [orgName, setOrgName] = useState('');
  const [site, setSite] = useState<SiteRow | null>(null);
  const [memberCount, setMemberCount] = useState<number | null>(null);

  useEffect(() => {
    if (!validSide || !user?.id) return;
    let cancelled = false;
    (async () => {
      const [org, siteRes] = await Promise.all([
        readJson<{ league?: { name?: string }; club?: { name?: string }; memberCount?: number }>(api),
        readJson<{ site: SiteRow | null }>(`${api}/site`),
      ]);
      if (cancelled) return;
      if (siteRes.status === 401 || siteRes.status === 403 || siteRes.status === 404) {
        setLoad('forbidden');
        return;
      }
      if (!siteRes.body || !org.body) {
        setLoad('error');
        return;
      }
      setOrgName(org.body.league?.name ?? org.body.club?.name ?? '');
      setSite(siteRes.body.site);
      setMemberCount(typeof org.body.memberCount === 'number' ? org.body.memberCount : null);
      setLoad('ready');
    })();
    return () => {
      cancelled = true;
    };
  }, [validSide, api, user?.id]);

  const copyAddress = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showNotice('Site admin', 'Address copied');
    } catch {
      showError('Site admin', 'Could not copy. Select the address and copy it.');
    }
  };

  if (!initialAuthCheckComplete || (user && validSide && load === 'loading')) {
    return (
      <div className="min-h-screen bg-canvas">
        <AppHeader showSearch={false} />
        <div className="flex items-center justify-center py-20">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand" />
        </div>
      </div>
    );
  }

  if (!user || !validSide || load !== 'ready') {
    const failed = !!user && validSide && load === 'error';
    return (
      <div className="min-h-screen bg-canvas">
        <AppHeader showSearch={false} />
        <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-20 text-center" data-site-admin-refused="">
          <h1 className="text-2xl font-bold text-primary">{failed ? 'Site admin did not load' : 'Site admin is for the people who run this site'}</h1>
          <p className="text-base text-secondary">{failed ? 'Check your connection and open it again.' : 'Ask an owner to add you to the team.'}</p>
          <Link href={failed ? consoleHref : '/'} className={ADMIN_GHOST}>
            {failed ? 'Back to the console' : 'Go home'}
          </Link>
        </div>
      </div>
    );
  }

  if (!site) {
    return (
      <div className="min-h-screen bg-canvas">
        <AppHeader showSearch={false} />
        <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-20 text-center" data-site-admin-nosite="">
          <h1 className="text-2xl font-bold text-primary">No site yet</h1>
          <p className="text-base text-secondary">Make the site first. Its admin opens here afterwards.</p>
          <Link href={consoleHref} className={ADMIN_SOLID}>
            Open the console
          </Link>
        </div>
      </div>
    );
  }

  const tokens = parseThemeTokens(site.theme_token_set);
  const siteName = tokens.wordmark ?? orgName;
  const liveNow = !!site.published_at;
  const path = orgSitePath(site.subdomain);
  const address = `${appBaseUrl().replace(/^https?:\/\//, '')}${path}`;
  const tabs: { id: SiteAdminTab; label: string; href: string }[] = [
    { id: 'home', label: 'Home', href: adminHref },
    { id: 'lists', label: 'Lists', href: `${adminHref}/lists` },
  ];

  return (
    <div className="min-h-screen bg-canvas" data-site-admin={active}>
      <AppHeader showSearch={false} />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6">
        {/* The top bar: who, live or not, the address, the two doors. */}
        <header className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand text-base font-bold text-white">
              {monogramOf(siteName)}
            </span>
            <div className="min-w-0">
              <p className={ADMIN_LABEL}>Site admin</p>
              <p className="truncate text-lg font-bold text-primary">{siteName}</p>
            </div>
            <span
              className={`ml-1 inline-flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-xs font-bold ${liveNow ? 'border-emerald-500 text-emerald-600' : 'border-border-strong text-tertiary'}`}
              data-site-admin-status={liveNow ? 'live' : 'offline'}
            >
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${liveNow ? 'bg-emerald-500' : 'bg-gray-400'}`} />
              {liveNow ? 'Live' : 'Offline'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex min-h-[44px] min-w-0 max-w-full items-center gap-2 rounded-full border border-border-strong pl-4 pr-1 text-sm text-secondary" data-site-admin-address="">
              <span className="min-w-0 truncate">{address}</span>
              <button type="button" onClick={() => void copyAddress(`https://${address}`)} className="ea-interactive min-h-[36px] shrink-0 rounded-full px-3 text-xs font-bold text-brand-fg" data-site-admin-copy="">
                Copy
              </button>
            </span>
            <Link href={`${consoleHref}/site/setup`} className={ADMIN_GHOST} data-site-admin-edit="">
              Edit site
            </Link>
            {liveNow && (
              <a href={path} target="_blank" rel="noreferrer" className={ADMIN_GHOST} data-site-admin-view="">
                View site
              </a>
            )}
          </div>
        </header>

        {/* The menu: the screens that exist. */}
        <nav aria-label="Site admin" className="flex flex-wrap gap-2">
          {tabs.map(t => (
            <Link
              key={t.id}
              href={t.href}
              aria-current={active === t.id ? 'page' : undefined}
              className={`ea-interactive inline-flex min-h-[44px] items-center rounded-lg border px-4 text-sm font-semibold ${active === t.id ? 'border-brand bg-brand-soft text-primary' : 'border-border-strong text-secondary'}`}
              data-site-admin-tab={t.id}
            >
              {t.label}
            </Link>
          ))}
          <Link href={consoleHref} className="ea-interactive inline-flex min-h-[44px] items-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-secondary">
            Console
          </Link>
        </nav>

        {children({ api, consoleHref, adminHref, memberCount })}
      </div>
    </div>
  );
}
