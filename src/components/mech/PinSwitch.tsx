'use client';

/**
 * The pin switch (after-the-round spec, Dec 10 2026 — A14): the sport
 * picker's favourite switch (a 30 × 18 recessed track, a knob that turns
 * gold when on) used as a pin. It only reports the tap; the caller owns the
 * write. A 44 px target around the small track. Sport-agnostic. Inside
 * `.ea-mech`.
 *
 * Any `data-*` attribute passed to it lands on the button (the hook the old
 * pin button carried, e.g. `data-sport-pin`).
 */
interface PinSwitchProps {
  on: boolean;
  onToggle: () => void;
  /** The button's accessible name, e.g. "Pin Golf" / "Unpin Golf". */
  label: string;
  disabled?: boolean;
  className?: string;
  [hook: `data-${string}`]: string | undefined;
}

export default function PinSwitch({ on, onToggle, label, disabled = false, className = '', ...hooks }: PinSwitchProps) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={on}
      aria-label={label}
      className={`inline-flex items-center justify-center w-11 h-11 shrink-0 rounded-[14px] disabled:opacity-50 ${className}`}
      {...hooks}
    >
      <span className="ea-mech-fav-track" aria-hidden="true">
        <span className="ea-mech-fav-knob" />
      </span>
    </button>
  );
}
