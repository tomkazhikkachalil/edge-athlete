'use client';

import Link from 'next/link';
import RoundTrace from '@/components/golf/RoundTrace';
import { AvatarImage } from '@/components/OptimizedImage';
import { formatCardDate } from '@/components/StatHighlightCard';
import { getInitials } from '@/lib/formatters';
import { toneVar, totalTone } from '@/lib/golf/score-card';
import type { TraceHole } from '@/lib/golf/round-trace';
import type { StatHighlights, StatPlayer } from '@/lib/sports/post-stat-highlights';

/**
 * A golf post's round panel on the feed (after-the-round spec, Dec 10 2026 —
 * D4): a recessed slot with one line per player — avatar, name, the round
 * trace under the name, to par large and strokes small — and two keys under
 * the lines, Details and Scorecard, split by a hairline.
 *
 * It draws what StatHighlightCard drew for golf, from the same builder
 * (`buildStatHighlights`); nothing about what a post says changed:
 *   · the players, in the round's own order, with "13 of 18 holes" under a
 *     name when players are at different holes;
 *   · the two ways into the detail, opening the same places as before (their
 *     accessible names are still "View details" and "View full scorecard");
 *   · a solo round's support numbers (fairways, greens, putts);
 *   · each name is a link to that player's profile (R2: the "with" line that
 *     used to carry those links is gone from golf posts).
 * With no media above it (`showCourse`), the course line leads the panel.
 */
interface GolfPostPanelProps {
  highlights: StatHighlights;
  /** No media on the post: the course and its context line open the panel. */
  showCourse: boolean;
  viewerId?: string | null;
  /** Opens the detail (a shared round: the scorecard dialog; a solo round: the inline card). */
  onExpand?: () => void;
  /** Solo rounds toggle an inline disclosure; shared rounds open a dialog and leave this undefined. */
  expanded?: boolean;
}

function toParText(toPar: number): string {
  if (toPar === 0) return 'E';
  return toPar > 0 ? `+${toPar}` : `−${Math.abs(toPar)}`;
}

/** The player's holes laid on an 18 strip by hole number (a back nine sits on the right half). */
function traceHoles(player: StatPlayer): TraceHole[] {
  const strip: TraceHole[] = [];
  for (const h of player.holes) {
    if (h.hole >= 1 && h.hole <= 18 && typeof h.par === 'number') strip[h.hole - 1] = { strokes: h.strokes, par: h.par };
  }
  return strip;
}

/**
 * Over a golf post's lead media (D4, block 2): a dark fade at the bottom; the
 * course and its context line bottom left; bottom right a dark plate with the
 * owner's strokes and the score to par beside them. Contrast never relies on
 * the photo: the fade and the plate are always painted. The same in both
 * themes (a picture is).
 */
export function GolfMediaPlate({ highlights, ownerId }: { highlights: StatHighlights; ownerId?: string | null }) {
  const { moment, date, meta, players, hero } = highlights;
  const contextLine = [...(meta ?? []), date ? formatCardDate(date) : null].filter(Boolean).join(' · ');
  const owner = (players ?? []).find(p => !!ownerId && p.profileId === ownerId) ?? (players ?? [])[0] ?? null;
  return (
    <div className="ea-golf-media-fade pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 px-3.5 pb-3 pt-16" data-golf-media-plate="">
      <div className="min-w-0">
        <p className="truncate text-[15px] font-semibold text-white">{moment}</p>
        {/* Tighter tracking than a label's: the whole line fits beside the score plate at 360 px. */}
        {contextLine && <p className="ea-mech-micro ea-golf-media-line mt-0.5 truncate !tracking-[0.04em]">{contextLine}</p>}
      </div>
      <div className="ea-golf-media-score flex shrink-0 items-baseline gap-2 rounded-xl px-3 py-2">
        <span className="ea-mech-readout text-[34px] leading-none text-white">{owner ? owner.score : hero.value}</span>
        {owner && owner.toPar !== null && <span className="ea-mech-readout text-[14px] leading-none" style={{ color: owner.toPar <= 0 ? 'var(--mech-map-mint)' : undefined }}>{toParText(owner.toPar)}</span>}
      </div>
    </div>
  );
}

