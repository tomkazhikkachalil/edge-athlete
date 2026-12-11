'use client';

import { SPORT_REGISTRY, type SportKey } from '@/lib/sports/SportRegistry';
import SectionInfo from '@/components/SectionInfo';
import { useState, useEffect, useMemo, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BODY_METRIC_CATEGORIES } from '@/lib/body-metrics-config';
import { Plus, History, Ruler, Dumbbell, Loader2, ChevronDown, Settings, BarChart3, Lock } from 'lucide-react';
import AddBodyMetricModal from './AddBodyMetricModal';
import CreatePostModal from './CreatePostModal';
import MediaGridItem from './media/MediaGridItem';
import { toMediaItem } from '@/lib/training/media-item';
import PostDetailModal from './PostDetailModal';
import { useAuth } from '@/lib/auth';
import { formatHeight, formatWeightWithUnit, parseDateLocal } from '@/lib/formatters';
import { latestPB } from '@/lib/workouts/dashboard';
import {
  mergeTrainingSessions,
  sessionsActiveDays,
  sessionsStreakWeeks,
  sessionsWeeklyBars,
  sessionsWeeklySummary,
  type ActivitySession,
  type TrainingSession,
} from '@/lib/training/sessions';
import { loggedLiftUnit } from '@/lib/training/session-math';
import { ACTIVITY_TYPE_DEFS, isActivityType } from '@/lib/activities/catalog';
import { formatDistance, readUnitPreference } from '@/lib/activities/format';
import { formatDuration } from '@/lib/workouts/summary';
import { useStartWorkout } from '@/hooks/useStartWorkout';
import TrainingHero from './training/TrainingHero';
import TrainingViewSwitcher from './training/TrainingViewSwitcher';
import { parseExerciseParam, parseTrainingView, trainingViewSearch, type TrainingView } from '@/lib/training/views';
import TrainingExercises from './training/TrainingExercises';
import TrainingMuscles from './training/TrainingMuscles';
import PinnedBests from './training/PinnedBests';
import { useTrainingPins } from '@/hooks/useTrainingPins';
import { isPinned, type TrainingPin } from '@/lib/training/pins';
import StatBubbleCard from './training/StatBubbleCard';
import MetricBubbleCard from './training/MetricBubbleCard';
import MetricDetailOverlay from './training/MetricDetailOverlay';
import TrainingHistory from './training/TrainingHistory';
import TrainingTimeline from './training/TrainingTimeline';
import SessionPage from './training/SessionPage';
import { historyScopeSearch, parseHistoryScope, weekKeyOf, type HistoryScope } from '@/lib/training/timeline';
import WeeklyActivityOverlay from './training/WeeklyActivityOverlay';
import BodyDetailOverlay from './training/BodyDetailOverlay';
import RoundedBarChart from './training/RoundedBarChart';
import TrainingSettingsModal from './training/TrainingSettingsModal';
import WorkoutRoutinesModal from './workouts/WorkoutRoutinesModal';
import StartSessionSheet from './workouts/StartSessionSheet';
import SectionEmptyState from './SectionEmptyState';
import { categoryAccent } from './training/category-colors';
import { useTheme } from '@/lib/use-theme';
import type { BodyMetricEntry } from './training/metric-stats';
import type { TrainingPrivacy } from '@/lib/training-privacy';
import FaIcon from '@/components/FaIcon';
import { faDumbbell } from '@/lib/icons/fa/dumbbell';
import { sportIcon } from '@/lib/sports/sport-icons';
import { activityGlyph } from '@/lib/activities/activity-icons';

/** A9: a sport session's kind, as the row reads it. */
const SESSION_KIND_LABELS: Record<string, string> = { practice: 'Practice', game: 'Game', other: 'Other' };

// ── Types ──────────────────────────────────────────────────────────────────
// BodyMetricEntry moved to bodyMetrics/metric-stats.ts with the metric math.

interface PostMedia {
  id: string;
  media_url: string;
  media_type: 'image' | 'video';
  display_order: number;
  thumbnail_url?: string | null;
  blur_hash?: string | null;
}

interface TrainingPost {
  id: string;
  caption: string | null;
  sport_key: string | null;
  stats_data: Record<string, unknown> | null;
  visibility: string;
  created_at: string;
  likes_count: number;
  comments_count: number;
  saves_count: number;
  profile: {
    id: string;
    first_name: string | null;
    middle_name?: string | null;
    last_name: string | null;
    full_name: string | null;
    avatar_url: string | null;
    handle?: string | null;
  };
  media: PostMedia[];
  likes: { profile_id: string }[];
}

interface TrainingTabProps {
  profileId: string;
  currentUserId?: string;
  isOwnProfile?: boolean;
  /** `?tab=activities` (the old tab's deep link): open Training's History,
   *  filtered to activities. */
  focusSection?: 'activities';
}

interface CurrentBodyMetrics {
  heightCm: number | null;
  weightKg: number | null;
  weightDisplay: number | null;
  weightUnit: 'lbs' | 'kg' | 'stone' | null;
  /** Whole years, worked out on the server; null when this viewer may not see it. */
  age?: number | null;
  /** The owner's side only: a visitor never receives the date of birth. */
  dob: string | null;
}

interface HeroProfile {
  firstName: string | null;
  avatarUrl: string | null;
}

