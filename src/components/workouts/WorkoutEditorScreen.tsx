'use client';
import { invalidate } from '@/lib/net/query-cache';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Flag, Layers, MoreVertical, Pause, Pencil, Play, Plus, Repeat, Timer } from 'lucide-react';
import { useIsDesktop } from '@/hooks/useIsDesktop';
import ExerciseCard, { SET_MEDIA_EDITOR_CONFIG } from './ExerciseCard';
import { AddVideoLink } from '@/components/videos/VideoCards';
import LiveClock from './LiveClock';
import { useSetMediaUploads } from './useSetMediaUploads';
import { MediaEditor } from '@/components/media-editor';
import type { EditedMedia, MediaAsset } from '@/lib/media/types';
import { uploadPostMedia } from '@/lib/media/upload';
import { POST_VISIBILITY } from '@/lib/posts/audience';
import { fetchStoredMediaFile } from '@/lib/workouts/set-media-file';
import {
  defaultShareOrder,
  moveShare,
  pruneShareOrder,
  removeMediaAt,
  replaceMediaAt,
  replaceShareUrl,
  shareList,
  toggleShare,
} from '@/lib/workouts/share-media';
import AddExerciseSheet from './AddExerciseSheet';
import ExerciseGroupCard from './ExerciseGroupCard';
import WorkoutControls from './WorkoutControls';
import { applyStopwatchToSet, completedSetDiff, REST_IDLE, restForCompletedSet, restTotalS, type RestTimer, type SetTarget, type Stopwatch } from '@/lib/workouts/rest';
import { clearTimers, readTimers, writeTimers, TIMERS_IDLE, type TimersState } from '@/lib/workouts/timers-store';
import { addRound, addToGroup, copyRound, deleteRound, GROUP_HINT, GROUP_LABEL, makeGroup, removeFromGroup, removeGroup, renderItems, setRounds, ungroup } from '@/lib/workouts/groups';
import type { GroupView } from '@/lib/workouts/rounds-view';
import { newId } from '@/lib/ids';
import type { ExerciseGroupKind } from '@/lib/workouts/entries';
import { FinishSummary, PreviewStep } from './FinishFlow';
import ConfirmModal from '../ConfirmModal';
import { useToast } from '../Toast';
import { SLOW_DOWN_MESSAGE, retryAfterMs } from '@/lib/rate-limit-retry';
import { emptyEntrySet, ensureClientIds, MAX_EXERCISES, MAX_SETS_PER_EXERCISE, type EntryExercise, type EntrySet } from '@/lib/workouts/entries';
import { copyOfSet } from '@/lib/workouts/set-fields';
import { applyEarlyScores, applyLiveRules, earlyScores, isLiftExercise, rangeOfExercise, type EarlyScore } from '@/lib/workouts/live-rules';
import { markPbs, type PbMarks } from '@/lib/workouts/pb';
import type { LastTime } from '@/lib/workouts/last-time';
import { MAX_SUGGESTION_REPS, type CalibrationResult } from '@/lib/workouts/rir';
import { DEFAULT_TRAINING_SETTINGS, type TrainingSettings } from '@/lib/workouts/training-settings';
import { WorkoutLiveContext, type CalibrationState, type WorkoutLive } from './WorkoutLiveContext';
import { finishDuration, isTimed, MAX_WORKOUT_S, workoutElapsedS } from '@/lib/workouts/timing';
import { CHECK_IN_AFTER_MS, FINISH_ASK_AFTER_MS, isQuiet } from '@/lib/workouts/check-in';
import { viewerTimeZone } from '@/lib/calendar/venue-time';
import { CheckInDialog, EditTimeDialog } from './WorkoutTimeDialog';
import { readGroupView, readTimerHidden, writeGroupView, writeTimerHidden } from '@/lib/workouts/timer-prefs';
import ActionMenu from '@/components/ActionMenu';
import { isPendingMedia, stripPendingMedia } from '@/lib/workouts/set-media-pending';
import { entriesToRoutineExercises, type RoutineWeightsMode } from '@/lib/workouts/routines';
import {
  MANUAL_DRAFT_ID,
  clearDraft,
  readDraft,
  resolveEntries,
  writeDraft,
} from '@/lib/workouts/draft';
import { buildWorkoutStatsData, collectWorkoutMedia, computeSummary, formatElapsed, MAX_POST_MEDIA, previousSessionVolume, routineProgress, type CollectedMedia } from '@/lib/workouts/summary';
import { bestsOf, newPRs, prLines, workoutUnit, type ExerciseBests, type PrHit } from '@/lib/workouts/prs';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import { localDayKey } from '@/lib/calendar/grid';
import { logPastDay } from '@/lib/training/calendar';
import { refreshDrafts } from '@/hooks/useDrafts';
import PostCard, { type PostCardPost } from '@/components/PostCard';
import { useAuth } from '@/lib/auth';
import { clearFinishDraft, readFinishDraft, writeFinishDraft, type FinishStep } from '@/lib/workouts/finish-draft';
import { publishProgress } from '@/lib/sessions/progress-store';
import { useWakeLock } from '@/lib/device/wake-lock';
import { faStopwatch } from '@/lib/icons/fa/stopwatch';
import { faTrash } from '@/lib/icons/fa/trash';
import { faEye } from '@/lib/icons/fa/eye';
import { faEyeSlash } from '@/lib/icons/fa/eye-slash';

type Phase = FinishStep;

const SYNC_DEBOUNCE_MS = 2000;
const KEEPALIVE_BODY_LIMIT = 60_000; // fetch keepalive shares a 64KiB in-flight cap

interface WorkoutEditorScreenProps {
  /** live = active session with ticking timer; manual = backdated log (no
   *  server row until Save); review = a COMPLETED session reopened to edit
   *  (static duration, Done never re-finishes, share offered if unshared). */
  mode: 'live' | 'manual' | 'review';
  /** Required for live/review mode; the loaded session. */
  session?: ServerWorkoutSession;
  currentUserId: string;
  /** The step the URL asks for (`?step=summary|preview`; `?share=1` = preview) — the phase's source of
   *  truth (Training fixes PR 4, Oct 21 2026): Back and Forward move one step, a reload keeps the step.
   *  Honoured only once the session is finished; a live session is always editing. */
  step?: FinishStep;
}

