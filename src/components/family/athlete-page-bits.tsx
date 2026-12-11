'use client';

import { useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss';
import { backOr } from '@/lib/nav-back';
import { formatDisplayName } from '@/lib/formatters';
import { ringState } from '@/lib/family/athlete-ring';
import type { ConsentState } from '@/lib/consent';
import FaIcon from '@/components/FaIcon';
import { faCamera } from '@/lib/icons/fa/camera';
import { faChevronDown } from '@/lib/icons/fa/chevron-down';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { CARD, Eyebrow, Lamp, RingAvatar } from './ui';

/**
 * Family console, screen 2 (docs/specs/family-console.md): the pieces the
 * athlete page adds when the redesign flag is on — the hero, the four tabs
 * and the fold rows. The page itself (app/guardian/athlete/[profileId])
 * keeps ONE implementation of every section and action; with the flag off
 * these render nothing and `Fold` passes its children straight through.
 */

export type AthleteTab = 'controls' | 'people' | 'schedule' | 'account';
export const ATHLETE_TABS: ReadonlyArray<{ key: AthleteTab; label: string }> = [
  { key: 'controls', label: 'Controls' },
  { key: 'people', label: 'People' },
  { key: 'schedule', label: 'Schedule' },
  { key: 'account', label: 'Account' },
];
export function parseAthleteTab(value: string | null | undefined): AthleteTab | null {
  return ATHLETE_TABS.some(t => t.key === value) ? (value as AthleteTab) : null;
}

/**
 * A row that opens the section it wraps: label on the left, the current
 * value on the right. `on` false (flag off) → the children, untouched.
 */
export function Fold({
  on,
  label,
  value,
  badge,
  defaultOpen = false,
  children,
}: {
  on: boolean;
  label: string;
  value?: ReactNode;
  badge?: string | null;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  if (!on) return <>{children}</>;
  return (
    <div className="mb-2" data-family-fold={label}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(o => !o)}
        className={`${CARD} flex min-h-[52px] w-full items-center gap-3 px-4 text-left`}
      >
        <span className="min-w-0 flex-1 truncate text-sm font-medium text-primary">{label}</span>
        {badge && <span className="rounded-md bg-warning px-1.5 py-0.5 text-[11px] font-bold text-inverse">{badge}</span>}
        {value !== undefined && value !== null && <span className="shrink-0 text-sm font-semibold text-brand-fg">{value}</span>}
        <FaIcon icon={open ? faChevronDown : faChevronRight} className="text-xs text-muted" />
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

export function TabHeading({ children }: { children: ReactNode }) {
  return (
    <div className="mb-2 mt-1 px-1">
      <Eyebrow>{children}</Eyebrow>
    </div>
  );
}

export interface HeroAthlete {
  id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  /** Whole years, from the roster. The birth date itself is not read here. */
  age?: number | null;
  visibility: string | null;
  consentState: ConsentState;
  hasLogin: boolean;
}

/** Back, Switch athlete, the hero (photo, name, lamps), the waiting bar and
 *  the tabs. A transferred athlete gets the top bar and the name only. */
export function FamilyAthleteHero({
  athlete,
  transferred,
  waiting,
  tab,
  onTab,
  avatarBusy,
  onPickPhoto,
  editLoading,
  onEditProfile,
}: {
  athlete: HeroAthlete;
  transferred: boolean;
  waiting: number;
  tab: AthleteTab;
  onTab: (tab: AthleteTab) => void;
  avatarBusy: boolean;
  onPickPhoto: (file: File) => void;
  editLoading: boolean;
  onEditProfile: () => void;
}) {
  const router = useRouter();
  const { managedProfiles } = useAuth();
  const [switchOpen, setSwitchOpen] = useState(false);
  const switchRef = useRef<HTMLDivElement | null>(null);
  usePopoverDismiss(switchRef, switchOpen, () => setSwitchOpen(false));
  const name = formatDisplayName(athlete.first_name, null, athlete.last_name, athlete.display_name);
  const others = managedProfiles.filter(p => p.id !== athlete.id);
  const ring = transferred ? 'none' : ringState(athlete.consentState, athlete.hasLogin);
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) onPickPhoto(f);
    e.target.value = '';
  };

  return (
    <div className="mb-4 flex flex-col gap-4" data-family-athlete-hero="">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => backOr(router, '/app/guardian')} aria-label="Back to Family console" className="ea-icon-btn inline-flex shrink-0 items-center justify-center">
          <FaIcon icon={faChevronLeft} />
        </button>
        {others.length > 0 && (
          <div ref={switchRef} className="relative">
            <button
              type="button"
              aria-expanded={switchOpen}
              onClick={() => setSwitchOpen(o => !o)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-border-strong px-4 text-sm font-semibold text-primary hover:bg-surface-muted"
            >
              Switch athlete
              <FaIcon icon={faChevronDown} className="text-xs text-muted" />
            </button>
            {switchOpen && (
              <div className="absolute right-0 z-20 mt-2 w-56 rounded-xl border border-border bg-surface-raised p-1.5 shadow-lg">
                {others.map(p => {
                  const pName = formatDisplayName(p.first_name, null, p.last_name, p.full_name);
                  return (
                    <Link key={p.id} href={`/app/guardian/athlete/${p.id}`} className="flex min-h-[44px] items-center gap-3 rounded-lg px-2 text-sm font-medium text-secondary hover:bg-surface-muted">
                      <RingAvatar src={p.avatar_url} name={pName} size={28} ring="none" />
                      <span className="min-w-0 flex-1 truncate">{pName}</span>
                    </Link>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center gap-4">
        <span className="relative shrink-0">
          <RingAvatar src={athlete.avatar_url} name={name} size={68} ring={ring} />
          {!transferred && (
            <label
              className="absolute -bottom-1 -right-1 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border border-border-strong bg-surface-raised text-secondary"
              title={athlete.avatar_url ? 'Change photo' : 'Add a photo'}
            >
              <FaIcon icon={avatarBusy ? faSpinner : faCamera} spin={avatarBusy ? true : false} className="text-xs" />
              <span className="sr-only">{athlete.avatar_url ? 'Change photo' : 'Add a photo'}</span>
              <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" className="sr-only" disabled={avatarBusy} onChange={pick} />
            </label>
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-2xl font-bold text-primary">{name}</h1>
          <p className="flex flex-wrap items-center gap-x-1.5 text-sm text-muted">
            {athlete.age != null && <span>{athlete.age}</span>}
            {athlete.age != null && athlete.handle && <span aria-hidden="true">·</span>}
            {athlete.handle && <span className="truncate">@{athlete.handle}</span>}
            {transferred && <span>· Transferred</span>}
          </p>
          {!transferred && (
            <>
              <p className="flex flex-wrap items-center gap-x-3 text-sm">
                <button type="button" onClick={onEditProfile} disabled={editLoading} className="inline-flex min-h-[32px] items-center font-semibold text-brand-fg hover:text-brand-fg-strong disabled:text-muted">
                  {editLoading ? 'Opening…' : 'Edit profile'}
                </button>
                {/* Rear camera: the guardian photographs the athlete. Broad
                    accept on purpose (capture + narrow MIME is unreliable on
                    Android); the upload route re-checks. */}
                <label className={`inline-flex min-h-[32px] cursor-pointer items-center font-semibold ${avatarBusy ? 'text-muted' : 'text-brand-fg hover:text-brand-fg-strong'}`}>
                  Take photo
                  <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={avatarBusy} onChange={pick} />
                </label>
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Lamp tone={athlete.consentState === 'approved' ? 'ok' : 'warn'} />
                  {athlete.consentState === 'approved' ? 'Consent' : 'Consent needed'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lamp tone={athlete.hasLogin ? 'ok' : 'warn'} />
                  {athlete.hasLogin ? 'Login' : 'No login yet'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <Lamp tone={athlete.visibility === 'public' ? 'warn' : 'ok'} />
                  {athlete.visibility === 'public' ? 'Public' : 'Private'}
                </span>
              </p>
            </>
          )}
        </div>
      </div>

      {!transferred && waiting > 0 && (
        <Link
          href={`/app/guardian/review?athlete=${athlete.id}`}
          className="flex min-h-[52px] items-center gap-3 rounded-2xl border border-brand/50 bg-brand-soft px-4"
          data-family-waiting=""
        >
          <span className="flex h-7 min-w-[28px] items-center justify-center rounded-lg bg-warning px-1.5 text-sm font-bold text-inverse">{waiting}</span>
          <span className="flex-1 text-sm font-semibold text-primary">Waiting for you</span>
          <span className="text-sm font-semibold text-brand-fg">Review</span>
          <FaIcon icon={faChevronRight} className="text-xs text-muted" />
        </Link>
      )}

      {!transferred && (
        <div role="tablist" aria-label="Athlete sections" className={`${CARD} grid grid-cols-4 gap-1 p-1`}>
          {ATHLETE_TABS.map(t => (
            <button
              key={t.key}
              type="button"
              role="tab"
              aria-selected={tab === t.key}
              onClick={() => onTab(t.key)}
              className={`min-h-[44px] rounded-xl px-1 text-sm font-semibold transition-colors ${tab === t.key ? 'border border-brand/60 bg-brand-soft text-brand-fg-strong' : 'border border-transparent text-muted hover:text-primary'}`}
            >
              {t.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
