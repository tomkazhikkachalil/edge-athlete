'use client';

// Training → Progress (Training tab redesign, Task B, Dec 15 2026): the picker
// row (Muscles, the athlete's lifts by how often they are trained, Body), one
// lift's card, the fitness tests as tiles, and Records — every personal best
// on one grid. The muscle map and the body are handed in by the tab (Tasks C
// and F redraw them); this file owns the lifts and the records.

import { useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, Lock, Plus } from 'lucide-react';
import SetMediaThumb from '@/components/workouts/SetMediaThumb';
import { useAuth } from '@/lib/auth';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { parseDateLocal } from '@/lib/formatters';
import { formatPr, type PrKind } from '@/lib/workouts/prs';
import type { ExerciseSummary } from '@/lib/workouts/exercise-list';
import type { LiftClip } from '@/lib/training/clips';
import type { WeighIn } from '@/lib/training/body';
import type { TrainingPin } from '@/lib/training/pins';
import type { ProgressShow } from '@/lib/training/views';
import { filterRecords, orderLifts, RECORDS_FILTERS, type ProgressRange, type RecordsFilter } from '@/lib/training/progress';
import { computeMetricStats, formatEntryValue, type BodyMetricEntry } from './metric-stats';
import LiftCard from './LiftCard';
import TestedMaxForm from './TestedMaxForm';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

type Lift = Omit<ExerciseSummary, 'lastAt' | 'sessions'> & { lastAt: string | null; sessions: number | null };
interface ListAnswer {
  exercises?: Lift[];
  unit?: 'lb' | 'kg';
  hidden?: boolean;
}

/** What a Records card leads with, in the order the grid lists the lifts: weights, then reps, then holds. */
const KIND_ORDER: readonly PrKind[] = ['heaviest', 'reps', 'duration', 'e1rm', 'volume'];
const shortDay = (at: string) => (/^\d{4}-\d{2}-\d{2}$/.test(at) ? parseDateLocal(at) : new Date(at)).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

interface ProgressViewProps {
  profileId: string;
  /** The athlete on their own page: the muscle map's key is theirs alone. */
  owner: boolean;
  /** The athlete's first name, for a private line written for the reader. */
  firstName: string | null;
  show: ProgressShow | null;
  lift: string | null;
  range: ProgressRange;
  filter: RecordsFilter;
  onShow: (show: ProgressShow | null) => void;
  onLift: (ref: string) => void;
  onRange: (range: ProgressRange) => void;
  onFilter: (filter: RecordsFilter) => void;
  onOpenSession: (sessionId: string) => void;
  /** A test's own window (its history, its chart). */
  onOpenTest: (metricKey: string) => void;
  /** Every test entry by metric key (never a lift: those are the exercises'). */
  tests: Record<string, BodyMetricEntry[]>;
  reloadKey: number;
  onBestsChanged: () => void;
  pins?: readonly TrainingPin[];
  onTogglePin?: (pin: TrainingPin) => void;
  /** A tested-max form holds something typed and not saved (the tab asks before leaving it). */
  onDirtyChange?: (dirty: boolean) => void;
  /** The muscle map and the body view, drawn by the tab. */
  muscles: ReactNode;
  body: ReactNode;
  /** The goals card (the athlete's side only), drawn by the tab under the lift. */
  goals?: ReactNode;
  /** The athlete's weigh-ins, when "Show weight on lift charts" is on: the lift's chart draws them dashed. */
  bodyWeight?: readonly WeighIn[];
  /** The athlete's own key to record a fitness test. */
  onAddTest?: () => void;
}

