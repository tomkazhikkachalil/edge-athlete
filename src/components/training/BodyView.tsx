'use client';

import type { ReactNode } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import GoldSwitch from '@/components/workouts/ui/GoldSwitch';
import { formatHeight, formatWeightWithUnit, parseDateLocal } from '@/lib/formatters';
import { NEXT_WEIGH_IN_LINE, formatBodyWeight, weightChangeText, weightLineState, type WeighIn } from '@/lib/training/body';
import type { CurrentBodyMetricsShape } from './BodyDetailOverlay';
import LiftChart from './LiftChart';
import TrainingCard from './TrainingCard';

/**
 * Progress → Body (Training tab redesign, Task F, Dec 15 2026).
 *
 * The athlete's side (the athlete, or a full guardian who reads): the weight
 * card (the latest value and a line across every weigh-in; one weigh-in is a
 * single point and "Your line starts with the next weigh in"), "Weigh in"
 * (the existing entry for height, weight and date), the tiles, the progress
 * photos and "Show weight on lift charts" (those two are the athlete's own).
 *
 * A visitor: the tiles the server sent (height and weight unless body
 * measurements are private, the age as a number) and nothing else: never the
 * weigh-in history, never a photo. With no tile there is one plain line.
 */

const dayOf = (at: string) => (/^\d{4}-\d{2}-\d{2}$/.test(at) ? parseDateLocal(at) : new Date(at));
const shortDay = (at: string) => dayOf(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const longDay = (at: string) => dayOf(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

interface BodyViewProps {
  /** The athlete on their own page. */
  isSelf: boolean;
  /** The athlete, or a full guardian reading. */
  ownerSide: boolean;
  firstName: string | null;
  current: CurrentBodyMetricsShape | null;
  tiles: ReadonlyArray<'height' | 'weight' | 'age'>;
  /** Oldest first, one unit. Empty for a visitor: the history is never theirs. */
  weighIns: readonly WeighIn[];
  onWeighIn: () => void;
  /** Every body measurement on record (the athlete's side). */
  onHistory: () => void;
  weightOnCharts: boolean;
  onWeightOnCharts: (next: boolean) => void;
  weightOnChartsFailed: boolean;
  /** The progress photos card, drawn by the tab for the athlete alone. */
  photos: ReactNode;
}

export default function BodyView({ isSelf, ownerSide, firstName, current, tiles, weighIns, onWeighIn, onHistory, weightOnCharts, onWeightOnCharts, weightOnChartsFailed, photos }: BodyViewProps) {
  const state = weightLineState(weighIns.length);
  const latest = weighIns[weighIns.length - 1] ?? null;
  const change = weightChangeText(weighIns);
  const key = 'ea-gym-key inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-4 text-sm font-semibold';

  return (
    <div className="space-y-3" data-training-body={ownerSide ? 'owner' : 'visitor'}>
      {ownerSide && (
        <TrainingCard
          heading="Weight"
          trailing={
            isSelf ? (
              <button type="button" onClick={onWeighIn} className={`${key} -my-3`} data-body-weigh-in="">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Weigh in
              </button>
            ) : undefined
          }
          data-body-weight={state}
        >
          {state === 'none' || !latest ? (
            <p className="text-sm" style={{ color: 'var(--mech-label)' }} data-body-weight-empty="">No weigh in yet</p>
          ) : (
            <>
              <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                <span className="ea-mech-readout text-3xl leading-none" data-body-weight-latest="">{formatBodyWeight(latest.value, latest.unit)}</span>
                {change && <span className="ea-gym-tag" data-body-weight-change="">{change}</span>}
                <span className="text-xs" style={{ color: 'var(--mech-label)' }}>{longDay(latest.at)}</span>
              </div>
              <div className="mt-3">
                <LiftChart
                  label={`Body weight across ${weighIns.length} weigh in${weighIns.length !== 1 ? 's' : ''}, latest ${formatBodyWeight(latest.value, latest.unit)}`}
                  points={weighIns.map((w, i) => ({ id: `${w.at}-${i}`, value: w.value, day: shortDay(w.at), text: formatBodyWeight(w.value, w.unit) }))}
                  topIndex={-1}
                />
                {state === 'point' ? (
                  <p className="mt-1 text-xs" style={{ color: 'var(--mech-label)' }} data-body-weight-next="">{NEXT_WEIGH_IN_LINE}</p>
                ) : (
                  <div className="mt-1 flex justify-between text-xs" style={{ color: 'var(--mech-label)' }} aria-hidden="true">
                    <span>{shortDay(weighIns[0].at)}</span>
                    <span>{shortDay(latest.at)}</span>
                  </div>
                )}
              </div>
            </>
          )}
        </TrainingCard>
      )}

      {current && tiles.length > 0 ? (
        <TrainingCard data-body-tiles={tiles.length}>
          <ul className="grid gap-2" style={{ gridTemplateColumns: `repeat(${tiles.length}, minmax(0, 1fr))` }} data-training-body-card="">
            {tiles.includes('height') && (
              <li className="ea-gym-well rounded-xl px-2 py-3 text-center" data-body-tile="height">
                <span className="ea-mech-readout block whitespace-nowrap text-base">{formatHeight(current.heightCm)}</span>
                <span className="ea-mech-micro mt-1 block">Height</span>
              </li>
            )}
            {tiles.includes('weight') && (
              <li className="ea-gym-well rounded-xl px-2 py-3 text-center" data-body-tile="weight">
                <span className="ea-mech-readout block whitespace-nowrap text-base">
                  {current.weightDisplay && current.weightUnit ? `${current.weightDisplay} ${current.weightUnit}` : formatWeightWithUnit(current.weightKg, current.weightUnit)}
                </span>
                <span className="ea-mech-micro mt-1 block">Weight</span>
              </li>
            )}
            {tiles.includes('age') && (
              <li className="ea-gym-well rounded-xl px-2 py-3 text-center" data-body-tile="age" data-training-body-age="">
                <span className="ea-mech-readout block whitespace-nowrap text-base">{current.age ?? '—'}</span>
                <span className="ea-mech-micro mt-1 block">Age</span>
              </li>
            )}
          </ul>
          {ownerSide && (
            <button type="button" onClick={onHistory} className="ea-interactive mt-2 inline-flex min-h-[44px] items-center gap-0.5 rounded-lg text-sm font-semibold" style={{ color: 'var(--mech-label)' }} data-body-history="">
              All measurements
              <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </TrainingCard>
      ) : (
        !ownerSide && (
          <TrainingCard data-training-body-none="">
            <p className="text-sm" style={{ color: 'var(--mech-label)' }}>{firstName ?? 'This athlete'} has no body measurements to show.</p>
          </TrainingCard>
        )
      )}

      {isSelf && photos}

      {isSelf && (
        <TrainingCard data-body-weight-on-charts={weightOnCharts ? 'on' : 'off'}>
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold" style={{ color: 'var(--mech-text)' }}>Show weight on lift charts</p>
              <p className="text-xs" style={{ color: 'var(--mech-label)' }}>A dashed line of your body weight on each lift&rsquo;s chart. Only you see it.</p>
            </div>
            <GoldSwitch checked={weightOnCharts} onChange={onWeightOnCharts} label="Show weight on lift charts" hooks={{ 'data-body-weight-on-charts-switch': '' }} />
          </div>
          {weightOnChartsFailed && <p className="mt-2 text-sm" style={{ color: 'var(--mech-danger-text)' }} role="alert">The setting could not be saved. Try again.</p>}
        </TrainingCard>
      )}
    </div>
  );
}
