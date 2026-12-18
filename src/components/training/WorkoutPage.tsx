'use client';

// One workout's own page inside Training (Training tab redesign, Task D,
// Dec 15 2026; it replaces SessionPage's trail-and-card). Top to bottom: back,
// the name, the day and time, Edit (the owner); the workout's first clip; three
// readouts (time, sets, volume); a gold chip for each best set; the effort (the
// owner's side); the muscles worked; the exercises, each a row that opens to
// its sets; "Do it again" (the owner). Share to Feed, Save as routine and
// Delete sit behind Edit.
//
// It reads GET /api/workouts/[id], whose gate decides who may open it and
// whose projection decides what a visitor receives: a visitor's copy has no
// rest, effort, reps left, muscles or notes, so those parts are not drawn
// because they are not there.

import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Bookmark, ChevronLeft, Globe, Pencil, Play, RotateCcw, Trash2 } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import MediaLightbox from '@/components/media/MediaLightbox';
import { useToast } from '@/components/Toast';
import SetMediaThumb from '@/components/workouts/SetMediaThumb';
import WorkoutDetailItems from '@/components/workouts/WorkoutDetailItems';
import WorkoutVideos from '@/components/workouts/WorkoutVideos';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { invalidate } from '@/lib/net/query-cache';
import { workoutCollageItems } from '@/lib/workouts/collage';
import { MUSCLE_LABELS, type MuscleKey } from '@/lib/workouts/muscles';
import { workoutUnit } from '@/lib/workouts/prs';
import { entriesToRoutineExercises } from '@/lib/workouts/routines';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import { computeSummary, formatDuration, formatSetLine, formatVolume, splitUnit } from '@/lib/workouts/summary';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton } from './TrainingCard';
import { viewerTimeZone } from '@/lib/calendar/venue-time';

type State = { kind: 'loading' } | { kind: 'gone' } | { kind: 'error' } | { kind: 'ready'; session: ServerWorkoutSession };

interface WorkoutPageProps {
  sessionId: string;
  /** The athlete on their own tab: Edit and "Do it again". */
  isOwnProfile: boolean;
  /** A guardian reading their athlete's workout: the owner's facts, none of the owner's actions. */
  guardianView?: boolean;
  /** Back: to wherever the page was opened from. */
  onBack: () => void;
  onOpenPost: (postId: string) => void;
  /** The workout was deleted: the tab's numbers are stale. */
  onChanged: () => void;
  /** An exercise's "History" opens that lift on Progress. */
  onOpenExercise: (ref: string) => void;
}

