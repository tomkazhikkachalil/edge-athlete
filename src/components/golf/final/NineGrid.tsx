import ScoreMark from '@/components/golf/scoring/ScoreMark';
import { toneTextVar, toneVar } from '@/lib/golf/score-card';
import type { PreviewNine } from '@/lib/golf/final-preview';

/**
 * One nine of a player's card on the final preview (Tom's spec, Nov 30 2026
 * — D2): the hole numbers over the scores, and the nine's strokes under
 * "Out" or "In". Read only. A played hole wears its score colour (a 12 %
 * fill, the number) and the paper card's mark; a hole not played is an empty
 * cell. No par row: the colour and the mark say how the hole went.
 */
export default function NineGrid({ nine, playerName, currentHole = null }: { nine: PreviewNine; playerName: string; /** The hole being played (a live round): its cell wears the live ring. */ currentHole?: number | null }) {
  const words = nine.cells.map(c => (c.strokes === null ? `hole ${c.hole} not played` : `hole ${c.hole}, ${c.strokes}`)).join('; ');
  return (
    <div
      role="img"
      aria-label={`${playerName}, ${nine.label === 'Out' ? 'front nine' : 'back nine'}: ${words}${nine.total !== null ? `. ${nine.label} ${nine.total}` : ''}`}
      className="ea-mech-final-nine"
      data-final-nine={nine.label.toLowerCase()}
    >
      {nine.cells.map(c => (
        <span key={`n${c.hole}`} aria-hidden="true" className="ea-mech-readout text-center text-[9px] font-medium leading-3 !text-[color:var(--mech-final-dim)]">{c.hole}</span>
      ))}
      <span aria-hidden="true" className="ea-mech-micro text-center !text-[9px] !leading-3 !tracking-[0.12em]">{nine.label}</span>

      {nine.cells.map(c => {
        const colour = toneVar(c.tone);
        // A double mark's second line sits 4 px outside the first: both fit the cell.
        const double = c.mark === 'double-circle' || c.mark === 'double-square';
        return (
          <span
            key={c.hole}
            aria-hidden="true"
            className="ea-mech-final-cell relative flex h-8 min-w-0 items-center justify-center rounded-[7px]"
            data-final-cell={c.hole}
            data-current={currentHole === c.hole ? '' : undefined}
            {...(c.strokes !== null ? { 'data-scored': String(c.strokes) } : {})}
          >
            {c.strokes !== null && (
              <>
                <span className="pointer-events-none absolute inset-0 rounded-[7px]" style={{ backgroundColor: colour, opacity: 0.12 }} />
                <ScoreMark kind={c.mark} size={double ? 15 : 19} colour={colour} />
                <span className="ea-mech-readout relative text-[13px] leading-none" style={{ color: toneTextVar(c.tone) }}>{c.strokes}</span>
              </>
            )}
          </span>
        );
      })}
      <span aria-hidden="true" className="ea-mech-readout flex h-8 items-center justify-center text-[14px]" data-final-nine-total={nine.label.toLowerCase()}>{nine.total ?? ''}</span>
    </div>
  );
}
