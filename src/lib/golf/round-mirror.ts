// ── Completed group round → golf_rounds mirror ────────────────────────────────
// When a group round (shared OR solo-live) reaches 'completed', write a real
// golf_rounds (+ golf_holes) row for every participant who scored. This is
// what makes live rounds first-class citizens of the stats world: trends,
// handicap, the rounds list/detail pages, recentRounds, and the highlight
// tiles all read golf_rounds — one pipeline for every way a round is played.
//
// Idempotent: golf_rounds has UNIQUE(group_post_id, profile_id) (migration
// 039); re-runs (late score edits on a completed round) upsert the round row
// and rewrite its holes. Best-effort like advanceRoundStatus — a mirror
// failure must never fail the triggering save.

import type { SupabaseClient } from '@supabase/supabase-js';
import { golfWindBandFromMph } from '@/lib/weather/weather';
import { enqueueForPostMedia, MEDIA_JOB_PLAN_COLUMNS } from '@/lib/media/enqueue-server';
import type { MediaRowForPlan } from '@/lib/media/media-jobs';
import { isActiveParticipant } from './round-status';
import { hiddenProfileIdsForRound } from '@/lib/sport-events/opt-out';
import { syncGolfRoundPerformance } from '@/lib/performance/write-server';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Admin = SupabaseClient<any, 'public', any>;

export interface MirrorHoleInput {
  hole_number: number;
  strokes: number;
  putts: number | null;
  fairway_hit: boolean | null;
  green_in_regulation: boolean | null;
  /** One element per occurrence — vocabulary in ./penalties.ts (migration 078). */
  penalties?: string[] | null;
}

/** Pure: map a participant's group scores + round hole_data to golf_holes
 *  rows (par from hole_data, par-4 fallback). Exported for tests. */
export function buildMirrorHoles(
  holeScores: MirrorHoleInput[],
  holeData: { hole: number; par: number; yardage?: number; parEstimated?: boolean }[] | null
): Array<{
  hole_number: number;
  par: number;
  /** The par was estimated from the map's hole length (migration 316). */
  par_estimated: boolean;
  distance_yards: number | null;
  strokes: number;
  putts: number | null;
  fairway_hit: boolean | null;
  green_in_regulation: boolean | null;
  penalties: string[] | null;
}> {
  return holeScores.map(h => {
    const course = holeData?.find(c => c.hole === h.hole_number);
    return {
      hole_number: h.hole_number,
      par: course?.par ?? 4,
      par_estimated: course?.parEstimated === true,
      distance_yards: course?.yardage ?? null,
      strokes: h.strokes,
      putts: h.putts,
      fairway_hit: h.fairway_hit,
      green_in_regulation: h.green_in_regulation,
      // Already validated at write time; carried, not re-vetted
      penalties: h.penalties ?? null,
    };
  });
}

export interface RoundMediaInput {
  media_url: string;
  media_type: string;
  /** Which slice of the event — hole/inning/quarter/set/lap. NULL = event-level. */
  segment_number: number | null;
  created_at: string | null;
  thumbnail_url?: string | null;
}

export interface PostMediaRow {
  media_url: string;
  media_type: string;
  display_order: number;
  thumbnail_url: string | null;
}

/**
 * THE order a round's media takes on its post: round media (no segment) leads,
 * then the holes in play order, then capture time. The first item is the
 * post's cover, so the final preview sorts a saved round's media with this
 * same comparator.
 *
 * Event-level media (NULL) sorts to 0 so it LEADS the carousel: the round
 * shot, then the round as it was played. Deliberately the opposite of the
 * detail view's grouping, which puts "Round" last after the segments.
 */
export function roundMediaOrder(
  a: { segment_number?: number | null; created_at?: string | null },
  b: { segment_number?: number | null; created_at?: string | null },
): number {
  const ah = a.segment_number ?? 0;
  const bh = b.segment_number ?? 0;
  if (ah !== bh) return ah - bh;
  return (a.created_at ?? '').localeCompare(b.created_at ?? '');
}

/**
 * Pure: which hole media still needs a post_media row, in the order it should
 * appear on the feed card. Exported for tests.
 *
 * Round media (hole_number null) leads, then holes in play order, then capture
 * time — so the carousel reads like the round did.
 *
 * Deduped on media_url against what the post already has, which is what makes
 * the mirror re-runnable: mirrorCompletedRound re-runs on late score edits, and
 * a completed round can also gain media afterwards. Keying on the URL rather
 * than deleting-and-reinserting also means media attached to the post by any
 * OTHER path is never destroyed.
 */
