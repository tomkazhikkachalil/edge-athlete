'use client';

/**
 * A lift's line (Training tab redesign, Task B, Dec 15 2026): one point per
 * session, the heaviest set of each, oldest at the left. The best point is
 * gold. A point is a button (a 44 px target over an 8 px dot) that opens the
 * workout it stands for. One session draws one dot and no line.
 */

export interface LiftChartPoint {
  /** The workout the point opens. */
  id: string;
  value: number;
  /** "Dec 10" — the point's date, for its name. */
  day: string;
  /** "200 lbs" — the value as text. */
  text: string;
}

const W = 320;
const H = 132;
const PAD_X = 14;
const PAD_TOP = 16;
const PAD_BOTTOM = 12;

export default function LiftChart({
  points,
  topIndex,
  label,
  onOpen,
  second,
}: {
  points: readonly LiftChartPoint[];
  topIndex: number;
  label: string;
  onOpen?: (id: string) => void;
  /** A dashed second line, one value a point (null where there is none): body weight ("Show weight on lift charts"). On its own scale. */
  second?: ReadonlyArray<number | null>;
}) {
  if (points.length === 0) return null;
  // The second line has its own scale (it is another quantity): what it shows is its shape against the lift's.
  const seconds = (second ?? []).filter((v): v is number => v !== null);
  const sMin = Math.min(...seconds);
  const sMax = Math.max(...seconds);
  let pen = false;
  const dashed =
    second && seconds.length > 1 && points.length > 1
      ? second
          .map((v, i) => {
            if (v === null) {
              pen = false;
              return '';
            }
            const at = `${(PAD_X + (i * (W - 2 * PAD_X)) / (points.length - 1)).toFixed(1)} ${(sMax === sMin ? H / 2 : PAD_TOP + (1 - (v - sMin) / (sMax - sMin)) * (H - PAD_TOP - PAD_BOTTOM)).toFixed(1)}`;
            const cmd = `${pen ? 'L' : 'M'}${at}`;
            pen = true;
            return cmd;
          })
          .join(' ')
      : '';
  const values = points.map(p => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (i: number) => (points.length === 1 ? W / 2 : PAD_X + (i * (W - 2 * PAD_X)) / (points.length - 1));
  const y = (v: number) => (max === min ? H / 2 : PAD_TOP + (1 - (v - min) / span) * (H - PAD_TOP - PAD_BOTTOM));
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const area = `${line} L${x(points.length - 1).toFixed(1)} ${H} L${x(0).toFixed(1)} ${H} Z`;
  return (
    // A set height (the line stretches sideways only): at 1280 px a width-led height made the chart 400 px tall.
    <div className="relative h-[132px] w-full sm:h-[200px]" data-lift-chart={points.length}>
      <svg viewBox={`0 0 ${W} ${H}`} className="absolute inset-0 h-full w-full" role="img" aria-label={label} preserveAspectRatio="none">
        {points.length > 1 && (
          <>
            <path d={area} fill="var(--gym-primary)" opacity={0.12} />
            <path d={line} fill="none" stroke="var(--gym-primary)" strokeWidth={2.5} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
          </>
        )}
        {dashed && <path d={dashed} fill="none" stroke="var(--mech-label)" strokeWidth={2} strokeDasharray="5 4" strokeLinejoin="round" vectorEffect="non-scaling-stroke" data-lift-chart-weight="" />}
      </svg>
      {points.map((p, i) => {
        const best = i === topIndex;
        const dot = (
          <span
            className="block rounded-full"
            style={{
              width: best ? 12 : 8,
              height: best ? 12 : 8,
              backgroundColor: best ? 'var(--mech-gold)' : 'var(--gym-primary)',
              boxShadow: best ? '0 0 0 2px var(--gym-on-gold, #1a1a1a)' : '0 0 0 2px var(--mech-panel, #ffffff)',
            }}
          />
        );
        const place = { left: `${(x(i) / W) * 100}%`, top: `${(y(p.value) / H) * 100}%` } as const;
        const cls = 'absolute flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full';
        // Many sessions: the targets overlap, and the later one is on top; every point stays reachable by keyboard.
        return onOpen ? (
          <button key={p.id} type="button" onClick={() => onOpen(p.id)} aria-label={`${p.day}: ${p.text}${best ? ', the best in range' : ''}. Open the workout.`} className={cls} style={place} data-lift-point={p.id} data-lift-point-best={best ? '' : undefined}>
            {dot}
          </button>
        ) : (
          <span key={p.id} className={cls} style={place} data-lift-point={p.id} data-lift-point-best={best ? '' : undefined} aria-hidden="true">
            {dot}
          </span>
        );
      })}
    </div>
  );
}
