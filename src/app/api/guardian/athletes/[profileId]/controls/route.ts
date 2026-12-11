import { NextRequest, NextResponse } from 'next/server';
import { enforceRateLimit } from '@/lib/rate-limit';
import * as Sentry from '@/lib/observability/sentry-server';
import { getSupabaseAdmin, requireProfileRole } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { isUuid } from '@/lib/uuid';
import { reportRouteError } from '@/lib/observability/report';
import {
  CONTROL_ROWS,
  PRESETS,
  ageInYears,
  isControlLevel,
  isControlPreset,
  levelAllowed,
  suggestedPreset,
  type ControlLevel,
  type ControlRow,
} from '@/lib/family/controls';
import type { ControlsState } from '@/lib/family/controls-server';

// Family console Controls (323, docs/specs/family-console.md Phase 2): how
// involved the guardians are in an athlete's posts, comments, chats and
// notifications.
//
// GET   any seat on the athlete (a view-only seat reads, never writes).
// PATCH a full guardian only ('manage_privacy'), and only in a build with
//       the redesign on: with it off nobody can save Controls, so every
//       athlete stays on the defaults, which are today's behaviour. The
//       gates that FOLLOW a saved level are not flag-gated (features.ts
//       doctrine: a flag never gates a safety behaviour).

const NO_STORE = { 'Cache-Control': 'private, no-store' };

function available(): boolean {
  return FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
}

