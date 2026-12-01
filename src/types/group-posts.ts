/**
 * Group Posts Type Definitions
 * Sport-agnostic multi-participant activity system
 */

// ============================================
// CORE GROUP POST TYPES
// ============================================

/** The single source of the group-post vocabulary — the API route validates
 *  against THIS list (it used to keep its own byte-identical copy). */
export const GROUP_POST_TYPES = [
  'golf_round',
  'hockey_game',
  'volleyball_match',
  'basketball_game',
  'social_event',
  'practice_session',
  'tournament_round',
  'watch_party',
] as const;

export type GroupPostType = (typeof GROUP_POST_TYPES)[number];

export type GroupPostVisibility = 'public' | 'private' | 'participants_only';

/**
 * The sport_key a group post's mirrored feed post carries. Only golf_round
 * maps to a sport today (the POST route can't create the others yet) —
 * sport #2's multi-player type adds its entry HERE, not another inline
 * ternary in the route. Deliberately behavior-identical to the old
 * `type === 'golf_round' ? 'golf' : 'general'`.
 */
export const GROUP_TYPE_TO_SPORT: Record<GroupPostType, string> = {
  golf_round: 'golf',
  hockey_game: 'general',
  volleyball_match: 'general',
  basketball_game: 'general',
  social_event: 'general',
  practice_session: 'general',
  tournament_round: 'general',
  watch_party: 'general',
};

export type GroupPostStatus = 'pending' | 'active' | 'completed' | 'cancelled';

export type ParticipantStatus = 'pending' | 'confirmed' | 'declined' | 'maybe';

export type ParticipantRole = 'creator' | 'participant' | 'organizer' | 'spectator';

export interface Profile {
  id: string;
  full_name: string | null;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  avatar_url: string | null;
  sport: string | null;
  school: string | null;
}

// ============================================
// GROUP POST
// ============================================

export interface GroupPost {
  id: string;
  creator_id: string;
  type: GroupPostType;
  title: string;
  description: string | null;
  date: string; // ISO date string
  location: string | null;
  visibility: GroupPostVisibility;
  status: GroupPostStatus;
  post_id: string | null; // Associated social post
  created_at: string;
  updated_at: string;
  /** Newest golf_participant_scores.updated_at across the round — computed
   *  in scorecard-transform — the round's last activity (the Drafts list, the sweep's 7-day clock). */
  last_score_activity_at?: string | null;

  // Relations (when joined)
  creator?: Profile;
  participants?: GroupPostParticipant[];
  media?: GroupPostMedia[];
}

// ============================================
// GROUP POST PARTICIPANT
// ============================================

export interface GroupPostParticipant {
  id: string;
  group_post_id: string;
  profile_id: string;
  status: ParticipantStatus;
  role: ParticipantRole;
  attested_at: string | null;
  data_contributed: boolean;
  last_contribution: string | null;
  created_at: string;
  updated_at: string;

  // Relations (when joined)
  profile?: Profile;
  group_post?: GroupPost;
}

// ============================================
// GROUP POST MEDIA
// ============================================

export type MediaType = 'image' | 'video';

export interface GroupPostMedia {
  id: string;
  group_post_id: string;
  uploaded_by: string;
  media_url: string;
  media_type: MediaType;
  caption: string | null;
  position: number;
  created_at: string;
  /** See RoundMediaItem — these two types describe the same table and had
   *  already drifted apart; keep them in step. */
  segment_number?: number | null;
  segment_kind?: string | null;
  thumbnail_url?: string | null;
  duration_seconds?: number | null;

  // Relations (when joined)
  uploader?: Profile;
}

// ============================================
// GOLF-SPECIFIC TYPES
// ============================================

export type RoundType = 'outdoor' | 'indoor';

export type GolfGameFormat = 'stroke' | 'stableford' | 'match';

/** Catalog course row embedded via golf_scorecard_data.course_id (mig 100/101
 *  columns) — feeds the course info card + map on round surfaces. */
