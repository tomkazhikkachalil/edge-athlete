'use client';

// Training's Calendar (Training tab redesign, Task D, Dec 15 2026): one month
// on a Monday-first grid with up to three dots under a date (a workout, an
// activity, a fitness test, a weigh-in), the selected day's entries under the
// grid, then "Earlier this month". A workout opens its Workout page; an
// activity its own page. The owner's "+" on a day logs a past workout on that
// date. The rules are pure (lib/training/calendar.ts); the server decides what
// this reader receives (calendar-server.ts).

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronRight as Open, Plus } from 'lucide-react';
import SetMediaThumb from '@/components/workouts/SetMediaThumb';
import { ACTIVITY_TYPE_DEFS, isActivityType } from '@/lib/activities/catalog';
import { formatDistance, type DistanceUnit } from '@/lib/activities/format';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { formatDuration, formatVolume } from '@/lib/workouts/summary';
import {
  WEEKDAY_HEADS, calendarDayKey, dayDots, dayEntries, dayHeading, defaultDay, entriesInMonth, entryDay, isFutureDay, monthGrid, monthHeading, monthWindow,
  otherEntries, shiftMonth, shortDay,
  type CalendarEntry, type CalendarKind, type CalendarMonth, type CalendarWorkout,
} from '@/lib/training/calendar';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

interface Answer {
  entries?: CalendarEntry[];
  hidden?: string;
}

/** What each dot is, in words (the legend, and each date's spoken label). */
const KIND: Record<CalendarKind, { one: string; colour: string }> = {
  workout: { one: 'Workout', colour: 'var(--gym-primary)' },
  activity: { one: 'Activity', colour: 'var(--mech-gold)' },
  test: { one: 'Fitness test', colour: 'var(--mech-text)' },
  weighin: { one: 'Weigh-in', colour: 'var(--mech-good-text)' },
};

interface TrainingCalendarProps {
  profileId: string;
  /** The athlete on their own tab: the "+" that logs a past workout. Never a guardian, never a visitor. */
  canLog: boolean;
  /** The athlete's first name, for the private line a visitor reads. */
  firstName: string | null;
  month: CalendarMonth;
  /** The day the address names; null = the default (today, or the month's latest day with an entry). */
  day: string | null;
  onMonth: (month: CalendarMonth) => void;
  onDay: (day: string) => void;
  onOpenWorkout: (sessionId: string) => void;
  onLogPast: (day: string) => void;
  reloadKey: number;
  unit: DistanceUnit;
}

