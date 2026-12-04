'use client';

// Family console, Phase 3 (docs/specs/family-console.md): what the composer
// adds when a guardian posts WITH an athlete (design screen 7). The composer
// itself is unchanged; these sit inside its mechanical palette.

import { useState } from 'react';
import { AvatarImage } from '@/components/OptimizedImage';
import { coPostByline } from '@/lib/family/copost';
import { isPrivateAccount } from '@/lib/posts/audience';

const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('');

/** The athlete's face with the guardian's small one tucked on its corner. */
export function PairAvatar({ athlete, guardian, size = 40 }: {
  athlete: { name: string; avatarUrl: string | null };
  guardian: { name: string; avatarUrl: string | null };
  size?: number;
}) {
  const small = Math.round(size * 0.55);
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size + small * 0.35, height: size }} data-pair-avatar="">
      <AvatarImage src={athlete.avatarUrl} alt="" size={size} fallbackInitials={initials(athlete.name)} />
      <span className="absolute bottom-0 right-0 rounded-full ring-2 ring-[color:var(--pair-ring,var(--color-surface))]" style={{ transform: 'translateY(15%)' }}>
        <AvatarImage src={guardian.avatarUrl} alt="" size={small} fallbackInitials={initials(guardian.name)} />
      </span>
    </span>
  );
}

export interface CoPostPerson {
  id: string;
  firstName: string;
  fullName: string;
  avatarUrl: string | null;
}

export interface CoPostSetup {
  athlete: CoPostPerson & { visibility: string | null; hasLogin: boolean };
  guardian: { firstName: string; avatarUrl: string | null };
  /** The other athletes this guardian can post with (the picker). */
  others: CoPostPerson[];
  onPick: (athleteId: string) => void;
}

const PANEL = 'ea-mech-panel min-w-0 rounded-2xl';
const TEXT = 'text-[color:var(--mech-text)]';
const SOFT = 'text-[color:var(--mech-text-soft)]';

/** "Maya Lee with you / Goes on Maya's profile", and the athlete picker.
 *  The picker locks once anything is entered: the media is already going to
 *  that athlete's storage. */
export function CoPostAuthorPlate({ setup, locked }: { setup: CoPostSetup; locked: boolean }) {
  const [open, setOpen] = useState(false);
  const { athlete, guardian, others } = setup;
  const canPick = others.length > 0 && !locked;
  return (
    <div className={`${PANEL} mb-3`} data-copost-plate="" style={{ ['--pair-ring' as string]: 'var(--mech-panel, #1b1b22)' }}>
      <div className="flex min-h-[64px] items-center gap-3 px-3.5 py-2.5">
        <PairAvatar athlete={{ name: athlete.fullName, avatarUrl: athlete.avatarUrl }} guardian={{ name: guardian.firstName, avatarUrl: guardian.avatarUrl }} />
        <div className="min-w-0 flex-1">
          <p className={`truncate text-[15px] ${TEXT}`}>
            <span className="font-semibold">{athlete.fullName}</span> <span className={SOFT}>with you</span>
          </p>
          <p className={`truncate text-[13px] ${SOFT}`}>Goes on {athlete.firstName}&rsquo;s profile</p>
        </div>
        {others.length > 0 && (
          <button
            type="button"
            onClick={() => setOpen(v => !v)}
            disabled={!canPick}
            aria-expanded={open}
            aria-label="Choose another athlete"
            className="ea-mech-outline-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl disabled:opacity-[0.45]"
            data-copost-picker=""
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path d="M4 6l4 4 4-4" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
        )}
      </div>
      {open && canPick && (
        <div style={{ boxShadow: 'inset 0 1px 0 var(--mech-divider)' }}>
          {others.map(o => (
            <button
              key={o.id}
              type="button"
              onClick={() => { setOpen(false); setup.onPick(o.id); }}
              className={`ea-mech-btn flex min-h-[52px] w-full items-center gap-3 px-3.5 text-left ${TEXT}`}
              data-copost-pick={o.id}
            >
              <AvatarImage src={o.avatarUrl} alt="" size={28} fallbackInitials={initials(o.fullName)} />
              <span className="min-w-0 flex-1 truncate text-[15px]">{o.fullName}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Seen by (the athlete's account decides, never the post), the
 *  "[Athlete] OKs it first" switch, and how the post's header will read. */
export function CoPostOptions({ setup, askFirst, onAskFirst, showSwitch }: {
  setup: CoPostSetup;
  askFirst: boolean;
  onAskFirst: (next: boolean) => void;
  /** False for an athlete with no login, and for a post type that cannot wait. */
  showSwitch: boolean;
}) {
  const { athlete, guardian } = setup;
  const seenBy = isPrivateAccount(athlete.visibility) ? `${athlete.firstName}’s fans` : 'Everyone';
  return (
    <div className="flex flex-col gap-3" data-copost-options="">
      <div className={PANEL}>
        <div className="flex min-h-[52px] items-center gap-3 px-3.5">
          <span aria-hidden="true" className="inline-block h-2 w-2 shrink-0 rounded-full bg-success" />
          <span className={`flex-1 text-[15px] ${TEXT}`}>Seen by</span>
          <span className="text-[15px] font-semibold text-[color:var(--mech-accent-light)]" data-copost-seen-by="">{seenBy}</span>
        </div>
        {showSwitch && (
          <button
            type="button"
            role="switch"
            aria-checked={askFirst}
            onClick={() => onAskFirst(!askFirst)}
            className={`ea-mech-btn flex min-h-[56px] w-full items-center gap-3 px-3.5 text-left ${TEXT}`}
            style={{ boxShadow: 'inset 0 1px 0 var(--mech-divider)' }}
            data-copost-ask-first={askFirst ? 'on' : 'off'}
          >
            <span className="min-w-0 flex-1">
              <span className="block text-[15px]">{athlete.firstName} OKs it first</span>
              <span className={`block text-[13px] ${SOFT}`}>
                {askFirst ? `Nobody sees it until ${athlete.firstName} says OK` : 'It goes up right away'}
              </span>
            </span>
            <span aria-hidden="true" className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${askFirst ? 'bg-brand' : 'bg-gray-300 dark:bg-stone-700'}`}>
              <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${askFirst ? 'translate-x-6' : 'translate-x-1'}`} />
            </span>
          </button>
        )}
      </div>
      <div>
        <p className={`mb-1.5 px-1 text-[11px] font-semibold uppercase tracking-wider ${SOFT}`}>How it shows</p>
        <div className={`${PANEL} flex min-h-[60px] items-center gap-3 px-3.5 py-2.5`} style={{ ['--pair-ring' as string]: 'var(--mech-panel, #1b1b22)' }} data-copost-how-it-shows="">
          <PairAvatar size={36} athlete={{ name: athlete.fullName, avatarUrl: athlete.avatarUrl }} guardian={{ name: guardian.firstName, avatarUrl: guardian.avatarUrl }} />
          <div className="min-w-0">
            <p className={`truncate text-[15px] font-semibold ${TEXT}`}>{athlete.fullName}</p>
            <p className={`truncate text-[13px] ${SOFT}`}>{coPostByline(guardian.firstName)}</p>
          </div>
        </div>
      </div>
    </div>
  );
}
