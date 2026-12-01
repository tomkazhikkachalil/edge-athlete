// ── Round submission ──────────────────────────────────────────────────────────
// The golf fork of CreatePostModal's handleSubmit, moved out wholesale
// (sport-cleanup D-2) and since the flow unification the ONLY golf submit
// path (every round rides the group-posts rails; the individual
// golf_rounds create path is retired). Existing keys stay byte-identical to
// the pre-extraction bodies; the unification ADDED fields the server already
// accepted (real holes_played, true hole numbers for back-9,
// course_rating/slope_rating) — a deliberate widening, no server change.
//
// Throws on round-create failure (the caller's catch shows the generic
// failure toast, exactly as before). Partial failures after the round exists
// (scores, media) surface their own toasts here and do NOT throw — the round
// is real and the user can repair it from the post.
//
// One exception (Nov 27 2026): an ALREADY-PLAYED round whose scores could not
// be saved at all. A finished round without scores draws no scorecard and
// has no door to add them, so it is never left behind: the save is tried
// SCORE_SAVE_ATTEMPTS times, then the round is deleted and this throws — the
// composer stays open with every score still in it.

import type { GolfComposerValue } from '@/components/golf/GolfComposerSection';
import { deriveRecordedRound } from '@/lib/golf/derive-round';
import { SCORE_SAVE_ATTEMPTS, scoreSaveOutcome, type ScoreSaveOutcome } from '@/lib/golf/played-scores';
import { clampGimmeFeet, puttingModeOr, puttingPayload } from '@/lib/golf/putting-rule';
import type { CreatedRoundLike } from '@/lib/golf/round-route';

export interface SharedRoundSubmitContext<M extends { type: 'image' | 'video' }> {
  caption: string;
  visibility: 'public' | 'private';
  mediaFiles: M[];
  /** Guardian acting-as: the athlete the round belongs to. The composer
   *  already SHOWS the athlete as the creator — without this the round
   *  silently landed on the guardian's profile. */
  targetProfileId?: string | null;
  /** Uploads one media file (+ its video poster frame) — stays owned by the
   *  composer, which knows the editor's file shapes. */
  uploadMediaWithPoster: (file: M) => Promise<{ url: string; thumbnailUrl?: string }>;
  showError: (title: string, message?: string) => void;
}

/** Creates the round (+ scores, + media) and returns the created group post
 *  for the caller's onPostCreated / enter-the-scorer routing. */
