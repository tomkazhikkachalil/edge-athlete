/**
 * An athlete's reps-left settings (the gym redesign, Task D; table
 * `training_settings`, migration 336). The shape the API returns and the rule
 * for what a PATCH may change. Pure, zero imports.
 *
 * Suggestions are ON only after a passed calibration. A supervised child
 * profile has none, and no calibration test, UNLESS a guardian allows them
 * (Tom, Dec 10 2026; `guardian_allows`, migration 338): one switch in the
 * family console's Controls, off by default. With it on the athlete is treated
 * as any adult is — they still calibrate, and switch suggestions themselves.
 * A guardian who takes it back turns everything off at once: the read answers
 * off whatever the row holds.
 */

export interface TrainingSettings {
  suggestionsEnabled: boolean;
  calibrated: boolean;
  /** The last calibration's error in reps; null = never tried. */
  calibrationError: number | null;
  /** The workout the last calibration was tried in: one attempt per session. */
  calibrationSession: string | null;
  /** The smallest weight change the athlete can load; null = 5 lb / 2.5 kg. */
  weightStep: number | null;
  /** A guardian manages this profile AND has not allowed suggestions: suggestions and calibration are off. */
  supervised: boolean;
  /** 345: the lift charts on Progress also draw body weight as a dashed line. */
  weightOnCharts: boolean;
}

export const DEFAULT_TRAINING_SETTINGS: TrainingSettings = { suggestionsEnabled: false, calibrated: false, calibrationError: null, calibrationSession: null, weightStep: null, supervised: false, weightOnCharts: false };

export interface TrainingSettingsRow {
  suggestions_enabled?: boolean | null;
  rir_calibrated?: boolean | null;
  rir_calibration_error?: number | null;
  rir_calibration_session?: string | null;
  weight_step?: number | string | null;
  /** 338: a guardian allows suggestions for this supervised profile. Only `true` allows. */
  guardian_allows?: boolean | null;
  /** 345: body weight on the lift charts. Only `true` is on. */
  weight_on_charts?: boolean | null;
}

/** The guardian's switch as stored: only a saved `true` allows. */
export function guardianAllows(row: TrainingSettingsRow | null | undefined): boolean {
  return row?.guardian_allows === true;
}

/** `supervisedProfile`: profiles.supervision_state is 'supervised'. */
export function settingsOfRow(row: TrainingSettingsRow | null | undefined, supervisedProfile: boolean): TrainingSettings {
  const step = row?.weight_step === null || row?.weight_step === undefined ? null : Number(row.weight_step);
  const supervised = supervisedProfile && !guardianAllows(row);
  return {
    // A supervised profile whose guardian has not allowed it reads as off whatever the row says.
    suggestionsEnabled: !supervised && row?.suggestions_enabled === true && row?.rir_calibrated === true,
    calibrated: row?.rir_calibrated === true,
    calibrationError: typeof row?.rir_calibration_error === 'number' ? row.rir_calibration_error : null,
    calibrationSession: row?.rir_calibration_session ?? null,
    weightStep: step !== null && Number.isFinite(step) && step > 0 ? step : null,
    supervised,
    weightOnCharts: row?.weight_on_charts === true,
  };
}

/** The steps offered in settings. */
export const WEIGHT_STEPS = [1, 2.5, 5, 10] as const;

export type SettingsPatch = { suggestionsEnabled?: boolean; weightStep?: number | null; weightOnCharts?: boolean };

/** What a PATCH body asks for, checked. */
export function validateSettingsPatch(raw: unknown): { ok: true; patch: SettingsPatch } | { ok: false; error: string } {
  if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Invalid settings' };
  const b = raw as Record<string, unknown>;
  const patch: SettingsPatch = {};
  if (b.suggestionsEnabled !== undefined) {
    if (typeof b.suggestionsEnabled !== 'boolean') return { ok: false, error: 'suggestionsEnabled must be true or false' };
    patch.suggestionsEnabled = b.suggestionsEnabled;
  }
  if (b.weightStep !== undefined) {
    if (b.weightStep !== null && !(typeof b.weightStep === 'number' && Number.isFinite(b.weightStep) && b.weightStep > 0 && b.weightStep <= 100)) return { ok: false, error: 'The weight step must be above 0 and at most 100' };
    patch.weightStep = b.weightStep as number | null;
  }
  if (b.weightOnCharts !== undefined) {
    if (typeof b.weightOnCharts !== 'boolean') return { ok: false, error: 'weightOnCharts must be true or false' };
    patch.weightOnCharts = b.weightOnCharts;
  }
  if (patch.suggestionsEnabled === undefined && patch.weightStep === undefined && patch.weightOnCharts === undefined) return { ok: false, error: 'Nothing to change' };
  return { ok: true, patch };
}

/** Why suggestions cannot be turned on, or null when they can. */
export function cannotEnable(current: TrainingSettings): 'supervised' | 'uncalibrated' | null {
  if (current.supervised) return 'supervised';
  if (!current.calibrated) return 'uncalibrated';
  return null;
}

export const CANNOT_ENABLE_TEXT: Record<'supervised' | 'uncalibrated', string> = {
  supervised: 'Weight suggestions are off. A guardian can allow them in Controls.',
  uncalibrated: 'Calibrate first: in a live workout, open a lift’s menu and choose Calibrate.',
};

/** The guardian's switch in the family safety feed (`safety_settings_audit.field`, 338); its values are 'on' | 'off'. */
export const WEIGHT_SUGGESTIONS_AUDIT_FIELD = 'weight_suggestions';
