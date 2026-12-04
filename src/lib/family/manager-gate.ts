// Family console, Phase 5: the route gate for an action a HELPER with the
// right ability may take as well as a guardian. Everything a helper can
// never do keeps `requireProfileRole` (auth-server.ts) untouched.

import type { NextRequest } from 'next/server';
import type { User } from '@supabase/supabase-js';
import { requireAuth, getProfileRole, getSupabaseAdmin } from '@/lib/auth-server';
import { resolveProfileAction, type ProfileAction } from '@/lib/profile-roles';
import type { ManagerAbility } from './managers';
import { canManage } from './managers-server';

/** Does this signed-in user pass: the role matrix's `action` (today's rule),
 *  or a helper's `ability` for a managed athlete? */
export async function mayAct(userId: string, profileId: string, action: ProfileAction, ability: ManagerAbility): Promise<boolean> {
  const role = await getProfileRole(userId, profileId);
  if (resolveProfileAction(role, action)) return true;
  if (role !== 'viewer') return false;
  return canManage(getSupabaseAdmin(), userId, profileId, ability);
}

/** `requireProfileRole`, widened to a helper holding `ability`. Throws a
 *  Response (401/403): a route's catch must RETURN it. */
export async function requireProfileRoleOrAbility(
  request: NextRequest,
  profileId: string,
  action: ProfileAction,
  ability: ManagerAbility
): Promise<{ user: User }> {
  const user = await requireAuth(request);
  if (!(await mayAct(user.id, profileId, action, ability))) {
    throw new Response(
      JSON.stringify({ error: 'You do not have permission to perform this action on this profile' }),
      { status: 403, headers: { 'Content-Type': 'application/json' } }
    );
  }
  return { user };
}
