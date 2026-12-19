'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import AppHeader from '@/components/AppHeader';
import ConfirmModal from '@/components/ConfirmModal';
import FaIcon from '@/components/FaIcon';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';
import { faCircleCheck } from '@/lib/icons/fa/circle-check';
import { FEATURE_FLAGS } from '@/lib/features';
import { ORG_ROUTE_FAMILY, isOrgKind } from '@/lib/orgs/org-ref';
import { appBaseUrl, orgSitePath } from '@/lib/org-sites/urls';
import { parseThemeTokens } from '@/lib/org-sites/validate';
import { monogramOf } from '@/lib/site-builder/setup';
import { agoLabel, initialsOf, needsYou, registeredCount, type JoinRequestIn, type NeedsYouItem, type RegistrationIn, type SiteMessageIn } from '@/lib/site-admin/needs-you';

/**
 * Site admin, Home (Tom's website spec v2, section 7; first part, Dec 19 2026).
 *
 * One screen for what waits: requests to join, messages from the site, new
 * sign ups. Every list already exists with its own writer and its own gate
 * (join-requests, site/forms, registrations); this screen reads each one the
 * viewer is allowed to read and acts through the SAME routes the console
 * uses. A list the viewer may not read is absent, so a person sees exactly
 * what their role allows. Nothing new is stored.
 */

type LoadState = 'loading' | 'ready' | 'forbidden' | 'error';

interface SiteRow {
  subdomain: string;
  published_at: string | null;
  theme_token_set: unknown;
}

const TILE = 'flex min-h-[96px] flex-col justify-between rounded-lg border border-border bg-surface p-4';
const TILE_LABEL = 'text-xs font-semibold uppercase tracking-widest text-tertiary';
const GHOST = 'ea-interactive inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg border border-border-strong px-4 text-sm font-semibold text-secondary disabled:opacity-50';
const SOLID = 'ea-interactive inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-lg bg-brand px-4 text-sm font-semibold text-white disabled:opacity-50';

async function readJson<T>(url: string): Promise<{ status: number; body: T | null }> {
  try {
    const res = await fetch(url, { cache: 'no-store' });
    return { status: res.status, body: res.ok ? ((await res.json()) as T) : null };
  } catch {
    return { status: 0, body: null };
  }
}

