import { NextRequest, NextResponse } from 'next/server';
import * as Sentry from '@/lib/observability/sentry-server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { FEATURE_FLAGS } from '@/lib/features';
import { validateHandleFormat } from '@/lib/handle-validation';
import { isValidDateString, isNotFutureDate } from '@/lib/date-validation';
import {
  makeSyntheticEmail,
  getMinorThreshold,
  jurisdictionFromHeaders,
} from '@/lib/config/minors-config';
import { randomUUID } from 'crypto';
import { shadowPassword } from '@/lib/auth/shadow-password';
import { validateSupervisedHandle } from '@/lib/supervised-credentials';
import { buildAthleteSummaries } from '@/lib/guardian-rollup';
import { ACTIVE_TRANSFER_STATES } from '@/lib/transfers';
import { enforceRateLimit } from '@/lib/rate-limit';
import { reportRouteError } from '@/lib/observability/report';
import { withRosterBirthFields } from '@/lib/family/roster-age';

// ── /api/guardian/athletes ────────────────────────────────────────────────────
// Step B: a guardian creates (and lists) managed athlete profiles.
//
// DECISION (guardian-profiles spec): the child has NO email — the form never
// asks for one. The shadow auth user carries a synthetic never-routable
// address (<profileId>@minors.invalid) and an unknown random password; the
// child gets no login surface until the guardian issues username credentials
// (Phase 4). The parent↔child relationship lives EXCLUSIVELY on
// profile_access (guardian rows) — the child row holds no parent pointer.

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES) {
      return NextResponse.json({ athletes: [] });
    }
    const admin = getSupabaseAdmin();
    // Wave 8: viewers (view-only seats) read the roster too; readOnly tells
    // the hub to render without any action affordances. Writes everywhere
    // stay guardian-gated, so listing here never over-grants.
    const { data, error } = await admin
      .from('profile_access')
      .select('role, granted_at, profiles!profile_access_profile_id_fkey(id, first_name, last_name, display_name, handle, avatar_url, dob, jurisdiction, sport, supervision_state, visibility, messaging_permission, comment_moderation, deletion_requested_at)')
      .eq('user_id', user.id)
      .in('role', ['guardian', 'viewer'])
      .order('granted_at', { ascending: true })
      .order('profile_id', { ascending: true });
    if (error) throw error;

    const readOnly = !(data ?? []).some(r => r.role === 'guardian');
    const athletes = (data ?? []).map(r => r.profiles as unknown as { id: string; dob?: string | null });
    // The seat on each row decides what leaves about the birth date
    // (rosterBirthFields): the date itself for a full guardian only.
    const seatRole = new Map((data ?? []).map(r => [(r.profiles as unknown as { id: string }).id, r.role as string]));
    const today = new Date();
    const ids = athletes.map(a => a.id);

    // Console rollup: six batched IN-queries — constant query count however
    // many athletes a guardian manages (the transfers page used to fan out
    // one /api/transfers call per athlete instead).
    if (ids.length === 0) {
      return NextResponse.json({ athletes: [], readOnly });
    }
    const [consentQ, supervisedQ, pendingQ, transferQ, pendingCommentQ, followReqQ] = await Promise.all([
      admin
        .from('consent_records')
        .select('profile_id, action, policy_version')
        .in('profile_id', ids)
        .order('created_at', { ascending: false }),
      admin
        .from('profile_access')
        .select('user_id, profile_id')
        .in('profile_id', ids)
        .eq('role', 'supervised'),
      admin
        .from('posts')
        .select('profile_id')
        .in('profile_id', ids)
        .eq('status', 'pending_approval'),
      admin
        .from('profile_transfers')
        .select('profile_id, state')
        .in('profile_id', ids)
        .in('state', [...ACTIVE_TRANSFER_STATES]),
      admin
        .from('post_comments')
        .select('profile_id')
        .in('profile_id', ids)
        .eq('status', 'pending_approval'),
      admin
        .from('follows')
        .select('following_id')
        .in('following_id', ids)
        .eq('status', 'pending'),
    ]);
    const summaries = buildAthleteSummaries(
      ids,
      consentQ.data ?? [],
      supervisedQ.data ?? [],
      pendingQ.data ?? [],
      transferQ.data ?? [],
      pendingCommentQ.data ?? [],
      followReqQ.data ?? []
    );

    // Household policy (Wave 4): one constant query — the roster already
    // carries the three safety fields, so deviations are a pure comparison.
    const { parseHouseholdPolicy, deviationFields } = await import('@/lib/household-policy');
    const { data: guardianRow } = await admin
      .from('profiles')
      .select('household_policy')
      .eq('id', user.id)
      .maybeSingle();
    const policy = parseHouseholdPolicy(guardianRow?.household_policy);

    // Payoff line (Wave 5): the cheapest per-sport season snapshot — ONE
    // query per athlete via buildSportStatsCard, each failure degrading to
    // null (the roster must never break on a stats hiccup). Deliberately
    // NEVER buildSportSkillCards or the handicap computation here — those
    // are multi-query surfaces with their own cached routes.
    const { buildSportStatsCard } = await import('@/lib/sports/server');
    const { resolveSportKey } = await import('@/lib/sports/resolve-sport-key');
    const statsCards = await Promise.all(
      athletes.map(a =>
        buildSportStatsCard(
          resolveSportKey((a as unknown as { sport: string | null }).sport),
          a.id,
          admin,
          { includePrivate: true } // a guardian sees what the athlete sees
        ).catch(() => null)
      )
    );

    // Departed accounts (Sep 24 2026): the consent version each guardian
    // SIGNED decides what withdrawal keeps (v2 erases everything; v3 keeps
    // results with other players under "Athlete") — the page says which.
    const signedVersion = new Map<string, string>();
    for (const r of (consentQ.data ?? []) as Array<{ profile_id: string; action: string; policy_version: string | null }>) {
      if (r.action === 'granted' && r.policy_version && !signedVersion.has(r.profile_id)) signedVersion.set(r.profile_id, r.policy_version);
    }

    // Family console Controls (323): the preset name each plate shows.
    // Informational: a failed read leaves it out, never fails the roster.
    const controlsPreset = new Map<string, string | null>();
    try {
      const { data: controlRows } = await admin
        .from('athlete_controls')
        .select('profile_id, posts, comments, chats_kids, chats_adults, notifications')
        .in('profile_id', ids);
      const { presetOf, resolveControls } = await import('@/lib/family/controls');
      const savedById = new Map((controlRows ?? []).map(r => [r.profile_id as string, r]));
      for (const a of athletes) {
        const row = a as unknown as { id: string; comment_moderation: string | null; visibility: string | null; messaging_permission: string | null };
        controlsPreset.set(row.id, presetOf(resolveControls(savedById.get(row.id) ?? null, row.comment_moderation), row.visibility, row.messaging_permission));
      }
    } catch (e) {
      console.error('[GUARDIAN] controls preset read failed:', e);
    }

    // Co-managers (327): what the caller is for each athlete (redesign
    // only; a failed read leaves it out, never fails the roster).
    const myAccess = new Map<string, { role: string; abilities: string[]; label: string | null; alerts: string }>();
    if (FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2) {
      try {
        const { data: mine } = await admin
          .from('profile_access')
          .select('profile_id, role, can_schedule, can_approvals, can_chats, label, alerts')
          .eq('user_id', user.id)
          .in('profile_id', ids);
        const { abilitiesOf } = await import('@/lib/family/managers');
        for (const r of mine ?? []) {
          myAccess.set(r.profile_id as string, { role: r.role as string, abilities: abilitiesOf(r), label: (r.label as string | null) ?? null, alerts: (r.alerts as string) ?? 'all' });
        }
      } catch (e) {
        console.error('[GUARDIAN] my access read failed:', e);
      }
    }

    return NextResponse.json({
      policy,
      readOnly,
      athletes: athletes.map((a, i) => ({
        ...withRosterBirthFields(a, seatRole.get(a.id), today),
        ...(myAccess.has(a.id) ? { myAccess: myAccess.get(a.id) } : {}),
        ...summaries[a.id],
        ...(controlsPreset.has(a.id) ? { controlsPreset: controlsPreset.get(a.id) ?? 'custom' } : {}),
        consentVersion: signedVersion.get(a.id) ?? null,
        statsCard: statsCards[i],
        deviations: deviationFields(
          a as unknown as Parameters<typeof deviationFields>[0],
          policy
        ),
      })),
    });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] list athletes error:', error);
    return NextResponse.json({ error: 'Could not load athletes' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const limited = await enforceRateLimit(request, 'guardian-athlete-create', { userId: user.id });
    if (limited) return limited;

    const body = await request.json().catch(() => ({}));
    const first_name = typeof body.first_name === 'string' ? body.first_name.trim() : '';
    const last_name = typeof body.last_name === 'string' ? body.last_name.trim() : '';
    const dob = typeof body.dob === 'string' ? body.dob : '';
    const handle = typeof body.handle === 'string' ? body.handle.toLowerCase().trim() : '';
    const sport = typeof body.sport === 'string' ? body.sport.trim() : null;

    if (!first_name) {
      return NextResponse.json({ error: "Please enter your athlete's first name." }, { status: 400 });
    }
    if (!dob || !isValidDateString(dob) || !isNotFutureDate(dob)) {
      return NextResponse.json({ error: 'Please enter a valid date of birth.' }, { status: 400 });
    }
    const formatResult = validateHandleFormat(handle);
    if (!formatResult.isValid) {
      return NextResponse.json({ error: formatResult.error || 'Invalid handle format.' }, { status: 400 });
    }
    // Minor-safety: usernames must not leak identity (full name, name +
    // birth-year). The handle IS the child's future login username.
    const pii = validateSupervisedHandle(
      handle, first_name, last_name, new Date(dob).getUTCFullYear()
    );
    if (!pii.ok) {
      return NextResponse.json({ error: pii.reason }, { status: 400 });
    }

    const admin = getSupabaseAdmin();

    // Server-side availability re-check (race guard).
    const { data: availabilityRows } = await admin.rpc('check_handle_availability', {
      input_handle: handle,
      current_profile_id: null,
    });
    if (!availabilityRows?.[0]?.available) {
      return NextResponse.json(
        { error: availabilityRows?.[0]?.reason || 'This handle is not available.' },
        { status: 409 }
      );
    }

    // Shadow auth identity: synthetic email, unknown random password —
    // unloginable by construction until Phase-4 credential issuance. ONE
    // Auth call (Nov 7 2026): the id is minted here, so the synthetic
    // address is keyed to it from the start — no re-key round trip.
    const childId = randomUUID();
    const syntheticEmail = makeSyntheticEmail(childId);
    const { data: created, error: createError } = await admin.auth.admin.createUser({
      id: childId,
      email: syntheticEmail,
      password: shadowPassword(),
      email_confirm: true,
    });
    if (createError || !created?.user || created.user.id !== childId) {
      if (created?.user && created.user.id !== childId) await admin.auth.admin.deleteUser(created.user.id).catch(() => {});
      Sentry.captureException(new Error(`guardian: shadow user create failed: ${createError?.message ?? 'id not honoured'}`));
      return NextResponse.json({ error: 'Could not create the profile. Please try again.' }, { status: 500 });
    }

    const jurisdiction = jurisdictionFromHeaders(
      request.headers.get('x-vercel-ip-country'),
      request.headers.get('x-vercel-ip-country-region')
    );
    const fullName = [first_name, last_name].filter(Boolean).join(' ');

    // Household defaults (Wave 4, mig 132): a new athlete inherits the
    // creating guardian's policy — band-aware, since an athlete can be added
    // past the legal threshold. No policy = the original restrictive
    // literals. The pending-profile funnel converges on this POST, so
    // inheritance covers both paths.
    const { parseHouseholdPolicy, effectivePresets, ageBand, RESTRICTIVE_PRESETS } =
      await import('@/lib/household-policy');
    const { data: guardianRow } = await admin
      .from('profiles')
      .select('household_policy')
      .eq('id', user.id)
      .maybeSingle();
    const policy = parseHouseholdPolicy(guardianRow?.household_policy);
    const presets = policy
      ? effectivePresets(policy, ageBand(dob, jurisdiction, new Date().toISOString().slice(0, 10)))
      : RESTRICTIVE_PRESETS;

    const { data: profileId, error: rpcError } = await admin.rpc('create_managed_profile', {
      p_profile: {
        id: childId,
        email: syntheticEmail,
        first_name,
        last_name: last_name || null,
        full_name: fullName || null,
        display_name: fullName || first_name,
        handle,
        dob,
        birthday: dob,
        user_type: 'athlete',
        sport,
        // Minor-safety defaults — the guardian's household policy when one
        // exists (Wave 4), else the original restrictive literals. Visibility
        // is ALWAYS clamped private at creation: consent cannot exist before
        // the profile does, and an inherited 'public' would bypass the
        // consent gate the safety PATCH enforces.
        visibility: 'private',
        messaging_permission: presets.messaging_permission,
        // Explicit for the same reason as created_at below: the RPC's
        // jsonb_populate_record turns absent fields into explicit NULLs,
        // which bypass column defaults — and this column is NOT NULL (095).
        comment_moderation: presets.comment_moderation,
        supervision_state: 'supervised',
        // 223 added moderation_state NOT NULL DEFAULT 'active' — the row-type
        // insert (jsonb_populate_record) sends explicit NULLs, so the default
        // never applies (the 175/179/182/223 class, pinned by
        // src/lib/__tests__/profiles-not-null-insert.test.ts). Supplied here;
        // 225 also drops the NOT NULL.
        moderation_state: 'active',
        dob_locked: true,
        jurisdiction,
        minor_threshold_age: getMinorThreshold(jurisdiction),
        // jsonb_populate_record leaves absent fields NULL, and INSERT with
        // explicit NULLs bypasses column defaults — created_at/updated_at
        // are NOT NULL, so they must be supplied here.
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        handle_change_count: 0,
      },
      p_guardian: user.id,
    });

    if (rpcError) {
      // Roll back the shadow user so retries aren't blocked.
      await admin.auth.admin.deleteUser(childId).catch(() => {});
      Sentry.captureException(new Error(`guardian: create_managed_profile failed: ${rpcError.message}`), {
        extra: { guardianId: user.id },
      });
      const friendly = /handle/i.test(rpcError.message)
        ? 'This handle is already taken. Please choose a different one.'
        : 'Could not create the profile. Please try again.';
      return NextResponse.json({ error: friendly }, { status: 409 });
    }

    // Digest routing (Round 4): the child's notifications reach the GUARDIAN's
    // inbox via the daily digest, which drives off notification_preferences.
    // email_enabled is platform-wide opt-IN (default false) — here the
    // guardian is the recipient and creating the profile is the opt-in;
    // executeTransfer flips it back to false so the new adult owner starts
    // at the platform default. Best-effort.
    const { error: prefsError } = await admin
      .from('notification_preferences')
      .upsert(
        { user_id: profileId, email_enabled: true },
        { onConflict: 'user_id', ignoreDuplicates: true }
      );
    if (prefsError) {
      reportRouteError('[GUARDIAN] notification prefs seed failed:', prefsError);
    }

    // Creating an athlete IS a parent's onboarding (097 funnel): stamp the
    // guardian's own onboarded_at so routing stops offering them wizards.
    // Idempotent, best-effort.
    await admin
      .from('profiles')
      .update({ onboarded_at: new Date().toISOString() })
      .eq('id', user.id)
      .is('onboarded_at', null);

    // Athlete-initiated path: finalize the claimed pending request.
    const pendingProfileId =
      typeof body.pendingProfileId === 'string' ? body.pendingProfileId : null;
    if (pendingProfileId) {
      await admin
        .from('pending_profiles')
        .update({ state: 'approved', promoted_profile_id: profileId })
        .eq('id', pendingProfileId)
        .eq('state', 'consent_pending');
    }

    return NextResponse.json({ ok: true, profileId }, { status: 201 });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[GUARDIAN] create athlete error:', error);
    Sentry.captureException(error, { tags: { area: 'guardian-athletes' } });
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