export default function WorkoutEditorScreen({ mode, session, currentUserId, step = 'editing' }: WorkoutEditorScreenProps) {
  const router = useRouter();
  const { showError, showNotice } = useToast();
  const { profile: ownProfile } = useAuth();
  // The athlete's lifting unit (340) for the finish screen's totals and records; null = the unit this workout was logged in.
  const { unit: chosenLiftUnit } = useLiftUnit();

  // live + review both edit a persisted server session (draft keyed by id,
  // debounced entries PUT); manual is client-local until its one atomic POST.
  const isServerSession = mode !== 'manual';
  const draftId = isServerSession ? session!.id : MANUAL_DRAFT_ID;

  // ── Editor state (source of truth while editing) ─────────────────────────
  const [initial] = useState(() => {
    const draft = readDraft(draftId);
    if (isServerSession && session) {
      return resolveEntries(serverToEntries(session), Date.parse(session.updated_at), draft);
    }
    // Manual: no server copy — any draft wins
    return {
      exercises: draft?.exercises ?? [],
      title: draft?.title ?? null,
      fromDraft: draft !== null && (draft.exercises.length > 0 || !!draft.title),
    };
  });
  // When something was last logged here (Dec 17 2026): what "Still working out?" counts from. A set restored
  // from this device counts at the moment it was entered, not the moment it is sent.
  const [openedActivityAt] = useState(() => {
    const server = Date.parse(session?.last_activity_at ?? '') || Date.now();
    return initial.fromDraft ? Math.max(server, readDraft(draftId)?.savedAt ?? 0) : server;
  });
  const activityAtRef = useRef(openedActivityAt);
  // 260: every exercise carries its stable id — a draft written before it is minted one here.
  const [exercises, setExercises] = useState<EntryExercise[]>(() => ensureClientIds(initial.exercises));
  const [title, setTitle] = useState<string>(initial.title ?? session?.title ?? '');
  const [addSheetOpen, setAddSheetOpen] = useState(false);
  // PR 3: the sheet's purpose — one exercise, a new superset / circuit (optionally seeded from an existing exercise), or more members for a group.
  const [addMode, setAddMode] = useState<{ kind: 'single' } | { kind: ExerciseGroupKind; seed?: string } | { kind: 'addTo'; groupId: string }>({ kind: 'single' });
  const openAdd = (mode: typeof addMode) => {
    setAddMode(mode);
    setAddSheetOpen(true);
  };
  const [discardOpen, setDiscardOpen] = useState(false);
  const [finishing, setFinishing] = useState(false);

  // Manual-mode fields
  // The Calendar's "+" on a day opens this editor with that date filled in (`?date=YYYY-MM-DD`; a day to come, or
  // anything that is not a day, is today — Training tab redesign, Task D, Dec 15 2026).
  const [manualDate, setManualDate] = useState(
    () => (mode === 'manual' && typeof window !== 'undefined' ? logPastDay(new URLSearchParams(window.location.search).get('date'), new Date()) : null) ?? localDayKey(new Date())
  );
  const [manualDurationMin, setManualDurationMin] = useState<number | ''>('');

  // Post-finish state
  const [finishedSessionId, setFinishedSessionId] = useState<string | null>(
    session?.status === 'completed' ? session.id : null
  );
  // ── The step (Training fixes PR 4) ─────────────────────────────────────
  // The URL is the phase: `?step=summary` (the questionnaire), `?step=preview`
  // (preview and post), nothing = the editor. A step is honoured only once
  // the session is finished — a live session is always editing, whatever the
  // URL says. After Finish the page's `session.status` is stale, so everything
  // keyed on the mode reads `effectiveMode`: the finished workout is in REVIEW
  // (Done, no clock, no wake lock, no live rest rule) even before a reload.
  const phase: Phase = finishedSessionId ? step : 'editing';
  const effectiveMode: 'live' | 'manual' | 'review' = mode === 'live' && finishedSessionId ? 'review' : mode;
  const goStep = (next: FinishStep) => {
    const id = finishedSessionId ?? session?.id;
    if (!id) return;
    router.push(next === 'editing' ? `/app/workout/${id}` : `/app/workout/${id}?step=${next}`);
  };
  // The screen stays on while the workout runs (paused included, as the
  // recorder does); Finish, discard or leaving the screen lets it sleep again.
  useWakeLock(effectiveMode === 'live' && phase === 'editing');
  // What only this screen knew — the step, the caption, the
  // clips' order — is kept on the device until Post, Done or Delete, so a tab
  // switch, a reload or a closed app returns to the step as it was.
  const [finishDraft] = useState(() => (isServerSession && session?.status === 'completed' ? readFinishDraft(session.id) : null));
  // NULL = an untimed workout (260): the summary says "Not timed", the post carries no duration.
  const [finishedDuration, setFinishedDuration] = useState<number | null>(session ? (session.timed === false ? null : session.duration_seconds ?? 0) : 0);
  // ── The clock's facts (260) — SERVER facts seeded from the session, applied from every PATCH ──
  const [timed, setTimed] = useState<boolean>(session ? isTimed(session) : true);
  const [clock, setClock] = useState<{ pausedSeconds: number; pausedAt: string | null }>({ pausedSeconds: session?.paused_seconds ?? 0, pausedAt: session?.paused_at ?? null });
  const [timerHidden, setTimerHidden] = useState<boolean>(() => readTimerHidden());
  // From 768 px (Dec 14 2026): an upright tablet gets the two columns too — in the phone's single 448 px strip
  // nearly half of its width sat empty. At 768 the sets column is still wider than a phone's whole screen.
  const isDesktop = useIsDesktop('(min-width: 768px)');
  // Rounds as a swipe (Oct 13 2026): how every group on this device shows its rounds.
  const [groupView, setGroupView] = useState<GroupView>(() => readGroupView());
  const changeGroupView = (next: GroupView) => {
    setGroupView(next);
    writeGroupView(next);
  };
  // ── The rest timer and the stopwatch (PR 4): screen state, kept on the device ──
  const [timers, setTimers] = useState<TimersState>(() => (effectiveMode === 'live' ? readTimers(draftId) : TIMERS_IDLE));
  const [lastEditedClientId, setLastEditedClientId] = useState<string | null>(null);
  // A PATCH on the latest timers, never a spread of a stale closure (Oct 23
  // 2026): one tap can write the rest AND the stopwatch — the stopwatch's
  // Start ends a running rest, Save to set resets the stopwatch and starts a
  // rest — and two `{ ...timers, x }` writes from the same render let the
  // second undo the first. The device write rides the updater (idempotent).
  const persistTimers = (patch: Partial<Pick<TimersState, 'rest' | 'stopwatch'>>) => {
    setTimers(prev => {
      const next = { ...prev, ...patch };
      writeTimers(draftId, next);
      return next;
    });
  };
  // Longest-hold records (Stopwatch additions, Oct 23 2026): the athlete's bests BEFORE this session, read once when a live session mounts, so the bar's Save to set can say "New PR".
  const [historyBests, setHistoryBests] = useState<ReadonlyMap<string, ExerciseBests> | null>(null);
  // Tasks C and D (Dec 9 2026): what a set must beat to light "PB", the last session's sets per exercise, the reps-left settings. Null until the read lands: no lamp is lit on a guess.
  const [liveHistory, setLiveHistory] = useState<{ marks: Record<string, PbMarks>; last: Record<string, LastTime> } | null>(null);
  const [training, setTraining] = useState<TrainingSettings>(DEFAULT_TRAINING_SETTINGS);
  // The settings arrive a moment after the workout opens. A set scored before that is kept here (by exercise) and gets
  // its suggestion when they land (live-rules.ts applyEarlyScores), instead of being rated with suggestions off for good.
  const [trainingRead, setTrainingRead] = useState(false);
  const earlyScoresRef = useRef<Map<string, EarlyScore[]>>(new Map());
  const [calibration, setCalibration] = useState<CalibrationState | null>(null);
  const liveSessionId = effectiveMode === 'live' && session ? session.id : null;
  useEffect(() => {
    if (!liveSessionId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`/api/workouts/prs?exclude=${liveSessionId}`, { credentials: 'include' });
        if (!res.ok) return;
        const data = (await res.json()) as { bests?: Record<string, ExerciseBests>; marks?: Record<string, PbMarks>; last?: Record<string, LastTime>; training?: TrainingSettings };
        if (cancelled) return;
        setHistoryBests(new Map(Object.entries(data.bests ?? {})));
        // Tasks C and D: the same one read carries the PB marks, "Last time" and the reps-left settings.
        setLiveHistory({ marks: data.marks ?? {}, last: data.last ?? {} });
        if (data.training) {
          setTraining(data.training);
          setTrainingRead(true);
        }
      } catch {
        /* the pill is a nicety; the Finish reads the records again */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [liveSessionId]);
  const [clockBusy, setClockBusy] = useState(false);
  // A10 (Oct 16 2026): this session's records for EVERY exercise, against all earlier sessions.
  const [exercisePRs, setExercisePRs] = useState<PrHit[]>([]);
  const [effort, setEffort] = useState<number | null>(session?.effort ?? null);
  const [caption, setCaption] = useState(() => finishDraft?.caption ?? '');
  const [sharing, setSharing] = useState(false);
  const [shareError, setShareError] = useState('');
  // The post's carousel IS this order (workout capture round PR 2): clip URLs,
  // never indices — an edit swaps a URL in place, a removal prunes it.
  const [shareOrder, setShareOrder] = useState<string[]>(() => finishDraft?.shareOrder ?? []);
  /** The share step's pencil: the clip being edited, and the editor's asset. */
  const [shareEditor, setShareEditor] = useState<{ clip: CollectedMedia; assets: MediaAsset[] } | null>(null);
  const [shareClipBusy, setShareClipBusy] = useState(false);
  /** The share step's bin: the clip awaiting the confirm. */
  const [removeClip, setRemoveClip] = useState<CollectedMedia | null>(null);

  // Save-as-routine (summary phase). Name is null until the user types, so
  // the input tracks the final title without an effect.
  const [routineName, setRoutineName] = useState<string | null>(null);
  const [routineSaving, setRoutineSaving] = useState<'new' | 'update' | null>(null);
  const [routineSaved, setRoutineSaved] = useState<'new' | 'update' | null>(null);
  const [routineError, setRoutineError] = useState('');
  // B1 (335): what the routine keeps. "With weights" is the default.
  const [routineMode, setRoutineMode] = useState<RoutineWeightsMode>('weights');
  // The routine this workout was started from (workout_sessions.routine_id); cleared if the update finds it deleted.
  const [fromRoutineId, setFromRoutineId] = useState<string | null>(session?.routine_id ?? null);
  // The routine's session before this one (Dec 9 2026): what the card's progress line compares against. Read once the workout is finished.
  const [routinePrev, setRoutinePrev] = useState<{ routineId: string; name: string; volumeLbs: number } | null>(null);

  // ── Live timer ───────────────────────────────────────────────────────────
  // Derived from started_at, never counted — and it TICKS IN A LEAF
  // (`LiveClock`, PR 3 of the capture round): the one-second tick used to be
  // this screen's state and re-rendered every exercise row and an open media
  // editor each second. The finish fallback reads the clock once, here.
  const elapsedNow = () => (session ? workoutElapsedS({ started_at: session.started_at, paused_seconds: clock.pausedSeconds, paused_at: clock.pausedAt }, Date.now()) : 0);

  /** Pause / resume / timed — one PATCH each; the response's session is the truth (a 409 re-reads it). */
  const patchClock = async (body: Record<string, unknown>, failTitle: string) => {
    if (!session || clockBusy) return;
    setClockBusy(true);
    try {
      const res = await fetch(`/api/workouts/${session.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify(body) });
      let next: { timed?: boolean | null; paused_seconds?: number | null; paused_at?: string | null } | null = null;
      if (res.ok) next = (await res.json()).session ?? null;
      else if (res.status === 409) next = (await (await fetch(`/api/workouts/${session.id}`, { credentials: 'include' })).json()).session ?? null;
      else {
        const data = await res.json().catch(() => null);
        showError(failTitle, data?.error ?? 'Please try again.');
      }
      if (next) {
        setTimed(isTimed(next));
        setClock({ pausedSeconds: next.paused_seconds ?? 0, pausedAt: next.paused_at ?? null });
        void refreshDrafts();
      }
    } catch {
      showError(failTitle, 'Please try again.');
    } finally {
      setClockBusy(false);
    }
  };
  const toggleTimerHidden = () => {
    const next = !timerHidden;
    writeTimerHidden(next);
    setTimerHidden(next);
  };

  // The workout's total rest so far (Rest timer round, Oct 22 2026): every
  // set's recorded rest plus what is held or banked for the next completed
  // set — the bubble beside the clock appears when a rest ends and climbs
  // with each later rest. (The clock's old "seconds since the last completed
  // set" counter is gone: it was unrelated to the Rest timer.)
  const restTotal = useMemo(() => restTotalS(timers.rest, exercises), [timers.rest, exercises]);

  // ── Server sync engine (live mode): debounced single-flight PUT ──────────
  // Latest exercises/title for the async sync + draft writers below. Written
  // in an effect, never during render (react-hooks/refs).
  const stateRef = useRef({ exercises, title });
  useEffect(() => {
    stateRef.current = { exercises, title };
  }, [exercises, title]);
  // The snapshot the server holds. Leaving the screen re-sends only when it differs: every save moves
  // `last_activity_at`, so a phone merely locked an hour after the last set used to count as activity.
  const syncedRef = useRef<EntryExercise[] | null>(initial.fromDraft ? null : exercises);
  const inFlightRef = useRef(false);
  const pendingRef = useRef(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [syncState, setSyncState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  // A 429 on the entries PUT (the general write bucket, real since Oct 22
  // 2026 once its shadow days are over): the sets are still in state and in
  // the device draft; one re-send is scheduled after Retry-After (capped) and
  // the person is told once per screen.
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slowDownShownRef = useRef(false);

  const syncNow = useCallback(async (): Promise<boolean> => {
    if (!isServerSession || !session) return true;
    if (inFlightRef.current) {
      pendingRef.current = true;
      return true;
    }
    inFlightRef.current = true;
    try {
      // Loops instead of recursing. An edit that lands mid-flight sets
      // pendingRef, and we re-send from here rather than calling syncNow()
      // again — that self-reference is what stopped React Compiler preserving
      // this memoization. The flag is now held for the whole chain, so this is
      // a true single-flight, and the returned value is the LAST attempt's
      // result rather than the first's.
      let ok = true;
      for (;;) {
        setSyncState('saving');
        const sending = stateRef.current.exercises;
        try {
          const response = await fetch(`/api/workouts/${session.id}/entries`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            // A clip still uploading is `pending:` in its set — never sent
            // (set-media-pending.ts); the hook writes the stored URL when it lands.
            body: JSON.stringify({ savedAt: Date.now(), exercises: stripPendingMedia(sending) }),
          });
          ok = response.ok;
          if (ok) syncedRef.current = sending;
          setSyncState(ok ? 'saved' : 'error');
          if (response.status === 429 && !retryTimerRef.current) {
            if (!slowDownShownRef.current) {
              slowDownShownRef.current = true;
              showError('Slow down', SLOW_DOWN_MESSAGE);
            }
            retryTimerRef.current = setTimeout(() => {
              retryTimerRef.current = null;
              void syncNow();
            }, retryAfterMs(response.headers.get('Retry-After')));
          }
        } catch {
          setSyncState('error');
          ok = false;
        }
        if (!pendingRef.current) break;
        pendingRef.current = false;
      }
      return ok;
    } finally {
      inFlightRef.current = false;
    }
  }, [isServerSession, session, showError]);

  const scheduleSync = useCallback(() => {
    if (!isServerSession) return;
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => void syncNow(), SYNC_DEBOUNCE_MS);
  }, [isServerSession, syncNow]);

  // Keepalive flush on pagehide / tab-hide (belt = draft, suspenders = this)
  const flushRef = useRef<() => void>(() => {});
  useEffect(() => {
    flushRef.current = () => {
      if (!isServerSession || !session || phase !== 'editing' || effectiveMode !== 'live') return;
      if (stateRef.current.exercises === syncedRef.current) return;
      const body = JSON.stringify({ savedAt: Date.now(), exercises: stripPendingMedia(stateRef.current.exercises) });
      if (body.length > KEEPALIVE_BODY_LIMIT) return; // draft covers; next debounce syncs
      fetch(`/api/workouts/${session.id}/entries`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        keepalive: true,
        body,
      }).catch(() => {});
    };
  });
  useEffect(() => {
    const flush = () => flushRef.current();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // An in-app route change abandons a pending debounce (the localStorage
  // draft catches it; the server copy lagged by up to one edit). The resume
  // pill program: the server copy is current when you leave — the same
  // keepalive flush as pagehide, only when an edit is still waiting.
  useEffect(() => {
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
        flushRef.current();
      }
    };
  }, []);

  // Draft-restored state: reconcile to the server immediately
  const reconciledRef = useRef(false);
  useEffect(() => {
    if (reconciledRef.current) return;
    reconciledRef.current = true;
    if (initial.fromDraft) {
      showNotice('Restored', 'Unsaved sets were restored');
      if (isServerSession) void syncNow();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Mutations: state → draft (always) → debounced sync (live) ────────────
  const mutate = useCallback(
    (next: EntryExercise[], nextTitle?: string) => {
      activityAtRef.current = Date.now();
      setExercises(next);
      const t = nextTitle !== undefined ? nextTitle : stateRef.current.title;
      writeDraft(draftId, { title: t || null, exercises: next });
      scheduleSync();
    },
    [draftId, scheduleSync]
  );

  /** The calibration's two sets are in: the SERVER scores them (one attempt per workout) and answers with the settings. */
  const calibrationSessionId = session?.id ?? null;
  const saveCalibration = useCallback(async (cal: CalibrationState, set1Reps: number, rir: number, set2Reps: number) => {
    const retry = 'The calibration was not saved. Untick the set and tick it again.';
    try {
      const res = await fetch('/api/settings/training', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ calibration: { sessionId: calibrationSessionId, set1Reps, rir, set2Reps } }),
      });
      const body = (await res.json().catch(() => null)) as { settings?: TrainingSettings; result?: CalibrationResult; error?: string } | null;
      if (!res.ok || !body?.result || !body.settings) {
        setCalibration({ ...cal, stage: 'set2', error: body?.error || retry });
        return;
      }
      setTraining(body.settings);
      setCalibration({ ...cal, stage: 'done', result: body.result, error: undefined });
    } catch {
      setCalibration({ ...cal, stage: 'set2', error: retry });
    }
  }, [calibrationSessionId]);

  /** Every exercise edit (a single or a group member): a set completed while a
   *  rest runs — or is held — takes the rest's seconds (rest.ts), then the rest clears. */
  const handleExerciseChange = useCallback(
    (clientId: string, next: EntryExercise) => {
      const prev = exercises.find(e => e.clientId === clientId);
      let patched = next;
      if (effectiveMode === 'live' && prev) {
        const idx = completedSetDiff(prev, next);
        const seconds = idx === null ? null : restForCompletedSet(timers.rest, Date.now());
        if (idx !== null && seconds !== null) {
          patched = { ...next, sets: next.sets.map((st, i) => (i === idx ? { ...st, restSeconds: seconds } : st)) };
          const cleared = { ...timers, rest: REST_IDLE };
          setTimers(cleared);
          writeTimers(draftId, cleared);
        }
      }
      setLastEditedClientId(clientId);
      if (effectiveMode !== 'live') {
        mutate(exercises.map(e => (e.clientId === clientId ? patched : e)));
        return;
      }
      // Tasks C and D: the live rules for this exercise (live-rules.ts), then the calibration pair, then the personal bests of the whole workout.
      const cal = calibration && calibration.clientId === clientId && calibration.stage !== 'done' ? calibration : null;
      patched = applyLiveRules(prev, patched, {
        planned: fromRoutineId !== null,
        isLift: isLiftExercise(patched),
        range: rangeOfExercise(patched),
        supervised: training.supervised,
        suggestionsEnabled: training.suggestionsEnabled,
        calibrated: training.calibrated,
        weightStep: training.weightStep,
        liftUnit: chosenLiftUnit,
        ...(cal ? { calibrating: [cal.first, cal.second] } : {}),
      });
      if (!trainingRead) {
        const early = earlyScores(prev, patched, isLiftExercise(patched), cal ? [cal.first, cal.second] : []);
        if (early.length > 0) {
          const kept = (earlyScoresRef.current.get(clientId) ?? []).filter(k => !early.some(e => e.set === k.set));
          earlyScoresRef.current.set(clientId, [...kept, ...early]);
        }
      }
      if (cal) {
        const first = patched.sets[cal.first];
        const second = patched.sets[cal.second];
        if (!first || !second) setCalibration(null);
        else if (cal.stage === 'set1' && first.completedAt && typeof first.rir === 'number') {
          if ((first.reps ?? 0) < 1 || (first.reps ?? 0) > MAX_SUGGESTION_REPS) setCalibration({ ...cal, error: 'Calibrate on a set of 1 to 12 reps. Untick it, change the reps and try again.' });
          else {
            // Set 2: the same weight, locked; the reps are what the athlete gets.
            patched = { ...patched, sets: patched.sets.map((st, i) => (i === cal.second ? { ...st, weight: first.weight, weightUnit: first.weightUnit, reps: null } : st)) };
            setCalibration({ clientId, first: cal.first, second: cal.second, stage: 'set2' });
          }
        } else if (cal.stage === 'set2' && second.completedAt && typeof first.rir === 'number' && first.reps !== null && second.reps !== null) {
          setCalibration({ ...cal, stage: 'saving', error: undefined });
          void saveCalibration(cal, first.reps, first.rir, second.reps);
        }
      }
      const list = exercises.map(e => (e.clientId === clientId ? patched : e));
      mutate(liveHistory ? [...markPbs(list, liveHistory.marks)] : list);
    },
    [exercises, effectiveMode, timers, draftId, mutate, calibration, fromRoutineId, training, trainingRead, chosenLiftUnit, liveHistory, saveCalibration]
  );
  // The settings landed: the sets scored before that get their suggestion, unless the athlete has moved on (typed in the next set, unticked).
  useEffect(() => {
    if (!trainingRead || earlyScoresRef.current.size === 0) return;
    const early = earlyScoresRef.current;
    earlyScoresRef.current = new Map();
    const current = stateRef.current.exercises;
    const list = current.map(e => {
      const scores = early.get(e.clientId);
      if (!scores) return e;
      const cal = calibration && calibration.clientId === e.clientId && calibration.stage !== 'done' ? calibration : null;
      return applyEarlyScores(e, scores, {
        planned: fromRoutineId !== null,
        isLift: isLiftExercise(e),
        range: rangeOfExercise(e),
        supervised: training.supervised,
        suggestionsEnabled: training.suggestionsEnabled,
        calibrated: training.calibrated,
        weightStep: training.weightStep,
        liftUnit: chosenLiftUnit,
        ...(cal ? { calibrating: [cal.first, cal.second] } : {}),
      });
    });
    if (list.some((e, i) => e !== current[i])) mutate(list);
  }, [trainingRead, training, calibration, fromRoutineId, chosenLiftUnit, mutate]);
  /** "Calibrate" in a lift's menu: its next two unticked sets become the pair (a set is added when there is only one). */
  const startCalibration = (clientId: string) => {
    const target = exercises.find(e => e.clientId === clientId);
    if (!target) return;
    let sets: EntrySet[] = target.sets;
    let first = sets.findIndex(s => !s.completedAt);
    if (first === -1) first = sets.length;
    while (sets.length < first + 2 && sets.length < MAX_SETS_PER_EXERCISE) {
      const previous = sets[sets.length - 1];
      sets = [...sets, previous ? { ...copyOfSet(previous), setNumber: sets.length + 1, completedAt: null, media: [], restSeconds: null } : emptyEntrySet(1)];
    }
    if (sets.length < first + 2 || sets[first + 1].completedAt) {
      showError('Calibration needs two sets in a row', 'Add a set at the end of this exercise and try again.');
      return;
    }
    // The pair is rated, never suggested to and never "missed": no target, no suggestion, no type on either.
    const bare = (s: EntrySet): EntrySet => {
      const copy = { ...s };
      delete copy.targetReps;
      delete copy.suggestedWeight;
      delete copy.suggestionReason;
      delete copy.setType;
      // "Both calibration sets are saved as normal sets": marked as the athlete's choice, so auto tagging leaves them alone.
      copy.setTypeManual = true;
      return copy;
    };
    sets = sets.map((s, i) => (i === first || i === first + 1 ? bare(s) : s));
    mutate(exercises.map(e => (e.clientId === clientId ? { ...e, sets } : e)));
    setCalibration({ clientId, first, second: first + 1, stage: 'set1' });
  };
  const liveContext: WorkoutLive = {
    live: effectiveMode === 'live' && phase === 'editing',
    last: liveHistory?.last ?? {},
    training,
    calibration,
    startCalibration: effectiveMode === 'live' && !!session && !training.supervised && training.calibrationSession !== session.id && !calibration ? startCalibration : null,
    endCalibration: () => setCalibration(null),
  };
  const saveStopwatch = useCallback(
    (target: SetTarget, elapsedMs: number) => {
      const nowIso = new Date().toISOString();
      setLastEditedClientId(target.clientId);
      mutate(exercises.map(e => (e.clientId === target.clientId ? { ...e, sets: e.sets.map((st, i) => (i === target.setIndex ? applyStopwatchToSet(st, elapsedMs, nowIso) : st)) } : e)));
    },
    [exercises, mutate]
  );

  const updateTitle = (next: string) => {
    setTitle(next);
    writeDraft(draftId, { title: next || null, exercises: stateRef.current.exercises });
    // Title persists via the finish PATCH / manual POST — no entries sync needed
  };

  // ── Set clips (workout capture round, Oct 8 2026) ───────────────────────
  // ONE upload queue for the screen: a capture is a tile at once, its bytes
  // in IndexedDB, the upload in the background; a reload resumes it. The
  // hook reads the latest exercises and writes through `mutate` (state →
  // draft → sync), so a landed clip finds its set by URL, never by index.
  const getExercises = useCallback(() => stateRef.current.exercises, []);
  const uploads = useSetMediaUploads({ sessionId: draftId, getExercises, commit: mutate, notify: showError });

  /** Finish / Save wait for the queue; a clip that stayed failed stops them
   *  with a message — a clip is never dropped silently. */
  const settleClips = async (): Promise<boolean> => {
    const { failed } = await uploads.settle();
    if (failed > 0) {
      showError(
        failed === 1 ? 'A clip did not upload' : `${failed} clips did not upload`,
        'Tap Retry on the clip, or remove it, then finish.'
      );
      return false;
    }
    return true;
  };

  // ── Finish flows ─────────────────────────────────────────────────────────
  /** Every exercise's new records (A10): this session's bests against everything before it. */
  const loadExercisePRs = async (finalExercises: EntryExercise[], sessionId: string) => {
    try {
      const res = await fetch(`/api/workouts/prs?exclude=${sessionId}`, { credentials: 'include' });
      if (!res.ok) return setExercisePRs([]);
      const data = (await res.json()) as { bests?: Record<string, ExerciseBests> };
      setExercisePRs(newPRs(bestsOf(finalExercises), new Map(Object.entries(data.bests ?? {}))));
    } catch {
      setExercisePRs([]);
    }
  };

  /** Effort is a fact of the session (265), saved as it is tapped; a failed save says so. */
  const saveEffort = (next: number | null) => {
    setEffort(next);
    if (!finishedSessionId) return;
    void fetch(`/api/workouts/${finishedSessionId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include',
      body: JSON.stringify({ effort: next }),
    })
      .then(r => {
        if (!r.ok) showError('Effort not saved', 'Check your connection and tap it again.');
      })
      .catch(() => showError('Effort not saved', 'Check your connection and tap it again.'));
  };

  // Re-entering a finished session (review mode) recomputes its records, so a
  // later Post carries them (Training fixes PR 4). ONE list since the systems
  // merged (Training redesign PR 6, Nov 11 2026): the exercises' records,
  // derived from the sets — nothing is written to a second store.
  useEffect(() => {
    if (!session || session.status !== 'completed') return;
    // setTimeout(0) recipe — the recompute sets state, which the lint
    // forbids synchronously inside an effect.
    const timer = setTimeout(() => {
      void loadExercisePRs(initial.exercises, session.id);
    }, 0);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A fresh landing on an UNPOSTED finished workout with no step in the URL
  // (the Training card's old link, a bookmark) goes to the step the device
  // remembers, else the preview. Mount only: Back from a step to the plain
  // URL changes no mount, so it is the editor (Edit workout) as it should be.
  useEffect(() => {
    if (step !== 'editing' || !session || session.status !== 'completed' || session.post_id || session.share_decided_at) return;
    const remembered = finishDraft?.step ?? 'preview';
    if (remembered === 'editing') return;
    router.replace(`/app/workout/${session.id}?step=${remembered}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A DECIDED workout (posted, or Done) has no steps: an old history entry of
  // `?step=…` (Back after Post) opens the editor instead — never a second Post.
  useEffect(() => {
    if (step === 'editing' || !session || !(session.post_id || session.share_decided_at)) return;
    router.replace(`/app/workout/${session.id}`);
  }, [step, session, router]);

  // The device draft follows every change of what only this screen knows.
  useEffect(() => {
    if (!isServerSession || !finishedSessionId) return;
    writeFinishDraft(finishedSessionId, { step: phase, caption, checkedPRs: [], shareOrder });
  }, [isServerSession, finishedSessionId, phase, caption, shareOrder]);

  // ── "Still working out?" (Dec 17 2026; rules in check-in.ts) ────────────
  // A snapshot of the question: the times offered are the ones that were true when it was asked.
  const [checkIn, setCheckIn] = useState<{ reason: 'open' | 'finish'; lastMs: number; nowMs: number } | null>(null);
  const liveTimed = effectiveMode === 'live' && !!session && timed;
  const askIfQuiet = useCallback(
    (reason: 'open' | 'finish'): boolean => {
      const nowMs = Date.now();
      const facts = { status: 'active', timed: liveTimed, paused_at: clock.pausedAt, last_activity_at: new Date(activityAtRef.current).toISOString() };
      if (!isQuiet(facts, nowMs, reason === 'open' ? CHECK_IN_AFTER_MS : FINISH_ASK_AFTER_MS)) return false;
      setCheckIn(prev => prev ?? { reason, lastMs: activityAtRef.current, nowMs });
      return true;
    },
    [liveTimed, clock.pausedAt]
  );
  useEffect(() => {
    if (!liveTimed) return;
    const ask = () => {
      if (document.visibilityState === 'visible') askIfQuiet('open');
    };
    const timer = setTimeout(ask, 0);
    document.addEventListener('visibilitychange', ask);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', ask);
    };
  }, [liveTimed, askIfQuiet]);
  const keepGoing = () => {
    const at = Date.now();
    activityAtRef.current = at;
    setCheckIn(null);
    // Best effort: unsent, the question is simply asked again the next time the workout is opened.
    if (session) {
      void fetch(`/api/workouts/${session.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ stillGoing: { at: new Date(at).toISOString(), timeZone: viewerTimeZone() } }) }).catch(() => undefined);
    }
  };

  // The time of a finished workout, corrected by its owner.
  const [editingTime, setEditingTime] = useState(false);
  const [savingTime, setSavingTime] = useState(false);
  const saveTime = async (seconds: number) => {
    if (!session || savingTime) return;
    setSavingTime(true);
    try {
      const response = await fetch(`/api/workouts/${session.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, credentials: 'include', body: JSON.stringify({ durationSeconds: seconds }) });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Please try again.');
      }
      setFinishedDuration(seconds);
      setEditingTime(false);
    } catch (err) {
      showError('Time not saved', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setSavingTime(false);
    }
  };

  /** `endedAt`: when the athlete says it ended; absent = now. */
  const finishLive = async (endedAt?: number) => {
    if (!session || finishing) return;
    setFinishing(true);
    try {
      if (!(await settleClips())) return;
      const flushed = await syncNow();
      if (!flushed) throw new Error('Could not save your sets — check your connection and try again.');
      const response = await fetch(`/api/workouts/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          title: title || null,
          finish: { endedAt: new Date(endedAt ?? Date.now()).toISOString() },
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Failed to finish workout');
      }
      const data = await response.json();
      setCheckIn(null);
      clearDraft(draftId);
      clearTimers(draftId);
      uploads.clearStash();
      void refreshDrafts();
      setFinishedSessionId(session.id);
      setFinishedDuration(data.session?.duration_seconds ?? (timed ? elapsedNow() : null));
      await loadExercisePRs(exercises, session.id);
      router.push(`/app/workout/${session.id}?step=summary`);
    } catch (err) {
      showError('Error', err instanceof Error ? err.message : 'Failed to finish workout');
    } finally {
      setFinishing(false);
    }
  };

  const saveManual = async () => {
    if (finishing) return;
    const durationMin = Number(manualDurationMin);
    if (!Number.isFinite(durationMin) || durationMin < 1) {
      showError('Error', 'Enter the workout duration in minutes');
      return;
    }
    setFinishing(true);
    try {
      if (!(await settleClips())) return;
      const response = await fetch('/api/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          mode: 'manual',
          title: title || null,
          startedAt: `${manualDate}T12:00:00.000Z`,
          durationSeconds: Math.min(durationMin * 60, MAX_WORKOUT_S),
          exercises: stripPendingMedia(stateRef.current.exercises),
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Failed to save workout');
      }
      const data = await response.json();
      clearDraft(draftId);
      uploads.clearStash();
      void refreshDrafts();
      router.replace(`/app/workout/${data.session.id}?step=summary`);
    } catch (err) {
      showError('Error', err instanceof Error ? err.message : 'Failed to save workout');
    } finally {
      setFinishing(false);
    }
  };

  // Review mode: save edits, never re-finish (the server 409s finish on a
  // completed session anyway). Unshared workouts get the share offer; PR
  // detection stays a finish-time concept — no "new PB!" for backdated edits.
  const doneReview = async () => {
    if (!session || finishing) return;
    setFinishing(true);
    try {
      if (!(await settleClips())) return;
      const flushed = await syncNow();
      if (!flushed) throw new Error('Could not save your sets — check your connection and try again.');
      // Always send title so the no-fields 400 can't fire
      const response = await fetch(`/api/workouts/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ title: title || null }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Failed to save workout');
      }
      clearDraft(draftId);
      if (session.post_id) {
        router.push('/athlete');
      } else {
        goStep('summary');
      }
    } catch (err) {
      showError('Error', err instanceof Error ? err.message : 'Failed to save workout');
    } finally {
      setFinishing(false);
    }
  };

  // B1 (335): "Save as new" (POST) or "Update routine" (PATCH the routine this workout was started from). Both send
  // the sets with the chosen mode; the server blanks the weights of an "Empty" routine whatever is sent.
  const saveRoutine = async (kind: 'new' | 'update') => {
    if (routineSaving) return;
    if (kind === 'update' && !fromRoutineId) return;
    const name = (routineName ?? title ?? '').trim() || 'Workout';
    setRoutineSaving(kind);
    setRoutineError('');
    try {
      const planned = { exercises: entriesToRoutineExercises(exercises, routineMode), weightsMode: routineMode };
      const response = await fetch(kind === 'update' ? `/api/workout-routines/${fromRoutineId}` : '/api/workout-routines', {
        method: kind === 'update' ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        // An update keeps the routine's own name; only a new routine takes the name in the well.
        body: JSON.stringify(kind === 'update' ? planned : { name, ...planned }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (kind === 'update' && response.status === 404) {
          setFromRoutineId(null);
          setRoutineError('That routine was deleted. Save this workout as a new one.');
          return;
        }
        setRoutineError(data.error || 'Failed to save routine');
        return;
      }
      invalidate('/api/workout-routines');
      setRoutineSaved(kind);
    } catch (err) {
      console.error('Failed to save routine:', err);
      setRoutineError('Failed to save routine');
    } finally {
      setRoutineSaving(null);
    }
  };

  const summary = useMemo(() => computeSummary(exercises), [exercises]);

  // The progress line ("▲ 495 lbs vs last Push day"): this workout's volume against the previous session of the routine it
  // was started from. Volume only; no line when the routine has no earlier session, was deleted, or the two are equal.
  const sessionStartedAt = session?.started_at ?? null;
  useEffect(() => {
    if (!fromRoutineId || !finishedSessionId) return;
    let alive = true;
    void fetch(`/api/workout-routines/${fromRoutineId}/preview`, { credentials: 'include' })
      .then(r => (r.ok ? r.json() : null))
      .then((data: { routine?: { name?: string }; sessions?: Array<{ id: string; startedAt: string; exercises: EntryExercise[] }> } | null) => {
        if (!alive || !data?.routine?.name || !Array.isArray(data.sessions)) return;
        const volumeLbs = previousSessionVolume(data.sessions, finishedSessionId, sessionStartedAt);
        if (volumeLbs !== null) setRoutinePrev({ routineId: fromRoutineId, name: data.routine.name, volumeLbs });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [fromRoutineId, finishedSessionId, sessionStartedAt]);
  const progress = useMemo(
    () => (routinePrev && routinePrev.routineId === fromRoutineId ? routineProgress(summary.totalVolumeLbs, routinePrev.volumeLbs, routinePrev.name) : null),
    [routinePrev, fromRoutineId, summary.totalVolumeLbs]
  );
  // The resume pill's number: sets with something in them, published as they
  // change so the pill is right the moment you leave this screen.
  useEffect(() => {
    if (effectiveMode === 'live' && session) publishProgress('workout', session.id, { setsCompleted: summary.totalSets });
  }, [effectiveMode, session, summary.totalSets]);
  // A clip still uploading never reaches the share step's list (Finish waits
  // for the queue; this covers a review-mode attach that is mid-flight).
  const mediaOptions = useMemo(() => collectWorkoutMedia(exercises).filter(m => !isPendingMedia(m)), [exercises]);

  // Default the share selection to the first MAX_POST_MEDIA clips
  const mediaDefaultedRef = useRef((finishDraft?.shareOrder.length ?? 0) > 0);
  useEffect(() => {
    if (phase !== 'preview' || mediaDefaultedRef.current) return;
    mediaDefaultedRef.current = true;
    setShareOrder(defaultShareOrder(mediaOptions, MAX_POST_MEDIA));
  }, [phase, mediaOptions]);
  const shareClips = useMemo(() => shareList(mediaOptions, shareOrder), [mediaOptions, shareOrder]);

  // ── The share step's clip controls (PR 2) ───────────────────────────────
  // An edit or a removal changes the SET (through mutate → the draft → the
  // entries PUT, which review mode already relies on for a completed
  // session), then the order follows; the draft is cleared once the server
  // has it, so a later reopen never offers to "restore" the share-step edit.
  const saveShareEdit = async (next: EntryExercise[]) => {
    mutate(next);
    const ok = await syncNow();
    if (ok) clearDraft(draftId);
    else showError('Not saved yet', 'Your change is kept on this device and will save when you are back online.');
  };
  const editShareClip = async (clip: CollectedMedia) => {
    if (shareClipBusy) return;
    setShareClipBusy(true);
    try {
      const file = await fetchStoredMediaFile(clip.url, clip.type);
      setShareEditor({ clip, assets: [{ id: `share-${clip.url}`, file, kind: clip.type }] });
    } catch (err) {
      showError('Could not open the clip', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setShareClipBusy(false);
    }
  };
  const shareEditorDone = async (results: EditedMedia[]) => {
    const target = shareEditor?.clip;
    setShareEditor(null);
    const first = results[0];
    if (!target || !first) return;
    setShareClipBusy(true);
    try {
      const uploaded = await uploadPostMedia(first.file);
      const next = replaceMediaAt(stateRef.current.exercises, target, { url: uploaded.url, type: uploaded.type });
      if (next !== stateRef.current.exercises) {
        setShareOrder(prev => replaceShareUrl(prev, target.url, uploaded.url));
        await saveShareEdit(next);
      }
    } catch (err) {
      showError('Upload failed', err instanceof Error ? err.message : 'Could not save the edited clip');
    } finally {
      setShareClipBusy(false);
    }
  };
  const confirmRemoveClip = async () => {
    const target = removeClip;
    setRemoveClip(null);
    if (!target) return;
    setShareClipBusy(true);
    try {
      const next = removeMediaAt(stateRef.current.exercises, target);
      if (next !== stateRef.current.exercises) {
        setShareOrder(prev => pruneShareOrder(prev, collectWorkoutMedia(next)));
        await saveShareEdit(next);
      }
    } finally {
      setShareClipBusy(false);
    }
  };

  const handleShare = async () => {
    if (!finishedSessionId || sharing) return;
    setSharing(true);
    setShareError('');
    try {
      const response = await fetch('/api/posts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          postType: 'general',
          postCategory: 'training',
          caption,
          // The account decides who sees it (src/lib/posts/audience.ts).
          visibility: POST_VISIBILITY,
          // The carousel is the chosen order (shareOrder), not the reading order.
          media: shareClips.selected
            .slice(0, MAX_POST_MEDIA)
            // A clip's poster rides the post (video posters PR 2b) — post_media.thumbnail_url.
            .map((media, order) => ({ url: media.url, type: media.type, sortOrder: order, thumbnailUrl: media.thumbnailUrl, blurHash: media.blurHash })),
          taggedProfiles: [],
          stats_data: buildWorkoutStatsData({
            sessionId: finishedSessionId,
            title,
            durationSeconds: finishedDuration,
            summary,
            // Every exercise's new records (A10) ride the post — ranked (prs.ts prLines).
            prs: prLines(exercisePRs, workoutUnit(exercises)),
            routineProgress: progress,
          }),
        }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => null);
        throw new Error(data?.error || 'Failed to share workout');
      }
      const data = await response.json();
      const postId: string = data.post.id;
      await fetch(`/api/workouts/${finishedSessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ postId }),
      });
      clearFinishDraft(finishedSessionId);
      void refreshDrafts();
      router.replace('/athlete');
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to share workout');
      setSharing(false);
    }
  };

  // The switch is OFF: Done IS the decision (Training fixes PR 4) — the
  // workout stands in Training per the account's privacy, nothing is posted,
  // and `share_decided_at` is stamped so nothing offers "Finish posting" again.
  const handleDone = async () => {
    if (!finishedSessionId || sharing) return;
    setSharing(true);
    setShareError('');
    try {
      const res = await fetch(`/api/workouts/${finishedSessionId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ decided: true }),
      });
      if (!res.ok) throw new Error('Could not save that — check your connection and try again.');
      clearFinishDraft(finishedSessionId);
      void refreshDrafts();
      router.replace('/athlete?tab=training');
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Could not save that');
      setSharing(false);
    }
  };

  // The preview, exactly as the feed will show it: the same PostCard over the
  // post the Post tap would create (no row exists yet; the workout's details
  // open from the card because the SESSION holds them).
  const previewPost = useMemo<PostCardPost>(() => {
    const base = {
      id: `preview-${finishedSessionId ?? 'workout'}`,
      caption: caption.trim() || null,
      sport_key: null,
      visibility: POST_VISIBILITY,
      created_at: new Date().toISOString(),
      likes_count: 0,
      comments_count: 0,
      saves_count: 0,
      status: 'published',
      post_category: 'training',
      profile: {
        id: currentUserId,
        first_name: ownProfile?.first_name ?? null,
        last_name: ownProfile?.last_name ?? null,
        full_name: ownProfile?.full_name ?? null,
        avatar_url: ownProfile?.avatar_url ?? null,
        handle: ownProfile?.handle ?? null,
      },
      media: shareClips.selected.slice(0, MAX_POST_MEDIA).map((m, i) => ({
        id: `preview-media-${i}`,
        media_url: m.url,
        media_type: m.type,
        thumbnail_url: m.thumbnailUrl ?? null,
        blur_hash: m.blurHash ?? null,
        display_order: i,
      })),
      likes: [],
      stats_data: finishedSessionId
        ? buildWorkoutStatsData({
            sessionId: finishedSessionId,
            title,
            durationSeconds: finishedDuration,
            summary,
            prs: prLines(exercisePRs, workoutUnit(exercises)),
            routineProgress: progress,
          })
        : null,
    };
    return base as unknown as PostCardPost;
  }, [finishedSessionId, caption, currentUserId, ownProfile, shareClips.selected, title, finishedDuration, summary, exercisePRs, exercises, progress]);

  // 269: the owner's later Hide — a visitor's Training no longer lists it; Show brings it back.
  const [profileHidden, setProfileHidden] = useState<boolean>(!!session?.profile_hidden_at);
  const [hideBusy, setHideBusy] = useState(false);
  const toggleProfileHidden = async () => {
    if (!session || hideBusy) return;
    setHideBusy(true);
    try {
      const res = await fetch(`/api/workouts/${session.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ hidden: !profileHidden }),
      });
      if (!res.ok) throw new Error('Could not change that');
      setProfileHidden(h => !h);
    } catch {
      showError('Not saved', 'Please try again.');
    } finally {
      setHideBusy(false);
    }
  };

  const handleDiscard = async () => {
    setDiscardOpen(false);
    clearDraft(draftId);
    clearTimers(draftId);
    uploads.clearStash();
    if (isServerSession && session) {
      clearFinishDraft(session.id);
      try {
        await fetch(`/api/workouts/${session.id}`, { method: 'DELETE', credentials: 'include' });
      } catch { /* draft cleared; the sweep settles the session if the delete failed */ }
      void refreshDrafts();
    }
    router.replace(finishedSessionId ? '/athlete?tab=training' : '/athlete');
  };

  // Delete asks first, on every step (Tom: "Delete this workout? This can't be undone.").
  const discardModal = (
    <ConfirmModal
      isOpen={discardOpen}
      title={finishedSessionId ? 'Delete this workout?' : effectiveMode === 'review' ? 'Delete Workout' : 'Discard Workout'}
      message={
        finishedSessionId
          ? `This can't be undone. The workout and every set you logged are deleted.${session?.post_id ? ' Your shared post stays on the feed.' : ''}`
          : effectiveMode === 'review'
            ? `This permanently deletes this workout and everything you logged. This cannot be undone.${session?.post_id ? ' Your shared post stays on the feed.' : ''}`
            : 'This workout and everything you logged so far will be deleted. This cannot be undone.'
      }
      confirmText={finishedSessionId || effectiveMode === 'review' ? 'Delete' : 'Discard'}
      cancelText="Keep it"
      onConfirm={handleDiscard}
      onCancel={() => setDiscardOpen(false)}
    />
  );

  // ── Render ───────────────────────────────────────────────────────────────
  if (phase === 'summary') {
    return (
      <>
      <FinishSummary
        title={title}
        durationSeconds={finishedDuration}
        summary={summary}
        exercisePRs={exercisePRs}
        prUnit={chosenLiftUnit ?? workoutUnit(exercises)}
        effort={effort}
        onEffort={saveEffort}
        onContinue={() => goStep('preview')}
        onEditWorkout={() => goStep('editing')}
        routineSave={
          exercises.length > 0
            ? {
                name: routineName ?? title ?? '',
                onNameChange: next => {
                  setRoutineName(next);
                  setRoutineError('');
                },
                mode: routineMode,
                onModeChange: setRoutineMode,
                saving: routineSaving,
                saved: routineSaved,
                error: routineError,
                onSaveNew: () => void saveRoutine('new'),
                onUpdate: fromRoutineId ? () => void saveRoutine('update') : null,
              }
            : null
        }
        />
        {discardModal}
      </>
    );
  }

  if (phase === 'preview') {
    return (
      <>
        <PreviewStep
          preview={<PostCard post={previewPost} currentUserId={currentUserId} showActions={false} inReview />}
          onEdit={() => goStep('summary')}
          onDelete={() => setDiscardOpen(true)}
          caption={caption}
          onCaptionChange={setCaption}
          clips={shareClips}
          onToggleClip={url => setShareOrder(prev => toggleShare(prev, url, MAX_POST_MEDIA))}
          onMoveClip={(url, dir) => setShareOrder(prev => moveShare(prev, url, dir))}
          onEditClip={clip => void editShareClip(clip)}
          onRemoveClip={clip => setRemoveClip(clip)}
          clipsBusy={shareClipBusy || sharing}
          sharing={sharing}
          error={shareError}
          onShare={handleShare}
          onDone={handleDone}
        />
        {discardModal}
        {shareEditor && (
          <MediaEditor
            assets={shareEditor.assets}
            config={SET_MEDIA_EDITOR_CONFIG}
            onDone={shareEditorDone}
            onCancel={() => setShareEditor(null)}
          />
        )}
        <ConfirmModal
          isOpen={removeClip !== null}
          title="Remove this clip?"
          message={
            removeClip
              ? `It is deleted from ${removeClip.exerciseName} and from this workout, and your post will not include it. This cannot be undone.`
              : ''
          }
          confirmText="Remove"
          cancelText="Keep it"
          onConfirm={() => void confirmRemoveClip()}
          onCancel={() => setRemoveClip(null)}
        />
      </>
    );
  }

  const live = effectiveMode === 'live' && !!session;
  // A large screen (the redesign, Dec 8 2026): two columns — the clock, the Rest key, the Stopwatch key and Finish
  // sit in a panel on the right, in place of the pinned bottom bar. Each control is rendered ONCE, here or there.
  const sideLayout = live && isDesktop;

  /* The clock well: the clock, the workout's total rest under it, Pause inside it on the right. */
  const clockWell = live && session ? (
    <div className="ea-gym-well flex h-[60px] min-w-0 flex-1 items-center gap-2 rounded-[14px] pl-4 pr-2" data-workout-timer={!timed ? 'off' : timerHidden ? 'hidden' : clock.pausedAt ? 'paused' : 'running'}>
      <div className="min-w-0 flex-1">
        {timed && !timerHidden && <LiveClock startedAt={session.started_at} pausedSeconds={clock.pausedSeconds} pausedAt={clock.pausedAt} />}
        {timed && timerHidden && <span className="ea-mech-micro block" data-workout-timer-hidden="">Timer hidden</span>}
        {!timed && <span className="ea-mech-micro block" data-workout-untimed="">Not timed</span>}
        {/* The total rest, under the clock (Tom, Oct 22 2026; inside the well since the redesign): the workout's time read against how much of it was rest. */}
        {restTotal > 0 && (
          <span className="ea-mech-micro block truncate" data-workout-rest-total={restTotal} title="Total rest this workout">
            Rest {formatElapsed(restTotal)}
          </span>
        )}
        {/* Autosave is silent (Tom): a message only when a save fails. */}
        {syncState === 'error' && <span className="block truncate text-xs" style={{ color: 'var(--mech-warn-text)' }} data-workout-save-error="">Offline — kept locally</span>}
      </div>
      {timed && !timerHidden && (
        /* Start/Pause inside the well (Tom): a pause stops the clock, never the workout. */
        <button
          type="button"
          onClick={() => void patchClock(clock.pausedAt ? { resume: { at: new Date().toISOString() } } : { pause: { at: new Date().toISOString() } }, clock.pausedAt ? 'Could not resume the timer' : 'Could not pause the timer')}
          disabled={clockBusy}
          aria-pressed={!!clock.pausedAt}
          aria-label={clock.pausedAt ? 'Resume the timer' : 'Pause the timer'}
          data-workout-pause={clock.pausedAt ? 'paused' : 'running'}
          data-tone="plain"
          className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
        >
          {clock.pausedAt ? <Play className="w-4 h-4" aria-hidden="true" /> : <Pause className="w-4 h-4" aria-hidden="true" />}
        </button>
      )}
    </div>
  ) : null;

  const finishButton = (
    <button
      type="button"
      onClick={effectiveMode === 'live' ? () => { if (!askIfQuiet('finish')) void finishLive(); } : effectiveMode === 'review' ? doneReview : saveManual}
      disabled={finishing}
      className={`ea-gym-cta flex shrink-0 items-center justify-center gap-2 rounded-[14px] px-5 text-base font-bold ${live ? 'h-[60px]' : 'min-h-[44px]'} ${sideLayout ? 'w-full' : ''}`}
    >
      {finishing ? (
        <span className="animate-spin rounded-full h-4 w-4 border-b-2 border-white" aria-hidden="true" />
      ) : (
        <Flag className="w-4 h-4" aria-hidden="true" />
      )}
      {finishing && uploads.pendingCount > 0
        ? `Saving ${uploads.pendingCount} ${uploads.pendingCount === 1 ? 'clip' : 'clips'}…`
        : effectiveMode === 'live' ? 'Finish' : effectiveMode === 'review' ? 'Done' : 'Save Workout'}
    </button>
  );

  const clockFacts = session ? { started_at: session.started_at, paused_seconds: clock.pausedSeconds } : null;
  const checkInLastS = checkIn && clockFacts ? finishDuration(clockFacts, checkIn.lastMs).durationSeconds ?? 0 : 0;
  const checkInNowS = checkIn && clockFacts ? finishDuration(clockFacts, checkIn.nowMs).durationSeconds ?? 0 : 0;

  return (
    <>
    {checkIn && live && session && (
      <CheckInDialog
        reason={checkIn.reason}
        lastLoggedLabel={new Date(checkIn.lastMs).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(localDayKey(new Date(checkIn.lastMs)) === localDayKey(new Date(checkIn.nowMs)) ? {} : { weekday: 'short' }) })}
        lastSeconds={checkInLastS >= 60 ? checkInLastS : null}
        nowSeconds={checkInNowS < MAX_WORKOUT_S ? checkInNowS : null}
        maxSeconds={checkInNowS}
        busy={finishing}
        onKeepGoing={keepGoing}
        onFinishLast={() => void finishLive(checkIn.lastMs)}
        onFinishNow={() => void finishLive()}
        onFinishAfter={seconds => void finishLive(Date.parse(session.started_at) + (clock.pausedSeconds + seconds) * 1000)}
      />
    )}
    {editingTime && effectiveMode === 'review' && <EditTimeDialog seconds={finishedDuration ?? 0} busy={savingTime} onSave={seconds => void saveTime(seconds)} onCancel={() => setEditingTime(false)} />}
    <div className="ea-mech ea-gym min-h-screen" data-workout-editor-layout={sideLayout ? 'side' : 'bar'}>
    <div className={`mx-auto px-4 ${sideLayout ? 'grid max-w-5xl grid-cols-[minmax(0,1fr)_280px] items-start gap-4 pb-12 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-6' : `max-w-md ${effectiveMode === 'live' ? 'ea-bar-clearance' : 'pb-28'}`}`}>
      <div className="min-w-0">
      {/* Sticky header: the title and the menu; the clock and Finish under them (in the side panel on a large screen). */}
      <div className="sticky top-0 z-10 pt-4 pb-3 mb-4" style={{ backgroundColor: 'var(--mech-page)', boxShadow: '0 1px 0 var(--gym-ring)' }}>
        <div className={`flex items-center gap-2 ${sideLayout ? '' : 'mb-3'}`}>
          <input
            type="text"
            value={title}
            onChange={e => updateTitle(e.target.value.slice(0, 120))}
            placeholder="Workout title (e.g. Push Day)"
            aria-label="Workout title"
            className="ea-gym-panel h-11 flex-1 min-w-0 rounded-[14px] px-3 text-base font-semibold"
          />
          {/* The house menu (ActionMenu): portalled, never clipped by the sticky header. */}
          <ActionMenu
            ariaLabel="Workout options"
            triggerTestAttr="workout-menu"
            triggerClassName="ea-gym-key shrink-0"
            trigger={<MoreVertical className="w-5 h-5" aria-hidden="true" />}
            items={[
              ...(effectiveMode === 'live' && session
                ? [
                    { key: 'hide-timer', label: timerHidden ? 'Show timer' : 'Hide timer', icon: timerHidden ? faEye : faEyeSlash, onSelect: toggleTimerHidden, testId: 'workout-menu-hide-timer' },
                    { key: 'timed', label: timed ? "Don't time this workout" : 'Time this workout', icon: faStopwatch, onSelect: () => void patchClock({ timed: !timed }, 'Could not change the timer'), disabled: clockBusy, testId: 'workout-menu-timed' },
                  ]
                : []),
              ...(effectiveMode === 'review' && session
                ? [{ key: 'hide', label: profileHidden ? 'Show on my profile' : 'Hide from my profile', icon: profileHidden ? faEye : faEyeSlash, onSelect: () => void toggleProfileHidden(), disabled: hideBusy, testId: profileHidden ? 'workout-menu-show-profile' : 'workout-menu-hide-profile' }]
                : []),
              { key: 'discard', label: effectiveMode === 'review' ? 'Delete workout' : 'Discard workout', icon: faTrash, tone: 'danger', onSelect: () => setDiscardOpen(true), testId: 'workout-menu-discard' },
            ]}
          />
        </div>

        {/* Live: the clock well and Finish share ONE row at every width (the redesign's layout fix — Finish used to drop
            to a second row at 375 px once the rest total appeared). The other modes keep flex-wrap: at 320 px the date +
            duration inputs and the Save Workout button cannot share one line. */}
        {!sideLayout && (
        <div className={`flex items-center justify-between gap-3 ${live ? '' : 'flex-wrap'}`}>
          {live ? clockWell : effectiveMode === 'review' ? (
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex items-center gap-1.5 text-brand-fg-strong">
                <Timer className="w-5 h-5" aria-hidden="true" />
                <span className="ea-mech-readout text-2xl" style={{ color: 'inherit' }}>
                  {formatElapsed(finishedDuration ?? 0)}
                </span>
                {finishedDuration !== null && (
                  <button type="button" onClick={() => setEditingTime(true)} aria-label="Edit the workout time" className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" data-tone="plain" data-workout-edit-time="">
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
              {session && (
                <span className="text-xs text-muted whitespace-nowrap">
                  {new Date(session.started_at).toLocaleDateString('en-US', {
                    month: 'short', day: 'numeric', year: 'numeric',
                  })}
                </span>
              )}
              {/* Videos (297): the session's full recording is a YouTube link — the owner's door, on review. */}
              {session && <AddVideoLink href={`/videos/new?workoutSessionId=${encodeURIComponent(session.id)}`} label="Full session (YouTube)" className="text-xs" />}
              {syncState === 'error' && <span className="text-xs" style={{ color: 'var(--mech-warn-text)' }}>Offline — kept locally</span>}
            </div>
          ) : (
            <div className="flex items-center gap-2 flex-wrap">
              <input
                type="date"
                value={manualDate}
                onChange={e => setManualDate(e.target.value)}
                max={localDayKey(new Date())}
                className="ea-gym-well h-11 rounded-[10px] px-2 text-base"
                aria-label="Workout date"
              />
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={MAX_WORKOUT_S / 60}
                value={manualDurationMin}
                onChange={e => setManualDurationMin(e.target.value === '' ? '' : Number(e.target.value))}
                placeholder="min"
                className="ea-gym-well h-11 w-20 rounded-[10px] px-2 text-base text-center"
                aria-label="Duration in minutes"
              />
            </div>
          )}

          {finishButton}
        </div>
        )}
      </div>

      {/* Exercises */}
      <WorkoutLiveContext.Provider value={liveContext}>
      <div className="space-y-3">
        {renderItems(exercises).map(item =>
          item.type === 'single' ? (
            <ExerciseCard
              key={item.exercise.clientId}
              exercise={item.exercise}
              onChange={next => handleExerciseChange(item.exercise.clientId, next)}
              onDelete={() => mutate(exercises.filter(e => e.clientId !== item.exercise.clientId))}
              uploads={uploads}
            />
          ) : (
            <ExerciseGroupCard
              key={item.group.groupId}
              group={item.group}
              uploads={uploads}
              view={groupView}
              onSetView={changeGroupView}
              onChangeMember={handleExerciseChange}
              onRemoveMember={clientId => mutate(removeFromGroup(exercises, clientId))}
              onAddExercise={() => openAdd({ kind: 'addTo', groupId: item.group.groupId })}
              onSetRounds={rounds => {
                const out = setRounds(exercises, item.group.groupId, rounds);
                if (out.rounds > rounds) showError('A round still holds data', `Rounds stay at ${out.rounds} — clear or delete that round first.`);
                mutate(out.exercises);
              }}
              onAddRound={() => mutate(addRound(exercises, item.group.groupId))}
              onDeleteRound={roundIndex => mutate(deleteRound(exercises, item.group.groupId, roundIndex))}
              onCopyRound={roundIndex => mutate(copyRound(exercises, item.group.groupId, roundIndex))}
              onUngroup={() => mutate(ungroup(exercises, item.group.groupId))}
              onRemoveGroup={() => mutate(removeGroup(exercises, item.group.groupId))}
            />
          )
        )}

        {exercises.length === 0 && (
          <div className="ea-gym-dashed text-center py-10 rounded-2xl">
            <p className="text-sm" style={{ color: 'var(--mech-label)' }}>
              {effectiveMode === 'live'
                ? 'Timer is running — add your first exercise.'
                : effectiveMode === 'review'
                  ? 'Add exercises or clips to this workout.'
                  : 'Add the exercises you did.'}
            </p>
          </div>
        )}

        <button
          type="button"
          onClick={() => openAdd({ kind: 'single' })}
          disabled={exercises.length >= MAX_EXERCISES}
          className="ea-gym-dashed w-full flex min-h-[52px] items-center justify-center gap-2 rounded-2xl font-bold text-base disabled:opacity-50"
          aria-label="Add Exercise"
          data-workout-add-exercise=""
        >
          <Plus className="w-5 h-5" aria-hidden="true" />
          Exercise
        </button>
        {/* PR 3: a superset or a circuit — several exercises picked at once (groups.ts). */}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={() => openAdd({ kind: 'superset' })} disabled={exercises.length >= MAX_EXERCISES - 1} className="ea-gym-key flex min-h-[44px] items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold" aria-label="Add superset" data-workout-add-group="superset">
            <Layers className="ea-mech-icon w-4 h-4" aria-hidden="true" />
            Superset
          </button>
          <button type="button" onClick={() => openAdd({ kind: 'circuit' })} disabled={exercises.length >= MAX_EXERCISES - 1} className="ea-gym-key flex min-h-[44px] items-center justify-center gap-2 rounded-full px-3 text-sm font-semibold" aria-label="Add circuit" data-workout-add-group="circuit">
            <Repeat className="ea-mech-icon w-4 h-4" aria-hidden="true" />
            Circuit
          </button>
        </div>
      </div>
      </WorkoutLiveContext.Provider>
      </div>

      {live && (
        /* One place in the tree at every width (the keys keep their state when the window is resized across 768 px):
           a pinned bar on a phone, the right column's panel on a large screen. */
        <div className={sideLayout ? 'sticky top-4 pt-4' : 'contents'}>
          <WorkoutControls
            exercises={exercises}
            rest={timers.rest}
            onRest={(rest: RestTimer) => persistTimers({ rest })}
            stopwatch={timers.stopwatch}
            onStopwatch={(stopwatch: Stopwatch) => persistTimers({ stopwatch })}
            lastEditedClientId={lastEditedClientId}
            onSaveStopwatch={saveStopwatch}
            historyBests={historyBests}
            layout={sideLayout ? 'side' : 'bar'}
            header={sideLayout ? clockWell : undefined}
            footer={sideLayout ? finishButton : undefined}
          />
        </div>
      )}
    </div>
    </div>

      <AddExerciseSheet
        isOpen={addSheetOpen}
        onClose={() => setAddSheetOpen(false)}
        onAdd={exercise => mutate([...exercises, exercise])}
        multi={
          addMode.kind === 'single'
            ? null
            : addMode.kind === 'addTo'
              ? { title: 'Add to this group', hint: 'Pick one or more exercises to add.', min: 1, cta: n => (n === 0 ? 'Pick an exercise' : `Add ${n} to the group`), onAddMany: picks => mutate(picks.reduce((acc, p) => addToGroup(acc, addMode.groupId, p), exercises)) }
              : {
                  title: addMode.seed ? `${GROUP_LABEL[addMode.kind]} with ${exercises.find(e => e.clientId === addMode.seed)?.name ?? 'this exercise'}` : `Add ${GROUP_LABEL[addMode.kind].toLowerCase()}`,
                  hint: GROUP_HINT[addMode.kind],
                  min: addMode.seed ? 1 : 2,
                  cta: n => {
                    const total = n + (addMode.seed ? 1 : 0);
                    return total < 2 ? `Pick ${2 - total} more` : `Create ${GROUP_LABEL[addMode.kind].toLowerCase()} (${total})`;
                  },
                  onAddMany: picks => {
                    const seed = addMode.seed ? exercises.find(e => e.clientId === addMode.seed) : undefined;
                    mutate(makeGroup(exercises, addMode.kind, seed ? [seed, ...picks] : picks, newId()));
                  },
                }
        }
      />

      {discardModal}
    </>
  );
}