export default function WorkoutPage({ sessionId, isOwnProfile, guardianView = false, onBack, onOpenPost, onChanged, onOpenExercise }: WorkoutPageProps) {
  const router = useRouter();
  const { showError, showNotice } = useToast();
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [menu, setMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState<null | 'delete' | 'routine' | 'again'>(null);
  const [viewing, setViewing] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/workouts/${sessionId}`, { credentials: 'include', cache: 'no-store' })
      .then(async res => {
        if (cancelled) return;
        // 403 / 404 are the gate's answers (private, hidden, a draft, no such workout): one plain line, never an error.
        if (res.status === 403 || res.status === 404 || res.status === 400) return setState({ kind: 'gone' });
        if (!res.ok) return setState({ kind: 'error' });
        const body = (await res.json()) as { session?: ServerWorkoutSession };
        if (cancelled) return;
        setState(body.session ? { kind: 'ready', session: body.session } : { kind: 'gone' });
      })
      .catch(() => {
        if (!cancelled) setState({ kind: 'error' });
      });
    return () => {
      cancelled = true;
    };
  }, [sessionId, attempt]);

  const session = state.kind === 'ready' ? state.session : null;
  const entries = useMemo(() => (session ? serverToEntries(session) : []), [session]);
  const summary = useMemo(() => computeSummary(entries), [entries]);
  const media = useMemo(() => workoutCollageItems(entries), [entries]);
  // The reader's lifting unit (340); not chosen = the unit most of this workout was logged in.
  const chosen = useLiftUnit().unit;
  const liftUnit = chosen ?? workoutUnit(entries);
  const bests = useMemo(
    // The summary's own rule (computeSummary): a best counts on a set that was ticked.
    () => entries.flatMap(e => e.sets.filter(s => s.isPb === true && !!s.completedAt).map(s => ({ key: `${e.clientId}:${s.setNumber}`, text: `${e.name} ${formatSetLine(s, liftUnit)}` }))),
    [entries, liftUnit]
  );
  const ownerSide = isOwnProfile || guardianView;
  const effort = ownerSide && session && typeof session.effort === 'number' && session.effort >= 1 && session.effort <= 10 ? session.effort : null;
  // The muscles are the athlete's side's (the spec: muscle data is never shown to a visitor in this tab). A visitor's
  // copy has no muscle tags, but a catalog lift's muscles can be worked out from its name: not drawn for them.
  const muscles = ownerSide ? summary.muscles ?? [] : [];
  const topMuscle = muscles.reduce((m, c) => Math.max(m, c.sets), 0);

  const back = (
    <button type="button" onClick={onBack} aria-label="Back" className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" data-workout-back="">
      <ChevronLeft className="h-5 w-5" aria-hidden="true" />
    </button>
  );

  if (state.kind === 'loading') {
    return (
      <div className="mx-auto w-full max-w-[720px] space-y-3" data-workout-page="loading">
        {back}
        <TrainingCardSkeleton rows={3} tall />
      </div>
    );
  }
  if (state.kind === 'error' || !session) {
    return (
      <div className="mx-auto w-full max-w-[720px] space-y-3" data-workout-page={state.kind}>
        {back}
        {state.kind === 'error' ? (
          <TrainingCardError what="This workout" onRetry={() => { setState({ kind: 'loading' }); setAttempt(n => n + 1); }} />
        ) : (
          <TrainingCard data-timeline-empty="session">
            <p className="text-sm font-semibold">This workout is not available</p>
          </TrainingCard>
        )}
      </div>
    );
  }

  const started = new Date(session.started_at);
  const when = `${started.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}${session.source === 'manual' ? '' : ` · ${started.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`}`;
  const time = session.timed === false || !session.duration_seconds ? null : splitUnit(formatDuration(session.duration_seconds));
  const volume = summary.totalVolumeLbs > 0 ? splitUnit(formatVolume(summary.totalVolumeLbs, liftUnit)) : null;
  const readout = (key: string, value: string, unit: string | null, label: string) => (
    <div className="ea-gym-well min-w-0 rounded-xl px-2 py-3 text-center" data-workout-readout={key}>
      <p className="whitespace-nowrap">
        <span className="ea-mech-readout text-lg sm:text-2xl">{value}</span>
        {unit && <span className="ml-1 text-xs" style={{ color: 'var(--mech-label)' }}>{unit}</span>}
      </p>
      <p className="ea-mech-micro mt-1">{label}</p>
    </div>
  );

  const remove = async () => {
    setConfirmDelete(false);
    setBusy('delete');
    try {
      const res = await fetch(`/api/workouts/${session.id}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || 'Failed to delete workout');
      onChanged();
      onBack();
    } catch (err) {
      showError('Error', err instanceof Error ? err.message : 'Failed to delete workout');
      setBusy(null);
    }
  };
  const saveRoutine = async () => {
    if (busy) return;
    const name = session.title?.trim() || 'Workout';
    setBusy('routine');
    try {
      const res = await fetch('/api/workout-routines', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        // 335: a routine saved from a past workout keeps its weights.
        body: JSON.stringify({ name, weightsMode: 'weights', exercises: entriesToRoutineExercises(entries, 'weights') }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to save routine');
      invalidate('/api/workout-routines');
      showNotice('Routine saved', `Pick “${name}” next time you start a workout.`);
      setMenu(false);
    } catch (err) {
      showError('Error', err instanceof Error ? err.message : 'Failed to save routine');
    } finally {
      setBusy(null);
    }
  };
  const again = async () => {
    if (busy) return;
    setBusy('again');
    try {
      const res = await fetch('/api/workouts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ mode: 'live', timeZone: viewerTimeZone(), fromSessionId: session.id, ...(session.title ? { title: session.title } : {}) }),
      });
      const data = await res.json().catch(() => null);
      // One workout at a time: the one in progress is resumed, as every other Start does.
      if (res.status === 409 && data?.activeSessionId) {
        showError('Workout in progress', 'Resuming your workout in progress.');
        router.push(`/app/workout/${data.activeSessionId}`);
        return;
      }
      if (!res.ok) throw new Error(data?.error || 'Failed to start workout');
      router.push(`/app/workout/${data.session.id}`);
    } catch (err) {
      showError('Error', err instanceof Error ? err.message : 'Failed to start workout');
      setBusy(null);
    }
  };

  const menuKey = 'ea-gym-key inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold disabled:opacity-50';

  return (
    <article className="mx-auto w-full max-w-[720px] space-y-3" aria-label={session.title || 'Workout'} data-workout-page={session.id} data-timeline-session-page={session.id}>
      <header className="flex items-center gap-3">
        {back}
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-lg font-bold" data-workout-title="">{session.title || 'Workout'}</h3>
          <p className="truncate text-xs" style={{ color: 'var(--mech-label)' }} data-workout-when="">{when}</p>
        </div>
        {isOwnProfile && (
          <button type="button" onClick={() => setMenu(v => !v)} aria-expanded={menu} className="ea-gym-key inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-4 text-sm font-semibold" data-workout-edit="">
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Edit
          </button>
        )}
      </header>

      {/* Behind Edit: the editor, the feed, a routine from it, and Delete. */}
      {isOwnProfile && menu && (
        <TrainingCard data-workout-menu="">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => router.push(`/app/workout/${session.id}`)} className={menuKey} data-workout-menu-edit="">
              <Pencil className="h-4 w-4" aria-hidden="true" />
              Edit workout
            </button>
            {!session.post_id && (
              <button type="button" onClick={() => router.push(`/app/workout/${session.id}?step=preview`)} className={menuKey} data-workout-menu-share="">
                <Globe className="h-4 w-4" aria-hidden="true" />
                {session.share_decided_at ? 'Share to Feed' : 'Finish posting'}
              </button>
            )}
            {entries.length > 0 && (
              <button type="button" onClick={() => void saveRoutine()} disabled={busy !== null} className={menuKey} data-workout-menu-routine="">
                <Bookmark className="h-4 w-4" aria-hidden="true" />
                {busy === 'routine' ? 'Saving…' : 'Save as routine'}
              </button>
            )}
            <button type="button" onClick={() => setConfirmDelete(true)} disabled={busy !== null} className={menuKey} style={{ color: 'var(--mech-danger-text, #dc2626)' }} data-workout-menu-delete="">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              Delete workout
            </button>
          </div>
        </TrainingCard>
      )}

      {/* Posted, or not yet: said once, under the header. */}
      {session.post_id && (
        <button type="button" onClick={() => onOpenPost(session.post_id!)} className="ea-gym-key inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-semibold" data-workout-post="">
          <Globe className="h-4 w-4" aria-hidden="true" />
          View the post
        </button>
      )}
      {/* Unposted (Training fixes PR 4): finished, Post or Done not reached — the athlete's key opens the preview step;
          a guardian reads that it is not posted and is offered nothing. */}
      {!session.post_id && !session.share_decided_at && isOwnProfile && (
        <button type="button" onClick={() => router.push(`/app/workout/${session.id}?step=preview`)} className="ea-gym-key inline-flex min-h-[44px] items-center gap-2 rounded-full px-4 text-sm font-semibold" data-workout-finish-posting={session.id}>
          <Globe className="h-4 w-4" aria-hidden="true" />
          Finish posting
        </button>
      )}
      {!session.post_id && !session.share_decided_at && guardianView && !isOwnProfile && (
        <p className="text-xs font-semibold" style={{ color: 'var(--mech-label)' }} data-workout-not-posted={session.id}>Not posted</p>
      )}

      {/* Media first: the workout's first clip. No media, no frame. */}
      {media.length > 0 && (
        <button
          type="button"
          onClick={() => setViewing(0)}
          aria-label={`${media[0].label}: open ${media.length === 1 ? (media[0].kind === 'video' ? 'the clip' : 'the photo') : `the ${media.length} clips`}`}
          className="ea-interactive relative block aspect-video w-full overflow-hidden rounded-2xl"
          style={{ backgroundColor: 'var(--mech-recess)' }}
          data-workout-media={media.length}
        >
          <SetMediaThumb url={media[0].url} type={media[0].kind} thumbnailUrl={media[0].thumbnailUrl} size={720} className="absolute inset-0 h-full w-full object-cover" />
          {media[0].kind === 'video' && (
            <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <span className="flex h-12 w-12 items-center justify-center rounded-full" style={{ backgroundColor: 'rgb(0 0 0 / 0.55)' }}>
                <Play className="h-5 w-5 text-white" />
              </span>
            </span>
          )}
          <span className="absolute inset-x-0 bottom-0 truncate px-3 py-1.5 text-left text-xs font-semibold text-white" style={{ backgroundColor: 'rgb(0 0 0 / 0.55)' }} aria-hidden="true">
            {media[0].label}{media.length > 1 ? ` · 1 of ${media.length}` : ''}
          </span>
        </button>
      )}

      <div className="grid grid-cols-3 gap-2" data-workout-readouts="">
        {readout('time', time ? time.value : '—', time ? time.unit : null, session.timed === false ? 'Not timed' : 'Time')}
        {readout('sets', String(summary.totalSets), null, summary.totalSets === 1 ? 'Set' : 'Sets')}
        {readout('volume', volume ? volume.value : '—', volume ? volume.unit : null, 'Volume')}
      </div>

      {bests.length > 0 && (
        <ul className="flex flex-wrap gap-2" aria-label="Bests set in this workout" data-workout-bests={bests.length}>
          {bests.map(b => (
            <li key={b.key} className="inline-flex max-w-full items-center gap-1 rounded-full px-3 py-1 text-xs font-bold" style={{ color: 'var(--mech-gold-text)', boxShadow: 'inset 0 0 0 1.5px var(--mech-gold)' }} data-workout-best="">
              <span className="truncate">Best · {b.text}</span>
            </li>
          ))}
        </ul>
      )}

      {/* Effort: the athlete's own (a visitor's copy has none). The number, and ten bars that say it again. */}
      {effort !== null && (
        <TrainingCard heading="Effort" data-workout-effort={effort}>
          <div className="flex items-center gap-4">
            <p className="shrink-0"><span className="ea-mech-readout text-[32px] leading-none">{effort}</span><span className="ml-1 text-xs" style={{ color: 'var(--mech-label)' }}>of 10</span></p>
            <div className="flex h-8 flex-1 items-end gap-1" aria-hidden="true">
              {Array.from({ length: 10 }, (_, i) => (
                <span key={i} className="flex-1 rounded-sm" style={{ height: `${40 + i * 6}%`, backgroundColor: i < effort ? 'var(--gym-primary)' : 'var(--gym-track)' }} />
              ))}
            </div>
          </div>
        </TrainingCard>
      )}

      {muscles.length > 0 && (
        <TrainingCard heading="Muscles worked" data-workout-muscles={muscles.length}>
          <ul className="space-y-2">
            {muscles.map(m => (
              <li key={m.group} data-workout-muscle={m.group}>
                <div className="flex items-baseline justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate font-semibold">{MUSCLE_LABELS[m.group as MuscleKey] ?? m.group}</span>
                  <span className="ea-mech-readout shrink-0 text-sm">{m.sets}</span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full" style={{ backgroundColor: 'var(--gym-track)' }}>
                  <div className="h-full rounded-full" style={{ width: `${topMuscle > 0 ? Math.max(4, (m.sets / topMuscle) * 100) : 0}%`, backgroundColor: 'var(--gym-primary)' }} />
                </div>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs" style={{ color: 'var(--mech-label)' }}>Hard sets per muscle</p>
        </TrainingCard>
      )}

      <TrainingCard heading="Exercises" data-workout-exercises={entries.length}>
        {entries.length === 0 ? (
          <p className="text-sm" style={{ color: 'var(--mech-label)' }}>No exercises logged</p>
        ) : (
          <WorkoutDetailItems exercises={entries} tone="post" lines wrap ownerFacts={ownerSide} onOpenExercise={ref => onOpenExercise(ref)} />
        )}
        {session.notes && <p className="mt-3 text-sm italic" style={{ color: 'var(--mech-label)' }} data-workout-notes="">{session.notes}</p>}
      </TrainingCard>

      {/* Videos (297): the session's linked recording; silent at zero (its own top line is the history card's, not this page's). */}
      <div className="[&>[data-workout-videos]:empty]:hidden [&>[data-workout-videos]]:border-t-0 [&>[data-workout-videos]]:pt-0">
        <WorkoutVideos sessionId={session.id} />
      </div>

      {isOwnProfile && entries.length > 0 && (
        <button type="button" onClick={() => void again()} disabled={busy !== null} className="ea-gym-gold flex min-h-[52px] w-full items-center justify-center gap-2 rounded-2xl text-base font-extrabold disabled:opacity-60" data-workout-again="">
          <RotateCcw className="h-5 w-5" aria-hidden="true" />
          {busy === 'again' ? 'Starting…' : 'Do it again'}
        </button>
      )}

      <ConfirmModal
        isOpen={confirmDelete}
        title="Delete Workout"
        message={`This permanently deletes this workout and everything you logged. This cannot be undone.${session.post_id ? ' Your shared post stays on the feed.' : ''}`}
        confirmText="Delete"
        cancelText="Cancel"
        onConfirm={() => void remove()}
        onCancel={() => setConfirmDelete(false)}
      />

      {viewing !== null && media[viewing] && typeof document !== 'undefined' && createPortal(
        <MediaLightbox items={media} index={viewing} onIndexChange={setViewing} onClose={() => setViewing(null)} footerFor={item => media.find(i => i.id === item.id)?.label ?? null} />,
        document.body,
      )}
    </article>
  );
}
