// SportPostBody — the sport dispatch seam for feed post bodies.
//
// PostCard renders this instead of inlining sport-specific UI. Each sport's
// body lives in its own component (e.g. golf/GolfRoundCard); adding a sport
// means adding a case here + a component, with zero edits to PostCard.
// See docs/MULTI_SPORT_ROADMAP.md ("Feed rendering" seam).
'use client';

import { useState } from 'react';
import GolfRoundCard from './golf/GolfRoundCard';
import GolfPostPanel from './golf/GolfPostPanel';
import StatLineCard from './StatLineCard';
import StatHighlightCard from './StatHighlightCard';
import { isStatLineData } from '@/lib/sports/stat-schemas';
import { buildStatHighlights } from '@/lib/sports/post-stat-highlights';
import type { GolfRound } from '@/types/golf';
import EventAnnounceCard from './sport-events/EventAnnounceCard';
import EventMatchResultsCard from './sport-events/EventMatchResultsCard';
import EventResultsCard from './sport-events/EventResultsCard';
import { isSportEventResultsData } from '@/lib/sport-events/stat-results';
import { isMatchFormat } from '@/lib/sport-events/types';
import type { PostSportEvent } from '@/lib/sport-events/feed';

interface SportPostBodyProps {
  sportKey: string | null | undefined;
  golfRound?: GolfRound | null;
  statsData?: Record<string, unknown> | null;
  /** A post with media leads with MediaStatStrip over the image; one without
   *  has nothing else to carry it, so it gets the hero-stat treatment. */
  hasMedia?: boolean;
  groupScorecard?: Record<string, unknown> | null;
  viewerId?: string | null;
  /** Post author — the single player on a solo golf round. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  author?: any;
  /** Opens the full scorecard from the golf card. */
  onExpandScorecard?: () => void;
  /** Events program: the event this post belongs to (one post, three states). */
  sportEvent?: PostSportEvent | null;
}

export default function SportPostBody({
  sportKey,
  golfRound,
  statsData,
  hasMedia = false,
  groupScorecard,
  viewerId,
  author,
  onExpandScorecard,
  sportEvent,
}: SportPostBodyProps) {
  // Solo rounds disclose their scorecard inline (shared rounds open a modal
  // owned by PostCard instead). Unconditional: hooks can't sit behind the
  // sport dispatch below.
  const [scorecardExpanded, setScorecardExpanded] = useState(false);

  // GOLF leads with ONE card — the highlight (course, to-par hero, who
  // played). The classic GolfRoundCard (hole tables, conditions) used to
  // stack under it, repeating course/score/to-par on every post; now it is
  // the card's expanded state instead, behind "View full scorecard".
  if (sportKey === 'golf') {
    // Pure and cheap — ask the card's own builder whether it will render
    // rather than duplicating its rules here.
    const highlights = buildStatHighlights({
      sportKey,
      statsData,
      golfRound,
      groupScorecard,
      viewerId,
      author,
    });

    // Phase 4: a TEAM round's post — the announce card (with the live score) until completion, then the results card.
    if (sportEvent && sportEvent.shape !== 'round') {
      return isSportEventResultsData(statsData) ? <EventResultsCard event={sportEvent} results={statsData} /> : <EventAnnounceCard event={sportEvent} />;
    }
    // Phase 3: a MATCH round never leads with stroke totals — its results
    // are its matches (the announce card until the round completed).
    if (sportEvent && isMatchFormat(sportEvent.format)) {
      return sportEvent.match_results ? <EventMatchResultsCard event={sportEvent} /> : <EventAnnounceCard event={sportEvent} />;
    }

    // A score-less round gives the highlight card nothing to lead with; the
    // classic round card is the whole body, exactly as before.
    // Events program (the freeze lift, THIS branch only): a sport-event post
    // with no scores yet — announced, or live before the first hole — leads
    // with the event itself.
    if (!highlights) {
      if (sportEvent) return <EventAnnounceCard event={sportEvent} />;
      return golfRound ? <GolfRoundCard round={golfRound} /> : null;
    }

    const soloExpandable = !groupScorecard && !!golfRound;
    return (
      <>
        {/* Dec 10 2026: golf's card is the round panel (the same builder's
            numbers, the same two ways into the detail). */}
        <GolfPostPanel
          highlights={highlights}
          showCourse={!hasMedia}
          viewerId={viewerId}
          onExpand={
            groupScorecard
              ? onExpandScorecard
              : soloExpandable
                ? () => setScorecardExpanded(v => !v)
                : undefined
          }
          expanded={soloExpandable ? scorecardExpanded : undefined}
        />
        {soloExpandable && scorecardExpanded && golfRound && (
          <GolfRoundCard round={golfRound} defaultOpenScorecard />
        )}
      </>
    );
  }

  // A combat bout (Oct 16 2026) leads with its result and headline — "W ·
  // TKO · R2 1:47" — which the hero card (a number over W / L / T) cannot say.
  if (isStatLineData(statsData) && statsData.bout) {
    return <StatLineCard line={statsData} />;
  }

  // Stat-line sports: hero treatment only without media, since a photo post
  // already leads with MediaStatStrip over the image.
  if (!hasMedia && isStatLineData(statsData)) {
    return (
      <StatHighlightCard
        sportKey={sportKey}
        statsData={statsData}
        golfRound={golfRound}
        groupScorecard={groupScorecard}
        viewerId={viewerId}
        author={author}
      />
    );
  }

  // Stat-line sports with media — schema-driven card below the photo.
  if (isStatLineData(statsData)) {
    return <StatLineCard line={statsData} />;
  }
  return null;
}
