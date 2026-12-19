'use client';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatDuration, formatVolume, routineProgressOf, routineProgressText, splitUnit } from '@/lib/workouts/summary';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import type { EntryExercise } from '@/lib/workouts/entries';
import WorkoutDetailItems from './WorkoutDetailItems';
import { muscleCountsOf } from '@/lib/workouts/muscles';
import { reunitText } from '@/lib/workouts/weight-unit';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import MuscleMap, { MuscleList } from './ui/MuscleMap';

interface WorkoutPostCardProps {
  /** posts.stats_data for type='workout_session' (denormalized summary). */
  statsData: Record<string, unknown>;
  /** The post leads with clips or photos: the map is drawn compact beside its bars. */
  hasMedia?: boolean;
}

type DetailState =
  | { status: 'collapsed' }
  | { status: 'loading' }
  | { status: 'loaded'; exercises: EntryExercise[] }
  | { status: 'unavailable' };

/**
 * The workout on a feed post — collapsed it renders entirely from the
 * denormalized stats_data (zero fetches while scrolling); "Sets" lazy-fetches
 * the session once and lists ONE line per exercise, each opening its sets.
 *
 * The change note of Dec 9 2026: ONE surface — the post card's own, with no
 * bordered box inside it, thin lines between sections. Top to bottom: the
 * headline block (a gold label, the name, the progress line), the map with
 * its region bars, a quiet strip of three readouts, then "All muscles" and
 * "Sets". The workout's look (`.ea-mech.ea-gym`) supplies the colours wherever
 * the card is drawn — the feed, the finish preview, the calendar. Rest, reps
 * left and suggestions are personal and never shown here.
 */
