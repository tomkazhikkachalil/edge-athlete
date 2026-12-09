'use client';

import { useState } from 'react';
import { Award, ChevronDown } from 'lucide-react';
import { formatDuration, formatVolume, splitUnit } from '@/lib/workouts/summary';
import { serverToEntries, type ServerWorkoutSession } from '@/lib/workouts/serialize';
import type { EntryExercise } from '@/lib/workouts/entries';
import WorkoutDetailItems from './WorkoutDetailItems';
import { capPRs } from '@/lib/workouts/prs';
import { muscleCountsOf } from '@/lib/workouts/muscles';
import MuscleMap from './ui/MuscleMap';

interface WorkoutPostCardProps {
  /** posts.stats_data for type='workout_session' (denormalized summary). */
  statsData: Record<string, unknown>;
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
 * The gym redesign's card (Tom's spec, Dec 8 2026, A6): the workout's own
 * look (`.ea-mech.ea-gym`) wherever the card is drawn — the feed, the finish
 * preview, the calendar. Rest is never shown here (personal, Oct 22 2026).
 */
export default function WorkoutPostCard({ statsData }: WorkoutPostCardProps) {
  const [detail, setDetail] = useState<DetailState>({ status: 'collapsed' });

  const title = (statsData.title as string) || 'Workout';
  // 260: an untimed workout's post carries no duration key — no tile for it (Oct 21 2026), never "1 min".
  const durationSeconds = typeof statsData.duration_seconds === 'number' && statsData.duration_seconds > 0 ? statsData.duration_seconds : null;
  const exerciseCount = (statsData.exercise_count as number) || 0;
  const totalSets = (statsData.total_sets as number) || 0;
  const totalVolumeLbs = (statsData.total_volume_lbs as number) || 0;
  const topLine = (statsData.top_line as string) || null;
  const sessionId = statsData.workout_session_id as string | undefined;
  // PR 5 — present only on posts shared since: the groups. The rests and the
  // active time are in the stats too but are PERSONAL (Tom, Oct 22 2026): the
  // athlete sees them while working out and at Finish; a post never shows them.
  const groups = Array.isArray(statsData.groups)
    ? (statsData.groups as Array<{ kind?: unknown; rounds?: unknown; completed?: unknown }>).filter(g => (g.kind === 'superset' || g.kind === 'circuit') && typeof g.rounds === 'number')
    : [];
  // Confirmed-at-finish PRs (present only on posts shared since the field
  // existed) — tolerant parse: stats_data is untyped JSON.
  const prs = Array.isArray(statsData.prs)
    ? (statsData.prs as Array<{ label?: unknown; display?: unknown }>).filter(
        (pr): pr is { label: string; display: string } =>
          typeof pr?.label === 'string' && typeof pr?.display === 'string'
      )
    : [];

  // Three show, then "+N" (Training redesign PR 1, Nov 11 2026): a post saved before
  // the lines were ranked keeps its stored order.
  const [allPrs, setAllPrs] = useState(false);
  const cappedPrs = capPRs(prs);
  const shownPrs = allPrs ? prs : cappedPrs.shown;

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
  const muscles = muscleCountsOf(statsData.muscles);
  const readout = (value: string | number, label: string, gold = false) => (
    <div className="min-w-0 px-1 text-center" style={gold ? { color: 'var(--mech-gold-text)' } : undefined}>
      <div className="ea-mech-readout truncate text-lg" style={gold ? { color: 'inherit' } : undefined}>{value}</div>
      <div className="ea-mech-micro leading-[13px]" style={gold ? { color: 'inherit' } : undefined}>{label}</div>
    </div>
  );
  // The number alone in the well, its unit in the label: a third of a phone's card cannot hold "12,450 lbs".
  const volume = splitUnit(totalVolumeLbs > 0 ? formatVolume(totalVolumeLbs) : '—');

  return (
    <div className="ea-mech ea-gym ea-gym-panel mb-2 overflow-hidden rounded-2xl" data-post-workout-card="">
      {/* Collapsed summary — all from denormalized stats_data */}
      <div className="px-4 pb-3 pt-4">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 break-words text-[22px] font-bold leading-7">{title}</p>
          {/* With a personal best the third readout is theirs: the duration moves up here. */}
          {pbCount > 0 && durationSeconds !== null && (
            <span className="ea-mech-readout shrink-0 text-xs" style={{ color: 'var(--mech-label)' }} data-post-workout-duration="">{formatDuration(durationSeconds)}</span>
          )}
        </div>
        {topLine && (
          <p className="mt-0.5 truncate text-sm">
            <span className="ea-mech-micro mr-1.5" style={{ color: 'var(--mech-gold-text)' }}>Top set</span>
            {topLine}
          </p>
        )}

        {/* PR ribbon — the post wears its confirmed personal bests */}
        {prs.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1.5">
            {shownPrs.map((pr, i) => (
              <span key={i} className="ea-gym-well inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold" style={{ color: 'var(--mech-gold-text)' }}>
                <Award className="h-3 w-3" aria-hidden="true" />
                PR · {pr.label} {pr.display}
              </span>
            ))}
            {!allPrs && cappedPrs.more > 0 && (
              <button
                type="button"
                onClick={e => {
                  e.stopPropagation();
                  setAllPrs(true);
                }}
                aria-label={`Show ${cappedPrs.more} more personal ${cappedPrs.more === 1 ? 'record' : 'records'}`}
                className="ea-gym-key inline-flex min-h-[28px] items-center rounded-full px-2.5 py-1 text-xs font-bold"
                style={{ color: 'var(--mech-gold-text)' }}
                data-post-prs-more={cappedPrs.more}
              >
                +{cappedPrs.more}
              </button>
            )}
          </div>
        )}

        {/* One well, three readouts. Oct 21 2026 (item 2): an untimed workout posts no time — two, no placeholder. */}
        <div className="ea-gym-well mt-3 rounded-[14px] py-3">
          <div className={`grid items-center ${durationSeconds === null && pbCount === 0 ? 'grid-cols-2' : 'grid-cols-3'}`} data-post-workout-tiles={durationSeconds === null ? 'untimed' : 'timed'}>
            {readout(volume.value, volume.unit ? `Volume · ${volume.unit}` : 'Volume')}
            {readout(totalSets, `Sets · ${exerciseCount} ${exerciseCount === 1 ? 'exercise' : 'exercises'}`)}
            {pbCount > 0 ? (
              <div data-post-workout-pbs={pbCount}>{readout(pbCount, pbCount === 1 ? 'Personal best' : 'Personal bests', true)}</div>
            ) : durationSeconds !== null && (
              readout(formatDuration(durationSeconds), 'Duration')
            )}
          </div>
          {/* Task E3: hard sets per muscle, in the same well — only on a post that carries them. */}
          <MuscleMap counts={muscles} />
        </div>

        {groups.length > 0 && (
          <p className="mt-2 text-xs" style={{ color: 'var(--mech-label)' }} data-post-workout-extras="">
            {groups.map(g => `${g.kind === 'superset' ? 'Superset' : 'Circuit'} ${typeof g.completed === 'number' ? `${g.completed}/${g.rounds}` : g.rounds} rounds`).join(' · ')}
          </p>
        )}
      </div>

      {/* "Sets": closed by default; open, one line per exercise, lazy-fetched once. A line opens that exercise's sets. */}
      <button
        type="button"
        onClick={toggle}
        aria-expanded={expanded}
        className="ea-gym-bar flex min-h-[44px] w-full items-center justify-between gap-2 px-4 text-sm font-semibold"
        data-post-sets-toggle={expanded ? 'open' : 'closed'}
      >
        Sets
        <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {detail.status === 'loading' && (
        <div className="flex justify-center py-4">
          <span className="h-5 w-5 animate-spin rounded-full border-b-2" style={{ borderColor: 'var(--mech-selected-border)' }} aria-hidden="true" />
        </div>
      )}
      {detail.status === 'unavailable' && (
        <p className="px-4 py-3 text-xs" style={{ color: 'var(--mech-label)' }}>
          Full details unavailable.
        </p>
      )}
      {detail.status === 'loaded' && (
        <div className="px-4 pb-2" data-post-workout-details="">
          {detail.exercises.length === 0 && (
            <p className="py-3 text-xs" style={{ color: 'var(--mech-label)' }}>No exercises logged.</p>
          )}
          <WorkoutDetailItems exercises={detail.exercises} tone="post" lines />
        </div>
      )}
    </div>
  );
}
