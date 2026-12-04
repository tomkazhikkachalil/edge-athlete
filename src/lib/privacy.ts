/**
 * Privacy System
 *
 * Handles profile visibility and access control
 * Simple public/private now, with infrastructure for granular controls later
 */

import { getSupabaseAdmin } from './auth-server';
import { blockedEitherWay } from '@/lib/blocks';
import { FEATURE_FLAGS } from './features';

export type ProfileVisibility = 'public' | 'private';
export type ContentVisibility = 'public' | 'private' | 'friends' | 'inherit';

export interface PrivacySettings {
  profile_visibility: ProfileVisibility;
  media_visibility?: ContentVisibility;
  stats_visibility?: ContentVisibility;
  posts_visibility?: ContentVisibility;
  activity_visibility?: ContentVisibility;
}

export interface PrivacyCheckResult {
  canView: boolean;
  limitedAccess: boolean;
  reason?: 'own_profile' | 'public' | 'following' | 'not_following' | 'not_found' | 'profile_access';
}

/**
 * Check if current user can view a profile
 * This is the main access control function
 */
export async function canViewProfile(
  profileId: string,
  currentUserId: string | null
): Promise<PrivacyCheckResult> {
  // No user logged in - can't view
  if (!currentUserId) {
    return {
      canView: false,
      limitedAccess: true,
      reason: 'not_following'
    };
  }

  // Own profile - always true
  if (profileId === currentUserId) {
    return {
      canView: true,
      limitedAccess: false,
      reason: 'own_profile'
    };
  }

  const supabaseAdmin = getSupabaseAdmin();

  // 238: a departed account has no profile to view — only its results,
  // which the result readers show by name. Checked BEFORE the access-row
  // shortcut, so no stale grant can open it.
  const { data: departedRow } = await supabaseAdmin
    .from('profiles')
    .select('departed_at')
    .eq('id', profileId)
    .maybeSingle();
  if (departedRow?.departed_at) {
    return { canView: false, limitedAccess: true, reason: 'not_found' };
  }

  // Guardian/supervised/viewer access rows grant view regardless of
  // visibility (guardian-profiles feature; inert while the flag is off —
  // profile_access doesn't exist until migration 048 runs).
  if (FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES) {
    const { data: accessRow } = await supabaseAdmin
      .from('profile_access')
      .select('role')
      .eq('user_id', currentUserId)
      .eq('profile_id', profileId)
      .maybeSingle();
    if (accessRow) {
      return {
        canView: true,
        limitedAccess: false,
        reason: 'profile_access'
      };
    }
  }

  // Lock now (328): a guardian locked this athlete's account. Closed to
  // everyone but the athlete and their managers (both answered above),
  // whatever the visibility says. Read only in a build with the redesign on:
  // with it off nobody can lock.
  if (FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES && FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2) {
    const { data: lock } = await supabaseAdmin.from('athlete_locks').select('profile_id').eq('profile_id', profileId).maybeSingle();
    if (lock) return { canView: false, limitedAccess: true, reason: 'not_following' };
  }

  // Check profile visibility
  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('visibility')
    .eq('id', profileId)
    .single();

  if (profileError || !profile) {
    return {
      canView: false,
      limitedAccess: true,
      reason: 'not_found'
    };
  }

  // A block in either direction closes the profile to a signed-in viewer (Nov 2026): it reads as a profile they
  // cannot view — never as "blocked". Asked only on the two paths that would let them in. (A guardian's access row
  // above is not a viewer's: it is not closed by a block.)
  const blocked = async (): Promise<PrivacyCheckResult | null> =>
    (await blockedEitherWay(supabaseAdmin, currentUserId, profileId)) ? { canView: false, limitedAccess: true, reason: 'not_following' } : null;

  // Public profile - anyone can view
  if (profile.visibility === 'public') {
    const closed = await blocked();
    if (closed) return closed;
    return {
      canView: true,
      limitedAccess: false,
      reason: 'public'
    };
  }

  // Private profile - check if following
  const { data: followRelation } = await supabaseAdmin
    .from('follows')
    .select('status')
    .eq('follower_id', currentUserId)
    .eq('following_id', profileId)
    .maybeSingle();

  if (followRelation?.status === 'accepted') {
    const closed = await blocked();
    if (closed) return closed;
    return {
      canView: true,
      limitedAccess: false,
      reason: 'following'
    };
  }

  // Private and not following
  return {
    canView: false,
    limitedAccess: true,
    reason: 'not_following'
  };
}

/**
 * Get profile data with privacy enforcement
 * Returns limited data if user can't view full profile
 */
