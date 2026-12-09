'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { InfoButton, InfoPanel, useInfoDisclosure } from '@/components/SectionInfo';
import { ArrowLeft, Award, Bookmark, Check, ChevronDown, ChevronUp, Lock, Pencil, Send, Trash2 } from 'lucide-react';
import SetMediaThumb from './SetMediaThumb';
import SlideToConfirm from '@/components/mech/SlideToConfirm';
import GoldSwitch from './ui/GoldSwitch';
import EffortBars from './ui/EffortBars';
import { useAuth } from '@/lib/auth';
import { COPY } from '@/lib/copy';
import { feedOffLine, whoSeesPost } from '@/lib/posts/audience';
import { readFeedDefault, rememberFeedChoice } from '@/lib/posts/feed-memory';
import { celebratePR } from '@/lib/celebrate';
import {
  formatDuration,
  formatVolume,
  MAX_POST_MEDIA,
  type CollectedMedia,
  type WorkoutSummary, formatElapsed, splitUnit } from '@/lib/workouts/summary';
import { capPRs, formatPr, PR_LABELS, rankPRs, type PrHit } from '@/lib/workouts/prs';
import ExerciseName from './ExerciseName';
import type { RoutineWeightsMode } from '@/lib/workouts/routines';

// The gym workout redesign (Tom's spec, Dec 8 2026, Task A parts A5 and A6):
// both steps wear the workout's own look (`.ea-mech.ea-gym`, globals.css). The
// look only — what is saved, when, and every test hook are as they were. The
// effort answer is the workout's EffortBars and the feed switch its
// GoldSwitch; the shared EffortChips and FeedToggle are not touched (the
// activities, the composer and the drafts page keep them).

/** State + handlers for the optional "save as routine" card; null hides it. */
export interface RoutineSaveProps {
  name: string;
  onNameChange: (next: string) => void;
  /** B1 (335): what the routine keeps — each set's weight, or reps only. */
  mode: RoutineWeightsMode;
  onModeChange: (next: RoutineWeightsMode) => void;
  /** Which of the two writes is in flight, and which one landed. */
  saving: 'new' | 'update' | null;
  saved: 'new' | 'update' | null;
  error: string;
  onSaveNew: () => void;
  /** Present only when the workout was started from a routine that still exists: "Update routine". */
  onUpdate: (() => void) | null;
}

const ROUTINE_MODES: Array<{ value: RoutineWeightsMode; label: string }> = [
  { value: 'weights', label: 'With weights' },
  { value: 'empty', label: 'Empty' },
];

interface FinishSummaryProps {
  title: string;
  /** NULL for an untimed workout (260). */
  durationSeconds: number | null;
  summary: WorkoutSummary;
  /** A10: this session's records for every exercise (workouts/prs.ts). */
  exercisePRs?: PrHit[];
  /** The unit the workout was logged in — records and volume read in it. */
  prUnit?: 'lb' | 'kg';
  effort?: number | null;
  onEffort?: (v: number | null) => void;
  onContinue: () => void;
  /** Training fixes PR 4 (Oct 21 2026): back into the editor to change the sets — the workout is finished, its clock stands. */
  onEditWorkout?: () => void;
  routineSave: RoutineSaveProps | null;
}

/** A readout in a well: the number in mono, its label under it. */
function Readout({ value, label, small = false }: { value: ReactNode; label: string; small?: boolean }) {
  return (
    <div className={`flex min-w-0 flex-col items-center justify-center px-1 text-center ${small ? '' : 'ea-gym-well h-[92px] rounded-[14px]'}`}>
      <div className={`ea-mech-readout max-w-full truncate ${small ? 'text-base' : 'text-2xl'}`}>{value}</div>
      {/* The label wraps onto a second line at a phone's width ("Sets · 2 exercises"), never cut. */}
      <div className="ea-mech-micro mt-1 max-w-full leading-[13px]">{label}</div>
    </div>
  );
}

