'use client';

// "Before December 2026" — every workout and activity that started before the
// month the Calendar shows, newest first, under its month's name, twenty at a
// time (Dec 17 2026). The month grid shows one month and said nothing about the
// others: an athlete's older workouts were there, and nobody could tell. The
// rows come from the History route (its gate, its privacy switch, its visitor
// rules); nothing earlier = no card.

import { useMemo, useState } from 'react';
import type { DistanceUnit } from '@/lib/activities/format';
import type { ActivityView } from '@/lib/activities/visibility';
import type { CalendarEntry } from '@/lib/training/calendar';
import { calendarEntryOf } from '@/lib/training/calendar-entry';
import { groupByMonth } from '@/lib/training/history';
import type { ServerWorkoutSession } from '@/lib/workouts/serialize';
import CalendarRow from './CalendarRow';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

type Item =
  | { kind: 'workout'; id: string; startedAt: string; session: ServerWorkoutSession }
  | { kind: 'activity'; id: string; startedAt: string; activity: ActivityView };
interface Answer {
  items?: Item[];
  next?: string | null;
  isOwner?: boolean;
}
interface Row {
  startedAt: string;
  entry: CalendarEntry;
}

const rowsOf = (body: Answer): Row[] => (body.items ?? []).map(item => ({ startedAt: item.startedAt, entry: calendarEntryOf(item, body.isOwner === true) }));

interface EarlierWorkoutsProps {
  profileId: string;
  /** The shown month's first midnight in the reader's time zone (ISO). The host keys this component by it. */
  before: string;
  /** "December 2026" */
  monthName: string;
  canLog: boolean;
  liftUnit: 'lb' | 'kg';
  unit: DistanceUnit;
  onOpenWorkout: (sessionId: string) => void;
}

export default function EarlierWorkouts({ profileId, before, monthName, canLog, liftUnit, unit, onOpenWorkout }: EarlierWorkoutsProps) {
  const url = `/api/profile/${profileId}/training/history?kind=all&before=${encodeURIComponent(before)}`;
  const { load, retry } = useCardLoad<Answer>(url);
  // The pages after the first. The host keys this component by profile, month and reload, so they never outlive their list.
  const [later, setLater] = useState<{ rows: Row[]; next: string | null } | null>(null);
  const [more, setMore] = useState<'idle' | 'loading' | 'failed'>('idle');
  const firstRows = useMemo(() => (load.status === 'ready' ? rowsOf(load.data) : []), [load]);

  if (load.status === 'loading') return <TrainingCardSkeleton rows={3} />;
  if (load.status === 'error') return <TrainingCardError what="Earlier workouts" onRetry={retry} />;
  if (firstRows.length === 0) return null;

  const rows = later ? [...firstRows, ...later.rows] : firstRows;
  const next = later ? later.next : load.data.next ?? null;
  const loadMore = async () => {
    if (!next || more === 'loading') return;
    setMore('loading');
    try {
      const res = await fetch(`${url}&cursor=${encodeURIComponent(next)}`, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as Answer;
      setLater(old => ({ rows: [...(old?.rows ?? []), ...rowsOf(body)], next: body.next ?? null }));
      setMore('idle');
    } catch {
      setMore('failed');
    }
  };

  return (
    <TrainingCard heading={`Before ${monthName}`} data-calendar-before={rows.length}>
      {groupByMonth(rows).map((month, i) => (
        <section key={month.key} className={i > 0 ? 'mt-4' : ''} data-calendar-before-month={month.key}>
          <h4 className="text-sm font-bold">{month.label}</h4>
          <ul>
            {month.items.map(({ entry }) => (
              <li key={`${entry.kind}:${entry.id}`}>
                <CalendarRow entry={entry} withDate canLog={canLog} liftUnit={liftUnit} unit={unit} onOpenWorkout={onOpenWorkout} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      {more === 'failed' && <p className="mt-3 text-sm" role="alert">More workouts could not be loaded.</p>}
      {next && (
        <button
          type="button"
          onClick={() => void loadMore()}
          disabled={more === 'loading'}
          className="ea-gym-key mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-full px-4 text-sm font-semibold disabled:opacity-50"
          data-calendar-before-more=""
        >
          {more === 'loading' ? 'Loading…' : more === 'failed' ? 'Try again' : 'Load more'}
        </button>
      )}
    </TrainingCard>
  );
}
