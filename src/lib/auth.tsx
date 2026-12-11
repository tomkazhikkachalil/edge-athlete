'use client';

import { createContext, useContext, useEffect, useMemo, useRef, useState, useCallback } from 'react';
import '@/lib/zod-client-config';
import { User, AuthChangeEvent, Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { Profile } from './supabase';
import { BROWSER_PROFILE_SELECT } from './profiles/columns';
import { FEATURE_FLAGS } from './features';
import { setChatDockHidden } from './chat-dock-visibility';
import { disablePush, setIconBadge } from './push/client';
import { planAuthEvent } from './auth-events';
import { resetQueryCache } from '@/lib/net/query-cache';
import { clearDevice, readDevice, writeDevice } from '@/lib/net/device-store';

const ACTIVE_PROFILE_KEY = 'ea:active-profile';

interface AuthContextType {
  user: User | null;
  profile: Profile | null;
  loading: boolean;
  initialAuthCheckComplete: boolean;
  /** True once a profile fetch has COMPLETED for the current user (a row or
   *  a confirmed absence). `user && !profile` alone means nothing until then:
   *  onAuthStateChange sets the user and only THEN awaits the profile, and the
   *  landing page's redirect effect runs in between — on a slow network it
   *  bounced every login through /auth/complete-profile and lost the ?next=
   *  return path (found on staging, Sep 23 2026; prod's nearer region usually
   *  won the race). Gate a "no profile" decision on this, never on `profile`. */
  profileChecked: boolean;
  // Guardian-profiles: athletes this user manages (role='guardian') and the
  // acting-as context. activeProfile === null means acting as self. The
  // relationship comes exclusively from profile_access; server routes
  // re-authorize every targetProfileId write via requireProfileRole.
  managedProfiles: Profile[];
  /** Co-managers (327): this person holds a helper seat with at least one
   *  ability on someone's athlete. A helper is not in `managedProfiles`
   *  (guardians only) and need not be a `parent` account. */
  isFamilyHelper: boolean;
  activeProfile: Profile | null;
  setActiveProfile: (p: Profile | null) => void;
  refreshManagedProfiles: () => Promise<void>;
  // No client-direct signUp on purpose: signups go through POST /api/signup
  // (DOB/consent gate + rate limit), which a browser-side auth.signUp bypasses.
  signIn: (email: string, password: string) => Promise<{ error: unknown }>;
  signOut: () => Promise<void>;
  updateProfile: (profileData: Partial<Profile>) => Promise<{ error: unknown }>;
  refreshProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

/** Family console v2: "Post as" is gone (docs/specs/family-console.md, Phase 3). */
const NO_POST_AS = FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  // The user id whose profile fetch last COMPLETED — see profileChecked.
  const [profileCheckedFor, setProfileCheckedFor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [initialAuthCheckComplete, setInitialAuthCheckComplete] = useState(false);
  const [managedProfiles, setManagedProfiles] = useState<Profile[]>([]);
  const [isFamilyHelper, setIsFamilyHelper] = useState(false);
  const [activeProfile, setActiveProfileState] = useState<Profile | null>(null);
  // Speed round (Oct 2026): who is signed in, and whose profile read has
  // started — refs, so the long-lived auth listener reads the CURRENT values.
  // Written only where the user changes (never during render).
  const userIdRef = useRef<string | null>(null);
  const profileRequestedForRef = useRef<string | null>(null);
  const applyUser = useCallback((next: User | null) => {
    userIdRef.current = next?.id ?? null;
    if (!next) profileRequestedForRef.current = null;
    setUser(next);
  }, []);

  const setActiveProfile = useCallback((p: Profile | null) => {
    // Family console v2 (Phase 3): there is no "Post as" mode. A guardian
    // posts WITH an athlete, one post at a time (<ActingScope>).
    if (NO_POST_AS && p) return;
    setActiveProfileState(p);
    try {
      if (p) window.localStorage.setItem(ACTIVE_PROFILE_KEY, p.id);
      else window.localStorage.removeItem(ACTIVE_PROFILE_KEY);
    } catch {}
  }, []);

  const refreshManagedProfiles = useCallback(async () => {
    if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES) return;
    const { data: { session } } = await supabase.auth.getSession();
    const uid = session?.user?.id;
    if (!uid) {
      setManagedProfiles([]);
      setIsFamilyHelper(false);
      setActiveProfileState(null);
      return;
    }
    // Browser client under RLS: profile_access SELECT allows own rows; the
    // joined profiles read is granted by the 052 additive guardian policy.
    // The columns are NAMED: a browser may not read every column of `profiles`
    // (341), and `*` is refused outright once one is private.
    const { data, error } = await supabase
      .from('profile_access')
      .select(`role, can_schedule, can_approvals, can_chats, profiles!profile_access_profile_id_fkey(${BROWSER_PROFILE_SELECT})`)
      .eq('user_id', uid)
      // Helper seats ride along in the same request (no second trip).
      .in('role', ['guardian', 'viewer'])
      // A fixed order (Dec 8 2026): without one the database may hand the
      // same family back as "Theo and Maya" one load and "Maya and Theo" the next.
      .order('granted_at', { ascending: true })
      .order('profile_id', { ascending: true });
    if (error) {
      console.error('managed profiles fetch failed:', error);
      return;
    }
    type SeatRow = { role: string; can_schedule: boolean | null; can_approvals: boolean | null; can_chats: boolean | null; profiles: Profile };
    const rows = (data ?? []) as unknown as SeatRow[];
    const athletes: Profile[] = rows
      .filter(r => r.role === 'guardian')
      .map(r => r.profiles)
      .filter(Boolean);
    setManagedProfiles(athletes);
    setIsFamilyHelper(rows.some(r => r.role === 'viewer' && (r.can_schedule || r.can_approvals || r.can_chats)));
    // Restore a persisted acting-as selection (only if still managed).
    // With the redesign on there is none: a leftover one is cleared.
    if (NO_POST_AS) {
      try { window.localStorage.removeItem(ACTIVE_PROFILE_KEY); } catch {}
      return;
    }
    try {
      const savedId = window.localStorage.getItem(ACTIVE_PROFILE_KEY);
      if (savedId) {
        const match = athletes.find((a: Profile) => a.id === savedId) ?? null;
        setActiveProfileState(match);
        if (!match) window.localStorage.removeItem(ACTIVE_PROFILE_KEY);
      }
    } catch {}
  }, []);

  // Load managed profiles whenever the signed-in user changes.
  useEffect(() => {
    if (user) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      refreshManagedProfiles();
    } else {
      setManagedProfiles([]);
      setActiveProfileState(null);
    }
  }, [user, refreshManagedProfiles]);
  // `keepOnError` (refreshProfile): a re-read that FAILS keeps the profile
  // the page already has. Nulling it on a dropped request would send a
  // signed-in page through the no-profile redirects. A confirmed absence
  // (the row is gone) still clears it, on every path.
  const fetchProfileInner = useCallback(async (userId: string, keepOnError: boolean) => {
    try {
      // The columns a browser may read, by name (src/lib/profiles/columns.ts). The account's own
      // private ones (e-mail, phone, birth date…) are not here: a screen that needs them asks
      // `useOwnPrivateProfile`. `*` is refused by the database once a column is private (341).
      const { data, error } = await supabase
        .from('profiles')
        .select(BROWSER_PROFILE_SELECT)
        .eq('id', userId)
        .single();

      if (error && error.code !== 'PGRST116') {
        // Error fetching profile
        if (!keepOnError) setProfile(null);
        return;
      }

      if (!data) {
        // Authenticated session but no profile row. Almost always a STALE
        // session for a deleted account: getSession() trusts browser storage,
        // so a JWT can outlive its user. Ask the auth server — a deleted
        // user's token fails getUser() — and drop the dead session, otherwise
        // the landing page spins on "Welcome back" forever (user set,
        // profile forever null, redirect never fires).
        const { error: userError } = await supabase.auth.getUser();
        if (userError) {
          await supabase.auth.signOut().catch(() => {});
            clearDevice();
          applyUser(null);
        }
        setProfile(null);
        return;
      }

      setProfile(data);
      // The device keeps this account's copy (Phase 2b, Nov 2026): the next
      // open paints it before the network answers.
      writeDevice(userId, 'profile', data);
    } catch {
      // Error in fetchProfile
      if (!keepOnError) setProfile(null);
    }
  }, [applyUser]);

  const fetchProfile = useCallback(async (userId: string, keepOnError = false) => {
    profileRequestedForRef.current = userId;
    try {
      await fetchProfileInner(userId, keepOnError);
    } finally {
      // Every exit — a row, a confirmed absence, an error — is a completed
      // check for THIS user; the redirect effects gate on it.
      setProfileCheckedFor(userId);
    }
  }, [fetchProfileInner]);

  useEffect(() => {
    let isMounted = true;

    // Get initial session with 5-second timeout
    const getInitialSession = async () => {
      try {
        // Get session from Supabase (no localStorage caching)
        const { data: { session }, error: sessionError } = await supabase.auth.getSession();

        // Handle refresh token errors
        if (sessionError) {
          const errorMessage = sessionError.message?.toLowerCase() || '';
          if (errorMessage.includes('refresh') && errorMessage.includes('token')) {
            // Clear session silently
            await supabase.auth.signOut().catch(() => {});
            clearDevice();
            // Reset state
            applyUser(null);
            setProfile(null);
            if (isMounted) {
              setLoading(false);
              setInitialAuthCheckComplete(true);
            }
            return;
          }
        }

        if (!isMounted) return;

        const currentUser = session?.user || null;
        applyUser(currentUser);

        if (currentUser) {
          // Phase 2b (Nov 2026): the device's copy of this account's profile
          // paints the shell NOW — the header's name, the pages that gate on
          // `loading` — and the read below revalidates it. A copy that is
          // another account's, stale or absent is null and nothing changes.
          const remembered = readDevice<Profile>(currentUser.id, 'profile');
          if (remembered && isMounted) {
            setProfile(remembered);
            setLoading(false);
            setInitialAuthCheckComplete(true);
          }
          // Fetch profile (simplified, no background refresh)
          await fetchProfile(currentUser.id);
        } else {
          setProfile(null);
        }

        if (isMounted) {
          setLoading(false);
          setInitialAuthCheckComplete(true);
        }
      } catch (error) {
        // Graceful fallback on error
        console.warn('Auth initialization error:', error);
        if (isMounted) {
          applyUser(null);
          setProfile(null);
          setLoading(false);
          setInitialAuthCheckComplete(true);
        }
      }
    };

    // Add 5-second timeout to prevent infinite loading
    const timeoutId = setTimeout(() => {
      if (isMounted && loading) {
        console.warn('Auth check timed out after 5 seconds');
        setLoading(false);
        setInitialAuthCheckComplete(true);
      }
    }, 5000);

    getInitialSession().finally(() => clearTimeout(timeoutId));

    // Listen for auth changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event: AuthChangeEvent, session: Session | null) => {

        if (!isMounted) return;

        // Keep Realtime authenticated: a channel that joins before the
        // session resolves binds as anon and silently receives NOTHING from
        // RLS-gated tables (live scores, messages). Explicitly pushing the
        // token here closes that race for every channel in the app.
        supabase.realtime.setAuth(session?.access_token ?? null);

        // The same person stays the same object; their profile is read once
        // (src/lib/auth-events.ts). A token refresh or a refocus SIGNED_IN
        // touches no state at all — nothing downstream re-runs.
        const nextUser = session?.user ?? null;
        const plan = planAuthEvent({
          event,
          currentUserId: userIdRef.current,
          nextUserId: nextUser?.id ?? null,
          profileRequestedFor: profileRequestedForRef.current,
        });
        if (plan.clear || !nextUser) {
          applyUser(null);
          setProfile(null);
          if (isMounted) {
            setLoading(false);
            setInitialAuthCheckComplete(true);
          }
          return;
        }
        if (!plan.keepUser) applyUser(nextUser);
        if (plan.fetchProfile) {
          await fetchProfile(nextUser.id);
          if (isMounted) {
            setLoading(false);
            setInitialAuthCheckComplete(true);
          }
        }
      }
    );

    // Set up periodic session refresh to prevent token expiry
    const refreshInterval = setInterval(async () => {
      if (isMounted) {
        try {
          // First check if we have a session before trying to refresh
          const { data: { session } } = await supabase.auth.getSession();
          if (!session) {
            return;
          }

          const { error } = await supabase.auth.refreshSession();
          if (error) {
            // If refresh fails due to invalid token, sign out silently
            const errorMessage = error.message?.toLowerCase() || '';
            if (errorMessage.includes('refresh') && errorMessage.includes('token')) {
              await supabase.auth.signOut();
              applyUser(null);
              setProfile(null);
              return;
            }
          }
        } catch {
          // Silently handle refresh errors
        }
      }
    }, 15 * 60 * 1000); // Refresh every 15 minutes (reduced frequency)

    return () => {
      isMounted = false;
      clearTimeout(timeoutId);
      subscription.unsubscribe();
      clearInterval(refreshInterval);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const signIn = useCallback(async (email: string, password: string) => {
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      // A fresh login restores the chat dock: closing it (X) hides it for the
      // rest of the login session only. Here — not in onAuthStateChange —
      // because SIGNED_IN also fires on tab refocus, and OAuth logins boot a
      // fresh document where the first event is INITIAL_SESSION (identical to
      // a refresh). The OAuth twin lives in oauth.ts.
      if (!error) setChatDockHidden(false);
      return { error };
    } catch (error) {
      return { error };
    }
  }, []);

  const signOut = useCallback(async () => {
    try {
      // Phone notifications (248): this device stops buzzing for this person
      // BEFORE the session ends (the DELETE needs it) — a shared phone must
      // not keep showing the last person's messages. Bounded: a slow push
      // service never holds the sign-out up.
      await Promise.race([
        disablePush().then(() => setIconBadge(0)),
        new Promise(resolve => setTimeout(resolve, 3000)),
      ]).catch(() => undefined);

      // Sign out from Supabase
      await supabase.auth.signOut();

      // Clear local state — the read cache and the device's copies included
      // (a shared phone must not paint the last person's feed or profile for
      // a moment).
      resetQueryCache();
      clearDevice();
      applyUser(null);
      setProfile(null);
      setProfileCheckedFor(null);

      // Force redirect to login page with full page reload to ensure clean state
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- sign-out must reload to guarantee clean state
      window.location.href = '/';
    } catch (error) {
      console.error('Error signing out:', error);
      // Even on error, try to redirect
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- sign-out error path must still reload to guarantee clean state
      window.location.href = '/';
    }
  }, [applyUser]);

  const updateProfile = useCallback(async (profileData: Partial<Profile>) => {
    if (!user) return { error: 'No user logged in' };

    try {
      const { error } = await supabase
        .from('profiles')
        .update(profileData)
        .eq('id', user.id);

      if (!error) {
        await fetchProfile(user.id);
      }

      return { error };
    } catch (error) {
      return { error };
    }
  }, [user, fetchProfile]);

  const userId = user?.id;
  const refreshProfile = useCallback(async () => {
    if (userId) {
      await fetchProfile(userId, true);
    }
  }, [userId, fetchProfile]);

  // One object per real change — every useAuth() consumer re-renders only
  // when something it could read actually changed.
  const profileChecked = !!user && profileCheckedFor === user.id;
  const value = useMemo<AuthContextType>(
    () => ({
      user,
      profile,
      loading,
      initialAuthCheckComplete,
      profileChecked,
      managedProfiles,
      isFamilyHelper,
      activeProfile,
      setActiveProfile,
      refreshManagedProfiles,
      signIn,
      signOut,
      updateProfile,
      refreshProfile,
    }),
    [
      user,
      profile,
      loading,
      initialAuthCheckComplete,
      profileChecked,
      managedProfiles,
      isFamilyHelper,
      activeProfile,
      setActiveProfile,
      refreshManagedProfiles,
      signIn,
      signOut,
      updateProfile,
      refreshProfile,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
}

/**
 * Co-posting (Family console, Phase 3): everything inside composes for ONE
 * managed athlete, for as long as it is mounted. The composer, its upload
 * queue and the sport sections read `activeProfile` exactly as they always
 * have; nothing outside this subtree changes, and nothing is remembered.
 * The server re-checks the guardian on every write, as before.
 */
export function ActingScope({ athlete, children }: { athlete: Profile | null; children: React.ReactNode }) {
  const outer = useContext(AuthContext);
  const value = useMemo(
    () => (outer && athlete ? { ...outer, activeProfile: athlete } : outer),
    [outer, athlete]
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}