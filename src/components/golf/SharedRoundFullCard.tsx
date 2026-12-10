'use client';

import { useMemo, useState } from 'react';
import { formatDisplayName, getInitials, parseDateLocal } from '@/lib/formatters';
import { totalPenalties, formatPenaltySummary } from '@/lib/golf/penalties';
import { holePar, bestHoleFor, placements, ordinalLabel } from '@/lib/golf/scoring';
import { scoreMark, scoreName, toneTextVar, toneVar, totalTone } from '@/lib/golf/score-card';
import ScoreMark from '@/components/golf/scoring/ScoreMark';
import RoundTrace from '@/components/golf/RoundTrace';
import { pickOverviewMedia } from '@/lib/media/hero';
import { isRoundLive, isActiveParticipant } from '@/lib/golf/round-status';
import { roundParsEstimated } from '@/lib/golf/holes';
import { holeCountLabel, holeCountValue, playedHoleCount, scorecardHoleNumbers } from '@/lib/golf/round-display';
import { useBodyScrollLock } from '@/hooks/useBodyScrollLock';
import { asGameFormat, calcStablefordTotal, calcMatchStatus, GAME_FORMAT_LABELS } from '@/lib/golf/formats';
import { useDeleteRound } from '@/hooks/useDeleteRound';
import { countPartnersWithScores } from '@/lib/golf/round-delete';
import { anyScoreRecorded } from '@/lib/results/kinds';
import { COPY } from '@/lib/copy';
import ConfirmModal from '../ConfirmModal';
import MediaTile from '../media/MediaTile';
import MediaGrid from '../media/MediaGrid';
import RoundMediaManager, { RoundMediaItemControls } from './RoundMediaManager';
import RoundVideos from './RoundVideos';
import MediaCollage from '../media/MediaCollage';
import MediaLightbox from '../media/MediaLightbox';
import { toCollageItems, groupMediaBySegment, type RoundCollageItem } from '@/lib/golf/round-media';
import { segmentLabel } from '@/lib/sports/segment-schemas';
import LazyImage from '../LazyImage';
import CourseInfoCard from './CourseInfoCard';
import { embeddedCourseToInfo } from '@/lib/golf/course-info';
import type { CompleteGolfScorecard } from '@/types/group-posts';
import FaIcon from '@/components/FaIcon';
import { faChevronRight } from '@/lib/icons/fa/chevron-right';
import { faFlagCheckered } from '@/lib/icons/fa/flag-checkered';
import { faGolfBallTee } from '@/lib/icons/fa/golf-ball-tee';
import { faImages } from '@/lib/icons/fa/images';
import { faPenToSquare } from '@/lib/icons/fa/pen-to-square';
import { faPeopleArrows } from '@/lib/icons/fa/people-arrows';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { faStar } from '@/lib/icons/fa/star';
import { faTrash } from '@/lib/icons/fa/trash';
import { faTree } from '@/lib/icons/fa/tree';
import { faTrophy } from '@/lib/icons/fa/trophy';
import { faWarehouse } from '@/lib/icons/fa/warehouse';
import { faXmark } from '@/lib/icons/fa/xmark';
import { faTable } from '@/lib/icons/fa/table';
import type { FaIconDef } from '@/lib/icons/fa-icon';

type RoundTabId = 'overview' | 'scorecard' | 'media';

const TABS: Array<{ id: RoundTabId; label: string; icon: FaIconDef }> = [
  { id: 'overview', label: 'Overview', icon: faTrophy },
  { id: 'scorecard', label: 'Full Scorecard', icon: faTable },
  // Always present, even with no media: post-round uploads are legal, so the
  // tab is where you go to ADD photos as well as to see them.
  { id: 'media', label: 'Media', icon: faImages },
];

interface SharedRoundFullCardProps {
  scorecard: CompleteGolfScorecard;
  currentUserId?: string;
  onClose: () => void;
  onAddScores?: (participantId: string) => void;
  /** Called after the creator ends the round so the parent refetches the scorecard. */
  onStatusChange?: () => void;
  /** Called after the creator deletes the round. Also GATES the header's
   *  Delete button — surfaces that don't pass it don't get the button. */
  onDeleted?: () => void;
  /**
   * Called after media is added, reassigned or removed — a plain refetch.
   *
   * Deliberately SEPARATE from onStatusChange: on /live that one navigates
   * away to the finished post, which is right when a round ends and very wrong
   * when someone just corrected a photo's hole.
   */
  onMediaChanged?: () => void;
}

/** Placement chip for the leaderboard, in BRAND VIOLET (Tom's call — the
 *  gold/silver/bronze first cut read "cartoony" against the app). Rank is
 *  expressed as a descending ramp of brightness AND polish: 1st is the
 *  lightest violet with the strongest shine and an outer glow; each step
 *  down is darker with less shine; 4th+ is matte with none. Ties share a
 *  rank (placements()). One literal ramp for both themes — brand is brand,
 *  same rule as metal medals and white pills. */
/* Dec 10 2026 (the after-the-round spec, D5): the rank plate of the dialect —
 * a recessed plate with the place in mono, gold for first. Ties still share a
 * rank (placements()). */
function PlacementBadge({ rank }: { rank: number }) {
  const first = rank === 1;
  return (
    <span
      className="ea-mech-readout inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] text-[11px]"
      style={first
        ? { backgroundColor: 'var(--mech-gold-fill)', boxShadow: 'inset 0 0 0 1.5px var(--mech-gold)', color: 'var(--mech-gold-text)' }
        : { backgroundColor: 'var(--mech-recess)', boxShadow: 'var(--mech-recess-depth)', color: 'var(--mech-text-soft)' }}
      data-round-rank={rank}
    >
      {ordinalLabel(rank)}
    </span>
  );
}

/** A round total to par in the card's words: E, +n, −n. */
const toParWord = (toPar: number) => (toPar === 0 ? 'E' : toPar > 0 ? `+${toPar}` : `−${Math.abs(toPar)}`);

