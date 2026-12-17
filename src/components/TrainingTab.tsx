'use client';

import { useState, useEffect, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Plus, Dumbbell, ChevronDown, Lock } from 'lucide-react';
import AddBodyMetricModal from './AddBodyMetricModal';
import CreatePostModal from './CreatePostModal';
import MediaGridItem from './media/MediaGridItem';
import { toMediaItem } from '@/lib/training/media-item';
import PostDetailModal from './PostDetailModal';
import { useAuth } from '@/lib/auth';
import { useDirtyClose } from '@/hooks/useDirtyClose';
import ConfirmModal from '@/components/ConfirmModal';
import { COPY } from '@/lib/copy';
import { formatHeight, formatWeightWithUnit, parseDateLocal } from '@/lib/formatters';
import {
  mergeTrainingSessions,
  sessionsStreakWeeks,
  sessionsWeekDays,
  sessionsWeeklyBars,
  type ActivitySession,
  type TrainingSession,
} from '@/lib/training/sessions';
import { readUnitPreference } from '@/lib/activities/format';
import { useStartWorkout } from '@/hooks/useStartWorkout';
import TrainingProfileCard from './training/TrainingProfileCard';
import TrainingTabs from './training/TrainingTabs';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton } from './training/TrainingCard';
import StrongestLifts from './training/StrongestLifts';
import LatestClips from './training/LatestClips';
import RoutinesView from './training/RoutinesView';
import BodyView from './training/BodyView';
import GoalsCard from './training/GoalsCard';
import ProgressPhotos from './training/ProgressPhotos';
import { useWeightOnCharts } from './training/useWeightOnCharts';
import { useWideScreen } from './training/useWideScreen';
import TrainingNewAthlete, { TrainingNothingYet } from './training/TrainingNewAthlete';
import { weighInsOf } from '@/lib/training/body';
import { EXERCISE_CATALOG } from '@/lib/workout-config';
import { MUSCLE_TAGS } from '@/lib/workouts/muscles';
import { builderExercise, exercisesForMuscles } from '@/lib/workouts/routine-list';
import type { RoutineExercise } from '@/lib/workouts/routines';
import {
  isStaleTrainingQuery,
  parseTrainingAddress,
  trainingViewSearch,
  type ProgressShow,
  type TrainingAddress,
  type TrainingQuery,
  type TrainingView,
} from '@/lib/training/views';
import ProgressView from './training/ProgressView';
import OverviewDonut from './training/OverviewDonut';
import { regionOfAreaId } from '@/lib/workouts/muscle-history';
import { parseProgressRange, parseRecordsFilter, type ProgressRange, type RecordsFilter } from '@/lib/training/progress';
import TrainingMuscles from './training/TrainingMuscles';
import PinnedBests from './training/PinnedBests';
import { useTrainingPins } from '@/hooks/useTrainingPins';
import { isPinned, type TrainingPin } from '@/lib/training/pins';
import MetricDetailOverlay from './training/MetricDetailOverlay';
import TrainingCalendar from './training/TrainingCalendar';
import WorkoutPage from './training/WorkoutPage';
import { historyScopeSearch, parseHistoryScope, type HistoryScope } from '@/lib/training/timeline';
import { calendarSearch, parseCalendarAddress, type CalendarMonth } from '@/lib/training/calendar';
import BodyDetailOverlay from './training/BodyDetailOverlay';
import RoundedBarChart from './training/RoundedBarChart';
import WeeklyActivityOverlay from './training/WeeklyActivityOverlay';
import TrainingSettingsModal from './training/TrainingSettingsModal';
import StartSessionSheet from './workouts/StartSessionSheet';
import SectionEmptyState from './SectionEmptyState';
import type { BodyMetricEntry } from './training/metric-stats';
import type { TrainingPrivacy } from '@/lib/training-privacy';

/** What the address bar holds, as views.ts reads it. `alias` is the host's own word for the old tab (`?tab=activities`). */
function trainingQueryOf(search: string, alias: string | null): TrainingQuery {
  const query = new URLSearchParams(search);
  return { tab: alias ?? query.get('tab'), view: query.get('view'), show: query.get('show'), lift: query.get('lift'), exercise: query.get('exercise') };
}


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
  /** The athlete's name as the host page already shows it (the profile card's first line). */
  athleteName?: string;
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

/** The training posts grid shows this many tiles before "Show all" (two rows on a phone, one on a wide screen). */
const ACTIVITY_TILES_FIRST = 6;

// ── TrainingTab (main) ────────────────────────────────────────────────────────

