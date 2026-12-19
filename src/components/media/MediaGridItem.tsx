'use client';

import MediaTile from './MediaTile';

/**
 * One square tile in a profile media grid — extracted from ProfileMediaTabs
 * (Aug 2026) so the Media tab and the Stats hub render identical tiles from
 * one implementation. The exported `MediaItem` mirrors the
 * /api/profile/[profileId]/media row shape.
 *
 * ONE SHELL, ONE PANEL (Tom's spec, Dec 18 2026). Every tile is the same
 * shell — the media (or a plate standing in for it) filling the square — and
 * the same bottom panel holding ALL of its words, as stacked rows that cannot
 * overlap: (a) what it was and the number, (b) who and the hole-by-hole
 * strip, (c) likes, comments and the time. A row with nothing to say is not
 * drawn; the panel's height is its content's. Before this the score band and
 * the social row were two separately placed layers: they sat on top of each
 * other, the scrim ended in a hard line partway down the picture, and the
 * faces were cut.
 *
 * Every size inside a tile follows the TILE's width, not the screen's
 * (`.ea-tile` in globals.css: container units, with a fixed fallback for a
 * browser without them), each between a readable minimum and a maximum.
 */

import { useMemo, useState } from 'react';
import { AvatarImage } from '../OptimizedImage';
import { buildStatHighlights, type StatPlayer } from '@/lib/sports/post-stat-highlights';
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
import { tileTimeAgo, tileTimeLabel } from '@/lib/media/tile-time';
import FaIcon from '@/components/FaIcon';
import { faChartLine } from '@/lib/icons/fa/chart-line';
import { faComment } from '@/lib/icons/fa/comment';
import { faEyeSlash } from '@/lib/icons/fa/eye-slash';
import { faGolfBallTee } from '@/lib/icons/fa/golf-ball-tee';
import { faHeartRegular } from '@/lib/icons/fa/heart-regular';
import { faLayerGroup } from '@/lib/icons/fa/layer-group';
import { faPlay } from '@/lib/icons/fa/play';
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

/** Up to three faces, overlapped, each sized from the tile (`--tile-face`).
 *  Names never fit a tile, so they are deliberately omitted — the faces
 *  answer "who was there", the score answers "how did it go". The ring is a
 *  shadow inside the panel's padding, so no face is cut by the tile's edge. */
function TilePlayerStack({ players }: { players: StatPlayer[] }) {
  if (players.length === 0) return null;
  return (
    <div className="ea-tile-faces" data-tile-faces="">
      {players.slice(0, 3).map((p, i) => (
        <span key={p.profileId ?? `${p.name}-${i}`} className="ea-tile-face">
          {/* 52 px is the source the optimizer is asked for (the largest face, at 2x); the box is the tile's. */}
          <AvatarImage src={p.avatarUrl} alt={p.name} size={52} fallbackInitials={getInitials(p.name)} />
        </span>
      ))}
      {players.length > 3 && <span className="ea-tile-face ea-tile-face-more">+{players.length - 3}</span>}
    </div>
  );
}

/** How many failed loads end the media: an optimizable proxy URL gets its one
 *  retry on the bare path first (useOptimizedSrc), anything else has none. */
function loadFailuresAllowed(url: string | null | undefined): number {
  return url && url.startsWith('/api/media/o/') ? 2 : 1;
}

interface MediaGridItemProps {
  item: MediaItem;
  /** Whose score to lead with, matching the expanded card. */
  viewerId?: string;
  onClick: () => void;
  /** The Tagged tab: who tagged the profile (the post's author). Row b then
   *  says THAT — one face and "by Name" — in place of the players and the
   *  hole strip (a fourth row would bury the picture at the small sizes), and
   *  the green "Tagged" badge is dropped: every tile there is tagged. */
  taggedBy?: { name: string; avatarUrl: string | null };
  /** The button's accessible name, where the host needs one that the tile's own words do not give. */
  label?: string;
  /** The host draws a control over the tile's top-left corner (the Tagged
   *  tab's "Remove tag"): a plate keeps its words clear of it. */
  cornerControl?: boolean;
}

