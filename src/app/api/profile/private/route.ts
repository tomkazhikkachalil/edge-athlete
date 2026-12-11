import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin, requireAuth } from '@/lib/auth-server';
import { PRIVATE_PROFILE_COLUMNS, privateFieldsOf } from '@/lib/profiles/columns';
import { reportRouteError } from '@/lib/observability/report';

/**
 * GET /api/profile/private — the private part of the caller's OWN profile row:
 * e-mail, phone, birth date, gender, postal code, nickname, recruiting notes
 * (`PRIVATE_PROFILE_COLUMNS`, src/lib/profiles/columns.ts).
 *   → { private: { email, phone, birthday, dob, gender, postal_code, nickname, recruiting_profile } }
 *
 * A browser cannot read these columns from the table (migration 341): the
 * table is readable by row, and a public profile's row is readable by anyone.
 * This is where the account's own screens get them (Account settings, Edit
 * profile, the registration form), through `useOwnPrivateProfile`.
 *
 * Always `.eq('id', user.id)`: no profile id is accepted, so there is no one
 * else's row to ask for. A guardian reads a managed athlete's through the
 * guardian routes. Viewer-dependent: `private, no-store`.
 */
const NO_STORE = { 'Cache-Control': 'private, no-store' } as const;

export async function GET(request: NextRequest) {
  try {
    const user = await requireAuth(request);
    const { data, error } = await getSupabaseAdmin().from('profiles').select(PRIVATE_PROFILE_COLUMNS.join(', ')).eq('id', user.id).maybeSingle();
    if (error) throw error;
    if (!data) return NextResponse.json({ error: 'Profile not found' }, { status: 404, headers: NO_STORE });
    return NextResponse.json({ private: privateFieldsOf(data as unknown as Record<string, unknown>) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof Response) return error;
    reportRouteError('[profile/private] error:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
  }
}