export async function submitSharedRound<M extends { type: 'image' | 'video' }>(
  value: GolfComposerValue,
  ctx: SharedRoundSubmitContext<M>
): Promise<CreatedRoundLike> {
  const {
    sharedRoundDetails,
    sharedRoundParticipants,
    courseHoleData,
    manualParEntry,
    manualYardageEntry,
    playerScores,
  } = value;
  const { caption, visibility, mediaFiles, uploadMediaWithPoster, showError } = ctx;
  // The 9/18 selector is gone: what the round IS gets derived from the holes
  // actually scored (front-9-only → 9; back-9-only → 9 numbered 10–18; else
  // 18, partial when incomplete). Live rounds submit before scores exist and
  // derive to the grid size. Guaranteed ∈ {9,18} — golf_rounds may still
  // carry the 002 CHECK (holes IN (9,18)) in prod.
  // A LIVE round's size is the grid (Oct 31 2026): a score entered before Go
  // Live is the start of the round, not all of it — deriving from it turned
  // an 18 into a 9 ("Thru 1/9"). Only a finished round is derived.
  const derived = sharedRoundDetails.alreadyPlayed
    ? deriveRecordedRound(playerScores, sharedRoundDetails.holesPlayed)
    : deriveRecordedRound([], sharedRoundDetails.holesPlayed);
  const inRange = (hole: number) => hole >= derived.startHole && hole <= derived.endHole;

  // Step 1: Create the round ATOMICALLY — group post, participants,
  // scorecard, and feed post in one server request. If any piece fails
  // the server rolls the whole thing back (no more rounds whose card
  // renders nothing because a follow-up scorecard call died).
  const groupPostResponse = await fetch('/api/group-posts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({
      ...(ctx.targetProfileId ? { targetProfileId: ctx.targetProfileId } : {}),
      type: 'golf_round',
      title: `Golf at ${sharedRoundDetails.courseName}`,
      description: caption.trim() || undefined,
      date: sharedRoundDetails.date,
      location: sharedRoundDetails.courseName,
      visibility: visibility,
      participant_ids: sharedRoundParticipants,
      already_played: sharedRoundDetails.alreadyPlayed || undefined,
      golf_data: {
        course_name: sharedRoundDetails.courseName,
        round_type: sharedRoundDetails.roundTypeIndoorOutdoor,
        game_format: sharedRoundDetails.gameFormat,
        holes_played: derived.holesPlayed,
        // Real per-hole pars (course search or manual entry), trimmed to the
        // DERIVED range — a back-9 round stores holes 10–18; that numbering
        // IS how back-9 is encoded (no schema column). The grid is always
        // positions 1..18 (or 1..9), so manualParEntry index = hole − 1.
        hole_data:
          courseHoleData.length > 0
            ? courseHoleData.filter(h => inRange(h.hole))
            : manualParEntry.length > 0 || manualYardageEntry.length > 0
            ? Array.from({ length: derived.endHole - derived.startHole + 1 }, (_, i) => {
                const hole = derived.startHole + i;
                return {
                  hole,
                  par: manualParEntry[hole - 1] || 4,
                  yardage: manualYardageEntry[hole - 1] || undefined,
                };
              })
            : undefined,
        // Catalog link — golf_courses.id when the pick came from the
        // catalog; the server null-guards non-UUIDs before insert. A combo
        // round that derived to BACK-nine-only (holes 10–18) was played on
        // the second nine, so its course_id is that nine's row.
        course_id:
          (derived.startHole === 10
            ? sharedRoundDetails.courseComposition?.[1]?.course_id
            : undefined) ?? sharedRoundDetails.courseId ?? undefined,
        // Two-nine combo at a multi-course club (migration 125). Only sent
        // for a full-18 recording — a derived 9-hole round is one nine, and
        // course_id already points at it.
        course_composition:
          derived.holesPlayed === 18 && sharedRoundDetails.courseComposition
            ? sharedRoundDetails.courseComposition
            : undefined,
        // Handicap-differential inputs — the server has always accepted
        // these; the composer just never sent them before unification.
        course_rating: sharedRoundDetails.courseRating
          ? parseFloat(sharedRoundDetails.courseRating) || undefined
          : undefined,
        slope_rating: sharedRoundDetails.slopeRating
          ? parseInt(sharedRoundDetails.slopeRating) || undefined
          : undefined,
        tee_color: sharedRoundDetails.teeColor || undefined,
        // An indoor round's putting rule (322); nothing for an outdoor one.
        ...puttingPayload(
          sharedRoundDetails.roundTypeIndoorOutdoor === 'indoor',
          puttingModeOr(sharedRoundDetails.puttingMode),
          clampGimmeFeet(sharedRoundDetails.gimmeFeet),
        ),
        weather_conditions: sharedRoundDetails.weather || undefined,
        temperature: sharedRoundDetails.temperature ? parseInt(sharedRoundDetails.temperature) : undefined,
        wind_speed: sharedRoundDetails.wind === 'calm' ? 0 :
                    sharedRoundDetails.wind === 'light' ? 7 :
                    sharedRoundDetails.wind === 'moderate' ? 15 :
                    sharedRoundDetails.wind === 'strong' ? 25 : undefined,
        // Where the conditions came from (291): the Conditions step's forecast
        // button, or the person's own typing. Only sent when something was entered.
        conditions_source:
          sharedRoundDetails.weather || sharedRoundDetails.temperature || sharedRoundDetails.wind
            ? (sharedRoundDetails.conditionsSource ?? 'manual')
            : undefined,
        conditions_at:
          sharedRoundDetails.conditionsSource === 'forecast' && sharedRoundDetails.conditionsAt
            ? new Date(sharedRoundDetails.conditionsAt * 1000).toISOString()
            : undefined,
      },
    }),
  });

  if (!groupPostResponse.ok) {
    const errorData = await groupPostResponse.json();
    throw new Error(errorData.error || 'Failed to create shared round');
  }

  const groupPostResult = await groupPostResponse.json();
  const groupPostId = groupPostResult.group_post.id;

  // Step 2: initial scores, if any were entered in the modal (the
  // scorecard itself was created atomically in step 1).
  const hasScores = playerScores.length > 0 && playerScores.some(p =>
    p.hole_scores.some(h => h.strokes !== undefined && h.strokes > 0)
  );

  const scoresBody = hasScores
    ? JSON.stringify({
          group_post_id: groupPostId,
          // An already-played round is finished by its entered cards (round-status.ts).
          already_played: sharedRoundDetails.alreadyPlayed === true,
          participant_scores: playerScores.map(player => ({
            participant_id: player.participant_id,
            hole_scores: player.hole_scores
              .filter(hole => hole.strokes !== undefined && hole.strokes > 0)
              .map(hole => {
                // Add par and yardage from course data if available
                const holeInfo = courseHoleData.find(h => h.hole === hole.hole_number) ||
                  (manualParEntry.length > 0 || manualYardageEntry.length > 0
                    ? {
                        // Grid positions ARE hole numbers now (1..18), so
                        // manual entries key by hole − 1 — including on a
                        // derived back-9 (its scores carry numbers 10–18).
                        par: manualParEntry[hole.hole_number - 1] || undefined,
                        yardage: manualYardageEntry[hole.hole_number - 1] || undefined
                      }
                    : {});

                return {
                  ...hole,
                  par: holeInfo.par,
                  yardage: holeInfo.yardage
                };
              })
          }))
        })
    : null;

  // One request; the route upserts, so a second try after a lost answer
  // writes the same holes again and changes nothing.
  const saveScores = async (): Promise<ScoreSaveOutcome> => {
    try {
      const res = await fetch('/api/golf/participant-scores', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: scoresBody,
      });
      return scoreSaveOutcome(res.ok, res.ok ? await res.json().catch(() => null) : null);
    } catch {
      return 'failed';
    }
  };

  if (scoresBody) {
    let outcome = await saveScores();
    if (sharedRoundDetails.alreadyPlayed) {
      for (let attempt = 1; outcome === 'failed' && attempt < SCORE_SAVE_ATTEMPTS; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 600 * attempt));
        outcome = await saveScores();
      }
      if (outcome === 'failed') {
        // No card was saved: take the empty finished round away again.
        console.error('Failed to save an already-played round\'s scores');
        const removed = await fetch(`/api/group-posts/${groupPostId}?mode=delete`, { method: 'DELETE', credentials: 'include' })
          .then(res => res.ok)
          .catch(() => false);
        throw new Error(removed
          ? 'The scores could not be saved, so the round was not created. Your scores are still here: try again.'
          : 'The scores could not be saved. The round was created without them: delete it from your drafts, then try again.');
      }
    }
    if (outcome !== 'saved') {
      // Surface it — silently losing entered scores erodes trust. The
      // round itself is fine; scores are re-enterable from the post.
      console.error('Failed to save participant scores');
      showError('Some scores could not be saved', sharedRoundDetails.alreadyPlayed ? 'The round is saved as a draft. Re-enter them there, then post.' : 'You can re-enter them from the round.');
    }
  }

  // Attach any composer media to the ROUND. This branch used to return
  // before the media upload further down, so photos added to an
  // already-played shared round were silently discarded — no error, no
  // upload, just gone. Routing them through the round's media endpoint
  // also means the round->post mirror carries them onto the feed card,
  // and that endpoint re-mirrors when the round is already 'completed'
  // (which every already-played round is).
  // One at a time, in the order shown (Nov 30 2026): the round's media is
  // ordered by when each row was written, and the first is the post's cover.
  // Attached side by side, the order was whichever request landed first. The
  // uploads themselves ran from attach (the queue); this only writes rows.
  let unattached = 0;
  for (const file of mediaFiles) {
    try {
      const { url, thumbnailUrl } = await uploadMediaWithPoster(file);
      const res = await fetch(`/api/group-posts/${groupPostId}/media`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          media_url: url,
          media_type: file.type === 'video' ? 'video' : 'image',
          thumbnail_url: thumbnailUrl,
        }),
      });
      if (!res.ok) unattached += 1;
    } catch {
      unattached += 1;
    }
  }
  if (unattached > 0) {
    showError('Some photos could not be attached', sharedRoundDetails.alreadyPlayed ? 'The round is saved as a draft. Add them there, then post.' : undefined);
  }

  // No "Round is LIVE" / "Round posted" banner (Oct 15 2026): the composer
  // closes onto the live round or the post — the result is the confirmation.
  return groupPostResult.group_post;
}
