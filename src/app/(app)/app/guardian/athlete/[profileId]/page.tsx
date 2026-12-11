'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import SectionInfo from '@/components/SectionInfo';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import dynamic from 'next/dynamic';
import type { Profile } from '@/lib/supabase';
import { isOptimizableImageSrc } from '@/lib/media/image-src';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/components/Toast';
import AppHeader from '@/components/AppHeader';
import ConfirmModal from '@/components/ConfirmModal';
import { FEATURE_FLAGS } from '@/lib/features';
import { FamilyAthleteHero, Fold, TabHeading, parseAthleteTab, type AthleteTab } from '@/components/family/athlete-page-bits';
import ControlsPanel from '@/components/family/ControlsPanel';
import SafetyPanel from '@/components/family/SafetyPanel';
import { RideLine, RidesLoadFailed, useRides } from '@/components/family/Rides';
import ShareCardControls from '@/components/family/ShareCardControls';
import ManagersPanel from '@/components/family/ManagersPanel';
import { ABILITY_LABEL, HELPER_CAP, MANAGER_ABILITIES, type ManagerAbility } from '@/lib/family/managers';
import RadioCard from '@/components/guardian/RadioCard';
import { RECRUITING_STATUSES, RECRUITING_STATUS_LABEL, parseRecruitingStatus, type RecruitingStatus } from '@/lib/recruiting/profile';
import { deviationFields, parseHouseholdPolicy, type HouseholdPolicy } from '@/lib/household-policy';
import { formatDisplayName, getInitials } from '@/lib/formatters';
import { transferStateChip } from '@/lib/transfer-ui';
import {
  buildSetupChecklist,
  consentChip,
  loginChip,
  type Chip,
} from '@/lib/guardian-rollup';
import {
  VISIBILITY_OPTIONS,
  MESSAGING_OPTIONS,
  COMMENT_MODERATION_OPTIONS,
  type Visibility,
  type MessagingPermission,
  type CommentModeration,
} from '@/lib/profile-privacy';
import type { ConsentState } from '@/lib/consent';
import { COPY } from '@/lib/copy';
import { MASKED_CONSENT_VERSIONS } from '@/lib/account-departure';
import FaIcon from '@/components/FaIcon';
import { faCamera } from '@/lib/icons/fa/camera';
import { faChevronLeft } from '@/lib/icons/fa/chevron-left';
import { faEnvelope } from '@/lib/icons/fa/envelope';
import { faPen } from '@/lib/icons/fa/pen';
import { faRotateRight } from '@/lib/icons/fa/rotate-right';
import { faSpinner } from '@/lib/icons/fa/spinner';
import { faUserPlus } from '@/lib/icons/fa/user-plus';
import { faCircle } from '@/lib/icons/fa/circle';
import { faCircleCheck } from '@/lib/icons/fa/circle-check';
import { faClock } from '@/lib/icons/fa/clock';

const EditProfileTabs = dynamic(() => import('@/components/EditProfileTabs'), { ssr: false });
const BlockedUsersList = dynamic(() => import('@/components/settings/BlockedUsersList'), { ssr: false });
const ContactsSection = dynamic(() => import('@/components/guardian/ContactsSection'), { ssr: false });

interface GuardianRow {
  user_id: string;
  /** 'guardian' or 'viewer' (view-only seat, Wave 8). */
  role: 'guardian' | 'viewer';
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  since: string | null;
  /** Co-managers (327). */
  abilities?: ManagerAbility[];
  label?: string | null;
  isYou?: boolean;
}

interface PendingInvite {
  id: string;
  invited_email: string;
  expires_at: string;
  grant_role?: 'guardian' | 'viewer';
}

interface FanProfile {
  id: string;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  handle: string | null;
}

interface FollowRequestRow {
  id: string;
  message: string | null;
  created_at: string;
  follower: FanProfile;
}

interface FollowerRow {
  id: string;
  created_at: string;
  follower: FanProfile;
}

interface TagRow {
  id: string;
  post_id: string;
  created_at: string;
  created_by: FanProfile | null;
}

interface ChildEvent {
  id: string;
  title: string;
  location: string | null;
  starts_at: string;
  ends_at: string;
  all_day: boolean;
  my_status?: string;
  is_organizer?: boolean;
}

// ── Per-athlete management ────────────────────────────────────────────────────
// One athlete's custody view: identity, live safety controls (the PATCH this
// page drives is the only way a guardian changes these after creation), and
// the doors into consent, login credentials, and transfer — pages that used
// to be reachable only from the creation funnel.

interface ConsoleAthlete {
  id: string;
  first_name: string | null;
  last_name: string | null;
  display_name: string | null;
  handle: string | null;
  avatar_url: string | null;
  /** Only a full guardian's row carries the date; every row carries the age. */
  dob?: string | null;
  age?: number | null;
  /** The server's own comparison with the household policy, for a row without a date. */
  deviations?: string[];
  jurisdiction: string | null;
  supervision_state: string | null;
  visibility: string | null;
  messaging_permission: string | null;
  comment_moderation: string | null;
  consentState: ConsentState;
  /** The consent version the guardian signed (Sep 24 2026) — decides what withdrawal keeps. */
  consentVersion?: string | null;
  hasLogin: boolean;
  pendingPostCount: number;
  pendingCommentCount?: number;
  activeTransfer: { state: string } | null;
}

const CHIP_TONES = {
  violet: 'bg-violet-100 dark:bg-violet-950/60 text-brand-fg-strong',
  amber: 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300',
  gray: 'bg-surface-sunken text-tertiary',
} as const;

function ChipPill({ chip }: { chip: Chip }) {
  return (
    <span className={`text-xs font-medium px-2.5 py-1 rounded-full shrink-0 ${CHIP_TONES[chip.tone]}`}>
      {chip.label}
    </span>
  );
}


