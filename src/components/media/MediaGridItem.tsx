'use client';

import MediaTile from './MediaTile';

/**
 * One square tile in a profile media grid — extracted verbatim from
 * ProfileMediaTabs (Aug 2026) so the Media tab and the Stats hub render
 * identical tiles from one implementation. The exported `MediaItem` mirrors
 * the /api/profile/[profileId]/media row shape.
 */

import { useMemo } from 'react';
import { formatDistanceToNow } from 'date-fns';
import OptimizedImage, { AvatarImage } from '../OptimizedImage';
import { buildStatHighlights, type StatPlayer } from '@/lib/sports/post-stat-highlights';
import { toParColorClass } from '@/lib/golf/scoring';
import { toneVar, totalTone } from '@/lib/golf/score-card';
import type { TraceHole } from '@/lib/golf/round-trace';
import RoundTrace from '@/components/golf/RoundTrace';
import { formatCardDate } from '@/components/StatHighlightCard';
import { getInitials } from '@/lib/formatters';
import { buildStatsSummary } from '@/lib/sports/stats-summary';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import RouteThumb from '@/components/activities/RouteThumb';
import { isActivityPostStats } from '@/lib/activities/post-card';
import { ACTIVITY_TYPE_DEFS } from '@/lib/activities/catalog';
import { formatDistance, formatDuration as formatActivityDuration, readUnitPreference } from '@/lib/activities/format';
import FaIcon from '@/components/FaIcon';
import { faChartLine } from '@/lib/icons/fa/chart-line';
import { faComment } from '@/lib/icons/fa/comment';
import { faEyeSlash } from '@/lib/icons/fa/eye-slash';
import { faGolfBallTee } from '@/lib/icons/fa/golf-ball-tee';
import { faHeartRegular } from '@/lib/icons/fa/heart-regular';
import { faLayerGroup } from '@/lib/icons/fa/layer-group';
import { faUserTag } from '@/lib/icons/fa/user-tag';
import { activityGlyph } from '@/lib/activities/activity-icons';

export interface MediaItem {
  id: string;
  caption: string | null;
  sport_key: string | null;
  stats_data: Record<string, unknown> | null;
  round_id?: string | null;
  visibility: string;
  created_at: string;
  profile_id: string;
  profile_first_name: string | null;
  profile_last_name: string | null;
  profile_full_name: string | null;
  profile_avatar_url: string | null;
  media_count: number;
  likes_count: number;
  comments_count: number;
  saves_count: number;
  tags?: string[] | null;
  hashtags?: string[] | null;
  is_own_post: boolean;
  is_tagged: boolean;
  /** Only ever set for the owner on their own grid: hidden from the profile (241). */
  profile_hidden?: boolean;
  media?: Array<{
    id: string;
    media_url: string;
    media_type: 'image' | 'video';
    /** The video's poster (the profile media API proxies it). */
    thumbnail_url?: string | null;
    blur_hash?: string | null;
    display_order: number;
  }>;
  golf_round?: {
    id: string;
    course: string | null;
    course_location: string | null;
    gross_score: number | null;  // Changed from total_score
    par: number | null;
    holes: number | null;
    gir_percentage?: number | null;
    fir_percentage?: number | null;
    total_putts?: number | null;
  } | null;
  /** Shared (multi-player) rounds: course + who scored what. Absent from this
   *  endpoint until Aug 2026 — which is why those tiles used to show only a
   *  caption. Same shape as the feed's scorecard, so buildStatHighlights
   *  reads it unchanged. */
  group_scorecard?: Record<string, unknown> | null;
}

/** Up to three faces, overlapped. Names never fit at 159px, so they are
 *  deliberately omitted — the avatars answer "who was there", the score row
 *  answers "how did it go". */
