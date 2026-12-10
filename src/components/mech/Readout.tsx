import Link from 'next/link';
import type { ReactNode } from 'react';

/**
 * The readout (after-the-round spec, Dec 10 2026 — C3): a recessed slot with
 * a mono number on top and a mono label under it. A percent stat adds a 3 px
 * meter between the two. Sport-agnostic: any sport's headline numbers sit in
 * the same slot. Inside `.ea-mech`.
 *
 * `tone` colours the NUMBER (and the meter) with one of the stat colours;
 * without it the number is the text colour. With an `href` the whole slot is
 * a door.
 */
export type ReadoutTone = 'good' | 'blue' | 'teal' | 'danger' | 'great';

interface ReadoutProps {
  label: string;
  value: ReactNode;
  tone?: ReadoutTone;
  /** 0–100: draws the meter. null or undefined: no meter. */
  meter?: number | null;
  href?: string | null;
  /** The number's size in px (22 by default; a headline slot asks for more). */
  size?: number;
  className?: string;
  /** Extra data-* hooks for the slot (a test's handle, a door's name). */
  attrs?: Record<string, string>;
}

// The stat colours are tokens the dialect already has: blue is the media
// blue, teal the greens-in-regulation teal (its text twin doubles as a fill).
const TONE_VAR: Record<ReadoutTone, string> = {
  good: 'var(--mech-good)',
  blue: 'var(--mech-media)',
  teal: 'var(--mech-gir-text)',
  danger: 'var(--mech-danger)',
  great: 'var(--mech-great)',
};
const TONE_TEXT_VAR: Record<ReadoutTone, string> = {
  good: 'var(--mech-good-text)',
  blue: 'var(--mech-media-text)',
  teal: 'var(--mech-gir-text)',
  danger: 'var(--mech-danger-text)',
  great: 'var(--mech-great-text)',
};

export default function Readout({ label, value, tone, meter, href, size = 22, className = '', attrs }: ReadoutProps) {
  const pct = typeof meter === 'number' && Number.isFinite(meter) ? Math.min(100, Math.max(0, meter)) : null;
  const body = (
    <>
      <span
        className="ea-mech-readout block leading-none truncate"
        style={{ fontSize: size, color: tone ? TONE_TEXT_VAR[tone] : undefined }}
        data-readout-value=""
      >
        {value}
      </span>
      {pct !== null && (
        <span className="block h-[3px] rounded-full overflow-hidden" style={{ backgroundColor: 'var(--mech-progress-empty)' }} aria-hidden="true">
          <span className="block h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: tone ? TONE_VAR[tone] : 'var(--mech-accent-light)' }} />
        </span>
      )}
      {/* Tighter letter spacing than the micro label's own: "Scoring avg" must fit a third of a phone's width. */}
      <span className="ea-mech-micro block truncate !tracking-[0.04em]">{label}</span>
    </>
  );
  const classes = `ea-mech-recess rounded-xl px-3 py-2.5 min-w-0 flex flex-col gap-1.5 ${className}`;
  return href ? (
    <Link href={href} scroll={false} className={`${classes} ea-mech-btn`} data-readout={label} {...attrs}>{body}</Link>
  ) : (
    <div className={classes} data-readout={label} {...attrs}>{body}</div>
  );
}
