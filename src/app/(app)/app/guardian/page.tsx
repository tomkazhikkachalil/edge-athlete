'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import { useAuth } from '@/lib/auth';
import AppHeader from '@/components/AppHeader';
import ConfirmModal from '@/components/ConfirmModal';
import { FEATURE_FLAGS } from '@/lib/features';
import FamilyHome from '@/components/family/FamilyHome';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import { transferStateChip } from '@/lib/transfer-ui';
import { parkPurgeDate } from '@/lib/account-park';
import {
  consentChip,
  loginChip,
  messagingChip,
  policyChip,
  visibilityChip,
  type Chip,
} from '@/lib/guardian-rollup';
import { AGING_BADGE_MS, type QueueItem as AnyQueueItem } from '@/lib/guardian-queue';

// This (pre-redesign) console never shows a Controls ask: one can only be
// created with the redesign on, where FamilyHome answers it. Typed out here
// so every switch below stays exhaustive over the kinds this page draws.
type QueueItem = Exclude<AnyQueueItem, { kind: 'control_ask' | 'copost_waiting' | 'cochat_request' | 'control_agreement' | 'club_coach' | 'ride_needed' | 'athlete_live' }>;
import { signalCopy } from '@/lib/risk-signals';
import GuardianWeekStrip from '@/components/calendar/GuardianWeekStrip';
import { useFamilyWeek } from '@/lib/calendar/use-family-week';
import { nextEventPerChild } from '@/lib/calendar/next-event';
import { format } from 'date-fns';
import type { ConsentState } from '@/lib/consent';
import FaIcon from '@/components/FaIcon';
import { faCalendarDay } from '@/lib/icons/fa/calendar-day';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faCircleCheck } from '@/lib/icons/fa/circle-check';
import { faPlus } from '@/lib/icons/fa/plus';
import { faRightLeft } from '@/lib/icons/fa/right-left';
import { faRotateRight } from '@/lib/icons/fa/rotate-right';
import { faSliders } from '@/lib/icons/fa/sliders';
import type { FaIconDef } from '@/lib/icons/fa-icon';
import { faBinoculars } from '@/lib/icons/fa/binoculars';
import { faCakeCandles } from '@/lib/icons/fa/cake-candles';
import { faCamera } from '@/lib/icons/fa/camera';
import { faClipboardList } from '@/lib/icons/fa/clipboard-list';
import { faComment } from '@/lib/icons/fa/comment';
import { faFileSignature } from '@/lib/icons/fa/file-signature';
import { faHourglassHalf } from '@/lib/icons/fa/hourglass-half';
import { faImage } from '@/lib/icons/fa/image';
import { faKey } from '@/lib/icons/fa/key';
import { faUserClock } from '@/lib/icons/fa/user-clock';
import { faUserPlus } from '@/lib/icons/fa/user-plus';

// ── Family console ────────────────────────────────────────────────────────────
// The guardianship layer's home: every athlete this account is responsible
// for, what needs attention, and the way into each one. Three questions, in
// order: what happened? what needs me? what are they allowed to do?
//
// Chrome is AppHeader (not BrandBar): this is a recurring signed-in
// destination like /settings, not a step in a funnel — the linear guardian
// flows (add-athlete, consent, credentials, transfer) keep BrandBar.

interface ConsoleAthlete {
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
  consentState: ConsentState;
  hasLogin: boolean;
  pendingPostCount: number;
  pendingCommentCount: number;
  pendingFollowRequestCount: number;
  activeTransfer: { state: string } | null;
  // Soft-delete park stamp (migration 128) — parked athletes render in the
  // restore section instead of the roster cards.
  deletion_requested_at: string | null;
  /** Fields differing from the guardian's household defaults (Wave 4). */
  deviations?: string[];
  /** Season snapshot for the payoff line (Wave 5) — null when the athlete's
   *  sport has nothing to show (or the stats query hiccuped). */
  statsCard?: { label: string; tiles: Array<{ label: string; value: string }> } | null;
}

const CHIP_TONES = {
  violet: 'bg-violet-100 dark:bg-violet-950/60 text-brand-fg-strong',
  amber: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
  gray: 'bg-surface-sunken text-tertiary',
} as const;

