// Family console, "Hand over the keys": the cooling-off dial. Pure.

import { TRANSFER_COOLING_OFF_DAYS } from '../config/minors-config';

const DAY_MS = 86_400_000;

export interface HandoverDial {
  segments: number;
  /** Segments still to run (lit), 0..segments. */
  remaining: number;
  /** Whole days left, rounded up; 0 once the period has ended. */
  daysLeft: number;
}

export function handoverDial(endsAtIso: string | null | undefined, now: Date = new Date()): HandoverDial {
  const segments = TRANSFER_COOLING_OFF_DAYS;
  const end = endsAtIso ? new Date(endsAtIso).getTime() : NaN;
  if (!Number.isFinite(end)) return { segments, remaining: segments, daysLeft: segments };
  const msLeft = end - now.getTime();
  if (msLeft <= 0) return { segments, remaining: 0, daysLeft: 0 };
  const daysLeft = Math.min(segments, Math.ceil(msLeft / DAY_MS));
  return { segments, remaining: daysLeft, daysLeft };
}

export function daysLeftLabel(daysLeft: number): string {
  if (daysLeft <= 0) return 'Any moment now';
  return `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`;
}