export default function WorkoutPostCard({ statsData, hasMedia = false }: WorkoutPostCardProps) {
  const [detail, setDetail] = useState<DetailState>({ status: 'collapsed' });
  const [allMuscles, setAllMuscles] = useState(false);
  // The muscle figure: shown by default, closed by its key.
  const [mapOpen, setMapOpen] = useState(true);
  // The reader's lifting unit (340). The post saved its lines and its volume when it was shared (the lines in the
  // unit the sets were logged in, the volume in pounds): they are read through the unit here, never rewritten.
  // Not chosen: the lines as saved and the volume in pounds, as before.
  const { unit: liftUnit } = useLiftUnit();

  const title = (statsData.title as string) || 'Workout';
  // 260: an untimed workout's post carries no duration key — no readout for it (Oct 21 2026), never "1 min".
  const durationSeconds = typeof statsData.duration_seconds === 'number' && statsData.duration_seconds > 0 ? statsData.duration_seconds : null;
  const totalSets = (statsData.total_sets as number) || 0;
  const totalVolumeLbs = (statsData.total_volume_lbs as number) || 0;
  const topLine = reunitText((statsData.top_line as string) || '', liftUnit) || null;
  const sessionId = statsData.workout_session_id as string | undefined;
  // PR 5 — present only on posts shared since: the groups. The rests and the
  // active time are in the stats too but are PERSONAL (Tom, Oct 22 2026): the
  // athlete sees them while working out and at Finish; a post never shows them.
  const groups = Array.isArray(statsData.groups)
    ? (statsData.groups as Array<{ kind?: unknown; rounds?: unknown; completed?: unknown }>).filter(g => (g.kind === 'superset' || g.kind === 'circuit') && typeof g.rounds === 'number')
    : [];

  const expanded = detail.status !== 'collapsed';

  const toggle = async () => {
    if (expanded) {
      setDetail({ status: 'collapsed' });
      return;
    }
    if (!sessionId) {
      setDetail({ status: 'unavailable' });
      return;
    }
    setDetail({ status: 'loading' });
    try {
      const response = await fetch(`/api/workouts/${sessionId}`, { credentials: 'include' });
      if (!response.ok) throw new Error('unavailable');
      const data = await response.json();
      setDetail({
        status: 'loaded',
        exercises: serverToEntries(data.session as ServerWorkoutSession),
      });
    } catch {
      // Session deleted or not visible to this viewer — summary still stands
      setDetail({ status: 'unavailable' });
    }
  };

  // Task C3 (Dec 9 2026): sets that were personal bests when ticked — present only on posts that have one.
  const pbCount = typeof statsData.pb_count === 'number' && statsData.pb_count > 0 ? Math.floor(statsData.pb_count) : 0;
  // The label's words. A post made before `pb_line` names the exercise it has; with nothing to name it falls back to the top set.
  const pbLine = reunitText(pbCount > 0
    ? (typeof statsData.pb_line === 'string' && statsData.pb_line.trim()) || (Array.isArray(statsData.pb_exercises) && typeof statsData.pb_exercises[0] === 'string' ? statsData.pb_exercises[0] : '')
    : '', liftUnit);
  const progress = routineProgressOf(statsData.routine_progress);
  const muscles = muscleCountsOf(statsData.muscles);
  const volume = splitUnit(totalVolumeLbs > 0 ? formatVolume(totalVolumeLbs, liftUnit ?? 'lb') : '—');
  const time = durationSeconds === null ? null : splitUnit(formatDuration(durationSeconds));
  // One readout of the strip: the number in mono, its unit small and muted beside it. No label above or below — nothing wraps at phone width.
  const readout = (key: string, value: string | number, unit: string | null) => (
    <span className="whitespace-nowrap" data-post-readout={key}>
      <span className="ea-mech-readout text-base">{value}</span>
      {unit && <span className="ml-1 text-[11px]" style={{ color: 'var(--mech-label)' }}>{unit}</span>}
    </span>
  );

  // One key of the row under the strip: a drawn key with its word and an arrow that turns when its section is open.
  // An open key wears the selected ring, so "which sections are open" reads from the row itself.
  const sectionKey = (label: string, open: boolean, onClick: () => void, attrs: Record<string, string>) => (
    <button type="button" onClick={onClick} aria-expanded={open} className="inline-flex min-h-[44px] items-center" {...attrs}>
      <span
        className="ea-gym-key inline-flex h-9 items-center gap-1.5 rounded-full pl-3.5 pr-3 text-sm font-semibold"
        style={open ? { boxShadow: 'inset 0 0 0 2px var(--mech-selected-border)' } : undefined}
      >
        {label}
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </span>
    </button>
  );

  return (
    <div className="ea-mech ea-gym mb-2" style={{ color: 'var(--mech-text)' }} data-post-workout-card="" data-post-workout-media={hasMedia ? 'yes' : 'no'}>
      {/* The headline block — all from denormalized stats_data */}
      <div>
        {pbLine ? (
          <p className="ea-mech-micro flex items-center gap-1.5" style={{ color: 'var(--mech-gold-text)' }} data-post-workout-label="pb" data-post-workout-pbs={pbCount}>
            <span className="ea-gym-pb-lamp" aria-hidden="true" />
            <span className="min-w-0 truncate">Personal best · {pbLine}</span>
          </p>
        ) : topLine ? (
          <p className="ea-mech-micro truncate" style={{ color: 'var(--mech-gold-text)' }} data-post-workout-label="top">Top set · {topLine}</p>
        ) : null}
        <p className="mt-1 break-words text-2xl font-bold leading-8" data-post-workout-title="">{title}</p>
        {progress && (
          <p className="ea-mech-readout mt-1 text-xs font-medium" style={{ color: progress.diffLbs > 0 ? 'var(--mech-good-text)' : 'var(--mech-label)' }} data-post-workout-progress={progress.diffLbs > 0 ? 'up' : 'down'}>
            {routineProgressText(progress, liftUnit ?? 'lb')}
          </p>
        )}
      </div>

      {/* The map: the hero of a card without media, compact beside its bars under media. Shown by default; its
          button in the row below closes it (Tom, Dec 18 2026). A post that carries no muscles says so in the
          figure's place: an older post, or a session of cardio, mobility or exercises with no muscles set. */}
      {muscles.length > 0 ? (
        mapOpen && (
          <div className="mt-4">
            <MuscleMap counts={muscles} compact={hasMedia} />
          </div>
        )
      ) : (
        <p className="mt-4 text-xs" style={{ color: 'var(--mech-label)' }} data-post-no-muscles="">No muscle data</p>
      )}

      {groups.length > 0 && (
        <p className="mt-3 text-xs" style={{ color: 'var(--mech-label)' }} data-post-workout-extras="">
          {groups.map(g => `${g.kind === 'superset' ? 'Superset' : 'Circuit'} ${typeof g.completed === 'number' ? `${g.completed}/${g.rounds}` : g.rounds} rounds`).join(' · ')}
        </p>
      )}

      {/* "All muscles" opens here, above the strip. */}
      {allMuscles && muscles.length > 0 && (
        <div className="ea-gym-muscle-line mt-4 pt-3">
          <MuscleList counts={muscles} />
        </div>
      )}

      {/* The strip: one quiet row. Oct 21 2026 (item 2): an untimed workout posts no time — two readouts, no placeholder. */}
      <div className="ea-gym-muscle-line mt-4 flex items-baseline justify-between gap-3 pt-3" data-post-workout-tiles={time === null ? 'untimed' : 'timed'}>
        {readout('volume', volume.value, volume.unit)}
        {readout('sets', totalSets, totalSets === 1 ? 'set' : 'sets')}
        {time !== null && readout('time', time.value, time.unit)}
      </div>

      {/* Three keys, each with an arrow, each opening and closing its OWN section (Tom, Dec 18 2026: the two
          underlined words did not read as buttons, and the figure and the sets are wanted together, so the keys
          are independent, never one at a time). "Map" is open by default; "Sets" is lazy-fetched once. A post
          with no muscle data has only "Sets". The 44 px target is the button; the key drawn inside it is 36 px. */}
      <div className="mt-1 flex flex-wrap items-center gap-2" data-post-workout-keys="">
        {muscles.length > 0 && sectionKey('Map', mapOpen, () => setMapOpen(o => !o), { 'data-post-muscles-map': mapOpen ? 'open' : 'closed', 'aria-label': 'Muscle map' })}
        {muscles.length > 0 && sectionKey('All muscles', allMuscles, () => setAllMuscles(o => !o), { 'data-post-muscles-all': allMuscles ? 'open' : 'closed' })}
        {sectionKey('Sets', expanded, toggle, { 'data-post-sets-toggle': expanded ? 'open' : 'closed' })}
      </div>
      {detail.status === 'loading' && (
        <div className="flex justify-center py-4">
          <span className="h-5 w-5 animate-spin rounded-full border-b-2" style={{ borderColor: 'var(--mech-selected-border)' }} aria-hidden="true" />
        </div>
      )}
      {detail.status === 'unavailable' && (
        <p className="py-3 text-xs" style={{ color: 'var(--mech-label)' }}>
          Full details unavailable.
        </p>
      )}
      {detail.status === 'loaded' && (
        <div className="pb-2" data-post-workout-details="">
          {detail.exercises.length === 0 && (
            <p className="py-3 text-xs" style={{ color: 'var(--mech-label)' }}>No exercises logged.</p>
          )}
          <WorkoutDetailItems exercises={detail.exercises} tone="post" lines />
        </div>
      )}
    </div>
  );
}