async function payload(profileId: string, state: ControlsState, visibilityHeld = false) {
  const admin = getSupabaseAdmin();
  // The weight suggestions switch (338) lives with the athlete's training settings, read through their one reader.
  const { readGuardianAllows } = await import('@/lib/workouts/training-settings-server');
  const weightSuggestions = await readGuardianAllows(admin, profileId);
  // The age switch (339): whether visitors see this athlete's age, read through its one reader.
  const { readGuardianShowsAge } = await import('@/lib/profiles/age-server');
  const showAge = await readGuardianShowsAge(admin, profileId);
  let updatedByName: string | null = null;
  if (state.updatedBy) {
    const { data } = await admin.from('profiles').select('first_name, display_name, full_name').eq('id', state.updatedBy).maybeSingle();
    updatedByName = data?.first_name || data?.display_name || data?.full_name || null;
  }
  return {
    controls: state.controls,
    preset: state.preset,
    suggested: suggestedPreset(ageInYears(state.dob, new Date())),
    // The age as a number, for the panel's words: a page no longer has the birth date to work it out from (341).
    age: ageInYears(state.dob, new Date()),
    saved: state.saved,
    weightSuggestions,
    showAge,
    updatedAt: state.updatedAt,
    updatedByName,
    visibility: state.visibility,
    messagingPermission: state.messagingPermission,
    visibilityHeld,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ profileId: string }> }
) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    await requireProfileRole(request, profileId, 'read');
    const { readControlsState } = await import('@/lib/family/controls-server');
    const state = await readControlsState(getSupabaseAdmin(), profileId);
    if (!state || !state.supervised) {
      return NextResponse.json({ error: 'Only supervised athlete profiles have Controls.' }, { status: 409, headers: NO_STORE });
    }
    return NextResponse.json(await payload(profileId, state), { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] controls read error:', error);
    Sentry.captureException(error, { tags: { area: 'guardian-controls' } });
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ profileId: string }> }
) {
  try {
    const { profileId } = await params;
    if (!available() || !isUuid(profileId)) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const { user: actor } = await requireProfileRole(request, profileId, 'manage_privacy');
    const limited = await enforceRateLimit(request, 'family-settings', { userId: actor.id });
    if (limited) return limited;

    const body = (await request.json().catch(() => ({}))) as { rows?: unknown; preset?: unknown; weightSuggestions?: unknown; showAge?: unknown };

    // The age switch (339, Tom Dec 10 2026): whether visitors see this athlete's age (the number, never the birth
    // date). Its own change, like the weight suggestions switch below: never mixed with levels, a preset or the other
    // switch, left alone by the quick sets, and outside "both must agree" (which is about the five rows).
    if (body.showAge !== undefined) {
      if (typeof body.showAge !== 'boolean' || body.rows !== undefined || body.preset !== undefined || body.weightSuggestions !== undefined) {
        return NextResponse.json({ error: 'Invalid age change' }, { status: 400 });
      }
      const admin = getSupabaseAdmin();
      const { readControlsState } = await import('@/lib/family/controls-server');
      const state = await readControlsState(admin, profileId);
      if (!state || !state.supervised) {
        return NextResponse.json({ error: 'Only supervised athlete profiles can be managed here. Transferred accounts belong to their owner.' }, { status: 409 });
      }
      if (await (await import('@/lib/family/safety-server')).isLocked(admin, profileId)) {
        return NextResponse.json({ error: 'This account is locked. Unlock it to change Controls.', code: 'account_locked' }, { status: 409, headers: NO_STORE });
      }
      const { setGuardianShowsAge } = await import('@/lib/profiles/age-server');
      if ((await setGuardianShowsAge(admin, actor.id, profileId, body.showAge)) === null) {
        return NextResponse.json({ error: 'Could not save the change. Please try again.' }, { status: 500 });
      }
      return NextResponse.json({ ok: true, ...(await payload(profileId, state)) }, { headers: NO_STORE });
    }

    // The weight suggestions switch (338, Tom Dec 10 2026): its own change, never mixed with levels or a preset. It is
    // not a level, so the quick sets leave it alone and "both must agree" (which is about the five rows) does not apply.
    if (body.weightSuggestions !== undefined) {
      if (typeof body.weightSuggestions !== 'boolean' || body.rows !== undefined || body.preset !== undefined) {
        return NextResponse.json({ error: 'Invalid weight suggestions change' }, { status: 400 });
      }
      const admin = getSupabaseAdmin();
      const { readControlsState } = await import('@/lib/family/controls-server');
      const state = await readControlsState(admin, profileId);
      if (!state || !state.supervised) {
        return NextResponse.json({ error: 'Only supervised athlete profiles can be managed here. Transferred accounts belong to their owner.' }, { status: 409 });
      }
      if (await (await import('@/lib/family/safety-server')).isLocked(admin, profileId)) {
        return NextResponse.json({ error: 'This account is locked. Unlock it to change Controls.', code: 'account_locked' }, { status: 409, headers: NO_STORE });
      }
      const { setGuardianAllows } = await import('@/lib/workouts/training-settings-server');
      if ((await setGuardianAllows(admin, actor.id, profileId, body.weightSuggestions)) === null) {
        return NextResponse.json({ error: 'Could not save the change. Please try again.' }, { status: 500 });
      }
      return NextResponse.json({ ok: true, ...(await payload(profileId, state)) }, { headers: NO_STORE });
    }

    const rows: Partial<Record<ControlRow, ControlLevel>> = {};
    if (body.rows !== undefined) {
      if (!body.rows || typeof body.rows !== 'object' || Array.isArray(body.rows)) {
        return NextResponse.json({ error: 'Invalid rows' }, { status: 400 });
      }
      for (const [key, value] of Object.entries(body.rows as Record<string, unknown>)) {
        const row = CONTROL_ROWS.find(r => r === key);
        if (!row || !isControlLevel(value) || !levelAllowed(row, value)) {
          return NextResponse.json({ error: 'Invalid control level' }, { status: 400 });
        }
        rows[row] = value;
      }
    }
    if (body.preset !== undefined && !isControlPreset(body.preset)) {
      return NextResponse.json({ error: 'Invalid preset' }, { status: 400 });
    }
    const preset = isControlPreset(body.preset) ? body.preset : undefined;
    if (!preset && Object.keys(rows).length === 0) {
      return NextResponse.json({ error: 'Nothing to update' }, { status: 400 });
    }
    // Lock now (328): a lock holds the settings it will put back. Controls
    // wait until the account is unlocked.
    if (await (await import('@/lib/family/safety-server')).isLocked(getSupabaseAdmin(), profileId)) {
      return NextResponse.json({ error: 'This account is locked. Unlock it to change Controls.', code: 'account_locked' }, { status: 409, headers: NO_STORE });
    }

    const { applyControls, readControlsState } = await import('@/lib/family/controls-server');
    // Co-managers (327): with "both must agree" on and a second guardian,
    // a change that loosens any row waits for the other guardian. Nothing
    // is saved now, tightening included: the change is one decision.
    {
      const admin = getSupabaseAdmin();
      const { readLoosenNeedsBoth, guardianCount, requestAgreement } = await import('@/lib/family/managers-server');
      if (await readLoosenNeedsBoth(admin, profileId)) {
        const before = await readControlsState(admin, profileId);
        if (before?.supervised) {
          const { loosenedRows, needsAgreement } = await import('@/lib/family/managers');
          const next = { ...before.controls, ...(preset ? PRESETS[preset].controls : {}), ...rows };
          const loosened = loosenedRows(before.controls, next);
          if (needsAgreement({ switchOn: true, guardianCount: await guardianCount(admin, profileId), loosened: loosened.length })) {
            const agreement = await requestAgreement(admin, actor.id, profileId, { rows, preset }, loosened);
            if (!agreement) {
              return NextResponse.json({ error: 'Could not send the request. Please try again.' }, { status: 500 });
            }
            return NextResponse.json({ ok: true, waiting: true, agreementId: agreement.id, loosened, ...(await payload(profileId, before, false)) }, { headers: NO_STORE });
          }
        }
      }
    }
    const result = await applyControls(getSupabaseAdmin(), actor.id, profileId, { rows, preset });
    if (!result.ok) {
      if (result.reason === 'not_supervised') {
        return NextResponse.json({
          error: 'Only supervised athlete profiles can be managed here. Transferred accounts belong to their owner.',
        }, { status: 409 });
      }
      if (result.reason === 'invalid') {
        return NextResponse.json({ error: 'Invalid control level' }, { status: 400 });
      }
      return NextResponse.json({ error: 'Could not save the change. Please try again.' }, { status: 500 });
    }
    return NextResponse.json({ ok: true, ...(await payload(profileId, result.state, result.visibilityHeld)) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] controls patch error:', error);
    Sentry.captureException(error, { tags: { area: 'guardian-controls' } });
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
