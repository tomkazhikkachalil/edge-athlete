/**
 * An athlete's reps-left settings (the gym redesign, Task D; table
 * `training_settings`, migration 336). The shape the API returns and the rule
 * for what a PATCH may change. Pure, zero imports.
 *
 * Suggestions are ON only after a passed calibration, and NEVER for a
 * supervised child profile (PRODUCT DECISION; a guardian setting is a
 * follow-up, not built).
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
  /** A guardian manages this profile: suggestions and calibration are off. */
  supervised: boolean;
}

export const DEFAULT_TRAINING_SETTINGS: TrainingSettings = { suggestionsEnabled: false, calibrated: false, calibrationError: null, calibrationSession: null, weightStep: null, supervised: false };

export interface TrainingSettingsRow {
  suggestions_enabled?: boolean | null;
  rir_calibrated?: boolean | null;
  rir_calibration_error?: number | null;
  rir_calibration_session?: string | null;
  weight_step?: number | string | null;
}

export function settingsOfRow(row: TrainingSettingsRow | null | undefined, supervised: boolean): TrainingSettings {
  const step = row?.weight_step === null || row?.weight_step === undefined ? null : Number(row.weight_step);
  return {
    // A supervised profile reads as off whatever the row says.
    suggestionsEnabled: !supervised && row?.suggestions_enabled === true && row?.rir_calibrated === true,
    calibrated: row?.rir_calibrated === true,
    calibrationError: typeof row?.rir_calibration_error === 'number' ? row.rir_calibration_error : null,
    calibrationSession: row?.rir_calibration_session ?? null,
    weightStep: step !== null && Number.isFinite(step) && step > 0 ? step : null,
    supervised,
  };
}

/** The steps offered in settings. */
export const WEIGHT_STEPS = [1, 2.5, 5, 10] as const;

export type SettingsPatch = { suggestionsEnabled?: boolean; weightStep?: number | null };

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
  if (patch.suggestionsEnabled === undefined && patch.weightStep === undefined) return { ok: false, error: 'Nothing to change' };
  return { ok: true, patch };
}

/** Why suggestions cannot be turned on, or null when they can. */
export function cannotEnable(current: TrainingSettings): 'supervised' | 'uncalibrated' | null {
  if (current.supervised) return 'supervised';
  if (!current.calibrated) return 'uncalibrated';
  return null;
}

export const CANNOT_ENABLE_TEXT: Record<'supervised' | 'uncalibrated', string> = {
  supervised: 'Weight suggestions are off for supervised profiles.',
  uncalibrated: 'Calibrate first: in a live workout, open a lift’s menu and choose Calibrate.',
};