export default function SiteAdminHome() {
  const params = useParams();
  const side = params.side as string;
  const orgId = params.id as string;
  const validSide = isOrgKind(side);
  const plural = ORG_ROUTE_FAMILY[validSide ? side : 'club'];
  const consoleHref = `/app/org/${side}/${orgId}`;

  const { user, initialAuthCheckComplete } = useAuth();
  const { showError, showNotice } = useToast();

  const [load, setLoad] = useState<LoadState>('loading');
  const [orgName, setOrgName] = useState('');
  const [site, setSite] = useState<SiteRow | null>(null);
  const [members, setMembers] = useState<number | null>(null);
  const [roster, setRoster] = useState<number | null>(null);
  const [visitors, setVisitors] = useState<number | null>(null);
  const [joins, setJoins] = useState<JoinRequestIn[] | null>(null);
  const [messages, setMessages] = useState<SiteMessageIn[] | null>(null);
  const [registrations, setRegistrations] = useState<RegistrationIn[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<string, NeedsYouItem>>({});
  const [declining, setDeclining] = useState<NeedsYouItem | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    if (!validSide || !user?.id) return;
    let cancelled = false;
    (async () => {
      const base = `/api/${plural}/${orgId}`;
      const [org, siteRes, structure, joinRes, formRes, statRes, regRes] = await Promise.all([
        readJson<{ league?: { name?: string }; club?: { name?: string }; memberCount?: number }>(base),
        readJson<{ site: SiteRow | null }>(`${base}/site`),
        readJson<{ counts?: { rosterAthletes?: number } }>(`${base}/structure`),
        readJson<{ requests?: JoinRequestIn[] }>(`${base}/join-requests`),
        readJson<{ submissions: SiteMessageIn[]; supported?: boolean }>(`${base}/site/forms?state=open`),
        readJson<{ supported: boolean; stats?: { totals?: { visitors?: number } } }>(`${base}/site/stats?days=7`),
        FEATURE_FLAGS.FEATURE_ORG_REGISTRATION
          ? readJson<{ available?: boolean; registrations?: RegistrationIn[] }>(`${base}/registrations`)
          : Promise.resolve({ status: 0, body: null }),
      ]);
      if (cancelled) return;
      // The site read is the door: it answers only to someone who may enter the Website section.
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
      setMembers(typeof org.body.memberCount === 'number' ? org.body.memberCount : null);
      setRoster(typeof structure.body?.counts?.rosterAthletes === 'number' ? structure.body.counts.rosterAthletes : null);
      setJoins(joinRes.body ? (joinRes.body.requests ?? []) : null);
      setMessages(formRes.body && formRes.body.supported !== false ? formRes.body.submissions : null);
      setVisitors(statRes.body?.supported && typeof statRes.body.stats?.totals?.visitors === 'number' ? statRes.body.stats.totals.visitors : null);
      setRegistrations(regRes.body && regRes.body.available !== false ? (regRes.body.registrations ?? []) : null);
      setNow(new Date());
      setLoad('ready');
    })();
    return () => {
      cancelled = true;
    };
  }, [validSide, plural, orgId, user?.id]);

  const waiting = useMemo(() => needsYou({ joins, messages, registrations }), [joins, messages, registrations]);
  // A message that was opened here stays on the list (read, with its words showing) until the page is left.
  const rows = useMemo(() => {
    const keys = new Set(waiting.map(i => i.key));
    const kept = Object.values(opened).filter(i => !keys.has(i.key));
    return [...waiting, ...kept].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key.localeCompare(b.key)));
  }, [waiting, opened]);
  const registered = registeredCount(registrations);

  const decide = useCallback(
    async (item: NeedsYouItem, decision: 'approve' | 'decline') => {
      setBusy(item.key);
      try {
        const res = await fetch(`/api/${plural}/${orgId}/join-requests`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ requestId: item.id, decision }),
        });
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        // 409 = somebody else already decided it: it is gone either way.
        if (!res.ok && res.status !== 409) {
          showError('Site admin', body.error || 'Could not decide the request');
          return;
        }
        setJoins(list => (list ?? []).filter(j => j.id !== item.id));
        if (decision === 'approve' && res.ok) setMembers(n => (n === null ? n : n + 1));
      } catch {
        showError('Site admin', 'Could not decide the request');
      } finally {
        setBusy(null);
      }
    },
    [plural, orgId, showError]
  );

  const read = useCallback(
    async (item: NeedsYouItem) => {
      setBusy(item.key);
      try {
        const res = await fetch(`/api/${plural}/${orgId}/site/forms`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: item.id, read: true }),
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          showError('Site admin', body.error || 'Could not open the message');
          return;
        }
        setOpened(o => ({ ...o, [item.key]: item }));
        setMessages(list => (list ?? []).map(m => (m.id === item.id ? { ...m, readAt: new Date().toISOString() } : m)));
      } catch {
        showError('Site admin', 'Could not open the message');
      } finally {
        setBusy(null);
      }
    },
    [plural, orgId, showError]
  );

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
          <Link href={failed ? consoleHref : '/'} className={GHOST}>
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
          <Link href={consoleHref} className={SOLID}>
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

  return (
    <div className="min-h-screen bg-canvas" data-site-admin="">
      <AppHeader showSearch={false} />
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6">
        {/* The top bar: who, live or not, the address, the two doors. */}
        <header className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-center gap-3">
            <span aria-hidden="true" className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-brand text-base font-bold text-white">
              {monogramOf(siteName)}
            </span>
            <div className="min-w-0">
              <p className={TILE_LABEL}>Site admin</p>
              <h1 className="truncate text-lg font-bold text-primary">{siteName}</h1>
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
            <Link href={`${consoleHref}/site/setup`} className={GHOST} data-site-admin-edit="">
              Edit site
            </Link>
            {liveNow && (
              <a href={path} target="_blank" rel="noreferrer" className={GHOST} data-site-admin-view="">
                View site
              </a>
            )}
          </div>
        </header>

        {/* The four tiles. */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className={`${TILE} ${waiting.length > 0 ? 'border-amber-400' : ''}`}>
            <span className={TILE_LABEL}>Waiting for you</span>
            <span className={`text-[32px] font-bold leading-none ${waiting.length > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-primary'}`} data-site-admin-waiting="">
              {waiting.length}
            </span>
          </div>
          <div className={TILE}>
            <span className={TILE_LABEL}>{registered !== null ? 'Registered' : 'On the roster'}</span>
            <span className="text-[32px] font-bold leading-none text-primary" data-site-admin-registered="">
              {registered ?? roster ?? '—'}
            </span>
          </div>
          <div className={TILE}>
            <span className={TILE_LABEL}>Members</span>
            <span className="text-[32px] font-bold leading-none text-primary" data-site-admin-members="">
              {members ?? '—'}
            </span>
          </div>
          <div className={TILE}>
            <span className={TILE_LABEL}>Visitors this week</span>
            <span className="text-[32px] font-bold leading-none text-primary" data-site-admin-visitors="">
              {visitors ?? '—'}
            </span>
          </div>
        </div>

        {/* Needs you. */}
        <section aria-label="Needs you" className="rounded-lg border border-border bg-surface">
          <h2 className="border-b border-border px-4 py-3 text-lg font-bold text-primary">Needs you</h2>
          {rows.length === 0 ? (
            <div className="flex flex-col items-center gap-3 px-4 py-12 text-center" data-site-admin-clear="">
              <FaIcon icon={faCircleCheck} className="text-[32px] text-emerald-500" />
              <p className="text-base font-semibold text-primary">Nothing is waiting</p>
              <p className="text-sm text-secondary">Requests to join, messages and new sign ups show here.</p>
            </div>
          ) : (
            <ul>
              {rows.map(item => {
                const isOpen = !!opened[item.key];
                return (
                  <li key={item.key} className="flex flex-col gap-3 border-b border-border px-4 py-3 last:border-b-0 sm:flex-row sm:items-center" data-site-admin-row={item.type}>
                    <div className="flex min-w-0 flex-1 items-start gap-3">
                      <span
                        aria-hidden="true"
                        className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-sm font-bold ${isOpen ? 'border border-border-strong text-tertiary' : 'border-2 border-dashed border-amber-400 text-amber-600 dark:text-amber-400'}`}
                      >
                        {initialsOf(item.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-base font-semibold text-primary">{item.type === 'message' ? `Message from ${item.name}` : item.name}</p>
                        <p className="text-sm text-secondary">
                          {item.detail} · {agoLabel(item.at, now)}
                        </p>
                        {item.note && (
                          <p className={`mt-1 whitespace-pre-wrap break-words text-sm text-primary ${isOpen || item.type === 'join' ? '' : 'line-clamp-1 text-secondary'}`} data-site-admin-note="">
                            {item.note}
                          </p>
                        )}
                        {isOpen && item.type === 'message' && item.email && (
                          <a href={`mailto:${item.email}`} className="mt-1 inline-block break-all text-sm font-semibold text-brand-fg">
                            {item.email}
                          </a>
                        )}
                      </div>
                    </div>
                    <div className="flex shrink-0 flex-wrap gap-2 sm:justify-end">
                      {item.type === 'join' && (
                        <>
                          <button type="button" disabled={busy === item.key} onClick={() => setDeclining(item)} className={GHOST} data-site-admin-decline="">
                            Decline
                          </button>
                          <button type="button" disabled={busy === item.key} onClick={() => void decide(item, 'approve')} className={SOLID} data-site-admin-approve="">
                            Approve
                          </button>
                        </>
                      )}
                      {item.type === 'message' && !isOpen && (
                        <button type="button" disabled={busy === item.key} onClick={() => void read(item)} className={GHOST} data-site-admin-read="">
                          Read
                        </button>
                      )}
                      {item.type === 'registration' && (
                        <Link href={`${consoleHref}#registrations`} className={GHOST} data-site-admin-open="">
                          Open
                        </Link>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <Link href={consoleHref} className="self-start text-sm font-semibold text-brand-fg">
          Everything else is in the console →
        </Link>
      </div>

      <ConfirmModal
        isOpen={declining !== null}
        title="Decline this request?"
        message={declining ? `${declining.name} is told the request was declined. The request is removed; they can ask again.` : ''}
        confirmText="Decline"
        cancelText="Keep it"
        onConfirm={() => {
          const item = declining;
          setDeclining(null);
          if (item) void decide(item, 'decline');
        }}
        onCancel={() => setDeclining(null)}
      />
    </div>
  );
}