// Shared look for the two responsive placements of the settings gear.
// Display classes (flex/hidden) stay per-instance — a display value in a
// shared string is the .ea-icon-btn lg:hidden trap.
/** The training posts grid shows this many tiles before "Show all" (two rows on a phone, one on a wide screen). */
const ACTIVITY_TILES_FIRST = 6;

const TRAINING_GEAR_CLASSES =
  'tr-pill items-center justify-center p-2.5 border border-border-strong text-secondary rounded-full hover:bg-surface-muted transition-colors';

// ── TrainingTab (main) ────────────────────────────────────────────────────────

export default function TrainingTab({ profileId, currentUserId, isOwnProfile = false, focusSection }: TrainingTabProps) {
  const router = useRouter();
  const { theme } = useTheme();
  // A body measurement also writes profiles.height_cm / weight_display — the
  // shared profile (Edit Profile, Settings → Account) must follow it.
  const { refreshProfile, profile: ownProfile, managedProfiles } = useAuth();
  // A guardian on their athlete's Training (Tom, Dec 11 2026): the owner's view, READ-ONLY. The routes
  // already answer a guardian as the owner (resolveActivityAccess), so the page shows what was sent the
  // way the athlete sees it — and offers nothing that writes: every write behind this tab's buttons is
  // the CALLER's own (a guardian's tap would land on the guardian's account). `managedProfiles` holds
  // full guardian seats only, the same people the server answers as the owner; a view-only seat stays
  // a visitor on both sides. Buttons stay on `isOwnProfile`; pins, tested maxes and Muscles on `isSelf`.
  const guardianView = !isOwnProfile && managedProfiles.some(p => p.id === profileId);
  const ownerView = isOwnProfile || guardianView;
  // Edit Profile's Body Metrics tab changes height / weight (and now adds the
  // timeline entry) from OUTSIDE this tab — reload when the owner's current
  // values change so the chart and Current Body Metrics follow without a reload.
  const ownBodyKey = isOwnProfile
    ? `${ownProfile?.height_cm ?? ''}|${ownProfile?.weight_display ?? ''}|${ownProfile?.weight_unit ?? ''}`
    : '';
  const [bodyMetrics, setBodyMetrics] = useState<BodyMetricEntry[]>([]);
  const [trainingPosts, setTrainingPosts] = useState<TrainingPost[]>([]);
  // Activities (runs, rides, swims recorded on the phone) are part of Training
  // since Oct 1 2026: they count in the week, the streak and the active
  // days. Their own gated read — "Only me" and the Training privacy aspect
  // are applied on the server.
  const [activitySessions, setActivitySessions] = useState<ActivitySession[]>([]);
  // Training redesign PR 4 (Nov 11 2026): the week, the streak and the load count a
  // YEAR of workouts (the History route's ?sessions=1), not the list route's last 50.
  const [yearWorkouts, setYearWorkouts] = useState<TrainingSession[]>([]);
  // When every session started, all-time (the same answer's `streakStarts`): the streak is
  // counted from these, so it does not stop at the year's edge. Null = not sent; count the year.
  const [streakStarts, setStreakStarts] = useState<string[] | null>(null);
  const [athleteBirthday, setAthleteBirthday] = useState<string | null>(null);
  const [currentBodyMetrics, setCurrentBodyMetrics] = useState<CurrentBodyMetrics | null>(null);
  const [heroProfile, setHeroProfile] = useState<HeroProfile | null>(null);
  const [trainingPrivacy, setTrainingPrivacy] = useState<TrainingPrivacy | null>(null);
  const [hiddenByPrivacy, setHiddenByPrivacy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showAddBodyMetric, setShowAddBodyMetric] = useState(false);
  const [showTrainingSettings, setShowTrainingSettings] = useState(false);
  const [linkedPostId, setLinkedPostId] = useState<string | null>(null);
  const [showCreatePost, setShowCreatePost] = useState(false);
  // The training posts are the Stats / Media tile grid (Training fixes PR 2, Oct 21 2026); a tile opens the post
  // detail modal at its index (prev / next walk the shown tiles). A workout card's "Shared" tag opens it by id.
  const [activityIndex, setActivityIndex] = useState<number | null>(null);
  const [metricOverlayKey, setMetricOverlayKey] = useState<string | null>(null);
  // Training redesign PR 3 (Nov 11 2026): four views behind one switcher, the view in
  // the URL (?tab=training&view=history). Read in the initializer, window-guarded: this
  // component renders its spinner first on both sides, so the first DOM cannot diverge.
  const [askedView, setView] = useState<TrainingView>(() => {
    const aliasTab = focusSection === 'activities' ? 'activities' : null;
    if (typeof window === 'undefined') return parseTrainingView(null, aliasTab, true);
    const query = new URLSearchParams(window.location.search);
    return parseTrainingView(query.get('view'), aliasTab ?? query.get('tab'), true);
  });
  // PR 7: the pinned showcase — what this viewer may see of the athlete's pins; the athlete (never a
  // guardian, never a visitor) pins and unpins where each best is.
  const isSelf = !!currentUserId && currentUserId === profileId;
  // Muscles (Dec 9 2026) is the athlete's alone: the address may ask for it (the viewer's id can arrive after the first
  // render), but anyone else is shown the Overview and never the tab. The route behind it reads only the caller's own rows.
  const ownsMuscles = !!isOwnProfile && isSelf;
  const view: TrainingView = askedView === 'muscles' && !ownsMuscles ? 'overview' : askedView;
  const pins = useTrainingPins(profileId, isSelf);
  // PR 5: the exercise whose page is open rides the Exercises view's address (&exercise=bench_press).
  const [openExercise, setOpenExercise] = useState<string | null>(() =>
    typeof window === 'undefined' ? null : parseExerciseParam(new URLSearchParams(window.location.search).get('exercise'))
  );
  // "One wave", phase 2: where History stands — everything, a year, a month or a week (&year= / &month= / &week=).
  // A step down or up is a HISTORY ENTRY (pushState): Back walks up the levels.
  const readScope = (): HistoryScope => {
    const query = new URLSearchParams(window.location.search);
    return parseHistoryScope({ year: query.get('year'), month: query.get('month'), week: query.get('week'), session: query.get('session') });
  };
  const [historyScope, setHistoryScope] = useState<HistoryScope>(() => (typeof window === 'undefined' ? { level: 'all' } : readScope()));
  const openScope = (scope: HistoryScope) => {
    setView('history');
    setOpenExercise(null);
    setHistoryScope(scope);
    window.history.pushState(null, '', `${window.location.pathname}${historyScopeSearch(scope)}`);
  };
  // Back / Forward land on an address this tab wrote: read the view, the level and the exercise from it again.
  useEffect(() => {
    const onPop = () => {
      const query = new URLSearchParams(window.location.search);
      if (query.get('tab') !== 'training') return;
      setView(parseTrainingView(query.get('view'), query.get('tab'), true));
      setHistoryScope(parseHistoryScope({ year: query.get('year'), month: query.get('month'), week: query.get('week'), session: query.get('session') }));
      setOpenExercise(parseExerciseParam(query.get('exercise')));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const changeView = (next: TrainingView) => {
    setView(next);
    setOpenExercise(null);
    setHistoryScope({ level: 'all' });
    // The hosts mirror the tab the same way (replaceState, no navigation): shareable, refresh-stable.
    window.history.replaceState(null, '', `${window.location.pathname}${trainingViewSearch(next)}`);
  };
  /** From a session's page to an exercise's: a step, so a history entry — Back returns to the session. */
  const openExercisePage = (ref: string) => {
    setView('exercises');
    setHistoryScope({ level: 'all' });
    setOpenExercise(ref);
    window.history.pushState(null, '', `${window.location.pathname}${trainingViewSearch('exercises', ref)}`);
  };
  const changeExercise = (ref: string | null) => {
    setOpenExercise(ref);
    window.history.replaceState(null, '', `${window.location.pathname}${trainingViewSearch('exercises', ref)}`);
  };
  /** A pinned best opens its own page: the exercise's, or the test's window in Body & tests. */
  const openPin = (pin: TrainingPin) => {
    if (pin.kind === 'exercise') {
      setView('exercises');
      changeExercise(pin.ref);
      return;
    }
    changeView('body');
    setMetricOverlayKey(pin.ref);
  };
  const [showActivityOverlay, setShowActivityOverlay] = useState(false);
  const [showBodyOverlay, setShowBodyOverlay] = useState(false);
  const [showRoutinesModal, setShowRoutinesModal] = useState(false);
  // Training: three changes (Oct 22 2026) — Start offers Workout or Activity.
  const [showStartSheet, setShowStartSheet] = useState(false);


  // Loader defined inside the effect and published on a ref — four handlers
  // refetch after a mutation (workout delete, bodyMetrics save, post create).
  const fetchDataRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    const run = async () => {
        try {
          setError('');
          const [bodyMetricsRes, activitiesRes] = await Promise.all([
            fetch(`/api/vitals?profileId=${profileId}`),
            // A failure here costs the year's sessions, never the tab.
            fetch(`/api/profile/${profileId}/training/history?sessions=1`, { credentials: 'include', cache: 'no-store' }).catch(() => null),
          ]);
          if (!bodyMetricsRes.ok) {
            const data = await bodyMetricsRes.json();
            setError(data.error || 'Failed to load training');
            return;
          }
          const data = await bodyMetricsRes.json();
          setBodyMetrics(data.vitals || []);
          setTrainingPosts(data.trainingPosts || []);
          setAthleteBirthday(data.athleteBirthday || null);
          // The names the route sends. Until Dec 10 2026 this read the two names from before the
          // Oct 14 rename, so height, weight, age and the saved privacy switches never arrived.
          setCurrentBodyMetrics(data.currentBodyMetrics || null);
          setHeroProfile(data.profile || null);
          setTrainingPrivacy(data.trainingPrivacy ?? null);
          setHiddenByPrivacy(Boolean(data.hidden));
          if (activitiesRes?.ok) {
            const year = await activitiesRes.json();
            setActivitySessions(Array.isArray(year.activities) ? year.activities : []);
            setYearWorkouts(Array.isArray(year.workouts) ? year.workouts : []);
            setStreakStarts(Array.isArray(year.streakStarts) ? year.streakStarts.filter((s: unknown): s is string => typeof s === 'string') : null);
          } else {
            setActivitySessions([]);
            setYearWorkouts([]);
            setStreakStarts(null);
          }
        } catch (e) {
          console.error('Failed to load training data:', e);
          setError('Failed to load training data');
        } finally {
          setLoading(false);
        }
    };
    fetchDataRef.current = run;
    run();
  }, [profileId, ownBodyKey]);

  // ONE start path, shared with the header's Create → Workout
  // (useStartWorkout, Oct 13 2026): the same POST, the same
  // 409 → resume, the same refreshDrafts(), the same screen.
  const { refreshRoutines, starting: startingWorkout, open: openStartWorkout } = useStartWorkout(isOwnProfile);

  // Every session — completed workouts and activities — newest first.
  const sessions = useMemo(() => mergeTrainingSessions(yearWorkouts, activitySessions), [yearWorkouts, activitySessions]);
  const weekly = useMemo(() => sessionsWeeklySummary(sessions), [sessions]);
  const streak = useMemo(() => sessionsStreakWeeks(streakStarts ? streakStarts.map(startedAt => ({ startedAt })) : sessions), [streakStarts, sessions]);
  const activeDays = useMemo(() => sessionsActiveDays(sessions), [sessions]);
  // ONE system of bests (Training redesign PR 6, Nov 11 2026): a lift's numbers are its exercise's
  // (logged sets and tested maxes, the Exercises view). What Body & tests holds — and what the
  // hero's "latest personal best" reads — is everything else: the tests and the body.
  const testMetrics = useMemo(() => bodyMetrics.filter(entry => entry.metric_category !== 'strength'), [bodyMetrics]);
  const pbSpotlight = useMemo(() => latestPB(testMetrics), [testMetrics]);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const shownActivityPosts = showAllActivity ? trainingPosts : trainingPosts.slice(0, ACTIVITY_TILES_FIRST);

  // The weekly-activity bubble's bars — last 8 weeks, sessions per week.
  // Labels only on the first and current bars; more reads as clutter at
  // bubble size, and the overlay carries the full detail.
  const activityBars = useMemo(
    () =>
      sessionsWeeklyBars(sessions, 8).map((bar, i, all) => {
        const label = parseDateLocal(bar.weekStart).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
        return {
          label: i === 0 || i === all.length - 1 ? label : '',
          value: bar.workouts,
          highlight: bar.isCurrent,
          meta: `Week of ${label} — ${bar.workouts} session${bar.workouts !== 1 ? 's' : ''}`,
        };
      }),
    [sessions]
  );

  // The bubble shows the top of the diary, whichever kind it is.
  const recentSessions = sessions.slice(0, 3);
  const [unit] = useState(() => (typeof window === 'undefined' ? 'km' : readUnitPreference()));
  // Group bodyMetrics by metric key (all-time — bubbles never lie either)
  const bodyMetricsByMetric: Record<string, BodyMetricEntry[]> = {};
  for (const entry of testMetrics) {
    if (!bodyMetricsByMetric[entry.metric_key]) bodyMetricsByMetric[entry.metric_key] = [];
    bodyMetricsByMetric[entry.metric_key].push(entry);
  }

  const totalMetrics = Object.keys(bodyMetricsByMetric).length;

  // Height/weight for the hero — pre-formatted, null when unset (or privacy-
  // hidden for a non-owner, since currentBodyMetrics is API-gated). Both null → the
  // hero falls back to the greeting. Mirrors the Body metrics bubble formatting.
  const heroHeightDisplay = currentBodyMetrics?.heightCm != null ? formatHeight(currentBodyMetrics.heightCm) : null;
  const heroWeightDisplay = currentBodyMetrics
    ? (currentBodyMetrics.weightDisplay != null && currentBodyMetrics.weightUnit
        ? `${currentBodyMetrics.weightDisplay} ${currentBodyMetrics.weightUnit}`
        : currentBodyMetrics.weightKg != null
          ? formatWeightWithUnit(currentBodyMetrics.weightKg, currentBodyMetrics.weightUnit)
          : null)
    : null;

  // The Body metrics card's tiles: the owner has all three (an unset one reads "—"); a visitor has only
  // the ones the server sent a value for.
  const bodyTiles: Array<'height' | 'weight' | 'age'> = !currentBodyMetrics
    ? []
    : ownerView
      ? ['height', 'weight', 'age']
      : ([
          currentBodyMetrics.heightCm != null ? 'height' : null,
          currentBodyMetrics.weightKg != null || currentBodyMetrics.weightDisplay != null ? 'weight' : null,
          currentBodyMetrics.age != null ? 'age' : null,
        ].filter(Boolean) as Array<'height' | 'weight' | 'age'>);

  // Tap a hero value → its progress overlay when there's dated history; with no
  // entries yet, an owner is sent to the editor to log the first one.
  const openBodyMetric = (key: 'height' | 'weight') => {
    if (bodyMetricsByMetric[key]?.length) setMetricOverlayKey(key);
    else if (isOwnProfile) setShowTrainingSettings(true);
  };

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center">
        <Loader2 className="w-7 h-7 text-decor animate-spin" aria-label="Loading" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="py-16 text-center text-muted">
        <p>{error}</p>
      </div>
    );
  }

  // Training privacy: the athlete elected to keep this section to themselves.
  // A friendly lock, not an error — the rest of the profile stays open.
  if (hiddenByPrivacy && !isOwnProfile) {
    return (
      <div className="tr-scope">
        <h2 className="text-h2 text-primary">Training</h2>
        <div className="mt-6">
          <SectionEmptyState
            icon={Lock}
            title="Your training is private"
            body="This athlete keeps their training numbers to themselves."
          />
        </div>
      </div>
    );
  }

  return (
    <div className="tr-scope space-y-8">
      {/* ── Training header + workout actions ─────────────────────── */}
      <div>
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
              <SectionInfo heading="Training" headingClassName="text-h2 text-primary">
                <p>Workouts, activities, body metrics, and training history.</p>
              </SectionInfo>
              {/* Muscles is private to the athlete: said beside the heading while it is open (a lock AND the words). */}
              {view === 'muscles' && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted" data-training-only-you="">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  Only you
                </span>
              )}
            </div>
            {/* Section-wide quick settings (body measurements + workout
                routines). The form seeds from currentBodyMetrics when present and
                from an empty snapshot when not — routines must stay reachable
                either way. Two placements, one visible at a time: on phones
                the action cluster stacks BELOW the heading, so the gear sits
                up here on the heading line instead; ≥sm it rides the cluster. */}
            {isOwnProfile && (
              <button
                type="button"
                onClick={() => setShowTrainingSettings(true)}
                aria-label="Training settings"
                title="Training settings"
                className={`${TRAINING_GEAR_CLASSES} flex sm:hidden`}
              >
                <Settings className="w-5 h-5" aria-hidden="true" />
              </button>
            )}
          </div>
          {isOwnProfile && (
            <div className="flex items-center gap-3 flex-wrap">
              {/* Training: three changes (Oct 22 2026) — ONE Start: Workout or Activity (StartSessionSheet). */}
              <button
                onClick={() => setShowStartSheet(true)}
                disabled={startingWorkout}
                aria-haspopup="dialog"
                className="tr-pill flex items-center gap-2 min-h-[44px] px-5 bg-brand text-white rounded-full font-bold text-sm hover:bg-brand-hover transition-colors shadow-sm disabled:opacity-60"
                data-training-start=""
              >
                {startingWorkout ? (
                  <span className="animate-spin rounded-full h-3.5 w-3.5 border-b-2 border-white" aria-hidden="true" />
                ) : (
                  <span className="w-2 h-2 bg-white rounded-full animate-pulse" aria-hidden="true" />
                )}
                Start
              </button>
              <button
                onClick={() => router.push('/app/workout/new')}
                className="tr-pill flex items-center gap-1.5 min-h-[44px] px-5 border border-border-strong text-secondary rounded-full font-semibold text-sm hover:bg-surface-muted hover:text-primary transition-colors"
              >
                <History className="w-3.5 h-3.5" aria-hidden="true" />
                Log Past Workout
              </button>
              <button
                type="button"
                onClick={() => setShowTrainingSettings(true)}
                aria-label="Training settings"
                title="Training settings"
                className={`${TRAINING_GEAR_CLASSES} hidden sm:flex`}
              >
                <Settings className="w-5 h-5" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>

        {/* Live Activities: a recording this phone did not finish */}

      </div>

      <TrainingViewSwitcher view={view} onChange={changeView} owner={ownsMuscles} />

      {/* ══ Overview: this week, the streak, the latest sessions ═══════════ */}
      {view === 'overview' && (
      <>
      {/* ── Hero: greeting, active-days ring, this week, streak, latest PB —
             always all-time-true ─────────────────────────────────────────── */}
      <TrainingHero
        profile={heroProfile}
        isOwnProfile={isOwnProfile}
        summary={weekly}
        streak={streak}
        activeDays={activeDays}
        pb={pbSpotlight}
        heightDisplay={heroHeightDisplay}
        weightDisplay={heroWeightDisplay}
        onOpenMetric={openBodyMetric}
        onOpenWeek={weekly.workouts > 0 ? () => openScope({ level: 'week', week: weekKeyOf(new Date()) }) : undefined}
        onOpenStreak={() => setShowActivityOverlay(true)}
        onOpenPb={key => { changeView('body'); setMetricOverlayKey(key); }}
        loggedUnit={loggedLiftUnit(sessions)}
      />

      <PinnedBests pins={pins.resolved} onOpen={openPin} />

      {/* ── Bubble grid — tap a card for its larger window ───────────── */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <StatBubbleCard
          span="md"
          icon={BarChart3}
          label="Weekly activity"
          onOpen={() => setShowActivityOverlay(true)}
          staggerIndex={0}
        >
          <RoundedBarChart
            bars={activityBars}
            color="var(--brand-fg)"
            height={72}
            ariaLabel="Sessions per week, last 8 weeks"
          />
        </StatBubbleCard>

        {recentSessions.length > 0 ? (
          <StatBubbleCard
            span="md"
            icon={Dumbbell}
            label="Recent sessions"
            // "One wave", phase 2: each row is a door to its session; "See all history" is the door to History.
            staggerIndex={1}
          >
            <div className="space-y-2" data-training-recent-sessions>
              {recentSessions.map(session => {
                const def = session.kind === 'activity' && isActivityType(session.activityType) ? ACTIVITY_TYPE_DEFS[session.activityType] : null;
                // A9: a sport session wears its sport — "Soccer · Practice".
                const sport = session.sportKey && session.sportKey in SPORT_REGISTRY ? SPORT_REGISTRY[session.sportKey as SportKey] : null;
                const sportLine = sport ? [sport.display_name, session.sessionKind ? SESSION_KIND_LABELS[session.sessionKind] : null].filter(Boolean).join(' · ') : null;
                const rowClass = 'ea-interactive -mx-2 flex min-h-[44px] w-[calc(100%+1rem)] items-center justify-between gap-2 rounded-lg px-2 text-left text-sm';
                const row = (
                  <>
                    <span className="flex min-w-0 items-center gap-2 font-semibold text-primary">
                      <FaIcon icon={sport ? sportIcon(sport.sport_key) : def ? activityGlyph(def.icon) : faDumbbell} className="w-4 shrink-0 text-center text-xs text-muted" />
                      {/* A sport session's sport sits under its name: side by side, both truncate at 375 px. */}
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{session.title}</span>
                        {sportLine && <span className="truncate text-xs font-normal text-muted" data-session-sport={session.sportKey}>{sportLine}</span>}
                      </span>
                      {/* Unposted (Training fixes PR 4): finished, Post or Done not reached — the diary's card opens the preview step. */}
                      {session.unposted && isOwnProfile && (
                        <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-200" data-training-finish-posting={session.id}>
                          Finish posting
                        </span>
                      )}
                      {/* A guardian is told the same fact, with nothing to do about it here. */}
                      {session.unposted && guardianView && (
                        <span className="shrink-0 rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide bg-surface-sunken text-secondary" data-training-not-posted={session.id}>
                          Not posted
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-muted whitespace-nowrap shrink-0">
                      {new Date(session.startedAt).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}
                      {session.kind === 'activity' && session.distanceM ? <> · {formatDistance(session.distanceM, unit)}</> : null}
                      {session.seconds > 0 && <> · {formatDuration(session.seconds)}</>}
                      {session.sourceName && <> · {session.sourceName}</>}
                    </span>
                  </>
                );
                return session.kind === 'activity' ? (
                  <Link key={`${session.kind}:${session.id}`} href={`/activities/${session.id}`} className={rowClass} data-session-kind={session.kind} data-session-door={session.id}>
                    {row}
                  </Link>
                ) : (
                  <button key={`${session.kind}:${session.id}`} type="button" onClick={() => openScope({ level: 'session', id: session.id })} className={rowClass} data-session-kind={session.kind} data-session-door={session.id}>
                    {row}
                  </button>
                );
              })}
            </div>
            <button type="button" onClick={() => changeView('history')} className="ea-interactive mt-1 inline-flex min-h-[44px] items-center rounded-lg text-xs font-bold text-brand-fg-strong" data-training-see-history="">
              See all history
            </button>
          </StatBubbleCard>
        ) : (
          <StatBubbleCard span="md" icon={Dumbbell} label="Recent sessions" staggerIndex={1}>
            {isOwnProfile ? (
              <SectionInfo as="p" heading="Nothing recorded yet" label="recording a session" headingClassName="text-sm font-medium text-primary" dense className="mb-3">
                <p>Record live — a workout with sets, reps and weight, or an activity with a timer or a map.</p>
              </SectionInfo>
            ) : (
              <p className="text-sm text-muted mb-3">This athlete hasn&apos;t recorded a session yet.</p>
            )}
            {isOwnProfile && (
              <button
                onClick={() => setShowStartSheet(true)}
                disabled={startingWorkout}
                aria-haspopup="dialog"
                className="tr-pill px-4 py-2 bg-brand text-white rounded-full text-xs font-bold hover:bg-brand-hover transition-colors disabled:opacity-60"
                data-training-start=""
              >
                Start your first session
              </button>
            )}
          </StatBubbleCard>
        )}

      </div>
      </>
      )}

      {/* ══ History: every workout, every activity ═════════════════════════ */}
      {view === 'history' && (
      <>
      {historyScope.level === 'session' ? (
        <SessionPage
          key={historyScope.id}
          sessionId={historyScope.id}
          isOwnProfile={isOwnProfile}
          guardianView={guardianView}
          onScope={openScope}
          onOpenPost={postId => setLinkedPostId(postId)}
          onEdit={id => router.push(`/app/workout/${id}`)}
          onShare={id => router.push(`/app/workout/${id}?step=preview`)}
          onChanged={() => fetchDataRef.current()}
          onOpenExercise={openExercisePage}
        />
      ) : (
        <TrainingTimeline profileId={profileId} isOwnProfile={isOwnProfile} scope={historyScope} onScope={openScope} unit={unit} />
      )}
      {/* A year, a month or a week is its own level: the whole list and the posted items belong to History's top. */}
      {historyScope.level === 'all' && (
      <>
      <TrainingHistory
        profileId={profileId}
        isOwnProfile={isOwnProfile}
        guardianView={guardianView}
        initialKind={focusSection === 'activities' ? 'activities' : 'all'}
        onOpenPost={postId => setLinkedPostId(postId)}
        onEditWorkout={id => router.push(`/app/workout/${id}`)}
        onShareWorkout={id => router.push(`/app/workout/${id}?step=preview`)}
        onChanged={() => fetchDataRef.current()}
      />

      {/* ── The posted training items (Convention 50: training posts are Training's — the Media tab
             never holds them). A workout or an activity has its row above; this is what was POSTED. ── */}
      <div>
        <div className="flex items-center justify-between mb-5">
          <div>
            <h3 className="text-base font-bold text-primary">Training posts</h3>
            {trainingPosts.length > 0 && (
              <p className="text-xs text-muted mt-0.5">{trainingPosts.length} post{trainingPosts.length !== 1 ? 's' : ''}</p>
            )}
          </div>
          {isOwnProfile && (
            <button
              onClick={() => setShowCreatePost(true)}
              className="tr-pill flex items-center gap-1.5 px-4 py-2 border border-border-strong text-secondary rounded-full text-sm font-semibold hover:bg-surface-muted transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Log Training
            </button>
          )}
        </div>

        {trainingPosts.length === 0 ? (
          <SectionEmptyState
            icon={Dumbbell}
            title="No training activity logged yet"
            body="Share training sessions, workouts, and gym progress to build your development history. Workouts count even when you don't post."
            cta={isOwnProfile ? { label: 'Log First Session', onClick: () => setShowCreatePost(true) } : undefined}
          />
        ) : (
          <div className="space-y-4">
            {/* The tile grid the Stats and Media tabs use (Tom, Oct 21 2026: a
                full post card showed its media ~800 px wide on a desktop
                profile); the tile carries [data-post-id] and a "+N" badge, a
                tap opens the post. The first six tiles, then Show all. */}
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2" data-training-activity-grid={shownActivityPosts.length}>
              {shownActivityPosts.map((post, index) => (
                <MediaGridItem
                  key={post.id}
                  item={toMediaItem(post, currentUserId)}
                  viewerId={currentUserId}
                  onClick={() => setActivityIndex(index)}
                />
              ))}
            </div>
            {!showAllActivity && trainingPosts.length > ACTIVITY_TILES_FIRST && (
              <button
                onClick={() => setShowAllActivity(true)}
                className="ea-interactive tr-pill w-full flex items-center justify-center gap-2 py-3 rounded-full border border-border text-sm font-semibold text-brand-fg-strong"
              >
                Show all {trainingPosts.length} posts
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            {showAllActivity && trainingPosts.length >= 20 && (
              <div className="text-center py-4">
                <p className="text-xs text-faint">Showing the most recent 20 posts</p>
              </div>
            )}
          </div>
        )}
      </div>
      </>
      )}
      </>
      )}

      {/* ══ Exercises: one row per exercise, one page per exercise ═════════ */}
      {view === 'exercises' && (
      <>
      <TrainingExercises profileId={profileId} isOwnProfile={isOwnProfile} openRef={openExercise} onOpen={changeExercise} pins={isSelf ? pins.mine : undefined} onTogglePin={pins.toggle} onBestsChanged={() => void pins.reload()} onOpenSession={id => openScope({ level: 'session', id })} />
      </>
      )}

      {/* ══ Muscles: hard sets per muscle over a period — the athlete's alone ═══ */}
      {view === 'muscles' && <TrainingMuscles />}

      {/* ══ Body & tests: height and weight, and every test (a lift is its exercise's) ═ */}
      {view === 'body' && (
      <>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 empty:hidden">
        {/* Owners update height/weight via the header gear (each save also
            appends a dated timeline entry); DOB stays an Edit Profile job and
            shows only inside the owner's detail overlay. */}
        {/* Dec 10 2026 (Tom): the owner sees all three. A visitor sees what the server sent: height and
            weight unless Body is private, and the age as a NUMBER the server worked out (never the birth
            date; on a child's profile only when a guardian turned it on). With none of them, no card. */}
        {currentBodyMetrics && bodyTiles.length > 0 && (
          <StatBubbleCard
            span="lg"
            icon={Ruler}
            iconClassName={categoryAccent('body').text}
            iconBgClassName={categoryAccent('body').chip}
            label="Body metrics"
            onOpen={() => setShowBodyOverlay(true)}
            staggerIndex={2}
          >
            <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${bodyTiles.length}, minmax(0, 1fr))` }} data-training-body-card>
              {bodyTiles.includes('height') && (
                <div className="text-center">
                  <div className="text-xl sm:text-2xl font-bold text-primary mb-0.5">{formatHeight(currentBodyMetrics.heightCm)}</div>
                  <div className="text-xs text-muted uppercase tracking-wide">Height</div>
                </div>
              )}
              {bodyTiles.includes('weight') && (
                <div className="text-center">
                  <div className="text-xl sm:text-2xl font-bold text-primary mb-0.5">
                    {currentBodyMetrics.weightDisplay && currentBodyMetrics.weightUnit
                      ? `${currentBodyMetrics.weightDisplay} ${currentBodyMetrics.weightUnit}`
                      : formatWeightWithUnit(currentBodyMetrics.weightKg, currentBodyMetrics.weightUnit)}
                  </div>
                  <div className="text-xs text-muted uppercase tracking-wide">Weight</div>
                </div>
              )}
              {bodyTiles.includes('age') && (
                <div className="text-center" data-training-body-age>
                  <div className="text-xl sm:text-2xl font-bold text-primary mb-0.5">{currentBodyMetrics.age ?? '—'}</div>
                  <div className="text-xs text-muted uppercase tracking-wide">Age</div>
                </div>
              )}
            </div>
          </StatBubbleCard>
        )}
      </div>

      {/* ── Metrics library — bubbles by category; history behind a tap ── */}
      <div>
        <div className="flex items-center justify-between mb-5">
          <div>
            <h3 className="text-base font-bold text-primary">Tests</h3>
            {totalMetrics > 0 && (
              <p className="text-xs text-muted mt-0.5">{totalMetrics} tracked</p>
            )}
          </div>
          {isOwnProfile && (
            <button
              onClick={() => setShowAddBodyMetric(true)}
              className="tr-pill flex items-center gap-1.5 px-4 py-2 bg-brand text-white rounded-full text-sm font-semibold hover:bg-brand-hover transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Add Metric
            </button>
          )}
        </div>

        {totalMetrics === 0 ? (
          <SectionEmptyState
            icon={Ruler}
            title="No tests recorded yet"
            body="Track physical development over time — speed, conditioning and body metrics. Lifting numbers live on each exercise's page."
            cta={isOwnProfile ? { label: 'Add First Metric', onClick: () => setShowAddBodyMetric(true) } : undefined}
          />
        ) : (
          <div className="space-y-6">
            {BODY_METRIC_CATEGORIES.filter(category => category.key !== 'strength').map(category => {
              const categoryMetrics = category.metrics.filter(
                m => bodyMetricsByMetric[m.key] && bodyMetricsByMetric[m.key].length > 0
              );
              if (categoryMetrics.length === 0) return null;

              return (
                <div key={category.key}>
                  <div className="flex items-center gap-2 mb-3">
                    <span
                      className="w-2.5 h-2.5 rounded-full"
                      style={{ backgroundColor: theme === 'dark' ? categoryAccent(category.key).hexDark : categoryAccent(category.key).hex }}
                      aria-hidden="true"
                    />
                    <h4 className={`text-sm font-semibold ${categoryAccent(category.key).text}`}>{category.label}</h4>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {categoryMetrics.map((m, i) => (
                      <MetricBubbleCard
                        key={m.key}
                        metricKey={m.key}
                        entries={bodyMetricsByMetric[m.key]}
                        staggerIndex={i}
                        onOpen={() => setMetricOverlayKey(m.key)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      </>
      )}

      {/* ── Modals ───────────────────────────────────────────────────── */}
      <AddBodyMetricModal
        isOpen={showAddBodyMetric}
        onClose={() => setShowAddBodyMetric(false)}
        onSaved={() => {
          setShowAddBodyMetric(false);
          fetchDataRef.current();
          if (isOwnProfile) void refreshProfile();
        }}
      />

      {showTrainingSettings && (
        <TrainingSettingsModal
          currentBodyMetrics={currentBodyMetrics ?? { heightCm: null, weightDisplay: null, weightUnit: null }}
          trainingPrivacy={trainingPrivacy}
          onClose={() => setShowTrainingSettings(false)}
          onSaved={() => {
            fetchDataRef.current();
            if (isOwnProfile) void refreshProfile();
          }}
          onManageRoutines={() => {
            setShowTrainingSettings(false);
            setShowRoutinesModal(true);
          }}
        />
      )}

      {showStartSheet && (
        <StartSessionSheet
          onClose={() => setShowStartSheet(false)}
          onWorkout={() => { setShowStartSheet(false); openStartWorkout(); }}
          onActivity={() => { setShowStartSheet(false); router.push('/activities/record'); }}
        />
      )}

      {showRoutinesModal && (
        <WorkoutRoutinesModal
          onClose={() => {
            setShowRoutinesModal(false);
            refreshRoutines();
          }}
        />
      )}

      {showCreatePost && currentUserId && (
        <CreatePostModal
          isOpen={showCreatePost}
          onClose={() => setShowCreatePost(false)}
          userId={currentUserId}
          defaultSportKey="general"
          defaultPostCategory="training"
          onPostCreated={() => {
            setShowCreatePost(false);
            fetchDataRef.current();
          }}
        />
      )}

      {/* ── Larger windows — one per bubble ──────────────────────────── */}
      {metricOverlayKey && bodyMetricsByMetric[metricOverlayKey] && (
        <MetricDetailOverlay
          metricKey={metricOverlayKey}
          entries={bodyMetricsByMetric[metricOverlayKey]}
          athleteBirthday={athleteBirthday}
          onOpenPost={postId => setLinkedPostId(postId)}
          onClose={() => setMetricOverlayKey(null)}
          pinned={isSelf ? isPinned(pins.mine, { kind: 'test', ref: metricOverlayKey }) : undefined}
          onTogglePin={isSelf ? () => pins.toggle({ kind: 'test', ref: metricOverlayKey }) : undefined}
          // Own-profile body metrics get an Update button → the bodyMetrics editor
          // (each save also appends a dated timeline entry).
          onEdit={
            isOwnProfile && (metricOverlayKey === 'height' || metricOverlayKey === 'weight')
              ? () => { setMetricOverlayKey(null); setShowTrainingSettings(true); }
              : undefined
          }
        />
      )}

      {showActivityOverlay && (
        <WeeklyActivityOverlay
          sessions={sessions}
          onClose={() => setShowActivityOverlay(false)}
          onOpenWeek={week => { setShowActivityOverlay(false); openScope({ level: 'week', week }); }}
        />
      )}

      {showBodyOverlay && (
        <BodyDetailOverlay
          currentBodyMetrics={currentBodyMetrics}
          bodyMetrics={bodyMetrics}
          isOwnProfile={ownerView}
          onOpenPost={postId => setLinkedPostId(postId)}
          onClose={() => setShowBodyOverlay(false)}
        />
      )}

      <PostDetailModal
        postId={linkedPostId ?? (activityIndex !== null ? shownActivityPosts[activityIndex]?.id ?? null : null)}
        isOpen={linkedPostId !== null || activityIndex !== null}
        onClose={() => {
          setLinkedPostId(null);
          setActivityIndex(null);
        }}
        onNavigate={direction => {
          setActivityIndex(i => {
            if (i === null) return i;
            if (direction === 'prev') return Math.max(0, i - 1);
            return Math.min(shownActivityPosts.length - 1, i + 1);
          });
        }}
        showNavigation={linkedPostId === null && shownActivityPosts.length > 1}
        currentUserId={currentUserId}
      />
    </div>
  );
}
