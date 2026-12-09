import { helperCapFor, inviteSenderStillGuardian } from '@/lib/family/managers';
import { helperSeatHolds } from '@/lib/family/managers-server';
import { NextRequest, NextResponse } from 'next/server';
import * as Sentry from '@/lib/observability/sentry-server';
import { requireAuth, getSupabaseAdmin } from '@/lib/auth-server';
import { GUARDIAN_PREDATES_REFUSAL, guardianAccountPredatesInvite, peekGuardianInvite, redeemGuardianInvite } from '@/lib/guardian-invites';
import { FEATURE_FLAGS } from '@/lib/features';
import { enforceRateLimit } from '@/lib/rate-limit';
import { reportRouteError } from '@/lib/observability/report';

// ── POST /api/invites/[token]/claim ───────────────────────────────────────────
// A logged-in guardian claims a guardian invite. Peek-then-typed-redeem:
// the branch is chosen WITHOUT consuming, every precondition is validated
// first, and each branch redeems with its own invite_type filter — so a
// failed precondition or a token of another kind (e.g. athlete_activation)
// is refused with the token intact, never burned.
//
// guardian_for_pending — athlete-initiated signup: consumes the token and
// returns the parked athlete's basics so Add-your-athlete can prefill.
// DECISION: the pending child_email is DISCARDED — the child has no email.
//
// guardian_additional — co-guardian / support takeover: grants the caller
// access to an existing supervised profile. The invite's grant_role
// (migration 138) decides which role: 'guardian' goes through the
// grant_guardian_access RPC (which writes its own audit row); 'viewer' —
// the view-only co-guardian (Wave 8) — is a direct service-role insert plus
// an explicit audit row, since 048's role vocabulary already carries viewer
// end-to-end (identity check, read-only RLS, `read`-only matrix row).
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    // fresh: created_at is an account field the token does not carry.
    const user = await requireAuth(request, { fresh: true });
    const limited = await enforceRateLimit(request, 'invite-claim', { userId: user.id });
    if (limited) return limited;

    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES) {
      return NextResponse.json({ error: 'Not available' }, { status: 404 });
    }
    const { token } = await params;
    const admin = getSupabaseAdmin();

    const peeked = await peekGuardianInvite(admin, token);
    if (!peeked) {
      return NextResponse.json(
        { error: 'This invite link is no longer valid. Ask your athlete to send a new request.' },
        { status: 410 }
      );
    }

    // Round 1 PR 1: a guardian invite is claimable only by an account older
    // than the invite — the self-approval path (the minor opens their own
    // link and mints a "parent") closes here, at the grant, before consent.
    if (!guardianAccountPredatesInvite(peeked.invite_type, user.created_at, peeked.created_at)) {
      return NextResponse.json({ error: GUARDIAN_PREDATES_REFUSAL, code: 'guardian_account_too_new' }, { status: 403 });
    }

    if (peeked.invite_type === 'guardian_additional' && peeked.profile_id) {
      const childId = peeked.profile_id;
      const { data: child } = await admin
        .from('profiles')
        .select('id, first_name, supervision_state')
        .eq('id', childId)
        .maybeSingle();
      if (!child || child.supervision_state !== 'supervised') {
        return NextResponse.json(
          { error: 'This invite is no longer valid — the athlete profile has changed.' },
          { status: 410 }
        );
      }
      if (user.id === childId) {
        return NextResponse.json(
          { error: 'This invite is for a guardian, not the athlete.' },
          { status: 403 }
        );
      }
      const grantRole = peeked.grant_role === 'viewer' ? 'viewer' : 'guardian';
      const { data: accessRows } = await admin
        .from('profile_access')
        .select('user_id, role')
        .eq('profile_id', childId)
        .in('role', ['guardian', 'viewer']);
      const rows = accessRows ?? [];
      // Any existing link blocks — role changes are not a claim's job.
      if (rows.some(g => g.user_id === user.id)) {
        return NextResponse.json(
          { error: 'You already have access to this athlete.' },
          { status: 409 }
        );
      }
      if (grantRole === 'guardian' && rows.filter(g => g.role === 'guardian').length >= 2) {
        return NextResponse.json(
          { error: 'This athlete already has two guardians.' },
          { status: 409 }
        );
      }
      // The invite is only good while the guardian who sent it still is one
      // (Dec 8 2026: a removed guardian's open link could still seat a helper).
      if (!inviteSenderStillGuardian(peeked.created_by, rows.filter(g => g.role === 'guardian').map(g => g.user_id as string))) {
        return NextResponse.json(
          { error: 'This invite is no longer valid. Ask a guardian of this athlete to send a new one.' },
          { status: 410 }
        );
      }
      // Viewer cap is route-layer by design — 048's cap trigger counts only
      // role='guardian' (deliberate, see migration 138).
      // Co-managers (327): four helpers with the redesign on; two as before.
      const helperCap = helperCapFor(FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2);
      if (grantRole === 'viewer' && rows.filter(g => g.role === 'viewer').length >= helperCap) {
        return NextResponse.json(
          { error: helperCap === 2 ? 'This athlete already has two view-only members.' : 'This athlete already has four helpers.' },
          { status: 409 }
        );
      }

      const consumed = await redeemGuardianInvite(admin, token, 'guardian_additional');
      if (!consumed) {
        return NextResponse.json(
          { error: 'This invite link is no longer valid.' },
          { status: 410 }
        );
      }
      let grantError: { message: string } | null = null;
      if (grantRole === 'guardian') {
        ({ error: grantError } = await admin.rpc('grant_guardian_access', {
          p_profile: childId,
          p_new_guardian: user.id,
          p_actor: consumed.created_by ?? user.id,
        }));
      } else {
        ({ error: grantError } = await admin.from('profile_access').insert({
          user_id: user.id,
          profile_id: childId,
          role: 'viewer',
          granted_by: consumed.created_by ?? user.id,
        }));
        // Two claims can pass the cap check at once: the seats in the order
        // they were granted decide, and a seat past the cap is taken back.
        if (!grantError && !(await helperSeatHolds(admin, childId, user.id, helperCap))) {
          await admin.from('profile_access').delete().eq('user_id', user.id).eq('profile_id', childId).eq('role', 'viewer');
          await admin.from('guardian_invites').update({ consumed_at: null }).eq('id', consumed.id);
          return NextResponse.json(
            { error: helperCap === 2 ? 'This athlete already has two view-only members.' : 'This athlete already has four helpers.' },
            { status: 409 }
          );
        }
        if (!grantError) {
          // Mirror the RPC's audit discipline (append-only, best-effort).
          await admin.from('profile_access_audit').insert({
            profile_id: childId,
            user_id: user.id,
            action: 'granted',
            new_role: 'viewer',
            actor_id: consumed.created_by ?? user.id,
          });
          // Co-managers (327): the abilities and role word the guardian
          // chose on the invite. Best-effort: without them the seat is
          // view-only, which is the safe side.
          const { data: grant } = await admin.from('guardian_invites').select('grant_label, grant_abilities').eq('id', consumed.id).maybeSingle();
          const granted = Array.isArray(grant?.grant_abilities) ? (grant.grant_abilities as string[]) : [];
          if (granted.length > 0 || grant?.grant_label) {
            await admin.from('profile_access').update({
              can_schedule: granted.includes('schedule'),
              can_approvals: granted.includes('approvals'),
              can_chats: granted.includes('chats'),
              label: grant?.grant_label ?? null,
            }).eq('user_id', user.id).eq('profile_id', childId).eq('role', 'viewer');
          }
        }
      }
      if (grantError) {
        // Best-effort un-consume so the link can be retried (guardian_invites
        // has no immutability trigger).
        await admin
          .from('guardian_invites')
          .update({ consumed_at: null })
          .eq('id', consumed.id);
        Sentry.captureException(new Error(`invite claim: grant failed: ${grantError.message}`), {
          extra: { childId, grantRole },
        });
        return NextResponse.json({ error: 'Could not grant access. Please try again.' }, { status: 500 });
      }
      // Co-managers (327): on the shared record.
      {
        const { recordFamilyActivity } = await import('@/lib/family/managers-server');
        const { data: me } = await admin.from('profiles').select('first_name, full_name').eq('id', user.id).maybeSingle();
        await recordFamilyActivity(admin, childId, user.id, 'manager_added', { name: me?.first_name || me?.full_name || 'Someone', role: grantRole });
      }
      // Tell the EXISTING guardian(s) someone joined (best-effort; the new
      // member is excluded — they just did it). Viewers are never safety
      // recipients, but guardians hearing about a new viewer IS safety.
      {
        const { notifyGuardians } = await import('@/lib/guardian-notify');
        await notifyGuardians(admin, childId, {
          type: 'athlete_added',
          title: grantRole === 'viewer'
            ? `Someone can now view ${child.first_name ?? 'your athlete'}'s family updates`
            : `A co-guardian now manages ${child.first_name ?? 'your athlete'} with you`,
          actionUrl: `/app/guardian/athlete/${childId}`,
          actorId: user.id,
        }, user.id);
      }
      return NextResponse.json({
        ok: true,
        granted: true,
        role: grantRole,
        profileId: childId,
        athleteFirstName: child.first_name ?? null,
      });
    }

    if (peeked.invite_type !== 'guardian_for_pending') {
      // Activation/OTP tokens and anything unrecognized: refuse WITHOUT
      // consuming — those tokens belong to other endpoints.
      return NextResponse.json(
        { error: 'This invite link is no longer valid.' },
        { status: 410 }
      );
    }

    const invite = await redeemGuardianInvite(admin, token, 'guardian_for_pending');
    if (!invite || !invite.pending_profile_id) {
      return NextResponse.json(
        { error: 'This invite link is no longer valid. Ask your athlete to send a new request.' },
        { status: 410 }
      );
    }

    const { data: pending, error } = await admin
      .from('pending_profiles')
      .update({ state: 'consent_pending' })
      .eq('id', invite.pending_profile_id)
      .in('state', ['awaiting_guardian', 'consent_pending'])
      .select('id, payload, dob, jurisdiction, threshold_age')
      .maybeSingle();
    if (error || !pending) {
      return NextResponse.json(
        { error: 'This request has expired. Ask your athlete to send a new one.' },
        { status: 410 }
      );
    }

    const payload = (pending.payload ?? {}) as Record<string, unknown>;
    return NextResponse.json({
      ok: true,
      pendingProfileId: pending.id,
      athlete: {
        first_name: (payload.first_name as string) ?? '',
        last_name: (payload.last_name as string) ?? '',
        dob: pending.dob,
      },
      claimedBy: user.id,
    });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[INVITES] claim error:', error);
    Sentry.captureException(error, { tags: { area: 'invite-claim' } });
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
