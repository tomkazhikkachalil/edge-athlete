'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { format } from 'date-fns';
import dynamic from 'next/dynamic';
import { ActingScope, useAuth } from '@/lib/auth';
import AppHeader from '@/components/AppHeader';
import GuardianWeekStrip from '@/components/calendar/GuardianWeekStrip';
import { useFamilyWeek } from '@/lib/calendar/use-family-week';
import { nextEventPerChild } from '@/lib/calendar/next-event';
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss';
import { backOr } from '@/lib/nav-back';
import { formatDisplayName } from '@/lib/formatters';
import { parkPurgeDate } from '@/lib/account-park';
import { messagingChip, visibilityChip } from '@/lib/guardian-rollup';
import { isControlPreset, presetLabel } from '@/lib/family/controls';
import { transferStateChip } from '@/lib/transfer-ui';
import { needsCount } from '@/lib/family/needs-count';
import { ringState, setupProgress } from '@/lib/family/athlete-ring';
import type { ConsentState } from '@/lib/consent';
import FaIcon from '@/components/FaIcon';
import { faBoxArchive } from '@/lib/icons/fa/box-archive';
import { faCalendarDay } from '@/lib/icons/fa/calendar-day';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faGear } from '@/lib/icons/fa/gear';
import { faImages } from '@/lib/icons/fa/images';
import { faPlus } from '@/lib/icons/fa/plus';
import { faPenToSquare } from '@/lib/icons/fa/pen-to-square';
import { faRotateRight } from '@/lib/icons/fa/rotate-right';
import { faShieldHalved } from '@/lib/icons/fa/shield-halved';
import { faSliders } from '@/lib/icons/fa/sliders';
import NeedsYouList, { type NeedsAthlete } from './NeedsYouList';
import { AlertChooser } from './ManagersPanel';
import { ABILITY_LABEL, type AlertChoice, type ManagerAbility } from '@/lib/family/managers';
import type { CoPostSetup } from './CoPostPanel';

// The composer is heavy and opened by one button: loaded on first use.
const CreatePostModal = dynamic(() => import('@/components/CreatePostModal'), { ssr: false });
import { SETUP_QUERY } from './SetupSteps';
import { useFamilyNeeds } from './useFamilyNeeds';
import WeeklyRecap from './WeeklyRecap';
import { BTN_BRAND_OUTLINE, BTN_GHOST, BTN_PRIMARY, CARD, CARD_WARN, Eyebrow, Lamp, RingAvatar } from './ui';

/**
 * Family console home (docs/specs/family-console.md, screen 1 + desktop).
 * The redesigned face of app/guardian/page.tsx: the SAME two reads
 * (/api/guardian/athletes, /api/guardian/queue) and the same actions, laid
 * out as athletes row → Needs you → This week → athlete plates on a phone,
 * and three columns from `lg`. Shown only with FEATURE_FAMILY_CONSOLE_V2.
 */

interface HomeAthlete {
  id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  /** Whole years, from the roster. The birth date itself is not read here. */
  age?: number | null;
  supervision_state: string | null;
  visibility: string | null;
  messaging_permission: string | null;
  comment_moderation?: string | null;
  /** Family console Controls (323): close | growing | ready | custom. */
  controlsPreset?: string | null;
  consentState: ConsentState;
  hasLogin: boolean;
  activeTransfer: { state: string } | null;
  deletion_requested_at: string | null;
  /** Co-managers (327): what the viewer is for this athlete. */
  myAccess?: { role: string; abilities: ManagerAbility[]; label: string | null; alerts: AlertChoice };
}

const fullName = (a: HomeAthlete) => formatDisplayName(a.first_name, null, a.last_name, a.display_name);
const firstName = (a: HomeAthlete) => a.first_name || fullName(a).split(' ')[0] || 'Your athlete';

function presetChipLabel(value: string): string {
  return presetLabel(isControlPreset(value) ? value : null);
}

