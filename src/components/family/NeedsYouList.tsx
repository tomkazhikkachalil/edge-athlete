'use client';

import { useState } from 'react';
import { requestLine } from '@/lib/family/cochat';
import { GUARDIAN_LINE, LEVEL_LABEL, ROW_LABEL, isControlLevel, isControlRow } from '@/lib/family/controls';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import ConfirmModal from '@/components/ConfirmModal';
import { AGING_BADGE_MS, needKey, type QueueItem } from '@/lib/guardian-queue';
import { signalCopy } from '@/lib/risk-signals';
import { isSetupGap } from '@/lib/family/needs-count';
import { setupProgress } from '@/lib/family/athlete-ring';
import type { ConsentState } from '@/lib/consent';
import FaIcon from '@/components/FaIcon';
import { faCheck } from '@/lib/icons/fa/check';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faImage } from '@/lib/icons/fa/image';
import { faRotateLeft } from '@/lib/icons/fa/rotate-left';
import { faXmark } from '@/lib/icons/fa/xmark';
import SendBackSheet from './SendBackSheet';
import { SETUP_QUERY } from './SetupSteps';
import {
  acknowledgeSignal,
  cancelCoPost,
  decideAgePreset,
  decidePost,
  decideYesNo,
  isYesNo,
  yesNoLabels,
} from './queue-actions';
import { BTN_BRAND_OUTLINE, BTN_GHOST, BTN_ICON, BTN_ICON_DANGER, BTN_PRIMARY, CARD, CARD_WARN, Lamp, RingAvatar, Segments } from './ui';
import { agreementWords, type AgreementChange } from '@/lib/family/managers';
import { useAuth } from '@/lib/auth';

/** What the list needs to know about each athlete (from the roster). */
export interface NeedsAthlete {
  id: string;
  firstName: string;
  visibility: string | null;
  consentState: ConsentState;
  hasLogin: boolean;
}

const AGE_FIELD_LABELS: Record<string, string> = {
  visibility: 'Visibility',
  messaging_permission: 'Messaging',
  comment_moderation: 'Comments',
};

