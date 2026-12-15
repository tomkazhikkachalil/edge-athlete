import type { CSSProperties } from 'react';
import { MUSCLE_LABELS, muscleLevels, muscleSetsLabel, plateStates, regionBars, type MuscleCount, type PlateState } from '@/lib/workouts/muscles';
import type { MuscleGroup } from '@/lib/workouts/set-fields';

/**
 * The muscle map (Tom's gym redesign, Task E3, Dec 9 2026): two mannequins of
 * rounded plates — one plate per muscle and side (20 muscles) — painted by how
 * many hard sets each muscle got. Drawn from the post's own numbers
 * (`stats_data.muscles`): no fetch.
 *
 * The card (change note, Dec 9 2026): beside or under the figures the 20
 * muscles are rolled up into REGION BARS — a name and a bar, no number — so
 * the map never relies on colour alone. The exact sets per muscle are behind
 * the card's "All muscles" (`MuscleList`).
 *
 *   no media   → the map is the hero: 94 px figures, the bars under them in two columns
 *   with media → compact: 58 px figures on the left, the bars in one column on the right
 *   wide       → the hero figures on the left, the bars on the right, either way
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
 * with its width (`.ea-gym-figure`); the outline stays 1.5 px at every size.
 */
function Figure({ plates, label, levels, states, selected, onPick }: { plates: Plate[]; label: string; levels: Record<MuscleGroup, number>; states: Record<MuscleGroup, PlateState>; selected?: ReadonlySet<MuscleGroup>; onPick?: (muscle: MuscleGroup) => void }) {
  return (
    <div className="flex flex-col items-center gap-1">
      {/* The figure stays out of the reading order: where a plate can be picked, the same choice is a named key beside it. */}
      <svg viewBox={`0 0 ${W} ${H}`} className="ea-gym-figure" aria-hidden="true" focusable="false">
        {plates.map((p, i) => {
          const m = p.m;
          return (
            <rect
              key={i}
              x={p.x}
              y={p.y}
              width={p.w}
              height={p.h}
              rx={p.r ?? 4}
              className="ea-gym-muscle"
              data-level={m ? levels[m] : 0}
              data-state={m ? states[m] : 'untrained'}
              data-muscle={m ?? undefined}
              data-selected={m && selected?.has(m) ? '' : undefined}
              data-pick={m && onPick ? '' : undefined}
              onClick={m && onPick ? () => onPick(m) : undefined}
            />
          );
        })}
      </svg>
      <span className="ea-mech-micro">{label}</span>
    </div>
  );
}

/**
 * The two figures, front and back, for any list of counts. `size` is one
 * figure's width in px; `wide` is its width from 640 px up (default: the same).
 */
export function MuscleFigures({ counts, size = W, wide, gap = 8, selected, onPick }: { counts: ReadonlyArray<MuscleCount>; size?: number; wide?: number; gap?: number; /** Task C: these plates wear the gold outline. */ selected?: ReadonlySet<MuscleGroup>; /** Task C: a plate is tapped. */ onPick?: (muscle: MuscleGroup) => void }) {
  const levels = muscleLevels(counts);
  const states = plateStates(counts);
  return (
    <div className="flex shrink-0" style={{ gap, '--gym-figure-w': `${size}px`, '--gym-figure-w-wide': `${wide ?? size}px` } as CSSProperties} data-muscle-figures={size}>
      <Figure plates={FRONT} label="Front" levels={levels} states={states} selected={selected} onPick={onPick} />
      <Figure plates={BACK} label="Back" levels={levels} states={states} selected={selected} onPick={onPick} />
    </div>
  );
}

/** Every muscle the workout touched with its exact hard sets (half sets included), highest first, in two columns: the card's "All muscles". */
export function MuscleList({ counts }: { counts: ReadonlyArray<MuscleCount> }) {
  return (
    <div data-post-muscle-list={counts.length}>
      <p className="ea-mech-micro">Hard sets per muscle</p>
      <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5">
        {counts.map(c => (
          <li key={c.group} className="flex min-w-0 items-baseline justify-between gap-2" data-post-muscle={c.group}>
            <span className="min-w-0 truncate text-xs font-semibold">{MUSCLE_LABELS[c.group]}</span>
            <span className="ea-mech-readout shrink-0 text-xs">{muscleSetsLabel(c.sets).split(' ')[0]}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default function MuscleMap({ counts, compact = false }: { counts: MuscleCount[]; compact?: boolean }) {
  if (counts.length === 0) return null;
  const bars = regionBars(counts);
  return (
    <div
      className={compact ? 'flex flex-row items-center gap-4 sm:gap-6' : 'flex flex-col items-center gap-4 sm:flex-row sm:gap-6'}
      data-post-muscles={counts.length}
      data-post-muscles-layout={compact ? 'compact' : 'hero'}
    >
      <MuscleFigures counts={counts} size={compact ? 58 : 94} wide={94} gap={compact ? 12 : 28} />
      <ul className={compact ? 'grid min-w-0 flex-1 grid-cols-1 gap-y-3' : 'grid w-full min-w-0 grid-cols-2 gap-x-5 gap-y-3 sm:flex-1 sm:grid-cols-1'} data-post-regions={bars.length}>
        {bars.map(b => (
          <li key={b.region} className="min-w-0" data-post-region={b.region}>
            <span className="block truncate text-xs font-semibold">{b.label}</span>
            <div className="mt-1 h-1 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }}>
              <div className="ea-gym-muscle h-full rounded-full" data-level={b.level} style={{ width: `${Math.max(8, Math.round(b.frac * 100))}%`, filter: 'none' }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