export default function SharedRoundFullCard({
  scorecard,
  currentUserId,
  onClose,
  onAddScores,
  onStatusChange,
  onMediaChanged,
  onDeleted
}: SharedRoundFullCardProps) {
  const { group_post, golf_data, participants } = scorecard;
  // Mounted only while open — lock background scroll for the whole lifetime
  useBodyScrollLock();

  const [activeTab, setActiveTab] = useState<RoundTabId>('overview');
  const [showEndConfirm, setShowEndConfirm] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [endingRound, setEndingRound] = useState(false);
  const [endRoundError, setEndRoundError] = useState<string | null>(null);
  // An event's round is the organizer's record: its Delete keeps hiding.
  const isEventRound = !!(group_post as { sport_event_round_id?: string | null }).sport_event_round_id;
  const { deleteRound, deleting } = useDeleteRound(group_post.id, onDeleted, { eventRound: isEventRound });
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);
  const [courseOpen, setCourseOpen] = useState(false);

  // Flat, view-ready list — ordered by hole so the lightbox's prev/next walks
  // the round the way it was played, not the order rows happen to come back in.
  const roundMediaItems = useMemo(() => toCollageItems(scorecard.media), [scorecard.media]);
  const mediaBySegment = useMemo(() => groupMediaBySegment(roundMediaItems), [roundMediaItems]);
  const roundLive = isRoundLive(group_post);
  const isCreator = currentUserId === group_post.creator_id;

  // What the GROUP actually played. golf_data.holes_played is written once at
  // round creation and never recomputed, so a live round created before any
  // score exists claims 18 forever. Union across ACTIVE participants only —
  // a declined player's stale rows must not inflate the round's length.
  const holesActuallyPlayed = playedHoleCount(
    participants
      .filter(p => isActiveParticipant(p.participant.status))
      .flatMap(p => p.scores.hole_scores ?? [])
  );

  // Game format drives the leaderboard: stroke (lowest strokes), stableford
  // (highest points), match (head-to-head status banner, 2 scorers).
  const gameFormat = asGameFormat(golf_data.game_format);
  const stablefordPointsFor = (holeScores: { hole_number: number; strokes: number }[] | undefined) =>
    calcStablefordTotal(holeScores || []).points;

  const matchScorers = gameFormat === 'match'
    ? participants.filter(p => isActiveParticipant(p.participant.status) && (p.scores.hole_scores?.length || 0) > 0)
    : [];
  const matchStatus = matchScorers.length === 2
    ? calcMatchStatus(matchScorers[0].scores.hole_scores, matchScorers[1].scores.hole_scores, golf_data.holes_played)
    : null;
  const matchLeaderName = matchStatus && matchStatus.leaderIndex !== null
    ? formatDisplayName(
        matchScorers[matchStatus.leaderIndex].participant.profile!.first_name,
        null,
        matchScorers[matchStatus.leaderIndex].participant.profile!.last_name,
        matchScorers[matchStatus.leaderIndex].participant.profile!.full_name
      )
    : null;

  // FINISH (Drafts round, Oct 2026): the creator's explicit end — Finish and
  // Post are two actions; this writes the record (round-finish.ts) and the
  // post stays a draft until posted from the review screen. Offered once
  // someone has scored ('active'); a scoreless 'pending' round has nothing
  // to finish — its creator discards it (Delete Round). Completion is also
  // automatic when everyone who scored has finished.
  const handleEndRound = async () => {
    setEndingRound(true);
    setEndRoundError(null);
    try {
      const response = await fetch(`/api/group-posts/${group_post.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'completed' })
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to end round');
      }
      onStatusChange?.();
    } catch (err) {
      console.error('End round failed:', err);
      setEndRoundError(err instanceof Error ? err.message : 'Failed to end round');
    } finally {
      setEndingRound(false);
      setShowEndConfirm(false);
    }
  };

  // Format date. parseDateLocal, not new Date(): group_posts.date is a
  // date-only string, which new Date() reads as UTC midnight — that showed
  // yesterday's date in any US timezone.
  const formattedDate = parseDateLocal(group_post.date).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric'
  });

  // Get all hole numbers present (supports flexible holes)
  // Oct 31 2026 (Tom: the scorecard is missing while playing): the columns were
  // only the holes already scored, so a round with no scores had no table at
  // all, on every course. Unfinished rounds show the whole card.
  const allHoleNumbers = scorecardHoleNumbers(
    participants.flatMap(p => p.scores.hole_scores?.map(h => h.hole_number) || []),
    golf_data.holes_played,
    golf_data.hole_data,
    group_post.status === 'completed'
  );

  // Split into front 9 and back 9 (if applicable)
  const front9 = allHoleNumbers.filter(h => h <= 9);
  const back9 = allHoleNumbers.filter(h => h > 9);

  // Per-hole par via the shared domain helper — real course pars when the
  // round carries hole_data (migration 039), the documented par-4 fallback
  // for legacy rounds.
  const roundHoleData = golf_data.hole_data ?? null;
  const parFor = (holeNum: number) => holePar(holeNum, roundHoleData);
  const yardsFor = (holeNum: number): number | null => {
    const y = roundHoleData?.find(h => h.hole === holeNum)?.yardage;
    return typeof y === 'number' && y > 0 ? y : null;
  };
  const roundHasYardage = allHoleNumbers.some(h => yardsFor(h) != null);

  // Find current user's participant record
  const currentUserParticipant = participants.find(
    p => p.participant.profile_id === currentUserId
  );

  // The footer exists ONLY to offer scoring. Close is the header X — a second
  // Close button in a footer was half of the two-bar stack that squeezed the
  // scroll area, and duplicating an affordance already on screen adds nothing.
  const canScore = !!currentUserParticipant && !!onAddScores;

  // Curating media is for people IN the round (or its creator) — RLS enforces
  // the same rule server-side; this just avoids showing controls that would
  // 403. Not gated on liveness: adding after the round is the point.
  const canManageMedia = (!!currentUserParticipant || isCreator) && !!onMediaChanged;

  // Overview shows only the best one or two, chosen rather than sliced:
  // video first, then anything from the best-scoring hole, then the earliest.
  // (`is_highlight` — the athlete's explicit override — lands with migration
  // 062; the picker already accepts it.)
  const bestHole = useMemo(
    () => bestHoleFor(currentUserParticipant?.scores.hole_scores, roundHoleData),
    [currentUserParticipant, roundHoleData]
  );
  const overviewMedia = useMemo(
    () => pickOverviewMedia(roundMediaItems.map(m => ({ ...m, segment: m.segment ?? null })), { bestSegment: bestHole }, 2),
    [roundMediaItems, bestHole]
  );
  // Segment -> its media, for the scorecard's media band. Event-level items are
  // excluded: they belong to no column.
  const segmentsWithMedia = useMemo(() => {
    const map = new Map<number, RoundCollageItem[]>();
    for (const [segment, group] of mediaBySegment) {
      if (segment !== null) map.set(segment, group);
    }
    return map;
  }, [mediaBySegment]);



  const renderScorecardTable = (holeNumbers: number[], title: string) => {
    if (holeNumbers.length === 0) return null;



    return (
      <div className="mb-4 min-w-0" data-round-nine={title}>
        <div className="ea-mech-panel rounded-2xl overflow-hidden">
          {/* Table Header. Dec 10 2026 (H6): the nine FITS the width on a
              phone — a fixed layout, a 44 px label column (the player's
              avatar is the row's label there; the name returns from sm), nine
              equal hole columns and the total. No sideways scrolling. */}
          <div>
            <table className="w-full table-fixed text-xs ea-mech-readout !font-medium">
              <colgroup>
                <col className="w-[44px] sm:w-[120px]" />
                {holeNumbers.map(holeNum => <col key={holeNum} />)}
                <col className="w-[36px] sm:w-[48px]" />
              </colgroup>
              <thead>
                <tr className="border-b border-border">
                  <th className="text-left py-2 pl-2 sm:px-3 ea-mech-micro !text-[9px] truncate" title={title}>
                    <span className="sm:hidden">{title === 'Front 9' ? 'F9' : title === 'Back 9' ? 'B9' : 'Hole'}</span>
                    <span className="hidden sm:inline">{title}</span>
                  </th>
                  {holeNumbers.map(holeNum => (
                    <th key={holeNum} className="text-center py-2 px-0 font-bold text-secondary">
                      {holeNum}
                    </th>
                  ))}
                  <th className="text-center py-2 px-0 ea-mech-micro !text-[9px] bg-surface-sunken">
                    {title === 'Front 9' ? 'OUT' : title === 'Back 9' ? 'IN' : 'TOT'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {/* Yardage Row (Nov 19 2026, Tom: the posted card showed no yards). The
                    round already carries each hole's yardage; it was never drawn.
                    Only when the round has one: an unknown yardage is a dash. */}
                {roundHasYardage && (
                  <tr className="border-b border-border" data-round-yardage-row="">
                    <td className="py-2 pl-2 sm:px-3 ea-mech-micro !text-[9px]">YDS</td>
                    {holeNumbers.map(holeNum => (
                      <td key={holeNum} className="text-center py-2 px-0 text-[10px] sm:text-xs text-secondary" data-round-yardage={holeNum}>
                        {yardsFor(holeNum) ?? '–'}
                      </td>
                    ))}
                    <td className="text-center py-2 px-0 text-[10px] sm:text-xs font-bold text-secondary bg-surface-sunken" data-round-yardage-sum="">
                      {holeNumbers.reduce((sum, h) => sum + (yardsFor(h) ?? 0), 0) || '–'}
                    </td>
                  </tr>
                )}

                {/* Par Row */}
                <tr className="border-b border-border">
                  <td className="py-2 pl-2 sm:px-3 ea-mech-micro !text-[9px] whitespace-nowrap">
                    {/* Pars estimated from the map's hole length (Nov 18 2026) stay marked on the posted card. */}
                    {roundParsEstimated(roundHoleData) ? <span data-round-par-estimated="">PAR (est.)</span> : 'PAR'}
                  </td>
                  {holeNumbers.map(holeNum => (
                    <td key={holeNum} className="text-center py-2 px-0 font-bold text-primary">
                      {parFor(holeNum)}
                    </td>
                  ))}
                  <td className="text-center py-2 px-0 font-bold text-primary bg-surface-sunken">
                    {holeNumbers.reduce((sum, h) => sum + parFor(h), 0)}
                  </td>
                </tr>

                {/* Player Rows */}
                {participants
                  .filter(p => isActiveParticipant(p.participant.status))
                  .map(({ participant, scores }) => {
                    const profile = participant.profile!;
                    const displayName = formatDisplayName(
                      profile.first_name,
                      null,
                      profile.last_name,
                      profile.full_name
                    );

                    // Create map of hole scores
                    const holeScoresMap = new Map(
                      scores.hole_scores?.map(hs => [hs.hole_number, hs]) || []
                    );

                    // Calculate subtotal for these holes
                    const subtotal = holeNumbers.reduce((sum, holeNum) => {
                      const hole = holeScoresMap.get(holeNum);
                      return sum + (hole?.strokes || 0);
                    }, 0);

                    // Penalty total across these holes (0 renders nothing)
                    const penaltyTotal = holeNumbers.reduce(
                      (sum, holeNum) => sum + totalPenalties(holeScoresMap.get(holeNum)?.penalties),
                      0
                    );

                    const isCurrentUser = participant.profile_id === currentUserId;

                    return (
                      <tr key={participant.id} className="border-b border-border last:border-b-0" data-round-player-row={participant.profile_id}>
                        <td className="py-2 pl-2 sm:px-3">
                          <div className="flex items-center gap-2" title={displayName}>
                            {/* The avatar is the row's label on a phone (the
                                name is its text alternative); from sm the name
                                sits beside it. */}
                            <span className="shrink-0">
                              {profile.avatar_url ? (
                                <LazyImage
                                  src={profile.avatar_url}
                                  alt={displayName}
                                  className="w-6 h-6 rounded-full object-cover flex-shrink-0"
                                  width={24}
                                  height={24}
                                />
                              ) : (
                                <div className="w-6 h-6 rounded-full bg-gray-200 dark:bg-stone-800 flex items-center justify-center flex-shrink-0" role="img" aria-label={displayName}>
                                  <span className="text-[10px] font-medium text-tertiary" aria-hidden="true">
                                    {getInitials(displayName)}
                                  </span>
                                </div>
                              )}
                            </span>
                            <span className={`hidden sm:inline font-sans font-bold text-primary text-xs min-w-0 truncate ${isCurrentUser ? 'text-brand-fg' : ''}`}>
                              {displayName}
                            </span>
                          </div>
                        </td>

                        {holeNumbers.map(holeNum => {
                          const hole = holeScoresMap.get(holeNum);
                          if (!hole) {
                            return (
                              <td key={holeNum} className="text-center py-2 px-0">
                                <span className="text-decor text-xs">-</span>
                              </td>
                            );
                          }

                          // SEMANTIC COLOUR — DO NOT NEUTRALISE. One score
                          // language since Dec 10 2026 (C1): the score's tone
                          // (eagle gold, birdie and par green, bogey plain,
                          // double yellow, worse red) as a 12 % tint and the
                          // number's colour, and the paper card's mark around
                          // it (circle under par, square over) so colour is
                          // never the only signal.
                          const par = parFor(holeNum);
                          const tone = scoreName(hole.strokes, par).tone;
                          const penCount = totalPenalties(hole.penalties);

                          return (
                            <td key={holeNum} className="text-center py-1.5 px-0">
                              <div
                                className="relative rounded-[6px] mx-auto w-[26px] h-[26px] sm:w-7 sm:h-7 flex items-center justify-center text-[13px] font-bold"
                                style={{ color: toneTextVar(tone) }}
                                title={penCount > 0 ? formatPenaltySummary(hole.penalties) : undefined}
                                data-round-score={scoreMark(hole.strokes, par)}
                              >
                                {/* The 12 % tint: a layer, not a colour function (the browser floor is iOS 15). */}
                                {tone !== 'text' && <span aria-hidden="true" className="absolute inset-0 rounded-[6px] opacity-[0.12]" style={{ backgroundColor: toneVar(tone) }} />}
                                <ScoreMark kind={scoreMark(hole.strokes, par)} size={17} colour={toneVar(tone)} />
                                <span className="relative">{hole.strokes}</span>
                                {penCount > 0 && (
                                  <span className="absolute -top-1 -right-1 text-[10px] font-bold" style={{ color: 'var(--mech-danger-text)' }}>
                                    {penCount}
                                  </span>
                                )}
                              </div>
                            </td>
                          );
                        })}

                        <td className="text-center py-2 px-0 bg-surface-sunken">
                          <span className="font-bold text-primary text-sm">
                            {subtotal || '-'}
                          </span>
                          {penaltyTotal > 0 && (
                            <div className="text-[9px] text-tertiary">{penaltyTotal} pen</div>
                          )}
                        </td>
                      </tr>
                    );
                  })}

                {/* Pending/No Scores Rows */}
                {participants
                  .filter(p => isActiveParticipant(p.participant.status) && !p.scores.total_score)
                  .map(({ participant }) => {
                    const profile = participant.profile!;
                    const displayName = formatDisplayName(
                      profile.first_name,
                      null,
                      profile.last_name,
                      profile.full_name
                    );
                    const isCurrentUser = participant.profile_id === currentUserId;

                    return (
                      <tr key={participant.id} className="border-b border-border last:border-b-0">
                        <td className="py-2 pl-2 sm:px-3">
                          <div className="flex items-center gap-2" title={displayName}>
                            {profile.avatar_url ? (
                              <LazyImage
                                src={profile.avatar_url}
                                alt={displayName}
                                className="w-6 h-6 rounded-full object-cover flex-shrink-0"
                                width={24}
                                height={24}
                              />
                            ) : (
                              <div className="w-6 h-6 rounded-full bg-gray-300 dark:bg-stone-700 flex items-center justify-center flex-shrink-0">
                                <span className="text-[10px] font-medium text-tertiary">
                                  {getInitials(displayName)}
                                </span>
                              </div>
                            )}
                            <span className={`hidden sm:inline font-sans font-bold text-tertiary text-xs truncate ${isCurrentUser ? 'text-brand-fg' : ''}`}>
                              {displayName}
                            </span>
                          </div>
                        </td>

                        {holeNumbers.map(holeNum => (
                          <td key={holeNum} className="text-center py-2 px-0">
                            <span className="text-decor text-xs">-</span>
                          </td>
                        ))}

                        <td className="text-center py-2 px-0">
                          {isCurrentUser && onAddScores ? (
                            <button
                              onClick={() => onAddScores(participant.id)}
                              className="font-sans text-xs text-brand-fg hover:text-brand-fg-strong font-bold py-2 min-h-[40px] w-full rounded-md hover:bg-brand-soft"
                            >
                              Add
                            </button>
                          ) : (
                            <span className="text-faint text-[10px]" title="Awaiting scores"><span aria-hidden="true">–</span><span className="sr-only">Awaiting scores</span></span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      {/* Dec 10 2026 (the after-the-round spec, D5): the dialog wears the
          mechanical dialect — an `.ea-mech` scope, so every house token inside
          it is the dialect's. What it holds and who may do what are unchanged. */}
      <div className="ea-mech bg-surface rounded-[18px] shadow-2xl max-w-6xl w-full max-h-modal overflow-hidden flex flex-col border border-border" data-round-card="">
        {/* Header. `shrink-0` so it keeps its height and the SCROLL AREA absorbs
            the overflow instead — without it a tall header squeezes `flex-1`. */}
        <div className="shrink-0 p-4 sm:px-6 sm:py-5">
          <div className="flex items-start justify-between">
            {/* `min-w-0` + `break-words`: a long course name wraps inside the
                card on a phone instead of pushing the buttons off it. */}
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-3 mb-2 flex-wrap">
                <h2 className="text-2xl font-black min-w-0 break-words" data-round-course-name="">{golf_data.course_name}</h2>
                {roundLive && (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-red-600 text-white text-xs font-bold rounded-full">
                    <span className="w-1.5 h-1.5 bg-white rounded-full animate-pulse" aria-hidden="true"></span>
                    LIVE
                  </span>
                )}
                {group_post.status === 'completed' && (
                  <span className="ea-mech-micro ea-mech-recess inline-flex h-6 items-center gap-1.5 rounded-xl px-[9px]" data-round-final="">
                    <FaIcon icon={faFlagCheckered} className="text-[10px]" />
                    FINAL
                  </span>
                )}
                {gameFormat !== 'stroke' && (
                  <span className="ea-mech-micro ea-mech-recess inline-flex h-6 items-center gap-1.5 rounded-xl px-[9px]">
                    <FaIcon icon={gameFormat === 'stableford' ? faStar : faPeopleArrows} className="text-[10px]" />
                    {GAME_FORMAT_LABELS[gameFormat].toUpperCase()}
                  </span>
                )}
                {/* The "Updates paused" chip used to live here, un-gated by
                    status, so a FINAL round contradicted itself by claiming its
                    scores might still change. It now renders once, on the
                    persistent surface (QuickView / the /live page), never in
                    this transient modal and never beside the FINAL badge. */}
              </div>
              <div className="ea-mech-micro flex items-center gap-x-2 gap-y-1 flex-wrap">
                <span>{formattedDate}</span>
                <span aria-hidden="true">·</span>
                <span>{holeCountLabel(holesActuallyPlayed, golf_data.holes_played)}</span>
                {golf_data.tee_color && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{golf_data.tee_color.charAt(0).toUpperCase() + golf_data.tee_color.slice(1)} Tees</span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1">
                  <FaIcon icon={golf_data.round_type === 'indoor' ? faWarehouse : faTree} />
                  {golf_data.round_type === 'indoor' ? 'INDOOR' : 'OUTDOOR'}
                </span>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 ml-4">
              {isCreator && group_post.status === 'active' && (
                <button
                  onClick={() => setShowEndConfirm(true)}
                  disabled={endingRound}
                  className="live-stage-option ea-mech-btn flex items-center gap-2 disabled:opacity-60 text-sm font-bold px-3 py-2 rounded-[12px] min-h-[44px] min-w-[44px] justify-center"
                  aria-label="Finish round"
                  data-round-finish=""
                >
                  <FaIcon icon={faFlagCheckered} />
                  {/* Icon-only below sm — the label crowds the modal title at 360px */}
                  <span className="hidden sm:inline">{endingRound ? 'Finishing…' : 'Finish round'}</span>
                </button>
              )}
              {/* Delete Round — covers 'pending' too (a zero-score round can't
                  even be ended); completed rounds delete via the post trash. */}
              {isCreator && group_post.status !== 'completed' && onDeleted && (
                <button
                  onClick={() => setShowDeleteConfirm(true)}
                  disabled={deleting}
                  className="live-stage-option live-stage-option-delete ea-mech-btn flex items-center gap-2 disabled:opacity-60 text-sm font-bold px-3 py-2 rounded-[12px] min-h-[44px] min-w-[44px] justify-center"
                  aria-label="Delete round"
                >
                  <FaIcon icon={deleting ? faSpinner : faTrash} spin={deleting ? true : false} />
                  <span className="hidden sm:inline">Delete</span>
                </button>
              )}
              <button
                onClick={onClose}
                className="ea-mech-btn text-secondary text-xl font-bold min-w-[44px] min-h-[44px] flex items-center justify-center rounded-full"
                aria-label="Close"
              >
                <FaIcon icon={faXmark} />
              </button>
            </div>
          </div>
          {endRoundError && (
            <div className="mt-2 text-sm font-semibold rounded px-3 py-1.5" role="alert" style={{ color: 'var(--mech-bad-text)', boxShadow: 'inset 0 0 0 1px var(--mech-bad)' }}>
              {endRoundError}
            </div>
          )}
        </div>

        {/* Tabs. Given ARIA here — these were hand-rolled <button>s with no
            tablist/tab/tabpanel roles at all, so a screen reader had no way to
            know they were tabs.

            The strip scrolls sideways below md instead of wrapping: three
            icon+label tabs are ~380px of intrinsic width, which wrapped the
            labels mid-word on every phone. Same pattern as ProfileMediaTabs —
            edge fades signal the off-screen tab, scrollbar stays hidden. */}
        {/* Dec 10 2026: a three-way switch (a recessed track, the selected key
            raised). Three equal keys fit every phone, so nothing scrolls
            sideways. The middle key reads "Scorecard"; its accessible name is
            still "Full Scorecard". */}
        <div className="shrink-0 px-4 pb-3 sm:px-6">
          <div className="ea-mech-recess grid grid-cols-3 rounded-[13px] p-[3px]" role="tablist" aria-label="Round detail sections">
            {TABS.map(tab => {
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  id={`round-tab-${tab.id}`}
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`round-panel-${tab.id}`}
                  aria-label={tab.id === 'media' && roundMediaItems.length > 0 ? `${tab.label}, ${roundMediaItems.length}` : tab.label}
                  onClick={() => setActiveTab(tab.id)}
                  className="ea-mech-key inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-[10px] text-[13px] font-semibold"
                >
                  <span className="truncate">{tab.id === 'scorecard' ? 'Scorecard' : tab.label}</span>
                  {tab.id === 'media' && roundMediaItems.length > 0 && (
                    <span className="ea-mech-readout text-[11px] !font-medium" style={{ color: 'var(--mech-label)' }}>
                      {roundMediaItems.length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* `min-h-0` IS LOAD-BEARING, not tidying. A column flex item defaults to
            `min-height: auto`, which refuses to shrink below its content — so this
            pane grew past the panel's `max-h-modal`, and the panel's
            `overflow-hidden` clipped the bottom rather than letting it scroll.
            That is why "N of 18 holes" was cut in half. Do not remove. */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6">
          {/* Overview Tab */}
          {activeTab === 'overview' && (
            <div className="space-y-4" id="round-panel-overview" role="tabpanel" aria-labelledby="round-tab-overview">
              {/* MEDIA LEADS. The round's own content — the photos and who
                  played — comes before the reference material; the course
                  details sit collapsed at the bottom (Tom, Aug 2026).
                  Still a TEASER, not the gallery: the page used to get longer
                  and messier the more someone posted, so the rest lives in
                  the Media tab. Self-hides when empty, so a round with no
                  photos opens straight onto the scores. */}
              {roundMediaItems.length > 0 && (
                <div>
                  <MediaCollage
                    items={overviewMedia}
                    max={2}
                    // Hero-sized tiles in a max-w-6xl modal: full-bleed on
                    // phones, up to ~550px each when two share the row.
                    sizes="(max-width: 640px) 100vw, 552px"
                    onSelect={i =>
                      setLightboxIndex(
                        roundMediaItems.findIndex(m => m.id === overviewMedia[i].id)
                      )
                    }
                  />
                  {roundMediaItems.length > overviewMedia.length && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('media')}
                      className="mt-2 text-sm font-semibold text-brand-fg hover:text-brand-fg-strong"
                    >
                      See all {roundMediaItems.length} photos and videos
                    </button>
                  )}
                </div>
              )}
              {/* Match play status banner */}
              {matchStatus && matchStatus.thru > 0 && (
                <div className="flex items-center gap-3 bg-surface-muted border border-border rounded-lg px-4 py-3">
                  <FaIcon icon={faPeopleArrows} className="text-muted text-lg" />
                  <div>
                    <div className="text-base font-black text-primary">
                      {matchStatus.leaderIndex === null
                        ? matchStatus.summary
                        : `${matchLeaderName} ${matchStatus.final ? 'wins' : ''} ${matchStatus.summary}`.replace(/\s+/g, ' ')}
                    </div>
                    {!matchStatus.final && (
                      <div className="text-xs font-semibold text-tertiary">
                        {matchStatus.remaining} hole{matchStatus.remaining === 1 ? '' : 's'} remaining
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Leaderboard */}
              <div className="bg-surface rounded-lg border border-border overflow-hidden">
                <div className="bg-surface-muted px-4 py-3 border-b border-border">
                  <h3 className="text-lg font-black text-primary">
                    <FaIcon icon={participants.filter(p => isActiveParticipant(p.participant.status)).length > 1 ? faTrophy : faGolfBallTee} className="mr-2" />
                    {participants.filter(p => isActiveParticipant(p.participant.status)).length > 1 ? 'Leaderboard' : 'Your Round'}
                    {gameFormat === 'stableford' && (
                      <span className="ml-2 text-sm font-bold text-muted">(points — highest wins)</span>
                    )}
                  </h3>
                </div>
                <div className="divide-y divide-border">
                  {(() => {
                  const ranked = participants
                    .filter(p => isActiveParticipant(p.participant.status) && p.scores.total_score !== null)
                    .sort((a, b) =>
                      gameFormat === 'stableford'
                        ? stablefordPointsFor(b.scores.hole_scores) - stablefordPointsFor(a.scores.hole_scores)
                        : (a.scores.total_score || Infinity) - (b.scores.total_score || Infinity)
                    );
                  // Tie-aware competition ranking (1, 1, 3, ...) over the same
                  // metric the sort used — equal rounds share a medal.
                  const ranks = placements(
                    ranked.map(p =>
                      gameFormat === 'stableford'
                        ? stablefordPointsFor(p.scores.hole_scores)
                        : (p.scores.total_score || Infinity)
                    )
                  );
                  return ranked.map(({ participant, scores }, index) => {
                      const profile = participant.profile!;
                      const displayName = formatDisplayName(
                        profile.first_name,
                        null,
                        profile.last_name,
                        profile.full_name
                      );
                      const isCurrentUser = participant.profile_id === currentUserId;

                      return (
                        <div key={participant.id} className="flex items-center gap-3 p-3 sm:gap-4 sm:p-4" style={isCurrentUser ? { backgroundColor: 'var(--mech-selected-fill)' } : undefined} data-round-leader={participant.profile_id}>
                          {/* Placement medal — ties share a rank */}
                          <PlacementBadge rank={ranks[index]} />

                          {/* Avatar */}
                          {profile.avatar_url ? (
                            <LazyImage
                              src={profile.avatar_url}
                              alt={displayName}
                              className="w-12 h-12 rounded-full object-cover flex-shrink-0"
                              width={48}
                              height={48}
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-gradient-to-br from-violet-500 to-purple-600 flex items-center justify-center flex-shrink-0">
                              <span className="text-white text-sm font-bold">
                                {getInitials(displayName)}
                              </span>
                            </div>
                          )}

                          {/* Name */}
                          <div className="flex-1 min-w-0">
                            <div className="font-bold text-[15px] break-words text-primary">
                              {displayName}
                              {isCurrentUser && <span className="ea-mech-micro ml-2 inline-block rounded-md px-1.5 align-middle !text-[9px]" style={{ color: 'var(--mech-accent-light)', boxShadow: 'inset 0 0 0 1px var(--mech-badge-ring)' }}>You</span>}
                            </div>
                            {/* The round trace: this player's 18 holes at a glance. */}
                            {(scores.hole_scores?.length ?? 0) > 0 && (
                              <RoundTrace
                                className="mt-1 max-w-[220px]"
                                holes={(() => {
                                  const strip: Array<{ strokes: number; par: number }> = [];
                                  for (const h of scores.hole_scores ?? []) if (h.hole_number >= 1 && h.hole_number <= 18) strip[h.hole_number - 1] = { strokes: h.strokes, par: parFor(h.hole_number) };
                                  return strip;
                                })()}
                              />
                            )}
                            <div className="ea-mech-micro mt-1 !text-[9px]">
                              {scores.holes_completed} of {golf_data.holes_played} holes
                              {scores.scores_confirmed === false && !isCurrentUser && (
                                <span className="ml-2 text-xs text-amber-700 dark:text-amber-300">
                                  <FaIcon icon={faPenToSquare} className="mr-1" />entered by organizer
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Creator keeps the card for the group — classic
                              one-person-scores golf. API attributes via
                              entered_by + scores_confirmed=false. */}
                          {isCreator && !isCurrentUser && onAddScores && (
                            <button
                              onClick={() => onAddScores(participant.id)}
                              className="text-sm font-bold text-brand-fg hover:text-brand-fg-strong px-3 py-2 rounded-lg border border-violet-200 dark:border-violet-800 hover:bg-brand-soft transition-colors flex-shrink-0"
                            >
                              Edit
                            </button>
                          )}

                          {/* Score — stableford leads with points, others with
                              strokes. shrink-0: with the medal in the row a
                              long wrapped name must never squeeze the score. */}
                          <div className="text-right shrink-0">
                            {gameFormat === 'stableford' ? (
                              <>
                                <div className="text-3xl font-black text-primary">
                                  {stablefordPointsFor(scores.hole_scores)}
                                  <span className="text-sm font-bold text-muted ml-1">pts</span>
                                </div>
                                <div className="text-sm font-bold text-tertiary">{scores.total_score} strokes</div>
                              </>
                            ) : (
                              /* The player line of the dialect: to par large, strokes
                                 small and grey. SEMANTIC COLOUR — DO NOT NEUTRALISE:
                                 green at even or under; over par is plain, never red (C1). */
                              scores.to_par !== null ? (
                                <>
                                  <div className="ea-mech-readout text-[24px] leading-none" style={{ color: toneVar(totalTone(scores.to_par)) }} data-round-to-par="">{toParWord(scores.to_par)}</div>
                                  <div className="ea-mech-readout mt-1 text-[12px] !font-medium leading-none" style={{ color: 'var(--mech-label)' }} data-round-strokes="">{scores.total_score}</div>
                                </>
                              ) : (
                                <div className="ea-mech-readout text-[24px] leading-none" data-round-strokes="">{scores.total_score}</div>
                              )
                            )}
                          </div>
                        </div>
                      );
                  });
                  })()}

                  {/* Players without scores */}
                  {participants
                    .filter(p => isActiveParticipant(p.participant.status) && !p.scores.total_score)
                    .map(({ participant }) => {
                      const profile = participant.profile!;
                      const displayName = formatDisplayName(
                        profile.first_name,
                        null,
                        profile.last_name,
                        profile.full_name
                      );
                      const isCurrentUser = participant.profile_id === currentUserId;

                      return (
                        <div key={participant.id} className="flex items-center gap-4 p-4 bg-surface-muted">
                          <div className="w-10 h-10 flex-shrink-0 flex items-center justify-center">
                            <span className="text-2xl font-black text-gray-300 dark:text-decor">-</span>
                          </div>

                          {profile.avatar_url ? (
                            <LazyImage
                              src={profile.avatar_url}
                              alt={displayName}
                              className="w-12 h-12 rounded-full object-cover flex-shrink-0 opacity-60"
                              width={48}
                              height={48}
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-gray-300 dark:bg-stone-700 flex items-center justify-center flex-shrink-0">
                              <span className="text-tertiary text-sm font-bold">
                                {getInitials(displayName)}
                              </span>
                            </div>
                          )}

                          <div className="flex-1 min-w-0">
                            <div className={`font-bold text-base ${isCurrentUser ? 'text-brand-fg-strong' : 'text-tertiary'}`}>
                              {displayName}
                              {isCurrentUser && <span className="ea-mech-micro ml-2 inline-block rounded-md px-1.5 align-middle !text-[9px]" style={{ color: 'var(--mech-accent-light)', boxShadow: 'inset 0 0 0 1px var(--mech-badge-ring)' }}>You</span>}
                            </div>
                            <div className="text-sm text-muted italic">
                              {isCurrentUser && onAddScores ? 'Tap to add your scores' : 'Awaiting scores'}
                            </div>
                          </div>

                          {isCreator && !isCurrentUser && onAddScores && (
                            <button
                              onClick={() => onAddScores(participant.id)}
                              className="text-sm font-bold text-brand-fg hover:text-brand-fg-strong px-3 py-2 rounded-lg border border-violet-200 dark:border-violet-800 hover:bg-brand-soft transition-colors flex-shrink-0"
                            >
                              Add scores
                            </button>
                          )}

                          {isCurrentUser && onAddScores && (
                            <button
                              onClick={() => onAddScores(participant.id)}
                              className="bg-brand hover:bg-brand-hover text-white font-bold py-2 px-4 rounded-lg text-sm transition-colors"
                            >
                              Add Scores
                            </button>
                          )}
                        </div>
                      );
                    })}
                </div>
              </div>

              {/* COURSE DETAILS — collapsed by default. Reference material,
                  not the round's content, so it sits last and folded; opening
                  it reveals the club info and, one tap further, the GPS map.
                  The Round Details grid lives INSIDE it: it is the same class
                  of information, and leaving one metadata card dangling under
                  the leaderboard would defeat the collapse.

                  <details> is state-backed on purpose, exactly as
                  GolfRoundCard documents it: this modal re-renders on every
                  refetch (onStatusChange/onMediaChanged) and PostCard
                  re-renders on every like, either of which would re-assert an
                  uncontrolled `open` and snap a user-closed section back
                  open. onToggle is an event handler, so no set-state-in-effect. */}
              <details
                className="group bg-surface rounded-lg border-2 border-border-strong"
                open={courseOpen}
                onToggle={e => setCourseOpen(e.currentTarget.open)}
              >
                <summary className="flex cursor-pointer items-center gap-2 px-4 min-h-[44px] text-lg font-black text-primary">
                  <FaIcon icon={faChevronRight} className="group-open:rotate-90 transition-transform text-sm" />
                  Course details
                </summary>
                <div className="px-4 pb-4 space-y-4">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <div>
                      <div className="text-xs font-semibold text-tertiary mb-1">Course</div>
                      <div className="font-bold text-primary">{golf_data.course_name}</div>
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-tertiary mb-1">Date</div>
                      <div className="font-bold text-primary">{formattedDate}</div>
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-tertiary mb-1">Holes</div>
                      <div className="font-bold text-primary">{holeCountValue(holesActuallyPlayed, golf_data.holes_played)}</div>
                    </div>
                    {golf_data.tee_color && (
                      <div>
                        <div className="text-xs font-semibold text-tertiary mb-1">Tees</div>
                        <div className="font-bold text-primary">{golf_data.tee_color.charAt(0).toUpperCase() + golf_data.tee_color.slice(1)}</div>
                      </div>
                    )}
                  </div>
                  {/* MOUNTED ONLY WHILE OPEN — do not "simplify" this to an
                      unconditional render. A closed <details> still MOUNTS its
                      children in React (the UA only display:none's them), so an
                      always-mounted card would fire the hole-geometry fetch and
                      instantiate Leaflet on every modal open — and a Leaflet map
                      built at display:none sizes itself to 0x0. Gating the mount
                      keeps `defaultOpen`, so the GPS map is one tap from here
                      rather than two. Catalog-linked rounds only: older/custom
                      rounds have no course row, and the grid above is then the
                      whole section (never an expander that opens onto nothing). */}
                  {courseOpen && (() => {
                    const info = embeddedCourseToInfo(golf_data.course);
                    return info ? <CourseInfoCard course={info} defaultOpen /> : null;
                  })()}
                </div>
              </details>
            </div>
          )}

          {/* Scorecard Tab */}
          {activeTab === 'scorecard' && (
            <div id="round-panel-scorecard" role="tabpanel" aria-labelledby="round-tab-scorecard">
              {/* The nines stack on a phone and sit side by side on a large screen. */}
              <div className={front9.length > 0 && back9.length > 0 ? 'grid grid-cols-1 gap-x-4 lg:grid-cols-2' : undefined}>
                {front9.length > 0 && renderScorecardTable(front9, front9.length === 9 ? 'Front 9' : 'Holes')}
                {back9.length > 0 && renderScorecardTable(back9, 'Back 9')}
              </div>

              {/* Total Score Summary: one slot per player, strokes and to par. */}
              {front9.length > 0 && back9.length > 0 && (
                <div className="mb-4" data-round-totals="">
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                    {participants
                      .filter(p => isActiveParticipant(p.participant.status) && p.scores.total_score)
                      .map(({ participant, scores }) => {
                        const profile = participant.profile!;
                        const displayName = formatDisplayName(
                          profile.first_name,
                          null,
                          profile.last_name,
                          profile.full_name
                        );

                        return (
                          <div key={participant.id} className="ea-mech-recess rounded-xl px-3 py-2.5 text-center min-w-0">
                            <div className="flex items-baseline justify-center gap-2">
                              <span className="ea-mech-readout text-[26px] leading-none">{scores.total_score}</span>
                              {scores.to_par !== null && (
                                <span className="ea-mech-readout text-[14px] leading-none" style={{ color: toneVar(totalTone(scores.to_par)) }}>{toParWord(scores.to_par)}</span>
                              )}
                            </div>
                            <div className="ea-mech-micro mt-1.5 truncate">{displayName}</div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Legend */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-tertiary mb-4">
                {([
                  ['Eagle or better', 2, 4],
                  ['Birdie', 3, 4],
                  ['Par', 4, 4],
                  ['Bogey', 5, 4],
                  ['Double', 6, 4],
                  ['Triple or worse', 7, 4],
                ] as const).map(([word, strokes, par]) => {
                  const tone = scoreName(strokes, par).tone;
                  return (
                    <div key={word} className="flex items-center gap-1.5">
                      <div className="relative w-6 h-6 rounded-[6px]" aria-hidden="true">
                        {tone !== 'text' && <span className="absolute inset-0 rounded-[6px] opacity-[0.12]" style={{ backgroundColor: toneVar(tone) }} />}
                        <ScoreMark kind={scoreMark(strokes, par)} size={15} colour={toneVar(tone)} />
                      </div>
                      <span>{word}</span>
                    </div>
                  );
                })}
                <div className="flex items-center gap-1">
                  <div className="relative w-5 h-5 rounded border border-border bg-surface">
                    <span className="absolute -top-1 -right-1 text-[10px] font-bold" style={{ color: 'var(--mech-danger-text)' }}>2</span>
                  </div>
                  <span>Penalty count (hover a score for the breakdown)</span>
                </div>
              </div>

              {/*
                HOLE MEDIA — its own strip BELOW the scorecard (Nov 19 2026, Tom:
                the Media band sat inside the table between PAR and the scores,
                on both nines, and broke up the card). One tile per hole that
                has media, in hole order, opening the same lightbox. The
                Overview collage and the Media tab are unchanged.
              */}
              {segmentsWithMedia.size > 0 && (
                <div className="mb-4" data-round-hole-media="">
                  <div className="mb-2 text-[11px] font-bold uppercase tracking-wide text-muted">Media</div>
                  <div className="flex flex-wrap gap-3">
                    {[...segmentsWithMedia.entries()]
                      .filter(([, group]) => group.length > 0)
                      .sort(([a], [b]) => a - b)
                      .map(([holeNum, group]) => (
                        <div key={holeNum} className="w-14 text-center" data-round-hole-media-tile={holeNum}>
                          <MediaTile
                            src={group[0].url}
                            thumbnailUrl={group[0].thumbnailUrl}
                            kind={group[0].kind}
                            alt={`${segmentLabel('golf', holeNum)} media`}
                            className="aspect-square w-14 rounded"
                            sizes="56px"
                            onClick={() => setLightboxIndex(roundMediaItems.findIndex(m => m.id === group[0].id))}
                            overlay={
                              group.length > 1 ? (
                                <span className="absolute bottom-0 right-0 rounded-tl bg-black/70 px-1 text-[9px] font-bold text-white">
                                  +{group.length - 1}
                                </span>
                              ) : undefined
                            }
                          />
                          <div className="mt-1 text-[11px] text-tertiary">{segmentLabel('golf', holeNum)}</div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Media Tab — everything, grouped by the moment it happened in. */}
          {activeTab === 'media' && (
            <div id="round-panel-media" role="tabpanel" aria-labelledby="round-tab-media">
              {/* Videos (297): the full recording, linked from YouTube — its own gate, the door for a player. */}
              <RoundVideos groupPostId={group_post.id} />
              {/* Adding is allowed AFTER the round too — a photo you took on
                  the course but never got round to attaching still knows its
                  moment, because inferSegment suggests one from its capture
                  time. Live capture remains the exact path. */}
              {canManageMedia && (
                <RoundMediaManager
                  groupPostId={group_post.id}
                  sportKey="golf"
                  holeScores={currentUserParticipant?.scores.hole_scores}
                  onChanged={() => onMediaChanged?.()}
                />
              )}

              {roundMediaItems.length === 0 ? (
                <div className="py-12 text-center text-muted">
                  <FaIcon icon={faImages} className="text-4xl text-gray-300 dark:text-decor mb-3 block" />
                  <p className="font-semibold text-secondary">No photos or videos yet</p>
                  <p className="mt-1 text-sm">
                    Photos added while scoring are tagged to the hole automatically.
                  </p>
                </div>
              ) : (
                mediaBySegment.map(([segment, group]) => (
                  <div key={segment ?? 'round'} className="mb-5">
                    {/* The ONLY sport-specific thing here is the word, and it
                        comes from the schema — an innings heading is this same
                        code with a different label. */}
                    <div className="mb-2 text-xs font-bold uppercase tracking-wide text-muted">
                      {segmentLabel('golf', segment)}
                    </div>
                    <MediaGrid
                      items={group}
                      onSelect={i =>
                        setLightboxIndex(roundMediaItems.findIndex(m => m.id === group[i].id))
                      }
                    />
                    {canManageMedia && (
                      // 2-up below sm: three ~80px columns left the segment
                      // select ~16px wide next to its two buttons
                      <div className="mt-1 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {group.map(item => (
                          <RoundMediaItemControls
                            key={item.id}
                            groupPostId={group_post.id}
                            mediaId={item.id}
                            sportKey="golf"
                            segment={item.segment ?? null}
                            isHighlight={!!item.isHighlight}
                            onChanged={() => onMediaChanged?.()}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </div>
          )}
        </div>

        {/* ONE footer, not two. This was a "Your Score" bar stacked above a
            separate Close bar, together eating ~140px of a 90dvh modal — and
            the round media gallery was rendered INSIDE it, so photos made the
            footer tall enough to squeeze the scroll area. Media now lives in
            the scrollable content; this is an action bar only.

            The score itself is deliberately NOT repeated here: the leaderboard
            above already shows it per player and highlights your own row, so
            for a solo round this was the same number twice, inches apart. */}
        {canScore && (
          <div className="shrink-0 border-t border-border-strong p-4 bg-surface-muted safe-bottom">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0 text-sm text-secondary">
                {!currentUserParticipant!.scores.total_score && (
                  <span className="font-bold text-primary">You haven&apos;t added your scores yet</span>
                )}
              </div>
              <button
                onClick={() => onAddScores!(currentUserParticipant!.participant.id)}
                className="shrink-0 bg-brand hover:bg-brand-hover text-white font-bold py-2 px-4 rounded-lg transition-colors"
              >
                {currentUserParticipant!.scores.total_score ? 'Edit Scores' : 'Add Scores'}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Full-screen viewer. Tiles crop to fill; this contains, because
          cropping something a viewer opened in order to look at would be
          wrong. Videos play here rather than in the grid. */}
      {lightboxIndex !== null && (
        <MediaLightbox
          items={roundMediaItems}
          index={lightboxIndex}
          onIndexChange={setLightboxIndex}
          onClose={() => setLightboxIndex(null)}
          footerFor={item => segmentLabel('golf', (item as RoundCollageItem).segment)}
        />
      )}

      {/* End Round confirmation */}
      <ConfirmModal
        isOpen={showEndConfirm}
        title={COPY.FORMS.FINISH_ROUND_TITLE}
        message={COPY.FORMS.FINISH_ROUND_CONFIRM}
        confirmText={COPY.FORMS.FINISH_ROUND_ACTION}
        cancelText="Keep playing"
        confirmButtonClass="bg-brand hover:bg-brand-hover"
        onConfirm={handleEndRound}
        onCancel={() => setShowEndConfirm(false)}
      />

      {/* Delete Round confirmation */}
      <ConfirmModal
        isOpen={showDeleteConfirm}
        title={isEventRound && anyScoreRecorded(participants) ? COPY.FORMS.HIDE_RESULT_TITLE : COPY.FORMS.DELETE_ROUND_TITLE}
        message={
          /* An unfinished casual round is DISCARDED (Oct 2026): nothing is
             recorded until it completes. An EVENT's scored round keeps the
             Sep 26 rule — hidden from the creator's profile, never deleted. */
          !anyScoreRecorded(participants)
            ? COPY.FORMS.DELETE_ROUND_CONFIRM
            : isEventRound
              ? countPartnersWithScores(participants, group_post.creator_id) > 0
                ? COPY.FORMS.HIDE_ROUND_CONFIRM_PARTNERS(countPartnersWithScores(participants, group_post.creator_id))
                : COPY.FORMS.HIDE_RESULT_CONFIRM
              : countPartnersWithScores(participants, group_post.creator_id) > 0
                ? COPY.FORMS.DISCARD_ROUND_CONFIRM_PARTNERS(countPartnersWithScores(participants, group_post.creator_id))
                : COPY.FORMS.DISCARD_ROUND_CONFIRM
        }
        confirmText={isEventRound && anyScoreRecorded(participants) ? COPY.FORMS.HIDE_RESULT_ACTION : COPY.FORMS.DELETE_ROUND_ACTION}
        onConfirm={() => {
          setShowDeleteConfirm(false);
          deleteRound();
        }}
        onCancel={() => setShowDeleteConfirm(false)}
      />
    </div>
  );
}
