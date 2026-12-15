'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useAuth } from '@/lib/auth';
import ProfilePhotoViewer from '@/components/profile/ProfilePhotoViewer';
import type { ProfilePhotoSlot } from '@/lib/profiles/photo-paths';
import AppHeader from '@/components/AppHeader';
import RouteLoading from '@/components/RouteLoading';
import ProfileActions from '@/components/profile/ProfileActions';
import ProfileCornerControl from '@/components/profile/ProfileCornerControl';
import MessageButton from '@/components/profile/MessageButton';
import { useEditProfile } from '@/components/EditProfileHost';
import ReportSheet from '@/components/tickets/ReportSheet';
import LazyImage from '@/components/LazyImage';
import ProfileSports from '@/components/profile/ProfileSports';
import type { SportSkillCard } from '@/lib/sports/server/types';
import AchievementPills from '@/components/achievements/AchievementPills';
import EarnedBadges from '@/components/play/EarnedBadges';
import OrgMembershipsStrip, { type OrgMembership } from '@/components/affiliations/OrgMembershipsStrip';
// The sections are their own chunks, the same ones /athlete loads (Sprint 4 PR 1).
import {
  LazyStatsHub as StatsHub,
  LazyTrainingTab as TrainingTab,
  LazyProfileVideosTab as ProfileVideosTab,
  LazyTaggedTab as TaggedTab,
  LazyEquipmentSection as EquipmentSection,
} from '@/components/profile/lazy-tabs';
import { topPills } from '@/lib/achievements/display';
import {
  formatHeight,
  formatWeightWithUnit,
  formatDisplayName,
  getInitials
} from '@/lib/formatters';
import { MapPin, School, Users, Calendar, Trophy, Lock } from 'lucide-react';
import { formatPlace } from '@/lib/geo/regions';
import ProfileCoverHeader from '@/components/profile/ProfileCoverHeader';
import FaIcon from '@/components/FaIcon';
import { faFacebookBrands } from '@/lib/icons/fa/facebook-brands';
import { faInstagramBrands } from '@/lib/icons/fa/instagram-brands';
import { faRetweet } from '@/lib/icons/fa/retweet';
import { faTiktokBrands } from '@/lib/icons/fa/tiktok-brands';
import { faXTwitterBrands } from '@/lib/icons/fa/x-twitter-brands';
import { activityGlyph } from '@/lib/activities/activity-icons';
import { faChartLine } from '@/lib/icons/fa/chart-line';
import { faGolfBallTee } from '@/lib/icons/fa/golf-ball-tee';
import type { FaIconDef } from '@/lib/icons/fa-icon';

interface PublicProfile {
  id: string;
  handle: string;
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  /** The cover's public proxy URL; optional so a cached response from before
   *  it existed parses (the gradient shows). */
  cover?: string | null;
  bio: string | null;
  sport: string | null;
  position: string | null;
  school: string | null;
  team: string | null;
  location: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  height_cm: number | null;
  weight_kg: number | null;
  weight_unit: string | null;
  /** Whole years, from the server; null when hidden (a child's profile whose guardian has not turned it on). */
  age?: number | null;
  class_year: number | null;
  social_twitter: string | null;
  social_instagram: string | null;
  /** Optional so cached responses from before these fields existed parse. */
  social_facebook?: string | null;
  social_tiktok?: string | null;
  visibility: string;
  created_at: string;
  followersCount: number;
  followingCount: number;
  postsCount: number;
}

interface PostMedia {
  id: string;
  media_url: string;
  type: string;
}

interface RecentPost {
  id: string;
  caption: string;
  sport_key: string;
  created_at: string;
  likes_count: number;
  comments_count: number;
  post_media: PostMedia[];
  /** A media-less post's coarse kind (Oct 9 2026); optional so a cached
   *  response from before it parses. */
  tile?: { kind: 'round' | 'activity' | 'stats' | 'text'; label: string | null; icon: string | null };
}

