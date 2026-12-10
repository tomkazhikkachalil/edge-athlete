'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AvatarImage } from '@/components/OptimizedImage';
import MediaLightbox from '@/components/media/MediaLightbox';
import { RoundBadge } from '@/components/golf/scoring/ScoreControls';
import { ChevronLeftIcon, ChevronRightIcon } from '@/components/golf/scoring/icons';
import { useCheers } from '@/hooks/useCheers';
import { useRoundWatchers } from '@/hooks/useRoundWatchers';
import { useUnitSystem } from '@/hooks/useUnitSystem';
import { getInitials } from '@/lib/formatters';
import { finalPreviewModel, puttingWords } from '@/lib/golf/final-preview';
import { GIMME_DEFAULT, puttingRuleOf } from '@/lib/golf/putting-rule';
import { savedRoundPreviewInput } from '@/lib/golf/final-preview-saved';
import { asGameFormat, calcMatchStatus, calcStablefordTotal } from '@/lib/golf/formats';
import { holeHeaderFacts, type TeeSheetSource } from '@/lib/golf/hole-detail';
import { buildLiveFeed, type FeedCheer } from '@/lib/golf/live-feed';
import { finalTitleLine, holeTitleLine, liveStageModel, stepFollowed } from '@/lib/golf/live-stage';
import { playerColour } from '@/lib/golf/player-colour';
import { toCollageItems } from '@/lib/golf/round-media';
import { isActiveParticipant, isRoundLive } from '@/lib/golf/round-status';
import { watchersLabel } from '@/lib/play/watchers';
import { segmentLabel } from '@/lib/sports/segment-schemas';
import type { GolfCourse } from '@/types/golf';
import type { CompleteGolfScorecard } from '@/types/group-posts';
import CheerRail from './CheerRail';
import HoleStrip from './HoleStrip';
import { LiveCourseTab, LiveFeed, LiveScorecardTab } from './LiveTabs';
import RoundOptions from './RoundOptions';
import StageHole from './StageHole';

/**
 * The live stage (Tom's spec, Dec 1 2026): the page of a casual golf round in
 * progress, built like a broadcast. The hole being played by the FOLLOWED
 * player fills the top (the stage) with the scores and the cheers over it;
 * under it the hole strip, then three tabs (Feed, Scorecard, Course); for
 * someone who is scoring, Continue scoring pinned at the foot.
 *
 * It draws and it holds what is its own (who is followed, which tab, the
 * options sheet, the lightbox). The round's data, its live updates, the map
 * view, the scoring card and the full scorecard dialog stay the page's
 * (`src/app/(app)/live/[groupPostId]/page.tsx`), reached through the props.
 * Rules: `src/lib/golf/live-stage.ts`, `live-feed.ts`, `hole-stage-svg.ts`.
 *
 * Every function of the old page has a place here (the spec's A3):
 *   Back and the LIVE badge: the stage's top row · Map: the Map key (the
 *   existing map view) · the round card's facts and the tee list: the Course
 *   tab · the players and their scores: the scoreboard and the Scorecard tab
 *   · Finish, Manage, Delete: the options key · cheers: the rail · Continue
 *   scoring: the foot.
 */
export type StageTab = 'feed' | 'scorecard' | 'course';

interface StageGeoHole {
  hole: number;
  par?: number | null;
  line: [number, number][];
  green?: [number, number][];
}

interface LiveStageProps {
  scorecard: CompleteGolfScorecard;
  viewerId: string | null;
  /** The viewer owns the round: the options key holds Finish, Manage and Delete. */
  owner: boolean;
  /** The viewer plays in the round without owning it: the options key holds the full scorecard. */
  partner: boolean;
  /** The round is final (it finished, here or elsewhere). */
  final: boolean;
  /** It finished while this viewer's scoring card was open. */
  finishedElsewhere: boolean;
  /** A final round's scores can still be fixed by this viewer (the full scorecard). */
  canFixScores: boolean;
  /** The viewer's own card is full and others are still playing. */
  cardComplete: boolean;
  /** Live updates are behind. */
  stale: boolean;
  viewPostHref: string;
  /** The holes the map draws, started at the tee in play; null: none. */
  holes: readonly StageGeoHole[] | null;
  greens: ReadonlyArray<{ hole: number | null; ring: [number, number][] }> | null;
  sheet: TeeSheetSource | null | undefined;
  course: GolfCourse | null;
  /** Opens the existing map view; absent when the course has no place on a map. */
  onOpenMap?: () => void;
  /** Opens the scoring card; absent when the viewer is not scoring. */
  onContinue?: () => void;
  onFullCard: () => void;
  onFinished: () => void;
  onDeleted: () => void;
  /** The stage is the view in front (the map is not): its keyboard is on. */
  active: boolean;
  /** Something of the page's covers the stage (the scoring card, the full scorecard). */
  covered: boolean;
}

