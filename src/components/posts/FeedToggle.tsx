'use client';

import { useId, useState } from 'react';
import InfoToggle from '@/components/mech/InfoToggle';
import { useAuth } from '@/lib/auth';
import { COPY } from '@/lib/copy';
import { feedOffLine, isPrivateAccount, whoSeesPost } from '@/lib/posts/audience';
import { rememberFeedChoice, type FeedKind } from '@/lib/posts/feed-memory';
import { faGlobe } from '@/lib/icons/fa/globe';
import { faUserGroup } from '@/lib/icons/fa/user-group';
import { faEyeSlash } from '@/lib/icons/fa/eye-slash';
import FaIcon from '@/components/FaIcon';

interface FeedToggleProps {
  on: boolean;
  onChange: (next: boolean) => void;
  /** Remember the choice for this kind on the device (feed-memory.ts); omit for an edit (no memory). */
  kind?: FeedKind;
  /** Where the item stands when OFF, e.g. "in Training" / "in Stats". */
  place?: string;
  /** The POSTING account's visibility — pass it when acting for someone else
   *  (a guardian); defaults to the signed-in profile's. */
  accountVisibility?: string | null;
  disabled?: boolean;
  className?: string;
  /** 'mech' (the golf review page, Dec 10 2026): ONE row inside `.ea-mech` —
   *  icon, title, an info icon that holds the line, the switch. Default: the house row. */
  variant?: 'house' | 'mech';
}

/**
 * "Post to feed" — the ONE per-item choice (Tom, Oct 19 2026; 269). A switch,
 * not an audience: ON says who will see it (the account's privacy), OFF says
 * it stays on the profile. The whole row is the target (≥ 56 px).
 * See src/lib/posts/audience.ts.
 */
export default function FeedToggle({ on, onChange, kind, place, accountVisibility, disabled, className = '', variant = 'house' }: FeedToggleProps) {
  const { profile } = useAuth();
  const [info, setInfo] = useState(false);
  const infoId = useId();
  const visibility = accountVisibility !== undefined ? accountVisibility : profile?.visibility;
  const privateAccount = isPrivateAccount(visibility);
  const line = on ? whoSeesPost(visibility) : feedOffLine(place);
  const icon = on ? (privateAccount ? faUserGroup : faGlobe) : faEyeSlash;
  const flip = () => {
    const next = !on;
    if (kind) rememberFeedChoice(kind, next);
    onChange(next);
  };
  if (variant === 'mech') {
    // The row is still the target: the title flips the switch too, and the
    // switch's own button fills the rest of the row. The info key between
    // them opens the line that says who sees the post.
    return (
      <div className={className}>
        <div className="ea-mech-recess flex min-h-[56px] items-stretch rounded-2xl">
          {/* The title is a second way to the same switch for a pointer (the
              switch itself is the button a keyboard and a screen reader meet). */}
          <div
            className={`flex min-w-0 items-center gap-3 pl-4 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}
            onClick={disabled ? undefined : flip}
            aria-hidden="true"
            data-feed-toggle-title=""
          >
            <FaIcon icon={icon} className="w-5 text-center" style={{ color: on ? 'var(--mech-accent-light)' : 'var(--mech-label)' }} />
            <span className="min-w-0 truncate text-[15px] font-semibold" style={{ color: 'var(--mech-text)' }}>{COPY.AUDIENCE.FEED_TOGGLE}</span>
          </div>
          <InfoToggle open={info} onToggle={() => setInfo(v => !v)} label="Who sees this post" controls={infoId} className="self-center" />
          <button
            type="button"
            role="switch"
            aria-checked={on}
            aria-label={COPY.AUDIENCE.FEED_TOGGLE}
            aria-describedby={info ? infoId : undefined}
            disabled={disabled}
            onClick={flip}
            data-feed-toggle={on ? 'on' : 'off'}
            className="flex min-w-[68px] flex-1 items-center justify-end rounded-2xl pr-3 disabled:opacity-60"
          >
            <span
              className="inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors"
              style={{ backgroundColor: on ? 'var(--mech-accent)' : 'var(--mech-lamp-off)' }}
              aria-hidden="true"
            >
              <span className={`inline-block h-4 w-4 transform rounded-full transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} style={{ backgroundColor: 'var(--mech-knob)', boxShadow: 'var(--mech-knob-depth)' }} />
            </span>
          </button>
        </div>
        {info && <p id={infoId} className="mt-1.5 px-1 text-[13px] leading-[18px]" style={{ color: 'var(--mech-text-soft)' }} data-feed-toggle-line="">{line}</p>}
      </div>
    );
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={flip}
      data-feed-toggle={on ? 'on' : 'off'}
      className={`w-full min-h-[56px] flex items-center gap-3 rounded-lg border border-border bg-surface px-4 py-3 text-left transition-colors hover:bg-surface-muted disabled:opacity-60 ${className}`}
    >
      <FaIcon icon={icon} className={`w-5 text-center ${on ? 'text-brand-fg' : 'text-tertiary'}`} />
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-primary">{COPY.AUDIENCE.FEED_TOGGLE}</span>
        <span className="block text-sm text-secondary" data-feed-toggle-line="">{line}</span>
      </span>
      <span
        className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${on ? 'bg-brand' : 'bg-gray-300 dark:bg-stone-700'}`}
        aria-hidden="true"
      >
        <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`} />
      </span>
    </button>
  );
}
