'use client';

// One entry of Training's Calendar as a row: the selected day's other entries,
// "Earlier this month", and everything before the month (EarlierWorkouts).
// A workout opens its Workout page; an activity its own page; a test and a
// weigh-in say their value. (Moved out of TrainingCalendar Dec 17 2026, so the
// two lists cannot drift apart.)

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { ACTIVITY_TYPE_DEFS, isActivityType } from '@/lib/activities/catalog';
import { formatDistance, type DistanceUnit } from '@/lib/activities/format';
import { entryDay, shortDay, type CalendarEntry, type CalendarKind, type CalendarWorkout } from '@/lib/training/calendar';
import { formatDuration, formatVolume } from '@/lib/workouts/summary';

/** What each dot is, in words (the legend, and each date's spoken label). */
export const KIND: Record<CalendarKind, { one: string; colour: string }> = {
  workout: { one: 'Workout', colour: 'var(--gym-primary)' },
  activity: { one: 'Activity', colour: 'var(--mech-gold)' },
  test: { one: 'Fitness test', colour: 'var(--mech-text)' },
  weighin: { one: 'Weigh-in', colour: 'var(--mech-good-text)' },
};

export function KindDot({ kind }: { kind: CalendarKind }) {
  return <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: KIND[kind].colour }} aria-hidden="true" />;
}

/** "1h 4m · 20 sets · 6,370 lbs" — in the reader's lifting unit. */
export function workoutLine(w: CalendarWorkout, liftUnit: 'lb' | 'kg'): string {
  return [w.seconds > 0 ? formatDuration(w.seconds) : null, `${w.sets} set${w.sets === 1 ? '' : 's'}`, w.volumeLbs > 0 ? formatVolume(w.volumeLbs, liftUnit) : null].filter(Boolean).join(' · ');
}

export function BestPill() {
  return (
    <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold" style={{ color: 'var(--mech-gold-text)', boxShadow: 'inset 0 0 0 1.5px var(--mech-gold)' }} data-calendar-best="">
      Best
    </span>
  );
}

/** A finished workout still waiting for its answer: the athlete's own words, a guardian's "Not posted". */
export function UnpostedTag({ id, canLog }: { id: string; canLog: boolean }) {
  return (
    <span className="ea-gym-tag shrink-0" {...(canLog ? { 'data-workout-finish-posting': id } : { 'data-workout-not-posted': id })}>
      {canLog ? 'Finish posting' : 'Not posted'}
    </span>
  );
}

export interface CalendarRowProps {
  entry: CalendarEntry;
  withDate: boolean;
  /** The athlete on their own tab. */
  canLog: boolean;
  liftUnit: 'lb' | 'kg';
  unit: DistanceUnit;
  onOpenWorkout: (sessionId: string) => void;
}

export default function CalendarRow({ entry: e, withDate, canLog, liftUnit, unit, onOpenWorkout }: CalendarRowProps) {
  const date = withDate ? <span className="w-12 shrink-0 text-xs" style={{ color: 'var(--mech-label)' }}>{shortDay(entryDay(e) ?? '')}</span> : null;
  const cls = 'ea-gym-line flex min-h-[48px] w-full items-center gap-3 py-2 text-left';
  const open = <ChevronRight className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />;
  if (e.kind === 'workout') {
    return (
      <button type="button" onClick={() => onOpenWorkout(e.id)} className={`${cls} ea-interactive`} data-calendar-row="workout" data-calendar-entry={e.id}>
        {date}
        <KindDot kind="workout" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{e.title}</span>
          <span className="block truncate text-xs" style={{ color: 'var(--mech-label)' }}>{workoutLine(e, liftUnit)}</span>
          {/* Under the name, never beside it: beside it the name is cut to two letters on a phone. */}
          {e.unposted && <span className="mt-1 block"><UnpostedTag id={e.id} canLog={canLog} /></span>}
        </span>
        {e.best && <BestPill />}
        {open}
      </button>
    );
  }
  if (e.kind === 'activity') {
    const label = isActivityType(e.type) ? ACTIVITY_TYPE_DEFS[e.type].label : 'Activity';
    const facts = [e.seconds > 0 ? formatDuration(e.seconds) : null, e.distanceM && e.distanceM > 0 ? formatDistance(e.distanceM, unit) : null].filter(Boolean).join(' · ');
    return (
      <Link href={`/activities/${e.id}`} className={`${cls} ea-interactive`} data-calendar-row="activity" data-calendar-entry={e.id} data-activity-item={e.id}>
        {date}
        <KindDot kind="activity" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{e.title || label}</span>
          <span className="block truncate text-xs" style={{ color: 'var(--mech-label)' }}>{[label, facts].filter(Boolean).join(' · ')}{e.credit && <span data-activity-credit=""> · {e.credit}</span>}</span>
        </span>
        {open}
      </Link>
    );
  }
  return (
    <div className={cls} data-calendar-row={e.kind} data-calendar-entry={e.id}>
      {date}
      <KindDot kind={e.kind} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{e.kind === 'test' ? e.label : 'Weigh-in'}</span>
        <span className="block truncate text-xs" style={{ color: 'var(--mech-label)' }}>{KIND[e.kind].one}</span>
      </span>
      <span className="ea-mech-readout shrink-0 text-sm">{e.display}</span>
    </div>
  );
}
