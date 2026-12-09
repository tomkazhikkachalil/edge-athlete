import { NextRequest, NextResponse } from 'next/server';
import { getServerClient, getSupabaseAdmin } from '@/lib/auth-server';
import { enforceRateLimitMany } from '@/lib/rate-limit';
import { MIN_PASSWORD_LENGTH, derivePinPassword, isPinShaped, loginCandidates, storedPassword } from '@/lib/supervised-credentials';
import { passwordProblem } from '@/lib/auth/password-rule';
import { reportRouteError } from '@/lib/observability/report';

// ── POST /api/auth/change-password ────────────────────────────────────────────
// Round I: password changes move server-side (SecuritySettings used to call
// supabase.auth.updateUser client-direct) for two reasons:
//   1. updateUserById revokes the user's OTHER sessions — the change doubles
//      as the honest "sign out everywhere" (no logout-by-user-id exists in
//      this auth-js version).
//   2. A SUPERVISED athlete's password change bells their guardians
//      (visibility, not lockdown — the child keeps the ability).
// Re-auth with the current password first, the reauthenticate-route pattern.

export async function POST(request: NextRequest) {
  try {
    const supabase = getServerClient(request);
    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user || !user.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json().catch(() => ({}));
    const { currentPassword, newPassword } = body as {
      currentPassword?: string;
      newPassword?: string;
    };
    if (!currentPassword || !newPassword) {
      return NextResponse.json(
        { error: 'Current and new password are required' },
        { status: 400 }
      );
    }
    // A managed athlete's login is a short password or a PIN, stored through
    // storedPassword (Dec 5 2026). Their own change follows the same spelling
    // on both sides: the current one is tried every way it may be stored,
    // and the new one is stored the way the sign-in route will look for it.
    const admin = getSupabaseAdmin();
    const { data: profile } = await admin
      .from('profiles')
      .select('supervision_state, first_name')
      .eq('id', user.id)
      .maybeSingle();
    const managed = profile?.supervision_state === 'supervised';
    if (managed) {
      if (newPassword.length < MIN_PASSWORD_LENGTH && !isPinShaped(newPassword)) {
        return NextResponse.json(
          { error: `New password must be at least ${MIN_PASSWORD_LENGTH} characters` },
          { status: 400 }
        );
      }
    } else {
      const problem = passwordProblem(newPassword);
      if (problem) return NextResponse.json({ error: problem }, { status: 400 });
    }

    // Brute-force surface (signInWithPassword below) — IP-keyed like reauth;
    // write-general (by account) rides in the same trip (hole 8, Nov 7 2026).
    const limited = await enforceRateLimitMany(request, ['write-general', 'reauth'], { userId: user.id });
    if (limited) return limited;

    let reauthed = false;
    for (const candidate of managed ? loginCandidates(user.id, currentPassword) : [currentPassword]) {
      const { error: reauthError } = await supabase.auth.signInWithPassword({ email: user.email, password: candidate });
      if (!reauthError) {
        reauthed = true;
        break;
      }
    }
    if (!reauthed) {
      return NextResponse.json({ error: 'Your current password is not correct.' }, { status: 403 });
    }

    const stored = !managed ? newPassword : isPinShaped(newPassword) ? derivePinPassword(user.id, newPassword) : storedPassword(newPassword);
    const { error: updateError } = await admin.auth.admin.updateUserById(user.id, {
      password: stored,
    });
    if (updateError) {
      reportRouteError('[CHANGE-PASSWORD] update failed:', updateError);
      return NextResponse.json({ error: 'Could not update your password.' }, { status: 500 });
    }

    // Supervised athlete → bell the guardians. Best-effort.
    if (managed && profile) {
      const { notifyGuardians } = await import('@/lib/guardian-notify');
      await notifyGuardians(admin, user.id, {
        type: 'safety_alert',
        title: `${profile.first_name || 'Your athlete'} changed their password`,
        message: 'Their other devices were signed out. Reset their login from the console if this wasn’t them.',
        actionUrl: `/app/guardian/credentials/${user.id}`,
        actorId: user.id,
      }, user.id);
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[CHANGE-PASSWORD] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
