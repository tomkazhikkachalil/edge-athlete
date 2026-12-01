'use client';

import { useRef, useState } from 'react';
import MediaTile from '@/components/media/MediaTile';
import VideoFrame from '@/components/media/VideoFrame';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/golf/scoring/icons';

/**
 * The cover on the round plate (Tom's final preview spec, Nov 30 2026 — C1):
 * the post's media, the first item first, swiped left and right. A plain
 * scroll-snap row, so a finger, a trackpad and the arrow keys all move it the
 * browser's own way; the arrows are a large screen's (shown on hover).
 *
 * The first item wears "COVER"; with more than one, a count and a row of
 * dots follow the item in view. A video plays in place (`VideoFrame`, the
 * one video renderer). The fade at the foot blends the picture into the
 * plate's details.
 */
export interface CoverItem {
  id: string;
  url: string;
  type: 'image' | 'video';
  posterUrl?: string | null;
  durationSeconds?: number | null;
}

export default function CoverCarousel({ items }: { items: readonly CoverItem[] }) {
  const trackRef = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const index = Math.min(at, Math.max(0, items.length - 1));
  const many = items.length > 1;

  const go = (to: number) => {
    const track = trackRef.current;
    if (!track) return;
    const next = Math.min(items.length - 1, Math.max(0, to));
    track.scrollTo({ left: next * track.clientWidth, behavior: 'smooth' });
  };

  return (
    <div className="ea-mech-final-cover group relative" data-final-cover="" data-final-cover-at={index + 1} data-final-cover-count={items.length}>
      <div
        ref={trackRef}
        role="group"
        aria-roledescription="carousel"
        aria-label={many ? `Media, ${index + 1} of ${items.length}` : 'Cover'}
        tabIndex={many ? 0 : -1}
        className="ea-mech-final-cover-track flex h-full w-full snap-x snap-mandatory overflow-x-auto overscroll-x-contain"
        data-scroll-x=""
        onScroll={e => {
          const el = e.currentTarget;
          if (el.clientWidth > 0) setAt(Math.round(el.scrollLeft / el.clientWidth));
        }}
        onKeyDown={e => {
          if (e.key === 'ArrowLeft') { e.preventDefault(); go(index - 1); }
          if (e.key === 'ArrowRight') { e.preventDefault(); go(index + 1); }
        }}
      >
        {items.map((item, i) => (
          <div key={item.id} className="relative h-full w-full shrink-0 snap-center" data-final-cover-item={item.type}>
            {item.type === 'image' ? (
              <MediaTile src={item.url} kind="image" alt={`Photo ${i + 1}`} className="h-full w-full" sizes="(max-width: 899px) 100vw, 440px" />
            ) : (
              <VideoFrame src={item.url} poster={item.posterUrl ?? undefined} durationSeconds={item.durationSeconds} playable alt={`Video ${i + 1}`} className="h-full w-full" sizes="(max-width: 899px) 100vw, 440px" />
            )}
          </div>
        ))}
      </div>

      {/* The fade into the details below; taps pass through it. */}
      <span aria-hidden="true" className="ea-mech-final-cover-fade pointer-events-none absolute inset-x-0 bottom-0 h-16" />

      <span
        aria-hidden="true"
        className="ea-mech-readout pointer-events-none absolute left-2.5 top-2.5 rounded-[5px] px-1.5 text-[8px] leading-4 tracking-[0.08em] transition-opacity duration-200"
        style={{ backgroundColor: 'var(--mech-cover-tag)', color: 'var(--mech-gold)', opacity: index === 0 ? 1 : 0 }}
        data-final-cover-tag=""
      >
        COVER
      </span>

      {many && (
        <>
          <span className="ea-mech-readout pointer-events-none absolute right-2.5 top-2.5 rounded-[10px] px-2 text-[10px] leading-5 !text-white" style={{ backgroundColor: 'var(--mech-cover-tag)' }} data-final-cover-counter="">
            {index + 1}/{items.length}
          </span>
          <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-2.5 flex items-center justify-center gap-1.5">
            {items.map((item, i) => (
              <span key={item.id} className="h-1.5 w-1.5 rounded-full bg-white transition-opacity duration-200" style={{ opacity: i === index ? 1 : 0.35 }} />
            ))}
          </span>
          <button type="button" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Previous" className="ea-mech-final-cover-arrow left-2" data-final-cover-prev="">
            <ChevronLeftIcon size={16} />
          </button>
          <button type="button" onClick={() => go(index + 1)} disabled={index === items.length - 1} aria-label="Next" className="ea-mech-final-cover-arrow right-2" data-final-cover-next="">
            <ChevronRightIcon size={16} />
          </button>
        </>
      )}
    </div>
  );
}