export default function TrainingCalendar({ profileId, canLog, firstName, month, day, onMonth, onDay, onOpenWorkout, onLogPast, reloadKey, unit }: TrainingCalendarProps) {
  const [today] = useState(() => new Date());
  const window = useMemo(() => monthWindow(month), [month]);
  const url = `/api/profile/${profileId}/training/calendar?from=${encodeURIComponent(window.from)}&to=${encodeURIComponent(window.to)}&first=${window.firstDay}&last=${window.lastDay}`;
  const { load, retry } = useCardLoad<Answer>(url, reloadKey);
  const chosenUnit = useLiftUnit().unit;

  const entries = useMemo(() => (load.status === 'ready' ? entriesInMonth(load.data.entries ?? [], month) : []), [load, month]);
  const dots = useMemo(() => dayDots(entries), [entries]);
  const grid = useMemo(() => monthGrid(month), [month]);
  const selected = day ?? (load.status === 'ready' ? defaultDay(entries, month, today) : null);
  const onDayEntries = useMemo(() => dayEntries(entries, selected), [entries, selected]);
  const earlier = useMemo(() => otherEntries(entries, month, selected), [entries, month, selected]);
  const kindsShown = useMemo(() => (['workout', 'activity', 'test', 'weighin'] as const).filter(k => entries.some(e => e.kind === k)), [entries]);
  const isCurrent = month.year === today.getFullYear() && month.month === today.getMonth() + 1;

  if (load.status === 'ready' && load.data.hidden) {
    return (
      <TrainingCard data-training-private="workouts">
        <p className="text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>{firstName ?? 'This athlete'} keeps workouts private</p>
      </TrainingCard>
    );
  }

  const workoutLine = (w: CalendarWorkout) =>
    [w.seconds > 0 ? formatDuration(w.seconds) : null, `${w.sets} set${w.sets === 1 ? '' : 's'}`, w.volumeLbs > 0 ? formatVolume(w.volumeLbs, chosenUnit ?? 'lb') : null].filter(Boolean).join(' · ');

  const bestPill = (
    <span className="shrink-0 rounded-full px-2 py-0.5 text-xs font-bold" style={{ color: 'var(--mech-gold-text)', boxShadow: 'inset 0 0 0 1.5px var(--mech-gold)' }} data-calendar-best="">
      Best
    </span>
  );
  /** A finished workout still waiting for its answer: the athlete's own words, a guardian's "Not posted". */
  const unpostedTag = (id: string) => (
    <span className="ea-gym-tag shrink-0" {...(canLog ? { 'data-workout-finish-posting': id } : { 'data-workout-not-posted': id })}>
      {canLog ? 'Finish posting' : 'Not posted'}
    </span>
  );
  const dot = (kind: CalendarKind) => <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: KIND[kind].colour }} aria-hidden="true" />;

  /** One row: the selected day's other entries, and every "Earlier this month" entry. */
  const row = (e: CalendarEntry, withDate: boolean) => {
    const date = withDate ? <span className="w-12 shrink-0 text-xs" style={{ color: 'var(--mech-label)' }}>{shortDay(entryDay(e) ?? '')}</span> : null;
    const cls = 'ea-gym-line flex min-h-[48px] w-full items-center gap-3 py-2 text-left';
    if (e.kind === 'workout') {
      return (
        <button type="button" onClick={() => onOpenWorkout(e.id)} className={`${cls} ea-interactive`} data-calendar-row="workout" data-calendar-entry={e.id}>
          {date}
          {dot('workout')}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{e.title}</span>
            <span className="block truncate text-xs" style={{ color: 'var(--mech-label)' }}>{workoutLine(e)}</span>
            {/* Under the name, never beside it: beside it the name is cut to two letters on a phone. */}
            {e.unposted && <span className="mt-1 block">{unpostedTag(e.id)}</span>}
          </span>
          {e.best && bestPill}
          <Open className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />
        </button>
      );
    }
    if (e.kind === 'activity') {
      const label = isActivityType(e.type) ? ACTIVITY_TYPE_DEFS[e.type].label : 'Activity';
      const facts = [e.seconds > 0 ? formatDuration(e.seconds) : null, e.distanceM && e.distanceM > 0 ? formatDistance(e.distanceM, unit) : null].filter(Boolean).join(' · ');
      return (
        <Link href={`/activities/${e.id}`} className={`${cls} ea-interactive`} data-calendar-row="activity" data-calendar-entry={e.id} data-activity-item={e.id}>
          {date}
          {dot('activity')}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">{e.title || label}</span>
            <span className="block truncate text-xs" style={{ color: 'var(--mech-label)' }}>{[label, facts].filter(Boolean).join(' · ')}{e.credit && <span data-activity-credit=""> · {e.credit}</span>}</span>
          </span>
          <Open className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />
        </Link>
      );
    }
    return (
      <div className={cls} data-calendar-row={e.kind} data-calendar-entry={e.id}>
        {date}
        {dot(e.kind)}
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-semibold">{e.kind === 'test' ? e.label : 'Weigh-in'}</span>
          <span className="block truncate text-xs" style={{ color: 'var(--mech-label)' }}>{KIND[e.kind].one}</span>
        </span>
        <span className="ea-mech-readout shrink-0 text-sm">{e.display}</span>
      </div>
    );
  };

  const firstWorkout = onDayEntries.find((e): e is CalendarWorkout => e.kind === 'workout') ?? null;
  const restOfDay = onDayEntries.filter(e => e !== firstWorkout);

  return (
    <div className="mx-auto w-full max-w-[720px] space-y-3" data-training-calendar={`${month.year}-${String(month.month).padStart(2, '0')}`} data-calendar-state={load.status}>
      {/* Seven dates across a phone: the card gives its side padding to the grid (a date is 48 px tall and as wide
          as a seventh of the row allows — about 37 px at 375, where seven 44 px columns do not fit). */}
      <TrainingCard className="px-2">
        <div className="flex items-center justify-between gap-2 px-2">
          <button type="button" onClick={() => onMonth(shiftMonth(month, -1))} aria-label="Previous month" className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" data-calendar-prev="">
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
          </button>
          <h3 className="min-w-0 truncate text-lg font-bold" aria-live="polite" data-calendar-month="">{monthHeading(month)}</h3>
          <button type="button" onClick={() => onMonth(shiftMonth(month, 1))} disabled={isCurrent} aria-label="Next month" className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full disabled:opacity-40" data-calendar-next="">
            <ChevronRight className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-7 gap-0.5 sm:gap-1" role="group" aria-label={monthHeading(month)}>
          {WEEKDAY_HEADS.map((d, i) => (
            <span key={i} className="ea-mech-micro text-center" aria-hidden="true">{d.short}</span>
          ))}
          {grid.flat().map(cell => {
            if (!cell.inMonth) return <span key={cell.key} className="h-12" aria-hidden="true" />;
            const kinds = dots.get(cell.key) ?? [];
            const isToday = cell.key === calendarDayKey(today);
            const said = `${dayHeading(cell.key, new Date(0))}${kinds.length ? `: ${kinds.map(k => KIND[k].one).join(', ')}` : ''}${isToday ? ' (today)' : ''}`;
            return (
              <button
                key={cell.key}
                type="button"
                onClick={() => onDay(cell.key)}
                aria-pressed={cell.key === selected}
                aria-label={said}
                className="ea-gym-key flex h-12 min-w-0 flex-col items-center justify-center gap-1 rounded-xl px-0 text-sm font-semibold"
                style={isToday && cell.key !== selected ? { boxShadow: 'inset 0 0 0 2px var(--mech-gold)' } : undefined}
                data-calendar-day={cell.key}
                data-calendar-today={isToday ? '' : undefined}
              >
                <span>{cell.day}</span>
                <span className="flex h-2 items-center gap-0.5" data-calendar-dots={kinds.join(' ')}>
                  {kinds.map(k => (
                    <span key={k} className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: cell.key === selected ? 'currentColor' : KIND[k].colour }} data-calendar-dot={k} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        {/* The dots, named: colour is never the only word. Only the kinds this month holds. */}
        {kindsShown.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-2 text-xs" style={{ color: 'var(--mech-label)' }} data-calendar-legend="">
            {kindsShown.map(k => (
              <li key={k} className="inline-flex items-center gap-1.5">{dot(k)}{KIND[k].one}</li>
            ))}
          </ul>
        )}
      </TrainingCard>

      {load.status === 'loading' && <TrainingCardSkeleton rows={2} tall />}
      {load.status === 'error' && <TrainingCardError what="The calendar" onRetry={retry} />}

      {load.status === 'ready' && selected && (
        <TrainingCard
          heading={dayHeading(selected, today)}
          trailing={
            canLog && !isFutureDay(selected, today) ? (
              <button type="button" onClick={() => onLogPast(selected)} aria-label={`Log a past workout on ${dayHeading(selected, new Date(0))}`} className="ea-gym-key -my-3 inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" data-training-log-past={selected}>
                <Plus className="h-5 w-5" aria-hidden="true" />
              </button>
            ) : undefined
          }
          data-calendar-selected={selected}
        >
          {onDayEntries.length === 0 && (
            <p className="text-sm" style={{ color: 'var(--mech-label)' }} data-calendar-empty="day">Nothing recorded on this day</p>
          )}
          {firstWorkout && (
            <button type="button" onClick={() => onOpenWorkout(firstWorkout.id)} className="ea-gym-well ea-interactive flex w-full items-center gap-3 rounded-xl p-3 text-left" data-calendar-workout={firstWorkout.id}>
              {firstWorkout.clip && (
                <span className="relative block h-16 w-16 shrink-0 overflow-hidden rounded-lg" style={{ backgroundColor: 'var(--mech-recess)' }} data-calendar-clip="">
                  <SetMediaThumb url={firstWorkout.clip.url} type={firstWorkout.clip.type} thumbnailUrl={firstWorkout.clip.thumbnailUrl} size={128} className="absolute inset-0 h-full w-full object-cover" />
                </span>
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-base font-bold">{firstWorkout.title}</span>
                <span className="mt-0.5 block truncate text-sm" style={{ color: 'var(--mech-label)' }} data-calendar-workout-line="">{workoutLine(firstWorkout)}</span>
                {firstWorkout.unposted && <span className="mt-1 block">{unpostedTag(firstWorkout.id)}</span>}
              </span>
              {firstWorkout.best && bestPill}
              <Open className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />
            </button>
          )}
          {restOfDay.length > 0 && (
            <ul className={firstWorkout ? 'mt-1' : ''}>
              {restOfDay.map(e => <li key={`${e.kind}:${e.id}`}>{row(e, false)}</li>)}
            </ul>
          )}
        </TrainingCard>
      )}

      {load.status === 'ready' && earlier.length > 0 && (
        <TrainingCard heading={isCurrent ? 'Earlier this month' : 'Also this month'} data-calendar-earlier={earlier.length}>
          <ul>
            {earlier.map(e => <li key={`${e.kind}:${e.id}`}>{row(e, true)}</li>)}
          </ul>
        </TrainingCard>
      )}

      {load.status === 'ready' && entries.length === 0 && !selected && (
        <TrainingCard data-calendar-empty="month">
          <p className="text-sm" style={{ color: 'var(--mech-label)' }}>Nothing recorded in {monthHeading(month)}</p>
        </TrainingCard>
      )}
    </div>
  );
}
