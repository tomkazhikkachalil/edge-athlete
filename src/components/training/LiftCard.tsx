'use client';

// One lift on the Progress tab (Training tab redesign, Task B, Dec 15 2026).
// What was a window over the Exercises list (ExerciseDetailOverlay) is now the
// tab's own content: the lift's name, its heaviest set in the range as a large
// number, the change since the first session in the range, a line of the
// heaviest set per session (a point opens that workout), then "Then and now",
// the all-time bests, the athlete's own tested maxes and every session.
// Everything shown is what the SERVER folded for this viewer.

import { useState } from 'react';
import { Award, Plus, Trash2 } from 'lucide-react';
import ConfirmModal from '@/components/ConfirmModal';
import SetMediaThumb from '@/components/workouts/SetMediaThumb';
import { useAuth } from '@/lib/auth';
import { TESTED_MAX_ID_PREFIX } from '@/lib/workouts/tested-max';
import { bestSessionOf, sessionChartPoints, type ExerciseTimelinePoint } from '@/lib/workouts/exercise-list';
import { formatPr, PR_KIND_RANK, PR_LABELS, type ExerciseBests, type PrKind } from '@/lib/workouts/prs';
import { reunitText } from '@/lib/workouts/weight-unit';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { isPinned, type TrainingPin } from '@/lib/training/pins';
import { liftInRange, PROGRESS_RANGES, thenAndNow, type ProgressRange } from '@/lib/training/progress';
import type { LiftClip } from '@/lib/training/clips';
import type { BodyArea } from '@/lib/workout-config';
import TestedMaxForm from './TestedMaxForm';
import PinToggle from './PinToggle';
import LiftChart from './LiftChart';
import { formatBodyWeight, weightAtSessions, type WeighIn } from '@/lib/training/body';
import TrainingCard, { TrainingCardError, TrainingCardSkeleton, useCardLoad } from './TrainingCard';

interface Detail {
  exercise?: { ref: string; name: string; area: BodyArea; bests: ExerciseBests };
  timeline?: ExerciseTimelinePoint[];
  sessionsHidden?: boolean;
  unit?: 'lb' | 'kg';
  hidden?: boolean;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', ...(iso.endsWith('T00:00:00.000Z') ? { timeZone: 'UTC' } : {}) });
const shortDay = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });

/** The range keys: 1M, 3M, 1Y, All. One row, each 44 px tall. */
export function RangeKeys({ range, onChange }: { range: ProgressRange; onChange: (range: ProgressRange) => void }) {
  return (
    <div className="ea-gym-well flex h-[52px] gap-1 rounded-full p-1" role="group" aria-label="Range" data-progress-range={range}>
      {PROGRESS_RANGES.map(r => (
        <button key={r.id} type="button" aria-pressed={range === r.id} aria-label={r.words} onClick={() => onChange(r.id)} className="ea-gym-seg min-w-0 flex-1 rounded-full text-sm font-bold" data-progress-range-key={r.id}>
          {r.label}
        </button>
      ))}
    </div>
  );
}

interface LiftCardProps {
  profileId: string;
  exerciseRef: string;
  fallbackName?: string;
  range: ProgressRange;
  onRange: (range: ProgressRange) => void;
  /** Bumped by the tab after a save elsewhere: the card reads again. */
  reloadKey: number;
  /** A tested max was added or removed: the list's numbers are stale. */
  onChanged?: () => void;
  /** The athlete's own pins and the toggle (absent for anyone else). */
  pins?: readonly TrainingPin[];
  onTogglePin?: (pin: TrainingPin) => void;
  /** A chart point, a best and a session row open the workout's own page. */
  onOpenSession: (sessionId: string) => void;
  /** The form holds something unsaved (the tab asks before leaving). */
  onDirtyChange?: (dirty: boolean) => void;
  /** "Show weight on lift charts" is on: the athlete's weigh-ins, drawn as a dashed second line. */
  bodyWeight?: readonly WeighIn[];
}