/** Coarse "how long has this been waiting" label for the aging badge. */
function waitingLabel(createdAt: string, nowMs: number): string | null {
  const days = Math.floor((nowMs - Date.parse(createdAt)) / 86_400_000);
  return days >= AGING_BADGE_MS / 86_400_000 ? `Waiting ${days} day${days === 1 ? '' : 's'}` : null;
}

/** One-line description per queue item kind (the row's main text). */
function queueLabel(item: QueueItem): string {
  switch (item.kind) {
    case 'approve_post':
      return `${item.athlete.name} shared a post for your review`;
    case 'release_comment':
      return `${item.athlete.name} wrote a comment for your review`;
    case 'follow_request':
      return `${item.follower.name} wants to follow ${item.athlete.name}`;
    case 'transfer_step':
      return item.handover
        ? `${item.athlete.name} is an adult — time to hand over the keys 🎉`
        : `${item.athlete.name}'s account transfer needs you`;
    case 'consent_gap':
      return item.consentState === 'rejected'
        ? `Consent for ${item.athlete.name} was rejected — resubmit the form`
        : `Finish consent for ${item.athlete.name}`;
    case 'credentials_gap':
      return `${item.athlete.name} has no login yet`;
    case 'waiting_on_child':
      return `Sent back to ${item.athlete.name} — waiting on their edit`;
    case 'calendar_invite':
      return `${item.athlete.name} was invited: ${item.event.title}`;
    case 'roster_invite':
      return `${item.org.name} invited ${item.athlete.name} to its roster`;
    case 'photo_consent':
      return `Allow ${item.org.name} to publish photos of ${item.athlete.name}?`;
    case 'contact_request':
      return `${item.requester.name} wants to message ${item.athlete.name}`;
    case 'age_preset_prompt':
      return `${item.athlete.name} is old enough for your older-athlete settings`;
    case 'risk_signal':
      return signalCopy(item.signalKind, item.athlete.name).title;
  }
}

/** "Messaging: Nobody → Everyone" lines for the age-preset card. */
const AGE_FIELD_LABELS: Record<string, string> = {
  visibility: 'Visibility',
  messaging_permission: 'Messaging',
  comment_moderation: 'Comments',
};

/** "Sat, Aug 29 · 3:00 PM" (or date only for all-day) for invite rows. */
function inviteWhen(event: Extract<QueueItem, { kind: 'calendar_invite' }>['event']): string {
  const start = new Date(Date.parse(event.starts_at));
  return start.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(event.all_day ? {} : { hour: 'numeric', minute: '2-digit' }),
  });
}

const QUEUE_ICONS: Record<QueueItem['kind'], FaIconDef> = {
  approve_post: faImage,
  release_comment: faComment,
  follow_request: faUserPlus,
  transfer_step: faRightLeft,
  consent_gap: faFileSignature,
  credentials_gap: faKey,
  waiting_on_child: faHourglassHalf,
  calendar_invite: faCalendarDay,
  roster_invite: faClipboardList,
  photo_consent: faCamera,
  contact_request: faUserClock,
  age_preset_prompt: faCakeCandles,
  // Observational, deliberately not alarm-shaped (no triangles, no sirens).
  risk_signal: faBinoculars,
};

function ChipPill({ chip }: { chip: Chip }) {
  return (
    <span className={`text-xs font-medium px-2.5 py-1 rounded-full shrink-0 ${CHIP_TONES[chip.tone]}`}>
      {chip.label}
    </span>
  );
}

