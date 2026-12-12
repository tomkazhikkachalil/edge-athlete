/**
 * ONE unit for every lifted weight in Training (Tom, Dec 10 2026). Pure, zero imports.
 *
 * What is STORED does not change: a set keeps the number and the unit it was
 * typed in (`workout_sets.weight` + `weight_unit`), and every sum and
 * comparison is done in pounds (`toLbs`). What changes is the SCREEN: every
 * weight, volume and best is shown in the reader's lifting unit, converted
 * here and nowhere else.
 *
 * The reader's unit is `profiles.lift_unit` (migration 340): 'lb' or 'kg',
 * chosen in Training settings. Not chosen = today's behaviour: each screen
 * falls back to the unit the lifts were logged in.
 *
 * Spellings: the app says "lbs" and "kg". A set stores 'lbs' | 'kg'. This
 * module's own word for a unit is 'lb' | 'kg' (the one `formatPr` and the
 * bests already use).
 */

export type LiftUnit = 'lb' | 'kg';
export type StoredWeightUnit = 'lbs' | 'kg' | null | undefined;

/** The one conversion number (the one `toLbs` has always used). */
export const LBS_PER_KG = 2.20462;

/** Any value → a lifting unit, or null when it is not one (junk, NULL, absent). */
export function sanitizeLiftUnit(raw: unknown): LiftUnit | null {
  return raw === 'lb' || raw === 'kg' ? raw : null;
}

/** A set's stored unit as a lifting unit: only 'kg' is kg. */
export function liftUnitOfStored(unit: StoredWeightUnit): LiftUnit {
  return unit === 'kg' ? 'kg' : 'lb';
}

/** A lifting unit as a set stores it. */
export function storedUnitOf(unit: LiftUnit): 'lbs' | 'kg' {
  return unit === 'kg' ? 'kg' : 'lbs';
}

/** The word on screen: "lbs" / "kg". */
export function unitWord(unit: LiftUnit): 'lbs' | 'kg' {
  return unit === 'kg' ? 'kg' : 'lbs';
}

/** The reader's choice when there is one, otherwise the fallback (what the lifts were logged in). */
export function resolveLiftUnit(chosen: unknown, fallback: LiftUnit): LiftUnit {
  return sanitizeLiftUnit(chosen) ?? fallback;
}

/** A weight in one unit as the number in another. Not rounded. */
export function convertWeight(weight: number, from: LiftUnit, to: LiftUnit): number {
  if (from === to) return weight;
  return to === 'kg' ? weight / LBS_PER_KG : weight * LBS_PER_KG;
}

/** A number as it is written: at most one decimal, a trailing ".0" dropped. */
function oneDecimal(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

/**
 * A set's weight as the number on screen. In its own unit it is exactly what
 * was typed; converted, it is rounded to one decimal (100 kg is 220.5, 225 lbs
 * is 102.1). `to` left out = its own unit.
 */
export function shownWeight(weight: number, stored: StoredWeightUnit, to?: LiftUnit | null): string {
  const from = liftUnitOfStored(stored);
  if (!to || to === from) return `${weight}`;
  return oneDecimal(convertWeight(weight, from, to));
}

/** The unit a set's weight is shown in: the reader's, else its own. */
export function shownUnit(stored: StoredWeightUnit, to?: LiftUnit | null): LiftUnit {
  return to ?? liftUnitOfStored(stored);
}

/** A total in pounds as a whole number in the unit, with thousands separators: "12,450". */
export function shownVolume(lbs: number, to: LiftUnit = 'lb'): string {
  return Math.round(convertWeight(lbs, 'lb', to)).toLocaleString('en-US');
}

/**
 * Text that was written with a unit inside it, in the reader's unit:
 * "Bench Press 185 lbs × 5" → "Bench Press 83.9 kg × 5". For the lines a post
 * saved when it was shared (`stats_data.top_line`, `pb_line`) and the lines a
 * server route wrote: they are not rewritten in the database, they are read
 * through this. Only a number followed by "lbs" / "lb" / "kg" as a whole word
 * is touched; text already in the unit, and text with no unit, comes back as is.
 */
export function reunitText(text: string, to?: LiftUnit | null): string {
  if (!to || !text) return text;
  return text.replace(/(\d[\d,]*(?:\.\d+)?)\s(lbs|lb|kg)\b/g, (whole, num: string, word: string) => {
    const from: LiftUnit = word === 'kg' ? 'kg' : 'lb';
    if (from === to) return whole;
    const value = Number(num.replace(/,/g, ''));
    if (!Number.isFinite(value)) return whole;
    const converted = convertWeight(value, from, to);
    // A number written with separators or past a thousand is a total: whole, with separators.
    const shown = num.includes(',') || value >= 1000 ? Math.round(converted).toLocaleString('en-US') : oneDecimal(converted);
    return `${shown} ${unitWord(to)}`;
  });
}

/**
 * A set that is about to be put in front of the athlete (a routine's planned
 * set at the start of a workout) in their lifting unit: a weight saved in the
 * other unit becomes the nearest weight they can load (`step`), and a weight
 * already in the unit, or no weight, is left exactly as it is.
 */
export function setInUnit<T extends { weight: number | null; weightUnit: 'lbs' | 'kg' | null; suggestedWeight?: number | null }>(set: T, to: LiftUnit, step: number): T {
  if (set.weight === null || !(set.weight > 0)) return set;
  const from = liftUnitOfStored(set.weightUnit);
  if (from === to) return set;
  const load = (w: number) => {
    const exact = convertWeight(w, from, to);
    return step > 0 ? Math.round(Math.round(exact / step) * step * 100) / 100 : Math.round(exact * 10) / 10;
  };
  return {
    ...set,
    weight: load(set.weight),
    weightUnit: storedUnitOf(to),
    ...(typeof set.suggestedWeight === 'number' ? { suggestedWeight: load(set.suggestedWeight) } : {}),
  };
}

/** The smallest change the athlete can load when they have not said: 5 lb / 2.5 kg. */
export function defaultStepFor(unit: LiftUnit): number {
  return unit === 'kg' ? 2.5 : 5;
}

/**
 * The step a suggestion for ONE set is rounded to (Dec 11 2026). The athlete's
 * weight step ("Smallest weight change") is a number of their LIFTING unit:
 * a set in that unit moves by it, a set in the other unit moves by that
 * unit's default (a 10 lb step must not move a kg set by 10 kg). No step
 * chosen is the default of the set's unit. No lifting unit chosen: the number
 * is taken in the set's own unit, which is what the settings say then
 * ("5 lb / 5 kg").
 */
export function stepForSet(step: number | null, liftUnit: LiftUnit | null, setUnit: StoredWeightUnit): number {
  const unit = liftUnitOfStored(setUnit);
  if (step === null || !(step > 0)) return defaultStepFor(unit);
  if (liftUnit && liftUnit !== unit) return defaultStepFor(unit);
  return step;
}

/**
 * The weight step when the lifting unit changes: the nearest of the steps on
 * offer in the new unit (5 lb is 2.27 kg, so 2.5 kg), never the same number
 * read in another unit.
 */
export function stepInNewUnit(step: number, from: LiftUnit, to: LiftUnit, offered: readonly number[]): number {
  if (from === to || offered.length === 0) return step;
  const exact = convertWeight(step, from, to);
  return offered.reduce((best, s) => (Math.abs(s - exact) < Math.abs(best - exact) ? s : best), offered[0]);
}
