'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTheme } from '@/lib/use-theme';
import { MUSCLE_LABELS } from '@/lib/workouts/muscles';
import {
  MUSCLE_PERIOD_DEFAULT,
  MUSCLE_PERIODS,
  leastWorked,
  mostWorked,
  muscleStats,
  periodWindow,
  regionChangeText,
  regionStats,
  regionWeeks,
  setsText,
  statCounts,
  topLifts,
  type MusclePeriod,
  type MuscleSession,
} from '@/lib/workouts/muscle-history';
import { MuscleFigures } from '@/components/workouts/ui/MuscleMap';

/**
 * Training → Muscles (the change note of Dec 9 2026, Part 3): hard sets per
 * muscle over a week, a month or three months, for the athlete alone. A quick
 * view and nothing more: it counts, it never tells. One read (the last 180 days,
 * each workout reduced to its lifts); every number is worked out here from
 * the selected period, by the athlete's own clock.
 *
 * Nothing is said by colour alone: a plate is filled or outlined, a change
 * has its arrow or its word, a bar has its number beside it.
 */

type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; sessions: MuscleSession[] };

export default function TrainingMuscles() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [period, setPeriod] = useState<MusclePeriod>(MUSCLE_PERIOD_DEFAULT);
  // undefined = nothing chosen yet: the first region is open. null = the athlete closed it.
  const [chosen, setChosen] = useState<string | null | undefined>(undefined);
  const [now] = useState(() => new Date());
  const { theme } = useTheme();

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
  }, []);

  const sessions = load.status === 'ready' ? load.sessions : null;
  const view = useMemo(() => {
    if (!sessions) return null;
    const win = periodWindow(period, now);
    const stats = muscleStats(sessions, win.from, win.to);
    const regions = regionStats(stats, muscleStats(sessions, win.prevFrom, win.from));
    return { win, stats, counts: statCounts(stats), regions, top: mostWorked(stats), least: leastWorked(stats) };
  }, [sessions, period, now]);

  const switcher = (
    <div className="ea-gym-well flex h-11 gap-1 rounded-full p-1" role="group" aria-label="Period" data-muscles-period={period}>
      {MUSCLE_PERIODS.map(p => (
        <button key={p.id} type="button" onClick={() => setPeriod(p.id)} aria-pressed={period === p.id} className="ea-gym-seg min-w-0 flex-1 rounded-full px-2 text-sm font-semibold" data-muscles-period-set={p.id}>
          {p.label}
        </button>
      ))}
    </div>
  );

  if (load.status === 'loading' || load.status === 'error' || !view || !sessions) {
    return (
      <div className="ea-mech ea-gym rounded-2xl p-3 sm:p-4" data-training-muscles={load.status}>
        {switcher}
        <p className="py-10 text-center text-sm" style={{ color: 'var(--mech-label)' }} role={load.status === 'error' ? 'alert' : 'status'}>
          {load.status === 'error' ? 'Your muscles could not be loaded. Open this view again to retry.' : 'Loading…'}
        </p>
      </div>
    );
  }

  const empty = view.counts.length === 0;
  const open = chosen === undefined ? view.regions[0]?.region ?? null : chosen;

  return (
    <div className="ea-mech ea-gym rounded-2xl p-3 sm:p-4" style={{ color: 'var(--mech-text)' }} data-training-muscles="ready">
      <div className="grid gap-4 lg:grid-cols-2 lg:items-start">
        {/* ── Left on a wide screen: the period and the overview ── */}
        <div className="min-w-0 space-y-3">
          {switcher}
          <div className="ea-gym-well flex items-center gap-4 rounded-2xl p-4" data-muscles-overview={empty ? 'empty' : 'trained'}>
            <MuscleFigures counts={view.counts} size={68} gap={10} />
            {empty ? (
              <p className="min-w-0 flex-1 text-sm" style={{ color: 'var(--mech-label)' }} data-muscles-empty="">No workouts in this period</p>
            ) : (
              <div className="min-w-0 flex-1 space-y-3">
                <div data-muscles-most="">
                  <p className="ea-mech-micro">Most worked</p>
                  <ul className="mt-1 space-y-1">
                    {view.top.map(m => (
                      <li key={m.group} className="flex items-baseline justify-between gap-2" data-muscles-most-row={m.group}>
                        <span className="min-w-0 truncate text-xs font-semibold">{MUSCLE_LABELS[m.group]}</span>
                        <span className="ea-mech-readout shrink-0 text-xs">{setsText(m.sets)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                {view.least.length > 0 && (
                  <div data-muscles-least="">
                    <p className="ea-mech-micro" style={{ color: 'var(--mech-gold-text)' }}>Least worked</p>
                    <ul className="mt-1 space-y-0.5 text-xs" style={{ color: 'var(--mech-label)' }}>
                      {view.least.map(g => (
                        <li key={g} className="truncate" data-muscles-least-row={g}>{MUSCLE_LABELS[g]}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
          {/* The legend: the two shapes, and which way the colour runs in this theme. */}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" style={{ color: 'var(--mech-label)' }} data-muscles-legend="">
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
        </div>

        {/* ── Right on a wide screen: the six regions, highest first; one opens in place ── */}
        <ul className="ea-gym-panel min-w-0 overflow-hidden rounded-2xl" data-muscles-regions={view.regions.length}>
          {view.regions.map((r, i) => {
            const isOpen = open === r.region;
            const change = regionChangeText(r.change);
            const tone = r.change?.kind === 'up' ? 'var(--mech-good-text)' : r.change?.kind === 'down' ? 'var(--mech-gold-text)' : 'var(--mech-label)';
            return (
              <li key={r.region} className={i > 0 ? 'ea-gym-muscle-line' : undefined} data-muscles-region={r.region}>
                <button type="button" onClick={() => setChosen(isOpen ? null : r.region)} aria-expanded={isOpen} className="block min-h-[56px] w-full px-4 py-3 text-left" data-muscles-region-toggle={isOpen ? 'open' : 'closed'}>
                  <span className="flex items-baseline gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-semibold">{r.region}</span>
                    {change && <span className="ea-mech-readout shrink-0 text-[11px] font-medium" style={{ color: tone }} data-muscles-region-change={r.change?.kind}>{change}</span>}
                    <span className="ea-mech-readout w-10 shrink-0 text-right text-sm" data-muscles-region-sets="">{setsText(r.sets)}</span>
                    <ChevronDown className={`h-4 w-4 shrink-0 self-center transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
                  </span>
                  <span className="mt-2 block h-1 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }}>
                    {r.sets > 0 && <span className="ea-gym-muscle block h-full rounded-full" data-level={r.level} style={{ width: `${Math.max(4, Math.round(r.frac * 100))}%`, filter: 'none' }} />}
                  </span>
                </button>
                {isOpen && <RegionDetail region={r.region} muscles={r.muscles} sessions={sessions} now={now} from={view.win.from} to={view.win.to} />}
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function RegionDetail({ region, muscles, sessions, now, from, to }: { region: string; muscles: ReturnType<typeof muscleStats>; sessions: MuscleSession[]; now: Date; from: number; to: number }) {
  const weeks = regionWeeks(sessions, region, now);
  const tallest = Math.max(1, ...weeks.map(w => w.sets));
  const lifts = topLifts(sessions, region, from, to);
  return (
    <div className="ea-gym-well mx-3 mb-3 space-y-4 rounded-2xl p-3" data-muscles-detail={region}>
      {/* 1. Each muscle: its split, its total. */}
      <ul className="space-y-2">
        {muscles.map(m => (
          <li key={m.group} className="flex items-baseline gap-2" data-muscles-muscle={m.group}>
            <span className="min-w-0 flex-1 truncate text-xs font-semibold">{MUSCLE_LABELS[m.group]}</span>
            <span className="shrink-0 text-[11px]" style={{ color: 'var(--mech-label)' }}>
              {m.sets > 0 ? [m.main > 0 ? `${m.main} main` : '', m.assist > 0 ? `${m.assist} assist` : ''].filter(Boolean).join(' · ') : 'Not trained'}
            </span>
            {m.sets > 0 && <span className="ea-mech-readout w-9 shrink-0 text-right text-xs">{setsText(m.sets)}</span>}
          </li>
        ))}
      </ul>

      {/* 2. By week: always the last six calendar weeks, whatever the period. */}
      <div data-muscles-weeks={weeks.length}>
        <p className="ea-mech-micro">By week</p>
        <ol className="mt-2 flex items-end gap-2" aria-label={`${region}: hard sets in each of the last six weeks`}>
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
              <span className={`ea-mech-readout text-[11px] ${w.isCurrent ? '' : 'font-medium'}`} style={w.isCurrent ? undefined : { color: 'var(--mech-label)' }}>{setsText(w.sets)}</span>
              <span className="sr-only">{`sets, week of ${w.label}${w.isCurrent ? ' (this week)' : ''}`}</span>
            </li>
          ))}
        </ol>
      </div>

      {/* 3. Top lifts: names only. */}
      {lifts.length > 0 && (
        <div data-muscles-lifts={lifts.length}>
          <p className="ea-mech-micro">Top lifts</p>
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {lifts.map(name => (
              <li key={name} className="ea-gym-panel max-w-full truncate rounded-full px-2.5 py-1 text-xs font-semibold">{name}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