export default function MediaGridItem({ item, viewerId, onClick, taggedBy, label, cornerControl }: MediaGridItemProps) {
  const hasStats = item.stats_data && Object.keys(item.stats_data).length > 0;
  const firstMedia = item.media && item.media.length > 0 ? item.media[0] : null;
  const isVideo = firstMedia?.media_type === 'video';
  const mediaCount = item.media_count;
  const { unit: liftUnit } = useLiftUnit();

  // Failed media falls back cleanly (never a broken-image icon): a picture
  // that cannot load becomes the plate a post with no media gets; a video
  // whose poster cannot load keeps its tile with the branded still and the
  // play marker. Counted per source, so a new item starts fresh.
  const stillUrl = firstMedia ? (isVideo ? firstMedia.thumbnail_url ?? null : firstMedia.media_url) : null;
  const [failures, setFailures] = useState<{ url: string | null; count: number }>({ url: null, count: 0 });
  const stillFailed = !!stillUrl && failures.url === stillUrl && failures.count >= loadFailuresAllowed(stillUrl);
  const onStillError = () => setFailures(prev => ({ url: stillUrl, count: prev.url === stillUrl ? prev.count + 1 : 1 }));
  const hasMedia = !!firstMedia && (isVideo || !stillFailed);

  // The SAME selector the expanded post card uses, so a tile and the card it
  // opens can never disagree about a round. Null when there is nothing worth
  // showing.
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
  const summary = !highlights && !activity && hasStats && item.stats_data ? buildStatsSummary({ statsData: item.stats_data, liftUnit }) : null;

  // ── What the panel says (rows a and b). STATS BEFORE CAPTION, deliberately:
  // a tile is the thing a visitor taps, so it leads with the number, not the
  // sentence. The caption is the plate of a post that has nothing else. ──
  let title: string | null = null;
  let value: string | null = null;
  let valueTone: string | undefined;
  let secondary: string | null = null;
  // The plate (a post with no media): the figure that stands where a picture would.
  let figure: string | null = null;
  let figureLabel: string | null = null;
  let plateLine: string | null = null;
  if (highlights && hasRound) {
    const toPar = highlights.heroToPar;
    title = highlights.moment;
    value = highlights.hero.value;
    // SEMANTIC COLOUR — DO NOT NEUTRALISE: green at even or under; over par is plain, never red (C1).
    if (toPar !== undefined && toPar !== null) valueTone = toneVar(totalTone(toPar));
    // The round plate of the dialect (D7): the date, the gross and the holes
    // on top in the label style, then the number to par with its label.
    const gross = heroPlayer ? String(heroPlayer.score) : null;
    figure = highlights.hero.value;
    figureLabel = highlights.hero.label;
    plateLine = [roundDate, gross, highlights.meta?.[0]?.replace(/ holes?$/i, ' H')].filter(Boolean).join(' · ') || null;
  } else if (activity) {
    const unit = readUnitPreference();
    title = activity.name;
    value = activity.distance_m ? formatDistance(activity.distance_m, unit) : null;
    secondary = formatActivityDuration(activity.moving_s || activity.elapsed_s) || null;
  } else if (highlights) {
    title = highlights.moment;
    value = highlights.hero.value;
    figure = highlights.hero.value;
    figureLabel = highlights.hero.label;
  } else if (summary) {
    title = summary.primaryLine;
    secondary = summary.secondaryLine;
  }
  // A round's row always carries its score to par (the row reads the same on
  // a photo and on a plate). Any other plate's figure already is the number:
  // the row does not say it twice.
  const rowValue = !hasMedia && !hasRound && figure !== null && figure === value ? null : value;
  const showFaces = !taggedBy && players.length > 0;
  const hasRowA = !!title || !!rowValue;
  const hasRowB = !!taggedBy || showFaces || !!traceHoles || !!secondary;
  const timeShort = tileTimeAgo(item.created_at);
  const plateKind = hasRound && highlights ? 'round' : activity ? 'activity' : figure !== null ? 'stat' : summary ? 'summary' : 'text';

  // A plate reads from its top-left corner, where the badges (and a host's
  // control) sit: when any is drawn, the plate's words start below them.
  const showTaggedBadge = item.is_tagged && !item.is_own_post && !taggedBy;
  const showStatsBadge = !!hasStats && !hasRowA;
  const plateCorner = !!cornerControl || (!hasMedia && (!!item.profile_hidden || showTaggedBadge || showStatsBadge || mediaCount > 1));

  const plate = () => {
    if (plateKind === 'round' || plateKind === 'stat') {
      return (
        <div className="ea-tile-plate ea-tile-plate-figure" data-tile-round={plateKind === 'round' ? '' : undefined}>
          {plateLine && <div className="ea-tile-micro ea-tile-soft ea-tile-clip">{plateLine}</div>}
          <div className="ea-tile-figure" style={valueTone ? { color: valueTone } : undefined}>{figure}</div>
          {figureLabel && <div className="ea-tile-micro ea-tile-soft ea-tile-clip">{figureLabel}</div>}
        </div>
      );
    }
    if (activity) {
      const def = ACTIVITY_TYPE_DEFS[activity.activity_type];
      return (
        <div className="ea-tile-plate" data-tile-activity="">
          {activity.route_preview ? (
            <RouteThumb preview={activity.route_preview} className="block h-full w-full text-brand-fg" w={160} h={110} />
          ) : (
            <span className="ea-tile-glyph bg-brand text-white">
              <FaIcon icon={activityGlyph(def.icon)} />
            </span>
          )}
        </div>
      );
    }
    if (plateKind === 'summary') {
      return (
        <div className="ea-tile-plate">
          <span className="ea-tile-glyph bg-brand text-white">
            <FaIcon icon={item.sport_key === 'golf' ? faGolfBallTee : faChartLine} />
          </span>
        </div>
      );
    }
    // Text-only posts: the caption IS the content.
    return (
      <div className="ea-tile-plate ea-tile-plate-text">
        <p className="ea-tile-caption text-secondary">{item.caption || 'Post'}</p>
      </div>
    );
  };

  const panel = (
    <div className="ea-tile-panel" data-tile-panel="">
      {hasRowA && (
        <div className="ea-tile-row" data-tile-row="a">
          {title && <span className="ea-tile-title">{title}</span>}
          {rowValue && (
            /* A score is a few characters and leads the row; a longer value ("8.42 km") is said smaller, so the name keeps its room. */
            <span className={`ea-tile-score ${rowValue.length > 4 ? 'ea-tile-score-long' : ''}`} data-tile-score="" style={valueTone ? { color: valueTone } : undefined}>
              {rowValue}
            </span>
          )}
        </div>
      )}
      {hasRowB && (
        <div className="ea-tile-row" data-tile-row="b">
          {showFaces && <TilePlayerStack players={players} />}
          {taggedBy ? (
            <>
              <div className="ea-tile-faces" data-tile-faces="">
                <span className="ea-tile-face">
                  <AvatarImage src={taggedBy.avatarUrl} alt="" size={52} fallbackInitials={getInitials(taggedBy.name)} />
                </span>
              </div>
              <span className="ea-tile-meta ea-tile-clip" data-tile-tagged-by="">by {taggedBy.name}</span>
            </>
          ) : traceHoles ? (
            /* A round's trace: on a photo its plain bars are light in both themes. */
            <div className={`ea-tile-trace ${hasMedia ? 'ea-mech ea-golf-media-trace bg-transparent' : ''}`}>
              <RoundTrace holes={traceHoles} />
            </div>
          ) : (
            secondary && <span className="ea-tile-meta ea-tile-soft ea-tile-clip">{secondary}</span>
          )}
        </div>
      )}
      <div className="ea-tile-row ea-tile-meta ea-tile-soft" data-tile-row="c">
        {/* An outline on purpose (Oct 4 2026): this heart is a COUNT, never the
            viewer's state — a filled one read as "liked". */}
        <span className="ea-tile-count" aria-label={`${item.likes_count} ${item.likes_count === 1 ? 'like' : 'likes'}`}>
          <FaIcon icon={faHeartRegular} />
          {item.likes_count}
        </span>
        <span className="ea-tile-count" aria-label={`${item.comments_count} ${item.comments_count === 1 ? 'comment' : 'comments'}`}>
          <FaIcon icon={faComment} />
          {item.comments_count}
        </span>
        {timeShort && (
          <time className="ea-tile-time" dateTime={item.created_at} aria-label={tileTimeLabel(item.created_at) ?? undefined}>
            {timeShort}
          </time>
        )}
      </div>
    </div>
  );

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      data-post-id={item.id}
      data-tile={hasMedia ? (isVideo ? 'video' : 'image') : plateKind}
      data-tile-media={hasMedia ? 'yes' : 'no'}
      data-tile-corner={plateCorner ? '' : undefined}
      /* One edge for EVERY tile, in both themes. The hover feedback is for a
         pointer only (Tailwind's `hover:` sits behind `@media (hover: hover)`):
         a firmer edge, a lift, and the picture easing in — the tile itself
         keeps its place, so it never covers its neighbours. */
      className="ea-tile group relative rounded-xl overflow-hidden bg-surface-sunken border text-left transition-[border-color,box-shadow] duration-200 hover:shadow-lg"
    >
      {hasMedia && firstMedia ? (
        <>
          {/* The media always fills the whole tile, behind the panel. */}
          <div
            className="absolute inset-0 transition-transform duration-300 ease-out group-hover:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
            onErrorCapture={onStillError}
            data-tile-media-layer=""
          >
            {isVideo ? (
              stillFailed ? (
                <MediaTile src={firstMedia.media_url} thumbnailUrl={null} kind="video" alt={item.caption || 'Video'} className="h-full w-full" sizes="(max-width: 640px) 50vw, 280px" />
              ) : (
                <MediaTile
                  src={firstMedia.media_url}
                  thumbnailUrl={firstMedia.thumbnail_url}
                  blurHash={firstMedia.blur_hash}
                  kind="video"
                  alt={item.caption || 'Video'}
                  className="h-full w-full"
                  sizes="(max-width: 640px) 50vw, 280px"
                />
              )
            ) : (
              <MediaTile
                src={firstMedia.media_url}
                blurHash={firstMedia.blur_hash}
                kind="image"
                alt={item.caption || 'Media'}
                className="h-full w-full"
                sizes="(max-width: 640px) 50vw, 280px"
              />
            )}
          </div>
          {panel}
        </>
      ) : (
        /* No media (or media that failed): a plate in the same tile shape,
           with the same bottom panel under it — in flow, so the plate and
           the panel can never sit on each other. A round's plate wears the
           mechanical dialect, as every listed round does. */
        <div
          className={`ea-tile-body ${
            plateKind === 'round'
              ? 'ea-mech'
              : plateKind === 'text'
              ? 'bg-gradient-to-br from-gray-50 to-gray-100 dark:from-stone-900 dark:to-stone-800'
              : 'bg-gradient-to-br from-violet-50 via-purple-50 to-violet-100 dark:from-violet-950/40 dark:via-purple-950/40 dark:to-violet-950/60'
          }`}
        >
          {plate()}
          {panel}
        </div>
      )}

      {/* Corner badges: what the tile is, never what it scored. */}
      <div className="ea-tile-badges" data-tile-badges="">
        <span className="flex min-w-0 flex-wrap gap-1">
          {/* Hidden from the profile — the owner's own grid only. */}
          {item.profile_hidden && (
            <span className="ea-tile-badge bg-black/70 text-white" data-tile-profile-hidden="">
              <FaIcon icon={faEyeSlash} />
              Hidden
            </span>
          )}
          {showTaggedBadge && (
            <span className="ea-tile-badge bg-green-600 text-white">
              <FaIcon icon={faUserTag} />
              Tagged
            </span>
          )}
        </span>
        <span className="flex shrink-0 gap-1">
          {/* Only when the panel says nothing about the stats: two labels for one fact is noise at this size. */}
          {showStatsBadge && (
            <span className="ea-tile-badge bg-brand text-white">+ Stats</span>
          )}
          {mediaCount > 1 && (
            <span className="ea-tile-badge bg-black/60 text-white" data-tile-count="" aria-label={`${mediaCount} items`}>
              <FaIcon icon={faLayerGroup} />
              {mediaCount}
            </span>
          )}
          {/* A video's play marker: a small mark in the corner, so the frame itself stays in view. */}
          {hasMedia && isVideo && (
            <span className="ea-tile-play" data-tile-play="" role="img" aria-label="Video">
              <FaIcon icon={faPlay} />
            </span>
          )}
        </span>
      </div>
    </button>
  );
}
