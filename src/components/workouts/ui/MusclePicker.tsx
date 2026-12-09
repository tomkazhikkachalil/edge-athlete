'use client';

import { MUSCLE_LABELS, hasOwnMuscles, musclesOf } from '@/lib/workouts/muscles';
import { MUSCLE_REGIONS, type MuscleGroup } from '@/lib/workouts/set-fields';
import type { EntryExercise } from '@/lib/workouts/entries';

/**
 * "Set muscles" (the gym redesign, Task E1): the athlete's own choice of what
 * an exercise works, opened from the exercise menu — never asked up front. A
 * tap moves a muscle through not counted → main (1 per set) → assist (0.5 per
 * set). The choice is stored on the exercise (336) and wins over the catalog's
 * tags; "Use default" removes it. Each state is written, not only coloured.
 */
export default function MusclePicker({ exercise, onChange, onClose }: { exercise: EntryExercise; onChange: (next: EntryExercise) => void; onClose: () => void }) {
  const tags = musclesOf(exercise);
  const stateOf = (m: MuscleGroup) => (tags.primary.includes(m) ? 'main' : tags.secondary.includes(m) ? 'assist' : 'none');
  const cycle = (m: MuscleGroup) => {
    const state = stateOf(m);
    const primary = tags.primary.filter(x => x !== m);
    const secondary = tags.secondary.filter(x => x !== m);
    if (state === 'none') primary.push(m);
    else if (state === 'main') secondary.push(m);
    onChange({ ...exercise, primaryMuscles: primary, secondaryMuscles: secondary });
  };
  const useDefault = () => {
    const next = { ...exercise };
    delete next.primaryMuscles;
    delete next.secondaryMuscles;
    onChange(next);
  };
  return (
    <div className="ea-gym-well mb-3 rounded-[14px] p-3" data-muscle-picker={hasOwnMuscles(exercise) ? 'own' : 'default'}>
      <p className="ea-mech-micro">Muscles · tap to change</p>
      {/* 20 muscles: under their region, so the one you want is found by where it is on the body. */}
      {MUSCLE_REGIONS.map(region => (
        <div key={region.label} className="mt-3" role="group" aria-label={region.label} data-muscle-region={region.label}>
          <p className="ea-mech-micro" style={{ color: 'var(--mech-label)' }}>{region.label}</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {region.muscles.map(m => {
              const state = stateOf(m);
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => cycle(m)}
                  aria-pressed={state !== 'none'}
                  aria-label={`${MUSCLE_LABELS[m]}: ${state === 'none' ? 'not counted' : state}`}
                  className="ea-gym-key ea-gym-chip inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 text-sm font-semibold"
                  data-muscle-chip={m}
                  data-muscle-state={state}
                >
                  {MUSCLE_LABELS[m]}
                  {state !== 'none' && <span className="ea-mech-micro" style={{ color: 'inherit' }}>{state}</span>}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="mt-3 flex items-center justify-between gap-2">
        {hasOwnMuscles(exercise) ? (
          <button type="button" onClick={useDefault} className="ea-gym-outline inline-flex min-h-[44px] items-center rounded-full px-4 text-sm font-semibold" data-muscle-default="">Use default</button>
        ) : <span />}
        <button type="button" onClick={onClose} className="ea-gym-key inline-flex min-h-[44px] items-center rounded-full px-5 text-sm font-semibold" data-muscle-done="">Done</button>
      </div>
    </div>
  );
}
