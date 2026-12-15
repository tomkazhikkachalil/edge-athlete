import { NextRequest, NextResponse } from 'next/server';
import { getServerAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { reportRouteError } from '@/lib/observability/report';
import { isUuid } from '@/lib/uuid';
import { calibrationResult } from '@/lib/workouts/rir';
import { CANNOT_ENABLE_TEXT, cannotEnable, validateSettingsPatch } from '@/lib/workouts/training-settings';
import { readTrainingSettings, writeTrainingSettings } from '@/lib/workouts/training-settings-server';

/**
 * /api/settings/training — the caller's OWN reps-left settings (the gym
 * redesign, Task D; `training_settings`, migration 336).
 *
 * GET   → { settings }
 * PATCH { suggestionsEnabled?, weightStep? } → { settings }
 *       Turning suggestions ON is refused (409) for a supervised profile and
 *       for an account that has not passed a calibration.
 * PATCH { calibration: { sessionId, set1Reps, rir, set2Reps } } → { settings, result }
 *       The SERVER scores the test (rir.ts `calibrationResult`): a pass sets
 *       calibrated and turns suggestions on; a fail stores the error. One
 *       attempt per workout; never for a supervised profile.
 *
 * Always the session's own profile (never a guardian-managed one). Viewer-
 * dependent → private, no-store.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' };

export async function GET(request: NextRequest) {
  try {
    const { user, error: authError } = await getServerAuth(request);
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    return NextResponse.json({ settings: await readTrainingSettings(getSupabaseAdmin(), user.id) }, { headers: NO_STORE });
  } catch (error) {
    reportRouteError('[settings/training] GET error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const { user, error: authError, limited } = await getServerAuth(request, { limit: 'settings-write' });
    if (authError || !user) return NextResponse.json({ error: 'Authentication required' }, { status: 401, headers: NO_STORE });
    if (limited) return limited;

    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body === null || typeof body !== 'object') return NextResponse.json({ error: 'Invalid settings' }, { status: 400, headers: NO_STORE });
    const admin = getSupabaseAdmin();
    const current = await readTrainingSettings(admin, user.id);

    if (body.calibration !== undefined) {
      const c = body.calibration as Record<string, unknown> | null;
      if (!c || typeof c !== 'object' || typeof c.sessionId !== 'string' || !isUuid(c.sessionId)) return NextResponse.json({ error: 'Invalid calibration' }, { status: 400, headers: NO_STORE });
      if (current.supervised) return NextResponse.json({ error: CANNOT_ENABLE_TEXT.supervised }, { status: 403, headers: NO_STORE });
      if (current.calibrationSession === c.sessionId) return NextResponse.json({ error: 'One calibration per workout. Try again next session.' }, { status: 409, headers: NO_STORE });
      const result = calibrationResult(Number(c.set1Reps), Number(c.rir), Number(c.set2Reps));
      if (!result) return NextResponse.json({ error: 'That pair of sets cannot calibrate: rate the first set 0 to 4, at 12 reps or fewer.' }, { status: 400, headers: NO_STORE });
      const { data: own } = await admin.from('workout_sessions').select('id').eq('id', c.sessionId).eq('profile_id', user.id).maybeSingle();
      if (!own) return NextResponse.json({ error: 'Workout not found' }, { status: 404, headers: NO_STORE });
      const ok = await writeTrainingSettings(admin, user.id, {
        rir_calibration_error: result.error,
        rir_calibration_session: c.sessionId,
        // A fail never takes away an earlier pass.
        ...(result.pass ? { rir_calibrated: true, suggestions_enabled: true } : {}),
      });
      if (!ok) return NextResponse.json({ error: 'The calibration was not saved. Try again.' }, { status: 500, headers: NO_STORE });
      return NextResponse.json({ settings: await readTrainingSettings(admin, user.id), result }, { headers: NO_STORE });
    }

    const validated = validateSettingsPatch(body);
    if (!validated.ok) return NextResponse.json({ error: validated.error }, { status: 400, headers: NO_STORE });
    if (validated.patch.suggestionsEnabled === true) {
      const why = cannotEnable(current);
      if (why) return NextResponse.json({ error: CANNOT_ENABLE_TEXT[why], reason: why }, { status: 409, headers: NO_STORE });
    }
    const ok = await writeTrainingSettings(admin, user.id, {
      ...(validated.patch.suggestionsEnabled !== undefined ? { suggestions_enabled: validated.patch.suggestionsEnabled } : {}),
      ...(validated.patch.weightStep !== undefined ? { weight_step: validated.patch.weightStep } : {}),
      ...(validated.patch.weightOnCharts !== undefined ? { weight_on_charts: validated.patch.weightOnCharts } : {}),
    });
    if (!ok) return NextResponse.json({ error: 'Failed to save settings' }, { status: 500, headers: NO_STORE });
    return NextResponse.json({ settings: await readTrainingSettings(admin, user.id) }, { headers: NO_STORE });
  } catch (error) {
    reportRouteError('[settings/training] PATCH error:', error);
    return NextResponse.json({ error: 'Failed to save settings' }, { status: 500, headers: NO_STORE });
  }
}
