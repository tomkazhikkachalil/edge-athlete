import { toneVar } from '@/lib/golf/score-card';
import { TRACE_DROP, TRACE_RISE, traceAlt, traceBars, type TraceHole } from '@/lib/golf/round-trace';

/**
 * The round trace (after-the-round spec, Dec 10 2026 — C2): a strip of bars,
 * one per hole, on a middle baseline. Under par rises with a rounded top,
 * over par drops with square ends, a par is a tick, an unplayed hole is
 * empty. Shown wherever a round is listed. Inside `.ea-mech`.
 *
 * The strip is a picture with a text alternative (the counts, and that above
 * the line is under par); colour is never the only signal, the direction is.
 */
interface RoundTraceProps {
  /** The holes in playing order; a missing or unscored hole is an empty column. */
  holes: ReadonlyArray<TraceHole | null | undefined>;
  /** Columns drawn (18; a nine still sits on an 18 strip unless told 9). */
  columns?: number;
  className?: string;
}

const HEIGHT = TRACE_RISE + TRACE_DROP + 1;

export default function RoundTrace({ holes, columns, className = '' }: RoundTraceProps) {
  const bars = traceBars(holes, columns);
  return (
    <div
      role="img"
      aria-label={traceAlt(holes)}
      data-round-trace=""
      className={`grid gap-[2px] w-full ${className}`}
      style={{ gridTemplateColumns: `repeat(${bars.length}, minmax(0, 1fr))`, height: HEIGHT }}
    >
      {bars.map((bar, i) => (
        <span key={i} className="relative block h-full" data-trace-bar={bar.kind}>
          {bar.kind === 'par' && (
            <span
              className="absolute inset-x-0 block"
              style={{ top: TRACE_RISE - 1, height: bar.height, backgroundColor: toneVar(bar.tone), opacity: 0.75 }}
            />
          )}
          {bar.kind === 'up' && (
            <span
              className="absolute inset-x-0 block rounded-t-[2px]"
              style={{ bottom: TRACE_DROP + 1, height: bar.height, backgroundColor: toneVar(bar.tone) }}
            />
          )}
          {bar.kind === 'down' && (
            <span
              className="absolute inset-x-0 block"
              style={{ top: TRACE_RISE, height: bar.height, backgroundColor: toneVar(bar.tone) }}
            />
          )}
        </span>
      ))}
    </div>
  );
}