export default function FamilyHome() {
  const router = useRouter();
  const { user, profile, loading, initialAuthCheckComplete, managedProfiles } = useAuth();
  // Co-posting (Phase 3): the athlete the composer is open for, or none.
  const [postWithId, setPostWithId] = useState<string | null>(null);
  const [sentNote, setSentNote] = useState('');
  const needs = useFamilyNeeds();
  const refreshNeeds = needs.refresh;
  const [state, setState] = useState<'loading' | 'ready'>('loading');
  const [athletes, setAthletes] = useState<HomeAthlete[]>([]);
  const [readOnly, setReadOnly] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  usePopoverDismiss(menuRef, menuOpen, () => setMenuOpen(false));
  const [nowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!loading && initialAuthCheckComplete && !user) router.replace('/');
  }, [user, loading, initialAuthCheckComplete, router]);

  // By person, not by object: sign-in can hand over two `user` objects for
  // one person, and each one restarted this load.
  const userId = user?.id ?? null;
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    (async () => {
      try {
        // The queue is section-scoped (the hook owns it and its error): the
        // roster must render even when the queue cannot.
        const [rosterRes] = await Promise.all([fetch('/api/guardian/athletes'), refreshNeeds()]);
        const data = await rosterRes.json().catch(() => ({}));
        if (!rosterRes.ok) throw new Error(data.error || 'Could not load your athletes');
        if (cancelled) return;
        setAthletes(data.athletes ?? []);
        setReadOnly(data.readOnly === true);
        setError('');
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Could not load your athletes');
      } finally {
        if (!cancelled) setState('ready');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, retryKey, refreshNeeds]);

  const restoreAthlete = async (profileId: string) => {
    setRestoringId(profileId);
    try {
      const res = await fetch('/api/account/restore', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetProfileId: profileId }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || 'Could not restore the profile');
      setRetryKey(k => k + 1);
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not restore the profile');
    } finally {
      setRestoringId(null);
    }
  };

  const parked = athletes.filter(a => a.deletion_requested_at);
  const active = useMemo(() => athletes.filter(a => !a.deletion_requested_at), [athletes]);

  const stripAthletes = useMemo(
    () => active.filter(a => a.supervision_state === 'supervised').map(a => ({ id: a.id, name: fullName(a) })),
    [active]
  );
  const familyWeek = useFamilyWeek(stripAthletes);
  const nextByChild = useMemo(() => nextEventPerChild(familyWeek.events, nowMs), [familyWeek.events, nowMs]);

  const counts = needsCount(needs.items);
  const needsAthletes: NeedsAthlete[] = active.map(a => ({
    id: a.id,
    firstName: firstName(a),
    visibility: a.visibility,
    consentState: a.consentState,
    hasLogin: a.hasLogin,
  }));
  const selected = active.find(a => a.id === selectedId) ?? active[0] ?? null;

  if (loading || !initialAuthCheckComplete || !user) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
      </div>
    );
  }

  const familyName = profile?.last_name ? `${profile.last_name} family` : 'Your family';

  /** Everything one athlete's plate shows, shared by the phone plate and the
   *  desktop side panel. */
  const plateBits = (a: HomeAthlete) => {
    const transferred = a.supervision_state === 'self';
    const ring = transferred ? ('none' as const) : ringState(a.consentState, a.hasLogin);
    const progress = setupProgress(a.consentState, a.hasLogin, a.id);
    const managed = managedProfiles.find(mp => mp.id === a.id) ?? null;
    const next = transferred ? undefined : nextByChild.get(a.id);
    return { transferred, ring, progress, managed, next };
  };

  const statusBadge = (a: HomeAthlete) => {
    const { transferred, ring } = plateBits(a);
    if (transferred) return <span className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-tertiary">Transferred</span>;
    if (ring === 'setup')
      return (
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold uppercase tracking-wide text-warning-fg">
          <Lamp tone="warn" />
          Setup
        </span>
      );
    return (
      <span className="inline-flex items-center gap-1.5 rounded-lg border border-border px-2.5 py-1.5 text-xs font-bold uppercase tracking-wide text-success-fg">
        <FaIcon icon={faShieldHalved} className="text-[11px]" />
        {a.controlsPreset ? presetChipLabel(a.controlsPreset) : visibilityChip(a.visibility).label}
      </span>
    );
  };

  // "Post with Maya" (design screen 7) replaces "Post as": it opens the
  // composer for that athlete, for one post. Posting needs approved consent
  // (the server refuses otherwise), so the button waits for it.
  const postWithButton = (a: HomeAthlete, className: string) => {
    const { transferred, managed } = plateBits(a);
    if (transferred || !managed || readOnly || a.consentState !== 'approved') return null;
    return (
      <button type="button" onClick={() => { setSentNote(''); setPostWithId(a.id); }} className={`${BTN_BRAND_OUTLINE} ${className}`} data-family-post-with={a.id}>
        <FaIcon icon={faPenToSquare} className="text-xs" />
        <span className="truncate">Post with {firstName(a)}</span>
      </button>
    );
  };

  const canPostWith = (a: HomeAthlete) =>
    a.supervision_state !== 'self' && a.consentState === 'approved' && managedProfiles.some(mp => mp.id === a.id);
  const postWith = postWithId ? active.find(a => a.id === postWithId && canPostWith(a)) ?? null : null;
  const postWithProfile = postWith ? managedProfiles.find(mp => mp.id === postWith.id) ?? null : null;
  const person = (a: HomeAthlete) => ({
    id: a.id,
    firstName: firstName(a),
    fullName: [a.first_name, a.last_name].filter(Boolean).join(' ') || a.display_name || firstName(a),
    avatarUrl: a.avatar_url,
  });
  const coPost: CoPostSetup | null = postWith
    ? {
        athlete: { ...person(postWith), visibility: postWith.visibility, hasLogin: postWith.hasLogin },
        guardian: { firstName: profile?.first_name?.trim() || 'you', avatarUrl: profile?.avatar_url ?? null },
        others: active.filter(a => a.id !== postWith.id && canPostWith(a)).map(person),
        onPick: setPostWithId,
      }
    : null;

  const nextLine = (a: HomeAthlete) => {
    const { next } = plateBits(a);
    if (!next) return null;
    return (
      <p className="flex min-w-0 items-center gap-1.5 text-xs text-secondary">
        <FaIcon icon={faCalendarDay} className="text-[10px] text-brand-fg" />
        <span className="font-semibold">Next:</span>
        <span className="min-w-0 truncate">
          {next.allDay ? format(next.startMs, 'EEE MMM d') : format(next.startMs, 'EEE h:mma')}
          {' · '}
          {next.title}
        </span>
      </p>
    );
  };

  const sideLinks = (
    <>
      {!readOnly && (
        <Link href="/app/guardian/upload" className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium text-secondary hover:bg-surface-muted">
          <FaIcon icon={faImages} className="w-4 text-muted" />
          Upload for the family
        </Link>
      )}
      <Link href="/app/guardian/archive" className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium text-secondary hover:bg-surface-muted">
        <FaIcon icon={faBoxArchive} className="w-4 text-muted" />
        Archive
      </Link>
      {!readOnly && (
        <Link href="/app/guardian/settings" className="flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium text-secondary hover:bg-surface-muted">
          <FaIcon icon={faSliders} className="w-4 text-muted" />
          Household rules
        </Link>
      )}
    </>
  );

  return (
    <div className="min-h-screen bg-canvas" data-family-home="">
      <AppHeader showSearch={false} />
      <main className="mx-auto max-w-6xl px-4 py-5 lg:py-8">
        {/* Top: back, label, family name, gear. */}
        <div className="mb-4 flex items-center gap-3">
          <button type="button" onClick={() => backOr(router, '/athlete')} aria-label="Back" className="ea-icon-btn inline-flex shrink-0 items-center justify-center lg:hidden">
            <FaIcon icon={faChevronLeft} />
          </button>
          <div className="min-w-0 flex-1">
            <Eyebrow>Family console</Eyebrow>
            <h1 className="truncate text-2xl font-bold text-primary">{familyName}</h1>
          </div>
          {readOnly && (
            <span className="rounded-full bg-surface-sunken px-2.5 py-1 text-xs font-medium text-tertiary" data-family-helper-chip="">
              {athletes.some(a => a.supervision_state === 'supervised' && (a.myAccess?.abilities.length ?? 0) > 0) ? 'Helper' : 'View only'}
            </span>
          )}
          <div ref={menuRef} className="relative lg:hidden">
            <button type="button" onClick={() => setMenuOpen(o => !o)} aria-label="Family settings" aria-expanded={menuOpen} className="ea-icon-btn inline-flex items-center justify-center">
              <FaIcon icon={faGear} />
            </button>
            {menuOpen && (
              <div className="absolute right-0 z-20 mt-2 w-60 rounded-xl border border-border bg-surface-raised p-1.5 shadow-lg">{sideLinks}</div>
            )}
          </div>
        </div>

        {state === 'loading' ? (
          <div className="mx-auto my-12 h-10 w-10 animate-spin rounded-full border-b-2 border-brand"></div>
        ) : error ? (
          <div className={`${CARD} p-8 text-center`}>
            <div role="alert" className="mb-4 text-sm text-danger-fg">{error}</div>
            <button type="button" onClick={() => { setError(''); setState('loading'); setRetryKey(k => k + 1); }} className={BTN_PRIMARY}>
              <FaIcon icon={faRotateRight} className="text-xs" />
              Try again
            </button>
          </div>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[232px_minmax(0,1fr)_300px] lg:items-start">
            {/* ── Left column (desktop): athletes + family links ── */}
            <aside className="hidden lg:flex lg:flex-col lg:gap-1.5" aria-label="Athletes">
              {active.map(a => {
                const { ring } = plateBits(a);
                const isSel = selected?.id === a.id;
                const waiting = counts.byAthlete[a.id] ?? 0;
                return (
                  <button
                    key={a.id}
                    type="button"
                    aria-pressed={isSel}
                    onClick={() => setSelectedId(a.id)}
                    className={`flex min-h-[52px] items-center gap-3 rounded-xl border px-3 text-left transition-colors ${isSel ? 'border-brand/50 bg-brand-soft' : 'border-transparent hover:bg-surface-muted'}`}
                  >
                    <RingAvatar src={a.avatar_url} name={fullName(a)} size={32} ring={ring} />
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold text-primary">{firstName(a)}</span>
                    {waiting > 0 ? (
                      <span className="rounded-full bg-danger px-2 py-0.5 text-[11px] font-bold text-white">{waiting}</span>
                    ) : ring === 'setup' ? (
                      <span className="text-xs font-semibold text-warning-fg">Setup</span>
                    ) : null}
                  </button>
                );
              })}
              {!readOnly && (
                <Link href="/app/guardian/add-athlete" className="mt-1 flex min-h-[44px] items-center gap-3 rounded-xl border border-dashed border-brand/50 px-3 text-sm font-semibold text-brand-fg hover:bg-brand-soft">
                  <FaIcon icon={faPlus} className="w-4" />
                  Add athlete
                </Link>
              )}
              <div className="my-3 border-t border-border" />
              {sideLinks}
            </aside>

            {/* ── Centre: parked, Needs you, This week ── */}
            <div className="flex min-w-0 flex-col gap-6">
              {/* Athletes row (phone). */}
              {(active.length > 0 || !readOnly) && (
                <div className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-1 lg:hidden" aria-label="Athletes">
                  {active.map(a => {
                    const { ring } = plateBits(a);
                    return (
                      <Link
                        key={a.id}
                        href={readOnly ? `/athlete/${a.id}` : `/app/guardian/athlete/${a.id}`}
                        className="flex w-16 shrink-0 flex-col items-center gap-1.5"
                      >
                        <RingAvatar src={a.avatar_url} name={fullName(a)} size={56} ring={ring} count={counts.byAthlete[a.id] ?? 0} />
                        <span className="w-full truncate text-center text-[13px] font-semibold text-primary">{firstName(a)}</span>
                      </Link>
                    );
                  })}
                  {!readOnly && (
                    <Link href="/app/guardian/add-athlete" aria-label="Add athlete" className="flex w-16 shrink-0 flex-col items-center gap-1.5">
                      <span className="flex h-[64px] w-[64px] items-center justify-center rounded-full border border-dashed border-brand/60 text-brand-fg">
                        <FaIcon icon={faPlus} />
                      </span>
                      <span className="text-[13px] font-semibold text-muted">Add</span>
                    </Link>
                  )}
                </div>
              )}

              {parked.length > 0 && (
                <section aria-label="Scheduled for deletion">
                  <Eyebrow className="!text-danger-fg">Scheduled for deletion</Eyebrow>
                  <div className={`${CARD} mt-2 divide-y divide-border !border-danger-border`}>
                    {parked.map(a => (
                      <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                        <span className="font-medium text-primary">
                          {fullName(a)}&apos;s profile will be permanently deleted on{' '}
                          {parkPurgeDate(a.deletion_requested_at!).toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}.
                        </span>
                        <button type="button" disabled={restoringId === a.id} onClick={() => restoreAthlete(a.id)} className={BTN_GHOST}>
                          {restoringId === a.id ? 'Restoring…' : 'Restore'}
                        </button>
                      </div>
                    ))}
                  </div>
                </section>
              )}

              {sentNote && (
                <div role="status" className={`${CARD} flex items-center gap-3 px-4 py-3 text-sm text-secondary`} data-family-sent-note="">
                  <Lamp tone="ok" />
                  <span className="min-w-0 flex-1">{sentNote}</span>
                </div>
              )}
              {(needs.items.length > 0 || needs.error || actionError) && (
                <section aria-label="Needs you" className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <Eyebrow className="!text-primary">Needs you</Eyebrow>
                    {counts.total > 0 && (
                      <span className="rounded-md bg-warning px-2 py-0.5 text-xs font-bold text-inverse" data-family-needs-total="">{counts.total}</span>
                    )}
                  </div>
                  {(actionError || needs.error) && (
                    <div role="alert" className={`${CARD} px-4 py-3 text-sm text-danger-fg`}>{actionError || needs.error}</div>
                  )}
                  <NeedsYouList
                    items={needs.items}
                    athletes={needsAthletes}
                    nowMs={nowMs}
                    onHandled={needs.removeNeed}
                    onError={setActionError}
                  />
                </section>
              )}

              {needs.loaded && needs.items.length === 0 && !needs.error && active.length > 0 && (
                <div className={`${CARD} flex items-center gap-3 px-4 py-3`}>
                  <Lamp tone="ok" />
                  <p className="text-sm text-secondary">Nothing needs you right now.</p>
                </div>
              )}

              {stripAthletes.length > 0 && (
                <GuardianWeekStrip
                  athletes={stripAthletes}
                  events={familyWeek.events}
                  loaded={familyWeek.loaded}
                  failed={familyWeek.failed}
                  onRetry={familyWeek.retry}
                />
              )}

              {!readOnly && stripAthletes.length > 0 && (
                <WeeklyRecap athletes={stripAthletes.map(a => ({ id: a.id, firstName: a.name.split(' ')[0] || a.name }))} />
              )}

              {athletes.length === 0 && (
                <div className={`${CARD} p-8 text-center`}>
                  <p className="mb-4 text-sm text-muted">You&apos;re not managing any athlete profiles yet.</p>
                  <Link href="/app/guardian/add-athlete" className={BTN_PRIMARY}>
                    <FaIcon icon={faPlus} className="text-xs" />
                    Add your first athlete
                  </Link>
                </div>
              )}

              {/* Athlete plates (phone). */}
              {active.length > 0 && (
                <section aria-label="Athletes" className="flex flex-col gap-3 lg:hidden">
                  <Eyebrow className="!text-primary">Athletes</Eyebrow>
                  {active.map(a => {
                    const { transferred, ring, progress } = plateBits(a);
                    return (
                      <div key={a.id} className={`${ring === 'setup' ? CARD_WARN : CARD} flex flex-col gap-3 p-3.5`} data-family-plate={a.id}>
                        <div className="flex items-center gap-3">
                          <RingAvatar src={a.avatar_url} name={fullName(a)} size={44} ring={ring} />
                          <Link href={`/athlete/${a.id}`} className="min-w-0 flex-1" aria-label={`View ${fullName(a)}'s profile`}>
                            <span className="block truncate text-base font-bold text-primary">{fullName(a)}</span>
                            <span className="block truncate text-xs text-muted">
                              {a.age != null ? a.age : ''}
                              {a.age != null && a.handle ? ' · ' : ''}
                              {a.handle ? `@${a.handle}` : ''}
                            </span>
                          </Link>
                          {statusBadge(a)}
                        </div>
                        {nextLine(a)}
                        {!transferred && !readOnly && ring === 'setup' && progress.next ? (
                          <>
                          <div className="flex gap-2">
                            <Link href={`${progress.next.href}${SETUP_QUERY}`} className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-warning px-4 text-sm font-bold text-inverse">
                              {progress.next.label}
                              <FaIcon icon={faChevronRight} className="text-xs" />
                            </Link>
                            <Link href={`/app/guardian/athlete/${a.id}`} className={BTN_GHOST}>Open</Link>
                          </div>
                          {/* Consent done, no login yet: a guardian can still post with them. */}
                          {postWithButton(a, 'w-full')}
                          </>
                        ) : (
                          <div className="flex gap-2">
                            {postWithButton(a, 'flex-1')}
                            {!transferred && !readOnly ? (
                              <Link href={`/app/guardian/athlete/${a.id}`} className={`${BTN_GHOST} flex-1`}>
                                Open
                                <FaIcon icon={faChevronRight} className="text-xs" />
                              </Link>
                            ) : (
                              <Link href={`/athlete/${a.id}`} className={`${BTN_GHOST} flex-1`}>View profile</Link>
                            )}
                          </div>
                        )}
                        {/* Co-managers (327): a helper's own part, and their alerts. */}
                        {readOnly && !transferred && a.myAccess?.role === 'viewer' && (
                          <div className="flex flex-col gap-2 border-t border-border-subtle pt-3" data-family-helper={a.id}>
                            <p className="text-xs text-muted">
                              <span className="font-semibold text-secondary">{a.myAccess.label || (a.myAccess.abilities.length ? 'Helper' : 'View only')}</span>
                              {a.myAccess.abilities.length > 0 ? ` · ${a.myAccess.abilities.map(ab => ABILITY_LABEL[ab]).join(', ')}` : ''}
                            </p>
                            {a.myAccess.abilities.length > 0 && (
                              <AlertChooser
                                athleteId={a.id}
                                value={a.myAccess.alerts}
                                onChange={alerts => setAthletes(list => list.map(x => (x.id === a.id && x.myAccess ? { ...x, myAccess: { ...x.myAccess, alerts } } : x)))}
                              />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </section>
              )}
            </div>

            {/* ── Right column (desktop): the selected athlete ── */}
            {selected && (
              <aside className={`${CARD} hidden flex-col gap-4 p-4 lg:flex`} aria-label={`${fullName(selected)} summary`} data-family-panel={selected.id}>
                <div className="flex items-center gap-3">
                  <RingAvatar src={selected.avatar_url} name={fullName(selected)} size={52} ring={plateBits(selected).ring} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-lg font-bold text-primary">{fullName(selected)}</p>
                    <p className="truncate text-xs text-muted">
                      {selected.age != null ? selected.age : ''}
                      {selected.age != null && selected.handle ? ' · ' : ''}
                      {selected.handle ? `@${selected.handle}` : ''}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {statusBadge(selected)}
                  {selected.activeTransfer && (
                    <span className="rounded-lg border border-border px-2.5 py-1.5 text-xs font-semibold text-secondary">
                      {transferStateChip(selected.activeTransfer.state as Parameters<typeof transferStateChip>[0]).label}
                    </span>
                  )}
                </div>
                {nextLine(selected)}
                {plateBits(selected).transferred ? (
                  <Link href={`/athlete/${selected.id}`} className={BTN_GHOST}>View profile</Link>
                ) : (
                  <>
                    {!readOnly && plateBits(selected).ring === 'setup' && plateBits(selected).progress.next && (
                      <Link href={`${plateBits(selected).progress.next!.href}${SETUP_QUERY}`} className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-warning px-4 text-sm font-bold text-inverse">
                        {plateBits(selected).progress.next!.label}
                      </Link>
                    )}
                    {postWithButton(selected, '')}
                    <dl className="flex flex-col gap-2">
                      {[
                        ['Who sees ' + firstName(selected), selected.visibility === 'public' ? 'Everyone' : 'Approved fans'],
                        ['Who can message', messagingChip(selected.messaging_permission).label.replace('Messages: ', '').replace(/^./, c => c.toUpperCase())],
                        ['Comments', selected.comment_moderation === 'instant' ? 'Post right away' : 'You review'],
                        ...(selected.controlsPreset ? [['Controls', presetChipLabel(selected.controlsPreset)]] : []),
                      ].map(([label, value]) => (
                        <div key={label} className="flex items-center justify-between gap-3 rounded-xl border border-border px-3 py-2.5 text-sm">
                          <dt className="text-secondary">{label}</dt>
                          <dd className="font-semibold text-brand-fg">{value}</dd>
                        </div>
                      ))}
                    </dl>
                    <div className="flex flex-col gap-1">
                      {!readOnly && (
                        <Link href={`/app/guardian/athlete/${selected.id}`} className="inline-flex min-h-[44px] items-center gap-2 text-sm font-semibold text-brand-fg hover:text-brand-fg-strong">
                          Open {firstName(selected)}&apos;s page
                          <FaIcon icon={faChevronRight} className="text-xs" />
                        </Link>
                      )}
                      <Link href={`/athlete/${selected.id}`} className="inline-flex min-h-[44px] items-center text-sm font-medium text-secondary hover:text-primary">
                        View profile
                      </Link>
                    </div>
                  </>
                )}
              </aside>
            )}
          </div>
        )}
      </main>

      {/* Post with [Athlete]: the app's composer, composing for that athlete
          for as long as it is open. Nothing is remembered after it closes. */}
      {coPost && postWithProfile && (
        <ActingScope athlete={postWithProfile}>
          <CreatePostModal
            isOpen
            onClose={() => setPostWithId(null)}
            userId={user.id}
            coPost={coPost}
            onPostCreated={created => {
              const status = (created as { status?: string } | null)?.status;
              setSentNote(status === 'pending_athlete_ok'
                ? `Sent to ${coPost.athlete.firstName}. It goes up when they say OK.`
                : `Posted on ${coPost.athlete.firstName}’s profile.`);
              refreshNeeds();
            }}
          />
        </ActingScope>
      )}
    </div>
  );
}