export default function TrainingTab({ profileId, currentUserId, isOwnProfile = false, focusSection, athleteName }: TrainingTabProps) {
  const router = useRouter();
  // A body measurement also writes profiles.height_cm / weight_display — the
  // shared profile (Edit Profile, Settings → Account) must follow it.
  const { refreshProfile, profile: ownProfile, managedProfiles, initialAuthCheckComplete } = useAuth();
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
  // The first twenty posts arrive with the tab; `next` is where "Load more" goes on, `total` every post this reader may see.
  const [postsNext, setPostsNext] = useState<string | null>(null);
  const [postsTotal, setPostsTotal] = useState<number | null>(null);
  const [morePosts, setMorePosts] = useState<'idle' | 'loading' | 'failed'>('idle');
  const postsEpoch = useRef(0);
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
  // A visitor on a profile whose workouts are private (the `workouts` switch): no streak, no days, no week bars.
  const [workoutsHidden, setWorkoutsHidden] = useState(false);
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
  // Training tab redesign, Task A (Dec 14 2026): four views behind one row of tabs — Overview, Progress,
  // Calendar, Routines — the place in the URL (?tab=training&view=progress&lift=bench_press). Read in the
  // initializer, window-guarded: this component renders its grey shapes first on both sides, so the first
  // DOM cannot diverge. Every address the five old views wrote still lands (views.ts).
  const aliasTab = focusSection === 'activities' ? 'activities' : null;
  const [asked, setAddress] = useState<TrainingAddress>(() =>
    parseTrainingAddress(typeof window === 'undefined' ? { tab: aliasTab } : trainingQueryOf(window.location.search, aliasTab), true)
  );
  // PR 7: the pinned showcase — what this viewer may see of the athlete's pins; the athlete (never a
  // guardian, never a visitor) pins and unpins where each best is.
  const isSelf = !!currentUserId && currentUserId === profileId;
  // Routines and the muscle map are the athlete's alone: the address may ask for them (the viewer's id can arrive
  // after the first render), but anyone else is shown the nearest shared place and never the tab. The routes behind
  // them read only the caller's own rows.
  const ownsTab = !!isOwnProfile && isSelf;
  const view: TrainingView = asked.view === 'routines' && !ownsTab ? 'overview' : asked.view;
  const show: ProgressShow | null = view !== 'progress' || (asked.show === 'muscles' && !ownsTab) ? null : asked.show;
  const lift = view === 'progress' && show === null ? asked.lift : null;
  // Task B: the chart's range (&range=, 3M when absent) and the Records filter (&filter=) ride the same address.
  const readRange = () => parseProgressRange(new URLSearchParams(window.location.search).get('range'));
  const readFilter = () => parseRecordsFilter(new URLSearchParams(window.location.search).get('filter'));
  const [range, setRange] = useState<ProgressRange>(() => (typeof window === 'undefined' ? '3m' : readRange()));
  const [recordsFilter, setRecordsFilter] = useState<RecordsFilter>(() => (typeof window === 'undefined' ? 'all' : readFilter()));
  // Task C: the muscle map's selected area (&area=legs). None named = the most trained one is shown.
  const readArea = (search: string) => {
    const id = new URLSearchParams(search).get('area');
    return regionOfAreaId(id) ? id : null;
  };
  const [area, setArea] = useState<string | null>(() => (typeof window === 'undefined' ? null : readArea(window.location.search)));
  // "Build a routine for these" opens a new routine on the Routines tab with one exercise a muscle already in it (Task E).
  const [routineSeed, setRoutineSeed] = useState<RoutineExercise[] | null>(null);
  const pins = useTrainingPins(profileId, isSelf);
  // One workout's own page (&session=<id>) or the Calendar itself. Opening a workout is a HISTORY ENTRY (pushState):
  // Back returns to where it was opened. (The Year / Month / Week levels of the old History are the month grid's now.)
  const readScope = (): HistoryScope => parseHistoryScope({ session: new URLSearchParams(window.location.search).get('session') });
  const [historyScope, setHistoryScope] = useState<HistoryScope>(() => (typeof window === 'undefined' ? { level: 'all' } : readScope()));
  // A workout's page was opened from inside this tab (a history entry was pushed): its Back is the browser's Back.
  const openedHere = useRef(false);
  const openScope = (scope: HistoryScope) => {
    setAddress({ view: 'calendar', show: null, lift: null });
    setHistoryScope(scope);
    openedHere.current = true;
    window.history.pushState(null, '', `${window.location.pathname}${historyScopeSearch(scope)}`);
  };
  // Task D: the Calendar's month and day (&month=YYYY-MM&day=YYYY-MM-DD; the current month and no day write nothing).
  // An old History address (&week=, &year=) names its month.
  const readCalendar = () => {
    const query = new URLSearchParams(window.location.search);
    return parseCalendarAddress({ month: query.get('month'), day: query.get('day'), week: query.get('week'), year: query.get('year') }, new Date());
  };
  const [calendar, setCalendar] = useState<{ month: CalendarMonth; day: string | null }>(() =>
    typeof window === 'undefined' ? { month: { year: 2026, month: 1 }, day: null } : readCalendar()
  );
  const changeCalendar = (month: CalendarMonth, day: string | null) => {
    setCalendar({ month, day });
    window.history.replaceState(null, '', `${window.location.pathname}${calendarSearch(month, day, new Date())}`);
  };
  /** A workout page's Back: where it was opened from; a page opened by its link goes to the Calendar. */
  const leaveWorkout = () => {
    if (openedHere.current) return window.history.back();
    setHistoryScope({ level: 'all' });
    window.history.replaceState(null, '', `${window.location.pathname}${calendarSearch(calendar.month, calendar.day, new Date())}`);
  };
  // Back / Forward land on an address this tab wrote: read the place and the level from it again.
  useEffect(() => {
    const onPop = () => {
      const query = new URLSearchParams(window.location.search);
      if (query.get('tab') !== 'training') return;
      setAddress(parseTrainingAddress(trainingQueryOf(window.location.search, null), true));
      setRange(parseProgressRange(query.get('range')));
      setRecordsFilter(parseRecordsFilter(query.get('filter')));
      setArea(regionOfAreaId(query.get('area')) ? query.get('area') : null);
      setHistoryScope(parseHistoryScope({ session: query.get('session') }));
      setCalendar(parseCalendarAddress({ month: query.get('month'), day: query.get('day'), week: query.get('week'), year: query.get('year') }, new Date()));
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  // An address in the old words (view=history, &exercise=, ?tab=activities) or one this viewer may not have is
  // rewritten IN PLACE to the one this tab writes, so what is shown and what the address says agree. Who the
  // viewer is decides the owner-only places, so that half waits for the sign-in check.
  useEffect(() => {
    const tab = new URLSearchParams(window.location.search).get('tab');
    if (tab !== 'training' && tab !== 'activities' && tab !== 'vitals') return;
    const owner = initialAuthCheckComplete ? ownsTab : true;
    const q = trainingQueryOf(window.location.search, null);
    const query = new URLSearchParams(window.location.search);
    // The old History's levels (&week=, &year=) are stale under the Calendar too: they name a month now.
    const oldLevel = query.get('session') === null && (query.get('week') !== null || query.get('year') !== null);
    if (!isStaleTrainingQuery(q, owner) && !oldLevel) return;
    const at = parseTrainingAddress(q, owner);
    const session = parseHistoryScope({ session: query.get('session') });
    const month = parseCalendarAddress({ month: query.get('month'), day: query.get('day'), week: query.get('week'), year: query.get('year') }, new Date());
    const search =
      at.view === 'calendar'
        ? session.level === 'session' ? historyScopeSearch(session) : calendarSearch(month.month, month.day, new Date())
        : trainingViewSearch(at.view, { show: at.show, lift: at.lift, range: parseProgressRange(query.get('range')), filter: parseRecordsFilter(query.get('filter')), area: at.show === 'muscles' ? readArea(window.location.search) : null });
    window.history.replaceState(null, '', `${window.location.pathname}${search}`);
  }, [initialAuthCheckComplete, ownsTab]);
  const changeView = (next: TrainingView) => {
    setAddress({ view: next, show: null, lift: null });
    setHistoryScope({ level: 'all' });
    setCalendar(parseCalendarAddress({}, new Date()));
    setArea(null);
    setRoutineSeed(null);
    // The hosts mirror the tab the same way (replaceState, no navigation): shareable, refresh-stable.
    window.history.replaceState(null, '', `${window.location.pathname}${trainingViewSearch(next)}`);
  };
  /** Progress's parts: a lift, the muscle map, the body, Records. Records is a step (a history entry): Back returns to Progress. */
  const changeShow = (next: ProgressShow | null) => {
    setAddress({ view: 'progress', show: next, lift: null });
    setHistoryScope({ level: 'all' });
    if (next === 'records') setRecordsFilter('all');
    setArea(null);
    const search = trainingViewSearch('progress', { show: next, range });
    if (next === 'records') window.history.pushState(null, '', `${window.location.pathname}${search}`);
    else window.history.replaceState(null, '', `${window.location.pathname}${search}`);
  };
  /** The Overview's "All N sessions": a step to the Calendar (a history entry: Back returns to the Overview). */
  const openAllSessions = () => {
    setAddress({ view: 'calendar', show: null, lift: null });
    setHistoryScope({ level: 'all' });
    setCalendar(parseCalendarAddress({}, new Date()));
    window.history.pushState(null, '', `${window.location.pathname}${trainingViewSearch('calendar')}`);
  };
  /** From another place to a lift's page: a step, so a history entry — Back returns to where it was opened. */
  const openLiftPage = (ref: string) => {
    setAddress({ view: 'progress', show: null, lift: ref });
    setHistoryScope({ level: 'all' });
    window.history.pushState(null, '', `${window.location.pathname}${trainingViewSearch('progress', { lift: ref, range })}`);
  };
  const changeLift = (ref: string | null) => {
    setAddress({ view: 'progress', show: null, lift: ref });
    window.history.replaceState(null, '', `${window.location.pathname}${trainingViewSearch('progress', { lift: ref, range })}`);
  };
  // Task B: a tested-max form sits on the page now (it was inside a window). Leaving it with something typed
  // and not saved asks first, through the one discard rule (and the browser's own prompt on a refresh).
  const formDirty = useRef(false);
  const pendingLeave = useRef<() => void>(() => undefined);
  const { requestClose: requestLeave, confirmOpen: leaveOpen, confirmDiscard: confirmLeave, cancelDiscard: cancelLeave } = useDirtyClose(
    () => formDirty.current,
    () => {
      formDirty.current = false;
      pendingLeave.current();
    }
  );
  const guarded = (go: () => void) => {
    pendingLeave.current = go;
    requestLeave();
  };
  /** The range of a lift's chart: 1M, 3M, 1Y, All. In place. */
  const changeRange = (next: ProgressRange) => {
    setRange(next);
    window.history.replaceState(null, '', `${window.location.pathname}${trainingViewSearch('progress', { show, lift, range: next, area })}`);
  };
  /** The muscle map's selected area. In place. */
  const changeArea = (next: string | null) => {
    setArea(next);
    window.history.replaceState(null, '', `${window.location.pathname}${trainingViewSearch('progress', { show: 'muscles', range, area: next })}`);
  };
  /** The Overview's "Body map": a step to the muscle map (a history entry: Back returns to the Overview), on the area the donut had selected. */
  const openBodyMap = (next: string | null) => {
    setAddress({ view: 'progress', show: 'muscles', lift: null });
    setHistoryScope({ level: 'all' });
    setArea(next);
    window.history.pushState(null, '', `${window.location.pathname}${trainingViewSearch('progress', { show: 'muscles', range, area: next })}`);
  };
  /** "Build a routine for these": the Routines tab with a new routine open, one catalog exercise a muscle in it. */
  const buildRoutine = (muscles: readonly string[]) => {
    changeView('routines');
    const picked = exercisesForMuscles(muscles, EXERCISE_CATALOG, MUSCLE_TAGS);
    // With nothing to offer for these muscles the builder still opens, empty. The builder is a step: Back returns to the list.
    setRoutineSeed(picked.map(p => builderExercise(p, true)));
    window.history.pushState(null, '', `${window.location.pathname}?tab=training&view=routines&routine=new`);
  };
  /** The Records filter. In place. */
  const changeRecordsFilter = (next: RecordsFilter) => {
    setRecordsFilter(next);
    window.history.replaceState(null, '', `${window.location.pathname}${trainingViewSearch('progress', { show: 'records', filter: next })}`);
  };
  /** A pinned best opens its own page: the lift's, or the test's window in Progress's body part. */
  const openPin = (pin: TrainingPin) => {
    if (pin.kind === 'exercise') {
      changeLift(pin.ref);
      return;
    }
    changeShow('body');
    setMetricOverlayKey(pin.ref);
  };
  const [showBodyOverlay, setShowBodyOverlay] = useState(false);
  // A card with its own read (strongest lifts, clips) asks again when something was saved.
  const [cardEpoch, setCardEpoch] = useState(0);
  // Training: three changes (Oct 22 2026) — Start offers Workout or Activity.
  const [showStartSheet, setShowStartSheet] = useState(false);
  // The weeks' own window (time, volume, load per week), behind the "Workouts per week" bars until Task H.
  const [showActivityOverlay, setShowActivityOverlay] = useState(false);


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
          postsEpoch.current += 1; // a "Load more" still on its way belongs to the list this replaces
          setTrainingPosts(data.trainingPosts || []);
          setPostsNext(typeof data.trainingPostsNext === 'string' ? data.trainingPostsNext : null);
          setPostsTotal(typeof data.trainingPostsTotal === 'number' ? data.trainingPostsTotal : null);
          setMorePosts('idle');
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
            // Private is not zero: the route says the workouts are not shared, and the page says so too.
            setWorkoutsHidden(year.hidden === true);
          } else {
            setActivitySessions([]);
            setYearWorkouts([]);
            setStreakStarts(null);
            setWorkoutsHidden(false);
          }
          setCardEpoch(n => n + 1);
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
  // The Routines tab edits the list in place: what the start screen offers is read again on the way out.
  const leftRoutines = useRef(false);
  useEffect(() => {
    if (view === 'routines') {
      leftRoutines.current = true;
      return;
    }
    if (!leftRoutines.current) return;
    leftRoutines.current = false;
    refreshRoutines();
    // refreshRoutines is a new function each render; the view is what this follows.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs on leaving the Routines tab only
  }, [view]);

  // Every session — completed workouts and activities — newest first.
  const sessions = useMemo(() => mergeTrainingSessions(yearWorkouts, activitySessions), [yearWorkouts, activitySessions]);
  const streak = useMemo(() => sessionsStreakWeeks(streakStarts ? streakStarts.map(startedAt => ({ startedAt })) : sessions), [streakStarts, sessions]);
  // The profile card's seven tiles: the days of this week that hold a workout or an activity.
  const weekDays = useMemo(() => sessionsWeekDays(sessions), [sessions]);
  // Nothing recorded, ever: the streak reads as a dash, not as a zero.
  const hasRecorded = sessions.length > 0 || (streakStarts?.length ?? 0) > 0;
  // ONE system of bests (Training redesign PR 6, Nov 11 2026): a lift's numbers are its exercise's
  // (logged sets and tested maxes). What Progress's body part holds is everything else: the tests and the body.
  const testMetrics = useMemo(() => bodyMetrics.filter(entry => entry.metric_category !== 'strength'), [bodyMetrics]);
  // Task F: the weigh-ins (the existing body metrics history), oldest first, for the weight line and the lift charts.
  const weighIns = useMemo(() => weighInsOf(bodyMetrics), [bodyMetrics]);
  const weightOnCharts = useWeightOnCharts(ownsTab);
  const wide = useWideScreen();
  const [showAllActivity, setShowAllActivity] = useState(false);
  const shownActivityPosts = showAllActivity ? trainingPosts : trainingPosts.slice(0, ACTIVITY_TILES_FIRST);
  const postCount = Math.max(postsTotal ?? 0, trainingPosts.length);
  const loadMorePosts = async () => {
    if (!postsNext || morePosts === 'loading') return;
    const epoch = postsEpoch.current;
    setMorePosts('loading');
    try {
      const res = await fetch(`/api/profile/${profileId}/training/posts?cursor=${encodeURIComponent(postsNext)}`, { credentials: 'include', cache: 'no-store' });
      if (!res.ok) throw new Error(String(res.status));
      const data = await res.json();
      if (epoch !== postsEpoch.current) return;
      const got: TrainingPost[] = Array.isArray(data.posts) ? data.posts : [];
      setTrainingPosts(old => [...old, ...got.filter(post => !old.some(o => o.id === post.id))]);
      setPostsNext(typeof data.next === 'string' ? data.next : null);
      setMorePosts('idle');
    } catch {
      if (epoch === postsEpoch.current) setMorePosts('failed');
    }
  };

  // "Workouts per week": the last 8 weeks, workouts and activities, the count above each bar.
  // Under the bars: the first week's date at the left and "This week" at the right, on a line of their own
  // (a label under each narrow bar was cut to "Oc…" on a phone).
  const weekBars = useMemo(() => sessionsWeeklyBars(sessions, 8), [sessions]);
  const weekLabel = (weekStart: string) => parseDateLocal(weekStart).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const weeksFrom = weekBars.length > 0 ? weekLabel(weekBars[0].weekStart) : '';
  const activityBars = weekBars.map(bar => ({
    label: '',
    value: bar.workouts,
    highlight: bar.isCurrent,
    meta: `Week of ${weekLabel(bar.weekStart)} — ${bar.workouts} session${bar.workouts !== 1 ? 's' : ''}`,
  }));

  const [unit] = useState(() => (typeof window === 'undefined' ? 'km' : readUnitPreference()));
  // Group bodyMetrics by metric key (all-time — bubbles never lie either)
  const bodyMetricsByMetric: Record<string, BodyMetricEntry[]> = {};
  for (const entry of testMetrics) {
    if (!bodyMetricsByMetric[entry.metric_key]) bodyMetricsByMetric[entry.metric_key] = [];
    bodyMetricsByMetric[entry.metric_key].push(entry);
  }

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

  // The tab's root wears the workout look (`.ea-mech.ea-gym`, the recorder's colours, borders and type) at
  // every state — loading, failed, private, ready — so the tab never changes colour as it fills.
  const ROOT = 'tr-scope ea-mech ea-gym space-y-3 rounded-2xl p-3 sm:p-4';
  const rootStyle = { color: 'var(--mech-text)' } as const;
  const firstName = heroProfile?.firstName?.trim() || null;
  const cardName = athleteName?.trim() || firstName || 'Athlete';

  // Loading: grey shapes the size of the content, never a spinner in the middle of the tab.
  if (loading) {
    return (
      <div className={ROOT} style={rootStyle} data-training-tab="loading">
        <TrainingCardSkeleton rows={1} tall />
        <TrainingCardSkeleton rows={4} />
        <TrainingCardSkeleton rows={1} tall />
      </div>
    );
  }

  // Failed: one line and "Try again".
  if (error) {
    return (
      <div className={ROOT} style={rootStyle} data-training-tab="error">
        <TrainingCardError
          what="Training"
          onRetry={() => {
            setLoading(true);
            void fetchDataRef.current();
          }}
        />
      </div>
    );
  }

  // Training privacy: the athlete keeps this whole tab to themselves. One card, in words written for
  // the READER (never "your"), and nothing else from the tab — no tabs, no numbers, no empty frames.
  if (hiddenByPrivacy && !isOwnProfile) {
    return (
      <div className={ROOT} style={rootStyle} data-training-tab="private">
        <TrainingProfileCard name={cardName} avatarUrl={heroProfile?.avatarUrl ?? null} height={null} weight={null} age={null} week={null} />
        <TrainingCard data-training-private="all">
          <div className="flex flex-col items-center gap-2 py-6 text-center">
            <Lock className="h-10 w-10" style={{ color: 'var(--mech-label)' }} aria-hidden="true" />
            <p className="text-lg font-bold">{firstName ?? 'This athlete'} keeps training private</p>
            <p className="text-sm" style={{ color: 'var(--mech-text-soft)' }}>
              Nothing from this tab is shared.
            </p>
          </div>
        </TrainingCard>
      </div>
    );
  }

  // The large screen (Task G): at 1280 px and up the tab is three columns. The first holds the profile card,
  // Start, the tabs and (on Overview) the Training focus; the rest is the open view. On Overview the rest is
  // two columns: the lift view with the goals, then the lists.
  // A tablet held sideways and a small laptop (1024 to 1279 px, Dec 16 2026): two columns. The first is the same
  // (320 px, a phone's width, so every card in it is laid out as on a phone); the second is the open view, one
  // column. The Overview's lift view stays unmounted under 1280 (`wide`), so this step reads nothing more.
  const overviewWide = view === 'overview' && wide;
  return (
    <div className={`${ROOT} lg:grid lg:grid-cols-[320px_minmax(0,1fr)] lg:items-start lg:gap-4 lg:space-y-0 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]`} style={rootStyle} data-training-tab="ready" data-training-layout={wide ? 'columns' : 'column'}>
      <div className="min-w-0 space-y-3" data-training-column="profile">
      {/* ── The profile card: who, the body's numbers this viewer may see, the streak and the week's days.
             The gear (Training settings) is the athlete's own. With the workouts private, no streak and no days. ── */}
      <TrainingProfileCard
        name={cardName}
        avatarUrl={heroProfile?.avatarUrl ?? null}
        height={heroHeightDisplay}
        weight={heroWeightDisplay}
        age={currentBodyMetrics?.age ?? null}
        week={workoutsHidden ? null : { streak: hasRecorded ? streak : null, days: weekDays }}
        onSettings={isOwnProfile ? () => setShowTrainingSettings(true) : undefined}
      />

      {/* ONE Start (Training: three changes, Oct 22 2026): Workout or Activity (StartSessionSheet). */}
      {isOwnProfile && (
        <button
          type="button"
          onClick={() => setShowStartSheet(true)}
          disabled={startingWorkout}
          aria-haspopup="dialog"
          className="ea-gym-gold flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl text-[17px] font-extrabold"
          data-training-start=""
        >
          {startingWorkout && <span className="h-4 w-4 animate-spin rounded-full border-b-2 border-current" aria-hidden="true" />}
          Start workout
        </button>
      )}

      <TrainingTabs view={view} onChange={next => guarded(() => changeView(next))} owner={ownsTab} />

      {/* Training focus: each body area's share of the last 30 days' hard sets. The athlete's alone (the read takes no profile id).
          On a phone it is the Overview's first card; on the large screen it sits under the tabs, in the first column. */}
      {view === 'overview' && ownsTab && hasRecorded && <OverviewDonut reloadKey={cardEpoch} onBodyMap={openBodyMap} />}
      </div>

      <div className={`min-w-0 space-y-3 ${overviewWide ? 'xl:grid xl:grid-cols-2 xl:items-start xl:gap-4 xl:space-y-0' : ''}`} data-training-column="view">
      {/* ══ Overview: the glance — the strongest lifts, the weeks, the latest clips ═══════════ */}
      {view === 'overview' && (
      <div className="min-w-0 space-y-3 xl:order-2" data-training-overview="">
      {/* Before the first workout: the athlete sees what will fill in and an offer of a first routine; a visitor one line. */}
      {!hasRecorded && !workoutsHidden && (ownsTab ? <TrainingNewAthlete onBuildRoutine={() => buildRoutine([])} /> : !isOwnProfile ? <TrainingNothingYet firstName={firstName} /> : null)}

      {/* The four heaviest lifts; a row opens that lift on Progress. Absent for a visitor who may not see bests. */}
      <StrongestLifts profileId={profileId} reloadKey={cardEpoch} onOpen={openLiftPage} />

      {/* The athlete's pins stay until the old views are removed (Task H): nothing an athlete pinned is lost on the way. */}
      <PinnedBests pins={pins.resolved} onOpen={openPin} />

      {/* Workouts and activities per week, the last 8 weeks, the count above each bar. Private is not zero:
          with the workouts not shared, one line in the READER's words stands where the bars would be. */}
      {workoutsHidden ? (
        <TrainingCard data-training-private="workouts">
          <p className="flex items-center gap-2 text-sm font-semibold">
            <Lock className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-label)' }} aria-hidden="true" />
            {firstName ?? 'This athlete'} keeps workouts private
          </p>
        </TrainingCard>
      ) : !hasRecorded ? null : (
        <TrainingCard heading="Workouts per week" trailing={<span className="ea-mech-micro">8 weeks</span>} data-training-weeks="">
          {/* For the athlete (and a guardian) the bars are a door to the weeks' own window: time, volume and
              load per week. A visitor reads the bars only (load is built on effort, which is not shared). */}
          {(() => {
            const bars = (
              <>
                <RoundedBarChart bars={activityBars} color="var(--gym-primary)" height={88} valueLabels="all" ariaLabel="Workouts and activities per week, last 8 weeks" />
                <div className="mt-1 flex justify-between text-xs" style={{ color: 'var(--mech-label)' }} aria-hidden="true">
                  <span>{weeksFrom}</span>
                  <span>This week</span>
                </div>
              </>
            );
            return ownerView ? (
              <button type="button" onClick={() => setShowActivityOverlay(true)} aria-haspopup="dialog" aria-label="Workouts per week: open each week's totals" className="block w-full rounded-xl text-left" data-training-weeks-door="">
                {bars}
              </button>
            ) : (
              bars
            );
          })()}
          {/* The bars are eight weeks; every session, however old, is listed on the Calendar. The number is all-time. */}
          <button type="button" onClick={openAllSessions} className="ea-gym-key mt-3 inline-flex min-h-[44px] w-full items-center justify-center rounded-full px-4 text-sm font-semibold" data-training-all-sessions={streakStarts?.length ?? ''}>
            {streakStarts ? (streakStarts.length === 1 ? 'See the session' : `All ${streakStarts.length} sessions`) : 'All sessions'}
          </button>
        </TrainingCard>
      )}

      {/* The newest three clips; a clip opens the workout it was recorded in. No clips, no row. */}
      <LatestClips profileId={profileId} reloadKey={cardEpoch} onOpen={id => openScope({ level: 'session', id })} />
      </div>
      )}

      {/* ══ Calendar (Task D): the month grid, the selected day, "Earlier this month"; a workout opens its own page.
             Log Past Workout is the "+" on the selected day (the athlete's own tab only). ═══ */}
      {view === 'calendar' && (
      <>
      {historyScope.level === 'session' ? (
        <WorkoutPage
          key={historyScope.id}
          sessionId={historyScope.id}
          isOwnProfile={isOwnProfile}
          guardianView={guardianView}
          onBack={leaveWorkout}
          onOpenPost={postId => setLinkedPostId(postId)}
          onChanged={() => fetchDataRef.current()}
          onOpenExercise={openLiftPage}
        />
      ) : (
        <TrainingCalendar
          profileId={profileId}
          canLog={ownsTab}
          firstName={firstName}
          month={calendar.month}
          day={calendar.day}
          onMonth={month => changeCalendar(month, null)}
          onDay={day => changeCalendar(calendar.month, day)}
          onOpenWorkout={id => openScope({ level: 'session', id })}
          onLogPast={day => router.push(`/app/workout/new?date=${day}`)}
          reloadKey={cardEpoch}
          unit={unit}
        />
      )}
      {/* The posted items belong to the Calendar itself, not to one workout's page. */}
      {/* A reader who is not the athlete is shown the posts when there are some, and no empty frame when there are none. */}
      {historyScope.level !== 'session' && (isOwnProfile || trainingPosts.length > 0) && (
      <>

      {/* ── The posted training items (Convention 50: training posts are Training's — the Media tab
             never holds them). A workout or an activity has its row above; this is what was POSTED. ── */}
      <div>
        <div className="flex items-center justify-between mb-5">
          <div>
            <h3 className="text-base font-bold text-primary">Training posts</h3>
            {trainingPosts.length > 0 && (
              <p className="text-xs text-muted mt-0.5">{postCount} post{postCount !== 1 ? 's' : ''}</p>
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
                {postsNext ? 'Show more posts' : `Show all ${trainingPosts.length} posts`}
                <ChevronDown className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            {showAllActivity && postsNext && (
              <>
                {morePosts === 'failed' && <p className="text-center text-sm text-secondary" role="alert">More posts could not be loaded.</p>}
                <button
                  onClick={() => void loadMorePosts()}
                  disabled={morePosts === 'loading'}
                  className="ea-interactive tr-pill w-full flex items-center justify-center gap-2 py-3 rounded-full border border-border text-sm font-semibold text-brand-fg-strong disabled:opacity-50"
                  data-training-posts-more=""
                >
                  {morePosts === 'loading' ? 'Loading…' : morePosts === 'failed' ? 'Try again' : 'Load more'}
                </button>
              </>
            )}
          </div>
        )}
      </div>
      </>
      )}
      </>
      )}

      {/* ══ Progress: the trend. Until its own tasks (B, C, F) it holds the three old views, one at a time:
             the lifts (one row per exercise, one page per exercise), the muscle map (the athlete's alone),
             the body and the tests. ═══ */}
      {/* On the large screen the Overview's middle column is this same view (the lift, the goals, the tests):
          a key in it opens Progress. It is not mounted on a narrower Overview. */}
      {(overviewWide || view === 'progress') && (
      <div className="min-w-0 space-y-3 xl:order-1" data-training-progress-column={view === 'progress' ? 'view' : 'overview'}>
      <ProgressView
        profileId={profileId}
        owner={ownsTab}
        firstName={firstName}
        show={show}
        lift={lift}
        range={range}
        filter={recordsFilter}
        onShow={next => guarded(() => changeShow(next))}
        onLift={ref => guarded(() => changeLift(ref))}
        onDirtyChange={dirty => {
          formDirty.current = dirty;
        }}
        onRange={changeRange}
        onFilter={changeRecordsFilter}
        onOpenSession={id => guarded(() => openScope({ level: 'session', id }))}
        onOpenTest={key => setMetricOverlayKey(key)}
        tests={bodyMetricsByMetric}
        reloadKey={cardEpoch}
        onBestsChanged={() => { void pins.reload(); setCardEpoch(n => n + 1); }}
        pins={isSelf ? pins.mine : undefined}
        onTogglePin={pins.toggle}
        // Hard sets per muscle over a period — the athlete's alone (redrawn in Task C).
        muscles={ownsTab ? <TrainingMuscles profileId={profileId} range={range} onRange={changeRange} area={area} onArea={changeArea} onOpenLift={openLiftPage} onBuildRoutine={buildRoutine} /> : null}
        // Body weight on a lift's chart: the athlete's own setting, their own weigh-ins.
        bodyWeight={weightOnCharts.on ? weighIns : undefined}
        // Goals: the athlete's side only (a full guardian reads and changes nothing).
        goals={ownerView ? <GoalsCard profileId={profileId} canEdit={ownsTab} reloadKey={cardEpoch} /> : null}
        // A fitness test is added from the tests card (the athlete's own key).
        onAddTest={isOwnProfile ? () => setShowAddBodyMetric(true) : undefined}
        // Body: the weight line, Weigh in, the tiles, the progress photos (Task F).
        body={
          <BodyView
            isSelf={ownsTab}
            ownerSide={ownerView}
            firstName={firstName}
            current={currentBodyMetrics}
            tiles={bodyTiles}
            weighIns={ownerView ? weighIns : []}
            onWeighIn={() => setShowTrainingSettings(true)}
            onHistory={() => setShowBodyOverlay(true)}
            weightOnCharts={weightOnCharts.on}
            onWeightOnCharts={weightOnCharts.set}
            weightOnChartsFailed={weightOnCharts.failed}
            photos={<ProgressPhotos />}
          />
        }
      />
      </div>
      )}

      {/* ══ Routines: the athlete's own, and theirs alone (Task E: the list, the quick preview, the builder) ═══ */}
      {view === 'routines' && (
        <RoutinesView profileId={profileId} seed={routineSeed} onSeedUsed={() => setRoutineSeed(null)} />
      )}
      </div>

      {/* ── Modals ───────────────────────────────────────────────────── */}
      {showActivityOverlay && (
        <WeeklyActivityOverlay
          sessions={sessions}
          onClose={() => setShowActivityOverlay(false)}
          onOpenWeek={week => {
            setShowActivityOverlay(false);
            // A week opens the Calendar on its Monday.
            setAddress({ view: 'calendar', show: null, lift: null });
            setHistoryScope({ level: 'all' });
            const at = parseCalendarAddress({ day: week }, new Date());
            changeCalendar(at.month, at.day);
          }}
        />
      )}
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
            changeView('routines');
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
      <ConfirmModal isOpen={leaveOpen} title={COPY.FORMS.DISCARD_TITLE} message={COPY.FORMS.DISCARD_CONFIRM} confirmText={COPY.FORMS.DISCARD_ACTION} onConfirm={confirmLeave} onCancel={cancelLeave} />
    </div>
  );
}