function TilePlayerStack({ players, onDark }: { players: StatPlayer[]; onDark?: boolean }) {
  if (players.length === 0) return null;
  return (
    <div className="flex -space-x-1.5">
      {players.slice(0, 3).map((p, i) => (
        <span
          key={p.profileId ?? `${p.name}-${i}`}
          className={`rounded-full ${onDark ? 'ring-1 ring-black/40' : 'ring-1 ring-surface'}`}
        >
          <AvatarImage src={p.avatarUrl} alt={p.name} size={18} fallbackInitials={getInitials(p.name)} />
        </span>
      ))}
      {players.length > 3 && (
        <span
          className={`flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1 text-[9px] font-bold ${
            onDark ? 'bg-black/60 text-white ring-1 ring-black/40' : 'bg-surface-sunken text-tertiary ring-1 ring-surface'
          }`}
        >
          +{players.length - 3}
        </span>
      )}
    </div>
  );
}

interface MediaGridItemProps {
  item: MediaItem;
  /** Whose score to lead with, matching the expanded card. */
  viewerId?: string;
  onClick: () => void;
}

export default function MediaGridItem({ item, viewerId, onClick }: MediaGridItemProps) {
  const hasStats = item.stats_data && Object.keys(item.stats_data).length > 0;
  const hasMedia = item.media && item.media.length > 0;
  const firstMedia = hasMedia ? item.media![0] : null;
  const isVideo = firstMedia?.media_type === 'video';
  const mediaCount = item.media_count;
  const { unit: liftUnit } = useLiftUnit();

  // The SAME selector the expanded post card uses, so a tile and the card it
  // opens can never disagree about a round. Returns null when there is nothing
  // worth showing, which is the "draw no stat overlay" signal.
  const highlights = useMemo(
    () =>
      buildStatHighlights({
        sportKey: item.sport_key,
        statsData: item.stats_data,
        golfRound: item.golf_round,
        groupScorecard: item.group_scorecard,
        viewerId,
        author: {
          id: item.profile_id,
          first_name: item.profile_first_name,
          last_name: item.profile_last_name,
          full_name: item.profile_full_name,
          avatar_url: item.profile_avatar_url,
        },
      }),
    [item, viewerId]
  );
  const hasRound = !!item.golf_round || !!item.group_scorecard;
  const activity = !hasRound && isActivityPostStats(item.stats_data) ? item.stats_data : null;
  const players = highlights?.players ?? [];
  // The player the hero number describes: the viewer's row, else the leader
  // (the same pick as buildPostHeadline). Their holes are the tile's trace.
  const heroPlayer = players.length > 0 ? players.find(p => p.isViewer) ?? players.reduce((a, b) => (b.score < a.score ? b : a)) : null;
  const traceHoles = useMemo(() => {
    if (!hasRound || !heroPlayer || heroPlayer.holes.length === 0) return null;
    const strip: TraceHole[] = [];
    for (const h of heroPlayer.holes) {
      if (h.hole >= 1 && h.hole <= 18 && typeof h.par === 'number') strip[h.hole - 1] = { strokes: h.strokes, par: h.par };
    }
    return strip.length > 0 ? strip : null;
  }, [hasRound, heroPlayer]);
  const roundDateRaw = (item.golf_round as { date?: string | null } | null | undefined)?.date ?? item.created_at;
  const roundDate = hasRound && roundDateRaw ? formatCardDate(roundDateRaw.slice(0, 10)) : null;

  // Determine content to display for non-media tiles.
  //
  // STATS BEFORE CAPTION, deliberately. This used to return `item.caption`
  // first, which meant the rich stat tiles below were unreachable for any post
  // that had a caption — i.e. nearly all of them ("Golf at Eagle Creek…"
  // rendered as prose where the score should be). A grid tile is the thing a
  // visitor clicks, so it has to lead with the number, not the sentence. The
  // caption is still the fallback for posts that have nothing else.
  const getTextContent = () => {
    // A ROUND: course, the number, and who played. Flat by necessity — the
    // previous treatment stacked a 48px puck, a padded card and an accent bar,
    // roughly 152px of fixed height inside a tile that is 159px at 390px wide.
    if (highlights && hasRound) {
      const toPar = highlights.heroToPar;
      // The round tile of the dialect (after-the-round spec, Dec 10 2026 —
      // D7): the date and "78 · 18 H" on top in the label style, the course,
      // the number in mono with its label, the round trace along the bottom.
      // The same shrink rules as before: the tile is a square that is only
      // 124 px at 320, so the course takes one line and the number steps down
      // there, and the faces drop out first.
      if (heroPlayer || toPar !== undefined) {
        return (
          <div className="ea-mech flex h-full w-full flex-col p-2.5 text-left" data-tile-round="">
            <div className="ea-mech-micro truncate !text-[9px] !tracking-[0.04em]">
              {[roundDate, heroPlayer ? String(heroPlayer.score) : null, highlights.meta?.[0]?.replace(/ holes?$/i, ' H')].filter(Boolean).join(' · ')}
            </div>
            <div className="mt-1 text-xs font-bold leading-tight line-clamp-1 min-[380px]:line-clamp-2" style={{ color: 'var(--mech-text)' }}>
              {highlights.moment}
            </div>
            <div className="mt-auto flex items-end justify-between gap-1">
              <div className="min-w-0">
                {/* SEMANTIC COLOUR — DO NOT NEUTRALISE: green at even or under; over par is plain, never red (C1). */}
                <div
                  className="ea-mech-readout text-[24px] leading-none min-[380px]:text-[30px]"
                  style={toPar !== undefined && toPar !== null ? { color: toneVar(totalTone(toPar)) } : undefined}
                >
                  {highlights.hero.value}
                </div>
                <div className="ea-mech-micro mt-1 truncate !text-[9px]">{highlights.hero.label}</div>
              </div>
              {players.length > 0 && (
                <div className="hidden min-[360px]:block shrink-0">
                  <TilePlayerStack players={players} />
                </div>
              )}
            </div>
            {traceHoles && <RoundTrace holes={traceHoles} className="mt-1.5 shrink-0" />}
          </div>
        );
      }
      return (
        /* The tile is a SQUARE that shrinks with the viewport — 159px at
           390px, but 152px at 375 and only 124px at 320 (two columns inside
           px-4 + p-4). This body was tuned at 390 and overflowed 48px at 320,
           and because the button is overflow-hidden it clipped silently at
           BOTH ends: the icon off the top, the players off the bottom. So the
           two decorative rows drop out as the tile gets smaller, in order of
           how little they carry: the icon first, then the faces. The course,
           the number and its label always survive. */
        <div className="flex h-full flex-col items-center justify-center gap-1 p-3">
          <span className="hidden min-[380px]:flex h-8 w-8 items-center justify-center rounded-full bg-green-600 shrink-0">
            <FaIcon icon={faGolfBallTee} className="text-white text-sm" />
          </span>
          <div className="text-center min-w-0 w-full">
            <div className="text-xs font-bold text-primary line-clamp-2 leading-tight">
              {highlights.moment}
            </div>
            <div
              className={`text-2xl font-black leading-none tabular-nums mt-1 ${
                toPar !== undefined && toPar !== null ? toParColorClass(toPar) : 'text-primary'
              }`}
            >
              {highlights.hero.value}
            </div>
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">
              {highlights.hero.label}
            </div>
            {(players.length > 0 || highlights.meta?.length) && (
              <div className="text-xs text-tertiary font-medium mt-0.5 truncate">
                {/* players[] is CREATION order now — the gross under the hero
                    must belong to the same athlete the hero describes
                    (viewer's row, else the leader), not whoever was entered
                    first. Same pick rule as buildPostHeadline. */}
                {[
                  players.length > 0
                    ? String(
                        (players.find(p => p.isViewer) ??
                          players.reduce((a, b) => (b.score < a.score ? b : a))).score
                      )
                    : null,
                  highlights.meta?.[0],
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
          </div>
          {players.length > 0 && (
            <div className="hidden min-[360px]:block">
              <TilePlayerStack players={players} />
            </div>
          )}
        </div>
      );
    }

    // A shared activity: its route as the picture, then what it was — the
    // feed card's look at tile scale (the generic summary used to print
    // "Name: Evening Run • Steps: 3592" here).
    if (activity) {
      const def = ACTIVITY_TYPE_DEFS[activity.activity_type];
      const unit = readUnitPreference();
      const line = [
        activity.distance_m ? formatDistance(activity.distance_m, unit) : null,
        formatActivityDuration(activity.moving_s || activity.elapsed_s),
      ].filter(Boolean).join(' · ');
      return (
        <div className="flex h-full w-full flex-col text-left" data-tile-activity="">
          {activity.route_preview ? (
            <div className="min-h-0 flex-1 px-3 pt-3 text-brand-fg">
              <RouteThumb preview={activity.route_preview} className="block h-full w-full" w={160} h={110} />
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 items-center justify-center">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand">
                <FaIcon icon={activityGlyph(def.icon)} className="text-white text-sm" />
              </span>
            </div>
          )}
          <div className="px-3 pb-3 pt-1.5">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-bold text-primary">
              <FaIcon icon={activityGlyph(def.icon)} className="text-brand-fg" />
              <span className="truncate">{activity.name}</span>
            </div>
            <div className="text-xs text-secondary tabular-nums truncate">{line}</div>
          </div>
        </div>
      );
    }

    // Non-golf stat lines keep the schema-driven summary.
    if (hasStats && item.stats_data) {
      const summary = buildStatsSummary({ statsData: item.stats_data, liftUnit });
      if (summary) {
        return (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 p-3">
            {/* Dropped below 380px for the same reason as the golf branch, plus
                one of its own: this is the only body that also wears the
                "+ Stats" badge, and in a 124px tile the vertically-centred icon
                lands under it. The summary text carries the content; the icon
                is decoration. */}
            <span className="hidden min-[380px]:flex h-8 w-8 items-center justify-center rounded-full bg-brand shrink-0">
              <FaIcon icon={faChartLine} className="text-white text-sm" />
            </span>
            <div className="text-center">
              <div className="text-xs font-bold text-primary line-clamp-2 leading-tight">
                {summary.primaryLine}
              </div>
              {summary.secondaryLine && (
                <div className="text-xs text-brand-fg-strong font-semibold line-clamp-1 mt-0.5">
                  {summary.secondaryLine}
                </div>
              )}
            </div>
          </div>
        );
      }
    }

    // Text-only posts: the caption IS the content.
    if (item.caption) {
      return item.caption;
    }

    // Final fallback
    return 'Post';
  };

  return (
    <button
      onClick={onClick}
      data-post-id={item.id}
      /* One edge for EVERY tile. This used to ring only golf/stats tiles, in
         pastels with no dark: variant — so in dark mode a stats tile wore a
         near-white halo and a plain tile wore nothing. */
      className="relative aspect-square rounded-xl overflow-hidden transition-all duration-300 group bg-surface-sunken border border-border hover:border-border-strong hover:shadow-lg hover:scale-105"
    >
      {/* Media thumbnail */}
      {hasMedia && firstMedia ? (
        <div className="w-full h-full">
          {isVideo ? (
            <MediaTile
              src={firstMedia.media_url}
              thumbnailUrl={firstMedia.thumbnail_url}
              blurHash={firstMedia.blur_hash}
              kind="video"
              alt={item.caption || 'Video'}
              className="w-full h-full"
            />
          ) : (
            <OptimizedImage
              src={firstMedia.media_url}
              alt={item.caption || 'Media'}
              width={300}
              height={300}
              className="w-full h-full object-cover"
            />
          )}
        </div>
      ) : (
        // Text/stats post (no media)
        <div className={`w-full h-full flex items-center justify-center ${
          hasRound
            ? ''
            : hasStats
            ? 'bg-gradient-to-br from-violet-50 via-purple-50 to-violet-100 dark:from-violet-950/40 dark:via-purple-950/40 dark:to-violet-950/60'
            : 'bg-gradient-to-br from-gray-50 to-gray-100 dark:from-stone-900 dark:to-stone-800'
        }`}>
          <div className={`text-center w-full ${activity || hasRound ? 'h-full' : ''}`}>
            {typeof getTextContent() === 'string' ? (
              <p className="text-sm text-secondary line-clamp-4 px-4">
                {getTextContent()}
              </p>
            ) : (
              getTextContent()
            )}
          </div>
        </div>
      )}

      {/* Score band over a photo — MediaStatStrip at tile scale. The scrim is
          always painted because the photo underneath is whatever the athlete
          shot, and the band is always visible (not hover-gated) because the
          grid is mostly viewed on a phone. */}
      {hasMedia && highlights && (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2 pb-1.5 pt-6">
          <div className="flex items-end justify-between gap-1.5">
            <span className="min-w-0 truncate text-[10px] font-semibold text-white/90 drop-shadow">
              {highlights.moment}
            </span>
            <span className="shrink-0 text-lg font-black leading-none text-white drop-shadow tabular-nums">
              {highlights.hero.value}
            </span>
          </div>
          {players.length > 0 && (
            <div className="mt-1">
              <TilePlayerStack players={players} onDark />
            </div>
          )}
          {/* A round with a photo: its trace along the bottom of the fade. */}
          {traceHoles && (
            <div className="ea-mech ea-golf-media-trace mt-1 bg-transparent">
              <RoundTrace holes={traceHoles} />
            </div>
          )}
        </div>
      )}

      {/* Overlay with indicators */}
      <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition-all">
        {/* Top indicators */}
        <div className="absolute top-2 right-2 flex gap-1">
          {/* Not on golf tiles: the score band/stat body already says it, and
              two labels for one fact is noise at this size. */}
          {hasStats && !hasRound && !activity && (
            <span className="px-2 py-1 bg-brand text-white text-xs font-semibold rounded-full">
              + Stats
            </span>
          )}
          {mediaCount > 1 && (
            <span className="px-2 py-1 bg-black/60 text-white text-xs font-semibold rounded-full">
              <FaIcon icon={faLayerGroup} className="mr-1" />
              {mediaCount}
            </span>
          )}
        </div>

        {/* Bottom info: hover-revealed on fine pointers, ALWAYS visible on
            coarse ones — touch has no hover, so without pointer-coarse: this
            row simply did not exist on phones. Lifted above the score band
            when there is one — same nudge TaggedTile makes for its
            attribution strip. */}
        <div className={`absolute left-0 right-0 p-2 bg-gradient-to-t from-black to-transparent opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 transition-opacity ${
          hasMedia && highlights ? 'bottom-10' : 'bottom-0'
        }`}>
          <div className="flex items-center justify-between text-white text-xs">
            <div className="flex items-center gap-2">
              <span>
                {/* An outline on purpose (Oct 4 2026): this heart is a COUNT,
                    never the viewer's state — a filled one read as "liked". */}
                <FaIcon icon={faHeartRegular} className="mr-1" />
                {item.likes_count}
              </span>
              <span>
                <FaIcon icon={faComment} className="mr-1" />
                {item.comments_count}
              </span>
            </div>
            {/* Counts always fit; the relative time does not — a 124px tile
                (two cols at 320px) can't hold "about 2 hours ago" beside
                them. Same width gate as the decorative rows above. */}
            <span className="text-gray-200 hidden min-[380px]:inline">
              {formatDistanceToNow(new Date(item.created_at), { addSuffix: true })}
            </span>
          </div>
        </div>
      </div>

      {/* Hidden from the profile — the owner's own grid only. */}
      {item.profile_hidden && (
        <div className="absolute top-2 left-2" data-tile-profile-hidden="">
          <span className="px-2 py-1 bg-black/70 text-white text-xs font-semibold rounded-full">
            <FaIcon icon={faEyeSlash} className="mr-1" />
            Hidden
          </span>
        </div>
      )}

      {/* Tagged indicator */}
      {item.is_tagged && !item.is_own_post && (
        <div className="absolute top-2 left-2">
          <span className="px-2 py-1 bg-green-600 text-white text-xs font-semibold rounded-full">
            <FaIcon icon={faUserTag} className="mr-1" />
            Tagged
          </span>
        </div>
      )}
    </button>
  );
}
