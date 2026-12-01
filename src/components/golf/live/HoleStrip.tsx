'use client';

import { useEffect, useRef } from 'react';
import ScoreMark from '@/components/golf/scoring/ScoreMark';
import { toneTextVar, toneVar } from '@/lib/golf/score-card';
import type { StripCell } from '@/lib/golf/live-stage';

/**
 * The hole strip under the stage (Tom's live stage spec, Dec 1 2026 — D): the
 * followed player's card, one cell per hole of the round, scrolling sideways.
 * A played hole wears its score colour inside (a 12 % fill, the number, the
 * paper card's mark); the border is never the score's. The hole being played
 * has the live ring, and is kept in view.
 */
export default function HoleStrip({ cells, playerName, live }: { cells: readonly StripCell[]; playerName: string; live: boolean }) {
  const ref = useRef<HTMLOListElement>(null);
  const current = cells.find(c => c.current)?.hole ?? null;
  useEffect(() => {
    if (current === null) return;
    const el = ref.current?.querySelector<HTMLElement>(`[data-strip-hole="${current}"]`);
    // The strip's own scroll only: never the page's.
    const strip = ref.current;
    if (!el || !strip) return;
    const target = el.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2;
    strip.scrollTo({ left: Math.max(0, target), behavior: 'smooth' });
  }, [current, cells.length]);

  return (
    <ol ref={ref} className="live-stage-strip ea-mech-scroll flex shrink-0 gap-1 overflow-x-auto px-3" aria-label={`${playerName}, hole by hole`} data-scroll-x="" data-live-strip="">
      {cells.map(c => {
        const colour = toneVar(c.tone);
        const double = c.mark === 'double-circle' || c.mark === 'double-square';
        return (
          <li
            key={c.hole}
            className="live-stage-cell relative flex h-[38px] w-[34px] shrink-0 flex-col items-center rounded-lg"
            data-strip-hole={c.hole}
            data-current={c.current && live ? '' : undefined}
            {...(c.strokes !== null ? { 'data-scored': String(c.strokes) } : {})}
            aria-label={`Hole ${c.hole}${c.strokes !== null ? `, ${c.strokes}` : c.current ? ', playing now' : ', not played'}`}
          >
            {c.strokes !== null && <span aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-lg" style={{ backgroundColor: colour, opacity: 0.12 }} />}
            <span aria-hidden="true" className="ea-mech-readout relative mt-[3px] text-[7px] font-medium leading-[8px] !text-[color:var(--mech-final-dim)]">{c.hole}</span>
            <span aria-hidden="true" className="relative flex min-h-0 w-full flex-1 items-center justify-center">
              {c.strokes !== null && (
                <>
                  <ScoreMark kind={c.mark} size={double ? 13 : 17} colour={colour} />
                  <span className="ea-mech-readout relative text-[12px] leading-none" style={{ color: toneTextVar(c.tone) }}>{c.strokes}</span>
                </>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