export interface EmbeddedCourseInfo {
  /** Catalog UUID — lets round surfaces lazy-fetch what the embed doesn't
   *  carry (hole geometry, full hole_data) via /api/golf/courses?id=. */
  id: string;
  name: string;
  /** The club the course belongs to, and its name inside the club (the
   *  final preview names the course once from these); absent on payloads
   *  from before Nov 30 2026. */
  club_name?: string | null;
  section_name?: string | null;
  city: string | null;
  region: string | null;
  country?: string | null;
  total_par?: number | null;
  lat: number | null;
  lng: number | null;
  description: string | null;
  description_attribution: string | null;
  architect: string | null;
  year_built: number | null;
  course_type: string | null;
  website: string | null;
}

export interface GolfScorecardData {
  id: string;
  group_post_id: string;
  course_name: string;
  course_id: string | null;
  /** Present when the round links to the catalog AND the fetch used
   *  GROUP_SCORECARD_SELECT; absent on older payloads. */
  course?: EmbeddedCourseInfo | null;
  round_type: RoundType;
  game_format?: GolfGameFormat; // absent on payloads predating migration 032
  holes_played: number; // 1-18
  tee_color: string | null;
  slope_rating: number | null;
  course_rating: number | null;
  /** Per-hole course data (real pars) — [{hole, par, yardage?, handicap?}];
   *  null on rounds created before migration 039; `handicap` (the stroke
   *  index) on rounds created since Oct 2026 (the composer carries it);
   *  `parEstimated` on a hole whose par was estimated from the map's hole
   *  length (Nov 18 2026), which every saved-round screen marks. */
  hole_data?: { hole: number; par: number; yardage?: number; handicap?: number; parEstimated?: boolean }[] | null;
  /** Two-nine combo at a multi-course club (migration 125): which nine is
   *  holes 1–9 and which is 10–18. Null/absent for single-course rounds. */
  course_composition?: { course_id: string; section_name: string | null; holes: '1-9' | '10-18' }[] | null;
  /** An indoor round's putting rule (322): 'putt_out' | 'gimme' | 'auto_2', and
   *  the gimme distance in feet. Null on an outdoor round and on older rows. */
  putting_rule?: string | null;
  gimme_feet?: number | null;
  weather_conditions: string | null;
  temperature: number | null;
  wind_speed: number | null;
  /** Where the conditions came from (291): 'forecast' = the Conditions step's button, live rounds only; null reads as manual. */
  conditions_source?: 'manual' | 'forecast' | null;
  conditions_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface GolfParticipantScores {
  id: string;
  participant_id: string;
  entered_by: string | null;
  scores_confirmed: boolean;
  total_score: number | null;
  to_par: number | null;
  holes_completed: number;
  /** 204 — in_progress | submitted | final; present on the group scorecard payload. */
  status?: 'in_progress' | 'submitted' | 'final';
  submitted_at?: string | null;
  finalized_by?: string | null;
  created_at: string;
  updated_at: string;

  // Relations (when joined)
  participant?: GroupPostParticipant;
  hole_scores?: GolfHoleScore[];
}

export interface GolfHoleScore {
  id: string;
  golf_participant_id: string;
  hole_number: number; // 1-18
  strokes: number; // 1-15
  putts: number | null; // 0-strokes
  fairway_hit: boolean | null;
  green_in_regulation: boolean | null;
  /** One element per occurrence — vocabulary in src/lib/golf/penalties.ts (migration 078). */
  penalties?: string[] | null;
  /** 320 — the stroke value of each penalty, aligned by index with `penalties`; null / absent = one each. */
  penalty_strokes?: number[] | null;
  /** 209 — the per-hole compare-and-set; a client sends it back as expected_version. Absent on pre-209 payloads. */
  version?: number;
  created_at: string;
  updated_at: string;
}

// ============================================
// API REQUEST/RESPONSE TYPES
// ============================================

// Create Group Post Request
export interface CreateGroupPostRequest {
  type: GroupPostType;
  title: string;
  description?: string;
  date: string;
  location?: string;
  visibility?: GroupPostVisibility;
  participant_ids?: string[];
}

// Update Group Post Request
export interface UpdateGroupPostRequest {
  title?: string;
  description?: string;
  date?: string;
  location?: string;
  visibility?: GroupPostVisibility;
  status?: GroupPostStatus;
}

// Add Participants Request
export interface AddParticipantsRequest {
  participant_ids: string[];
  role?: ParticipantRole;
}

// Attest Request
export interface AttestRequest {
  status: ParticipantStatus;
}

// Create Golf Scorecard Request
export interface CreateGolfScorecardRequest {
  group_post_id: string;
  course_name: string;
  course_id?: string;
  round_type: RoundType;
  game_format?: GolfGameFormat; // defaults to 'stroke'
  holes_played: number;
  tee_color?: string;
  slope_rating?: number;
  course_rating?: number;
  weather_conditions?: string;
  temperature?: number;
  wind_speed?: number;
  conditions_source?: 'manual' | 'forecast';
  /** ISO time of the forecast's observation; only with conditions_source = 'forecast'. */
  conditions_at?: string;
}

// Add Golf Scores Request
export interface AddGolfScoresRequest {
  scores: Array<{
    hole_number: number;
    strokes: number;
    putts?: number;
    fairway_hit?: boolean;
    green_in_regulation?: boolean;
    penalties?: string[] | null;
    penalty_strokes?: number[] | null;
  }>;
  entered_by?: string;
}

// Confirm Golf Scores Request
export interface ConfirmGolfScoresRequest {
  scores_confirmed: boolean;
}

// ============================================
// API RESPONSE TYPES
// ============================================

export interface GroupPostResponse {
  group_post: GroupPost;
  message?: string;
}

export interface GroupPostsListResponse {
  group_posts: GroupPost[];
  has_more: boolean;
  next_cursor: string | null;
}

export interface ParticipantsResponse {
  participants: GroupPostParticipant[];
}

export interface ParticipantResponse {
  participant: GroupPostParticipant;
  group_post?: Partial<GroupPost>;
  message?: string;
}

export interface GolfScorecardResponse {
  golf_data: GolfScorecardData;
  message?: string;
}

export interface GolfScoresResponse {
  golf_scores: GolfParticipantScores;
  inserted_count?: number;
  message?: string;
}

// ============================================
// COMPLETE GROUP POST WITH ALL DATA
// ============================================

export interface CompleteGroupPost extends GroupPost {
  creator: Profile;
  participants: Array<GroupPostParticipant & { profile: Profile }>;
  media: GroupPostMedia[];
  golf_data?: GolfScorecardData;
  golf_scores?: Array<GolfParticipantScores & { participant: GroupPostParticipant }>;
}

// ============================================
// COMPLETE GOLF SCORECARD (for display)
// ============================================

export interface RoundMediaItem {
  id: string;
  media_url: string;
  media_type: 'image' | 'video';
  /**
   * Which slice of the event this belongs to — hole, inning, quarter, set,
   * lap. NULL = event-level. See src/lib/sports/segment-schemas.ts.
   */
  segment_number: number | null;
  /** What that slice is called, so a row is self-describing without a join. */
  segment_kind?: string | null;
  uploaded_by: string;
  caption: string | null;
  /** Poster frame for videos (migration 060). NULL for images. */
  thumbnail_url?: string | null;
  /** Video length in seconds (migration 061). NULL for images. */
  duration_seconds?: number | null;
  /** Athlete-chosen lead item for the round (migration 062). */
  is_highlight?: boolean | null;
  created_at?: string | null;
  position?: number | null;
}

export interface CompleteGolfScorecard {
  group_post: GroupPost;
  golf_data: GolfScorecardData;
  participants: Array<{
    participant: GroupPostParticipant & { profile: Profile };
    scores: GolfParticipantScores & { hole_scores: GolfHoleScore[] };
  }>;
  /** Segment-tagged photos/videos from the round (migrations 042, 061). */
  media?: RoundMediaItem[];
  /** Events program (203): the event context when the round belongs to a
   *  sport event — the live page mounts the group card from it. */
  sport_event?: import('@/lib/sport-events/scorecard-context').ScorecardEventContext | null;
}

// ============================================
// UTILITY TYPES
// ============================================

// For filtering/querying
export interface GroupPostFilters {
  type?: GroupPostType;
  status?: GroupPostStatus;
  limit?: number;
  cursor?: string;
}

// For participant summary
export interface ParticipantSummary {
  total: number;
  confirmed: number;
  pending: number;
  declined: number;
  maybe: number;
}

// For golf statistics
export interface GolfStatsSummary {
  total_rounds: number;
  best_score: number | null;
  average_score: number | null;
  lowest_to_par: number | null;
}