export default function ProgressView({ profileId, owner, firstName, show, lift, range, filter, onShow, onLift, onRange, onFilter, onOpenSession, onOpenTest, tests, reloadKey, onBestsChanged, pins, onTogglePin, onDirtyChange, muscles, body, goals, bodyWeight, onAddTest }: ProgressViewProps) {
  const { user } = useAuth();
  const isSelf = user?.id === profileId;
  const [mine, setMine] = useState(0);
  const { load, retry } = useCardLoad<ListAnswer>(`/api/profile/${profileId}/training/bests`, reloadKey + mine);
  const { unit: chosenUnit } = useLiftUnit();
  const [addingMax, setAddingMax] = useState(false);

  const ready = load.status === 'ready' ? load.data : null;
  const hidden = ready?.hidden === true;
  const unit = chosenUnit ?? ready?.unit ?? 'lb';
  const lifts = useMemo(() => orderLifts(ready?.exercises ?? []), [ready]);
  // The plain Progress opens the most trained lift; an address names any lift, listed or not.
  const openRef = show === null ? lift ?? lifts[0]?.ref ?? null : null;

  // The fitness tests: one tile each, the latest value.
  const testTiles = useMemo(
    () =>
      Object.keys(tests)
        .map(key => ({ key, stats: computeMetricStats(key, tests[key]) }))
        .filter((t): t is { key: string; stats: NonNullable<ReturnType<typeof computeMetricStats>> } => t.stats !== null && t.stats.metric.lower_is_better !== null)
        .sort((a, b) => Date.parse(b.stats.latest.recorded_at) - Date.parse(a.stats.latest.recorded_at)),
    [tests]
  );

  // A best for a lift never logged here: the athlete's own entry (on Records, and here while there is no lift).
  const addAny =
    isSelf && ready && !hidden ? (
      addingMax ? (
        <TestedMaxForm
          defaultUnit={unit}
          onDirtyChange={dirty => onDirtyChange?.(dirty)}
          onCancel={() => {
            onDirtyChange?.(false);
            setAddingMax(false);
          }}
          onSaved={ref => {
            onDirtyChange?.(false);
            setAddingMax(false);
            setMine(n => n + 1);
            onBestsChanged();
            onLift(ref);
          }}
        />
      ) : (
        <button type="button" onClick={() => setAddingMax(true)} className="ea-gym-key inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-sm font-semibold" data-tested-max-add-any="">
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add a tested max
        </button>
      )
    ) : null;

  const picker = (
    <div
      className="-mx-3 flex gap-2 overflow-x-auto px-3 pb-1 [scrollbar-width:none] sm:-mx-4 sm:px-4 lg:mx-0 lg:px-0 [&::-webkit-scrollbar]:hidden"
      role="group"
      aria-label="Progress"
      data-training-progress={show ?? (openRef ? `lift:${openRef}` : 'lifts')}
    >
      {owner && (
        <button type="button" aria-pressed={show === 'muscles'} onClick={() => onShow('muscles')} className="ea-gym-key min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold" data-training-progress-part="muscles">
          Muscles
        </button>
      )}
      {lifts.map(l => (
        <button key={l.ref} type="button" aria-pressed={show === null && openRef === l.ref} onClick={() => onLift(l.ref)} className="ea-gym-key min-h-[44px] shrink-0 whitespace-nowrap rounded-full px-4 text-sm font-semibold" data-progress-lift={l.ref}>
          {l.name}
        </button>
      ))}
      <button type="button" aria-pressed={show === 'body'} onClick={() => onShow('body')} className="ea-gym-key min-h-[44px] shrink-0 rounded-full px-4 text-sm font-semibold" data-training-progress-part="body">
        Body
      </button>
    </div>
  );

  if (show === 'records') {
    return (
      <Records
        profileId={profileId}
        lifts={lifts}
        hidden={hidden}
        loading={load.status === 'loading'}
        failed={load.status === 'error'}
        retry={retry}
        unit={unit}
        tests={testTiles}
        filter={filter}
        onFilter={onFilter}
        onBack={() => onShow(null)}
        onLift={onLift}
        onOpenTest={onOpenTest}
        reloadKey={reloadKey + mine}
        firstName={firstName}
        footer={addAny}
      />
    );
  }

  return (
    <div className="space-y-3">
      {picker}

      {show === 'muscles' && (
        <>
          {/* The muscle map is private to the athlete: said while it is open (a lock AND the words). */}
          <p className="inline-flex items-center gap-1 text-xs font-semibold" style={{ color: 'var(--mech-label)' }} data-training-only-you="">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Only you
          </p>
          {muscles}
        </>
      )}

      {show === 'body' && body}

      {show === null && (
        <>
          {load.status === 'loading' && <TrainingCardSkeleton rows={2} tall />}
          {load.status === 'error' && <TrainingCardError what="Your lifts" onRetry={retry} />}
          {ready && hidden && (
            <TrainingCard data-training-private="records">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <Lock className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-label)' }} aria-hidden="true" />
                {firstName ?? 'This athlete'} keeps personal bests private
              </p>
            </TrainingCard>
          )}
          {ready && !hidden && openRef && (
            <LiftCard
              key={openRef}
              profileId={profileId}
              exerciseRef={openRef}
              fallbackName={lifts.find(l => l.ref === openRef)?.name}
              range={range}
              onRange={onRange}
              reloadKey={reloadKey}
              onChanged={() => {
                setMine(n => n + 1);
                onBestsChanged();
              }}
              pins={pins}
              onTogglePin={onTogglePin}
              onOpenSession={onOpenSession}
              onDirtyChange={onDirtyChange}
              bodyWeight={bodyWeight}
            />
          )}
          {ready && !hidden && !openRef && (
            <TrainingCard data-training-exercises-empty="none">
              <p className="text-sm font-semibold">No lifts yet</p>
              <p className="mt-1 text-sm" style={{ color: 'var(--mech-label)' }}>
                {isSelf ? 'Every exercise in a workout gets its line here: its bests, its chart and its sessions.' : 'No lift has been logged here.'}
              </p>
            </TrainingCard>
          )}

          {!openRef && addAny}

          {/* ── Goals: the athlete's side only (drawn by the tab) ── */}
          {goals}

          {/* ── Fitness tests: one tile per test, its latest value; "All records" is the grid ── */}
          {(testTiles.length > 0 || (ready && !hidden && lifts.length > 0)) && (
            <TrainingCard
              heading="Fitness tests"
              trailing={
                <button type="button" onClick={() => onShow('records')} className="ea-interactive -my-3 inline-flex min-h-[44px] items-center gap-0.5 rounded-lg text-sm font-semibold" style={{ color: 'var(--mech-accent-light, var(--gym-primary))' }} data-training-all-records="">
                  All records
                  <ChevronRight className="h-4 w-4" aria-hidden="true" />
                </button>
              }
              data-training-tests={testTiles.length}
            >
              {testTiles.length === 0 ? (
                <p className="text-sm" style={{ color: 'var(--mech-label)' }}>
                  No test recorded yet.
                </p>
              ) : (
                <ul className="grid grid-cols-3 gap-2">
                  {testTiles.map(t => (
                    <li key={t.key} className="min-w-0">
                      <button type="button" onClick={() => onOpenTest(t.key)} className="ea-gym-well ea-interactive flex h-full min-h-[64px] w-full flex-col items-start rounded-xl px-2 py-2 text-left" data-training-test={t.key}>
                        <span className="ea-mech-readout block max-w-full whitespace-nowrap text-xs leading-tight">{formatEntryValue(t.stats.latest)}</span>
                        <span className="mt-0.5 block max-w-full text-xs leading-tight" style={{ color: 'var(--mech-label)' }}>
                          {t.stats.metric.label}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {onAddTest && (
                <button type="button" onClick={onAddTest} className="ea-gym-key mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold" data-training-test-add="">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add a test
                </button>
              )}
            </TrainingCard>
          )}
        </>
      )}
    </div>
  );
}

interface RecordsProps {
  profileId: string;
  lifts: Lift[];
  hidden: boolean;
  loading: boolean;
  failed: boolean;
  retry: () => void;
  unit: 'lb' | 'kg';
  tests: Array<{ key: string; stats: NonNullable<ReturnType<typeof computeMetricStats>> }>;
  filter: RecordsFilter;
  onFilter: (filter: RecordsFilter) => void;
  onBack: () => void;
  onLift: (ref: string) => void;
  onOpenTest: (metricKey: string) => void;
  reloadKey: number;
  firstName: string | null;
  /** The athlete's own "Add a tested max" (absent for anyone else). */
  footer: ReactNode;
}

/** Records: every personal best on a three-column grid — a lift's headline best, a test's best value. */
function Records({ profileId, lifts, hidden, loading, failed, retry, unit, tests, filter, onFilter, onBack, onLift, onOpenTest, reloadKey, firstName, footer }: RecordsProps) {
  // One clip per lift per workout: a card shows the clip of the workout its best was set in.
  const clips = useCardLoad<{ clips?: LiftClip[] }>(`/api/profile/${profileId}/training/clips?by=lift`, reloadKey);
  const clipOf = useMemo(() => {
    const map = new Map<string, LiftClip>();
    if (clips.load.status === 'ready') for (const c of clips.load.data.clips ?? []) map.set(`${c.sessionId}:${c.ref}`, c);
    return map;
  }, [clips.load]);

  const all = useMemo(() => {
    const liftCards = [...lifts]
      .filter(l => l.headline !== null)
      .sort((a, b) => KIND_ORDER.indexOf(a.headline!.kind) - KIND_ORDER.indexOf(b.headline!.kind) || b.headline!.value - a.headline!.value)
      .map(l => ({ kind: 'lift' as const, id: l.ref, name: l.name, value: formatPr(l.headline!.kind, l.headline!.value, unit), at: l.bestAt, clip: l.bestSession ? clipOf.get(`${l.bestSession}:${l.ref}`) ?? null : null }));
    const testCards = tests
      .filter(t => t.stats.best !== null)
      .map(t => ({ kind: 'test' as const, id: t.key, name: t.stats.metric.label, value: formatEntryValue(t.stats.best!), at: t.stats.best!.recorded_at as string | null, clip: null }));
    return [...liftCards, ...testCards];
  }, [lifts, tests, unit, clipOf]);
  const shown = useMemo(() => filterRecords(all, filter, new Date()), [all, filter]);

  return (
    <div className="space-y-3" data-training-records={loading ? 'loading' : shown.length}>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onBack} aria-label="Back to Progress" className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" data-records-back="">
          <ChevronLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <h3 className="min-w-0 flex-1 truncate text-lg font-bold">Records</h3>
        {!loading && !failed && (
          <span className="shrink-0 text-sm" style={{ color: 'var(--mech-label)' }} data-records-count={all.length}>
            {all.length} best{all.length !== 1 ? 's' : ''}
          </span>
        )}
      </div>

      <div className="ea-gym-well flex h-[52px] gap-1 rounded-full p-1" role="group" aria-label="Show" data-records-filter={filter}>
        {RECORDS_FILTERS.map(f => (
          <button key={f.id} type="button" aria-pressed={filter === f.id} onClick={() => onFilter(f.id)} className={`ea-gym-seg min-w-0 rounded-full px-1 text-xs font-bold whitespace-nowrap ${f.id === 'month' ? 'flex-[1.5]' : 'flex-1'}`} data-records-filter-key={f.id}>
            {f.label}
          </button>
        ))}
      </div>

      {loading && <TrainingCardSkeleton rows={2} tall />}
      {failed && <TrainingCardError what="Records" onRetry={retry} />}
      {!loading && !failed && hidden && tests.length === 0 && (
        <TrainingCard data-training-private="records">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Lock className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-label)' }} aria-hidden="true" />
            {firstName ?? 'This athlete'} keeps personal bests private
          </p>
        </TrainingCard>
      )}
      {!loading && !failed && !(hidden && tests.length === 0) && shown.length === 0 && (
        <TrainingCard data-records-empty="">
          <p className="text-sm" style={{ color: 'var(--mech-label)' }}>
            {filter === 'month' ? 'No best set this month.' : filter === 'tests' ? 'No test recorded.' : filter === 'lifts' ? 'No lift logged.' : 'No personal best yet.'}
          </p>
        </TrainingCard>
      )}

      {shown.length > 0 && (
        // Three columns on a phone (the design); more on a wide screen, where three made a clip 380 px wide.
        <ul className="grid grid-cols-3 items-start gap-2 sm:grid-cols-4 lg:grid-cols-6">
          {shown.map(r => (
            <li key={`${r.kind}:${r.id}`} className="min-w-0">
              <button
                type="button"
                onClick={() => (r.kind === 'lift' ? onLift(r.id) : onOpenTest(r.id))}
                className="ea-gym-panel ea-interactive flex h-full w-full flex-col overflow-hidden rounded-xl text-left"
                data-record-card={`${r.kind}:${r.id}`}
              >
                {r.clip && (
                  <span className="relative block aspect-[4/3] w-full" style={{ backgroundColor: 'var(--mech-recess)' }} data-record-clip="">
                    <SetMediaThumb url={r.clip.url} type={r.clip.type} thumbnailUrl={r.clip.thumbnailUrl} blurHash={r.clip.blurHash} size={240} className="absolute inset-0 h-full w-full object-cover" />
                  </span>
                )}
                <span className="block min-w-0 p-2">
                  <span className="ea-mech-readout block truncate text-sm leading-tight">{r.value}</span>
                  <span className="mt-0.5 block text-xs font-semibold leading-tight">{r.name}</span>
                  {r.at && (
                    <span className="block truncate text-xs" style={{ color: 'var(--mech-label)' }}>
                      {shortDay(r.at)}
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {footer}
    </div>
  );
}
