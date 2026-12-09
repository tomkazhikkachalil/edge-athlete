import { toProxyUrl } from '@/lib/media/proxy-url';

// ── Shared-round scorecard shape assembly ─────────────────────────────────────
// One home for (a) the nested group_posts select and (b) the transform from
// the raw PostgREST row to the CompleteGolfScorecard shape components expect:
//   { group_post, golf_data, participants: [{ participant: {..., profile}, scores: {..., hole_scores} }] }
// Used by both the feed list branch and the single-post branch of
// GET /api/posts, so a targeted post refetch carries the same shape the feed
// delivered.

/** Nested select for a group post + scorecard + participants + scores. */
export const GROUP_SCORECARD_SELECT = `
  id,
  creator_id,
  type,
  title,
  description,
  date,
  location,
  visibility,
  status,
  family_live_location,
  created_at,
  post_id,
  sport_event_round_id,
  golf_data:golf_scorecard_data (
    id,
    course_name,
    course_id,
    round_type,
    game_format,
    holes_played,
    tee_color,
    slope_rating,
    course_rating,
    putting_rule,
    gimme_feet,
    weather_conditions,
    temperature,
    wind_speed,
    hole_data,
    course_composition,
    course:golf_courses (
      id, name, club_name, section_name, city, region, country, total_par, lat, lng,
      description, description_attribution, architect, year_built, course_type, website
    )
  ),
  round_media:group_post_media (
    id,
    media_url,
    media_type,
    segment_number,
    segment_kind,
    uploaded_by,
    caption,
    thumbnail_url,
    duration_seconds,
    is_highlight,
    created_at,
    position
  ),
  participants:group_post_participants (
    id,
    profile_id,
    status,
    role,
    attested_at,
    position,
    created_at,
    profile:profiles (
      id,
      first_name,
      last_name,
      full_name,
      avatar_url,
      handle
    ),
    scores:golf_participant_scores (
      id,
      total_score,
      to_par,
      holes_completed,
      scores_confirmed,
      status,
      submitted_at,
      finalized_by,
      updated_at,
      hole_scores:golf_hole_scores (
        hole_number,
        strokes,
        putts,
        fairway_hit,
        green_in_regulation,
        penalties,
        penalty_strokes,
        version,
        created_at
      )
    )
  )
`;

/** A participant row's ordering fields — the canonical creation order. */
export interface ParticipantOrderFields {
  position?: number | null;
  created_at?: string | null;
  id?: string | null;
}

/**
 * THE canonical participant order: the sequence players were entered when
 * the round was created (Tom's rule — same order on the feed card, the
 * detail scorecard, the live view and score entry).
 *
 * position ASC nulls-last (migration 071 captures true input order), then
 * created_at ASC (legacy rounds: the creator's row is a separate, strictly
 * earlier transaction, so the creator comes first), then id ASC (stable
 * tiebreak — the initial invitee batch shares one created_at).
 *
 * PostgREST returns embeds in UNSPECIFIED order (and UPDATEs shuffle the
 * physical order), so every reader must sort — do it via this comparator,
 * never ad hoc.
 */
export function participantOrder(a: ParticipantOrderFields, b: ParticipantOrderFields): number {
  const ap = typeof a.position === 'number' ? a.position : Infinity;
  const bp = typeof b.position === 'number' ? b.position : Infinity;
  if (ap !== bp) return ap - bp;
  const ac = a.created_at ?? '';
  const bc = b.created_at ?? '';
  if (ac !== bc) return ac < bc ? -1 : 1;
  const ai = a.id ?? '';
  const bi = b.id ?? '';
  return ai < bi ? -1 : ai > bi ? 1 : 0;
}

/**
 * Transform a raw group_posts row (from GROUP_SCORECARD_SELECT) into the
 * CompleteGolfScorecard shape. Returns null when the row has no golf data
 * (scorecard creation failed) — callers render nothing rather than crash.
 * Participants come out in the canonical creation order (participantOrder).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function transformGroupPostToScorecard(groupData: any): any | null {
  if (!groupData) return null;

  const { golf_data, participants, round_media, ...groupPostFields } = groupData;
  const golfData = Array.isArray(golf_data) ? golf_data[0] : golf_data;
  if (!golfData) return null;

  // Newest score write across all participants — the round's "last
  // activity" (the Drafts list, the sweep's 7-day clock).
  let lastActivityAt: string | null = null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const transformedParticipants = (participants || []).slice().sort(participantOrder).map((p: any) => {
    const { scores, profile, ...participantFields } = p;
    const scoreRec = Array.isArray(scores) ? scores[0] : scores;
    if (scoreRec?.updated_at && (!lastActivityAt || scoreRec.updated_at > lastActivityAt)) {
      lastActivityAt = scoreRec.updated_at;
    }
    const holeScores = (scoreRec?.hole_scores || [])
      .slice()
      .sort((a: { hole_number: number }, b: { hole_number: number }) => a.hole_number - b.hole_number);
    return {
      participant: { ...participantFields, profile },
      scores: scoreRec
        ? { ...scoreRec, hole_scores: holeScores }
        : { id: null, total_score: null, to_par: null, holes_completed: 0, scores_confirmed: false, status: 'in_progress', submitted_at: null, finalized_by: null, updated_at: null, hole_scores: [] },
    };
  });

  return {
    group_post: { ...groupPostFields, last_score_activity_at: lastActivityAt },
    golf_data: golfData,
    participants: transformedParticipants,
    // hole_number fallback retired with migration 076: the 061 backfill made
    // segment_number authoritative for every row, and the column is dropped.
    // Round media is proxied under its group_post id — the single chokepoint
    // for every caller (feed scorecards, live-now, profile shared rounds,
    // round detail). Server-only module, so the crypto import stays off the
    // client bundle. eslint-disable: round_media items are untyped `any`.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    media: (round_media || []).map((m: any) => ({
      ...m,
      media_url: toProxyUrl(m.media_url, { type: 'group', id: groupPostFields.id }),
      thumbnail_url: toProxyUrl(m.thumbnail_url, { type: 'group', id: groupPostFields.id }),
    })),
  };
}
