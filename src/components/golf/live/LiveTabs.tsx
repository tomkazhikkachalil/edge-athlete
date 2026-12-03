'use client';

import { useEffect, useState } from 'react';
import { AvatarImage } from '@/components/OptimizedImage';
import CourseInfoCard from '@/components/golf/CourseInfoCard';
import NineGrid from '@/components/golf/final/NineGrid';
import { Stat } from '@/components/golf/final/PlayerCards';
import MediaTile from '@/components/media/MediaTile';
import { getInitials, parseDateLocal } from '@/lib/formatters';
import { courseSummary } from '@/lib/golf/course-summary';
import { statFraction, type FinalPreviewModel, type PreviewPlayer } from '@/lib/golf/final-preview';
import type { TeeSheetSource } from '@/lib/golf/hole-detail';
import { feedWords, sinceLabel, type FeedItem } from '@/lib/golf/live-feed';
import { playerColour } from '@/lib/golf/player-colour';
import { toneTextVar, toneVar } from '@/lib/golf/score-card';
import { isWomensTee, teeDotColour, teeLabel } from '@/lib/golf/tees';
import { cheerEmoji, isCheerKey } from '@/lib/play/cheers';
import type { GolfCourse } from '@/types/golf';

/**
 * The three tabs under the live stage (Tom's live stage spec, Dec 1 2026 —
 * E): Feed, Scorecard, Course. They draw; the stage's shell owns the data.
 */

// ── E1. Feed ─────────────────────────────────────────────────────────────────
export interface FeedMediaThumb {
  url: string;
  poster: string | null;
}

const clock = (iso: string) => new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

