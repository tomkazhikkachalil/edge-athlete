'use client';

import { useMemo, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { exerciseRefOf } from '@/lib/workout-config';
import MediaLightbox from '@/components/media/MediaLightbox';
import GroupDetailCard from './GroupDetailCard';
import ExerciseMediaStrip from './ExerciseMediaStrip';
import ExerciseName from './ExerciseName';
import { exerciseSummaryLine, formatElapsed, formatSetLine } from '@/lib/workouts/summary';
import { SET_TYPE_NAME, setSlots } from '@/lib/workouts/set-types';
import { renderItems } from '@/lib/workouts/groups';
import { exerciseMedia, exerciseMediaIdAt, workoutCollageItems } from '@/lib/workouts/collage';
import type { EntryExercise } from '@/lib/workouts/entries';
import { useLiftUnit } from '@/hooks/useLiftUnit';

// ── A finished workout's exercises, one renderer (Oct 17 2026) ──────────────
// The feed post (WorkoutPostCard) and the Training tab's Workout page (WorkoutPage)
// both draw their details here, so the two never disagree.
// Training: three changes (Oct 22 2026, items 2 and 3 — Tom):
//  - a single exercise is ONE outer bubble (light violet) holding its name
//    and everything for it, with ONE inner bubble (a shade deeper) holding
//    ALL of its sets together — never a bubble or a border per set;
//  - the exercise's media sits together at the inner bubble's right as one
//    strip (ExerciseMediaStrip: 64 px tiles, one on a phone, up to three
//    from sm:, "+N" for the rest) — a clip belongs to the exercise, not to
//    the set it was taken during; the bubble grows only with more sets
//    (`min-h-16` keeps a one-set bubble the strip's height), never for media;
//  - a superset / circuit keeps its swipeable card with one inner bubble
//    per round and the round's strip at its right (GroupDetailCard);
//  - a tap on any image opens the app's own viewer over the post (close,
//    Escape, swipe through every image of the workout) — never a new window.
// Supersedes the Oct 17 "a row per set, its images at the right" and the
// Oct 21 "uniform set bubbles" layouts.

interface Props {
  exercises: EntryExercise[];
  /** The host's text tones (the post is violet; the history card is neutral). */
  tone: 'post' | 'history';
  /** Training's session page: an exercise's name row carries the door to its own page (its identity, its name). */
  onOpenExercise?: (ref: string, name: string) => void;
  /** The feed post: one line per exercise that opens its sets (closed by default). */
  lines?: boolean;
  /** Training's Workout page, the athlete's side: each set also says the reps left and the rest taken before it.
   *  A visitor's copy carries neither (visitor-projection.ts), so the words could not be drawn for them anyway. */
  ownerFacts?: boolean;
  /** Training's Workout page: nothing is cut. A line's name sits above its summary, and a set's row wraps
   *  (the post's card keeps its one-line rows). */
  wrap?: boolean;
}

export default function WorkoutDetailItems({ exercises, tone, onOpenExercise, lines = false, ownerFacts = false, wrap = false }: Props) {
  const items = useMemo(() => workoutCollageItems(exercises), [exercises]);
  // The reader's lifting unit (340); null = each set as it was logged.
  const { unit: liftUnit } = useLiftUnit();
  const [viewing, setViewing] = useState<number | null>(null);
  const open = (id: string | null) => {
    if (!id) return;
    const index = items.findIndex(item => item.id === id);
    if (index >= 0) setViewing(index);
  };
  const nameClass = tone === 'post' ? 'text-primary' : 'text-secondary';
  // The outer bubble: one per exercise.
  const cardClass = tone === 'post'
    ? 'border-violet-200/70 dark:border-violet-800/60 bg-violet-50/30 dark:bg-violet-950/20'
    : 'border-border bg-surface';
  // The inner bubble — all the sets — a shade deeper than its card.
  const bubbleClass = tone === 'post' ? 'bg-violet-100/60 dark:bg-violet-900/30' : 'bg-surface-muted';

  // The post's "Sets" list (the gym redesign, Dec 8 2026, A6): with `lines`, each exercise (or group) is ONE line —
  // its name, a compact summary — that opens the per-set view below it (the same card as ever: sets, clips, rounds).
  const [openLines, setOpenLines] = useState<ReadonlySet<string>>(() => new Set());
  const hasPb = (list: ReadonlyArray<{ sets: ReadonlyArray<{ isPb?: boolean }> }>) => list.some(e => e.sets.some(s => s.isPb === true));
  const line = (key: string, name: string, summary: string, body: ReactElement, pb = false) => {
    if (!lines) return body;
    const isOpen = openLines.has(key);
    const flip = () => setOpenLines(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
    return (
      <div key={key} className="ea-gym-line" data-post-set-line-open={isOpen ? 'true' : 'false'}>
        <button type="button" onClick={flip} aria-expanded={isOpen} className="flex min-h-[44px] w-full items-center gap-3 py-1 text-left text-sm" data-post-set-line={key}>
          {wrap ? (
            <span className="min-w-0 flex-1 py-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 break-words font-semibold">{name}</span>
                {pb && <span className="ea-gym-tag shrink-0" data-tone="gold" data-post-set-line-pb="">PB</span>}
              </span>
              <span className="ea-mech-readout block text-xs" style={{ color: 'var(--mech-label)' }}>{summary}</span>
            </span>
          ) : (
            <>
              <span className="flex min-w-0 flex-1 items-center gap-2">
                <span className="min-w-0 truncate font-semibold">{name}</span>
                {/* Task C3: a gold "PB" beside each exercise that set one. */}
                {pb && <span className="ea-gym-tag shrink-0" data-tone="gold" data-post-set-line-pb="">PB</span>}
              </span>
              <span className="ea-mech-readout shrink-0 text-sm">{summary}</span>
            </>
          )}
          <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${isOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        {isOpen && <div className="pb-2">{body}</div>}
      </div>
    );
  };

  return (
    <>
      {renderItems(exercises).map(item => item.type === 'group' ? line(
        `g:${item.group.groupId}`,
        `${item.group.kind === 'superset' ? 'Superset' : 'Circuit'} · ${item.group.members.map(m => m.name).join(', ')}`,
        `${item.group.rounds} ${item.group.rounds === 1 ? 'round' : 'rounds'}`,
        <GroupDetailCard key={item.group.groupId} kind={item.group.kind} rounds={item.group.rounds} members={item.group.members} tone={tone} onOpenMedia={open} />,
        hasPb(item.group.members)
      ) : line(`e:${item.index}`, item.exercise.name, exerciseSummaryLine(item.exercise.sets, liftUnit),
        <div key={item.index} className={`rounded-lg border ${cardClass} p-2`} data-post-exercise-card="">
          {onOpenExercise ? (
            <div className="flex items-center justify-between gap-2">
              <ExerciseName as="p" name={item.exercise.name} className={`min-w-0 text-xs font-bold ${nameClass}`} />
              <button
                type="button"
                onClick={() => onOpenExercise(exerciseRefOf(item.exercise.exerciseKey, item.exercise.name), item.exercise.name)}
                className="ea-interactive -my-2 inline-flex min-h-[44px] shrink-0 items-center rounded-lg px-2 text-xs font-semibold text-brand-fg"
                aria-label={`${item.exercise.name}: bests and history`}
                data-exercise-door={exerciseRefOf(item.exercise.exerciseKey, item.exercise.name)}
              >
                History <span aria-hidden="true" className="ml-1">›</span>
              </button>
            </div>
          ) : (
            <ExerciseName as="p" name={item.exercise.name} className={`text-xs font-bold ${nameClass}`} />
          )}
          {item.exercise.notes && <p className="text-xs text-muted italic">{item.exercise.notes}</p>}
          {(() => {
            const media = exerciseMedia(item.exercise);
            return (
              <div className="mt-1 flex items-start gap-2">
                <div
                  className={`flex-1 min-w-0 rounded-lg px-2.5 py-1.5 ${bubbleClass} ${media.length > 0 ? 'min-h-16' : ''}`}
                  data-post-sets-bubble={item.exercise.sets.length}
                >
                  {item.exercise.sets.map((set, i) => {
                    // Task C2: a warm up is not numbered ("Warm up"); the working sets count from 1; a drop set and a set to failure say so.
                    const working = setSlots(item.exercise.sets)[i];
                    return (
                      <p key={set.setNumber} className={`${wrap ? 'break-words' : 'truncate'} text-xs leading-5 text-tertiary`} data-post-set-row={set.setNumber} data-post-set-type={set.setType ?? undefined}>
                        <span className="text-faint">{set.setType === 'warmup' ? 'Warm up' : `Set ${working}`}</span> · {formatSetLine(set, liftUnit)}
                        {set.setType && set.setType !== 'warmup' && <span className="text-faint"> · {SET_TYPE_NAME[set.setType]}</span>}
                        {set.isPb && <span className="font-bold" style={{ color: 'var(--mech-gold-text)' }} data-post-set-pb=""> · PB</span>}
                        {ownerFacts && typeof set.rir === 'number' && <span className="text-faint" data-set-reps-left={set.rir}> · {set.rir} left</span>}
                        {ownerFacts && typeof set.restSeconds === 'number' && set.restSeconds > 0 && <span className="text-faint" data-set-rest={set.restSeconds}> · rest {formatElapsed(set.restSeconds)}</span>}
                        {set.media.length > 0 && <span className="text-faint" data-set-clip=""> · {set.media.length === 1 ? 'clip' : `${set.media.length} clips`}</span>}
                      </p>
                    );
                  })}
                </div>
                {media.length > 0 && (
                  <ExerciseMediaStrip media={media} name={item.exercise.name} onOpen={i => open(exerciseMediaIdAt(item.exercise, i))} />
                )}
              </div>
            );
          })()}
        </div>,
        hasPb([item.exercise])
      ))}
      {/* Portalled: a fixed layer inside a card is caught by any transformed
          ancestor (the feed card), and the body's end sits above the post
          detail modal (both z-[60]; the later one wins). React still bubbles
          the portal's clicks to the card, so they stop at its edge. */}
      {viewing !== null && items[viewing] && typeof document !== 'undefined' && createPortal(
        <div onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
        <MediaLightbox
          items={items}
          index={viewing}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
          footerFor={item => items.find(i => i.id === item.id)?.label ?? null}
        />
        </div>,
        document.body,
      )}
    </>
  );
}
