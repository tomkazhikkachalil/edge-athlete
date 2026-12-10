import { DIAL_SWEEP_START, dialPoint, handicapAngle, handicapReadout } from '@/lib/golf/dial';

/**
 * The handicap dial (after-the-round spec, Dec 10 2026 — C4): the course
 * step's gauge (DialCluster) read as a handicap. A 270° sweep with ticks, a
 * purple arc at the low-handicap end, a needle; the number sits in the open
 * bottom with its label under it. The scale runs 36 down to 0, so a lower
 * handicap moves the needle clockwise. Inside `.ea-mech`.
 *
 * The drawing is decorative: the number and the label are the text.
 */
interface HandicapDialProps {
  index: number | null | undefined;
  /** Under the number. "HCP EST" unless the caller has its own words. */
  label?: string;
  /** The drawing's width in px (the height follows). */
  size?: number;
  className?: string;
}

const CX = 54;
const CY = 50;
const TICKS = Array.from({ length: 19 }, (_, i) => DIAL_SWEEP_START + i * 15);
const LOW_FROM = dialPoint(CX, CY, 47, 90);
const LOW_TO = dialPoint(CX, CY, 47, 135);

export default function HandicapDial({ index, label = 'HCP EST', size = 132, className = '' }: HandicapDialProps) {
  const angle = handicapAngle(index);
  return (
    <div
      className={`relative shrink-0 ${className}`}
      style={{ width: size }}
      data-handicap-dial=""
      data-dial-angle={Math.round(angle)}
    >
      <svg viewBox="0 0 108 92" className="block w-full h-auto" aria-hidden="true" focusable="false">
        {TICKS.map(deg => {
          const major = (deg - DIAL_SWEEP_START) % 45 === 0;
          const a = dialPoint(CX, CY, major ? 35 : 40, deg);
          const b = dialPoint(CX, CY, 44, deg);
          return (
            <line
              key={deg}
              x1={a.x}
              y1={a.y}
              x2={b.x}
              y2={b.y}
              stroke={major ? 'var(--mech-text-soft)' : 'var(--mech-tick)'}
              strokeWidth={major ? 1.5 : 1}
              strokeLinecap="round"
            />
          );
        })}
        {/* The low-handicap end: the last eighth of the sweep. */}
        <path
          d={`M ${LOW_FROM.x} ${LOW_FROM.y} A 47 47 0 0 1 ${LOW_TO.x} ${LOW_TO.y}`}
          fill="none"
          stroke="var(--mech-progress-current)"
          strokeWidth={2}
          strokeLinecap="round"
        />
        <line
          x1={CX}
          y1={CY + 6}
          x2={CX}
          y2={CY - 36}
          stroke="var(--mech-accent-light)"
          strokeWidth={2}
          strokeLinecap="round"
          style={{
            transform: `rotate(${angle}deg)`,
            transformOrigin: `${CX}px ${CY}px`,
            transition: 'transform 560ms var(--mech-spring)',
          }}
          data-dial-needle=""
        />
        <circle cx={CX} cy={CY} r={4} fill="var(--mech-progress-empty)" stroke="var(--mech-chevron)" strokeWidth={1} />
      </svg>
      {/* The number in the open bottom of the sweep. */}
      <div className="absolute inset-x-0 bottom-0 flex flex-col items-center">
        <span className="ea-mech-readout leading-none" style={{ fontSize: Math.round(size * 0.2) }} data-handicap-value="">
          {handicapReadout(index)}
        </span>
        <span className="ea-mech-micro mt-0.5 whitespace-nowrap">{label}</span>
      </div>
    </div>
  );
}
