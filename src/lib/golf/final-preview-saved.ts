// ── The final preview of a SAVED round (Nov 30 2026) ─────────────────────────
// Pure. A finished live round never returns to the composer: it lands on its
// draft page, which draws the same final preview as an already-played round's
// last step. This file is the second adapter: the saved round (the scorecard
// shape of GET /api/posts, `transformGroupPostToScorecard`) → the same
// `FinalPreviewInput` the composer builds from its own state.
//   • the round's holes are its card's (`hole_data`): a nine names its nine;
//   • the wind is stored as mph (0 / 7 / 15 / 25 for the four bands) and is
//     read back as its band, then worded in the viewer's unit system;
//   • the players are in the round's own order (the creator first);
//   • the media is the ROUND's rows in the order they take on the post
//     (`roundMediaOrder`): the first is the cover.

import type { CompleteGolfScorecard, GolfGameFormat } from '@/types/group-posts';
import { golfWindBandFromMph } from '@/lib/weather/weather';
import type { FinalPreviewInput, PreviewUnits } from './final-preview';
import { roundMediaOrder } from './round-media-order';
import { teeDotColour, teeLabel } from './tees';

const FORMAT_LABEL: Readonly<Record<GolfGameFormat, string>> = {
  stroke: 'Stroke Play',
  stableford: 'Stableford',
  match: 'Match Play',
};

/** The format's words, as the format step says them. */
export function savedFormatLabel(format: string | null | undefined): string {
  return FORMAT_LABEL[(format ?? 'stroke') as GolfGameFormat] ?? FORMAT_LABEL.stroke;
}

/** A participant's name for their line. */
function playerName(profile: { full_name?: string | null; first_name?: string | null; last_name?: string | null } | null | undefined): string {
  const full = profile?.full_name?.trim();
  if (full) return full;
  const parts = [profile?.first_name, profile?.last_name].map(p => p?.trim()).filter(Boolean);
  return parts.length > 0 ? parts.join(' ') : 'Player';
}

export function savedRoundPreviewInput(
  round: Pick<CompleteGolfScorecard, 'group_post' | 'golf_data' | 'participants'>,
  options: { units: PreviewUnits; logoUrl?: string | null },
): FinalPreviewInput {
  const golf = round.golf_data;
  const course = golf.course ?? null;
  const card = (golf.hole_data ?? []).filter(h => Number.isInteger(h.hole) && h.hole >= 1 && h.hole <= 18);
  const holeNumbers = card.length > 0
    ? card.map(h => h.hole)
    : Array.from({ length: golf.holes_played === 9 ? 9 : 18 }, (_, i) => i + 1);
  const parByHole = new Map(card.map(h => [h.hole, h.par]));
  const yardages = card.map(h => h.yardage);
  const yards = card.length > 0 && yardages.every(y => typeof y === 'number' && y > 0)
    ? yardages.reduce((sum: number, y) => sum + (y as number), 0)
    : null;
  const indoor = golf.round_type === 'indoor';

  return {
    course: {
      name: golf.course_name ?? course?.name ?? '',
      clubName: course?.club_name ?? null,
      // A two-nine combination is named by the round, not by one section.
      sectionName: golf.course_composition && golf.course_composition.length > 0 ? null : course?.section_name ?? null,
      city: course?.city ?? null,
      region: course?.region ?? null,
      country: course?.country ?? null,
      logoUrl: options.logoUrl ?? null,
    },
    indoor,
    formatLabel: savedFormatLabel(golf.game_format),
    // The card's holes are summed; a round with no card falls back to the course's par.
    par: card.length > 0 ? null : course?.total_par ?? null,
    date: round.group_post.date ?? '',
    tee: golf.tee_color
      ? { name: teeLabel(golf.tee_color), colour: teeDotColour(golf.tee_color), yards, rating: golf.course_rating, slope: golf.slope_rating }
      : null,
    conditions: indoor ? null : { weather: golf.weather_conditions, tempF: golf.temperature, windBand: golfWindBandFromMph(golf.wind_speed) },
    putting: indoor ? { mode: golf.putting_rule ?? 'putt_out', gimmeFeet: golf.gimme_feet ?? 6 } : null,
    units: options.units,
    holeNumbers,
    parOf: hole => parByHole.get(hole) ?? 4,
    players: round.participants.map(p => ({
      id: p.participant.profile_id,
      name: playerName(p.participant.profile),
      avatarUrl: p.participant.profile?.avatar_url ?? null,
      holes: p.scores?.hole_scores ?? [],
    })),
  };
}

export interface SavedCoverItem {
  id: string;
  url: string;
  type: 'image' | 'video';
  posterUrl: string | null;
  durationSeconds: number | null;
}

/** The round's media in the order it takes on the post: the first is the cover. */
export function savedRoundCover(media: CompleteGolfScorecard['media']): SavedCoverItem[] {
  return [...(media ?? [])].sort(roundMediaOrder).map(m => ({
    id: m.id,
    url: m.media_url,
    type: m.media_type === 'video' ? 'video' : 'image',
    posterUrl: m.thumbnail_url ?? null,
    durationSeconds: m.duration_seconds ?? null,
  }));
}