export default function GuardianAthletePage() {
  const params = useParams();
  const router = useRouter();
  const profileId = params.profileId as string;
  const { user, profile: myProfile, loading, initialAuthCheckComplete, refreshManagedProfiles } = useAuth();
  const { showError, showNotice } = useToast();
  const [state, setState] = useState<'loading' | 'ready'>('loading');
  const [athlete, setAthlete] = useState<ConsoleAthlete | null>(null);
  // Household policy (Wave 4) — deviations recompute from LIVE athlete state
  // so the per-field chips track optimistic safety edits.
  const [householdPolicy, setHouseholdPolicy] = useState<HouseholdPolicy | null>(null);
  // Round D: a failed roster fetch is an ERROR, not "not one of your
  // athletes" — the two used to collapse into the same screen.
  const [loadError, setLoadError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  const [saving, setSaving] = useState(false);
  // The Controls panel writes the same three settings (a preset): one busy state between the two.
  const [controlsBusy, setControlsBusy] = useState(false);
  // Counts the guardian's own changes. A load that started before a change
  // must not put the older answer back over it (the iPhone "choice did not
  // stick" race, Dec 7 2026: sign-in can hand this page two `user` objects
  // for one person, and the second load landed on top of a fresh choice).
  const edits = useRef(0);
  const userId = user?.id ?? null;
  // ?contact= highlight for the escalation deep-link (Wave 3). Mount-only
  // window.location read — the feed ?create precedent, no Suspense wrap.
  const [highlightContactId, setHighlightContactId] = useState<string | null>(null);
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('contact');
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (id) setHighlightContactId(id);
  }, []);
  // Family console redesign (docs/specs/family-console.md, screen 2): with
  // the flag on, the sections below sit behind four tabs and fold rows.
  // Flag off, `show` is always true and `Fold` passes through — this page
  // renders exactly as before.
  const v2 = FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2;
  const [tab, setTab] = useState<AthleteTab>('controls');
  const show = (t: AthleteTab) => !v2 || tab === t;
  useEffect(() => {
    if (!v2) return;
    const q = new URLSearchParams(window.location.search);
    const wanted = parseAthleteTab(q.get('tab')) ?? (q.get('contact') ? 'people' : null);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (wanted) setTab(wanted);
  }, [v2]);
  // Danger zone (consent withdrawal = permanent deletion) — inline typed
  // confirm; this page used to send guardians to the credentials screen.
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  // Co-guardian lifecycle (Round 3): the custody links + pending invites.
  const [guardians, setGuardians] = useState<GuardianRow[]>([]);
  const [pendingInvites, setPendingInvites] = useState<PendingInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'guardian' | 'viewer'>('guardian');
  const [inviteBusy, setInviteBusy] = useState(false);
  // Co-managers (327): what an invited helper will be able to do.
  const [inviteAbilities, setInviteAbilities] = useState<ManagerAbility[]>([]);
  const [inviteLabel, setInviteLabel] = useState('');
  // Cancelling breaks a link that may already be in the other parent's
  // hands, and it sits one tap from "Get new link" — confirm it
  // (dummy-proofing round).
  const [cancelInviteTarget, setCancelInviteTarget] = useState<{ id: string; email: string } | null>(null);
  const [manualInviteUrl, setManualInviteUrl] = useState('');
  const [removeTarget, setRemoveTarget] = useState<GuardianRow | null>(null);
  const [removing, setRemoving] = useState(false);

  // Fans section (Round G): pending requests + accepted fans, guardian-side.
  const [followRequests, setFollowRequests] = useState<FollowRequestRow[]>([]);
  const [fans, setFans] = useState<FollowerRow[]>([]);
  const [followBusy, setFollowBusy] = useState<string | null>(null);
  const [removeFanTarget, setRemoveFanTarget] = useState<FollowerRow | null>(null);
  const [removingFan, setRemovingFan] = useState(false);

  // Edit profile (Round H): the standard editor modal in acting-as mode.
  const [editOpen, setEditOpen] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [childProfile, setChildProfile] = useState<Profile | null>(null);
  // Recruiting (R1): a guardian decision for a supervised athlete — the
  // same gated PATCH the edit modal uses; the console only flips the gate.
  const [recruitingBusy, setRecruitingBusy] = useState(false);

  const refreshChildProfile = useCallback(async () => {
    try {
      const res = await fetch(`/api/profile?id=${profileId}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.profile) setChildProfile(data.profile as Profile);
    } catch {
      // modal keeps its current seed — next open refetches
    }
  }, [profileId]);

  // Tags (Round H): what the child is tagged in, with guardian remove.
  const [tags, setTags] = useState<TagRow[]>([]);
  const [removeTagTarget, setRemoveTagTarget] = useState<TagRow | null>(null);
  const [removingTag, setRemovingTag] = useState(false);

  const refetchTags = useCallback(async () => {
    try {
      const res = await fetch(`/api/tags?profileId=${profileId}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) setTags(data.tags ?? []);
    } catch {
      // informational section — never break the page
    }
  }, [profileId]);

  // Calendar (Round I): read-only view of the child's next two weeks.
  const [childEvents, setChildEvents] = useState<ChildEvent[]>([]);
  // Family console (329): who is taking them to each event.
  const rides = useRides(profileId, childEvents.filter(e => !e.all_day).map(e => e.id), FEATURE_FLAGS.FEATURE_FAMILY_CONSOLE_V2 && athlete?.supervision_state === 'supervised');
  const [decliningId, setDecliningId] = useState<string | null>(null);

  const refetchCalendar = useCallback(async () => {
    try {
      const from = new Date();
      const to = new Date(Date.now() + 14 * 86_400_000);
      const res = await fetch(
        `/api/calendar/events?from=${from.toISOString()}&to=${to.toISOString()}&targetProfileId=${profileId}`
      );
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        // The overlay entries (completed activities) lack my_status — the
        // schedule card shows real events only.
        setChildEvents(
          ((data.events ?? []) as ChildEvent[]).filter(ev => ev.my_status !== undefined)
        );
      }
    } catch {
      // informational section — never break the page
    }
  }, [profileId]);

  const declineEvent = async (ev: ChildEvent) => {
    if (decliningId) return;
    setDecliningId(ev.id);
    try {
      const res = await fetch(`/api/calendar/events/${ev.id}/respond`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'declined', targetProfileId: profileId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not decline');
      showNotice('Declined', 'The organizer will see the change.');
      refetchCalendar();
    } catch (err) {
      showError('Something went wrong', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setDecliningId(null);
    }
  };

  const refetchFans = useCallback(async () => {
    try {
      const [reqRes, fanRes] = await Promise.all([
        fetch(`/api/followers?type=requests&profileId=${profileId}`),
        fetch(`/api/followers?type=followers&profileId=${profileId}`),
      ]);
      const reqData = await reqRes.json().catch(() => ({}));
      const fanData = await fanRes.json().catch(() => ({}));
      if (reqRes.ok) setFollowRequests(reqData.requests ?? []);
      if (fanRes.ok) setFans(fanData.followers ?? []);
    } catch {
      // informational section — never break the page
    }
  }, [profileId]);

  const refetchGuardians = useCallback(async () => {
    try {
      const res = await fetch(`/api/guardian/athletes/${profileId}/guardians`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setGuardians(data.guardians ?? []);
        setPendingInvites(data.pendingInvites ?? []);
      }
    } catch {
      // The section is informational — a failed load must not break the page.
    }
  }, [profileId]);

  useEffect(() => {
    if (!loading && initialAuthCheckComplete && !user) router.replace('/');
  }, [user, loading, initialAuthCheckComplete, router]);

  useEffect(() => {
    if (!userId || !profileId) return;
    let cancelled = false;
    const editsAtStart = edits.current;
    (async () => {
      try {
        const res = await fetch('/api/guardian/athletes', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not load');
        if (cancelled) return;
        const found = (data.athletes ?? []).find((a: ConsoleAthlete) => a.id === profileId) ?? null;
        // Changed while this was on the wire: what is on screen is newer.
        setAthlete(current => (current && edits.current !== editsAtStart ? current : found));
        setHouseholdPolicy(parseHouseholdPolicy(data.policy));
        setLoadError(false);
      } catch {
        if (!cancelled) { setAthlete(null); setLoadError(true); }
      } finally {
        if (!cancelled) setState('ready');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, profileId, retryKey]);

  useEffect(() => {
    if (!userId || !profileId) return;
    // Inlined cancellable IIFE (house pattern) — the async hop also keeps the
    // set-state-in-effect rule honest about no synchronous setState here.
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/guardian/athletes/${profileId}/guardians`);
        const data = await res.json().catch(() => ({}));
        if (cancelled || !res.ok) return;
        setGuardians(data.guardians ?? []);
        setPendingInvites(data.pendingInvites ?? []);
      } catch {
        // informational section — never break the page
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [userId, profileId]);

  useEffect(() => {
    if (!userId || !profileId) return;
    // Async hop (house pattern) — keeps set-state-in-effect honest about no
    // synchronous setState on the effect path.
    (async () => {
      await Promise.all([refetchFans(), refetchTags(), refetchCalendar()]);
    })();
  }, [userId, profileId, refetchFans, refetchTags, refetchCalendar]);

  const openEditProfile = async () => {
    if (editLoading) return;
    setEditLoading(true);
    try {
      const res = await fetch(`/api/profile?id=${profileId}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.profile) throw new Error(data.error || 'Could not load the profile');
      setChildProfile(data.profile as Profile);
      setEditOpen(true);
    } catch (err) {
      showError('Something went wrong', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setEditLoading(false);
    }
  };

  const removeTag = async () => {
    if (!removeTagTarget || removingTag) return;
    setRemovingTag(true);
    try {
      const res = await fetch(`/api/tags?tagId=${removeTagTarget.id}`, { method: 'DELETE' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not remove this tag');
      setRemoveTagTarget(null);
      refetchTags();
    } catch (err) {
      showError('Something went wrong', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setRemovingTag(false);
    }
  };

  const decideFollowRequest = async (row: FollowRequestRow, action: 'accept' | 'reject') => {
    if (followBusy) return;
    setFollowBusy(row.id);
    try {
      const res = await fetch('/api/followers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, followId: row.id, profileId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the request');
      refetchFans();
    } catch (err) {
      showError('Something went wrong', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setFollowBusy(null);
    }
  };

  const removeFan = async () => {
    if (!removeFanTarget || removingFan) return;
    setRemovingFan(true);
    try {
      const res = await fetch('/api/follow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'remove_fan',
          fanId: removeFanTarget.follower.id,
          targetProfileId: profileId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not remove this fan');
      setRemoveFanTarget(null);
      refetchFans();
    } catch (err) {
      showError('Something went wrong', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setRemovingFan(false);
    }
  };

  const submitInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (inviteBusy || !inviteEmail.trim()) return;
    setInviteBusy(true);
    setManualInviteUrl('');
    try {
      const res = await fetch(`/api/guardian/athletes/${profileId}/guardians`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: inviteEmail.trim(), role: inviteRole, ...(v2 && inviteRole === 'viewer' ? { abilities: inviteAbilities, label: inviteLabel } : {}) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send the invite');
      setInviteEmail('');
      if (data.emailSent) {
        showNotice('Invite sent', 'They have 7 days to accept.');
      } else {
        // Send failed OR SMTP unset — either way the URL is the reliable
        // channel; never claim a configuration problem we can't see.
        setManualInviteUrl(data.inviteUrl ?? '');
        showNotice('Invite created', "We couldn't email it — share the link below.");
      }
      refetchGuardians();
    } catch (err) {
      showError('Invite failed', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setInviteBusy(false);
    }
  };

  const [avatarBusy, setAvatarBusy] = useState(false);
  const uploadAthleteAvatar = async (file: File) => {
    if (!athlete || avatarBusy) return;
    setAvatarBusy(true);
    try {
      // Direct to storage (Nov 2 2026): the one profile photo uploader, acting for the athlete.
      const { uploadProfilePhoto } = await import('@/lib/profiles/photo-upload-client');
      const data = await uploadProfilePhoto('avatar', { file, source: null, recipe: null, sameSource: false }, athlete.id);
      setAthlete({ ...athlete, avatar_url: data.avatar_url ?? athlete.avatar_url });
      void refreshManagedProfiles();
    } catch (e) {
      showError('Photo not updated', e instanceof Error ? e.message : 'Please try again');
    } finally {
      setAvatarBusy(false);
    }
  };

  // Cancel + re-invite the same address; the POST returns the fresh URL,
  // which the manual-link block displays (component state — a refresh loses
  // it, hence the affordance instead of trying to re-derive a token).
  const regenInvite = async (inviteId: string, email: string) => {
    if (inviteBusy) return;
    setInviteBusy(true);
    try {
      await fetch(`/api/guardian/athletes/${profileId}/guardians`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteId }),
      });
      const res = await fetch(`/api/guardian/athletes/${profileId}/guardians`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not create a new link');
      setManualInviteUrl(data.inviteUrl ?? '');
      showNotice('New link ready', data.emailSent ? 'Also emailed to them.' : 'Share the link below.');
      refetchGuardians();
    } catch (err) {
      showError('Could not get a new link', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setInviteBusy(false);
    }
  };

  const cancelInvite = async (inviteId: string) => {
    try {
      const res = await fetch(`/api/guardian/athletes/${profileId}/guardians`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ inviteId }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not cancel the invite');
      refetchGuardians();
    } catch (err) {
      showError('Cancel failed', err instanceof Error ? err.message : 'Please try again');
    }
  };

  const confirmRemove = async () => {
    if (!removeTarget || removing) return;
    setRemoving(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${profileId}/guardians`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ guardianUserId: removeTarget.user_id }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not remove the guardian');
      const removedSelf = removeTarget.user_id === user?.id;
      setRemoveTarget(null);
      // "Both must agree": nothing was removed yet.
      if (data.waiting) {
        showNotice('Sent to the other guardian', 'They are removed when a guardian agrees.');
        return;
      }
      if (removedSelf) {
        // No longer a guardian of this profile — the console is the way out.
        router.replace('/app/guardian');
        return;
      }
      refetchGuardians();
    } catch (err) {
      showError('Remove failed', err instanceof Error ? err.message : 'Please try again');
    } finally {
      setRemoving(false);
    }
  };

  // Same typed-confirm contract as the credentials page's danger zone: the
  // server re-checks confirmHandle, this gate just keeps the button honest.
  const expectedDeleteConfirm = (athlete?.handle || athlete?.first_name || '').toLowerCase();
  const deleteConfirmMatches =
    !!expectedDeleteConfirm &&
    deleteConfirm.trim().toLowerCase().replace(/^@/, '') === expectedDeleteConfirm;

  const handleDelete = async () => {
    setDeleteError('');
    setDeleteBusy(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${profileId}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmHandle: deleteConfirm }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setDeleteError(data.error || 'Could not delete the profile.'); return; }
      await refreshManagedProfiles();
      showNotice('Deletion scheduled', 'The profile is hidden now and permanently deleted in 30 days. Restore it from the console until then.');
      router.replace('/app/guardian');
    } catch {
      setDeleteError('Could not delete the profile. Please try again.');
    } finally {
      setDeleteBusy(false);
    }
  };

  // Optimistic safety change with revert — the 403 consent-gate message from
  // the server is surfaced verbatim so the guardian learns the WHY.
  const applySafety = async (patch: {
    visibility?: Visibility;
    messaging_permission?: MessagingPermission;
    comment_moderation?: CommentModeration;
  }) => {
    if (!athlete || saving || controlsBusy) return;
    const before = athlete;
    edits.current += 1;
    setAthlete({ ...athlete, ...patch });
    setSaving(true);
    try {
      const res = await fetch(`/api/guardian/athletes/${athlete.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the change');
    } catch (e) {
      // Only the fields this change touched go back.
      const undo = Object.fromEntries(Object.keys(patch).map(k => [k, before[k as keyof typeof before]]));
      setAthlete(a => (a ? { ...a, ...undo } : a));
      showError('Not saved', e instanceof Error ? e.message : 'Please try again');
    } finally {
      setSaving(false);
    }
  };

  if (!FEATURE_FLAGS.FEATURE_GUARDIAN_PROFILES || loading || !initialAuthCheckComplete || !user) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-brand"></div>
      </div>
    );
  }

  const name = athlete
    ? formatDisplayName(athlete.first_name, null, athlete.last_name, athlete.display_name)
    : '';
  const transferred = athlete?.supervision_state === 'self';
  // Live deviation set (Wave 4): recomputed per render from current state.
  // A row without the date (a view-only seat) cannot change a setting, so the
  // server's own list from the load stays true.
  const deviating: string[] = !athlete
    ? []
    : athlete.dob
      ? deviationFields(
          {
            visibility: athlete.visibility,
            messaging_permission: athlete.messaging_permission,
            comment_moderation: athlete.comment_moderation,
            dob: athlete.dob,
            jurisdiction: athlete.jurisdiction,
          },
          householdPolicy
        )
      : athlete.deviations ?? [];

  return (
    <div className="min-h-screen bg-canvas">
      <AppHeader showSearch={false} />
      <main className="max-w-2xl mx-auto px-4 py-8">
        {!v2 && (
        <Link
          href="/app/guardian"
          className="inline-flex items-center gap-2 text-sm font-semibold text-brand-fg-strong hover:text-violet-800 dark:hover:text-violet-300 mb-4 min-h-[44px]"
        >
          <FaIcon icon={faChevronLeft} className="text-xs" />
          Family console
        </Link>
        )}

        {state === 'loading' ? (
          <div className="animate-spin rounded-full h-10 w-10 border-b-2 border-brand mx-auto my-12"></div>
        ) : loadError ? (
          <div className="bg-surface border border-border rounded-lg p-6 text-center">
            <h1 className="text-h3 font-bold text-primary mb-2">Couldn&apos;t load this athlete</h1>
            <p role="alert" className="text-sm text-tertiary mb-4">
              Something went wrong on our side — your athletes are unaffected.
            </p>
            <button
              type="button"
              onClick={() => { setState('loading'); setRetryKey(k => k + 1); }}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] bg-brand text-white rounded-lg font-semibold hover:bg-brand-hover"
            >
              <FaIcon icon={faRotateRight} className="text-xs" />
              Try again
            </button>
          </div>
        ) : !athlete ? (
          <div className="bg-surface border border-border rounded-lg p-6 text-center">
            <h1 className="text-h3 font-bold text-primary mb-2">Not one of your athletes</h1>
            <p className="text-sm text-tertiary mb-4">
              This profile isn&apos;t managed by your account.
            </p>
            <Link
              href="/app/guardian"
              className="inline-flex items-center px-4 py-2 min-h-[44px] bg-brand text-white rounded-lg font-semibold hover:bg-brand-hover"
            >
              Back to the console
            </Link>
          </div>
        ) : (
          <>
            {/* Identity */}
            {v2 ? (
              <FamilyAthleteHero
                athlete={athlete}
                transferred={transferred}
                waiting={athlete.pendingPostCount + (athlete.pendingCommentCount ?? 0)}
                tab={tab}
                onTab={setTab}
                avatarBusy={avatarBusy}
                onPickPhoto={uploadAthleteAvatar}
                editLoading={editLoading}
                onEditProfile={openEditProfile}
              />
            ) : (
            <div className="flex items-center gap-4 mb-6">
              <div className="relative w-16 h-16 rounded-full overflow-hidden bg-violet-100 dark:bg-violet-950/60 flex items-center justify-center shrink-0">
                {athlete.avatar_url ? (
                  <Image
                    src={athlete.avatar_url}
                    alt=""
                    fill
                    sizes="64px"
                    className="object-cover"
                    unoptimized={!isOptimizableImageSrc(athlete.avatar_url)}
                  />
                ) : (
                  <span className="text-lg font-semibold text-brand-fg-strong">{getInitials(name)}</span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-bold text-primary truncate">{name}</h1>
                <p className="text-sm text-muted truncate">
                  {athlete.handle && <>@{athlete.handle} · </>}
                  {athlete.age != null && <>{athlete.age} · </>}
                  {transferred ? 'Transferred' : 'Supervised'}
                </p>
                {/* Acting-as parity (Round C): children created here have no
                    photo and can't take their own — the guardian sets it. */}
                {!transferred && (
                  <div className="flex flex-wrap items-center gap-x-4">
                    <label className={`inline-flex items-center gap-1.5 mt-1 text-xs font-semibold cursor-pointer min-h-[32px] ${avatarBusy ? 'text-muted' : 'text-brand-fg-strong hover:text-violet-800 dark:hover:text-violet-300'}`}>
                      <FaIcon icon={avatarBusy ? faSpinner : faCamera} spin={avatarBusy ? true : false} className="text-[11px]" />
                      {athlete.avatar_url ? 'Change photo' : 'Add a photo'}
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        className="sr-only"
                        disabled={avatarBusy}
                        onChange={e => {
                          const f = e.target.files?.[0];
                          if (f) uploadAthleteAvatar(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    {/* Capture sibling (capture-everywhere round): the
                        guardian photographs the athlete, so rear camera.
                        Broad accept on purpose — capture + narrow MIME is
                        unreliable on Android; the upload route re-checks. */}
                    <label className={`inline-flex items-center gap-1.5 mt-1 text-xs font-semibold cursor-pointer min-h-[32px] ${avatarBusy ? 'text-muted' : 'text-brand-fg-strong hover:text-violet-800 dark:hover:text-violet-300'}`}>
                      <FaIcon icon={faCamera} className="text-[11px]" />
                      Take photo
                      <input
                        type="file"
                        accept="image/*"
                        capture="environment"
                        className="sr-only"
                        disabled={avatarBusy}
                        onChange={e => {
                          const f = e.target.files?.[0];
                          if (f) uploadAthleteAvatar(f);
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      onClick={openEditProfile}
                      disabled={editLoading}
                      className={`inline-flex items-center gap-1.5 mt-1 text-xs font-semibold min-h-[32px] ${editLoading ? 'text-muted' : 'text-brand-fg-strong hover:text-violet-800 dark:hover:text-violet-300'}`}
                    >
                      <FaIcon icon={editLoading ? faSpinner : faPen} spin={editLoading ? true : false} className="text-[11px]" />
                      Edit profile
                    </button>
                  </div>
                )}
              </div>
            </div>
            )}

            {transferred ? (
              <div className="bg-surface border border-border rounded-lg p-6 text-sm text-tertiary">
                This account has been handed over to its owner. They control
                their own settings now.
              </div>
            ) : (
              <>
                {/* Setup checklist (Round J): disappears once complete. */}
                {(() => {
                  const steps = buildSetupChecklist(athlete.consentState, athlete.hasLogin, athlete.id);
                  if (!steps) return null;
                  return (
                    <section className="bg-brand-soft border border-violet-200 dark:border-violet-800 rounded-lg p-5 mb-4">
                      <h2 className="text-base font-bold text-violet-900 dark:text-violet-200 mb-3">
                        Finish setting up
                      </h2>
                      <ul className="space-y-2">
                        {steps.map(step => (
                          <li key={step.key} className="flex items-center gap-2.5 text-sm">
                            <FaIcon
                                icon={step.state === 'done' ? faCircleCheck : step.state === 'waiting' ? faClock : faCircle}
                                className={step.state === 'done' ? 'text-green-600 dark:text-green-400' : step.state === 'waiting' ? 'text-amber-600 dark:text-amber-400' : 'text-violet-300 dark:text-violet-700'}
                              />
                            {step.href && step.state !== 'done' ? (
                              <Link
                                href={step.href}
                                className="text-violet-900 dark:text-violet-200 font-medium hover:underline min-h-[32px] inline-flex items-center"
                              >
                                {step.label}
                              </Link>
                            ) : (
                              <span className={step.state === 'done' ? 'text-tertiary' : 'text-violet-900 dark:text-violet-200'}>
                                {step.label}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  );
                })()}

                {/* Family console Controls (Phase 2): how involved the guardian is. */}
                {v2 && show('controls') && (
                  <>
                    <SafetyPanel
                      athleteId={athlete.id}
                      firstName={athlete.first_name || 'them'}
                      part="lock"
                      canEdit
                      onProfileChanged={patch => { edits.current += 1; setAthlete(a => (a ? { ...a, ...(patch as Partial<typeof a>) } : a)); }}
                    />
                    <ControlsPanel
                      athleteId={athlete.id}
                      firstName={athlete.first_name || 'them'}
                      age={athlete.age ?? null}
                      guardianFirstName={myProfile?.first_name || 'Your guardian'}
                      canEdit
                      held={saving}
                      onBusyChange={setControlsBusy}
                      visibility={athlete.visibility}
                      messagingPermission={athlete.messaging_permission}
                      onSafetyChanged={patch => { edits.current += 1; setAthlete(a => (a ? { ...a, ...(patch as Partial<typeof a>) } : a)); }}
                    />
                    <SafetyPanel athleteId={athlete.id} firstName={athlete.first_name || 'them'} part="rows" canEdit />
                    <TabHeading>Everyone else</TabHeading>
                  </>
                )}
                {/* Safety */}
                {show('controls') && (
                <section className="bg-surface border border-border rounded-lg p-5 mb-4">
                  <SectionInfo as="h2" heading="Safety" headingClassName="text-base font-bold text-primary" dense className="mb-4">
                    <p>How the outside world can reach {athlete.first_name || 'this athlete'}. Changes apply immediately.</p>
                  </SectionInfo>
                  <Fold on={v2} label={`Who sees ${athlete.first_name || 'them'}`} value={athlete.visibility === 'public' ? 'Everyone' : 'Approved fans'}>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <h3 className="text-sm font-semibold text-secondary">Profile visibility</h3>
                    {deviating.includes('visibility') && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-sunken text-tertiary">
                        Differs from household
                      </span>
                    )}
                  </div>
                  <div className="space-y-2 mb-5">
                    {VISIBILITY_OPTIONS.map(option => (
                      <RadioCard
                        key={option.value}
                        option={option}
                        selected={athlete.visibility === option.value}
                        disabled={saving || controlsBusy}
                        onSelect={v => applySafety({ visibility: v })}
                      />
                    ))}
                  </div>
                  </Fold>
                  <Fold on={v2} label="Who can message" value={MESSAGING_OPTIONS.find(o => o.value === athlete.messaging_permission)?.label ?? 'Nobody'}>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <h3 className="text-sm font-semibold text-secondary">Who can send messages</h3>
                    {deviating.includes('messaging_permission') && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-sunken text-tertiary">
                        Differs from household
                      </span>
                    )}
                  </div>
                  <div className="space-y-2 mb-5">
                    {MESSAGING_OPTIONS.map(option => (
                      <RadioCard
                        key={option.value}
                        option={option}
                        selected={athlete.messaging_permission === option.value}
                        disabled={saving || controlsBusy}
                        onSelect={v => applySafety({ messaging_permission: v })}
                      />
                    ))}
                  </div>
                  </Fold>
                  {/* With the redesign on, Comments is a row in Controls above. */}
                  {!v2 && (<Fold on={v2} label="Comments" value={(athlete.comment_moderation ?? 'held') === 'instant' ? 'Instant' : 'You review'}>
                  <div className="flex flex-wrap items-center gap-2 mb-2">
                    <h3 className="text-sm font-semibold text-secondary">Comments they write</h3>
                    {deviating.includes('comment_moderation') && (
                      <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-sunken text-tertiary">
                        Differs from household
                      </span>
                    )}
                  </div>
                  <div className="space-y-2">
                    {COMMENT_MODERATION_OPTIONS.map(option => (
                      <RadioCard
                        key={option.value}
                        option={option}
                        selected={(athlete.comment_moderation ?? 'held') === option.value}
                        disabled={saving || controlsBusy}
                        onSelect={v => applySafety({ comment_moderation: v })}
                      />
                    ))}
                  </div>
                  </Fold>)}
                </section>
                )}

                {v2 && show('people') && <TabHeading>Who&apos;s around {athlete.first_name || 'them'}</TabHeading>}
                {/* Fans (Round G): either the athlete or a guardian decides */}
                {show('people') && (<Fold on={v2} label="Fans" value={fans.length} badge={followRequests.length > 0 ? `${followRequests.length} new` : null} defaultOpen={followRequests.length > 0}>
                <section className="bg-surface border border-border rounded-lg p-5 mb-4">
                  <SectionInfo as="h2" heading="Fans" headingClassName="text-base font-bold text-primary" dense className="mb-4">
                    <p>Who follows {athlete.first_name || 'this athlete'}. You and they can both approve requests; only you can remove a fan.</p>
                  </SectionInfo>

                  {followRequests.length > 0 && (
                    <>
                      <h3 className="text-sm font-semibold text-secondary mb-2">
                        Waiting for approval
                      </h3>
                      <ul className="space-y-2 mb-5">
                        {followRequests.map(row => {
                          const name = formatDisplayName(
                            row.follower.first_name, row.follower.middle_name,
                            row.follower.last_name, row.follower.full_name
                          );
                          return (
                            <li key={row.id} className="flex items-center gap-3 border border-border rounded-lg p-3">
                              <div className="relative w-9 h-9 rounded-full overflow-hidden bg-violet-100 dark:bg-violet-950/60 flex items-center justify-center shrink-0">
                                {row.follower.avatar_url ? (
                                  <Image
                                    src={row.follower.avatar_url}
                                    alt=""
                                    fill
                                    sizes="36px"
                                    className="object-cover"
                                    unoptimized={!isOptimizableImageSrc(row.follower.avatar_url)}
                                  />
                                ) : (
                                  <span className="text-xs font-semibold text-brand-fg-strong">{getInitials(name)}</span>
                                )}
                              </div>
                              <div className="flex-grow min-w-0">
                                <p className="text-sm font-medium text-primary truncate">{name}</p>
                                {row.follower.handle && (
                                  <p className="text-xs text-muted truncate">@{row.follower.handle}</p>
                                )}
                                {row.message && (
                                  <p className="text-xs text-tertiary truncate">“{row.message}”</p>
                                )}
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  disabled={followBusy === row.id}
                                  onClick={() => decideFollowRequest(row, 'accept')}
                                  className="px-3 py-2 min-h-[44px] inline-flex items-center bg-brand hover:bg-brand-hover text-white rounded-lg text-sm font-semibold transition-colors disabled:opacity-50"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={followBusy === row.id}
                                  onClick={() => decideFollowRequest(row, 'reject')}
                                  className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50"
                                >
                                  Decline
                                </button>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </>
                  )}

                  <h3 className="text-sm font-semibold text-secondary mb-2">
                    Current fans{fans.length > 0 ? ` (${fans.length})` : ''}
                  </h3>
                  {fans.length === 0 ? (
                    <p className="text-sm text-muted">No fans yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {fans.map(row => {
                        const name = formatDisplayName(
                          row.follower.first_name, row.follower.middle_name,
                          row.follower.last_name, row.follower.full_name
                        );
                        return (
                          <li key={row.id} className="flex items-center gap-3 border border-border rounded-lg p-3">
                            <div className="relative w-9 h-9 rounded-full overflow-hidden bg-violet-100 dark:bg-violet-950/60 flex items-center justify-center shrink-0">
                              {row.follower.avatar_url ? (
                                <Image
                                  src={row.follower.avatar_url}
                                  alt=""
                                  fill
                                  sizes="36px"
                                  className="object-cover"
                                  unoptimized={!isOptimizableImageSrc(row.follower.avatar_url)}
                                />
                              ) : (
                                <span className="text-xs font-semibold text-brand-fg-strong">{getInitials(name)}</span>
                              )}
                            </div>
                            <div className="flex-grow min-w-0">
                              <p className="text-sm font-medium text-primary truncate">{name}</p>
                              {row.follower.handle && (
                                <p className="text-xs text-muted truncate">@{row.follower.handle}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              onClick={() => setRemoveFanTarget(row)}
                              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors shrink-0"
                            >
                              Remove
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
                </Fold>)}

                {/* Tags (Round H): visibility + veto — see what the child is
                    tagged in, remove any of it. */}
                {show('people') && (<Fold on={v2} label="Tagged in" value={tags.length}>
                <section className="bg-surface border border-border rounded-lg p-5 mb-4">
                  <SectionInfo as="h2" heading="Tags" headingClassName="text-base font-bold text-primary" dense className="mb-4">
                    <p>Posts {athlete.first_name || 'this athlete'} is tagged in. You&apos;re notified when someone new tags them.</p>
                  </SectionInfo>
                  {tags.length === 0 ? (
                    <p className="text-sm text-muted">No active tags.</p>
                  ) : (
                    <ul className="space-y-2">
                      {tags.map(tag => {
                        const tagger = tag.created_by
                          ? formatDisplayName(
                              tag.created_by.first_name, tag.created_by.middle_name,
                              tag.created_by.last_name, tag.created_by.full_name
                            )
                          : 'Someone';
                        return (
                          <li key={tag.id} className="flex items-center gap-3 border border-border rounded-lg p-3">
                            <div className="flex-grow min-w-0">
                              <p className="text-sm font-medium text-primary truncate">
                                Tagged by {tagger}
                              </p>
                              <p className="text-xs text-muted">
                                {new Date(tag.created_at).toLocaleDateString()}
                              </p>
                            </div>
                            <Link
                              href={`/feed?post=${tag.post_id}`}
                              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors shrink-0"
                            >
                              View post
                            </Link>
                            <button
                              type="button"
                              onClick={() => setRemoveTagTarget(tag)}
                              className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors shrink-0"
                            >
                              Remove
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
                </Fold>)}

                {/* Contacts roster (Wave 3): who they talk to — before the
                    block list, so the narrative reads "who → who's blocked". */}
                {show('people') && (<Fold on={v2} label="Talks with" defaultOpen={!!highlightContactId}>
                <ContactsSection
                  profileId={athlete.id}
                  subjectName={athlete.first_name || 'this athlete'}
                  highlightId={highlightContactId}
                />
                </Fold>)}

                {/* Recruiting (R1): the gate is the guardian's call; the details
                    (school, GPA, notes) live in Edit profile, acting as. */}
                {show('controls') && (<Fold on={v2} label="Recruiting" value={RECRUITING_STATUS_LABEL[parseRecruitingStatus(childProfile?.recruiting_status)]}>
                <section className="bg-surface border border-border rounded-lg p-5 mb-4" data-guardian-recruiting={parseRecruitingStatus(childProfile?.recruiting_status)}>
                  <SectionInfo as="h2" heading="Recruiting" headingClassName="text-base font-bold text-primary" dense className="mb-4">
                    <p>Whether coaches and scouts can see {athlete.first_name || 'this athlete'}&apos;s recruiting card (school, grad year, academics). Only you can change this; the details are edited in their profile.</p>
                  </SectionInfo>
                  <div className="space-y-2" role="radiogroup" aria-label="Recruiting status">
                    {RECRUITING_STATUSES.map(value => (
                      <RadioCard<RecruitingStatus>
                        key={value}
                        option={{
                          value,
                          label: RECRUITING_STATUS_LABEL[value],
                          description:
                            value === 'closed'
                              ? 'Nothing recruiting-related shows anywhere.'
                              : value === 'open'
                                ? 'The card shows on their profile and scouts can find them.'
                                : 'Shows where they landed; scouts still see the card.',
                        }}
                        selected={parseRecruitingStatus(childProfile?.recruiting_status) === value}
                        disabled={recruitingBusy}
                        onSelect={async next => {
                          if (parseRecruitingStatus(childProfile?.recruiting_status) === next) return;
                          setRecruitingBusy(true);
                          try {
                            const res = await fetch(`/api/profile/${profileId}/recruiting`, {
                              method: 'PATCH',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({ status: next }),
                            });
                            if (!res.ok) {
                              const err = await res.json().catch(() => ({}));
                              throw new Error(err.error || 'Could not update recruiting');
                            }
                            await refreshChildProfile();
                          } catch (err) {
                            showError('Recruiting', err instanceof Error ? err.message : 'Could not update recruiting');
                          } finally {
                            setRecruitingBusy(false);
                          }
                        }}
                      />
                    ))}
                  </div>
                  {v2 && athlete.supervision_state === 'supervised' && (
                    <ShareCardControls athleteId={athlete.id} firstName={athlete.first_name || 'your athlete'} />
                  )}
                </section>
                </Fold>)}

                {/* Blocked users (Round I): per-contact protection */}
                {show('people') && (<Fold on={v2} label="Blocked">
                <section className="bg-surface border border-border rounded-lg p-5 mb-4">
                  <SectionInfo as="h2" heading="Blocked users" headingClassName="text-base font-bold text-primary" dense className="mb-4">
                    <p>People blocked here can&apos;t message {athlete.first_name || 'this athlete'}; blocking also closes any conversation they had.</p>
                  </SectionInfo>
                  <BlockedUsersList
                    profileId={athlete.id}
                    canAdd
                    subjectName={athlete.first_name || 'this athlete'}
                  />
                </section>
                </Fold>)}

                {v2 && show('people') && (
                  <p className="mt-3 px-1 text-xs text-muted">You see who and how often, never what was said.</p>
                )}
                {v2 && show('schedule') && <TabHeading>Next two weeks</TabHeading>}
                {v2 && show('schedule') && <RidesLoadFailed rides={rides} />}
                {/* Calendar (Round I): read-only schedule + decline */}
                {show('schedule') && (
                  <section className="bg-surface border border-border rounded-lg p-5 mb-4">
                    <SectionInfo as="h2" heading="Calendar" headingClassName="text-base font-bold text-primary" dense className="mb-4">
                      <p>{athlete.first_name || 'This athlete'}&apos;s next two weeks. You&apos;re notified when someone invites them; you can decline for them. Your own calendar sync link includes their events too.</p>
                    </SectionInfo>
                    {childEvents.length === 0 ? (
                      <p className="text-sm text-muted">Nothing scheduled in the next two weeks.</p>
                    ) : (
                      <ul className="space-y-2">
                        {childEvents.map(ev => (
                          <li key={ev.id} className="border border-border rounded-lg p-3">
                            <div className="flex items-center gap-3">
                            <div className="flex-grow min-w-0">
                              <p className="text-sm font-medium text-primary truncate">{ev.title}</p>
                              <p className="text-xs text-muted truncate">
                                {new Date(ev.starts_at).toLocaleString(undefined, {
                                  weekday: 'short', month: 'short', day: 'numeric',
                                  ...(ev.all_day ? {} : { hour: 'numeric', minute: '2-digit' }),
                                })}
                                {ev.location ? ` · ${ev.location}` : ''}
                                {ev.is_organizer
                                  ? ' · organizer'
                                  : ev.my_status === 'invited'
                                  ? ' · invited'
                                  : ev.my_status === 'accepted'
                                  ? ' · going'
                                  : ev.my_status === 'maybe'
                                  ? ' · maybe'
                                  : ''}
                              </p>
                            </div>
                            {!ev.is_organizer && ev.my_status !== 'declined' && (
                              <button
                                type="button"
                                disabled={decliningId === ev.id}
                                onClick={() => declineEvent(ev)}
                                className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors disabled:opacity-50 shrink-0"
                              >
                                {decliningId === ev.id ? 'Declining…' : 'Decline'}
                              </button>
                            )}
                            </div>
                            {v2 && athlete.supervision_state === 'supervised' && !ev.all_day && ev.my_status !== 'declined' && (
                              <RideLine rides={rides} eventId={ev.id} firstName={athlete.first_name || 'them'} />
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                )}

                {v2 && show('schedule') && athlete.supervision_state === 'supervised' && (
                  <SafetyPanel athleteId={athlete.id} firstName={athlete.first_name || 'them'} part="schedule" canEdit />
                )}
                {v2 && show('schedule') && (
                  <Link href="/explore" className="ea-surface flex min-h-[52px] items-center justify-center rounded-2xl px-4 text-sm font-semibold text-brand-fg">
                    Find a club or league
                  </Link>
                )}
                {v2 && show('account') && <TabHeading>Account</TabHeading>}
                {/* Consent */}
                {show('account') && (
                <section className="bg-surface border border-border rounded-lg p-5 mb-4 flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="text-base font-bold text-primary mb-1">Consent</h2>
                    <ChipPill chip={consentChip(athlete.consentState)} />
                  </div>
                  <Link
                    href={`/app/guardian/consent/${athlete.id}`}
                    className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
                  >
                    {athlete.consentState === 'approved' ? 'View consent' : 'Complete consent'}
                  </Link>
                </section>
                )}

                {/* Login */}
                {show('account') && (
                <section className="bg-surface border border-border rounded-lg p-5 mb-4 flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="text-base font-bold text-primary mb-1">Login</h2>
                    <ChipPill chip={loginChip(athlete.hasLogin)} />
                  </div>
                  <Link
                    href={`/app/guardian/credentials/${athlete.id}`}
                    className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
                  >
                    {athlete.hasLogin ? 'Manage login' : 'Issue login'}
                  </Link>
                </section>
                )}

                {/* Managers (Phase 5, redesign only): abilities, how you decide, alerts, Recent */}
                {v2 && show('account') && (
                  <ManagersPanel
                    athleteId={athlete.id}
                    firstName={athlete.first_name || 'them'}
                    people={guardians}
                    onPeopleChanged={refetchGuardians}
                  />
                )}

                {/* Guardians — the custody links themselves (Round 3) */}
                {show('account') && (<Fold on={v2} label="Guardians and family" value={guardians.length + pendingInvites.length}>
                <section className="bg-surface border border-border rounded-lg p-5 mb-4">
                  <SectionInfo as="h2" heading="Guardians" headingClassName="text-base font-bold text-primary" dense className="mb-3">
                    <p>Who manages this profile. An athlete can have up to two guardians; there must always be at least one. View-only members (up to two) see schedules and family updates but can&apos;t change anything.</p>
                  </SectionInfo>
                  <ul className="space-y-2 mb-3">
                    {guardians.map(g => {
                      const gName = formatDisplayName(g.first_name, null, g.last_name, g.full_name);
                      const isSelf = g.user_id === user.id;
                      return (
                        <li key={g.user_id} className="flex items-center gap-3">
                          <div className="relative w-8 h-8 rounded-full overflow-hidden bg-violet-100 dark:bg-violet-950/60 flex items-center justify-center shrink-0">
                            {g.avatar_url ? (
                              <Image
                                src={g.avatar_url}
                                alt=""
                                fill
                                sizes="32px"
                                className="object-cover"
                                unoptimized={!isOptimizableImageSrc(g.avatar_url)}
                              />
                            ) : (
                              <span className="text-xs font-semibold text-brand-fg-strong">{getInitials(gName)}</span>
                            )}
                          </div>
                          <div className="min-w-0 flex-grow">
                            <p className="text-sm font-semibold text-primary truncate">
                              {gName}
                              {isSelf && <span className="font-normal text-muted"> (you)</span>}
                              {g.role === 'viewer' && (
                                <span className="ml-2 align-middle text-[11px] font-medium px-2 py-0.5 rounded-full bg-surface-sunken text-tertiary">
                                  View only
                                </span>
                              )}
                            </p>
                            {g.since && (
                              <p className="text-xs text-muted">
                                since {new Date(g.since).toLocaleDateString('en-US', { month: 'short', year: 'numeric' })}
                              </p>
                            )}
                          </div>
                          {/* A GUARDIAN is only removable while a second one
                              remains — a supervised profile never drops to
                              zero. Viewers remove freely (Wave 8). */}
                          {(g.role === 'viewer' ||
                            guardians.filter(x => x.role === 'guardian').length >= 2) && (
                            <button
                              type="button"
                              onClick={() => setRemoveTarget(g)}
                              className="shrink-0 px-3 py-2 min-h-[44px] inline-flex items-center border border-red-300 dark:border-red-800 rounded-lg text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                            >
                              Remove
                            </button>
                          )}
                        </li>
                      );
                    })}
                  </ul>

                  {pendingInvites.map(inv => (
                    <div key={inv.id} className="flex items-center justify-between gap-3 bg-surface-sunken rounded-lg px-3 py-2 mb-2">
                      <p className="text-sm text-secondary min-w-0 truncate">
                        <FaIcon icon={faEnvelope} className="text-xs mr-2 text-muted" />
                        {inv.invited_email}
                        <span className="text-xs text-muted">
                          {' '}· {inv.grant_role === 'viewer' ? 'view-only, ' : ''}invited, expires {new Date(inv.expires_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                        </span>
                      </p>
                      <button
                        type="button"
                        onClick={() => regenInvite(inv.id, inv.invited_email)}
                        disabled={inviteBusy}
                        className="shrink-0 min-h-[44px] px-2 inline-flex items-center text-sm font-semibold text-brand-fg-strong hover:text-violet-800 dark:hover:text-violet-300 transition-colors disabled:opacity-60"
                      >
                        Get new link
                      </button>
                      <button
                        type="button"
                        onClick={() => setCancelInviteTarget({ id: inv.id, email: inv.invited_email })}
                        className="shrink-0 min-h-[44px] px-2 inline-flex items-center text-sm font-semibold text-secondary hover:text-red-600 transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  ))}

                  {(guardians.filter(g => g.role === 'guardian').length < 2 ||
                    guardians.filter(g => g.role === 'viewer').length < (v2 ? HELPER_CAP : 2)) && (
                    <form onSubmit={submitInvite} className="flex flex-wrap items-center gap-2 mt-3">
                      <input
                        type="email"
                        value={inviteEmail}
                        onChange={e => setInviteEmail(e.target.value)}
                        placeholder="Their email"
                        aria-label="Invitee's email"
                        disabled={inviteBusy}
                        className="flex-grow min-w-[180px] px-3 py-2 min-h-[44px] border border-border-strong rounded-lg text-sm bg-surface text-primary"
                      />
                      <select
                        value={inviteRole}
                        onChange={e => setInviteRole(e.target.value === 'viewer' ? 'viewer' : 'guardian')}
                        aria-label="Invite as"
                        disabled={inviteBusy}
                        className="px-3 py-2 min-h-[44px] border border-border-strong rounded-lg text-sm bg-surface text-primary"
                      >
                        <option value="guardian">Co-guardian</option>
                        <option value="viewer">{v2 ? 'Helper' : 'View only'}</option>
                      </select>
                      {v2 && inviteRole === 'viewer' && (
                        <div className="flex w-full flex-wrap items-center gap-2" data-family-invite-abilities="">
                          <input
                            type="text"
                            value={inviteLabel}
                            onChange={e => setInviteLabel(e.target.value)}
                            maxLength={30}
                            placeholder="Role, such as Grandparent"
                            aria-label="Their role"
                            disabled={inviteBusy}
                            className="min-w-[180px] flex-grow px-3 py-2 min-h-[44px] border border-border-strong rounded-lg text-sm bg-surface text-primary"
                          />
                          {MANAGER_ABILITIES.map(ability => {
                            const on = inviteAbilities.includes(ability);
                            return (
                              <button
                                key={ability}
                                type="button"
                                role="switch"
                                aria-checked={on}
                                disabled={inviteBusy}
                                onClick={() => setInviteAbilities(on ? inviteAbilities.filter(a => a !== ability) : [...inviteAbilities, ability])}
                                className={`ea-interactive min-h-[44px] rounded-full border px-3.5 text-sm font-semibold ${on ? 'border-brand bg-brand-soft text-brand-fg' : 'border-border-strong bg-surface text-secondary'}`}
                              >
                                {ABILITY_LABEL[ability]}
                              </button>
                            );
                          })}
                        </div>
                      )}
                      <button
                        type="submit"
                        disabled={inviteBusy || !inviteEmail.trim()}
                        className="px-3 py-2 min-h-[44px] inline-flex items-center gap-2 border border-violet-300 dark:border-violet-800 rounded-lg text-sm font-semibold text-brand-fg-strong hover:bg-brand-soft disabled:opacity-60 transition-colors"
                      >
                        <FaIcon icon={inviteBusy ? faSpinner : faUserPlus} spin={inviteBusy ? true : false} className="text-xs" />
                        Invite
                      </button>
                    </form>
                  )}

                  {manualInviteUrl && (
                    <div className="mt-3 text-xs text-tertiary">
                      We couldn&apos;t email this invite — share the link with
                      them directly (valid 7 days):
                      <code className="block mt-1 p-2 bg-surface-sunken rounded select-all break-all">{manualInviteUrl}</code>
                    </div>
                  )}
                </section>
                </Fold>)}

                {/* Transfer */}
                {show('account') && (
                <section className="bg-surface border border-border rounded-lg p-5 mb-4 flex items-center justify-between gap-3 flex-wrap">
                  <div>
                    <h2 className="text-base font-bold text-primary mb-1">{v2 ? 'Hand over the keys' : 'Account transfer'}</h2>
                    <ChipPill
                      chip={
                        athlete.activeTransfer
                          ? transferStateChip(athlete.activeTransfer.state as Parameters<typeof transferStateChip>[0])
                          : { label: 'Supervised', tone: 'gray' }
                      }
                    />
                  </div>
                  <Link
                    href={`/app/transfer/${athlete.id}`}
                    className="px-3 py-2 min-h-[44px] inline-flex items-center border border-border-strong rounded-lg text-sm font-semibold text-secondary hover:bg-surface-muted transition-colors"
                  >
                    {athlete.activeTransfer ? 'View transfer' : 'Hand over the account'}
                  </Link>
                </section>
                )}

                {/* Danger zone — the confirm lives HERE now (Round D); this
                    used to link to the credentials screen, of all places. */}
                {show('account') && (
                <section className="border border-red-200 dark:border-red-900 rounded-lg p-5">
                  <h2 className="text-base font-bold text-red-600 dark:text-red-400 mb-1">Danger zone</h2>
                  <p className="text-xs text-tertiary mb-3" data-withdraw-promise={MASKED_CONSENT_VERSIONS.includes(athlete.consentVersion ?? '') ? 'v3' : 'v2'}>
                    {MASKED_CONSENT_VERSIONS.includes(athlete.consentVersion ?? '') ? COPY.ACCOUNT.MINOR_V3 : COPY.ACCOUNT.MINOR_V2}
                  </p>
                  {!deleteOpen ? (
                    <button
                      type="button"
                      onClick={() => { setDeleteOpen(true); setDeleteConfirm(''); setDeleteError(''); }}
                      className="inline-flex items-center px-3 py-2 min-h-[44px] border border-red-300 dark:border-red-800 rounded-lg text-sm font-semibold text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                    >
                      Withdraw consent &amp; delete
                    </button>
                  ) : (
                    <div>
                      <p className="text-sm text-secondary mb-2">
                        This hides {athlete.first_name ?? 'this athlete'}&apos;s profile immediately and
                        permanently deletes the profile, posts, media, and login after 30 days.
                        <span className="font-medium"> You can restore it from the console during that window; after it, deletion cannot be undone.</span>
                      </p>
                      <p className="text-xs text-muted mb-3">
                        Signed consent records are retained as required for compliance.
                      </p>
                      {deleteError && (
                        <div role="alert" className="bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-red-600 dark:text-red-400 px-4 py-3 rounded-md text-sm mb-3">
                          {deleteError}
                        </div>
                      )}
                      <label htmlFor="delete-confirm" className="block text-sm font-medium text-secondary mb-1">
                        Type <span className="font-mono text-red-700 dark:text-red-300">{athlete.handle ?? athlete.first_name ?? ''}</span> to confirm
                      </label>
                      <input
                        type="text"
                        id="delete-confirm"
                        value={deleteConfirm}
                        onChange={e => setDeleteConfirm(e.target.value)}
                        autoComplete="off"
                        className="w-full px-4 py-3 text-sm text-primary border border-border-strong rounded-md mb-3 bg-surface"
                      />
                      <div className="flex gap-3">
                        <button
                          type="button"
                          onClick={handleDelete}
                          disabled={!deleteConfirmMatches || deleteBusy}
                          className="bg-red-600 text-white px-4 py-2 min-h-[44px] rounded-lg text-sm font-semibold hover:bg-red-700 transition disabled:opacity-50"
                        >
                          {deleteBusy ? <><FaIcon icon={faSpinner} spin className="mr-2" />Deleting…</> : 'Permanently delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteOpen(false)}
                          disabled={deleteBusy}
                          className="border border-border-strong text-secondary px-4 py-2 min-h-[44px] rounded-lg text-sm font-semibold hover:bg-surface-muted transition disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}
                </section>
                )}
              </>
            )}
          </>
        )}
      </main>

      <ConfirmModal
        isOpen={cancelInviteTarget !== null}
        title="Cancel this invite?"
        message={`The invite link sent to ${cancelInviteTarget?.email ?? 'this address'} will stop working — if you already shared it, it can't be used. You can always send a new one.`}
        confirmText="Cancel invite"
        cancelText="Keep invite"
        onConfirm={() => {
          if (cancelInviteTarget) void cancelInvite(cancelInviteTarget.id);
          setCancelInviteTarget(null);
        }}
        onCancel={() => setCancelInviteTarget(null)}
      />

      <ConfirmModal
        isOpen={!!removeTarget}
        title={removeTarget?.user_id === user?.id ? 'Stop managing this athlete?' : 'Remove this guardian?'}
        message={
          removeTarget?.user_id === user?.id
            ? `You'll no longer manage ${athlete?.first_name || 'this athlete'}'s profile. The other guardian keeps full custody.`
            : `${removeTarget ? formatDisplayName(removeTarget.first_name, null, removeTarget.last_name, removeTarget.full_name) : ''} will no longer manage ${athlete?.first_name || 'this athlete'}'s profile. You keep full custody.`
        }
        confirmText={removing ? 'Removing…' : 'Remove'}
        onConfirm={confirmRemove}
        onCancel={() => setRemoveTarget(null)}
      />

      <EditProfileTabs
        isOpen={editOpen}
        onClose={() => setEditOpen(false)}
        profile={childProfile}
        targetProfileId={profileId}
        onSave={() => {
          setRetryKey(k => k + 1);
          void refreshChildProfile();
          // The header's acting-as menu reads the managed-profiles list.
          void refreshManagedProfiles();
        }}
      />

      <ConfirmModal
        isOpen={!!removeTagTarget}
        title="Remove this tag?"
        message={`${athlete?.first_name || 'Your athlete'} will no longer appear tagged in this post.`}
        confirmText={removingTag ? 'Removing…' : 'Remove'}
        onConfirm={removeTag}
        onCancel={() => setRemoveTagTarget(null)}
      />

      <ConfirmModal
        isOpen={!!removeFanTarget}
        title="Remove this fan?"
        message={`${removeFanTarget ? formatDisplayName(removeFanTarget.follower.first_name, removeFanTarget.follower.middle_name, removeFanTarget.follower.last_name, removeFanTarget.follower.full_name) : ''} will no longer follow ${athlete?.first_name || 'this athlete'}. They can send a new request in the future.`}
        confirmText={removingFan ? 'Removing…' : 'Remove'}
        onConfirm={removeFan}
        onCancel={() => setRemoveFanTarget(null)}
      />
    </div>
  );
}
