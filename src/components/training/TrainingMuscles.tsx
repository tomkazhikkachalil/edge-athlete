'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import { useTheme } from '@/lib/use-theme';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { MUSCLE_LABELS } from '@/lib/workouts/muscles';
import type { MuscleGroup } from '@/lib/workouts/set-fields';
import { formatPr } from '@/lib/workouts/prs';
import type { ExerciseSummary } from '@/lib/workouts/exercise-list';
import {
  MUSCLE_AREAS,
  areaId,
  areaLabel,
  areaLifts,
  leastWorked,
  muscleStats,
  periodWindow,
  regionChangeText,
  regionOfAreaId,
  regionOfMuscle,
  regionStats,
  regionWeeks,
  setsText,
  statCounts,
  type MusclePeriod,
  type MuscleSession,
} from '@/lib/workouts/muscle-history';
import { MuscleFigures } from '@/components/workouts/ui/MuscleMap';
import { RangeKeys } from './LiftCard';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

/**
 * Training → Progress → Muscles (the change note of Dec 9 2026, Part 3; redrawn
 * in the Training tab redesign, Task C, Dec 15 2026): hard sets per muscle over
 * the range, for the athlete alone. It counts, it never tells. One read of the
 * athlete's own workouts (each reduced to its lifts); every number is worked
 * out here from the range, by the athlete's own clock.
 *
 * The figures are shaded per muscle; tapping a part or an area key selects the
 * AREA, whose parts wear a gold outline. Nothing is said by colour alone: a
 * plate is filled or outlined, a change has its word, a bar has its number.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; sessions: MuscleSession[] };

interface TrainingMusclesProps {
  profileId: string;
  range: MusclePeriod;
  onRange: (range: MusclePeriod) => void;
  /** The selected area's id from the address (`legs`), or null: the most trained area is shown. */
  area: string | null;
  onArea: (area: string | null) => void;
  /** A lift row opens that lift on Progress. */
  onOpenLift: (ref: string) => void;
  /** "Build a routine for these": the least trained muscles. */
  onBuildRoutine: (muscles: MuscleGroup[]) => void;
}

