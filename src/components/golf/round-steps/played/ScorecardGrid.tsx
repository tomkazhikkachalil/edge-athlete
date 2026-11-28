'use client';

import { puttTone, toneTextVar, toneVar } from '@/lib/golf/score-card';
import { holeDrops, nineStrokes, playedScoreName, scoreMark } from '@/lib/golf/played-entry';
import type { PlayedHole } from '@/lib/golf/played-scores';
import ScoreMark from '@/components/golf/scoring/ScoreMark';

/**
 * One nine of the card (Tom's played-round spec, Nov 28 2026 — D2): hole,
 * yards, par, the score cell with its mark, and putts. A score cell selects
 * its hole. It draws; the step holds the holes.
 *
 * `total` ("Out" / "In") is the tenth column of a large screen, where both
 * nines show at once; a phone carries the nine's total on its switch.
 */
export interface CardHoleFacts {
  hole: number;
  par: number;
  yardage?: number;
  /** The hole's stroke index, when the course's card has it. */
  handicap?: number;
}

interface ScorecardGridProps {
  /** This nine's hole numbers, in order. */
  numbers: readonly number[];
  facts: (hole: number) => CardHoleFacts;
  holes: readonly PlayedHole[];
  selected: number;
  onSelect: (hole: number) => void;
  total: 'Out' | 'In';
}

const ROW_LABEL = 'ea-mech-readout flex items-center text-[8px] font-medium uppercase tracking-[0.08em] !text-[color:var(--mech-label)]';

export default function ScorecardGrid({ numbers, facts, holes, selected, onSelect, total }: ScorecardGridProps) {
  const holeOf = (n: number) => holes.find(h => h.hole_number === n);
  const sum = numbers.length > 0 ? nineStrokes(holes, numbers[0], numbers[numbers.length - 1]) : null;
  const parSum = numbers.reduce((s, n) => s + facts(n).par, 0);

  return (
    <div className="ea-mech-played-card" data-played-nine={total.toLowerCase()}>
      {/* Hole numbers */}
      <span className={ROW_LABEL} aria-hidden="true" />
      {numbers.map(n => (
        <span key={n} className="ea-mech-readout h-4 text-center text-[11px] leading-4" style={{ color: n === selected ? 'var(--mech-accent-light)' : 'var(--mech-text-dim)' }}>{n}</span>
      ))}
      <span className="ea-mech-played-total ea-mech-readout h-4 text-center text-[9px] uppercase leading-4 !text-[color:var(--mech-label)]">{total}</span>

      {/* Yards */}
      <span className={ROW_LABEL} aria-hidden="true">Yds</span>
      {numbers.map(n => (
        <span key={n} className="ea-mech-readout h-3 text-center text-[9px] font-medium leading-3 !text-[color:var(--mech-label)]">{facts(n).yardage ?? ''}</span>
      ))}
      <span className="ea-mech-played-total" aria-hidden="true" />

      {/* Par */}
      <span className={ROW_LABEL} aria-hidden="true">Par</span>
      {numbers.map(n => (
        <span key={n} className="ea-mech-readout h-3 text-center text-[10px] font-medium leading-3 !text-[color:var(--mech-text-soft)]">{facts(n).par}</span>
      ))}
      <span className="ea-mech-played-total ea-mech-readout h-3 text-center text-[10px] font-medium leading-3 !text-[color:var(--mech-text-soft)]">{parSum}</span>

      {/* Score */}
      <span className={ROW_LABEL} aria-hidden="true">Scr</span>
      {numbers.map(n => {
        const hole = holeOf(n);
        const par = facts(n).par;
        const strokes = typeof hole?.strokes === 'number' && hole.strokes > 0 ? hole.strokes : null;
        const named = strokes !== null ? playedScoreName(strokes, par) : null;
        const drops = holeDrops(hole).length;
        const isSelected = n === selected;
        const putts = strokes !== null && typeof hole?.putts === 'number' ? hole.putts : null;
        return (
          <button
            key={n}
            type="button"
            onClick={() => onSelect(n)}
            aria-pressed={isSelected}
            aria-label={`Hole ${n}, par ${par}${strokes !== null ? `, ${strokes} strokes, ${named?.name}` : ', no score'}${putts !== null ? `, ${putts} putts` : ''}${drops > 0 ? `, ${drops} drop${drops === 1 ? '' : 's'}` : ''}`}
            data-played-cell={n}
            {...(strokes !== null ? { 'data-scored': String(strokes) } : {})}
            className="ea-mech-played-cell ea-mech-btn relative flex h-11 min-w-0 items-center justify-center overflow-visible rounded-lg"
            style={isSelected ? { boxShadow: 'inset 0 0 0 2px var(--mech-selected-border), 0 0 10px var(--mech-selected-glow)' } : undefined}
          >
            {named && <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg" style={{ backgroundColor: toneVar(named.tone), opacity: 0.14 }} />}
            {named && strokes !== null && <ScoreMark kind={scoreMark(strokes, par)} size={22} colour={toneVar(named.tone)} />}
            <span className="ea-mech-readout relative text-[15px] leading-none" style={named ? { color: toneTextVar(named.tone) } : undefined}>{strokes ?? ''}</span>
            {drops > 0 && <span aria-hidden="true" className="absolute right-[3px] top-[3px] h-1.5 w-1.5 rounded-full" style={{ backgroundColor: 'var(--mech-danger)', boxShadow: '0 0 6px var(--mech-danger)' }} data-played-drop-dot="" />}
          </button>
        );
      })}
      <span className="ea-mech-played-total ea-mech-readout flex h-11 items-center justify-center text-[14px]" style={{ color: 'var(--mech-accent-light)' }} data-played-nine-total={total.toLowerCase()}>{sum ?? ''}</span>

      {/* Putts */}
      <span className={ROW_LABEL} aria-hidden="true">Put</span>
      {numbers.map(n => {
        const hole = holeOf(n);
        const recorded = typeof hole?.strokes === 'number' && hole.strokes > 0;
        const putts = typeof hole?.putts === 'number' ? hole.putts : null;
        return (
          <span key={n} className="ea-mech-readout h-4 text-center text-[11px] leading-4" style={putts !== null ? { color: toneTextVar(puttTone(putts)), opacity: recorded ? 1 : 0.55 } : undefined} data-played-putts={n}>{putts ?? ''}</span>
        );
      })}
      <span className="ea-mech-played-total" aria-hidden="true" />
    </div>
  );
}
