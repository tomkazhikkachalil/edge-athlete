import { createClient } from '@supabase/supabase-js';
import { createBrowserClient } from '@supabase/ssr';
import type { OrgKind } from '@/lib/orgs/org-ref';

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';

if (!supabaseUrl || !supabaseAnonKey) {
  console.error('Missing required Supabase environment variables. Please set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY');
  // Provide helpful error message in development
  if (process.env.NODE_ENV === 'development') {
    throw new Error('Missing Supabase environment variables. Check your .env.local file.');
  }
}

// Supabase configuration loaded

// Client-side Supabase client (for browser use) with SSR-compatible cookie storage
// This will automatically use cookies instead of localStorage for better SSR compatibility
let supabaseInstance: ReturnType<typeof createBrowserClient> | null = null;

export function getSupabaseBrowserClient() {
  if (supabaseInstance) return supabaseInstance;

  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error('Cannot initialize Supabase client: missing environment variables');
  }

  supabaseInstance = createBrowserClient(supabaseUrl, supabaseAnonKey);
  return supabaseInstance;
}

// For backward compatibility, export as supabase
// Create a safe default that will work in SSR but throw helpful errors if env vars are missing
export const supabase = (() => {
  try {
    if (typeof window !== 'undefined') {
      return getSupabaseBrowserClient();
    } else {
      // SSR context
      if (supabaseUrl && supabaseAnonKey) {
        return createClient(supabaseUrl, supabaseAnonKey);
      }
      // Return a dummy client for SSR - will fail gracefully if actually used
      return createClient('https://placeholder.supabase.co', 'placeholder-key');
    }
  } catch (err) {
    console.error('Failed to initialize Supabase client:', err);
    // Return a dummy client that will fail gracefully
    return createClient('https://placeholder.supabase.co', 'placeholder-key');
  }
})();

// The module-scope service-role client is GONE (Aug 2026 hardening round).
// This module is imported by client components (browser client + types), so
// an admin client at module scope sat one refactor away from a client
// bundle. Server code uses the lazy factory instead:
//   import { getSupabaseAdmin } from '@/lib/auth-server'
// — created inside the handler, never at import time (api/CLAUDE.md rule).

// Browser client for client-side operations
export function createSupabaseBrowserClient() {
  return createBrowserClient(supabaseUrl, supabaseAnonKey);
}

// Types for our database
// Eight fields are PRIVATE (src/lib/profiles/columns.ts): email, phone, birthday, dob, gender,
// postal_code, nickname, recruiting_profile. A browser cannot read them from the table
// (migration 341), so `useAuth().profile` does not carry them: a screen that needs the
// account's own asks `useOwnPrivateProfile`. They are on this type because server payloads
// (the owner's /api/profile, the guardian routes) still do.
export interface Profile {
  id: string;
  email?: string;
  first_name?: string;
  last_name?: string;
  nickname?: string;
  phone?: string;
  birthday?: string;
  birthdate?: string;
  gender?: 'male' | 'female' | 'custom';
  location?: string;
  postal_code?: string;
  // Structured location (migration 108) — see docs/SEARCH.md.
  place_id?: string | null;
  city?: string | null;
  region?: string | null;
  region_code?: string | null;
  country?: string | null;
  country_code?: string | null;
  lat?: number | null;
  lng?: number | null;
  location_source?: string | null;
  user_type: 'athlete' | OrgKind | 'fan' | 'parent' | 'organizer' | 'scout';
  onboarded_at?: string | null; // null = first-run onboarding not yet completed
  /** Trigger-maintained counters (mig 229) — on every `select('*')`, read by the Get Started card before its API answers. */
  following_count?: number;
  created_at: string;
  updated_at: string;
  // Extended athlete profile fields
  middle_name?: string;
  username?: string; // DEPRECATED: No longer used
  full_name?: string; // Fallback display name (NOT a handle - use 'handle' field instead)
  handle?: string; // Unique @handle identifier (user-editable @username)
  bio?: string;
  sport?: string;
  position?: string; // Note: Not in current DB schema, reserved for future use
  school?: string;
  team?: string; // Note: Not in current DB schema, reserved for future use
  height?: number;
  height_cm?: number;
  weight_kg?: number;
  weight_display?: number;
  weight_unit?: 'lbs' | 'kg' | 'stone';
  dob?: string;
  class_year?: number;
  social_twitter?: string;
  social_instagram?: string;
  social_facebook?: string;
  social_tiktok?: string;
  twitter_handle?: string;
  instagram_handle?: string;
  avatar_url?: string;
  cover_url?: string;
  /** The kept originals + crops behind the two photos (264) — owner-only reads, the photo routes write. */
  avatar_source_url?: string | null;
  avatar_recipe?: unknown;
  cover_source_url?: string | null;
  cover_recipe?: unknown;
  // Privacy settings
  visibility?: 'public' | 'private';
  // Guardian-profiles: 'supervised' while a guardian manages the account,
  // 'self' after the transfer of control completes.
  supervision_state?: 'self' | 'supervised' | string;
  // Support & Reporting, Spec 2 (mig 223): the enforcement state — absent
  // pre-223 (a select('*') simply lacks it), so readers treat undefined as active.
  moderation_state?: 'active' | 'limited' | 'suspended' | 'banned' | string;
  moderation_until?: string | null;
  moderation_ticket_id?: string | null;
  /** Recruiting skeleton (182): the one recruiting gate + the self-declared academics. */
  recruiting_status?: 'closed' | 'open' | 'committed' | string;
  recruiting_profile?: { gpa?: number | null; academic_notes?: string | null; target_level?: string | null } | null;
  scout_affiliation?: string | null;
  dob_locked?: boolean;
  // Soft-delete park stamp (migration 128): non-null = scheduled for hard
  // deletion 30 days later; the root-layout banner offers restore.
  deletion_requested_at?: string | null;
  /** 238: a departed tombstone (src/lib/account-departure.ts) — never a live account. */
  departed_at?: string | null;
  // Account-level theme preference (migration 069). Deliberately `unknown`:
  // always read through sanitizeThemePrefs (src/lib/theme-prefs.ts).
  theme_prefs?: unknown;
  // Favourite sports in the post composer's picker (migration 285). `unknown`
  // on purpose: always read through sanitizeFavouriteSports (favourite-sports.ts).
  favourite_sports?: unknown;
  // The account's unit system (migration 293): 'metric' | 'imperial'. `unknown`
  // on purpose: always read through sanitizeUnitSystem (unit-prefs.ts).
  unit_system?: unknown;
  // The account's lifting unit (migration 340): 'lb' | 'kg'. `unknown` on
  // purpose: always read through sanitizeLiftUnit (workouts/weight-unit.ts).
  lift_unit?: unknown;
  // Note: Sport-specific settings (golf, hockey, etc.) are now stored in the sport_settings table
}

