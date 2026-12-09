// The gym workout's effort scale (Tom's redesign spec, Dec 8 2026, A5): the
// same stored 1–10 as every Finish (activities/details.ts), read on the
// workout's rev-counter of ten bars. Pure and import-free.

export const EFFORT_BAR_COUNT = 10;

export type EffortBand = 'good' | 'warn' | 'bad';

/** A bar's colour band: 1–4 green, 5–7 amber, 8–10 red. */
export function effortBand(n: number): EffortBand {
  if (n <= 4) return 'good';
  if (n <= 7) return 'warn';
  return 'bad';
}

/** The value's name: 1–2 Very easy, 3–4 Easy, 5–6 Moderate, 7–8 Hard, 9 Very hard, 10 Max. */
export function effortName(n: number): string {
  if (n <= 2) return 'Very easy';
  if (n <= 4) return 'Easy';
  if (n <= 6) return 'Moderate';
  if (n <= 8) return 'Hard';
  if (n === 9) return 'Very hard';
  return 'Max';
}

/** A bar's height in px: they rise from 1 to 10 (14 px to 50 px). */
export function effortBarHeight(n: number): number {
  return 10 + n * 4;
}
