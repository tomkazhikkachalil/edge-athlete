'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import ConfirmModal from '@/components/ConfirmModal';
import FaIcon from '@/components/FaIcon';
import { useToast } from '@/components/Toast';
import { faCircleCheck } from '@/lib/icons/fa/circle-check';
import { FEATURE_FLAGS } from '@/lib/features';
import { agoLabel, initialsOf, needsYou, registeredCount, type JoinRequestIn, type NeedsYouItem, type RegistrationIn, type SiteMessageIn } from '@/lib/site-admin/needs-you';
import SiteAdminFrame, { ADMIN_GHOST, ADMIN_LABEL, ADMIN_SOLID, readJson, type SiteAdminContext } from './SiteAdminFrame';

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

const TILE = 'flex min-h-[96px] flex-col justify-between rounded-lg border border-border bg-surface p-4';

function HomeBody({ ctx }: { ctx: SiteAdminContext }) {
  const { api, consoleHref, adminHref } = ctx;
  const { showError } = useToast();

  const [loaded, setLoaded] = useState(false);
  const [roster, setRoster] = useState<number | null>(null);
  const [visitors, setVisitors] = useState<number | null>(null);
  const [joins, setJoins] = useState<JoinRequestIn[] | null>(null);
  const [messages, setMessages] = useState<SiteMessageIn[] | null>(null);
  const [registrations, setRegistrations] = useState<RegistrationIn[] | null>(null);
  const [approved, setApproved] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [opened, setOpened] = useState<Record<string, NeedsYouItem>>({});
  const [declining, setDeclining] = useState<NeedsYouItem | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [structure, joinRes, formRes, statRes, regRes] = await Promise.all([
        readJson<{ counts?: { rosterAthletes?: number } }>(`${api}/structure`),
        readJson<{ requests?: JoinRequestIn[] }>(`${api}/join-requests`),
        readJson<{ submissions: SiteMessageIn[]; supported?: boolean }>(`${api}/site/forms?state=open`),
        readJson<{ supported: boolean; stats?: { totals?: { visitors?: number } } }>(`${api}/site/stats?days=7`),
        FEATURE_FLAGS.FEATURE_ORG_REGISTRATION
          ? readJson<{ available?: boolean; registrations?: RegistrationIn[] }>(`${api}/registrations`)
          : Promise.resolve({ status: 0, body: null }),
      ]);
      if (cancelled) return;
      setRoster(typeof structure.body?.counts?.rosterAthletes === 'number' ? structure.body.counts.rosterAthletes : null);
      setJoins(joinRes.body ? (joinRes.body.requests ?? []) : null);
      setMessages(formRes.body && formRes.body.supported !== false ? formRes.body.submissions : null);
      setVisitors(statRes.body?.supported && typeof statRes.body.stats?.totals?.visitors === 'number' ? statRes.body.stats.totals.visitors : null);
      setRegistrations(regRes.body && regRes.body.available !== false ? (regRes.body.registrations ?? []) : null);
      setNow(new Date());
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [api]);

  const waiting = useMemo(() => needsYou({ joins, messages, registrations }), [joins, messages, registrations]);
  // A message that was opened here stays on the list (read, with its words showing) until the page is left.
  const rows = useMemo(() => {
    const keys = new Set(waiting.map(i => i.key));
    const kept = Object.values(opened).filter(i => !keys.has(i.key));
    return [...waiting, ...kept].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.key.localeCompare(b.key)));
  }, [waiting, opened]);
  const registered = registeredCount(registrations);
  const members = ctx.memberCount === null ? null : ctx.memberCount + approved;

  const decide = useCallback(
    async (item: NeedsYouItem, decision: 'approve' | 'decline') => {
      setBusy(item.key);
      try {
        const res = await fetch(`${api}/join-requests`, {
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
        if (decision === 'approve' && res.ok) setApproved(n => n + 1);
      } catch {
        showError('Site admin', 'Could not decide the request');
      } finally {
        setBusy(null);
      }
    },
    [api, showError]
  );

  const read = useCallback(
    async (item: NeedsYouItem) => {
      setBusy(item.key);
      try {
        const res = await fetch(`${api}/site/forms`, {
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
    [api, showError]
  );

  if (!loaded) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-brand" />
      </div>
    );
  }

  return (
    <>
      <h1 className="sr-only">Site admin: Home</h1>
      {/* The four tiles. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className={`${TILE} ${waiting.length > 0 ? 'border-amber-400' : ''}`}>
          <span className={ADMIN_LABEL}>Waiting for you</span>
          <span className={`text-[32px] font-bold leading-none ${waiting.length > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-primary'}`} data-site-admin-waiting="">
            {waiting.length}
          </span>
        </div>
        <div className={TILE}>
          <span className={ADMIN_LABEL}>{registered !== null ? 'Registered' : 'On the roster'}</span>
          <span className="text-[32px] font-bold leading-none text-primary" data-site-admin-registered="">
            {registered ?? roster ?? '—'}
          </span>
        </div>
        <div className={TILE}>
          <span className={ADMIN_LABEL}>Members</span>
          <span className="text-[32px] font-bold leading-none text-primary" data-site-admin-members="">
            {members ?? '—'}
          </span>
        </div>
        <div className={TILE}>
          <span className={ADMIN_LABEL}>Visitors this week</span>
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
            <Link href={`${adminHref}/lists`} className="text-sm font-semibold text-brand-fg">
              See every list →
            </Link>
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
                        <button type="button" disabled={busy === item.key} onClick={() => setDeclining(item)} className={ADMIN_GHOST} data-site-admin-decline="">
                          Decline
                        </button>
                        <button type="button" disabled={busy === item.key} onClick={() => void decide(item, 'approve')} className={ADMIN_SOLID} data-site-admin-approve="">
                          Approve
                        </button>
                      </>
                    )}
                    {item.type === 'message' && !isOpen && (
                      <button type="button" disabled={busy === item.key} onClick={() => void read(item)} className={ADMIN_GHOST} data-site-admin-read="">
                        Read
                      </button>
                    )}
                    {item.type === 'registration' && (
                      <Link href={`${consoleHref}#registrations`} className={ADMIN_GHOST} data-site-admin-open="">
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
    </>
  );
}

export default function SiteAdminHome() {
  return <SiteAdminFrame active="home">{ctx => <HomeBody ctx={ctx} />}</SiteAdminFrame>;
}
