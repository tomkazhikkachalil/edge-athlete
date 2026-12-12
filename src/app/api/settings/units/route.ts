import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getSupabaseAdmin, requireAuth } from '@/lib/auth-server';
import { enforceRateLimit } from '@/lib/rate-limit';
import { parseBody } from '@/lib/validation';
import { readLiftUnit, writeLiftUnit, writeUnitSystem } from '@/lib/activities/unit-prefs-server';
import { readTrainingSettings, writeTrainingSettings } from '@/lib/workouts/training-settings-server';
import { WEIGHT_STEPS } from '@/lib/workouts/training-settings';
import { stepInNewUnit } from '@/lib/workouts/weight-unit';
import { reportRouteError } from '@/lib/observability/report';

/**
 * PATCH /api/settings/units — save the caller's OWN unit system
 * (profiles.unit_system, 293): metric (°C, km, kg) or imperial (°F, mi, lb)
 * for everything measured, so the choice follows the person across devices.
 *   { system: 'metric' | 'imperial' } → { system }
 *
 * Always `.eq('id', user.id)` — the choice belongs to the ACCOUNT, never to a
 * guardian-managed activeProfile, so no targetProfileId is accepted. The
 * client reads it back off useAuth().profile and mirrors it into the device
 * cache (useUnitSystem); no GET here.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;
// One of the two per call: the unit system, or (340) the lifting unit — lb or kg for every lifted weight shown in
// Training, its own choice because many athletes run in km and lift in lb.
//   { liftUnit: 'lb' | 'kg' } → { liftUnit, weightStep? }   (weightStep: the step as moved to the new unit, when it was)
const Body = z.union([
  z.object({ system: z.enum(['metric', 'imperial']) }).strict(),
  z.object({ liftUnit: z.enum(['lb', 'kg']) }).strict(),
]);

export async function PATCH(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const limited = await enforceRateLimit(request, 'units', { userId: user.id });
    if (limited) return limited;
    const parsed = await parseBody(request, Body);
    if (!parsed.success) return parsed.response;
    if ('liftUnit' in parsed.data) {
      const admin = getSupabaseAdmin();
      const next = parsed.data.liftUnit;
      const before = await readLiftUnit(admin, user.id);
      const saved = await writeLiftUnit(admin, user.id, next);
      if (!saved.ok) return NextResponse.json({ error: 'Could not save your units' }, { status: 500, headers: NO_STORE });
      // The weight step ("Smallest weight change") is a number of the lifting unit (Dec 11 2026). Changing the unit
      // moves it to the nearest step on offer in the new one (5 lb → 2.5 kg): the same number in another unit would be
      // a different step. A first choice (no unit before) keeps the number: it was already read in each set's unit.
      let weightStep: number | null | undefined;
      if (before && before !== next) {
        const current = (await readTrainingSettings(admin, user.id)).weightStep;
        if (current !== null) {
          const moved = stepInNewUnit(current, before, next, WEIGHT_STEPS);
          if (await writeTrainingSettings(admin, user.id, { weight_step: moved })) weightStep = moved;
          else reportRouteError('[PATCH /api/settings/units] weight step not moved', new Error(`${current} ${before} → ${next}`));
        }
      }
      return NextResponse.json({ liftUnit: next, ...(weightStep !== undefined ? { weightStep } : {}) }, { headers: NO_STORE });
    }
    const out = await writeUnitSystem(getSupabaseAdmin(), user.id, parsed.data.system);
    if (!out.ok) return NextResponse.json({ error: 'Could not save your units' }, { status: 500, headers: NO_STORE });
    return NextResponse.json({ system: parsed.data.system }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[PATCH /api/settings/units]', error);
    return NextResponse.json({ error: 'Could not save your units' }, { status: 500, headers: NO_STORE });
  }
}
