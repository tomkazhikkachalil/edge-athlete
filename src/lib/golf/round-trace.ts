// ── The round trace (Tom's after-the-round spec, Dec 10 2026 — C2) ───────────
// Pure. One bar per hole on a middle baseline: under par rises, over par
// drops, a par is a tick, an unplayed hole is empty. The heights are the
// spec's, in px; the tone is the score's own (score-card.ts), so the trace
// speaks the same colour language as every score cell.

import { scoreName, type ScoreTone } from './score-card';

export interface TraceHole {
  strokes?: number | null;
  par: number;
}

export type TraceBarKind = 'none' | 'par' | 'up' | 'down';

export interface TraceBar {
  kind: TraceBarKind;
  /** px from the baseline (a par's tick is its whole height). */
  height: number;
  tone: ScoreTone;
}

/** The most a bar rises above, and drops below, the baseline. */
export const TRACE_RISE = 11;
export const TRACE_DROP = 10;
export const TRACE_TICK = 3;
export const TRACE_COLUMNS = 18;

/** One hole's bar. Birdie 8 up, eagle or better 11 up; bogey 5 down,
 *  double 8 down, triple or worse 10 down. */
export function traceBar(hole: TraceHole | null | undefined): TraceBar {
  if (!hole || typeof hole.strokes !== 'number' || !(hole.par > 0)) return { kind: 'none', height: 0, tone: 'text' };
  const diff = hole.strokes - hole.par;
  const tone = scoreName(hole.strokes, hole.par).tone;
  if (diff === 0) return { kind: 'par', height: TRACE_TICK, tone };
  if (diff < 0) return { kind: 'up', height: diff <= -2 ? TRACE_RISE : 8, tone };
  return { kind: 'down', height: diff === 1 ? 5 : diff === 2 ? 8 : TRACE_DROP, tone };
}

/** The bars of a round, padded with empty columns to `columns`. */
export function traceBars(holes: ReadonlyArray<TraceHole | null | undefined>, columns: number = TRACE_COLUMNS): TraceBar[] {
  const n = Math.max(columns, holes.length);
  return Array.from({ length: n }, (_, i) => traceBar(holes[i]));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a reader who cannot see the bars is told: the counts, and which way
 *  is good. Empty when no hole is scored. */
export function traceAlt(holes: ReadonlyArray<TraceHole | null | undefined>): string {
  let eagles = 0;
  let birdies = 0;
  let pars = 0;
  let bogeys = 0;
  let worse = 0;
  for (const h of holes) {
    if (!h || typeof h.strokes !== 'number' || !(h.par > 0)) continue;
    const d = h.strokes - h.par;
    if (d <= -2) eagles += 1;
    else if (d === -1) birdies += 1;
    else if (d === 0) pars += 1;
    else if (d === 1) bogeys += 1;
    else worse += 1;
  }
  const parts: string[] = [];
  if (eagles) parts.push(plural(eagles, 'eagle or better', 'eagles or better'));
  if (birdies) parts.push(plural(birdies, 'birdie', 'birdies'));
  if (pars) parts.push(plural(pars, 'par', 'pars'));
  if (bogeys) parts.push(plural(bogeys, 'bogey', 'bogeys'));
  if (worse) parts.push(plural(worse, 'double or worse', 'doubles or worse'));
  if (parts.length === 0) return 'No holes scored yet';
  return `Hole by hole: ${parts.join(', ')}. Bars above the line are under par.`;
}