function LegacyFamilyConsolePage() {
  const router = useRouter();
  const { user, loading, initialAuthCheckComplete, managedProfiles, activeProfile, setActiveProfile } = useAuth();
  const [state, setState] = useState<'loading' | 'ready'>('loading');
  const [athletes, setAthletes] = useState<ConsoleAthlete[]>([]);
  // Wave 8: a view-only seat (role=viewer) renders the console without any
  // action affordance — the server refuses viewer writes regardless; this
  // just keeps the UI honest.
  const [readOnly, setReadOnly] = useState(false);
  const [error, setError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [queueItems, setQueueItems] = useState<QueueItem[]>([]);
  const [queueError, setQueueError] = useState('');
  const [queueActing, setQueueActing] = useState('');
  // Stamped once per load — the aging badge is coarse (whole days), so it
  // doesn't need a ticking clock.
  const [nowMs] = useState(() => Date.now());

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
      setRetryKey(k => k + 1); // refetch the roster — the athlete rejoins it
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not restore the profile');
    } finally {
      setRestoringId(null);
    }
  };

  useEffect(() => {
    if (!loading && initialAuthCheckComplete && !user) router.replace('/');
  }, [user, loading, initialAuthCheckComplete, router]);

  // Memoized so the week strip's fetch effect keys on roster CONTENT, not on
  // a fresh array identity every render.
  const stripAthletes = useMemo(
    () =>
      athletes
        .filter(a => !a.deletion_requested_at && a.supervision_state === 'supervised')
        .map(a => ({
          id: a.id,
          name: formatDisplayName(a.first_name, null, a.last_name, a.display_name),
        })),
    [athletes]
  );

  // One 14-day family-calendar fetch feeds BOTH the week strip and the
  // per-child "Next:" payoff line (Wave 5) — never two fetches of the same
  // per-child events.
  const familyWeek = useFamilyWeek(stripAthletes);
  // nowMs is the page's existing mount stamp — a minutes-stale cutoff only
  // matters to an event that ENDED while the tab sat open.
  const nextByChild = useMemo(
    () => nextEventPerChild(familyWeek.events, nowMs),
    [familyWeek.events, nowMs]
  );

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    (async () => {
      try {
        // Queue failure is section-scoped: the roster must render even when
        // the action queue can't (and vice versa is impossible — the queue
        // section only shows once the page is up).
        const [rosterRes, queueRes] = await Promise.all([
          fetch('/api/guardian/athletes'),
          fetch('/api/guardian/queue'),
        ]);
        const data = await rosterRes.json().catch(() => ({}));
        const queueData = await queueRes.json().catch(() => ({}));
        if (!rosterRes.ok) throw new Error(data.error || 'Could not load your athletes');
        if (cancelled) return;
        setAthletes(data.athletes ?? []);
        setReadOnly(data.readOnly === true);
        if (queueRes.ok) {
          setQueueItems(((queueData.items ?? []) as AnyQueueItem[]).filter((i): i is QueueItem => i.kind !== 'control_ask' && i.kind !== 'copost_waiting' && i.kind !== 'cochat_request' && i.kind !== 'control_agreement' && i.kind !== 'club_coach' && i.kind !== 'ride_needed' && i.kind !== 'athlete_live'));
          setQueueError('');
        } else {
          setQueueError(queueData.error || 'Could not load the action queue');
        }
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
  }, [user, retryKey]);

  // Inline respond-as-child on a calendar invite — the same endpoint the
  // athlete page's decline uses; the guest row stays the CHILD's (attribution
  // doctrine: the organizer sees the child's response).
  const decideInvite = async (
    item: Extract<QueueItem, { kind: 'calendar_invite' }>,
    status: 'accepted' | 'declined'
  ) => {
    setQueueActing(item.id);
    setQueueError('');
    try {
      const res = await fetch(`/api/calendar/events/${item.event.id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, scope: 'this', targetProfileId: item.athlete.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not respond to the invite');
      setQueueItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : 'Could not respond to the invite');
    } finally {
      setQueueActing('');
    }
  };

  // Inline decide on a held first contact (Wave 3) — approve makes the
  // thread appear for the child; deny is Tom's quiet removal (sever, tell
  // nobody, repeatable).
  const decideContact = async (
    item: Extract<QueueItem, { kind: 'contact_request' }>,
    decision: 'approve' | 'deny'
  ) => {
    setQueueActing(item.id);
    setQueueError('');
    try {
      const res = await fetch(`/api/guardian/athletes/${item.athlete.id}/contacts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contactProfileId: item.requester.id, decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not record the decision');
      setQueueItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : 'Could not record the decision');
    } finally {
      setQueueActing('');
    }
  };

  // Acknowledge a risk signal (Wave 7) — "Got it" is the only action; the
  // signal is an observation, not a request, and never accuses.
  const acknowledgeSignal = async (item: Extract<QueueItem, { kind: 'risk_signal' }>) => {
    setQueueActing(item.id);
    setQueueError('');
    try {
      const res = await fetch(`/api/guardian/risk-signals/${item.id}`, { method: 'PATCH' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not acknowledge the signal');
      setQueueItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : 'Could not acknowledge the signal');
    } finally {
      setQueueActing('');
    }
  };

  // Age-preset decision (Wave 4): Apply routes through the shared safety
  // semantics server-side; Keep just stamps. Apply gets a one-confirm modal
  // (never silent — the standing line), Keep is direct.
  const [confirmingAgeApply, setConfirmingAgeApply] = useState<
    Extract<QueueItem, { kind: 'age_preset_prompt' }> | null
  >(null);
  const decideAgePreset = async (
    item: Extract<QueueItem, { kind: 'age_preset_prompt' }>,
    decision: 'apply' | 'keep'
  ) => {
    setQueueActing(item.id);
    setQueueError('');
    try {
      const res = await fetch('/api/guardian/age-preset', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ transferId: item.id, decision }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not record the decision');
      setQueueItems(prev => prev.filter(i => i.id !== item.id));
      setConfirmingAgeApply(null);
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : 'Could not record the decision');
    } finally {
      setQueueActing('');
    }
  };

  // Inline decide on a roster offer (0.10, either-approves) — the same
  // roster routes the org page fires, acting-for via profileId (accept) /
  // as=guardian (decline); both re-verify requireProfileRole server-side.
  const decideRoster = async (item: Extract<QueueItem, { kind: 'roster_invite' }>, accept: boolean) => {
    setQueueActing(item.id);
    setQueueError('');
    try {
      const base = `/api/${item.org.side}s/${item.org.id}/roster`;
      const res = accept
        ? await fetch(base, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'accept', profileId: item.athlete.id }),
          })
        : await fetch(`${base}?profileId=${item.athlete.id}&as=guardian`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the invitation');
      setQueueItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : 'Could not update the invitation');
    } finally {
      setQueueActing('');
    }
  };

  // Photo consent (phase 4 R4): guardian-only per-org publication grant.
  // Allow=true / Not-now=false both ANSWER the ask (the row leaves the
  // queue either way — false is revisitable via the same PATCH later).
  const decidePhotoConsent = async (
    item: Extract<QueueItem, { kind: 'photo_consent' }>,
    consent: boolean
  ) => {
    setQueueActing(item.id);
    setQueueError('');
    try {
      const res = await fetch(`/api/${item.org.side}s/${item.org.id}/roster`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_photo_consent', profileId: item.athlete.id, consent }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not record the decision');
      setQueueItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : 'Could not record the decision');
    } finally {
      setQueueActing('');
    }
  };

  // Inline decide on a fan request — the same POST the athlete page's fans
  // section fires; decline is a repeatable non-notifying delete, so neither
  // direction needs a confirm step.
  const decideFollow = async (item: Extract<QueueItem, { kind: 'follow_request' }>, action: 'accept' | 'reject') => {
    setQueueActing(item.id);
    setQueueError('');
    try {
      const res = await fetch('/api/followers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, followId: item.id, profileId: item.athlete.id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the request');
      setQueueItems(prev => prev.filter(i => i.id !== item.id));
    } catch (e) {
      setQueueError(e instanceof Error ? e.message : 'Could not update the request');
    } finally {
      setQueueActing('');
    }
  };

  if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES || loading || !initialAuthCheckComplete || !user) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
      </div>
    );
  }

  // Parked athletes (30-day soft delete) get the restore section, not the
  // roster cards — nothing else on the console applies to a parked profile.
  const parked = athletes.filter(a => a.deletion_requested_at);
  const activeAthletes = athletes.filter(a => !a.deletion_requested_at);

  return (
    <div className="min-h-screen bg-canvas">
      <AppHeader showSearch={false} />
      <main className="max-w-3xl mx-auto px-4 py-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-1">
          <h1 className="text-2xl font-bold text-primary">Family console</h1>
          {readOnly && (
            <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-surface-sunken text-tertiary">
              View only
            </span>
          )}
          {/* The archive is a READ surface — reachable in both modes (Wave 9). */}
          <Link
            href="/app/guardian/archive"
            className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
          >
            Archive
          </Link>
          {/* flex-wrap (Wave 4): four action links overflow 375px without it. */}
          {!readOnly && (
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/app/guardian/add-athlete"
              className="px-3 py-2 min-h-[44px] inline-flex items-center gap-2 bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-semibold transition-colors"
            >
              <FaIcon icon={faPlus} className="text-xs" />
              Add athlete
            </Link>
            <Link
              href="/app/guardian/upload"
              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
            >
              Upload
            </Link>
            <Link
              href="/app/guardian/approvals"
              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
            >
              Approvals
            </Link>
            <Link
              href="/app/guardian/transfers"
              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
            >
              Transfers
            </Link>
            <Link
              href="/app/guardian/settings"
              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
            >
              Household
            </Link>
          </div>
          )}
        </div>

        {state === 'loading' ? (
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand mx-auto my-12"></div>
        ) : error ? (
          // Round D: a fetch failure is NOT an empty roster — no "add your
          // first athlete" CTA on top of an error, just the truth + a retry.
          <div className="bg-surface border border-border rounded-lg p-8 text-center">
            <div role="alert" className="text-sm text-red-600 dark:text-red-400 mb-4">{error}</div>
            <button
              type="button"
              onClick={() => { setError(''); setState('loading'); setRetryKey(k => k + 1); }}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-semibold transition-colors"
            >
              <FaIcon icon={faRotateRight} className="text-xs" />
              Try again
            </button>
          </div>
        ) : (
          <>
            {parked.length > 0 && (
              <section aria-label="Scheduled for deletion" className="mb-6">
                <h2 className="text-xs font-bold uppercase tracking-wide text-red-700 dark:text-red-300 mb-2">
                  Scheduled for deletion
                </h2>
                <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 rounded-lg divide-y divide-red-200 dark:divide-red-900">
                  {parked.map(a => {
                    const name = formatDisplayName(a.first_name, null, a.last_name, a.display_name);
                    const purge = parkPurgeDate(a.deletion_requested_at!).toLocaleDateString(undefined, { month: 'long', day: 'numeric' });
                    return (
                      <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
                        <span className="text-red-800 dark:text-red-200 font-medium">
                          {name}&apos;s profile will be permanently deleted on {purge}.
                        </span>
                        <button
                          type="button"
                          disabled={restoringId === a.id}
                          onClick={() => restoreAthlete(a.id)}
                          className="inline-flex min-h-[44px] items-center px-3 -my-1 rounded-lg font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 active:bg-red-100 dark:hover:bg-red-950/60 dark:active:bg-red-950/60 transition-colors disabled:opacity-60"
                        >
                          {restoringId === a.id ? 'Restoring…' : 'Restore'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {(queueItems.length > 0 || queueError) && (
              <section aria-label="Needs your attention" className="mb-6">
                <h2 className="text-xs font-bold uppercase tracking-wide text-amber-700 dark:text-amber-300 mb-2">
                  Needs you
                </h2>
                {queueError ? (
                  <div role="alert" className="bg-surface border border-border rounded-lg px-4 py-3 text-sm text-red-600 dark:text-red-400">
                    {queueError}
                  </div>
                ) : (
                  <div className="bg-surface border border-border rounded-lg divide-y divide-border">
                    {queueItems.map(item => {
                      // No aging badge on waiting_on_child rows — the badge
                      // means "the GUARDIAN is late", and those aren't theirs.
                      const aging =
                        'createdAt' in item && item.kind !== 'waiting_on_child'
                          ? waitingLabel(item.createdAt, nowMs)
                          : null;
                      const detail =
                        item.kind === 'approve_post'
                          ? item.caption || (item.mediaCount > 0 ? `${item.mediaCount} photo${item.mediaCount === 1 ? '' : 's'} or video${item.mediaCount === 1 ? '' : 's'}` : null)
                          : item.kind === 'release_comment'
                          ? item.excerpt
                          : item.kind === 'follow_request'
                          ? item.message
                          : item.kind === 'calendar_invite'
                          ? inviteWhen(item.event)
                          : item.kind === 'roster_invite'
                          ? 'You or your athlete can accept or decline.'
                          : item.kind === 'photo_consent'
                          ? 'Photos they’re tagged in stay private to the team until you allow it. You can change this anytime.'
                          : item.kind === 'contact_request'
                          ? item.requester.handle
                            ? `@${item.requester.handle} — held until you decide`
                            : 'Held until you decide'
                          : item.kind === 'age_preset_prompt'
                          ? item.changes
                              .map(c => `${AGE_FIELD_LABELS[c.field] ?? c.field}: ${c.from} → ${c.to}`)
                              .join(' · ')
                          : item.kind === 'risk_signal'
                          ? signalCopy(item.signalKind, item.athlete.name).message
                          : null;
                      const waitingOnChild = item.kind === 'waiting_on_child';
                      const body = (
                        <>
                          <span className={`w-8 h-8 rounded-full inline-flex items-center justify-center shrink-0 ${
                            waitingOnChild
                              ? 'bg-surface-sunken text-tertiary'
                              : 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
                          }`}>
                            <FaIcon icon={QUEUE_ICONS[item.kind]} className="text-xs" />
                          </span>
                          <span className="flex-grow min-w-0">
                            <span className={`block text-sm font-medium ${waitingOnChild ? 'text-tertiary' : 'text-primary'}`}>
                              {queueLabel(item)}
                            </span>
                            {detail && (
                              <span className="block text-xs text-muted truncate">{detail}</span>
                            )}
                            {(aging || (('consentBlocked' in item) && item.consentBlocked)) && (
                              <span className="flex flex-wrap gap-1.5 mt-1">
                                {aging && (
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                                    {aging}
                                  </span>
                                )}
                                {'consentBlocked' in item && item.consentBlocked && (
                                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-surface-sunken text-tertiary">
                                    Consent needed before you can approve
                                  </span>
                                )}
                              </span>
                            )}
                          </span>
                        </>
                      );
                      if (
                        item.kind === 'follow_request' ||
                        item.kind === 'calendar_invite' ||
                        item.kind === 'roster_invite' ||
                        item.kind === 'photo_consent' ||
                        item.kind === 'contact_request'
                      ) {
                        const decide =
                          item.kind === 'follow_request'
                            ? (yes: boolean) => decideFollow(item, yes ? 'accept' : 'reject')
                            : item.kind === 'calendar_invite'
                            ? (yes: boolean) => decideInvite(item, yes ? 'accepted' : 'declined')
                            : item.kind === 'roster_invite'
                            ? (yes: boolean) => decideRoster(item, yes)
                            : item.kind === 'photo_consent'
                            ? (yes: boolean) => decidePhotoConsent(item, yes)
                            : (yes: boolean) => decideContact(item, yes ? 'approve' : 'deny');
                        const [yesLabel, noLabel] =
                          item.kind === 'contact_request'
                            ? ['Approve', 'Deny']
                            : item.kind === 'photo_consent'
                            ? ['Allow', 'Don’t allow']
                            : ['Accept', 'Decline'];
                        return (
                          <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 min-h-[44px]">
                            {body}
                            <span className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={queueActing === item.id}
                                onClick={() => decide(true)}
                                className="px-3 py-2 min-h-[44px] inline-flex items-center bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                              >
                                {yesLabel}
                              </button>
                              <button
                                type="button"
                                disabled={queueActing === item.id}
                                onClick={() => decide(false)}
                                className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50"
                              >
                                {noLabel}
                              </button>
                            </span>
                          </div>
                        );
                      }
                      if (item.kind === 'risk_signal') {
                        return (
                          <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 min-h-[44px]">
                            {body}
                            <button
                              type="button"
                              disabled={queueActing === item.id}
                              onClick={() => acknowledgeSignal(item)}
                              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50 shrink-0"
                            >
                              Got it
                            </button>
                          </div>
                        );
                      }
                      if (item.kind === 'age_preset_prompt') {
                        return (
                          <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-3 min-h-[44px]">
                            {body}
                            <span className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                disabled={queueActing === item.id}
                                onClick={() => setConfirmingAgeApply(item)}
                                className="px-3 py-2 min-h-[44px] inline-flex items-center bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                              >
                                Apply
                              </button>
                              <button
                                type="button"
                                disabled={queueActing === item.id}
                                onClick={() => decideAgePreset(item, 'keep')}
                                className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50"
                              >
                                Keep current
                              </button>
                            </span>
                          </div>
                        );
                      }
                      if (item.kind === 'waiting_on_child') {
                        // The ball is in the child's court — informational
                        // only, nothing here for the guardian to click.
                        return (
                          <div key={item.id} className="flex items-center gap-3 px-4 py-3 min-h-[44px]">
                            {body}
                          </div>
                        );
                      }
                      return (
                        <Link
                          key={item.id}
                          href={item.href}
                          className="flex items-center gap-3 px-4 py-3 min-h-[44px] hover:bg-surface-muted transition-colors first:rounded-t-lg last:rounded-b-lg"
                        >
                          {body}
                          <FaIcon icon={faChevronRight} className="text-xs text-muted shrink-0" />
                        </Link>
                      );
                    })}
                  </div>
                )}
              </section>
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

            {athletes.length === 0 ? (
              // All-parked rosters skip this card — the restore section above
              // is the whole story then.
              <div className="bg-surface border border-border rounded-lg p-8 text-center">
                <p className="text-sm text-muted mb-4">
                  You&apos;re not managing any athlete profiles yet.
                </p>
                <Link
                  href="/app/guardian/add-athlete"
                  className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-semibold transition-colors"
                >
                  <FaIcon icon={faPlus} className="text-xs" />
                  Add your first athlete
                </Link>
              </div>
            ) : (
              activeAthletes.map(a => {
                const name = formatDisplayName(a.first_name, null, a.last_name, a.display_name);
                const transferred = a.supervision_state === 'self';
                const isActive = activeProfile?.id === a.id;
                const managed = managedProfiles.find(mp => mp.id === a.id) ?? null;
                return (
                  <div key={a.id} className="bg-surface border border-border rounded-lg p-4 mb-3">
                    <div className="flex items-center gap-3">
                      <div className="relative w-12 h-12 rounded-full overflow-hidden bg-violet-100 dark:bg-violet-950/60 flex items-center justify-center shrink-0">
                        {a.avatar_url ? (
                          <Image
                            src={a.avatar_url}
                            alt=""
                            fill
                            sizes="48px"
                            className="object-cover"
                            unoptimized={!isOptimizableImageSrc(a.avatar_url)}
                          />
                        ) : (
                          <span className="text-sm font-semibold text-brand-fg-strong">{getInitials(name)}</span>
                        )}
                      </div>
                      <div className="flex-grow min-w-0">
                        <p className="text-sm font-semibold text-primary truncate">
                          {name}
                          {a.age != null && <span className="font-normal text-muted"> · {a.age}</span>}
                        </p>
                        {a.handle && <p className="text-xs text-muted truncate">@{a.handle}</p>}
                      </div>
                      {a.pendingPostCount + (a.pendingCommentCount ?? 0) > 0 && (
                        <Link
                          href={`/app/guardian/approvals?athlete=${a.id}`}
                          className="shrink-0 min-w-[24px] h-6 px-2 inline-flex items-center justify-center rounded-full bg-red-600 text-white text-xs font-bold"
                          aria-label={`${a.pendingPostCount + (a.pendingCommentCount ?? 0)} items pending review`}
                        >
                          {a.pendingPostCount + (a.pendingCommentCount ?? 0)}
                        </Link>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 mt-3">
                      {transferred ? (
                        <ChipPill chip={{ label: 'Transferred', tone: 'gray' }} />
                      ) : (
                        <>
                          <ChipPill chip={consentChip(a.consentState)} />
                          <ChipPill chip={loginChip(a.hasLogin)} />
                          <ChipPill chip={visibilityChip(a.visibility)} />
                          <ChipPill chip={messagingChip(a.messaging_permission)} />
                          {(() => {
                            const chip = policyChip(a.deviations?.length ?? 0);
                            return chip ? <ChipPill chip={chip} /> : null;
                          })()}
                          {a.activeTransfer && (
                            <ChipPill chip={transferStateChip(a.activeTransfer.state as Parameters<typeof transferStateChip>[0])} />
                          )}
                        </>
                      )}
                    </div>

                    {/* Payoff line (Wave 5): what's next + the season so far,
                        composed from the shared family-week fetch and the
                        roster's statsCard. Deliberately a NON-chip line — the
                        chip row above is a safety vocabulary. Omitted when
                        there's nothing to say. */}
                    {!transferred && (() => {
                      const next = nextByChild.get(a.id);
                      const tiles = (a.statsCard?.tiles ?? []).slice(0, 2);
                      if (!next && tiles.length === 0) return null;
                      return (
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-3 text-xs text-secondary min-w-0">
                          {next && (
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                              <FaIcon icon={faCalendarDay} className="text-[10px] text-brand-fg" />
                              <span className="font-semibold">Next:</span>
                              <span className="min-w-0 truncate">
                                {next.allDay
                                  ? format(next.startMs, 'EEE MMM d')
                                  : format(next.startMs, 'EEE h:mma')}
                                {' — '}
                                {next.title}
                              </span>
                            </span>
                          )}
                          {tiles.map((t, i) => (
                            <span key={t.label} className="text-tertiary whitespace-nowrap">
                              {(next || i > 0) && <span aria-hidden="true">· </span>}
                              {t.value} {t.label.toLowerCase()}
                            </span>
                          ))}
                        </p>
                      );
                    })()}

                    <div className="flex flex-wrap items-center gap-2 mt-3">
                      {!transferred && managed && (
                        <button
                          type="button"
                          onClick={() => setActiveProfile(isActive ? null : managed)}
                          className={`px-3 py-2 min-h-[44px] inline-flex items-center gap-2 rounded-lg text-sm font-semibold transition-colors ${
                            isActive
                              ? 'bg-brand text-white hover:bg-brand-hover'
                              : 'border border-border-strong text-secondary hover:bg-surface-muted'
                          }`}
                        >
                          <FaIcon icon={isActive ? faCircleCheck : faRightLeft} className="text-xs" />
                          {isActive ? 'Posting as — switch back' : 'Post as'}
                        </button>
                      )}
                      <Link
                        href={`/athlete/${a.id}`}
                        className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
                      >
                        View profile
                      </Link>
                      {!transferred && !readOnly && (
                        <Link
                          href={`/app/guardian/athlete/${a.id}`}
                          className="px-3 py-2 min-h-[44px] inline-flex items-center gap-2 border border-violet-300 dark:border-violet-800 rounded-lg text-sm font-semibold text-brand-fg-strong hover:bg-brand-soft transition-colors"
                        >
                          <FaIcon icon={faSliders} className="text-xs" />
                          Manage
                        </Link>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </>
        )}
      </main>

      <ConfirmModal
        isOpen={confirmingAgeApply !== null}
        title="Apply your older-athlete settings?"
        message={`${confirmingAgeApply?.athlete.name ?? 'Your athlete'} gets: ${(confirmingAgeApply?.changes ?? [])
          .map(c => `${AGE_FIELD_LABELS[c.field] ?? c.field} ${c.from} → ${c.to}`)
          .join(', ')}. The change is recorded in the safety log.`}
        confirmText="Apply"
        confirmButtonClass="bg-brand hover:bg-brand-hover"
        cancelText="Not now"
        onConfirm={() => {
          if (confirmingAgeApply) void decideAgePreset(confirmingAgeApply, 'apply');
        }}
        onCancel={() => setConfirmingAgeApply(null)}
      />
    </div>
  );
}

// Family console redesign (docs/specs/family-console.md): with the flag on,
// the redesigned home replaces this page at the same URL. Flag off = the
// page above, untouched.
export default function FamilyConsolePage() {
  return FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 ? <FamilyHome /> : <LegacyFamilyConsolePage />;
}
