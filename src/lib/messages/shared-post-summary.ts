/**
 * What a shared post's card in a chat says about its stats (Tom, Dec 19 2026).
 *
 * The card showed the first picture, two lines of the caption and the
 * author: a round, a game or a workout shared into a chat said nothing about
 * what was scored or done. The chat route now sends TWO LINES of words made
 * here, on the server — never the post's `stats_data` itself, so nothing a
 * reader should not hold travels with a message.
 *
 * Only the kinds a summary is written for: a golf round, a stat line, a
 * workout, an activity. Anything else (a payload's plumbing) says nothing.
 */

import { buildStatsSummary, type GolfRoundSummaryInput, type StatsSummary } from '@/lib/sports/stats-summary';
import { isStatLineData } from '@/lib/sports/stat-schemas';

export type SharedPostSummary = StatsSummary;

export function sharedPostSummary(input: {
  statsData?: Record<string, unknown> | null;
  golfRound?: GolfRoundSummaryInput | null;
}): SharedPostSummary | null {
  const { statsData, golfRound } = input;
  if (golfRound) return buildStatsSummary({ golfRound });
  if (!statsData || typeof statsData !== 'object') return null;
  const known = isStatLineData(statsData) || statsData.type === 'workout_session' || statsData.type === 'activity';
  // No lifting unit here: the words are the same for every reader of the chat (as saved).
  return known ? buildStatsSummary({ statsData }) : null;
}
