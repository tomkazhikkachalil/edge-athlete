import type { ScoreMarkKind } from '@/lib/golf/score-card';

/**
 * The paper card's mark around a score (Tom's played-round spec, Nov 28 2026
 * — C2): a circle under par, a square over, doubled two places from par,
 * nothing for a par. Shared by the scorecard grid, the quick editor and the
 * hole keys of every hole by hole view. Drawn behind the number, centred in its parent (which
 * is `relative`), in the score's colour.
 *
 * `size` is the inner shape's width; a double mark's second line sits 2 px
 * outside the first.
 */
export default function ScoreMark({ kind, size, colour }: { kind: ScoreMarkKind; size: number; colour: string }) {
  if (kind === 'none') return null;
  const box = size + 7;
  const c = box / 2;
  const round = kind === 'circle' || kind === 'double-circle';
  const double = kind === 'double-circle' || kind === 'double-square';
  const outer = size + 4;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width={box}
      height={box}
      viewBox={`0 0 ${box} ${box}`}
      className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2"
      fill="none"
      stroke={colour}
      strokeWidth={1.5}
      data-score-mark={kind}
    >
      {round ? (
        <>
          <circle cx={c} cy={c} r={size / 2} />
          {double && <circle cx={c} cy={c} r={outer / 2} />}
        </>
      ) : (
        <>
          <rect x={c - size / 2} y={c - size / 2} width={size} height={size} rx={4} />
          {double && <rect x={c - outer / 2} y={c - outer / 2} width={outer} height={outer} rx={6} />}
        </>
      )}
    </svg>
  );
}