function ago(createdAt: string, nowMs: number): string {
  const mins = Math.max(0, Math.floor((nowMs - Date.parse(createdAt)) / 60_000));
  if (mins < 60) return mins <= 1 ? 'Just now' : `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function inviteWhen(event: Extract<QueueItem, { kind: 'calendar_invite' }>['event']): string {
  return new Date(Date.parse(event.starts_at)).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    ...(event.all_day ? {} : { hour: 'numeric', minute: '2-digit' }),
  });
}

/**
 * Screen 1, "Needs you": one list, actions inline. Every kind today's
 * console shows is here, sending the same requests (queue-actions.ts).
 * `readOnly` never happens in practice (a view-only seat has an empty
 * queue) but is honoured anyway.
 */
/** "Posts to Heads up, Comments to Heads up", or the Quick set's name. */
function agreementDetail(change: AgreementChange, athlete: string, aboutViewer: boolean): string {
  // Everything that is not a Controls change has its words in one place.
  if (change.unlock || change.switchOff || change.removeGuardian || change.clubVerified || change.quietOff) return agreementWords(change, '', athlete, aboutViewer).detail;
  if (change.preset) return `Quick set: ${change.preset.charAt(0).toUpperCase()}${change.preset.slice(1)}. Nothing changes until you agree.`;
  const parts = Object.entries(change.rows ?? {})
    .filter(([row, level]) => isControlRow(row) && isControlLevel(level))
    .map(([row, level]) => `${ROW_LABEL[row as keyof typeof ROW_LABEL]} to ${LEVEL_LABEL[level as keyof typeof LEVEL_LABEL]}`);
  return `${parts.join(', ') || 'A change to Controls'}. Nothing changes until you agree.`;
}

export default function NeedsYouList({
  items,
  athletes,
  nowMs,
  onHandled,
  onError,
}: {
  items: QueueItem[];
  athletes: NeedsAthlete[];
  nowMs: number;
  /** Called with the card's `needKey`. */
  onHandled: (key: string) => void;
  onError: (message: string) => void;
}) {
  // "…wants to remove YOU": the card reads differently for the one it is about.
  const viewerId = useAuth().user?.id ?? null;
  // A set: two cards can be mid-action at once, and one finishing must not
  // re-enable the other.
  const [acting, setActing] = useState<ReadonlySet<string>>(new Set());
  const [sendBack, setSendBack] = useState<Extract<QueueItem, { kind: 'approve_post' }> | null>(null);
  const [rejecting, setRejecting] = useState<Extract<QueueItem, { kind: 'approve_post' }> | null>(null);
  const [ageApply, setAgeApply] = useState<Extract<QueueItem, { kind: 'age_preset_prompt' }> | null>(null);
  const [cancelling, setCancelling] = useState<Extract<QueueItem, { kind: 'copost_waiting' }> | null>(null);

  const byId = new Map(athletes.map(a => [a.id, a]));
  const first = (item: QueueItem) => byId.get(item.athlete.id)?.firstName || item.athlete.name;

  const router = useRouter();
  const run = async (item: QueueItem, work: () => Promise<void>) => {
    const key = needKey(item);
    if (acting.has(key)) return false;
    setActing(prev => new Set(prev).add(key));
    onError('');
    try {
      await work();
      onHandled(key);
      return true;
    } catch (e) {
      onError(e instanceof Error ? e.message : 'Something went wrong. Try again.');
      return false;
    } finally {
      setActing(prev => {
        const next = new Set(prev);
        next.delete(key);
        return next;
      });
    }
  };

  const setupShown = new Set<string>();

  return (
    <div className="flex flex-col gap-3" data-family-needs-list="">
      {items.map(item => {
        const busy = acting.has(needKey(item));
        const cardKey = needKey(item);
        const name = first(item);
        const late =
          'createdAt' in item && item.kind !== 'waiting_on_child' && item.kind !== 'copost_waiting' && nowMs - Date.parse(item.createdAt) >= AGING_BADGE_MS;

        if (item.kind === 'approve_post') {
          const isPublic = byId.get(item.athlete.id)?.visibility === 'public';
          const reviewHref = `/app/guardian/review?athlete=${item.athlete.id}&item=${item.id}`;
          return (
            <div key={cardKey} className={`${CARD} flex flex-col gap-3 p-3.5`} data-family-need="approve_post">
              <div className="flex items-center gap-2.5">
                <RingAvatar src={item.athlete.avatarUrl} name={item.athlete.name} size={32} ring="none" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-primary">{name} wants to post</p>
                  <p className="text-xs text-muted">
                    {ago(item.createdAt, nowMs)}
                    {late && <span className="font-semibold text-warning-fg"> · waiting a while</span>}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2 py-1 text-[11px] text-muted">
                  <Lamp tone={isPublic ? 'warn' : 'ok'} />
                  {isPublic ? 'Public' : 'Fans only'}
                </span>
              </div>
              <Link
                href={reviewHref}
                aria-label={`Open ${name}'s post to review`}
                className={`relative flex ${item.mediaCount > 0 ? 'h-44' : 'hidden'} items-center justify-center overflow-hidden rounded-xl border border-border bg-surface-sunken text-muted`}
              >
                {item.thumbnailUrl ? (
                  <Image
                    src={item.thumbnailUrl}
                    alt=""
                    fill
                    sizes="(min-width: 1024px) 480px, 100vw"
                    className="object-cover"
                    unoptimized={!isOptimizableImageSrc(item.thumbnailUrl)}
                  />
                ) : (
                  <span className="flex flex-col items-center gap-1.5 text-xs">
                    <FaIcon icon={faImage} className="text-xl" />
                    Open to see it
                  </span>
                )}
                {item.mediaCount > 1 && (
                  <span className="absolute right-2 top-2 rounded-md bg-black/60 px-1.5 py-0.5 text-[11px] font-semibold text-white">
                    1 of {item.mediaCount}
                  </span>
                )}
              </Link>
              {item.caption && (
                item.mediaCount > 0 ? (
                  <p className="line-clamp-3 text-sm leading-snug text-primary">{item.caption}</p>
                ) : (
                  <Link href={reviewHref} title={`Open ${name}'s post to review`} className="line-clamp-3 text-sm leading-snug text-primary">
                    {item.caption}
                  </Link>
                )
              )}
              {item.consentBlocked && (
                <p className="text-xs font-semibold text-warning-fg">Consent needed before you can approve</p>
              )}
              <div className="flex gap-2">
                <button type="button" aria-label="Reject" title="Reject" disabled={busy} onClick={() => setRejecting(item)} className={BTN_ICON_DANGER}>
                  <FaIcon icon={faXmark} />
                </button>
                <button type="button" disabled={busy} onClick={() => setSendBack(item)} className={BTN_BRAND_OUTLINE}>
                  <FaIcon icon={faRotateLeft} className="text-xs" />
                  Send back
                </button>
                <button
                  type="button"
                  disabled={busy || item.consentBlocked}
                  onClick={() => run(item, () => decidePost(item.id, 'approve'))}
                  className={`${BTN_PRIMARY} flex-1`}
                >
                  <FaIcon icon={faCheck} className="text-xs" />
                  Approve
                </button>
              </div>
            </div>
          );
        }

        if (item.kind === 'release_comment') {
          return (
            <Link
              key={cardKey}
              href={`/app/guardian/review?athlete=${item.athlete.id}&item=${item.id}`}
              className={`${CARD} flex items-center gap-3 px-3.5 py-3`}
              data-family-need="release_comment"
            >
              <RingAvatar src={item.athlete.avatarUrl} name={item.athlete.name} size={32} ring="none" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-primary">{name} wrote a comment</span>
                <span className="block truncate text-xs text-muted">
                  {item.consentBlocked ? 'Consent needed before you can approve' : item.excerpt || 'Open to review'}
                </span>
              </span>
              <span className="text-sm font-semibold text-brand-fg">Review</span>
              <FaIcon icon={faChevronRight} className="text-xs text-muted" />
            </Link>
          );
        }

        if (isYesNo(item)) {
          const [yes, no] = yesNoLabels(item);
          const title =
            item.kind === 'follow_request'
              ? `${item.follower.name} wants to follow`
              : item.kind === 'contact_request'
              ? `${item.requester.name} wants to message ${name}`
              : item.kind === 'calendar_invite'
              ? `${name} was invited: ${item.event.title}`
              : item.kind === 'roster_invite'
              ? `${item.org.name} invited ${name} to its roster`
              : item.kind === 'control_agreement'
              ? agreementWords(item.change, item.requestedByName, name, item.change.removeGuardian === viewerId).ask
              : item.kind === 'club_coach'
              ? `${item.coach.name} joined ${item.orgName} as staff`
              : item.kind === 'ride_needed'
              ? item.askedYou ? `Can you take ${name} to ${item.event.title}?` : `Who\u2019s taking ${name} to ${item.event.title}?`
              : item.kind === 'cochat_request'
              ? requestLine({ athleteFirstName: name, group: item.group, title: item.title }).title
              : item.kind === 'control_ask'
              ? `${name} asked for more freedom: ${isControlRow(item.row) ? ROW_LABEL[item.row] : item.row}`
              : `Allow ${item.org.name} to publish photos of ${name}?`;
          const detail =
            item.kind === 'follow_request'
              ? item.message || `Fan request for ${name}`
              : item.kind === 'contact_request'
              ? item.requester.handle
                ? `@${item.requester.handle} · held until you decide`
                : 'Held until you decide'
              : item.kind === 'calendar_invite'
              ? inviteWhen(item.event)
              : item.kind === 'roster_invite'
              ? `You or ${name} can accept or decline.`
              : item.kind === 'control_agreement'
              ? agreementDetail(item.change, name, item.change.removeGuardian === viewerId)
              : item.kind === 'ride_needed'
              ? `${new Date(item.event.starts_at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}. Nobody is taking ${name} yet.`
              : item.kind === 'club_coach'
              ? `Pre-approve: chats with ${name}'s club coaches open with you already in them. Ask each time: you are asked to join first.`
              : item.kind === 'cochat_request'
              ? requestLine({ athleteFirstName: name, group: item.group, title: item.title }).detail
              : item.kind === 'control_ask'
              ? isControlRow(item.row) && isControlLevel(item.requestedLevel)
                ? `Allow moves it to ${LEVEL_LABEL[item.requestedLevel]}: ${GUARDIAN_LINE[item.row][item.requestedLevel].toLowerCase()}.`
                : 'Allow gives one step more freedom.'
              : 'Photos stay private to the team until you allow it. You can change this anytime.';
          const iconOnly = item.kind === 'follow_request';
          return (
            <div key={cardKey} className={`${CARD} flex flex-wrap items-center gap-3 px-3.5 py-3`} data-family-need={item.kind}>
              <RingAvatar src={item.athlete.avatarUrl} name={item.athlete.name} size={32} ring="none" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-sm font-semibold text-primary">{title}</p>
                <p className="text-xs text-muted">
                  {detail}
                  {late && <span className="font-semibold text-warning-fg"> · waiting a while</span>}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {iconOnly ? (
                  <>
                    <button type="button" aria-label={no} title={no} disabled={busy} onClick={() => run(item, () => decideYesNo(item, false))} className={BTN_ICON}>
                      <FaIcon icon={faXmark} />
                    </button>
                    <button type="button" aria-label={yes} title={yes} disabled={busy} onClick={() => run(item, () => decideYesNo(item, true))} className={`${BTN_PRIMARY} !w-11 !px-0`}>
                      <FaIcon icon={faCheck} />
                    </button>
                  </>
                ) : (
                  <>
                    {no && (
                      <button type="button" disabled={busy} onClick={() => run(item, () => decideYesNo(item, false))} className={BTN_GHOST}>
                        {no}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={async () => {
                        const done = await run(item, () => decideYesNo(item, true));
                        // Co-chat: joining takes you into the chat.
                        if (done && item.kind === 'cochat_request') router.push(`/messages/${item.id}`);
                      }}
                      className={BTN_PRIMARY}
                    >
                      {yes}
                    </button>
                  </>
                )}
              </div>
            </div>
          );
        }

        if (isSetupGap(item)) {
          if (setupShown.has(item.athlete.id)) return null;
          setupShown.add(item.athlete.id);
          const a = byId.get(item.athlete.id);
          const progress = setupProgress(a?.consentState ?? 'none', a?.hasLogin ?? false, item.athlete.id);
          const rejected = item.kind === 'consent_gap' && item.consentState === 'rejected';
          return (
            <Link key={cardKey} href={progress.next ? `${progress.next.href}${SETUP_QUERY}` : item.href} className={`${CARD_WARN} flex items-center gap-3 px-3.5 py-3`} data-family-need="setup">
              <RingAvatar src={item.athlete.avatarUrl} name={item.athlete.name} size={32} ring="none" />
              <span className="flex min-w-0 flex-1 flex-col gap-1.5">
                <span className="truncate text-sm font-semibold text-primary">
                  {rejected ? `Consent for ${name} was rejected. Sign it again` : `Finish ${name}'s setup`}
                </span>
                <Segments done={progress.done} total={progress.total} />
              </span>
              <span className="shrink-0 text-sm font-semibold text-warning-fg">
                {progress.done} of {progress.total}
              </span>
              <FaIcon icon={faChevronRight} className="text-xs text-muted" />
            </Link>
          );
        }

        if (item.kind === 'transfer_step') {
          return (
            <Link key={cardKey} href={item.href} className={`${CARD} flex items-center gap-3 px-3.5 py-3`} data-family-need="transfer_step">
              <RingAvatar src={item.athlete.avatarUrl} name={item.athlete.name} size={32} ring="none" />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-primary">
                  {item.handover ? `${name} is an adult. Time to hand over the keys` : `${name}'s handover needs you`}
                </span>
                <span className="block text-xs text-muted">Hand over the keys</span>
              </span>
              <FaIcon icon={faChevronRight} className="text-xs text-muted" />
            </Link>
          );
        }

        if (item.kind === 'age_preset_prompt') {
          return (
            <div key={cardKey} className={`${CARD} flex flex-wrap items-center gap-3 px-3.5 py-3`} data-family-need="age_preset_prompt">
              <RingAvatar src={item.athlete.avatarUrl} name={item.athlete.name} size={32} ring="none" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-sm font-semibold text-primary">{name} is old enough for your older-athlete settings</p>
                <p className="text-xs text-muted">
                  {item.changes.map(c => `${AGE_FIELD_LABELS[c.field] ?? c.field}: ${c.from} → ${c.to}`).join(' · ')}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button type="button" disabled={busy} onClick={() => run(item, () => decideAgePreset(item, 'keep'))} className={BTN_GHOST}>
                  Keep current
                </button>
                <button type="button" disabled={busy} onClick={() => setAgeApply(item)} className={BTN_PRIMARY}>
                  Apply
                </button>
              </div>
            </div>
          );
        }

        if (item.kind === 'athlete_live') {
          const body = (
            <>
              <RingAvatar src={item.athlete.avatarUrl} name={item.athlete.name} size={32} ring="none" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-primary">{first(item)} is live</p>
                <p className="truncate text-xs text-muted">{item.canWatch ? item.title : 'Only the players in the round can see it.'}</p>
              </div>
              {item.canWatch && <span className="shrink-0 text-sm font-bold text-brand-fg">Watch</span>}
            </>
          );
          return item.canWatch ? (
            <Link key={cardKey} href={`/live/${item.id}`} className={`${CARD} flex items-center gap-3 px-3.5 py-3`} data-family-need="athlete_live">{body}</Link>
          ) : (
            <div key={cardKey} className={`${CARD} flex items-center gap-3 px-3.5 py-3`} data-family-need="athlete_live">{body}</div>
          );
        }
        if (item.kind === 'risk_signal') {
          const copy = signalCopy(item.signalKind, item.athlete.name);
          return (
            <div key={cardKey} className={`${CARD} flex flex-wrap items-center gap-3 !border-danger-border px-3.5 py-3`} data-family-need="risk_signal">
              <Lamp tone="danger" />
              <div className="min-w-0 flex-1 basis-40">
                <p className="text-sm font-semibold text-primary">{copy.title}</p>
                <p className="text-xs text-muted">{copy.message}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Link href={`/app/guardian/athlete/${item.athlete.id}?tab=people`} className={BTN_GHOST}>
                  Review
                </Link>
                {/* The lock itself is a two-second hold on the Controls tab: never one tap from a list. */}
                <Link href={`/app/guardian/athlete/${item.athlete.id}?tab=controls`} className={`${BTN_GHOST} !border-danger-border !text-danger-fg`} data-family-signal-lock="">
                  Lock now
                </Link>
                <button type="button" disabled={busy} onClick={() => run(item, () => acknowledgeSignal(item))} className={BTN_GHOST}>
                  Got it
                </button>
              </div>
            </div>
          );
        }

        // A co-post waiting for the athlete's OK (324): their move. The
        // guardian can take it back.
        if (item.kind === 'copost_waiting') {
          return (
            <div key={cardKey} className="flex items-center gap-3 rounded-2xl border border-dashed border-border px-3.5 py-3" data-family-need="copost_waiting">
              <Lamp tone="warn" />
              <div className="min-w-0 flex-1">
                <p className="text-sm text-secondary">Waiting on {name}&rsquo;s OK</p>
                <p className="truncate text-xs text-muted">{item.caption?.trim() || 'Your post with ' + name}</p>
              </div>
              <button type="button" disabled={busy} onClick={() => setCancelling(item)} className={BTN_GHOST}>
                Cancel
              </button>
            </div>
          );
        }

        // waiting_on_child: the athlete's move. Shown so nothing vanishes.
        return (
          <div key={cardKey} className="flex items-center gap-3 rounded-2xl border border-dashed border-border px-3.5 py-3" data-family-need="waiting_on_child">
            <Lamp tone="off" />
            <p className="text-sm text-tertiary">
              Sent back to {name}. Waiting on their edit
            </p>
          </div>
        );
      })}

      {sendBack && (
        <SendBackSheet
          key={sendBack.id}
          athleteName={first(sendBack)}
          busy={acting.has(needKey(sendBack))}
          onCancel={() => setSendBack(null)}
          onSend={async note => {
            const ok = await run(sendBack, () => decidePost(sendBack.id, 'request_changes', note));
            if (ok) setSendBack(null);
          }}
        />
      )}
      <ConfirmModal
        isOpen={rejecting !== null}
        title="Reject this post?"
        message={`Rejecting is permanent: a rejected post can never be approved later. ${rejecting ? first(rejecting) : 'Your athlete'} keeps it on their own profile, marked as not approved. To ask for a change instead, use Send back.`}
        confirmText="Reject"
        cancelText="Keep reviewing"
        onConfirm={() => {
          const target = rejecting;
          setRejecting(null);
          if (target) void run(target, () => decidePost(target.id, 'reject'));
        }}
        onCancel={() => setRejecting(null)}
      />
      <ConfirmModal
        isOpen={cancelling !== null}
        title="Cancel this post?"
        message={`The post you made with ${cancelling ? first(cancelling) : 'your athlete'} is deleted, with its photos and videos. It was never shown to anyone else.`}
        confirmText="Delete the post"
        cancelText="Keep waiting"
        onConfirm={() => {
          const target = cancelling;
          setCancelling(null);
          if (target) void run(target, () => cancelCoPost(target.id));
        }}
        onCancel={() => setCancelling(null)}
      />
      <ConfirmModal
        isOpen={ageApply !== null}
        title="Apply your older-athlete settings?"
        message={`${ageApply ? first(ageApply) : 'Your athlete'} gets: ${(ageApply?.changes ?? [])
          .map(c => `${AGE_FIELD_LABELS[c.field] ?? c.field} ${c.from} → ${c.to}`)
          .join(', ')}. The change is recorded in the safety log.`}
        confirmText="Apply"
        confirmButtonClass="bg-brand hover:bg-brand-hover"
        cancelText="Not now"
        onConfirm={() => {
          const target = ageApply;
          setAgeApply(null);
          if (target) void run(target, () => decideAgePreset(target, 'apply'));
        }}
        onCancel={() => setAgeApply(null)}
      />
    </div>
  );
}
