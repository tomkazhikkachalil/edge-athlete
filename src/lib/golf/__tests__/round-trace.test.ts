import { describe, expect, it } from 'vitest';
import { TRACE_DROP, TRACE_RISE, traceAlt, traceBar, traceBars } from '../round-trace';
import { totalTone } from '../score-card';
import { handicapAngle, handicapReadout } from '../dial';

describe('traceBar — one bar per hole, the direction is the signal', () => {
  it('under par rises: birdie 8, eagle or better the full rise, in gold', () => {
    expect(traceBar({ strokes: 3, par: 4 })).toEqual({ kind: 'up', height: 8, tone: 'good' });
    expect(traceBar({ strokes: 3, par: 5 })).toEqual({ kind: 'up', height: TRACE_RISE, tone: 'great' });
    expect(traceBar({ strokes: 1, par: 4 })).toEqual({ kind: 'up', height: TRACE_RISE, tone: 'great' });
  });
  it('a par is a tick on the line', () => {
    expect(traceBar({ strokes: 4, par: 4 })).toEqual({ kind: 'par', height: 3, tone: 'good' });
  });
  it('over par drops: bogey 5 plain, double 8 warn, worse the full drop in red', () => {
    expect(traceBar({ strokes: 5, par: 4 })).toEqual({ kind: 'down', height: 5, tone: 'text' });
    expect(traceBar({ strokes: 6, par: 4 })).toEqual({ kind: 'down', height: 8, tone: 'warn' });
    expect(traceBar({ strokes: 7, par: 4 })).toEqual({ kind: 'down', height: TRACE_DROP, tone: 'bad' });
    expect(traceBar({ strokes: 9, par: 3 })).toEqual({ kind: 'down', height: TRACE_DROP, tone: 'bad' });
  });
  it('an unplayed hole, a missing hole and a hole with no par are empty', () => {
    for (const h of [null, undefined, { par: 4 }, { strokes: null, par: 4 }, { strokes: 4, par: 0 }]) {
      expect(traceBar(h).kind).toBe('none');
    }
  });
});

describe('traceBars — always a full strip', () => {
  it('pads a nine to 18 columns, and never cuts a longer card', () => {
    const nine = Array.from({ length: 9 }, () => ({ strokes: 4, par: 4 }));
    const bars = traceBars(nine);
    expect(bars).toHaveLength(18);
    expect(bars.slice(9).every(b => b.kind === 'none')).toBe(true);
    expect(traceBars(nine, 9)).toHaveLength(9);
    expect(traceBars([...nine, ...nine, ...nine], 18)).toHaveLength(27);
  });
});

describe('traceAlt — the text a reader gets in place of the bars', () => {
  it('counts each kind and says which way is good', () => {
    const holes = [
      { strokes: 3, par: 5 }, { strokes: 3, par: 4 }, { strokes: 4, par: 4 }, { strokes: 4, par: 4 },
      { strokes: 5, par: 4 }, { strokes: 7, par: 4 }, { strokes: null, par: 3 },
    ];
    expect(traceAlt(holes)).toBe('Hole by hole: 1 eagle or better, 1 birdie, 2 pars, 1 bogey, 1 double or worse. Bars above the line are under par.');
  });
  it('says so when nothing is scored', () => {
    expect(traceAlt([])).toBe('No holes scored yet');
    expect(traceAlt([{ par: 4 }])).toBe('No holes scored yet');
  });
});

describe('totalTone — a round total is never red', () => {
  it('good when even or under, plain text when over or unknown', () => {
    expect(totalTone(-3)).toBe('good');
    expect(totalTone(0)).toBe('good');
    expect(totalTone(1)).toBe('text');
    expect(totalTone(22)).toBe('text');
    expect(totalTone(null)).toBe('text');
    expect(totalTone(undefined)).toBe('text');
  });
});

describe('the handicap dial — 36 down to 0, lower is clockwise', () => {
  it('the ends, the middle, and beyond them', () => {
    expect(handicapAngle(36)).toBe(-135);
    expect(handicapAngle(0)).toBe(135);
    expect(handicapAngle(18)).toBe(0);
    expect(handicapAngle(54)).toBe(-135);
    expect(handicapAngle(-2.1)).toBe(135);
    expect(handicapAngle(9)).toBeGreaterThan(handicapAngle(18));
  });
  it('no index rests at the start and reads as a dash', () => {
    expect(handicapAngle(null)).toBe(-135);
    expect(handicapAngle(NaN)).toBe(-135);
    expect(handicapReadout(null)).toBe('—');
    expect(handicapReadout(undefined)).toBe('—');
  });
  it('one decimal, and a plus handicap wears its plus', () => {
    expect(handicapReadout(7.44)).toBe('7.4');
    expect(handicapReadout(12)).toBe('12.0');
    expect(handicapReadout(-1.25)).toBe('+1.3');
  });
});