export function buildMirrorMedia(
  roundMedia: RoundMediaInput[],
  existingUrls: string[],
  startOrder: number
): PostMediaRow[] {
  const seen = new Set(existingUrls);
  const ordered = [...roundMedia].sort(roundMediaOrder);

  const rows: PostMediaRow[] = [];
  for (const m of ordered) {
    if (!m.media_url || seen.has(m.media_url)) continue;
    seen.add(m.media_url); // also dedupes within the input
    rows.push({
      media_url: m.media_url,
      media_type: m.media_type,
      display_order: startOrder + rows.length,
      // Carried across so a hole video keeps its poster on the feed card.
      thumbnail_url: m.thumbnail_url ?? null,
    });
  }
  return rows;
}

/**
 * Copy a round's hole media into its feed post's post_media.
 *
 * Hole photos/videos are written to group_post_media, but the feed renders
 * post.media, which the posts API maps from post_media ONLY — so without this
 * a finished round's post shows stats and no pictures, while the expanded
 * scorecard (which reads group_post_media) shows them. Same media, two tables,
 * nothing bridging them.
 *
 * Best-effort, like the rest of the mirror: a media failure must never fail the
 * score save that triggered it.
 */
export async function mirrorRoundMedia(admin: Admin, groupPostId: string): Promise<void> {
  try {
    const { data: round, error: roundError } = await admin
      .from('group_posts')
      .select('id, post_id')
      .eq('id', groupPostId)
      .maybeSingle();
    if (roundError || !round?.post_id) return;

    const { data: roundMedia, error: mediaError } = await admin
      .from('group_post_media')
      .select('media_url, media_type, segment_number, created_at, thumbnail_url')
      .eq('group_post_id', groupPostId);
    if (mediaError || !roundMedia || roundMedia.length === 0) return;

    const { data: existing, error: existingError } = await admin
      .from('post_media')
      .select('media_url, display_order')
      .eq('post_id', round.post_id);
    if (existingError) {
      console.error('mirrorRoundMedia: existing post_media fetch failed:', existingError);
      return;
    }

    const startOrder =
      (existing ?? []).reduce((max, m) => Math.max(max, m.display_order ?? 0), 0) + 1;
    const rows = buildMirrorMedia(
      // segment_number is authoritative since the 061 backfill; the
      // hole_number fallback retired with migration 076 (column dropped).
      roundMedia as RoundMediaInput[],
      (existing ?? []).map(m => m.media_url),
      startOrder
    );
    if (rows.length === 0) return; // already mirrored

    const { data: inserted, error: insertError } = await admin
      .from('post_media')
      .insert(rows.map(r => ({ ...r, post_id: round.post_id })))
      .select(MEDIA_JOB_PLAN_COLUMNS);
    if (insertError) {
      console.error('mirrorRoundMedia: insert failed:', insertError);
    } else {
      // 261 / PR 8: a mirrored copy's jobs (reused by source_path when the original already ran).
      await enqueueForPostMedia(admin, round.post_id, inserted as MediaRowForPlan[] | null, 'mirror');
    }
  } catch (e) {
    console.error('mirrorRoundMedia: unexpected error:', e);
  }
}

/**
 * Mirror a completed group round into golf_rounds for each scoring
 * participant. `admin` must be the service-role client (writes rounds for
 * OTHER users' profiles).
 */
