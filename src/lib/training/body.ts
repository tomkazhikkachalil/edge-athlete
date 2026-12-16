// Progress → Body (Training tab redesign, Task F, Dec 15 2026). PURE: no imports; pinned by
// src/lib/__tests__/training-body.test.ts. Weigh-ins are the existing body metrics history (athlete_vitals,
// metric_key 'weight'): there is no second weight table. The history is the athlete's side only; a visitor
// is shown the latest height and weight on the tiles and nothing else.

export interface WeighIn {
  /** The day or instant it was recorded. */
  at: string;
  value: number;
  /** lbs, kg or stone: the unit it was entered in. */
  unit: string;
}

interface WeightEntry {
  metric_key: string;
  value: number | null;
  value_display: string | null;
  unit: string;
  recorded_at: string;
}

const LB_PER_KG = 2.20462;
const LB_PER_STONE = 14;

/** A weight in another unit (lbs, kg, stone); an unknown unit is left as it is. One decimal. */
export function convertBodyWeight(value: number, from: string, to: string): number {
  if (from === to) return value;
  const lbs = from === 'kg' ? value * LB_PER_KG : from === 'stone' ? value * LB_PER_STONE : value;
  const out = to === 'kg' ? lbs / LB_PER_KG : to === 'stone' ? lbs / LB_PER_STONE : lbs;
  return Math.round(out * 10) / 10;
}

const instant = (at: string) => Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(at) ? `${at}T12:00:00Z` : at);

/**
 * The weigh-ins, oldest first, every one in the unit of the LATEST (the unit the athlete uses now), so one
 * line can be drawn through them. An entry with no number is left out.
 */
export function weighInsOf(entries: readonly WeightEntry[]): WeighIn[] {
  const read = entries
    .filter(e => e.metric_key === 'weight')
    .map(e => {
      const shown = e.value_display === null ? NaN : Number(e.value_display);
      // `value_display` is what was typed, in `unit`; an entry without it holds the number in `value`.
      const value = Number.isFinite(shown) ? shown : e.value === null ? NaN : Number(e.value);
      return { at: e.recorded_at, value, unit: e.unit };
    })
    .filter(w => Number.isFinite(w.value) && w.value > 0 && !Number.isNaN(instant(w.at)))
    .sort((a, b) => instant(a.at) - instant(b.at));
  const unit = read.length > 0 ? read[read.length - 1].unit : 'lbs';
  return read.map(w => ({ at: w.at, value: convertBodyWeight(w.value, w.unit, unit), unit }));
}

/** What the weight card draws: nothing, the single point with its line of words, or a line. */
export function weightLineState(count: number): 'none' | 'point' | 'line' {
  return count === 0 ? 'none' : count === 1 ? 'point' : 'line';
}

/** Said under a single weigh-in. */
export const NEXT_WEIGH_IN_LINE = 'Your line starts with the next weigh in';

/** "178 lbs", "80.5 kg". */
export function formatBodyWeight(value: number, unit: string): string {
  return `${(Math.round(value * 10) / 10).toString()} ${unit}`;
}

/** The change from the first weigh-in to the latest: "Down 3 lbs", "Up 1.5 kg", "Same"; null with fewer than two. */
export function weightChangeText(weighIns: readonly WeighIn[]): string | null {
  if (weighIns.length < 2) return null;
  const change = Math.round((weighIns[weighIns.length - 1].value - weighIns[0].value) * 10) / 10;
  if (change === 0) return 'Same';
  return `${change > 0 ? 'Up' : 'Down'} ${formatBodyWeight(Math.abs(change), weighIns[0].unit)}`;
}

/**
 * Body weight on a lift's chart ("Show weight on lift charts"): for each session's instant, the latest
 * weigh-in at or before the end of that day; null where there was none yet.
 */
export function weightAtSessions(weighIns: readonly WeighIn[], sessionsAt: readonly string[]): Array<number | null> {
  return sessionsAt.map(at => {
    const end = Date.parse(at) + 86_400_000;
    let found: number | null = null;
    for (const w of weighIns) {
      if (instant(w.at) <= end) found = w.value;
      else break;
    }
    return found;
  });
}
