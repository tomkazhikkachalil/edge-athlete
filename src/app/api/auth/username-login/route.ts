import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { getSupabaseAdmin } from '@/lib/auth-server';
import { loginCandidates } from '@/lib/supervised-credentials';
import { enforceRateLimit } from '@/lib/rate-limit';
import { reportRouteError } from '@/lib/observability/report';

// ── POST /api/auth/username-login ─────────────────────────────────────────────
// Supervised-minor sign-in: username (= handle) + password-or-PIN. The route
// HARD-REJECTS non-supervised profiles, so username login never becomes a
// general path. Resolution: handle → profile (must be supervised) →
// synthetic email → server-side password grant, with session cookies set via
// the ssr adapter (same pattern as the OAuth callback). Errors are uniform
// ("Invalid username or password") — no account-existence leaks.
export async function POST(request: NextRequest) {
  // Not flag-gated (Wave 1 inversion): this is the ONLY sign-in path a
  // supervised minor has — flag-off must freeze guardianship management,
  // never lock children out of their accounts. The route is supervised-only
  // and state-driven either way.
  const invalid = () =>
    NextResponse.json({ error: 'Invalid username or password' }, { status: 401 });

  try {
    const body = await request.json().catch(() => ({}));
    const username = typeof body.username === 'string'
      ? body.username.trim().toLowerCase().replace(/^@/, '') : '';
    const secret = typeof body.secret === 'string' ? body.secret : '';
    if (!username || !secret) return invalid();

    // Two buckets: per-IP first (a distributed attacker probing MANY
    // usernames from one IP), then per-(ip,username) for the classic
    // brute-force on one account.
    const ipLimited = await enforceRateLimit(request, 'username-login-ip');
    if (ipLimited) return ipLimited;
    const limited = await enforceRateLimit(request, 'username-login', { extraKey: username });
    if (limited) return limited;

    const admin = getSupabaseAdmin();
    const { data: child } = await admin
      .from('profiles')
      .select('id, email, supervision_state')
      // Exact, case-insensitive: `_` and `%` are wildcards to ILIKE, and a
      // handle may hold `_` ("maya_l" must not also match "mayaXl").
      .ilike('handle', username.replace(/[\\%_]/g, (c: string) => `\\${c}`))
      .maybeSingle();
    if (!child || child.supervision_state !== 'supervised' || !child.email) {
      return invalid();
    }

    const cookieStore = await cookies();
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() { return cookieStore.getAll(); },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          },
        },
      }
    );

    // PIN-shaped secrets try the derived password first, then fall back to a
    // literal digit password (a guardian may have set one).
    // Each may be stored with the policy suffix (storedPassword).
    for (const password of loginCandidates(child.id, secret)) {
      const { error } = await supabase.auth.signInWithPassword({
        email: child.email,
        password,
      });
      if (!error) return NextResponse.json({ ok: true });
    }
    return invalid();
  } catch (error) {
    reportRouteError('[USERNAME-LOGIN] error:', error);
    return NextResponse.json({ error: 'An unexpected error occurred' }, { status: 500 });
  }
}