export default function TrainingMuscles({ profileId, range, onRange, area, onArea, onOpenLift, onBuildRoutine }: TrainingMusclesProps) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [now] = useState(() => new Date());
  const { theme } = useTheme();
  const { unit: chosenUnit } = useLiftUnit();
  // The athlete's best on each lift: the bests list the rest of Progress reads.
  const bests = useCardLoad<{ exercises?: ExerciseSummary[]; unit?: 'lb' | 'kg' }>(`/api/profile/${profileId}/training/bests`, 0);

  useEffect(() => {
    let alive = true;
    void fetch('/api/workouts/muscles', { credentials: 'include' })
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('unavailable'))))
      .then((data: { sessions?: MuscleSession[] }) => {
        if (alive) setLoad({ status: 'ready', sessions: Array.isArray(data.sessions) ? data.sessions : [] });
      })
      .catch(() => {
        if (alive) setLoad({ status: 'error' });
      });
    return () => {
      alive = false;
    };
  }, [attempt]);

  const sessions = load.status === 'ready' ? load.sessions : null;
  const view = useMemo(() => {
    if (!sessions) return null;
    const win = periodWindow(range, now);
    const stats = muscleStats(sessions, win.from, win.to);
    const regions = regionStats(stats, win.prevFrom === null ? null : muscleStats(sessions, win.prevFrom, win.from));
    return { win, stats, counts: statCounts(stats), regions, least: leastWorked(stats) };
  }, [sessions, range, now]);

  const keys = <RangeKeys range={range} onChange={onRange} />;

  if (load.status === 'error') {
    return (
      <div className="space-y-3" data-training-muscles="error">
        {keys}
        <TrainingCardError
          what="Your muscles"
          onRetry={() => {
            setLoad({ status: 'loading' });
            setAttempt(n => n + 1);
          }}
        />
      </div>
    );
  }
  if (load.status === 'loading' || !view || !sessions) {
    return (
      <div className="space-y-3" data-training-muscles="loading">
        {keys}
        <TrainingCardSkeleton rows={3} tall />
      </div>
    );
  }

  const empty = view.counts.length === 0;
  const unit = chosenUnit ?? (bests.load.status === 'ready' ? bests.load.data.unit : undefined) ?? 'lb';
  const bestOf = (ref: string) => (bests.load.status === 'ready' ? bests.load.data.exercises?.find(e => e.ref === ref)?.headline ?? null : null);
  // The address names an area; with none, the most trained one is shown (and nothing is written).
  const openRegion = empty ? null : regionOfAreaId(area) ?? view.regions[0]?.region ?? null;
  const open = openRegion ? view.regions.find(r => r.region === openRegion) ?? null : null;
  const selected = new Set<MuscleGroup>(open ? open.muscles.map(m => m.group) : []);
  const pick = (region: string | null) => {
    if (region) onArea(areaId(region));
  };

  return (
    <div className="space-y-3" data-training-muscles="ready">
      {keys}
      {/* Two across from 1280 only: between 1024 and 1279 the view is the tab's second column, too narrow for the figures beside a card. */}
      <div className="grid gap-3 xl:grid-cols-2 xl:items-start">
        {/* ── The body, front and back, and the six areas ── */}
        <TrainingCard data-muscles-overview={empty ? 'empty' : 'trained'}>
          <div className="flex justify-center">
            <MuscleFigures counts={view.counts} size={104} wide={120} gap={20} selected={selected} onPick={empty ? undefined : m => pick(regionOfMuscle(m))} />
          </div>
          {empty ? (
            <p className="mt-3 text-center text-sm" style={{ color: 'var(--mech-label)' }} data-muscles-empty="">
              No workouts in this period
            </p>
          ) : (
            <>
              {/* The legend: the two shapes, and which way the colour runs in this theme. */}
              <p className="mt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs" style={{ color: 'var(--mech-label)' }} data-muscles-legend="">
                <span className="inline-flex items-center gap-1.5">
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="0" y="0" width="10" height="10" rx="2" className="ea-gym-muscle" data-level="2" data-state="targeted" /></svg>
                  Targeted
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><rect x="1" y="1" width="8" height="8" rx="2" className="ea-gym-muscle" data-level="2" data-state="assisted" /></svg>
                  Assisted only
                </span>
                <span>{theme === 'dark' ? 'Brighter = more sets' : 'Darker = more sets'}</span>
              </p>
              {/* The area keys, in the body's order: the named way to select what a tap on the figure selects. */}
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-2" role="group" aria-label="Body area" data-muscles-regions={view.regions.length}>
                {MUSCLE_AREAS.map(a => {
                  const r = view.regions.find(x => x.region === a.region)!;
                  return (
                    <button
                      key={a.id}
                      type="button"
                      aria-pressed={openRegion === a.region}
                      onClick={() => onArea(a.id)}
                      className="ea-gym-key flex min-h-[44px] min-w-0 items-baseline justify-between gap-1 rounded-xl px-3 py-2 text-left"
                      data-muscles-region={a.id}
                    >
                      <span className="min-w-0 truncate text-sm font-semibold">{a.label}</span>
                      <span className="ea-mech-readout shrink-0 text-xs" data-muscles-region-sets="">{setsText(r.sets)}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </TrainingCard>

        <div className="min-w-0 space-y-3">
          {/* ── The selected area: its hard sets, the change, each muscle, the weeks, the lifts ── */}
          {open && (
            <AreaDetail
              region={open.region}
              sets={open.sets}
              change={open.change}
              muscles={open.muscles}
              sessions={sessions}
              now={now}
              from={view.win.from}
              to={view.win.to}
              bestText={ref => {
                const best = bestOf(ref);
                return best ? formatPr(best.kind, best.value, unit) : null;
              }}
              onOpenLift={onOpenLift}
            />
          )}

          {/* ── Least trained: the four muscles with the fewest hard sets ── */}
          {!empty && view.least.length > 0 && (
            <TrainingCard heading="Least trained" data-muscles-least="">
              <ul className="grid grid-cols-2 gap-x-4 gap-y-1">
                {view.least.map(g => {
                  const stat = view.stats.find(s => s.group === g);
                  return (
                    <li key={g} className="flex min-w-0 items-baseline justify-between gap-2 text-sm" data-muscles-least-row={g}>
                      <span className="min-w-0 truncate">{MUSCLE_LABELS[g]}</span>
                      <span className="ea-mech-readout shrink-0 text-xs">{setsText(stat?.sets ?? 0)}</span>
                    </li>
                  );
                })}
              </ul>
              <button type="button" onClick={() => onBuildRoutine(view.least)} className="ea-gym-key mt-3 inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-sm font-semibold" data-muscles-build="">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Build a routine for these
              </button>
            </TrainingCard>
          )}
        </div>
      </div>
    </div>
  );
}

interface AreaDetailProps {
  region: string;
  sets: number;
  change: ReturnType<typeof regionStats>[number]['change'];
  muscles: ReturnType<typeof muscleStats>;
  sessions: MuscleSession[];
  now: Date;
  from: number;
  to: number;
  bestText: (ref: string) => string | null;
  onOpenLift: (ref: string) => void;
}

function AreaDetail({ region, sets, change, muscles, sessions, now, from, to, bestText, onOpenLift }: AreaDetailProps) {
  const weeks = regionWeeks(sessions, region, now);
  const tallest = Math.max(1, ...weeks.map(w => w.sets));
  const lifts = areaLifts(sessions, region, from, to);
  const most = Math.max(1, ...muscles.map(m => m.sets));
  const words = regionChangeText(change);
  const tone = change?.kind === 'up' ? 'var(--mech-good-text)' : 'var(--mech-label)';
  return (
    <TrainingCard data-muscles-detail={areaId(region)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="truncate text-base font-bold">{areaLabel(region)}</h3>
          <p className="mt-1 flex items-baseline gap-1.5" data-muscles-detail-sets="">
            <span className="ea-mech-readout text-2xl leading-none">{setsText(sets)}</span>
            <span className="text-sm font-semibold" style={{ color: 'var(--mech-label)' }}>hard sets</span>
          </p>
        </div>
        {words && (
          <span className="mt-1 shrink-0 rounded-full px-2.5 py-1 text-sm font-bold" style={{ color: tone, boxShadow: `inset 0 0 0 1.5px ${tone}` }} data-muscles-region-change={change?.kind}>
            {words}
          </span>
        )}
      </div>

      {/* 1. Each muscle: a bar, its split, its total. */}
      <ul className="mt-4 space-y-2.5">
        {muscles.map(m => (
          <li key={m.group} data-muscles-muscle={m.group}>
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 truncate text-sm font-semibold">{MUSCLE_LABELS[m.group]}</span>
              <span className="shrink-0 text-xs" style={{ color: 'var(--mech-label)' }}>
                {m.sets > 0 ? [m.main > 0 ? `${m.main} main` : '', m.assist > 0 ? `${m.assist} assist` : ''].filter(Boolean).join(' · ') : 'Not trained'}
              </span>
              {m.sets > 0 && <span className="ea-mech-readout w-9 shrink-0 text-right text-xs">{setsText(m.sets)}</span>}
            </span>
            <span className="mt-1 block h-2 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }} aria-hidden="true">
              {m.sets > 0 && <span className="block h-full rounded-full" style={{ width: `${Math.max(4, Math.round((m.sets / most) * 100))}%`, backgroundColor: 'var(--gym-primary)' }} />}
            </span>
          </li>
        ))}
      </ul>

      {/* 2. By week: always the last six calendar weeks, whatever the range. */}
      <div className="mt-4" data-muscles-weeks={weeks.length}>
        <p className="ea-mech-micro">By week</p>
        <ol className="mt-2 flex items-end gap-2" aria-label={`${areaLabel(region)}: hard sets in each of the last six weeks`}>
          {weeks.map(w => (
            <li key={w.weekStart} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`Week of ${w.label}: ${setsText(w.sets)} sets`} data-muscles-week={w.isCurrent ? 'current' : 'past'}>
              <span className="flex h-12 w-full items-end justify-center">
                <span
                  className="block w-full max-w-[22px] rounded-t"
                  style={{
                    height: w.sets > 0 ? `${Math.max(8, Math.round((w.sets / tallest) * 100))}%` : '2px',
                    backgroundColor: w.sets > 0 ? 'var(--gym-primary)' : 'var(--gym-track)',
                    opacity: w.isCurrent || w.sets === 0 ? 1 : 0.45,
                  }}
                />
              </span>
              <span className={`ea-mech-readout text-xs ${w.isCurrent ? '' : 'font-medium'}`} style={w.isCurrent ? undefined : { color: 'var(--mech-label)' }}>{setsText(w.sets)}</span>
              <span className="sr-only">{`sets, week of ${w.label}${w.isCurrent ? ' (this week)' : ''}`}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* 3. Lifts that train it: the athlete's best on each; a row opens the lift on Progress. */}
      {lifts.length > 0 && (
        <div className="mt-4" data-muscles-lifts={lifts.length}>
          <p className="ea-mech-micro">Lifts that train it</p>
          <ul className="mt-1">
            {lifts.map(l => {
              const best = bestText(l.ref);
              return (
                <li key={l.ref} className="ea-gym-line">
                  <button type="button" onClick={() => onOpenLift(l.ref)} className="ea-interactive -mx-2 flex min-h-[44px] w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-lg px-2 text-left" data-muscles-lift={l.ref}>
                    <span className="min-w-0 truncate text-sm font-semibold">{l.name}</span>
                    <span className="flex shrink-0 items-center gap-1">
                      {best && <span className="ea-mech-readout text-sm">{best}</span>}
                      <ChevronRight className="h-4 w-4" style={{ color: 'var(--mech-chevron)' }} aria-hidden="true" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </TrainingCard>
  );
}
