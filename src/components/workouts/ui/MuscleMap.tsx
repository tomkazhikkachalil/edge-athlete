import { MUSCLE_LABELS, MUSCLE_LIST_MAX, muscleLevel, muscleLevels, muscleSetsLabel, type MuscleCount } from '@/lib/workouts/muscles';
import type { MuscleGroup } from '@/lib/workouts/set-fields';

/**
 * The muscle map (Tom's gym redesign, Task E3, Dec 9 2026): two mannequins of
 * rounded plates — one plate per muscle group and side — painted by how many
 * hard sets each muscle got, and beside them the list that says the same in
 * words (up to four, highest first), so the map never relies on colour alone.
 * Drawn from the post's own numbers (`stats_data.muscles`): no fetch.
 */

type Plate = { m: MuscleGroup | null; x: number; y: number; w: number; h: number; r?: number };

// One 70 × 148 figure. The right side mirrors the left around x = 35.
const pair = (m: MuscleGroup | null, x: number, y: number, w: number, h: number, r = 4): Plate[] => [
  { m, x, y, w, h, r },
  { m, x: 70 - x - w, y, w, h, r },
];
const HEAD: Plate[] = [
  { m: null, x: 27, y: 0, w: 16, h: 17, r: 8 },
  { m: null, x: 31, y: 18, w: 8, h: 5, r: 2 },
];
const FRONT: Plate[] = [
  ...HEAD,
  ...pair('shoulders', 9, 24, 13, 11, 5),
  ...pair('chest', 23, 25, 11.5, 15),
  { m: 'core', x: 24, y: 42, w: 22, h: 28, r: 5 },
  ...pair('biceps', 8, 37, 10, 19, 5),
  ...pair('forearms', 4, 58, 9, 22),
  ...pair('quads', 21, 73, 13, 35, 6),
  ...pair('calves', 22, 112, 11, 30, 5),
];
const BACK: Plate[] = [
  ...HEAD,
  { m: 'traps', x: 23, y: 24, w: 24, h: 10, r: 4 },
  ...pair('shoulders', 9, 24, 13, 11, 5),
  ...pair('lats', 23, 36, 11.5, 18),
  { m: 'lower_back', x: 25, y: 56, w: 20, h: 10, r: 4 },
  ...pair('triceps', 8, 37, 10, 19, 5),
  ...pair('forearms', 4, 58, 9, 22),
  ...pair('glutes', 21, 68, 13, 14, 6),
  ...pair('hamstrings', 21, 84, 13, 26, 6),
  ...pair('calves', 22, 112, 11, 30, 5),
];

function Figure({ plates, label, levels }: { plates: Plate[]; label: string; levels: Record<MuscleGroup, number> }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <svg viewBox="0 0 70 148" width="70" height="148" aria-hidden="true" focusable="false">
        {plates.map((p, i) => (
          <rect key={i} x={p.x} y={p.y} width={p.w} height={p.h} rx={p.r ?? 4} className="ea-gym-muscle" data-level={p.m ? levels[p.m] : 0} data-muscle={p.m ?? undefined} />
        ))}
      </svg>
      <span className="ea-mech-micro">{label}</span>
    </div>
  );
}

export default function MuscleMap({ counts }: { counts: MuscleCount[] }) {
  if (counts.length === 0) return null;
  const levels = muscleLevels(counts);
  const highest = counts[0].sets;
  const listed = counts.slice(0, MUSCLE_LIST_MAX);
  return (
    <div className="ea-gym-muscle-line mx-3 mt-3 flex items-center gap-3 pt-3" data-post-muscles={counts.length}>
      <div className="flex shrink-0 gap-1.5">
        <Figure plates={FRONT} label="Front" levels={levels} />
        <Figure plates={BACK} label="Back" levels={levels} />
      </div>
      <div className="min-w-0 flex-1">
        <ul className="space-y-2">
          {listed.map(c => (
            <li key={c.group} data-post-muscle={c.group}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate text-xs font-semibold">{MUSCLE_LABELS[c.group]}</span>
                {/* Under 420 px the word "sets" would cut the muscle's name ("Sh…"): the number stays, the line under the list names the unit. */}
                <span className="ea-mech-readout shrink-0 text-xs">{muscleSetsLabel(c.sets).split(' ')[0]}<span className="hidden min-[420px]:inline"> {muscleSetsLabel(c.sets).split(' ')[1]}</span></span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-muscle-0)' }}>
                <div className="ea-gym-muscle h-full rounded-full" data-level={muscleLevel(c.sets, highest)} style={{ width: `${Math.max(8, Math.round((c.sets / highest) * 100))}%`, filter: 'none' }} />
              </div>
            </li>
          ))}
        </ul>
        <p className="ea-mech-micro mt-2">Hard sets per muscle</p>
      </div>
    </div>
  );
}