export async function mirrorCompletedRound(admin: Admin, groupPostId: string): Promise<void> {
  try {
    const { data: round, error } = await admin
      .from('group_posts')
      .select(`
        id,
        status,
        date,
        golf_data:golf_scorecard_data (
          course_name, course_id, round_type, holes_played, tee_color,
          slope_rating, course_rating, hole_data, putting_rule, gimme_feet,
          weather_conditions, temperature, wind_speed, conditions_source, conditions_at
        ),
        participants:group_post_participants (
          profile_id,
          status,
          scores:golf_participant_scores (
            total_score,
            holes_completed,
            hole_scores:golf_hole_scores (
              hole_number, strokes, putts, fairway_hit, green_in_regulation, penalties
            )
          )
        )
      `)
      .eq('id', groupPostId)
      .maybeSingle();

    if (error || !round) {
      if (error) console.error('mirrorCompletedRound: fetch failed:', error);
      return;
    }
    if (round.status !== 'completed') return; // only finished rounds mirror

    const golfData = Array.isArray(round.golf_data) ? round.golf_data[0] : round.golf_data;
    if (!golfData) return;
    const holeData = (golfData.hole_data ?? null) as { hole: number; par: number; yardage?: number; parEstimated?: boolean }[] | null;
    const holesPlayed: number = golfData.holes_played ?? 18;
    const coursePar = holeData && holeData.length > 0
      ? holeData.reduce((sum, h) => sum + h.par, 0)
      : holesPlayed * 4;

    // The results opt-out — results-kept round (241, Tom: a person controls
    // how their profile LOOKS; the record stays). A player who hid an event
    // result is mirrored like everyone else (the handicap, the leaderboards
    // and the dataset keep it) and the mirror is stamped hidden from their
    // profile below. It used to be removed here — that erased the result.
    const hidden = await hiddenProfileIdsForRound(admin, round.id);

    for (const p of round.participants || []) {
      if (!isActiveParticipant(p.status)) continue;
      const scores = Array.isArray(p.scores) ? p.scores[0] : p.scores;
      const holeScores: MirrorHoleInput[] = scores?.hole_scores || [];
      if (!scores?.total_score || holeScores.length === 0) continue; // never scored

      const { data: mirrored, error: upsertError } = await admin
        .from('golf_rounds')
        .upsert(
          {
            profile_id: p.profile_id,
            group_post_id: round.id,
            date: round.date,
            course: golfData.course_name,
            course_id: golfData.course_id ?? null,
            tee: golfData.tee_color ?? null,
            holes: holesPlayed,
            par: coursePar,
            gross_score: scores.total_score,
            total_putts: holeScores.reduce((s, h) => s + (h.putts ?? 0), 0) || null,
            course_rating: golfData.course_rating ?? null,
            slope_rating: golfData.slope_rating ?? null,
            round_type: golfData.round_type ?? 'outdoor',
            // An indoor round's putting rule (322) rides to the finished round.
            putting_rule: golfData.putting_rule ?? null,
            gimme_feet: golfData.gimme_feet ?? null,
            // The conditions (Oct 29 2026, 291): the scorecard's words and
            // numbers, the wind as its band — the round row never carried
            // them before, so a finished live round showed none.
            weather: golfData.weather_conditions ?? null,
            temperature: golfData.temperature ?? null,
            wind: golfWindBandFromMph(golfData.wind_speed),
            conditions_source: golfData.conditions_source ?? null,
            conditions_at: golfData.conditions_at ?? null,
            is_complete: (scores.holes_completed ?? 0) >= holesPlayed,
          },
          { onConflict: 'group_post_id,profile_id' }
        )
        .select('id')
        .single();

      if (upsertError || !mirrored) {
        console.error('mirrorCompletedRound: round upsert failed:', upsertError);
        continue;
      }

      // Holes: delete-and-reinsert (same pattern as the solo posts route)
      await admin.from('golf_holes').delete().eq('round_id', mirrored.id);
      const holeRows = buildMirrorHoles(holeScores, holeData).map(h => ({
        ...h,
        round_id: mirrored.id,
      }));
      if (holeRows.length > 0) {
        const { error: holesError } = await admin.from('golf_holes').insert(holeRows);
        if (holesError) {
          console.error('mirrorCompletedRound: holes insert failed:', holesError);
          continue;
        }
      }

      // Recompute FIR/GIR/putt aggregates the same way solo rounds do
      const { error: rpcError } = await admin.rpc('calculate_round_stats', { round_uuid: mirrored.id });
      if (rpcError) {
        // Non-fatal — gross/par are already right; percentages recompute on
        // the next write
        console.error('mirrorCompletedRound: calculate_round_stats failed:', rpcError);
      }
      // Data foundation F4: one performance row per participant's mirror
      // (source live_round), after the RPC. Best-effort, awaited.
      await syncGolfRoundPerformance(admin, mirrored.id);
      // 241: the opted-out player's mirror is hidden from THEIR profile only (never un-stamps a manual hide).
      if (hidden.has(p.profile_id)) {
        await admin.from('golf_rounds').update({ profile_hidden_at: new Date().toISOString() }).eq('id', mirrored.id).is('profile_hidden_at', null);
      }
    }
  } catch (e) {
    console.error('mirrorCompletedRound: unexpected error:', e);
  }
}