export async function getProfileWithPrivacy(
  profileId: string,
  currentUserId: string | null
) {
  const supabaseAdmin = getSupabaseAdmin();

  const privacyCheck = await canViewProfile(profileId, currentUserId);

  const { data: profile, error } = await supabaseAdmin
    .from('profiles')
    .select('*')
    .eq('id', profileId)
    .single();

  if (error || !profile) {
    return null;
  }

  // If can't view, return limited data only
  if (!privacyCheck.canView) {
    return {
      id: profile.id,
      full_name: profile.full_name,
      first_name: profile.first_name,
      last_name: profile.last_name,
      avatar_url: profile.avatar_url,
      sport: profile.sport,
      school: profile.school,
      visibility: profile.visibility,
      isPrivate: true,
      limitedAccess: true,
      privacyReason: privacyCheck.reason
    };
  }

  // Full access
  return {
    ...profile,
    isPrivate: false,
    limitedAccess: false,
    privacyReason: privacyCheck.reason
  };
}

/**
 * Update profile visibility
 */
export async function updateProfileVisibility(
  profileId: string,
  visibility: ProfileVisibility,
  currentUserId: string
): Promise<{ success: boolean; error?: string }> {
  // Must be own profile
  if (profileId !== currentUserId) {
    return {
      success: false,
      error: 'Can only update your own privacy settings'
    };
  }

  const supabaseAdmin = getSupabaseAdmin();

  const { error } = await supabaseAdmin
    .from('profiles')
    .update({ visibility })
    .eq('id', profileId);

  if (error) {
    return {
      success: false,
      error: error.message
    };
  }

  return { success: true };
}

/**
 * Get privacy settings for a profile
 */
export async function getPrivacySettings(
  profileId: string,
  currentUserId: string
): Promise<PrivacySettings | null> {
  // Must be own profile
  if (profileId !== currentUserId) {
    return null;
  }

  const supabaseAdmin = getSupabaseAdmin();

  const { data, error } = await supabaseAdmin
    .from('privacy_settings')
    .select('*')
    .eq('profile_id', profileId)
    .maybeSingle();

  if (error || !data) {
    // Return default settings
    return {
      profile_visibility: 'public',
      media_visibility: 'inherit',
      stats_visibility: 'inherit',
      posts_visibility: 'inherit',
      activity_visibility: 'inherit'
    };
  }

  return {
    profile_visibility: data.profile_visibility,
    media_visibility: data.media_visibility,
    stats_visibility: data.stats_visibility,
    posts_visibility: data.posts_visibility,
    activity_visibility: data.activity_visibility
  };
}

/**
 * Update granular privacy settings (future feature)
 */
export async function updatePrivacySettings(
  profileId: string,
  settings: Partial<PrivacySettings>,
  currentUserId: string
): Promise<{ success: boolean; error?: string }> {
  // Must be own profile
  if (profileId !== currentUserId) {
    return {
      success: false,
      error: 'Can only update your own privacy settings'
    };
  }

  const supabaseAdmin = getSupabaseAdmin();

  // Update or create privacy_settings
  const { error } = await supabaseAdmin
    .from('privacy_settings')
    .upsert({
      profile_id: profileId,
      ...settings,
      updated_at: new Date().toISOString()
    });

  if (error) {
    return {
      success: false,
      error: error.message
    };
  }

  return { success: true };
}

/**
 * Helper to get privacy display text
 */
export function getPrivacyDisplayText(visibility: ProfileVisibility): {
  label: string;
  description: string;
  icon: string;
  color: string;
} {
  if (visibility === 'public') {
    return {
      label: 'Public Profile',
      description: 'Anyone can view your profile and posts',
      icon: 'globe',
      color: 'green'
    };
  }

  return {
    label: 'Private Profile',
    description: 'Only approved followers can view your profile and posts',
    icon: 'lock',
    color: 'orange'
  };
}

/**
 * Helper to check if content should be visible based on granular settings
 * For future use when granular controls are implemented
 */
export function shouldShowContent(
  contentType: 'media' | 'stats' | 'posts' | 'activity',
  privacySettings: PrivacySettings,
  isFollowing: boolean
): boolean {
  const setting = privacySettings[`${contentType}_visibility`];

  // Inherit from profile visibility
  if (setting === 'inherit' || !setting) {
    return privacySettings.profile_visibility === 'public' || isFollowing;
  }

  // Check specific setting
  if (setting === 'public') return true;
  if (setting === 'private') return isFollowing;
  if (setting === 'friends') return isFollowing; // For now, friends = followers

  return false;
}