/** Text-only posts (the statements split, migration 074). */
interface PublicStatement {
  id: string;
  caption: string | null;
  created_at: string;
  likes_count: number;
  comments_count: number;
  /** Repost (075): tiny public-only excerpt of the quoted original, or null
   *  when the original isn't fully public ("unavailable"). Optional so
   *  cached pre-repost responses parse. */
  shared_post_id?: string | null;
  shared_post?: { author_name: string | null; caption: string | null } | null;
}

interface ProfileData {
  profile: PublicProfile;
  recentPosts: RecentPost[];
  /** Optional so cached responses from before the statements split parse. */
  statements?: PublicStatement[];
  /** Real athlete_achievements rows (pill fields only). Optional so a
   *  cached response from before this field existed still parses. */
  achievements?: Array<{
    id: string;
    title: string;
    placement: string | null;
    achieved_on: string;
  }>;
  /** Org memberships (org connections round). Optional so cached responses
   *  from before this field existed still parse. */
  organizations?: OrgMembership[];
  /** Per-sport skill cards (the strip + Stats hub chips). Optional so a
   *  stale CDN response from before this field existed still parses — when
   *  absent, the section simply doesn't render (the legacy sportStats/
   *  sportSettings fallbacks were removed Aug 2026 after the CDN TTL
   *  rolled over). */
  skillCards?: SportSkillCard[];
}

type ProfileSection = 'overview' | 'videos' | 'stats' | 'training' | 'equipment' | 'tagged';

/** The public profile API names a tile's icon (an activity type's, or the round / stats glyphs); the glyph is drawn here. */
function tileGlyph(name: string): FaIconDef {
  if (name === 'golf-ball-tee') return faGolfBallTee;
  if (name === 'chart-line') return faChartLine;
  return activityGlyph(name);
}