export function FinishSummary({
  title,
  durationSeconds,
  summary,
  exercisePRs = [],
  prUnit = 'lb',
  effort = null,
  onEffort,
  onContinue,
  onEditWorkout,
  routineSave,
}: FinishSummaryProps) {
  // The records are ranked and three show (Training redesign PR 1); they are the ONE
  // list since the systems merged (PR 6, Nov 11 2026) — nothing to confirm, nothing saved twice.
  const anyPR = exercisePRs.length > 0;
  const rankedPRs = rankPRs(exercisePRs);
  const [allPRs, setAllPRs] = useState(false);
  const cappedPRs = capPRs(rankedPRs);
  const shownPRs = allPRs ? rankedPRs : cappedPRs.shown;
  // One burst per summary, fired when PR candidates arrive (they load async
  // after the phase flips). Ref-guarded so a re-render can't re-fire; no
  // state involved, so no set-state-in-effect concern.
  // The volume readout: the number alone in the well, its unit in the label (a 105 px well cannot hold "12,450 lbs" at 24 px).
  const volume = splitUnit(summary.totalVolumeLbs > 0 ? (prUnit === 'kg' ? formatPr('volume', summary.totalVolumeLbs, 'kg') : formatVolume(summary.totalVolumeLbs)) : '—');
  const celebratedRef = useRef(false);
  useEffect(() => {
    if (celebratedRef.current || !anyPR) return;
    celebratedRef.current = true;
    void celebratePR();
  }, [anyPR]);

  return (
    <div className="ea-mech ea-gym min-h-screen">
      <div className="mx-auto max-w-md space-y-4 px-4 pb-32 pt-8">
        <div className="text-center">
          <p className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em]" style={{ color: 'var(--mech-good-text)' }}>
            <span className="ea-gym-lamp" data-tone="good" aria-hidden="true" />
            Workout complete
          </p>
          <h1 className="mt-2 break-words text-[26px] font-bold leading-8">{title || 'Workout'}</h1>
          {anyPR && (
            <p className="mt-1 inline-flex items-center gap-1.5 text-sm font-semibold" style={{ color: 'var(--mech-gold-text)' }}>
              <Award className="h-4 w-4" aria-hidden="true" />
              {exercisePRs.length === 1 ? 'A new personal record' : `${exercisePRs.length} new personal records`}
            </p>
          )}
        </div>

        {/* Three readouts — an untimed workout shows no time at all (Oct 21 2026, item 2): two. */}
        <div className={`grid gap-2 ${durationSeconds === null ? 'grid-cols-2' : 'grid-cols-3'}`} data-summary-duration={durationSeconds ?? 'untimed'}>
          {durationSeconds !== null && <Readout value={formatDuration(durationSeconds)} label="Duration" />}
          <Readout value={summary.totalSets} label={`Sets · ${summary.exerciseCount} ${summary.exerciseCount === 1 ? 'exercise' : 'exercises'}`} />
          <Readout value={volume.value} label={volume.unit ? `Volume · ${volume.unit}` : 'Volume'} />
        </div>

        {/* PR 5: active and rest time, the rests' average — when any rest was recorded. Private: the lock says so (never on a post). */}
        {(summary.restSeconds ?? 0) > 0 && (
          <div className="ea-gym-panel flex items-center gap-2 rounded-[14px] px-3 py-3" data-summary-rest={summary.restSeconds}>
            <span className="inline-flex shrink-0 flex-col items-center gap-1" style={{ color: 'var(--mech-label)' }}>
              <Lock className="h-4 w-4" aria-hidden="true" />
              <span className="ea-mech-micro">Only you</span>
            </span>
            <div className="grid min-w-0 flex-1 grid-cols-3 gap-1">
              <Readout small value={durationSeconds === null ? '—' : formatDuration(Math.max(0, durationSeconds - (summary.restSeconds ?? 0)))} label="Active" />
              <Readout small value={formatDuration(summary.restSeconds ?? 0)} label="Rest" />
              <Readout small value={summary.avgRestS ? formatElapsed(summary.avgRestS) : '—'} label="Avg rest" />
            </div>
          </div>
        )}

        {summary.topLine && (
          <p className="text-center text-sm">
            <span className="ea-mech-micro mr-2" style={{ color: 'var(--mech-gold-text)' }}>Top set</span>
            <span className="font-semibold">{summary.topLine}</span>
          </p>
        )}

        {/* PR 5: volume by exercise (when more than one carried volume) and the groups' rounds. */}
        {(summary.perExerciseVolume?.length ?? 0) > 1 && (
          <div className="ea-gym-panel rounded-[14px] p-4" data-summary-volume-list="">
            <p className="ea-mech-micro mb-2">Volume by exercise</p>
            <ul className="space-y-1">
              {summary.perExerciseVolume!.map(v => (
                <li key={v.clientId} className="flex items-center justify-between gap-3 text-sm">
                  <ExerciseName name={v.name} className="flex-1" />
                  <span className="ea-mech-readout text-sm">{formatVolume(v.volumeLbs)}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {(summary.groups?.length ?? 0) > 0 && (
          <div className="ea-gym-panel rounded-[14px] p-4" data-summary-groups={summary.groups!.length}>
            <p className="ea-mech-micro mb-2">Rounds</p>
            <ul className="space-y-1">
              {summary.groups!.map(g => (
                <li key={g.groupId} className="flex items-center justify-between gap-3 text-sm">
                  <span className="min-w-0 truncate">{g.kind === 'superset' ? 'Superset' : 'Circuit'} · {g.names.join(', ')}</span>
                  <span className="ea-mech-readout shrink-0 text-sm" data-summary-group-rounds={`${g.completed}/${g.rounds}`}>{g.completed} of {g.rounds}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* A10: every exercise's new records — derived from the sets, nothing to confirm. */}
        {exercisePRs.length > 0 && (
          <div className="ea-gym-panel rounded-[14px] p-4" data-workout-prs={exercisePRs.length}>
            <p className="ea-mech-micro mb-2" style={{ color: 'var(--mech-gold-text)' }}>New PRs</p>
            <ul className="space-y-1.5">
              {shownPRs.map(pr => (
                <li key={`${pr.exerciseId}:${pr.kind}`} className="flex items-center justify-between gap-3 text-sm" data-workout-pr={`${pr.exerciseId}:${pr.kind}`}>
                  <span className="min-w-0 truncate">
                    <span className="font-semibold">{pr.name}</span> <span style={{ color: 'var(--mech-label)' }}>· {PR_LABELS[pr.kind]}</span>
                  </span>
                  <span className="ea-mech-readout inline-flex shrink-0 items-center gap-1 text-sm" style={{ color: 'var(--mech-gold-text)' }}>
                    <Award className="h-3.5 w-3.5" aria-hidden="true" />
                    {formatPr(pr.kind, pr.value, prUnit)}
                  </span>
                </li>
              ))}
            </ul>
            {!allPRs && cappedPRs.more > 0 && (
              <button type="button" onClick={() => setAllPRs(true)} className="ea-gym-key mt-2 min-h-[44px] rounded-full px-4 text-sm font-semibold" data-workout-prs-more={cappedPRs.more}>
                +{cappedPRs.more} more
              </button>
            )}
          </div>
        )}

        {/* A10: how hard it was — saved as it is tapped (265). */}
        {onEffort && (
          <div className="ea-gym-panel rounded-[14px] p-4" data-workout-effort="">
            <EffortBars value={effort} onChange={onEffort} />
          </div>
        )}

        {/* Save as routine — optional, saves immediately, never blocks Continue */}
        {routineSave && (
          <div className="ea-gym-panel rounded-[14px] p-4" data-finish-routine={routineSave.saved ?? 'open'}>
            <h2 className="ea-mech-micro mb-2">Save as routine</h2>
            {routineSave.saved ? (
              <p className="flex items-center gap-2 text-sm font-semibold" style={{ color: 'var(--mech-good-text)' }}>
                <Check className="h-4 w-4" aria-hidden="true" />
                {routineSave.saved === 'update' ? 'Routine updated.' : 'Saved — pick it next time you start a workout.'}
              </p>
            ) : (
              <>
                {/* B1: the name in a well, behind the bookmark. */}
                <div className="ea-gym-well flex h-12 min-w-0 items-center gap-2 rounded-[14px] px-3">
                  <Bookmark className="h-4 w-4 shrink-0" style={{ color: 'var(--mech-accent-light)' }} aria-hidden="true" />
                  <input
                    type="text"
                    value={routineSave.name}
                    onChange={e => routineSave.onNameChange(e.target.value.slice(0, 120))}
                    placeholder="Routine name"
                    aria-label="Routine name"
                    className="w-full min-w-0 bg-transparent text-base"
                  />
                </div>
                {/* B1: what the routine keeps. "With weights" is the default — the weight used to be dropped. */}
                <div role="radiogroup" aria-label="What the routine keeps" className="mt-2 grid grid-cols-2 gap-2">
                  {ROUTINE_MODES.map(option => {
                    const on = routineSave.mode === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => routineSave.onModeChange(option.value)}
                        className={`ea-gym-key flex h-16 flex-col items-start justify-center gap-1 rounded-[14px] px-3 text-left ${on ? 'ea-gym-selected' : ''}`}
                        data-finish-routine-mode={option.value}
                      >
                        <span className="text-sm font-semibold">{option.label}</span>
                        {/* A tiny sample set: reps, and the weight or a blank well. */}
                        <span className="flex items-center gap-1" aria-hidden="true">
                          <span className="ea-gym-well ea-mech-readout inline-flex h-5 w-8 items-center justify-center rounded-md text-[11px]">5</span>
                          <span className="ea-gym-well ea-mech-readout inline-flex h-5 w-10 items-center justify-center rounded-md text-[11px]">{option.value === 'weights' ? '100' : ''}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex gap-2">
                  <button type="button" onClick={routineSave.onSaveNew} disabled={routineSave.saving !== null} className="ea-gym-key h-12 min-w-0 flex-1 rounded-[14px] px-3 text-sm font-bold" data-finish-routine-save="">
                    {routineSave.saving === 'new' ? 'Saving…' : 'Save as new'}
                  </button>
                  {/* Only when this workout was started from a routine: the same routine takes this workout's sets. */}
                  {routineSave.onUpdate && (
                    <button type="button" onClick={routineSave.onUpdate} disabled={routineSave.saving !== null} className="ea-gym-gold h-12 min-w-0 flex-1 rounded-[14px] px-3 text-sm font-bold" data-finish-routine-update="">
                      {routineSave.saving === 'update' ? 'Updating…' : 'Update routine'}
                    </button>
                  )}
                </div>
                {routineSave.error && (
                  <p className="mt-2 text-xs" style={{ color: 'var(--mech-bad-text)' }}>{routineSave.error}</p>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Pinned: the pencil key back into the editor, and Continue. */}
      <div className="ea-gym-bar fixed inset-x-0 bottom-0 z-40 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="mx-auto flex max-w-md gap-2">
          {onEditWorkout && (
            <button type="button" onClick={onEditWorkout} className="ea-gym-key inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-[14px]" aria-label="Edit workout" data-finish-edit-workout="">
              <Pencil className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={onContinue} className="ea-gym-cta h-14 min-w-0 flex-1 rounded-[14px] text-base font-bold" data-finish-continue="">
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}

interface PreviewStepProps {
  /** The post exactly as the feed will show it (the host renders the feed's own card). */
  preview: ReactNode;
  /** Back one step — the questionnaire (the editor is one more step back). */
  onEdit: () => void;
  /** Delete the workout — the host asks first ("Delete this workout? This can't be undone."). */
  onDelete: () => void;
  caption: string;
  onCaptionChange: (next: string) => void;
  /** The workout's clips: the selected ones in CAROUSEL order, then the rest
   *  (workout capture round PR 2, Oct 8 2026 — `shareList`). */
  clips: { selected: CollectedMedia[]; rest: CollectedMedia[] };
  onToggleClip: (url: string) => void;
  onMoveClip: (url: string, dir: -1 | 1) => void;
  /** The pencil: the same editor the set rows use; Done replaces the clip in its set. */
  onEditClip: (clip: CollectedMedia) => void;
  /** Remove asks first (the house ConfirmModal, hosted by the screen). */
  onRemoveClip: (clip: CollectedMedia) => void;
  /** An edit or a removal is saving — the clip controls wait. */
  clipsBusy: boolean;
  sharing: boolean;
  error: string;
  onShare: () => void;
  /** The switch is OFF: records, then leaves — the workout already stands in Training (269). */
  onDone: () => void;
}

const CLIP_ICON_BUTTON = 'ea-gym-key inline-flex h-11 w-11 items-center justify-center rounded-full';

// Training: three changes (Oct 22 2026, item 3): a clip belongs to its
// EXERCISE, not to the set it was taken during — the row names the exercise
// and, when it has several clips, which one ("Bench Press · clip 2").
function clipOrdinals(clips: CollectedMedia[]): Map<string, { n: number; of: number }> {
  const byExercise = new Map<number, CollectedMedia[]>();
  for (const clip of clips) {
    const list = byExercise.get(clip.exerciseIndex) ?? [];
    list.push(clip);
    byExercise.set(clip.exerciseIndex, list);
  }
  const out = new Map<string, { n: number; of: number }>();
  for (const list of byExercise.values()) {
    list.sort((a, b) => a.setIndex - b.setIndex || a.mediaIndex - b.mediaIndex);
    list.forEach((clip, i) => out.set(clip.url, { n: i + 1, of: list.length }));
  }
  return out;
}

function ShareClipRow({
  clip,
  ordinal,
  position,
  total,
  busy,
  onToggle,
  onMove,
  onEdit,
  onRemove,
}: {
  clip: CollectedMedia;
  /** This clip's place among its exercise's clips. */
  ordinal: { n: number; of: number } | undefined;
  /** 1-based place in the carousel, or null when excluded. */
  position: number | null;
  total: number;
  busy: boolean;
  onToggle: () => void;
  onMove: (dir: -1 | 1) => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const selected = position !== null;
  const label = ordinal && ordinal.of > 1 ? `${clip.exerciseName} · clip ${ordinal.n}` : clip.exerciseName;
  return (
    <li
      data-share-clip={clip.url}
      data-share-selected={selected ? 'true' : 'false'}
      data-share-position={position ?? ''}
      className={`ea-gym-panel flex items-center gap-3 rounded-[14px] p-2 ${selected ? '' : 'opacity-70'}`}
    >
      <button
        type="button"
        onClick={onToggle}
        disabled={busy}
        className={`ea-gym-well relative h-16 w-16 shrink-0 overflow-hidden rounded-[10px] ${selected ? 'ea-gym-selected' : ''}`}
        aria-label={`${selected ? 'Exclude' : 'Include'} ${label} media`}
        aria-pressed={selected}
      >
        <SetMediaThumb url={clip.url} type={clip.type} thumbnailUrl={clip.thumbnailUrl} blurHash={clip.blurHash} size={64} />
        {selected && (
          <span className="ea-gym-count absolute left-1 top-1 flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs font-bold">
            {position}
          </span>
        )}
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{label}</p>
        <p className="text-xs" style={{ color: 'var(--mech-label)' }}>{selected ? `In the post · ${position} of ${total}` : 'Not in the post'}</p>
        <div className="mt-1 flex items-center gap-1">
          <button type="button" onClick={onEdit} disabled={busy} className={CLIP_ICON_BUTTON} aria-label={`Edit ${label} clip`}>
            <Pencil className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => onMove(-1)} disabled={busy || !selected || position === 1} className={CLIP_ICON_BUTTON} aria-label={`Move ${label} clip up`}>
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => onMove(1)} disabled={busy || !selected || position === total} className={CLIP_ICON_BUTTON} aria-label={`Move ${label} clip down`}>
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={onRemove} disabled={busy} className={CLIP_ICON_BUTTON} data-tone="danger" aria-label={`Remove ${label} clip`}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </li>
  );
}

// ── Preview and post (Training fixes PR 4, Oct 21 2026) ─────────────────────
// Tom's step 2 after the questionnaire: "a preview of the post exactly as it
// will appear" — add a caption, check the layout, Edit to go back, Delete
// (asks first), then the slide. The feed switch (269) stays the one decision:
// ON the slide posts, OFF it saves (the old "Done"). The clips' controls are
// unchanged (workout capture round PR 2).
export function PreviewStep({
  preview,
  onEdit,
  onDelete,
  caption,
  onCaptionChange,
  clips,
  onToggleClip,
  onMoveClip,
  onEditClip,
  onRemoveClip,
  clipsBusy,
  sharing,
  error,
  onShare,
  onDone,
}: PreviewStepProps) {
  const { profile } = useAuth();
  const [onFeed, setOnFeed] = useState(() => readFeedDefault('workout'));
  const posting = onFeed;
  const totalClips = clips.selected.length + clips.rest.length;
  const ordinals = clipOrdinals([...clips.selected, ...clips.rest]);
  const [infoRef, info] = useInfoDisclosure('who will see this workout');
  // The one decision (src/lib/posts/audience.ts, 269): remembered per kind on the device, as FeedToggle does.
  const flipFeed = (next: boolean) => {
    rememberFeedChoice('workout', next);
    setOnFeed(next);
  };
  return (
    <div className="ea-mech ea-gym min-h-screen" data-finish-preview="">
      <div className="mx-auto max-w-md space-y-4 px-4 pb-32 pt-4">
        <div ref={infoRef}>
          <div className="flex items-center gap-2">
            <button type="button" onClick={onEdit} disabled={sharing} className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label="Back" data-finish-back="">
              <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <h1 className="min-w-0 flex-1 truncate text-lg font-bold">Preview and post</h1>
            <InfoButton d={info} dense />
            <button type="button" onClick={onEdit} disabled={sharing} className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" aria-label="Edit" data-finish-edit="">
              <Pencil className="h-4 w-4" aria-hidden="true" />
            </button>
            <button type="button" onClick={onDelete} disabled={sharing} className="ea-gym-key inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full" data-tone="danger" aria-label="Delete" data-finish-delete="">
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <InfoPanel d={info} className="pt-2">
            <p>It’s in your Training. This is how it will look on the feed.</p>
            <p>{COPY.AUDIENCE.FEED_TOGGLE} on: {whoSeesPost(profile?.visibility)}. Off: {feedOffLine('in your training history')}.</p>
          </InfoPanel>
        </div>

        {/* The caption beside the one decision: the gold switch, its state in words under it. */}
        <div className="flex items-stretch gap-2">
          <div className="ea-gym-well flex min-h-[56px] min-w-0 flex-1 items-center rounded-[14px] px-3" style={posting ? undefined : { opacity: 0.45 }}>
            <textarea
              value={caption}
              onChange={e => onCaptionChange(e.target.value.slice(0, 2000))}
              rows={1}
              disabled={!posting}
              placeholder="How did it go?"
              aria-label="Caption"
              className="w-full resize-none bg-transparent py-3 text-base"
              data-share-caption=""
            />
          </div>
          <div className="ea-gym-panel flex shrink-0 items-center rounded-[14px] px-3">
            <GoldSwitch checked={onFeed} onChange={flipFeed} label={COPY.AUDIENCE.FEED_TOGGLE} disabled={sharing} hooks={{ 'data-feed-toggle': onFeed ? 'on' : 'off' }}>
              <span className="ea-mech-micro" data-feed-toggle-line="">{onFeed ? 'To feed' : 'Only you'}</span>
            </GoldSwitch>
          </div>
        </div>

        {/* The preview: the feed's own card, nothing interactive but its Sets. Off, it dims — it will not be posted. */}
        <div className="-mx-4 transition-opacity sm:mx-0" style={posting ? undefined : { opacity: 0.45 }} data-finish-preview-card={posting ? 'on' : 'dimmed'} {...(posting ? {} : { inert: true })}>
          {preview}
        </div>

        {/* The clips, in the order they will carousel: tap a thumbnail to
            include or exclude, the arrows set the order, the pencil opens the
            editor, the bin removes the clip from the workout (asks first). */}
        {posting && totalClips > 0 && (
          <div>
            <div className="mb-2 flex items-baseline justify-between">
              <p className="ea-mech-micro">Your clips</p>
              <p className="ea-mech-micro">
                {clips.selected.length}/{Math.min(totalClips, MAX_POST_MEDIA)} in the post
              </p>
            </div>
            <ol className="space-y-2" aria-label="Clips in the post, in order" data-share-clips="">
              {clips.selected.map((clip, i) => (
                <ShareClipRow
                  key={clip.url}
                  clip={clip}
                  ordinal={ordinals.get(clip.url)}
                  position={i + 1}
                  total={clips.selected.length}
                  busy={clipsBusy}
                  onToggle={() => onToggleClip(clip.url)}
                  onMove={dir => onMoveClip(clip.url, dir)}
                  onEdit={() => onEditClip(clip)}
                  onRemove={() => onRemoveClip(clip)}
                />
              ))}
              {clips.rest.map(clip => (
                <ShareClipRow
                  key={clip.url}
                  clip={clip}
                  ordinal={ordinals.get(clip.url)}
                  position={null}
                  total={clips.selected.length}
                  busy={clipsBusy}
                  onToggle={() => onToggleClip(clip.url)}
                  onMove={() => undefined}
                  onEdit={() => onEditClip(clip)}
                  onRemove={() => onRemoveClip(clip)}
                />
              ))}
            </ol>
            {totalClips > MAX_POST_MEDIA && (
              <p className="mt-1.5 text-xs" style={{ color: 'var(--mech-label)' }}>
                Posts carry up to {MAX_POST_MEDIA} clips — the first {MAX_POST_MEDIA} were selected.
              </p>
            )}
          </div>
        )}

        {error && (
          <div className="ea-gym-panel rounded-[14px] px-3 py-2 text-sm" style={{ color: 'var(--mech-bad-text)' }} role="alert">
            {error}
          </div>
        )}
      </div>

      {/* Pinned: the slide. ON it posts; OFF it saves (the workout already stands in Training). */}
      <div className="ea-gym-bar fixed inset-x-0 bottom-0 z-40 px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="mx-auto max-w-md">
          <SlideToConfirm
            tone="gym"
            label={posting ? 'Slide to post' : 'Slide to save'}
            busyLabel={posting ? 'Posting' : 'Saving'}
            doneLabel={posting ? 'Posted' : 'Saved'}
            ariaLabel={posting ? 'Slide to post' : 'Slide to save'}
            onConfirm={posting ? onShare : onDone}
            busy={sharing}
            icon={posting ? <Send className="h-5 w-5" aria-hidden="true" /> : <Check className="h-5 w-5" aria-hidden="true" />}
            keyProps={{ 'data-share-done': posting ? 'post' : 'done' }}
          />
        </div>
      </div>
    </div>
  );
}