const TABS: ReadonlyArray<[StageTab, string]> = [['feed', 'Feed'], ['scorecard', 'Scorecard'], ['course', 'Course']];

export default function LiveStage({ scorecard, viewerId, owner, partner, final, finishedElsewhere, canFixScores, cardComplete, stale, viewPostHref, holes, greens, sheet, course, onOpenMap, onContinue, onFullCard, onFinished, onDeleted, active, covered }: LiveStageProps) {
  const router = useRouter();
  const { sys } = useUnitSystem();
  const [picked, setPicked] = useState<string | null>(null);
  const [tab, setTab] = useState<StageTab>('feed');
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [lightbox, setLightbox] = useState<number | null>(null);
  const [optionsAt, setOptionsAt] = useState<{ top: number; right: number } | null>(null);

  const { group_post, golf_data } = scorecard;
  const groupPostId = group_post.id;
  const live = !final && isRoundLive(group_post);

  // The players of the round (a declined invitation is not one), in its order.
  const playing = useMemo(() => scorecard.participants.filter(p => isActiveParticipant(p.participant.status)), [scorecard.participants]);
  const model = useMemo(
    () => finalPreviewModel(savedRoundPreviewInput({ group_post, golf_data, participants: playing }, { units: sys })),
    [group_post, golf_data, playing, sys],
  );
  const stage = liveStageModel(model, picked, group_post.creator_id);
  const playerIds = stage.rows.map(r => r.id);

  const stageHole = stage.stageHole;
  const geoHole = stageHole !== null ? holes?.find(h => h.hole === stageHole) : undefined;
  const ring = stageHole !== null ? (geoHole?.green ?? greens?.find(g => g.hole === stageHole)?.ring ?? null) : null;
  const facts = stageHole !== null
    ? holeHeaderFacts({ hole: stageHole, holeData: golf_data.hole_data ?? null, teeInPlay: golf_data.tee_color, line: geoHole?.line ?? null, fallbackPar: geoHole?.par ?? null })
    : null;

  // The round's cheers: ONE read for the rail and the Feed. The list is the
  // same for every viewer (a public round's is a shared copy, up to 10 s
  // old), so this page's own cheers are added from what it sent until the
  // list has them. Who "You" is, is worked out here.
  const contextKey = `group_post:${groupPostId}`;
  const cheers = useCheers(contextKey, true, { history: true });
  const listed = new Set(cheers.history.map(c => c.id));
  const feedCheers: FeedCheer[] = [
    ...cheers.history,
    ...(viewerId ? cheers.mine.filter(c => !listed.has(c.id)).map(c => ({ id: c.id, cheer: c.cheer, at: c.at, by: { id: viewerId, name: 'You' } })) : []),
  ];
  const sentKeys = new Set<string>([...cheers.mine.map(c => c.cheer), ...(viewerId ? cheers.history.filter(c => c.by?.id === viewerId).map(c => c.cheer) : [])]);
  // Who is watching now (a count; nothing about who).
  const watching = useRoundWatchers(groupPostId, !final);

  // The Feed: what the page already holds, and the cheers.
  const parOf = (hole: number) => golf_data.hole_data?.find(h => h.hole === hole)?.par ?? 4;
  const feed = buildLiveFeed({
    players: model.players.map(p => ({ id: p.id, name: p.name, index: p.index, avatarUrl: p.avatarUrl, holes: playing.find(x => x.participant.profile_id === p.id)?.scores?.hole_scores ?? [] })),
    parOf,
    media: scorecard.media ?? [],
    cheers: feedCheers,
    startedAt: group_post.created_at,
    viewerId,
  });
  const gallery = useMemo(() => toCollageItems(scorecard.media), [scorecard.media]);
  const mediaById = new Map((scorecard.media ?? []).map(m => [m.id, m]));

  // The round's format line, where the format is not stroke play (the round card's own).
  const format = asGameFormat(golf_data.game_format);
  let formatNote: string | null = null;
  if (format === 'match') {
    const scorers = playing.filter(p => (p.scores.hole_scores?.length || 0) > 0);
    const status = scorers.length === 2 ? calcMatchStatus(scorers[0].scores.hole_scores, scorers[1].scores.hole_scores, golf_data.holes_played) : null;
    if (status && status.thru > 0) {
      const leader = status.leaderIndex === null ? null : model.players.find(p => p.id === scorers[status.leaderIndex as 0 | 1].participant.profile_id)?.name ?? null;
      formatNote = leader === null ? status.summary : `${leader} ${status.final ? 'wins' : ''} ${status.summary}`.replace(/\s+/g, ' ');
    }
  } else if (format === 'stableford' && stage.followed) {
    const holesOf = playing.find(x => x.participant.profile_id === stage.followed!.id)?.scores?.hole_scores ?? [];
    formatNote = `${calcStablefordTotal(holesOf, golf_data.hole_data ?? null).points} Stableford points`;
  }

  // A large screen's keyboard: the arrows move the followed player. (1 to 6
  // send the cheers: the rail's own.) Never while typing or under a dialog.
  const idsRef = useRef(playerIds);
  const followedRef = useRef(stage.followedId);
  useEffect(() => {
    idsRef.current = playerIds;
    followedRef.current = stage.followedId;
  });
  const quiet = !active || covered || optionsOpen || lightbox !== null;
  useEffect(() => {
    if (quiet) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.closest('[role="tablist"], [data-scroll-x], [role="dialog"]'))) return;
      const next = stepFollowed(idsRef.current, followedRef.current, e.key === 'ArrowRight' ? 1 : -1);
      if (next && next !== followedRef.current) { e.preventDefault(); setPicked(next); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [quiet]);

  const showOptions = !final && (owner || partner);
  const followedName = stage.followed?.name ?? 'The round';

  // A final round (after-the-round spec, Dec 10 2026 — R3, H2): the panel's
  // sentence is gone and its two actions sit in the pinned foot. What a
  // viewer still has to be TOLD stays: the round finished under their hands.
  const finalLead = final ? (
    finishedElsewhere
      ? <p className="mb-2 text-center text-[13px] text-[color:var(--mech-text-soft)]" data-live-finished-elsewhere="">It was finished while you were scoring, so the scorer has closed.</p>
      : null
  ) : cardComplete ? (
    <p className="mb-2 text-center text-[13px] text-[color:var(--mech-text-soft)]" data-live-card-complete="">Your card is complete — waiting on the rest of the group.</p>
  ) : null;

  return (
    <div className="ea-mech live-stage-shell h-full" data-live-stage="" data-live-mode={onContinue ? 'player' : 'viewer'} data-live-final-state={final ? '' : undefined}>
      <section className="live-stage relative shrink-0 overflow-hidden" aria-label={`${followedName}, hole ${stageHole ?? ''}`}>
        <StageHole hole={stageHole} shape={geoHole || ring ? { line: geoHole?.line ?? null, ring } : null} />
        <span aria-hidden="true" className="live-stage-fade-top pointer-events-none absolute inset-x-0 top-0 z-[1]" />
        <span aria-hidden="true" className="live-stage-fade-bottom pointer-events-none absolute inset-x-0 bottom-0 z-[1]" />

        {/* C2: the top row. Each key is a 44 px target around the spec's 40 (or 36).
            Everything laid over the picture is sized in px, never rem: enlarged
            text must not push one overlay onto another. */}
        <div className="live-stage-top absolute inset-x-0 top-0 z-[3] flex items-center gap-[6px] pl-[6px] pr-[8px]">
          <Link href="/live" aria-label="Back to Live Now" className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center" data-live-back="">
            <span className="live-stage-glass inline-flex h-[40px] w-[40px] items-center justify-center rounded-full"><ChevronLeftIcon size={20} /></span>
          </Link>
          {final ? <RoundBadge status="final" scope="live" /> : live ? <RoundBadge status="live" scope="live" /> : null}
          {watching !== null && watching > 0 && (
            <span className="live-stage-glass ea-mech-readout inline-flex h-[28px] shrink-0 items-center gap-[5px] rounded-full px-[9px] text-[11px]" aria-label={`${watching} watching now`} data-live-watching={watching}>
              <svg viewBox="0 0 24 24" width={14} height={14} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="2.8" />
              </svg>
              {watchersLabel(watching)}
            </span>
          )}
          {stale && !final && <span className="live-stage-glass ea-mech-micro inline-flex h-[28px] items-center rounded-full px-[10px]" role="status" data-live-stale="">Updates paused</span>}
          <span className="min-w-0 flex-1" />
          {onOpenMap && (
            <button type="button" onClick={onOpenMap} className="inline-flex h-[44px] shrink-0 items-center" data-live-map-key="">
              <span className="live-stage-glass inline-flex h-[36px] items-center gap-[6px] rounded-full px-[12px] text-xs font-semibold">
                <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="live-stage-mint">
                  <path d="M9 4.5 3.5 6.5v13L9 17.5l6 2 5.5-2v-13L15 6.5l-6-2ZM9 4.5v13M15 6.5v13" />
                </svg>
                Map
              </span>
            </button>
          )}
          {showOptions && (
            <button
              type="button"
              onClick={e => {
                // A large screen opens a small menu under this key (the sheet's own style places it there).
                const r = e.currentTarget.getBoundingClientRect();
                setOptionsAt({ top: Math.round(r.bottom + 6), right: Math.round(window.innerWidth - r.right) });
                setOptionsOpen(true);
              }}
              aria-label="Round options" aria-haspopup="dialog" aria-expanded={optionsOpen} className="inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center" data-live-options="">
              <span className="live-stage-glass inline-flex h-[40px] w-[40px] items-center justify-center rounded-full">
                <svg viewBox="0 0 24 24" width={20} height={20} fill="currentColor" aria-hidden="true" focusable="false"><circle cx="5" cy="12" r="1.8" /><circle cx="12" cy="12" r="1.8" /><circle cx="19" cy="12" r="1.8" /></svg>
              </span>
            </button>
          )}
        </div>

        {/* C3: the hole title; a FINAL round reads the course in its place (H1). */}
        {final ? (
          <div className="live-stage-title pointer-events-none absolute left-[14px] right-[66px] z-[2]" data-live-final-headline="">
            <p className="ea-mech-micro live-stage-title-label">{model.date}</p>
            <p className="live-stage-course truncate" data-live-final-course="">{model.course.title}</p>
            <p className="ea-mech-readout live-stage-mint text-[11px]" data-live-final-line="">{finalTitleLine(model)}</p>
          </div>
        ) : stageHole !== null && (
          <div className="live-stage-title pointer-events-none absolute left-[14px] z-[2]" data-live-hole={stageHole}>
            <p className="ea-mech-micro live-stage-title-label" aria-hidden="true">Hole</p>
            <p className="live-stage-number ea-mech-readout" aria-hidden="true">{stageHole}</p>
            {facts && <p className="ea-mech-readout live-stage-mint text-[11px]" data-live-hole-line="">{holeTitleLine(facts.par, facts.yards)}</p>}
          </div>
        )}

        <CheerRail contextKey={contextKey} cheers={cheers} signedIn={viewerId !== null} sent={sentKeys} hotkeys={!quiet} onNeedsLogin={() => router.push(`/?next=${encodeURIComponent(`/live/${groupPostId}`)}`)} />

        {/* C5: the scoreboard. A tap follows the player. */}
        <div className="live-stage-board live-stage-glass ea-mech-scroll absolute z-[2] overflow-y-auto rounded-2xl" data-live-scoreboard="">
          {stage.rows.map(row => (
            <button
              key={row.id}
              type="button"
              onClick={() => setPicked(row.id)}
              aria-pressed={row.followed}
              aria-label={`Follow ${row.name}: through ${row.thru}, ${row.toPar}`}
              className="live-stage-row flex h-[44px] w-full min-w-0 items-center gap-[8px] px-[12px] text-left"
              data-live-player={row.id}
              data-followed={row.followed ? '' : undefined}
            >
              <span className="inline-flex shrink-0 rounded-full" style={{ boxShadow: `0 0 0 2px ${playerColour(row.index)}` }}>
                <AvatarImage src={row.avatarUrl ?? undefined} alt="" size={26} fallbackInitials={getInitials(row.name)} />
              </span>
              <span className="min-w-0 flex-1 truncate text-[13px] font-semibold" data-live-player-name="">{row.name}</span>
              {!final && <span className="ea-mech-micro live-stage-thru shrink-0 max-[359px]:hidden !text-[9px] !tracking-[0.12em]" data-live-thru="">Thru {row.thru}</span>}
              <span className="ea-mech-readout w-[36px] shrink-0 text-right text-[17px] leading-none" style={row.atOrUnderPar ? { color: 'var(--mech-good)' } : undefined} data-live-to-par="">{row.toPar}</span>
              {/* A final round: the strokes, small and grey, after the score to par. */}
              {final && <span className="ea-mech-readout live-stage-thru w-[26px] shrink-0 text-right text-[12px] leading-none !font-medium" data-live-strokes="">{row.strokes}</span>}
            </button>
          ))}
        </div>
      </section>

      <HoleStrip cells={stage.strip} playerName={followedName} live={live} />

      <div className="live-stage-panel flex min-h-0 flex-1 flex-col">
        <div role="tablist" aria-label="Round sections" className="ea-mech-recess mx-4 mt-2.5 grid shrink-0 grid-cols-3 rounded-[13px] p-[3px]">
          {TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" id={`live-tab-${id}`} aria-selected={tab === id} aria-controls="live-tab-panel" onClick={() => setTab(id)} className="ea-mech-key inline-flex h-11 min-w-0 items-center justify-center rounded-[10px] text-[13px] font-semibold" data-live-tab={id}>
              {label}
            </button>
          ))}
        </div>
        <div role="tabpanel" id="live-tab-panel" aria-labelledby={`live-tab-${tab}`} className="ea-mech-scroll min-h-0 flex-1 overflow-y-auto px-4 py-3" data-live-tab-panel={tab}>
          {tab === 'feed' && (
            <LiveFeed
              items={feed}
              lead={finalLead}
              playerIndex={id => model.players.find(p => p.id === id)?.index ?? null}
              avatarOf={id => model.players.find(p => p.id === id)?.avatarUrl ?? null}
              thumbOf={id => {
                const m = mediaById.get(id);
                return m ? { url: m.media_url, poster: m.thumbnail_url ?? null } : null;
              }}
              onOpenMedia={id => {
                const at = gallery.findIndex(g => g.id === id);
                if (at >= 0) setLightbox(at);
              }}
            />
          )}
          {tab === 'scorecard' && (
            <>
              {finalLead}
              <LiveScorecardTab player={stage.followed} currentHole={live ? stage.currentHole : null} note={formatNote} />
              {/* The full scorecard dialog keeps what has no tab of its own: every
                  player's card side by side, the round's photos and videos, and
                  (for a player) fixing a score. Its button left the page with
                  the round card; this line is its door for everyone. */}
              <button type="button" onClick={onFullCard} className="ea-mech-btn -ml-2 mt-2 inline-flex min-h-[44px] items-center rounded-lg px-2 text-[13px] font-semibold text-[color:var(--mech-accent-light)]" data-live-full-card="">
                All players and media
              </button>
            </>
          )}
          {tab === 'course' && (
            <LiveCourseTab
              model={model}
              indoor={golf_data.round_type === 'indoor'}
              putting={(() => { const rule = puttingRuleOf(golf_data); return rule ? puttingWords(rule.mode, rule.gimmeFeet ?? GIMME_DEFAULT) : null; })()}
              date={group_post.date}
              holes={golf_data.holes_played}
              teeInPlay={golf_data.tee_color ?? null}
              rating={golf_data.course_rating}
              slope={golf_data.slope_rating}
              sheet={sheet}
              course={course}
            />
          )}
        </div>

        {/* F1: the foot, for someone who is scoring. */}
        {onContinue && (
          <div className="live-stage-foot shrink-0 px-4 pt-2.5" data-live-foot="">
            <button type="button" onClick={onContinue} className="live-stage-continue inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-[26px] text-base font-bold" data-live-continue="">
              Continue scoring
              <ChevronRightIcon size={18} />
            </button>
          </div>
        )}
        {/* H2: a final round's two actions, where Continue scoring was. The
            scorecard key is the full scorecard dialog's door (fixing a score
            included, for whoever may). */}
        {final && (
          <div className="live-stage-foot flex shrink-0 gap-2 px-4 pt-2.5" data-live-foot="" data-live-final="">
            <button type="button" onClick={onFullCard} className="live-stage-option inline-flex h-[52px] min-w-0 flex-1 items-center justify-center rounded-[14px] text-[15px] font-semibold" data-live-final-card="" data-live-fix-card={canFixScores ? '' : undefined}>
              Scorecard
            </button>
            <Link href={viewPostHref} className="live-stage-continue inline-flex h-[52px] min-w-0 flex-[1.4] items-center justify-center rounded-[26px] text-base font-bold">View the post</Link>
          </div>
        )}
      </div>

      <RoundOptions scorecard={scorecard} owner={owner} anchor={optionsAt} open={optionsOpen} onClose={() => setOptionsOpen(false)} onManage={onFullCard} onFinished={onFinished} onDeleted={onDeleted} />

      {lightbox !== null && gallery[lightbox] && (
        <MediaLightbox
          items={gallery}
          index={lightbox}
          onIndexChange={setLightbox}
          onClose={() => setLightbox(null)}
          footerFor={item => {
            const m = mediaById.get(item.id);
            return m && typeof m.segment_number === 'number' && m.segment_number > 0 ? segmentLabel('golf', m.segment_number) : null;
          }}
        />
      )}
    </div>
  );
}