export default function GolfPostPanel({ highlights, showCourse, viewerId, onExpand, expanded }: GolfPostPanelProps) {
  const { moment, date, meta, players, support, hero, heroToPar } = highlights;
  const contextLine = [...(meta ?? []), date ? formatCardDate(date) : null].filter(Boolean).join(' · ');
  const roster = players ?? [];
  const dialog = expanded === undefined;

  return (
    <div className="ea-mech mt-2" data-golf-post-panel="">
      <div className="ea-mech-recess rounded-2xl">
        {showCourse && (
          <div className="px-3.5 pt-3" data-golf-post-course="">
            <p className="truncate text-[15px] font-semibold" style={{ color: 'var(--mech-text)' }}>{moment}</p>
            {contextLine && <p className="ea-mech-micro mt-0.5 truncate">{contextLine}</p>}
          </div>
        )}

        {roster.length > 0 ? (
          <ul className="px-3.5">
            {roster.map((p, i) => {
              const own = !!viewerId && p.profileId === viewerId;
              const href = p.profileId ? (own ? '/athlete' : `/athlete/${p.profileId}`) : null;
              const name = (
                <span className={`block truncate text-sm ${p.isViewer ? 'font-bold' : 'font-semibold'}`} style={{ color: 'var(--mech-text)' }}>{p.name}</span>
              );
              return (
                <li
                  key={p.profileId ?? `${p.name}-${i}`}
                  className="flex items-center gap-3 py-2.5"
                  style={i > 0 ? { borderTop: '1px solid var(--mech-hairline)' } : undefined}
                  data-golf-post-player={p.profileId ?? ''}
                >
                  <AvatarImage src={p.avatarUrl} alt="" size={36} fallbackInitials={getInitials(p.name)} />
                  <div className="min-w-0 flex-1">
                    {href ? (
                      <Link href={href} className="ea-mech-btn -my-1.5 block min-w-0 rounded-lg py-1.5" data-golf-post-player-link="">{name}</Link>
                    ) : name}
                    {p.holes.length > 0 && <RoundTrace holes={traceHoles(p)} className="mt-1 max-w-[200px]" />}
                    {p.progress && <p className="ea-mech-micro mt-1 !text-[9px]">{p.progress}</p>}
                  </div>
                  <div className="shrink-0 text-right">
                    {p.toPar !== null ? (
                      <>
                        <p className="ea-mech-readout text-[22px] leading-none" style={{ color: toneVar(totalTone(p.toPar)) }} data-golf-post-to-par="">{toParText(p.toPar)}</p>
                        <p className="ea-mech-readout mt-1 text-[12px] !font-medium leading-none" style={{ color: 'var(--mech-label)' }} data-golf-post-strokes="">{p.score}</p>
                      </>
                    ) : (
                      <p className="ea-mech-readout text-[22px] leading-none" data-golf-post-strokes="">{p.score}</p>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          /* No roster (a round with a number and nobody to hang it on): the one number, as before. */
          <div className="px-3.5 py-3 text-center">
            <p className="ea-mech-readout text-[34px] leading-none" style={{ color: toneVar(totalTone(heroToPar)) }}>{hero.value}</p>
            <p className="ea-mech-micro mt-1.5">{hero.label}</p>
          </div>
        )}

        {support.length > 0 && (
          <div
            className="grid gap-2 px-3.5 py-2.5"
            style={{ gridTemplateColumns: `repeat(${support.length}, minmax(0, 1fr))`, borderTop: '1px solid var(--mech-hairline)' }}
            data-golf-post-support=""
          >
            {support.map(tile => (
              <div key={tile.label} className="min-w-0 text-center">
                <p className="ea-mech-readout text-[16px] leading-none">{tile.value}</p>
                <p className="ea-mech-micro mt-1 truncate !text-[9px]">{tile.label}</p>
              </div>
            ))}
          </div>
        )}

        {onExpand && (
          <div className="grid grid-cols-2" style={{ borderTop: '1px solid var(--mech-hairline)' }}>
            <button
              type="button"
              onClick={onExpand}
              aria-label={expanded ? 'Hide details' : 'View details'}
              aria-expanded={expanded}
              aria-haspopup={dialog ? 'dialog' : undefined}
              className="ea-mech-btn inline-flex min-h-[44px] items-center justify-center rounded-bl-2xl text-[13px] font-semibold"
              style={{ color: 'var(--mech-accent-light)' }}
              data-golf-post-details=""
            >
              Details
            </button>
            <button
              type="button"
              onClick={onExpand}
              aria-label={expanded ? 'Hide scorecard' : 'View full scorecard'}
              aria-expanded={expanded}
              aria-haspopup={dialog ? 'dialog' : undefined}
              className="ea-mech-btn inline-flex min-h-[44px] items-center justify-center rounded-br-2xl text-[13px] font-semibold"
              style={{ color: 'var(--mech-accent-light)', borderLeft: '1px solid var(--mech-hairline)' }}
              data-golf-post-scorecard=""
            >
              Scorecard
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
