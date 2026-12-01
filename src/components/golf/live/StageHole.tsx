'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { projectHoleStage } from '@/lib/golf/hole-stage-svg';

/**
 * The hole on the live stage (Tom's live stage spec, Dec 1 2026 — C1): drawn
 * from what the course's map data holds, on the dark green gradient. The
 * line of play, the green's outline when there is one, a tee mark and a flag
 * on the green's centre, turned so the tee is at the bottom. The data has no
 * fairway, bunker, water or pin, and no shot or ball, so none is drawn.
 *
 * No map data for the hole: the gradient alone (the stage's own title says
 * the hole number). When the hole changes, the new drawing fades in over the
 * old one (300 ms).
 *
 * The lines are OpenStreetMap's: wherever one is drawn, its credit shows.
 */
export interface StageHoleShape {
  line?: ReadonlyArray<readonly [number, number]> | null;
  ring?: ReadonlyArray<readonly [number, number]> | null;
}

/** The room the stage's own overlays take, in px: the drawing stays clear of them. */
const INSET = { top: 96, right: 66, bottom: 132, left: 110 };

export default function StageHole({ hole, shape }: { hole: number | null; shape: StageHoleShape | null }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number } | null>(null);
  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const measure = () => setBox({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A short stage (a small phone, landscape) gives the drawing what room there is.
  const inset = box && box.height < 320 ? { top: 56, right: 112, bottom: 64, left: 112 } : INSET;
  const drawing = box && shape ? projectHoleStage({ line: shape.line, ring: shape.ring, width: box.width, height: box.height, inset }) : null;

  return (
    <div ref={boxRef} className="live-stage-map absolute inset-0 overflow-hidden" data-stage-hole={hole ?? ''} data-stage-drawn={drawing ? (drawing.path ? 'line' : 'green') : 'none'}>
      {drawing && (
        // Keyed by the hole: a new hole mounts a new drawing, which fades in.
        <svg key={hole ?? 'none'} viewBox={drawing.viewBox} className="live-stage-drawing absolute inset-0 h-full w-full" aria-hidden="true" focusable="false">
          {drawing.green && <path d={drawing.green} className="live-stage-green" />}
          {drawing.path && <path d={drawing.path} className="live-stage-band" fill="none" />}
          {drawing.path && <path d={drawing.path} className="live-stage-line" fill="none" />}
          {drawing.tee && <rect x={drawing.tee.x - 5} y={drawing.tee.y - 3} width={10} height={6} rx={2} className="live-stage-tee" />}
          <g transform={`translate(${drawing.flag.x} ${drawing.flag.y})`}>
            <circle r={2.5} className="live-stage-cup" />
            <path d="M0 0V-16" className="live-stage-pin" fill="none" />
            <path d="M0 -16 9 -12.5 0 -9Z" className="live-stage-flag" />
          </g>
        </svg>
      )}
      {drawing && (
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noopener noreferrer"
          className="live-stage-credit absolute bottom-[2px] left-[12px] z-[2] rounded px-[4px] text-[8px] leading-[13px]"
          data-stage-credit=""
        >
          © OpenStreetMap contributors
        </a>
      )}
    </div>
  );
}