export default function PublicProfilePage() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth();
  const editProfile = useEditProfile();
  const [reportOpen, setReportOpen] = useState(false);
  // Tap the picture or the cover to see it larger (Oct 14 2026).
  const [viewingPhoto, setViewingPhoto] = useState<ProfilePhotoSlot | null>(null);
  // getProfileUrl links as /u/@handle, and useParams delivers the segment
  // PERCENT-ENCODED ('%40handle'). Passing that straight to the API
  // double-encoded it (handle=%2540…) and every @-prefixed profile link
  // rendered "Profile Not Found". Decode, then strip the display '@'.
  const username = decodeURIComponent(params.username as string).replace(/^@+/, '');

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isPrivate, setIsPrivate] = useState(false);
  const [privateProfileId, setPrivateProfileId] = useState<string | null>(null);
  const [profileData, setProfileData] = useState<ProfileData | null>(null);
  // 'overview' = the classic single-scroll public profile; 'training' mounts the
  // redesigned TrainingTab (same component the /athlete pages use) lazily, so
  // anonymous visitors don't pay its fetches unless they open it.
  // ?tab=training deep link read in the initializer (window-guarded): SSR
  // renders the loading spinner regardless of this state, so the
  // server/client initial DOM cannot diverge on it.
  const [activeSection, setActiveSection] = useState<ProfileSection>(() => {
    if (typeof window === 'undefined') return 'overview';
    const tab = new URLSearchParams(window.location.search).get('tab');
    // Activities are a section of Training since Oct 1 2026; the old deep link
    // (`?tab=activities`) opens Training at that section.
    // Training was called Vitals until Oct 14 2026: `?tab=vitals` keeps working.
    if (tab === 'activities' || tab === 'vitals') return 'training';
    return tab === 'videos' || tab === 'training' || tab === 'stats' || tab === 'equipment' || tab === 'tagged' ? tab : 'overview';
  });
  const [focusActivities] = useState(
    () => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'activities'
  );
  // ?sport= companion for ?tab=stats — the hub's sport layer (validated
  // against the athlete's active sports inside the hub).
  const [statsSport, setStatsSport] = useState<string | null>(() =>
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('sport')
      : null
  );

  const switchSection = (section: ProfileSection, sport?: string | null) => {
    setActiveSection(section);
    if (section === 'stats') setStatsSport(sport ?? null);
    // Mirror into the URL (no navigation) so the state is shareable.
    const url =
      section === 'overview'
        ? window.location.pathname
        : section === 'stats' && (sport ?? null)
        ? `${window.location.pathname}?tab=stats&sport=${sport}`
        : `${window.location.pathname}?tab=${section}`;
    window.history.replaceState(null, '', url);
  };

  useEffect(() => {
    // cancelled guard: navigating /u/a -> /u/b keeps this component mounted;
    // a slow response for the previous handle must not overwrite the new one
    let cancelled = false;
    const loadPublicProfile = async () => {
      if (!username) return;

      try {
        setLoading(true);
        setError(null);

        const response = await fetch(`/api/public/profile?handle=${encodeURIComponent(username)}`);
        const data = await response.json();
        if (cancelled) return;

        if (!response.ok) {
          if (response.status === 404) {
            setError('Profile not found');
          } else if (response.status === 403 && data.isPrivate) {
            setIsPrivate(true);
            setPrivateProfileId(data.profileId || null);
          } else {
            setError(data.error || 'Failed to load profile');
          }
          return;
        }

        setProfileData(data);
      } catch (e) {
        if (cancelled) return;
        console.error('Failed to load public profile:', e);
        setError('Failed to load profile');
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadPublicProfile();
    return () => { cancelled = true; };
  }, [username]);

  // Redirect logged-in users viewing their own profile
  useEffect(() => {
    if (user && profileData?.profile?.id === user.id) {
      // Carry the query string, as /athlete/[id] does (Training redesign PR 3, Nov 11 2026):
      // a link to one's own handle with ?tab=training&view=history lands on that view.
      router.push(`/athlete${window.location.search}`);
    }
  }, [user, profileData, router]);

  // The owner is on their way to /athlete (the effect above): draw nothing of the visitor page meanwhile.
  // Drawn, the Training tab rewrote the address for a visitor (`show=muscles` dropped) with `replaceState`
  // while the navigation was pending, and the navigation was lost: the owner stayed on /u (found Dec 15 2026,
  // one run in three of workout-muscles-view).
  const leavingForOwnPage = !!user && profileData?.profile?.id === user.id;
  if (loading || leavingForOwnPage) {
    // The same view as u/[username]/loading.tsx — one hand-off (PR I, Nov 4 2026).
    return <RouteLoading message="Loading profile..." />;
  }

  if (error) {
    return (
      <div className="min-h-screen bg-canvas">
        <AppHeader showSearch={false} />
        <div className="flex items-center justify-center py-20">
          <div className="text-center max-w-md mx-auto px-4">
            <div className="w-16 h-16 bg-surface-sunken rounded-full flex items-center justify-center mx-auto mb-4">
              <Users className="w-8 h-8 text-decor" />
            </div>
            <h1 className="text-2xl font-bold text-primary mb-2">Profile Not Found</h1>
            <p className="text-tertiary mb-6">
              The profile @{username} does not exist.
            </p>
            <Link
              href="/"
              className="inline-flex items-center px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand-hover transition-colors"
            >
              Go Home
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (isPrivate) {
    return (
      <div className="min-h-screen bg-canvas">
        <AppHeader showSearch={false} />
        <div className="flex items-center justify-center py-20">
          <div className="text-center max-w-md mx-auto px-4">
            <div className="w-16 h-16 bg-surface-sunken rounded-full flex items-center justify-center mx-auto mb-4">
              <Lock className="w-8 h-8 text-decor" />
            </div>
            <h1 className="text-2xl font-bold text-primary mb-2">Private Profile</h1>
            <p className="text-tertiary mb-6">
              @{username} has a private profile. Become a fan to see their content.
            </p>
            {user && privateProfileId ? (
              <Link
                href={`/athlete/${privateProfileId}`}
                className="inline-flex items-center px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand-hover transition-colors"
              >
                Become a Fan
              </Link>
            ) : (
              <Link
                href="/"
                className="inline-flex items-center px-4 py-2 bg-brand text-white rounded-lg hover:bg-brand-hover transition-colors"
              >
                Sign In to Become a Fan
              </Link>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!profileData) return null;

  const { profile, recentPosts } = profileData;
  const statements = profileData.statements ?? [];
  // Defaults so a response predating these fields renders normally.
  const achievements = profileData.achievements ?? [];
  const displayName = formatDisplayName(profile.first_name, profile.middle_name, profile.last_name, profile.full_name);

  return (
    <div className="min-h-screen bg-canvas">
      <AppHeader showSearch={false} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6">
        {/* Profile Header */}
        <div className="bg-surface rounded-xl shadow-sm border border-border overflow-hidden">
          {/* Cover photo with the profile picture half over its bottom edge
              (gradient until the athlete sets one). */}
          <ProfileCoverHeader
            coverSrc={profile.cover ?? null}
            size="md"
            rowClassName="px-4 sm:px-6"
            // The corner control (Oct 14 2026): the viewer's "…" (Report
            // profile — route parity with /athlete), the owner's Edit pencil.
            overlay={
              user
                ? user.id === profile.id
                  ? <ProfileCornerControl mode="owner" onEdit={() => editProfile.open()} />
                  : <ProfileCornerControl mode="viewer" onReport={() => setReportOpen(true)} />
                : undefined
            }
            onCoverTap={profile.cover ? () => setViewingPhoto('cover') : undefined}
            onAvatarTap={profile.avatar_url ? () => setViewingPhoto('avatar') : undefined}
          >
            <div className="w-24 h-24 sm:w-32 sm:h-32 rounded-full border-4 border-white dark:border-surface bg-surface overflow-hidden">
              {profile.avatar_url ? (
                <LazyImage
                  src={profile.avatar_url}
                  alt={displayName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full bg-gradient-to-br from-violet-500 to-violet-600 flex items-center justify-center">
                  <span className="text-2xl sm:text-3xl font-bold text-white">
                    {getInitials(displayName)}
                  </span>
                </div>
              )}
            </div>
          </ProfileCoverHeader>
          {viewingPhoto && (
            <ProfilePhotoViewer
              slot={viewingPhoto}
              src={viewingPhoto === 'avatar' ? (profile.avatar_url as string) : (profile.cover as string)}
              alt={viewingPhoto === 'avatar' ? 'Profile picture' : 'Cover photo'}
              canEdit={!!user && user.id === profile.id}
              profileId={profile.id}
              onChanged={() => window.location.reload()}
              onClose={() => setViewingPhoto(null)}
            />
          )}

          {/* Profile info */}
          <div className="p-4 sm:p-6">
            {/* Name and Handle */}
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-primary break-words">{displayName}</h1>
                <p className="text-muted">@{profile.handle}</p>
                {reportOpen && (
                  <ReportSheet target={{ type: 'profile', id: profile.id, profileId: profile.id, noun: 'profile' }} onClose={() => setReportOpen(false)} />
                )}

                {/* Bio */}
                {profile.bio && (
                  <p className="mt-3 text-secondary max-w-xl">{profile.bio}</p>
                )}

                {/* Meta info */}
                <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm text-tertiary">
                  {profile.sport && (
                    <span className="inline-flex items-center gap-1">
                      <Trophy className="w-4 h-4" />
                      {profile.sport}
                      {profile.position && ` - ${profile.position}`}
                    </span>
                  )}
                  {profile.school && (
                    <span className="inline-flex items-center gap-1">
                      <School className="w-4 h-4" />
                      {profile.school}
                    </span>
                  )}
                  {(profile.city || profile.location) && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-4 h-4" />
                      {/* Structured place (108) first — the same string the
                          picker shows — else whatever the owner typed. */}
                      {formatPlace({ city: profile.city, region: profile.region, country: profile.country }) ||
                        profile.location}
                    </span>
                  )}
                  {profile.class_year && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="w-4 h-4" />
                      Class of {profile.class_year}
                    </span>
                  )}
                </div>

                {/* Clubs & Leagues — payload-fed (keeps /u/ anonymous-cheap);
                    an empty initialData renders nothing, no fetch. */}
                <OrgMembershipsStrip
                  profileId={profile.id}
                  initialData={profileData.organizations ?? []}
                />

                {/* Physical stats */}
                {(profile.height_cm || profile.weight_kg || profile.age != null) && (
                  <div className="mt-2 flex gap-3 text-sm text-tertiary">
                    {profile.height_cm && (
                      <span>{formatHeight(profile.height_cm)}</span>
                    )}
                    {profile.weight_kg && (
                      <span>{formatWeightWithUnit(profile.weight_kg, profile.weight_unit as 'lbs' | 'kg' | 'stone' | null)}</span>
                    )}
                    {/* The age is a number the server worked out (Dec 10 2026): this page never receives a birth date. */}
                    {profile.age != null && (
                      <span data-public-profile-age>Age {profile.age}</span>
                    )}
                  </div>
                )}

                {/* Social links */}
                <div className="mt-3 flex gap-3">
                  {profile.social_instagram && (
                    <a
                      href={`https://instagram.com/${profile.social_instagram.replace('@', '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-muted hover:text-pink-500 transition-colors"
                      aria-label={`${displayName} on Instagram`}
                    >
                      <FaIcon icon={faInstagramBrands} className="text-xl" />
                    </a>
                  )}
                  {profile.social_twitter && (
                    <a
                      href={`https://x.com/${profile.social_twitter.replace('@', '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-muted hover:text-primary transition-colors"
                      aria-label={`${displayName} on X`}
                    >
                      <FaIcon icon={faXTwitterBrands} className="text-xl" />
                    </a>
                  )}
                  {profile.social_tiktok && (
                    <a
                      href={`https://www.tiktok.com/@${profile.social_tiktok.replace('@', '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-muted hover:text-primary transition-colors"
                      aria-label={`${displayName} on TikTok`}
                    >
                      <FaIcon icon={faTiktokBrands} className="text-xl" />
                    </a>
                  )}
                  {profile.social_facebook && (
                    <a
                      href={`https://facebook.com/${profile.social_facebook.replace('@', '')}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-muted hover:text-brand-fg transition-colors"
                      aria-label={`${displayName} on Facebook`}
                    >
                      <FaIcon icon={faFacebookBrands} className="text-xl" />
                    </a>
                  )}
                </div>
              </div>

              {/* Stats and the actions */}
              <div className="flex flex-col items-start sm:items-end gap-3" data-profile-stats="">
                {/* Fan stats — Fans, Following, Posts (matches the athlete pages) */}
                <div className="flex gap-6 text-sm">
                  <div className="text-center">
                    <span className="block font-bold text-primary">{profile.followersCount}</span>
                    <span className="text-muted">Fans</span>
                  </div>
                  <div className="text-center">
                    <span className="block font-bold text-primary">{profile.followingCount}</span>
                    <span className="text-muted">Following</span>
                  </div>
                  <div className="text-center">
                    <span className="block font-bold text-primary">{profile.postsCount}</span>
                    <span className="text-muted">Posts</span>
                  </div>
                </div>

                {/* The actions pair — Message + Become a Fan — beside the counts
                    (Oct 14 2026, route parity with /athlete/[id]); the fan
                    button's fresh counts replace the CDN payload's. "View Full
                    Profile" stays the door to the sections /u/ does not show. */}
                {user && user.id !== profile.id ? (
                  <>
                    <ProfileActions
                      profileId={profile.id}
                      currentUserId={user.id}
                      messageSlot={<MessageButton profileId={profile.id} />}
                      className="sm:ml-0"
                      onStatsLoaded={stats => setProfileData(d => d ? { ...d, profile: { ...d.profile, followersCount: stats.followersCount } } : d)}
                      onFollowChange={(_isFollowing, followersCount) => setProfileData(d => d ? { ...d, profile: { ...d.profile, followersCount } } : d)}
                    />
                    <Link href={`/athlete/${profile.id}`} className="text-sm font-medium text-brand-fg hover:underline">
                      View Full Profile
                    </Link>
                  </>
                ) : user ? (
                  <Link
                    href={`/athlete/${profile.id}`}
                    className="px-6 py-2 bg-brand text-white rounded-lg hover:bg-brand-hover transition-colors text-sm font-medium"
                  >
                    View Full Profile
                  </Link>
                ) : (
                  <Link
                    href="/"
                    className="px-6 py-2 bg-brand text-white rounded-lg hover:bg-brand-hover transition-colors text-sm font-medium"
                  >
                    Sign In to Connect
                  </Link>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Section switcher — Overview keeps the classic single-scroll page;
            Training mounts the redesigned dashboard (same component as the
            /athlete pages, privacy enforced server-side by /api/vitals).
            Styled to match ProfileMediaTabs' segmented control. */}
        {/* Six sections scroll sideways on a phone — a tab off-screen behind
            overflow-hidden is the Training lesson (CLAUDE.md). */}
        <div className="mt-4 -mx-4 px-4 overflow-x-auto">
          <nav className="inline-flex gap-2 p-1 bg-surface-sunken rounded-xl whitespace-nowrap" aria-label="Profile sections">
            {([['overview', 'Overview'], ['videos', 'Videos'], ['stats', 'Sports'], ['training', 'Training'], ['equipment', 'Equipment'], ['tagged', 'Tagged']] as const).map(([section, label]) => (
              <button
                key={section}
                onClick={() => switchSection(section)}
                className={`min-h-[44px] px-4 py-2.5 rounded-lg font-semibold text-sm transition-all duration-200 whitespace-nowrap ${
                  activeSection === section
                    ? 'bg-surface text-primary shadow-sm'
                    : 'text-tertiary hover:text-primary hover:bg-surface-muted/50'
                }`}
                aria-current={activeSection === section ? 'page' : undefined}
              >
                {label}
              </button>
            ))}
          </nav>
        </div>

        {/* Equipment + Tagged (Round 4): the sections the signed-in /athlete
            pages always had and the crawlable profile lacked — route parity
            is mobile parity (phones arrive by /u/ links). Both components
            admit anonymous viewers of a public profile. */}
        {activeSection === 'equipment' && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4 sm:p-6" data-u-equipment="">
            <EquipmentSection profileId={profile.id} isOwnProfile={false} />
          </div>
        )}
        {/* Videos (296): the same tab /athlete has — route parity is mobile parity. */}
        {activeSection === 'videos' && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4 sm:p-6" data-u-videos="">
            <ProfileVideosTab profileId={profile.id} currentUserId={user?.id} isOwnProfile={false} />
          </div>
        )}
        {activeSection === 'tagged' && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4 sm:p-6" data-u-tagged="">
            <TaggedTab profileId={profile.id} currentUserId={user?.id} isOwnProfile={false} />
          </div>
        )}

        {activeSection === 'training' && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4 sm:p-6">
            <TrainingTab
              profileId={profile.id}
              currentUserId={user?.id}
              isOwnProfile={false}
              focusSection={focusActivities ? 'activities' : undefined}
              athleteName={displayName}
            />
          </div>
        )}

        {/* Stats — the performance hub (Stats Hub round), lazily mounted so
            anonymous visitors pay its per-viewer media fetches only when
            they open it; the CDN-cached aggregate stays untouched. Chips
            come from the aggregate's skillCards. Keyed on the sport so a
            strip-tap from Overview lands on that sport's layer. */}
        {activeSection === 'stats' && (
          // In the card every other section sits in (Oct 2 2026): bare on the
          // canvas it had half the inset and its sport chips ran to the screen edge.
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4 sm:p-6" data-u-stats="">
            <StatsHub
              key={statsSport ?? 'all'}
              profileId={profile.id}
              currentUserId={user?.id}
              isOwnProfile={false}
              skillCards={profileData.skillCards}
              initialSport={statsSport}
              sportProfileHref={sportKey => `/u/${encodeURIComponent(username)}/sport/${sportKey}`}
              onSportChange={(sportKey) => {
                // URL mirror ONLY — statsSport is the mount seed (strip taps
                // and deep links); updating it here would remount the hub on
                // every chip flip and lose its filter state.
                window.history.replaceState(
                  null, '',
                  sportKey
                    ? `${window.location.pathname}?tab=stats&sport=${sportKey}`
                    : `${window.location.pathname}?tab=stats`
                );
              }}
            />
          </div>
        )}

        {activeSection === 'overview' && (
          <>

        {/* Badges — earned automatically from results (Play, 244); nothing at zero */}
        <EarnedBadges profileId={profile.id} variant="compact" />

        {/* Achievements — real athlete_achievements rows, podium-first */}
        {achievements.length > 0 && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4">
            <h2 className="text-sm font-semibold text-secondary mb-3">Achievements</h2>
            <AchievementPills pills={topPills(achievements, 8)} />
          </div>
        )}

        {/* Sports — the compact strip (Stats Hub round); a row tap opens the
            Stats section on that sport's layer. isOwner false deliberately:
            this page renders even the owner as a visitor, and the payload
            stays viewer-independent for the CDN. */}
        {profileData.skillCards !== undefined && (
          <div className="mt-4">
            <ProfileSports
              cards={profileData.skillCards}
              isOwner={false}
              onOpenSport={(sportKey) => {
                // A sport with a sport profile opens it (Nov 2026); golf and track open the Stats section, as before.
                if (profileData.skillCards?.find(c => c.sportKey === sportKey)?.sportProfile) router.push(`/u/${encodeURIComponent(username)}/sport/${sportKey}`);
                else switchSection('stats', sportKey);
              }}
            />
          </div>
        )}



        {/* Statements — text-only posts, split out of Recent Posts (074).
            Non-interactive tiles, matching this page's Recent Posts treatment
            (no anonymous post-open surface exists). */}
        {statements.length > 0 && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4">
            <h2 className="text-sm font-semibold text-secondary mb-3">Notions</h2>
            <div className="flex gap-2 overflow-x-auto scrollbar-hide pb-1">
              {statements.map((statement) => (
                <div
                  key={statement.id}
                  className="w-[200px] flex-shrink-0 rounded-lg bg-surface-sunken p-3"
                >
                  <p className="text-xs text-muted line-clamp-4 whitespace-pre-wrap">
                    {statement.caption || (statement.shared_post_id ? '' : 'Post')}
                  </p>
                  {statement.shared_post_id && (
                    <p className="text-xs text-faint line-clamp-2 mt-1">
                      <FaIcon icon={faRetweet} className="mr-1" />
                      {statement.shared_post
                        ? `${statement.shared_post.author_name || 'Post'}: ${statement.shared_post.caption || ''}`
                        : 'Post unavailable'}
                    </p>
                  )}
                  <div className="flex items-center gap-3 mt-2 text-[10px] text-faint">
                    <span>{statement.likes_count} likes</span>
                    <span>{statement.comments_count} comments</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Recent Posts */}
        {recentPosts.length > 0 && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-4">
            <h2 className="text-sm font-semibold text-secondary mb-3">Recent Posts</h2>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {recentPosts.map((post) => (
                <div
                  key={post.id}
                  className="aspect-square rounded-lg overflow-hidden bg-surface-sunken relative group"
                >
                  {post.post_media && post.post_media[0] ? (
                    <LazyImage
                      src={post.post_media[0].media_url}
                      alt=""
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    // The /athlete media grid's look (MediaGridItem): the
                    // kind's surface, icon and label, then the caption.
                    <div
                      className={`w-full h-full flex flex-col items-center justify-center gap-1.5 p-3 text-center ${
                        post.tile?.kind === 'round'
                          ? 'bg-gradient-to-br from-green-50 via-emerald-50 to-green-100 dark:from-green-950/40 dark:via-emerald-950/40 dark:to-green-950/60'
                          : post.tile?.kind === 'activity' || post.tile?.kind === 'stats'
                          ? 'bg-gradient-to-br from-violet-50 via-purple-50 to-violet-100 dark:from-violet-950/40 dark:via-purple-950/40 dark:to-violet-950/60'
                          : 'bg-gradient-to-br from-gray-50 to-gray-100 dark:from-stone-900 dark:to-stone-800'
                      }`}
                      data-u-tile={post.tile?.kind ?? 'text'}
                    >
                      {post.tile?.icon && (
                        <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${post.tile.kind === 'round' ? 'bg-green-600' : 'bg-brand'}`}>
                          <FaIcon icon={tileGlyph(post.tile.icon)} className="text-white text-sm" />
                        </span>
                      )}
                      {post.tile?.label && (
                        <span className="text-xs font-semibold uppercase tracking-wide text-tertiary">{post.tile.label}</span>
                      )}
                      <p className={`text-sm text-primary line-clamp-3 ${post.tile?.label ? 'font-semibold' : ''}`}>
                        {post.caption || (post.tile?.label ? '' : 'No content')}
                      </p>
                    </div>
                  )}
                  {/* Engagement: hover-revealed on fine pointers, always on
                      coarse — touch has no hover, so this was invisible on
                      phones. Bottom scrim (not the old full-tile center
                      overlay, which can't be always-on without dimming every
                      thumbnail) — same pattern as the profile media grids. */}
                  <div className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-black/80 to-transparent px-2 pb-1.5 pt-6 text-white text-xs opacity-0 group-hover:opacity-100 pointer-coarse:opacity-100 transition-opacity">
                    <span className="flex items-center gap-1">
                      {/* An outline on purpose (Oct 4 2026): this page is
                          viewer-independent (CDN-cached), so the heart is a
                          COUNT — a filled one read as "liked". */}
                      <svg className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" viewBox="0 0 20 20">
                        <path d="M3.172 5.172a4 4 0 015.656 0L10 6.343l1.172-1.171a4 4 0 115.656 5.656L10 17.657l-6.828-6.829a4 4 0 010-5.656z" />
                      </svg>
                      {post.likes_count}
                    </span>
                    <span className="flex items-center gap-1">
                      <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M18 10c0 3.866-3.582 7-8 7a8.841 8.841 0 01-4.083-.98L2 17l1.338-3.123C2.493 12.767 2 11.434 2 10c0-3.866 3.582-7 8-7s8 3.134 8 7zM7 9H5v2h2V9zm8 0h-2v2h2V9zM9 9h2v2H9V9z" clipRule="evenodd" />
                      </svg>
                      {post.comments_count}
                    </span>
                  </div>
                </div>
              ))}
            </div>
            {user && (
              <div className="mt-4 text-center">
                <Link
                  href={`/athlete/${profile.id}`}
                  className="inline-flex min-h-[44px] items-center text-sm text-brand-fg hover:text-brand-fg-strong font-medium"
                >
                  View All Posts
                </Link>
              </div>
            )}
          </div>
        )}

        {/* Empty state for no posts (statements count as posts here) */}
        {recentPosts.length === 0 && statements.length === 0 && (
          <div className="mt-4 bg-surface rounded-xl shadow-sm border border-border p-8 text-center">
            <p className="text-muted">No public posts yet</p>
          </div>
        )}

          </>
        )}

        {/* Sign up CTA for logged out users */}
        {!user && (
          <div className="mt-6 bg-gradient-to-r from-violet-600 to-violet-700 dark:from-violet-950 dark:to-stone-900 dark:ring-1 dark:ring-white/5 rounded-xl p-6 text-center text-white">
            <h3 className="text-lg font-semibold mb-2">Join Edge Athlete</h3>
            <p className="text-violet-100 mb-4">
              Create your athlete profile and connect with {displayName}
            </p>
            <Link
              href="/"
              className="inline-flex items-center min-h-[44px] px-6 bg-white text-violet-600 dark:bg-white/10 dark:text-white dark:ring-1 dark:ring-white/15 dark:hover:bg-white/15 rounded-lg hover:bg-violet-50 transition-colors font-medium"
            >
              Get Started
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