export function LiveFeed({ items, lead, playerIndex, avatarOf, thumbOf, onOpenMedia }: {
  items: readonly FeedItem[];
  /** A line above the list (a finished round, a full card). */
  lead?: React.ReactNode;
  playerIndex: (id: string | null) => number | null;
  avatarOf: (id: string | null) => string | null;
  thumbOf: (mediaId: string) => FeedMediaThumb | null;
  onOpenMedia: (mediaId: string) => void;
}) {
  // The "time since" moves on by itself.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div data-live-feed="">
      {lead}
      <ol>
        {items.map(item => {
          const words = feedWords(item, clock);
          const index = item.kind === 'hole' || item.kind === 'media' ? playerIndex(item.playerId) : null;
          const you = item.kind !== 'start' && item.you;
          const thumb = item.kind === 'media' ? thumbOf(item.mediaId) : null;
          return (
            <li key={item.id} className="live-stage-feed-row flex min-h-12 items-center gap-2.5 py-1.5" data-feed-item={item.kind}>
              <span className="inline-flex h-[28px] w-[28px] shrink-0 items-center justify-center rounded-full text-[15px] leading-none" style={index !== null ? { boxShadow: `0 0 0 2px ${playerColour(index)}` } : undefined} aria-hidden="true">
                {item.kind === 'cheer' ? (isCheerKey(item.cheer) ? cheerEmoji(item.cheer) : '👏')
                  : item.kind === 'start' ? '⛳'
                  : <AvatarImage src={avatarOf(item.playerId) ?? undefined} alt="" size={28} fallbackInitials={getInitials(item.name)} />}
              </span>
              <p className="min-w-0 flex-1 truncate text-[13px] leading-5 text-[color:var(--mech-text-dim)]">
                <span className="font-semibold" style={{ color: you ? 'var(--mech-accent-light)' : 'var(--mech-text)' }}>{words.name}</span> {words.rest}
              </p>
              {item.kind === 'hole' && (
                <span
                  className="ea-mech-readout inline-flex h-[26px] shrink-0 items-center rounded-lg px-2 text-[11px] leading-none"
                  style={{
                    color: toneTextVar(item.tone),
                    backgroundColor: 'var(--mech-recess)',
                    boxShadow: item.lit ? `inset 0 0 0 1.5px ${toneVar(item.tone)}, 0 0 10px var(--mech-good-glow)` : `inset 0 0 0 1px var(--mech-cell-line)`,
                  }}
                  data-feed-chip=""
                >
                  {item.chip}
                </span>
              )}
              {item.kind === 'media' && thumb && (
                <button type="button" onClick={() => onOpenMedia(item.mediaId)} aria-label={`Open the ${item.video ? 'video' : 'photo'}`} className="ea-mech-btn relative -my-1.5 inline-flex h-11 w-[52px] shrink-0 items-center justify-center" data-feed-media="">
                  <span className="relative block h-8 w-11 overflow-hidden rounded-[7px]" style={{ backgroundColor: 'var(--mech-recess)' }}>
                    <MediaTile src={thumb.url} thumbnailUrl={thumb.poster} kind={item.video ? 'video' : 'image'} alt="" className="h-full w-full" sizes="44px" />
                  </span>
                </button>
              )}
              <time className="ea-mech-readout shrink-0 text-[10px] font-medium !text-[color:var(--mech-final-dim)]" dateTime={item.at}>{item.kind === 'start' ? '' : sinceLabel(item.at, now)}</time>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// ── E2. Scorecard ────────────────────────────────────────────────────────────
export function LiveScorecardTab({ player, currentHole, note }: {
  player: PreviewPlayer | null;
  currentHole: number | null;
  /** The round's format line (match play status, Stableford points). */
  note?: string | null;
}) {
  if (!player) return <p className="py-6 text-center text-[13px] text-[color:var(--mech-text-soft)]">No players yet.</p>;
  return (
    <div className="flex flex-col gap-2.5" data-live-scorecard={player.id}>
      <div className="flex min-w-0 items-center gap-2">
        <span className="inline-flex shrink-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${playerColour(player.index)}` }}>
          <AvatarImage src={player.avatarUrl ?? undefined} alt="" size={22} fallbackInitials={getInitials(player.name)} />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-[color:var(--mech-text)]">{player.name}</span>
        <span className="ea-mech-readout text-base" style={player.toPar === null || player.atOrUnderPar ? { color: 'var(--mech-good)' } : undefined} data-live-scorecard-to-par="">{player.toPar ?? 'E'}</span>
        {player.strokes !== null && <span className="ea-mech-readout text-xs font-medium !text-[color:var(--mech-text-soft)]">{player.strokes}</span>}
      </div>
      {note && <p className="text-xs font-semibold text-[color:var(--mech-text-soft)]" data-live-format-note="">{note}</p>}
      {player.nines.map(nine => <NineGrid key={nine.label} nine={nine} playerName={player.name} currentHole={currentHole} />)}
      {player.stats && (
        <div className="grid grid-cols-4 gap-1.5" data-final-stats="">
          <Stat hook="putts" label="Putts" value={String(player.stats.putts)} colour="var(--mech-media-text)" />
          <Stat hook="fir" label="Fir" value={statFraction(player.stats.firHit, player.stats.firHoles)} colour="var(--mech-good-text)" />
          <Stat hook="gir" label="Gir" value={statFraction(player.stats.girHit, player.stats.girHoles)} colour="var(--mech-upload-text)" />
          <Stat hook="drops" label="Drops" value={String(player.stats.drops)} colour="var(--mech-danger-text)" />
        </div>
      )}
    </div>
  );
}

// ── E3. Course ───────────────────────────────────────────────────────────────
export function LiveCourseTab({ model, indoor, putting = null, date, holes, teeInPlay, rating, slope, sheet, course }: {
  model: Pick<FinalPreviewModel, 'course' | 'par'>;
  indoor: boolean;
  /** An indoor round's putting rule in words ("Gimme inside 6 ft"); null outdoors. */
  putting?: string | null;
  /** YYYY-MM-DD. */
  date: string;
  holes: number;
  teeInPlay: string | null;
  rating: number | null;
  slope: number | null;
  /** The catalog's tee sheet, once asked; null when the course has none. */
  sheet: TeeSheetSource | null | undefined;
  /** The course for the scorecard keys (the official scorecard, the lookup, the website). */
  course: GolfCourse | null;
}) {
  const day = parseDateLocal(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const line = [indoor ? 'Indoor' : 'Outdoor', putting, day, `${holes} holes`, model.par].filter(Boolean).join(' · ');
  const listed = sheet ? courseSummary({ holes: sheet.holes, holesCount: sheet.holes.length, totalPar: 0, courseRating: sheet.courseRating, slopeRating: sheet.slopeRating }, teeInPlay).tees : [];
  // A course with no tee sheet still names the tee being played.
  const tees = listed.length > 0 ? listed : teeInPlay ? [{ key: teeInPlay, label: teeLabel(teeInPlay), yards: null, rating, slope }] : [];
  return (
    <div className="flex flex-col gap-3" data-live-course="">
      <div className="min-w-0">
        <p className="truncate text-[15px] font-bold text-[color:var(--mech-text)]" data-live-course-name="">{model.course.title}</p>
        {model.course.sub && <p className="truncate text-xs text-[color:var(--mech-text-soft)]">{model.course.sub}</p>}
        <p className="ea-mech-micro mt-1 !normal-case !tracking-[0.04em]" data-live-course-line="">{line}</p>
      </div>
      {tees.length > 0 && (
        <ul className="ea-mech-recess overflow-hidden rounded-xl" data-live-tees="">
          {tees.map(t => {
            const women = isWomensTee(t.key);
            const name = teeLabel(t.key.replace(/\s*\(f\)\s*$/i, ''));
            const inPlay = t.key === teeInPlay;
            const dot = teeDotColour(t.key);
            return (
              <li key={t.key} className="flex h-9 items-center gap-2 px-3" data-live-tee={t.key} data-in-play={inPlay ? '' : undefined} style={inPlay ? { backgroundColor: 'var(--mech-selected-fill)', boxShadow: 'inset 0 0 0 1.5px var(--mech-selected-border)' } : undefined}>
                <span aria-hidden="true" className="ea-mech-final-teedot h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: dot ?? 'transparent' }} />
                <span className="min-w-0 truncate text-[13px] font-semibold text-[color:var(--mech-text)]">{name}</span>
                {women && <span className="ea-mech-readout shrink-0 rounded px-1 text-[9px] leading-4" style={{ color: 'var(--mech-video)', boxShadow: 'inset 0 0 0 1px var(--mech-video-ring)' }} aria-label="Women's rating">F</span>}
                <span className="ml-auto flex w-[78px] shrink-0 flex-col items-end leading-none">
                  <span className="ea-mech-readout text-[13px]">{t.yards !== null ? t.yards.toLocaleString('en-US') : '–'}</span>
                  {(t.rating !== null || t.slope !== null) && <span className="ea-mech-readout mt-0.5 text-[11px] font-medium !text-[color:var(--mech-text-soft)]">{t.rating ?? '–'} / {t.slope ?? '–'}</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {course && <CourseInfoCard course={course} variant="mech" mapMode="hidden" teeInPlay={teeInPlay} />}
    </div>
  );
}
