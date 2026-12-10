'use client';

import { useState } from 'react';
import { MUSCLE_LABELS, MUSCLE_LIST_MAX, muscleLevel, muscleLevels, muscleSetsLabel, plateStates, type MuscleCount, type PlateState } from '@/lib/workouts/muscles';
import type { MuscleGroup } from '@/lib/workouts/set-fields';

/**
 * The muscle map (Tom's gym redesign, Task E3, Dec 9 2026): two mannequins of
 * rounded plates — one plate per muscle and side — painted by how many hard
 * sets each muscle got, and with them the list that says the same in words
 * (four, highest first, then "+N more"), so the map never relies on colour
 * alone. Individual muscles since Dec 9 2026 (20, not 13 groups). Drawn from
 * the post's own numbers (`stats_data.muscles`): no fetch.
 *
 * Under 420 px the list sits UNDER the figures in two columns: beside them it
 * had no room for "Upper chest" or "Hip abductors".
 */

type Plate = { m: MuscleGroup | null; x: number; y: number; w: number; h: number; r?: number };

// One 84 × 178 figure. The right side mirrors the left around x = 42.
const W = 84;
const H = 178;
const pair = (m: MuscleGroup | null, x: number, y: number, w: number, h: number, r = 4): Plate[] => [
  { m, x, y, w, h, r },
  { m, x: W - x - w, y, w, h, r },
];
const HEAD: Plate[] = [
  { m: null, x: 33, y: 0, w: 18, h: 19, r: 9 },
  { m: null, x: 38, y: 20, w: 8, h: 6, r: 2 },
];
const FRONT: Plate[] = [
  ...HEAD,
  ...pair('side_delts', 6, 29, 6, 13, 3),
  ...pair('front_delts', 13, 28, 9, 12, 4),
  ...pair('upper_chest', 24, 28, 17, 8, 3),
  ...pair('lower_chest', 24, 37, 17, 10, 4),
  { m: 'abs', x: 31, y: 49, w: 22, h: 34, r: 5 },
  ...pair('obliques', 24, 50, 6, 30, 3),
  ...pair('biceps', 8, 44, 10, 22, 5),
  ...pair('forearms', 3, 69, 9, 26),
  ...pair('quads', 23, 87, 12, 42, 6),
  ...pair('adductors', 36, 88, 5.5, 26, 2.5),
  ...pair('calves', 25, 133, 11, 36, 5),
];
const BACK: Plate[] = [
  ...HEAD,
  { m: 'upper_traps', x: 29, y: 26, w: 26, h: 8, r: 4 },
  ...pair('side_delts', 6, 29, 6, 13, 3),
  ...pair('rear_delts', 13, 28, 9, 12, 4),
  { m: 'mid_back', x: 24, y: 36, w: 36, h: 12, r: 4 },
  ...pair('lats', 24, 50, 17, 16),
  { m: 'lower_back', x: 31, y: 68, w: 22, h: 12, r: 4 },
  ...pair('triceps', 8, 44, 10, 22, 5),
  ...pair('forearms', 3, 69, 9, 26),
  ...pair('abductors', 22, 82, 19, 6, 3),
  ...pair('glutes', 24, 89, 17, 15, 6),
  ...pair('hamstrings', 23, 106, 12, 25, 6),
  ...pair('adductors', 36, 106, 5.5, 22, 2.5),
  ...pair('calves', 25, 133, 11, 36, 5),
];

/**
 * One figure. A plate says two things (Dec 9 2026): its LEVEL (how many sets,
 * by colour) and its STATE — `targeted` is filled, `assisted` (the muscle only
 * ever helped) is an outline, `untrained` is a faint fill. The drawing scales
 * with `size`; the outline stays 1.5 px at every size.
 */
function Figure({ plates, label, levels, states, size }: { plates: Plate[]; label: string; levels: Record<MuscleGroup, number>; states: Record<MuscleGroup, PlateState>; size: number }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} width={size} height={Math.round((size * H) / W)} aria-hidden="true" focusable="false" style={{ overflow: 'visible' }}>
        {plates.map((p, i) => (
          <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} rx={p.r ?? 4} className="ea-gym-muscle" data-level={p.m ? levels[p.m] : 0} data-state={p.m ? states[p.m] : 'untrained'} data-muscle={p.m ?? undefined} />
        ))}
      </svg>
      <span className="ea-mech-micro">{label}</span>
    </div>
  );
}

/** The two figures, front and back, for any list of counts. `size` is one figure's width in px. */
export function MuscleFigures({ counts, size = W, gap = 8 }: { counts: ReadonlyArray<MuscleCount>; size?: number; gap?: number }) {
  const levels = muscleLevels(counts);
  const states = plateStates(counts);
  return (
    <div className="flex shrink-0" style={{ gap }} data-muscle-figures={size}>
      <Figure plates={FRONT} label="Front" levels={levels} states={states} size={size} />
      <Figure plates={BACK} label="Back" levels={levels} states={states} size={size} />
    </div>
  );
}

export default function MuscleMap({ counts }: { counts: MuscleCount[] }) {
  const [open, setOpen] = useState(false);
  if (counts.length === 0) return null;
  const highest = counts[0].sets;
  const more = counts.length - MUSCLE_LIST_MAX;
  const listed = open ? counts : counts.slice(0, MUSCLE_LIST_MAX);
  return (
    <div className="ea-gym-muscle-line mx-3 mt-3 flex flex-col items-center gap-3 pt-3 min-[420px]:flex-row" data-post-muscles={counts.length}>
      <MuscleFigures counts={counts} />
      <div className="w-full min-w-0 min-[420px]:flex-1">
        <ul className="grid grid-cols-2 gap-x-4 gap-y-2 min-[420px]:grid-cols-1">
          {listed.map(c => (
            <li key={c.group} className="min-w-0" data-post-muscle={c.group}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-xs font-semibold">{MUSCLE_LABELS[c.group]}</span>
                {/* Under 420 px the word "sets" would cut the muscle's name: the number stays, the line under the list names the unit. */}
                <span className="ea-mech-readout shrink-0 text-xs">{muscleSetsLabel(c.sets).split(' ')[0]}<span className="hidden min-[420px]:inline"> {muscleSetsLabel(c.sets).split(' ')[1]}</span></span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }}>
                <div className="ea-gym-muscle h-full rounded-full" data-level={muscleLevel(c.sets, highest)} style={{ width: `${Math.max(8, Math.round((c.sets / highest) * 100))}%`, filter: 'none' }} />
              </div>
            </li>
          ))}
        </ul>
        <div className="mt-1 flex items-center justify-between gap-2">
          <p className="ea-mech-micro">Hard sets per muscle</p>
          {more > 0 && (
            <button type="button" onClick={() => setOpen(o => !o)} className="ea-mech-micro inline-flex min-h-[44px] items-center underline underline-offset-2" aria-expanded={open} data-post-muscles-more={open ? 'open' : 'closed'}>
              {open ? 'Show fewer' : `+${more} more`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