// AthleteBadge was deleted August 2026 — no surface renders athlete_badges
// anymore (profile pills read real rows from /api/achievements). The table
// remains; account-deletion and storage-sweep reference it by name.

export interface Sport {
  id: string;
  profile_id: string;
  sport_key: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SeasonHighlight {
  id: string;
  profile_id: string;
  sport_key: string;
  season: string;
  metric_a?: string;  // TEXT in database for flexibility (e.g., "Goals: 15", "Time: 2:30")
  metric_b?: string;  // TEXT in database for flexibility
  metric_c?: string;  // TEXT in database for flexibility
  rating?: number;    // NUMERIC in database (0-100)
  league_tags?: string[];  // Array of league affiliations (e.g., ["NCAA D1", "Big Ten"])
  created_at: string;
  updated_at: string;
}

export interface Performance {
  id: string;
  profile_id: string;
  date: string;
  event: string;
  result_place?: string;
  stat_primary?: string;
  organization?: string;
  athletic_score?: number;
  created_at: string;
  updated_at: string;
}

export interface Club {
  id: string;
  name: string;
  description?: string;
  location?: string;
  created_at: string;
  updated_at: string;
}

export interface Comment {
  id: string;
  post_id: string;
  profile_id: string;
  parent_comment_id?: string;
  content: string | null;
  gif_url?: string | null;
  created_at: string;
  updated_at: string;
  likes_count?: number;
  is_pinned?: boolean;
  /** Moderation lifecycle (095/129). Non-published rows are only ever
   *  returned to their author (supervised-child moderation). */
  status?: 'published' | 'pending_approval' | 'rejected' | 'changes_requested' | 'hidden';
  /** Guardian send-back note (129) — only non-null while changes_requested. */
  review_note?: string | null;
  /** Profile ids @mentioned in content, resolved server-side (migration 073). */
  mentions?: string[];
  profile?: Profile;
  /** Attribution (093): the human author when a guardian commented on
   *  behalf of this profile. Null/absent for self-authored comments. */
  created_by?: {
    id: string;
    first_name: string | null;
    last_name: string | null;
    full_name: string | null;
  } | null;
  comment_likes?: { profile_id: string }[];
}

// Generic sport settings (stored in database).
//
// The per-sport SHAPE of `settings` is not declared here. It used to be —
// one hand-written interface per sport (GolfSettings/HockeySettings/
// BasketballSettings) that nothing imported and that drifted from the form
// actually writing the rows. The schemas in
// `src/lib/sports/settings-schemas.ts` are now the single source of truth
// for both the fields and their coercion; adding a sport touches only that
// file. Keep this row type shape-agnostic so it never needs editing again.
export interface SportSettings {
  id: string;
  profile_id: string;
  sport_key: string;
  settings: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}