export default function LiftCard({ profileId, exerciseRef, fallbackName, range, onRange, reloadKey, onChanged, pins, onTogglePin, onOpenSession, onDirtyChange, bodyWeight }: LiftCardProps) {
  const { user } = useAuth();
  // A tested max is the athlete's own entry — offered to the athlete, never to a guardian or a visitor.
  const isSelf = user?.id === profileId;
  const [mine, setMine] = useState(0);
  const { load, retry } = useCardLoad<Detail>(`/api/profile/${profileId}/training/bests?exercise=${encodeURIComponent(exerciseRef)}`, reloadKey + mine);
  const clipsLoad = useCardLoad<{ clips?: LiftClip[]; hidden?: boolean }>(`/api/profile/${profileId}/training/clips?by=lift&exercise=${encodeURIComponent(exerciseRef)}`, reloadKey);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<{ id: string; line: string } | null>(null);
  const [removeFailed, setRemoveFailed] = useState(false);
  // "Now" is fixed for the life of the card: the range must not slide while it is read.
  const [now] = useState(() => Date.now());
  const { unit: chosenUnit } = useLiftUnit();

  if (load.status === 'loading') return <TrainingCardSkeleton rows={2} tall />;
  if (load.status === 'error') return <TrainingCardError what={fallbackName ?? 'This lift'} onRetry={retry} />;
  const data = load.data;
  if (data.hidden || !data.exercise) {
    return (
      <TrainingCard data-exercise-missing="">
        <p className="text-sm">There is nothing to show for this lift.</p>
      </TrainingCard>
    );
  }
  const exercise = data.exercise;
  const timeline = data.timeline ?? [];
  const unit = chosenUnit ?? data.unit ?? 'lb';
  const setsLine = (sets: readonly string[]) => sets.map(line => reunitText(line, chosenUnit)).join(' · ');
  const kinds = PR_KIND_RANK.filter(k => (exercise.bests[k] ?? null) !== null);

  // The line: the heaviest set of each logged session (a lift with no weight charts its reps, then its hold).
  const { kind: chartKind, points: allPoints } = sessionChartPoints(timeline);
  const view = chartKind ? liftInRange(allPoints, p => p.bests[chartKind]!, range, now) : null;
  const words = PROGRESS_RANGES.find(r => r.id === range)!.words;
  const latest = view && view.points.length > 0 ? view.points[view.points.length - 1] : null;
  // Body weight under the lift: the weigh-in that held on each session's day. Drawn only when two points have one.
  const weightAt = bodyWeight && bodyWeight.length > 0 && view ? weightAtSessions(bodyWeight, view.points.map(p => p.startedAt)) : null;
  const weightLine = weightAt && weightAt.filter(v => v !== null).length > 1 ? weightAt : null;
  const pair = clipsLoad.load.status === 'ready' && !clipsLoad.load.data.hidden ? thenAndNow(clipsLoad.load.data.clips ?? [], range, now) : null;
  const valueAt = (sessionId: string) => {
    const p = allPoints.find(q => q.sessionId === sessionId);
    // Every weight carries its unit ("Oct 31 · 150 lbs").
    return p && chartKind ? formatPr(chartKind, p.bests[chartKind]!, unit) : null;
  };

  const remove = async () => {
    if (!removing) return;
    const target = removing;
    setRemoving(null);
    setRemoveFailed(false);
    try {
      const res = await fetch(`/api/vitals?id=${encodeURIComponent(target.id)}`, { method: 'DELETE', credentials: 'include' });
      if (!res.ok) return setRemoveFailed(true);
      setMine(n => n + 1);
      onChanged?.();
    } catch {
      setRemoveFailed(true);
    }
  };

  return (
    <div className="space-y-3" data-exercise-detail={exercise.ref}>
      {/* ── The lift: the heaviest in range, the change, the line, the range ── */}
      <TrainingCard data-lift-card={exercise.ref}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate text-base font-bold" data-lift-name="">
              {exercise.name}
            </h3>
            {chartKind && view && view.top !== null ? (
              <p className="mt-1 flex items-baseline gap-1.5" data-lift-top={chartKind}>
                <span className="ea-mech-readout text-[32px] leading-none">{formatPr(chartKind, view.top, unit, true)}</span>
                {chartKind !== 'duration' && <span className="text-sm font-semibold" style={{ color: 'var(--mech-label)' }}>{chartKind === 'reps' ? 'reps' : unit === 'kg' ? 'kg' : 'lbs'}</span>}
              </p>
            ) : (
              <p className="mt-1 text-sm" style={{ color: 'var(--mech-label)' }} data-lift-top="none">
                {data.sessionsHidden ? 'The sessions behind these bests are private.' : chartKind ? `No session in ${words}.` : 'No logged session yet.'}
              </p>
            )}
          </div>
          {chartKind && view && view.change !== null && view.change !== 0 && (
            <span
              className="mt-1 shrink-0 rounded-full px-2.5 py-1 text-sm font-bold"
              style={view.change > 0 ? { color: 'var(--mech-good-text)', boxShadow: 'inset 0 0 0 1.5px var(--mech-good-text)' } : { color: 'var(--mech-label)', boxShadow: 'inset 0 0 0 1.5px var(--mech-label)' }}
              aria-label={`${view.change > 0 ? 'Up' : 'Down'} ${formatPr(chartKind, Math.abs(view.change), unit)} since the first session in ${words}`}
              data-lift-change={view.change}
            >
              {view.change > 0 ? '+' : '−'}
              {formatPr(chartKind, Math.abs(view.change), unit)}
            </span>
          )}
        </div>

        {chartKind && view && view.points.length > 0 && (
          <div className="mt-3">
            <LiftChart
              label={`${exercise.name}, ${PR_LABELS[chartKind].toLowerCase()} by session: ${view.points.length} session${view.points.length !== 1 ? 's' : ''}, latest ${formatPr(chartKind, latest!.bests[chartKind]!, unit)}`}
              points={view.points.map(p => ({ id: p.sessionId, value: p.bests[chartKind]!, day: shortDay(p.startedAt), text: formatPr(chartKind, p.bests[chartKind]!, unit) }))}
              topIndex={view.topIndex}
              onOpen={onOpenSession}
              second={weightLine ?? undefined}
            />
            {weightLine && (
              <p className="mt-1 flex items-center gap-1.5 text-xs" style={{ color: 'var(--mech-label)' }} data-lift-weight-key="">
                <span className="inline-block w-5 border-t-2 border-dashed" style={{ borderColor: 'var(--mech-label)' }} aria-hidden="true" />
                Body weight, {formatBodyWeight(bodyWeight![bodyWeight!.length - 1].value, bodyWeight![bodyWeight!.length - 1].unit)} now
              </p>
            )}
            <div className="mt-1 flex justify-between text-xs" style={{ color: 'var(--mech-label)' }} aria-hidden="true">
              <span>{shortDay(view.points[0].startedAt)}</span>
              {view.points.length > 1 && <span>{shortDay(latest!.startedAt)}</span>}
            </div>
          </div>
        )}

        {!data.sessionsHidden && chartKind && (
          <div className="mt-3">
            <RangeKeys range={range} onChange={onRange} />
          </div>
        )}
      </TrainingCard>

      {/* ── Then and now: the first and the latest session in range with a clip of this lift ── */}
      {pair && (
        <TrainingCard heading="Then and now" data-then-and-now="">
          <div className="grid max-w-[30rem] grid-cols-2 gap-2">
            {pair.map((clip, i) => (
              <button
                key={clip.sessionId}
                type="button"
                onClick={() => onOpenSession(clip.sessionId)}
                aria-label={`${shortDay(clip.startedAt)}${valueAt(clip.sessionId) ? `, ${valueAt(clip.sessionId)}` : ''}: open the workout`}
                className="ea-interactive relative block aspect-[3/4] w-full overflow-hidden rounded-xl"
                style={{ backgroundColor: 'var(--mech-recess)' }}
                data-then-now-clip={i === 0 ? 'then' : 'now'}
              >
                <SetMediaThumb url={clip.url} type={clip.type} thumbnailUrl={clip.thumbnailUrl} blurHash={clip.blurHash} size={320} className="absolute inset-0 h-full w-full object-cover" />
                <span className="absolute inset-x-0 bottom-0 truncate px-2 py-1 text-left text-xs font-semibold text-white" style={{ backgroundColor: 'rgb(0 0 0 / 0.55)' }} aria-hidden="true">
                  {shortDay(clip.startedAt)}
                  {valueAt(clip.sessionId) ? ` · ${valueAt(clip.sessionId)}` : ''}
                </span>
              </button>
            ))}
          </div>
        </TrainingCard>
      )}

      {/* ── The all-time bests; a best is a door to the session it was set in ── */}
      <TrainingCard heading="Bests">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {kinds.map(kind => {
            const setIn = !data.sessionsHidden ? bestSessionOf(timeline, kind, exercise.bests[kind]) : null;
            const body = (
              <>
                <dt className="text-xs" style={{ color: 'var(--mech-label)' }}>
                  {PR_LABELS[kind]}
                </dt>
                <dd className="ea-mech-readout mt-0.5 whitespace-nowrap text-base">{formatPr(kind as PrKind, exercise.bests[kind]!, unit)}</dd>
                {setIn && (
                  <dd className="mt-0.5 text-xs font-semibold" style={{ color: 'var(--mech-accent-light, var(--gym-primary))' }}>
                    See the session <span aria-hidden="true">›</span>
                  </dd>
                )}
              </>
            );
            return (
              <div key={kind} className="ea-gym-well relative rounded-xl p-3" data-exercise-best={kind}>
                {/* The value keeps the tile's full width (a pin beside it broke "200 lbs" over two lines at 375 px); the pin sits in the corner, beside the label. */}
                {setIn ? (
                  <div role="button" tabIndex={0} onClick={() => onOpenSession(setIn)} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenSession(setIn); } }} className={`ea-interactive min-w-0 cursor-pointer rounded-md ${isSelf && pins ? '[&>dt]:pr-9' : ''}`} data-exercise-best-door={setIn}>
                    {body}
                  </div>
                ) : (
                  <div className={`min-w-0 ${isSelf && pins ? '[&>dt]:pr-9' : ''}`}>{body}</div>
                )}
                {isSelf && pins && onTogglePin && (
                  <span className="absolute right-0 top-0">
                  <PinToggle
                    pinned={isPinned(pins, { kind: 'exercise', ref: exercise.ref, recordKind: kind })}
                    label={`${exercise.name} ${PR_LABELS[kind].toLowerCase()}`}
                    dataKey={`exercise:${exercise.ref}:${kind}`}
                    onToggle={() => onTogglePin({ kind: 'exercise', ref: exercise.ref, recordKind: kind })}
                  />
                  </span>
                )}
              </div>
            );
          })}
        </dl>

        {isSelf && (
          <div className="mt-3">
            {adding ? (
              <TestedMaxForm
                exercise={{ ref: exercise.ref, name: exercise.name }}
                defaultUnit={unit}
                onDirtyChange={dirty => onDirtyChange?.(dirty)}
                onCancel={() => {
                  onDirtyChange?.(false);
                  setAdding(false);
                }}
                onSaved={() => {
                  onDirtyChange?.(false);
                  setAdding(false);
                  setMine(n => n + 1);
                  onChanged?.();
                }}
              />
            ) : (
              <button type="button" onClick={() => setAdding(true)} className="ea-gym-key inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-sm font-semibold" data-tested-max-add="">
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add a tested max
              </button>
            )}
            {removeFailed && (
              <p className="mt-2 text-sm" style={{ color: 'var(--mech-bad-text)' }} role="alert">
                Could not remove it. Check your connection and try again.
              </p>
            )}
          </div>
        )}
      </TrainingCard>

      {/* ── Every session, newest first ── */}
      <TrainingCard heading="Sessions">
        {data.sessionsHidden ? (
          <p className="text-sm" style={{ color: 'var(--mech-label)' }} data-exercise-sessions-hidden="">
            This athlete keeps their sessions private.
          </p>
        ) : (
          <ul>
            {timeline.map(p => {
              const body = (
                <>
                  <span className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0 truncate text-sm font-semibold">{p.title}</span>
                    <span className="shrink-0 text-xs" style={{ color: 'var(--mech-label)' }}>
                      {day(p.startedAt)}
                    </span>
                  </span>
                  <span className="mt-1 block text-sm tabular-nums" style={{ color: 'var(--mech-text-soft, var(--mech-label))' }}>
                    {setsLine(p.sets)}
                  </span>
                  {p.records.length > 0 && (
                    <span className="mt-2 flex flex-wrap gap-1.5">
                      {p.records.map(kind => (
                        <span key={kind} className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-bold" style={{ color: 'var(--mech-gold-text)', boxShadow: 'inset 0 0 0 1.5px var(--mech-gold)' }} data-exercise-session-record={kind}>
                          <Award className="h-3 w-3" aria-hidden="true" />
                          {PR_LABELS[kind]}
                        </span>
                      ))}
                    </span>
                  )}
                </>
              );
              if (p.tested) {
                return (
                  <li key={p.sessionId} className="ea-gym-line flex items-start gap-3 py-3" data-exercise-session={p.sessionId} data-exercise-tested="">
                    <div className="min-w-0 flex-1">{body}</div>
                    {isSelf && (
                      <button
                        type="button"
                        onClick={() => setRemoving({ id: p.sessionId.slice(TESTED_MAX_ID_PREFIX.length), line: `${setsLine(p.sets)} on ${day(p.startedAt)}` })}
                        aria-label={`Remove the tested max of ${day(p.startedAt)}`}
                        className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
                        data-tested-max-remove=""
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                );
              }
              return (
                <li key={p.sessionId} className="ea-gym-line" data-exercise-session={p.sessionId}>
                  <button type="button" onClick={() => onOpenSession(p.sessionId)} className="ea-interactive -mx-2 block w-[calc(100%+1rem)] rounded-lg px-2 py-3 text-left" data-exercise-session-door="">
                    {body}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </TrainingCard>

      <ConfirmModal
        isOpen={removing !== null}
        title="Remove this tested max?"
        message={removing ? `${removing.line} will no longer count toward your ${exercise.name} bests. Your logged workouts are not touched.` : ''}
        confirmText="Remove"
        onConfirm={() => void remove()}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
