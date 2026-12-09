'use client';

import type { ReactNode } from 'react';

/**
 * The gym workout's gold switch (Tom's redesign spec, Dec 8 2026): a 60 x 34
 * track, a 26 px knob that slides across in 0.25 s. A real `role="switch"`
 * button whose tap target is at least 44 px; the look is `.ea-gym-switch` in
 * globals.css. The state is never the colour alone: the knob moves, and the
 * caller shows the state in words beside or under it (`children`).
 */
interface GoldSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** The switch's accessible name. */
  label: string;
  disabled?: boolean;
  /** Words under the track (e.g. "To feed" / "Only you"). */
  children?: ReactNode;
  className?: string;
  /** Test hooks and the like. */
  hooks?: Record<`data-${string}`, string | undefined>;
}

export default function GoldSwitch({ checked, onChange, label, disabled = false, children, className = '', hooks }: GoldSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`inline-flex min-h-[44px] flex-col items-center justify-center gap-1 disabled:opacity-50 ${className}`}
      {...hooks}
    >
      <span className="ea-gym-switch" aria-hidden="true"><span /></span>
      {children}
    </button>
  );
}
