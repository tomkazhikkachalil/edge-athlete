'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { sanitizeLiftUnit, type LiftUnit } from '@/lib/workouts/weight-unit';
import { createSerialQueue } from '@/lib/serial-queue';

/**
 * The lifting unit — lb or kg for every lifted weight on screen — as ONE live
 * value (340, Dec 10 2026), the shape of useUnitSystem. The truth arrives on
 * `useAuth().profile.lift_unit` (the ACCOUNT's own row, adopted by
 * UnitSystemApplier on every profile load and mirrored into the device cache,
 * `ea.training.liftUnit`). A change in Training settings applies at once on
 * this device and persists through PATCH /api/settings/units, one save at a
 * time.
 *
 * `null` = not chosen: the caller falls back to the unit the lifts were
 * logged in, which is what the app did before there was a choice.
 */
const KEY = 'ea.training.liftUnit';
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };
const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

export function readLiftUnitPreference(): LiftUnit | null {
  try {
    return sanitizeLiftUnit(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}
const getServerSnapshot = (): LiftUnit | null => null;

function applyLocally(unit: LiftUnit): void {
  try {
    localStorage.setItem(KEY, unit);
  } catch {
    // private mode / blocked storage: the choice lasts until the next profile load
  }
  emit();
}

/** The account's stored value seeds the device, and only when the SERVER value changes (useUnitSystem's rule). */
let lastAdopted: LiftUnit | null | undefined;
export function adoptAccountLiftUnit(raw: unknown): void {
  const unit = sanitizeLiftUnit(raw);
  if (unit === lastAdopted) return;
  lastAdopted = unit;
  if (!unit || unit === readLiftUnitPreference()) return;
  applyLocally(unit);
}

const enqueueSave = createSerialQueue();

function persistLiftUnit(unit: LiftUnit): Promise<boolean> {
  lastAdopted = unit;
  return enqueueSave(async () => {
    try {
      const res = await fetch('/api/settings/units', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ liftUnit: unit }),
      });
      if (res.ok) {
        // The account took it. What the server derives from the unit (the weight step, moved to the new unit) is
        // read again by whoever shows it (useLiftUnitSaves).
        saves += 1;
        emit();
      }
      return res.ok;
    } catch {
      return false;
    }
  });
}

/** How many times the ACCOUNT has taken a new lifting unit in this tab: a value to re-read on (the weight step). */
let saves = 0;
const readSaves = () => saves;
const serverSaves = () => 0;
export function useLiftUnitSaves(): number {
  return useSyncExternalStore(subscribe, readSaves, serverSaves);
}

export interface UseLiftUnitResult {
  /** The reader's choice; null when they have not made one. */
  unit: LiftUnit | null;
  /** Choose: this device at once, the account in the background. Resolves true when the account took it. */
  setUnit: (unit: LiftUnit) => Promise<boolean>;
}

export function useLiftUnit(): UseLiftUnitResult {
  const unit = useSyncExternalStore(subscribe, readLiftUnitPreference, getServerSnapshot);
  const setUnit = useCallback((next: LiftUnit) => {
    applyLocally(next);
    return persistLiftUnit(next);
  }, []);
  return { unit, setUnit };
}
