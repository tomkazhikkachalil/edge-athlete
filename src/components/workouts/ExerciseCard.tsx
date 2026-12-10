'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Pencil, Plus, RotateCw, StickyNote, Upload, Video, X } from 'lucide-react';
import { formatElapsed } from '@/lib/workouts/summary';
import ActionMenu from '@/components/ActionMenu';
import SetMediaThumb from './SetMediaThumb';
import ExerciseName from './ExerciseName';
import type { SetMediaUploads } from './useSetMediaUploads';
import { planPickAttach } from '@/lib/media/capture-attach';
import { pendingIdOf } from '@/lib/workouts/set-media-pending';
import { placeCaretAtEnd } from '@/lib/workouts/name-field';
import { fetchStoredMediaFile } from '@/lib/workouts/set-media-file';
import { EXERCISE_MAP, type ExerciseInputMode } from '@/lib/workout-config';
import type { EntryExercise, EntrySet, SetMedia } from '@/lib/workouts/entries';
import { emptyEntrySet, MAX_SETS_PER_EXERCISE, MAX_MEDIA_PER_SET } from '@/lib/workouts/entries';
import { copyOfSet } from '@/lib/workouts/set-fields';
import { cycleSetType, SET_TYPE_NAME, setKeyLabels } from '@/lib/workouts/set-types';
import { lastForSets, lastLabel, type LastSet } from '@/lib/workouts/last-time';
import { exerciseIdOf } from '@/lib/workouts/prs';
import { liftUnitOfStored, storedUnitOf } from '@/lib/workouts/weight-unit';
import { useLiftUnit } from '@/hooks/useLiftUnit';
import { isLiftExercise, rangeOfExercise } from '@/lib/workouts/live-rules';
import { MAX_SUGGESTION_REPS, missedNote, OVER_12_NOTE, ratedNote, RIR_KEYS, rirLabel, targetLine } from '@/lib/workouts/rir';
import { useWorkoutLive } from './WorkoutLiveContext';
import { faBullseye } from '@/lib/icons/fa/bullseye';
import { faChildReaching } from '@/lib/icons/fa/child-reaching';
import MusclePicker from './ui/MusclePicker';
import { useToast } from '../Toast';
import { MediaEditor, warmEditorChunk } from '@/components/media-editor';
import CaptureInputs from '@/components/media/CaptureInputs';
import { usePopoverDismiss } from '@/hooks/usePopoverDismiss';
import { validateFiles } from '@/lib/media/validation';
import { uploadPostMedia } from '@/lib/media/upload';
import type { EditedMedia, EditorConfig, MediaAsset } from '@/lib/media/types';
import { MAX_UPLOAD_BYTES } from '@/lib/media/upload-rules';
import { faObjectUngroup } from '@/lib/icons/fa/object-ungroup';
import { faPen } from '@/lib/icons/fa/pen';
import { faTrash } from '@/lib/icons/fa/trash';

/** The set clips' editor — the share step opens the same one (PR 2). */
export const SET_MEDIA_EDITOR_CONFIG: EditorConfig = {
  aspectRatios: ['free', '1:1', '4:5'],
  allowVideo: true, // trim/split/cover via WebCodecs; degrades to pass-through without it
  maxAssets: MAX_MEDIA_PER_SET,
  output: { maxDimension: 1600, mime: 'image/jpeg', quality: 0.85 },
};
const SET_MEDIA_MAX_BYTES = MAX_UPLOAD_BYTES; // the one upload cap (upload-rules.ts)

/** An empty set — entries.ts emptyEntrySet, kept under the card's name for its callers. */
export function emptySet(setNumber: number): EntrySet {
  return emptyEntrySet(setNumber);
}

function inputModeFor(exercise: EntryExercise): ExerciseInputMode {
  if (exercise.exerciseKey && EXERCISE_MAP[exercise.exerciseKey]) {
    return EXERCISE_MAP[exercise.exerciseKey].inputMode;
  }
  return 'reps_weight';
}

const numOrNull = (raw: string, max: number): number | null => {
  if (raw.trim() === '') return null;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.min(n, max);
};

interface SetRowProps {
  set: EntrySet;
  inputMode: ExerciseInputMode;
  onChange: (next: EntrySet) => void;
  onDelete: () => void;
  /** The screen's one upload queue (workout capture round, Oct 8 2026). */
  uploads: SetMediaUploads;
  /** The clip's PLACE in the stash record, with the set number (PR 4); the stable id first since 260. */
  exerciseName: string;
  exerciseClientId: string;
  /** What the set's key shows (set-types.ts `setKeyLabels`): its number, "R2" for a round, or W / D / F. */
  label: string;
  /** Task C1: the same set of the last session, when there is one. */
  last: LastSet | null;
  /** Task D: a lift in a live workout — rated, and suggested for. */
  rated: boolean;
  /** The "Reps left" strip is open under this set. */
  stripOpen: boolean;
  onStrip: (open: boolean) => void;
  /** A calibration's first set cannot be rated 5+; its second has its weight locked. */
  calibrationSet?: 1 | 2;
  /** "Over 12 reps, no suggestion" is said only when suggestions are on. */
  suggesting: boolean;
}


function SetRow({ set, inputMode, onChange, onDelete, uploads, exerciseName, exerciseClientId, label, last, rated, stripOpen, onStrip, calibrationSet, suggesting }: SetRowProps) {
  const { showError } = useToast();
  // The well's unit: the set's own once it has one; a new set starts in the athlete's lifting unit (340), lbs when
  // they have not chosen. The corner key still switches one set (a gym with the other plates).
  const { unit: chosenUnit } = useLiftUnit();
  const wellUnit: 'lbs' | 'kg' = set.weightUnit ?? storedUnitOf(chosenUnit ?? 'lb');
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // Capture popover (Take photo / Record video / Library) off the camera
  // button — the per-set row has no room for three visible buttons.
  const [mediaMenuOpen, setMediaMenuOpen] = useState(false);
  const mediaMenuRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(mediaMenuRef, mediaMenuOpen, () => setMediaMenuOpen(false));
  // Latest set for the ASYNC media upload only — it completes after
  // re-renders, and patching from a stale closure would revert concurrent
  // edits. Written in an effect, never during render.
  //
  // Synchronous event handlers do NOT need this: React recreates them each
  // render, so `set` is current by definition at event time. Reading the ref
  // from them was both unnecessary and what react-hooks/refs flagged.
  const setRef = useRef(set);
  useEffect(() => {
    setRef.current = set;
  }, [set]);
  const patch = (partial: Partial<EntrySet>) => onChange({ ...set, ...partial });
  const done = set.completedAt !== null;
  // Task D: the well is gold while it still holds the weight the app put there.
  const suggested = !done && typeof set.suggestedWeight === 'number' && set.weight === set.suggestedWeight;
  const missed = set.missedReps ?? 0;
  const canRate = rated && done && set.setType !== 'warmup' && missed === 0 && (set.weight ?? 0) > 0;
  // Last time, said in the unit of the well beside it.
  const lastText = done ? null : lastLabel(last, liftUnitOfStored(wellUnit));
  // The left notes: before the tick, last time and the suggestion; after it, the personal best.
  const leftNotes: Array<{ key: string; text: string; tone?: 'gold' }> = [];
  if (done && set.isPb) leftNotes.push({ key: 'pb', text: 'PB', tone: 'gold' });
  if (lastText) leftNotes.push({ key: 'last', text: lastText });
  if (suggested && set.suggestionReason) leftNotes.push({ key: 'suggested', text: `Suggested · ${set.suggestionReason.split(', ').slice(1).join(', ') || 'hold'}`, tone: 'gold' });
  if (suggesting && rated && done && (set.reps ?? 0) > MAX_SUGGESTION_REPS) leftNotes.push({ key: 'over12', text: OVER_12_NOTE });
  const restText = done && typeof set.restSeconds === 'number' && set.restSeconds > 0 ? `Rest ${formatElapsed(set.restSeconds)}` : null;

  // Per-set media (workout capture round, Oct 8 2026): a camera capture or a
  // library video ATTACHES AT ONCE as a tile — `pending:<localId>` in the
  // set, bytes in IndexedDB, the upload queued in the background by the
  // screen's hook (`planPickAttach` is the one rule; a library photo and a
  // HEIC still open the editor first). Nothing heavy runs between the
  // camera's hand-back and the tile, so the page iOS may throw away while
  // the camera is up has nothing of ours to lose: the set carries the entry
  // and the hook resumes the upload. The editor is the tile's pencil.
  // Pick-time validation mirrors the server allowlist. Orphaned files from
  // discarded workouts are handled by the admin storage sweep.
  const [editorAssets, setEditorAssets] = useState<MediaAsset[] | null>(null);
  // The editor is replacing THIS tile (the pencil) rather than appending.
  const [replacing, setReplacing] = useState<number | null>(null);
  // … and when that tile is still pending, the localId whose queued bytes
  // the edit replaces (no upload here — the hook re-queues).
  const [replacingPendingId, setReplacingPendingId] = useState<string | null>(null);
  // The upload's local preview per stored URL — the tile shows it the
  // instant a photo is attached (the stored URL is a private-bucket path
  // the browser cannot show on its own). Revoked when the tile goes.
  const [previews, setPreviews] = useState<Record<string, string>>({});
  const previewsRef = useRef(previews);
  useEffect(() => {
    previewsRef.current = previews;
  }, [previews]);
  useEffect(() => {
    return () => {
      Object.values(previewsRef.current).forEach(u => URL.revokeObjectURL(u));
    };
  }, []);

  const handleFiles = (files: FileList | null, source: 'camera' | 'library') => {
    if (!files || files.length === 0) return;
    const { accepted, rejected } = validateFiles(Array.from(files), {
      maxBytes: SET_MEDIA_MAX_BYTES,
      allowVideo: true,
      maxCount: MAX_MEDIA_PER_SET,
      existingCount: set.media.length,
    });
    if (rejected.length > 0) {
      showError('File not added', rejected[0].message);
    }
    const plan = planPickAttach(accepted, source);
    if (plan.attach.length > 0) {
      const entries = uploads.register(plan.attach, { exerciseClientId, exerciseName, setNumber: set.setNumber });
      onChange({ ...set, media: [...set.media, ...entries].slice(0, MAX_MEDIA_PER_SET) });
    }
    if (plan.editor.length > 0) {
      setEditorAssets(
        plan.editor.map(file => ({
          id: `${Date.now()}-${Math.random()}`,
          file,
          kind: file.type.startsWith('video/') ? 'video' as const : 'image' as const,
        }))
      );
    }
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleEditorDone = async (results: EditedMedia[]) => {
    const replaceAt = replacing;
    const pendingId = replacingPendingId;
    setEditorAssets(null);
    setReplacing(null);
    setReplacingPendingId(null);
    // A pending tile's edit: the hook swaps the queued bytes; no upload here.
    if (pendingId !== null) {
      const first = results[0];
      if (first) uploads.replaceWithEdited(pendingId, first.file, first.previewUrl);
      return;
    }
    setUploading(true);
    const added: SetMedia[] = [];
    const freshPreviews: Record<string, string> = {};
    try {
      for (const result of results) {
        const uploaded = await uploadPostMedia(result.file);
        added.push({ url: uploaded.url, type: uploaded.type });
        // Kept, not revoked: the tile shows it until the row is re-read.
        freshPreviews[uploaded.url] = result.previewUrl;
      }
    } catch (err) {
      showError('Upload failed', err instanceof Error ? err.message : 'Could not upload media');
    } finally {
      // One onChange with everything that succeeded (partial success kept)
      // The one genuinely async patch: read the LATEST set, not this closure's.
      if (added.length > 0) {
        setPreviews(prev => ({ ...prev, ...freshPreviews }));
        const current = setRef.current.media;
        const media =
          replaceAt !== null && replaceAt < current.length
            ? [...current.slice(0, replaceAt), added[0], ...current.slice(replaceAt + 1), ...added.slice(1)]
            : [...current, ...added];
        onChange({ ...setRef.current, media: media.slice(0, MAX_MEDIA_PER_SET) });
      }
      setUploading(false);
    }
  };

  // The pencil (Oct 4 2026): a stored photo or clip re-opens in the shared
  // editor — fetched through the proxy path the GET handed us (the viewer's
  // cookie goes with it) — and the edit REPLACES the tile.
  const reEditMedia = async (index: number) => {
    const item = set.media[index];
    if (!item) return;
    // A pending or failed tile: the bytes are in memory — open on them.
    const localId = pendingIdOf(item.url);
    if (localId) {
      const file = uploads.fileFor(item.url);
      if (!file) {
        showError('Still uploading', 'This clip is being recovered — try again in a moment.');
        return;
      }
      setReplacing(index);
      setReplacingPendingId(localId);
      setEditorAssets([{ id: `pending-${localId}`, file, kind: item.type }]);
      return;
    }
    setUploading(true);
    try {
      const file = await fetchStoredMediaFile(previews[item.url] ?? item.url, item.type);
      setReplacing(index);
      setEditorAssets([{ id: `re-edit-${index}-${item.url}`, file, kind: item.type }]);
    } catch (err) {
      showError('Could not open the media', err instanceof Error ? err.message : 'Please try again.');
    } finally {
      setUploading(false);
    }
  };

  const removeMedia = (index: number) => {
    const gone = set.media[index];
    if (gone && pendingIdOf(gone.url)) uploads.forget(gone.url);
    if (gone && previews[gone.url]) {
      URL.revokeObjectURL(previews[gone.url]);
      setPreviews(prev => {
        const next = { ...prev };
        delete next[gone.url];
        return next;
      });
    }
    patch({ media: set.media.filter((_, i) => i !== index) });
  };

  const durationMin = set.durationSeconds !== null ? Math.floor(set.durationSeconds / 60) : null;
  const durationSec = set.durationSeconds !== null ? set.durationSeconds % 60 : null;
  const setDuration = (min: number | null, sec: number | null) => {
    if (min === null && sec === null) {
      patch({ durationSeconds: null });
      return;
    }
    patch({ durationSeconds: (min ?? 0) * 60 + (sec ?? 0) });
  };

  const numberInput = (
    value: number | null,
    onValue: (v: number | null) => void,
    placeholder: string,
    max: number,
    width = 'w-16',
    /** The well's corner label; `null` when the caller draws its own (the weight's unit key, the shared min:sec). */
    corner: string | null = placeholder
  ) => (
    <span className={`${corner === null ? 'flex-1 min-w-0' : `ea-gym-well rounded-[10px] ${width}`} relative flex h-11 items-center`}>
      <input
        type="number"
        inputMode="decimal"
        min={0}
        max={max}
        value={value ?? ''}
        onChange={e => onValue(numOrNull(e.target.value, max))}
        className="ea-mech-slot-input ea-mech-readout h-full w-full min-w-0 px-1 text-center text-[17px]"
        aria-label={placeholder}
      />
      {corner !== null && <span className="ea-mech-micro ea-gym-corner pointer-events-none absolute bottom-0 right-1.5" aria-hidden="true">{corner}</span>}
    </span>
  );

  return (
    <div className="py-1.5">
    {/* items-start + h-11 anchors: if inputs ever wrap (duration/distance
        modes on narrow phones), extra lines stack cleanly under the first
        line instead of floating vertically centered beside the action
        buttons ("weight input off to the bottom" bug). reps/weight are
        FLEXIBLE (min/max range, not fixed) so the common reps_weight mode
        always fits one line even at 360px, where page+card padding leaves
        only ~300px for the whole row. */}
    <div className="flex items-start gap-1.5">
      {/* C2: the set's number is a key, 28 × 44. A tap cycles normal → W → D → F; the athlete's choice sticks. */}
      <button
        type="button"
        onClick={() => onChange(cycleSetType(set))}
        className="ea-gym-typekey ea-mech-readout flex h-11 w-7 shrink-0 items-center justify-center rounded-[8px] text-sm"
        data-set-type={set.setType ?? 'normal'}
        data-set-key={label}
        aria-label={`Set ${label}: ${set.setType ? SET_TYPE_NAME[set.setType] : 'normal set'}. Tap to change the type`}
      >
        {label}
      </button>

      <div className="flex items-center gap-1.5 flex-wrap flex-1 min-w-0">
        {(inputMode === 'reps_weight' || inputMode === 'reps_only') &&
          numberInput(set.reps, v => patch({ reps: v }), 'reps', 1000, 'flex-1 min-w-[2.75rem] max-w-[4.5rem]')}

        {inputMode === 'reps_weight' && (
          /* The weight's well: the number, and its unit as the corner label — a key the full height of the well (lbs ↔ kg).
             The key lies OVER the well's right edge (Dec 10 2026): the number has the whole width, so "102.5" — an
             everyday kg weight — is not cut at 375 px, where the well is 76 px wide. */
          <span
            className="ea-gym-well relative flex h-11 flex-1 min-w-[4.5rem] max-w-[6.5rem] items-stretch rounded-[10px]"
            data-set-suggested={suggested ? set.suggestedWeight : undefined}
            data-set-weight-locked={calibrationSet === 2 ? '' : undefined}
          >
            {numberInput(set.weight, v => { if (calibrationSet !== 2) patch({ weight: v, weightUnit: wellUnit }); }, 'wt', 5000, '', null)}
            <button
              type="button"
              onClick={() => patch({ weightUnit: wellUnit === 'kg' ? 'lbs' : 'kg' })}
              className="ea-mech-micro ea-gym-corner absolute inset-y-0 right-0 flex min-w-[30px] items-end justify-end rounded-r-[10px] pr-1.5"
              aria-label="Toggle weight unit"
            >
              {wellUnit}
            </button>
          </span>
        )}

        {(inputMode === 'duration' || inputMode === 'distance_duration') && (
          <span className="ea-gym-well relative flex h-11 w-[7.5rem] items-center rounded-[10px] px-1">
            {numberInput(durationMin, v => setDuration(v, durationSec), 'min', 1440, '', null)}
            <span className="ea-mech-readout text-[17px]" aria-hidden="true">:</span>
            {numberInput(durationSec, v => setDuration(durationMin, v === null ? null : Math.min(v, 59)), 'sec', 59, '', null)}
            <span className="ea-mech-micro ea-gym-corner pointer-events-none absolute bottom-0 right-1.5" aria-hidden="true">min:sec</span>
          </span>
        )}

        {inputMode === 'distance_duration' && (
          <>
            {numberInput(set.distance, v => patch({ distance: v, distanceUnit: set.distanceUnit ?? 'mi' }), 'dist', 1000000, 'w-16')}
            <select
              value={set.distanceUnit ?? 'mi'}
              onChange={e => patch({ distanceUnit: e.target.value as EntrySet['distanceUnit'] })}
              className="ea-gym-key px-1 py-2 min-h-[44px] rounded-[10px] text-base"
              aria-label="Distance unit"
            >
              <option value="mi">mi</option>
              <option value="km">km</option>
              <option value="m">m</option>
              <option value="yd">yd</option>
            </select>
          </>
        )}
      </div>

      {/* Attach photo/video to this set. Capture-everywhere round: the
          per-set row has no room to grow, so the camera button opens a
          3-option popover (recording a lift is the app's strongest
          capture case). */}
      <CaptureInputs onFiles={files => handleFiles(files, 'camera')} allowVideo>
        {({ openPhoto, openVideo }) => (
          <div className="relative shrink-0" ref={mediaMenuRef}>
            <button
              type="button"
              onClick={() => {
                setMediaMenuOpen(open => !open);
                warmEditorChunk();
              }}
              disabled={uploading || set.media.length >= MAX_MEDIA_PER_SET}
              className={`ea-gym-key w-11 h-11 shrink-0 rounded-full flex items-center justify-center ${set.media.length > 0 ? 'ea-mech-icon' : ''}`}
              data-set-has-media={set.media.length > 0 ? '' : undefined}
              aria-label="Attach photo or video to this set"
              aria-expanded={mediaMenuOpen}
            >
              {uploading ? (
                <span className="animate-spin rounded-full h-4 w-4 border-b-2 border-violet-500" aria-hidden="true" />
              ) : (
                <Camera className="w-4 h-4" />
              )}
            </button>
            {mediaMenuOpen && (
              <div className="absolute right-0 bottom-12 z-20 w-48 rounded-lg border border-border bg-surface-raised shadow-lg py-1">
                <button
                  type="button"
                  onClick={() => {
                    setMediaMenuOpen(false);
                    openPhoto();
                  }}
                  className="w-full px-3 min-h-[40px] text-left text-sm text-secondary hover:bg-surface-sunken flex items-center gap-2"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" /> Take photo
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMediaMenuOpen(false);
                    openVideo?.();
                  }}
                  className="w-full px-3 min-h-[40px] text-left text-sm text-secondary hover:bg-surface-sunken flex items-center gap-2"
                >
                  <Video className="w-4 h-4" aria-hidden="true" /> Record video
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMediaMenuOpen(false);
                    fileInputRef.current?.click();
                  }}
                  className="w-full px-3 min-h-[40px] text-left text-sm text-secondary hover:bg-surface-sunken flex items-center gap-2"
                >
                  <Upload className="w-4 h-4" aria-hidden="true" /> Choose from library
                </button>
              </div>
            )}
          </div>
        )}
      </CaptureInputs>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={e => handleFiles(e.target.files, 'library')}
      />

      {/* Complete toggle — stamps completedAt (drives the rest indicator) */}
      <button
        type="button"
        onClick={() => patch({ completedAt: done ? null : new Date().toISOString() })}
        className="ea-gym-key ea-gym-tick w-11 h-11 shrink-0 rounded-full flex items-center justify-center"
        data-set-done={done ? '' : undefined}
        aria-label={done ? 'Mark set incomplete' : 'Mark set complete'}
      >
        <Check className="w-5 h-5" />
      </button>

      <button
        type="button"
        onClick={onDelete}
        className="w-6 h-11 shrink-0 flex items-center justify-center"
        style={{ color: 'var(--mech-chevron)' }}
        aria-label="Delete set"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
    {/* The rest this set took (the redesign, Dec 8 2026): shown on the live screen only — never on a post. */}
    {(leftNotes.length > 0 || restText || (rated && done && (missed > 0 || typeof set.rir === 'number' || canRate))) && (
      <div className="ml-[34px] mr-8 mt-0.5 flex min-h-[16px] items-center justify-between gap-2" data-set-notes="">
        <span className="flex min-w-0 flex-wrap items-center gap-x-2">
          {leftNotes.map(note => (
            <span key={note.key} className="ea-mech-micro inline-flex items-center gap-1" style={note.tone === 'gold' ? { color: 'var(--mech-gold-text)' } : undefined} data-set-note={note.key}>
              {note.key === 'pb' && <span className="ea-gym-lamp" data-tone="gold" aria-hidden="true" />}
              {note.text}
            </span>
          ))}
        </span>
        <span className="ea-mech-micro flex shrink-0 items-center gap-1 text-right">
          {/* Task D: the rating (a tap reopens the strip), or the missed reps (never rated). */}
          {rated && done && missed > 0 && <span data-set-missed={missed}>{missedNote(missed)}</span>}
          {canRate && (
            <button type="button" onClick={() => onStrip(!stripOpen)} className="ea-mech-micro -my-3 inline-flex min-h-[44px] items-center underline-offset-2" style={typeof set.rir === 'number' ? undefined : { textDecoration: 'underline' }} aria-expanded={stripOpen} data-set-rir={typeof set.rir === 'number' ? set.rir : ''}>
              {typeof set.rir === 'number' ? ratedNote(set.rir) : 'Reps left?'}
            </button>
          )}
          {restText && (rated && done && (missed > 0 || canRate)) && <span aria-hidden="true">·</span>}
          {restText && <span data-set-rest={set.restSeconds ?? undefined}>{restText}</span>}
        </span>
      </div>
    )}
    {/* Task D: "Reps left" — six keys under the set; one tap saves and closes. Skipping is allowed. */}
    {canRate && stripOpen && (
      <div className="ea-gym-well ml-[34px] mr-8 mt-1 rounded-[12px] p-2" role="group" aria-label="Reps left" data-set-rir-strip="">
        <p className="ea-mech-micro mb-1.5">Reps left{calibrationSet === 1 ? ' · 0 to 4 to calibrate' : ''}</p>
        <div className="flex gap-1.5">
          {RIR_KEYS.map(k => (
            <button
              key={k}
              type="button"
              disabled={calibrationSet === 1 && k === 5}
              aria-pressed={set.rir === k}
              onClick={() => {
                patch({ rir: k });
                onStrip(false);
              }}
              className="ea-gym-seg ea-gym-key ea-mech-readout h-11 min-w-0 flex-1 rounded-[10px] text-sm disabled:opacity-40"
              data-set-rir-key={k}
            >
              {rirLabel(k)}
            </button>
          ))}
        </div>
        {calibrationSet === 1 && <p className="mt-1.5 text-xs" style={{ color: 'var(--mech-label)' }}>5+ is too far from failure to calibrate. Use a heavier set.</p>}
      </div>
    )}

    {/* Media thumbnails for this set */}
    {set.media.length > 0 && (
      <div className="flex items-center gap-2 mt-1.5 ml-8 flex-wrap">
        {set.media.map((media, index) => {
          const status = uploads.statusFor(media.url);
          const state = status ?? 'stored';
          return (
          <div
            key={`${media.url}-${index}`}
            data-set-media-tile=""
            data-set-media-state={state}
            className="relative w-12 h-12 rounded-lg overflow-hidden bg-surface-sunken group"
          >
            <SetMediaThumb url={media.url} type={media.type} thumbnailUrl={media.thumbnailUrl} blurHash={media.blurHash} preview={previews[media.url] ?? uploads.previewFor(media.url)} />
            {state === 'pending' && (
              <span
                className="absolute inset-0 flex items-center justify-center bg-black/30 pointer-events-none"
                role="status"
                aria-label="Uploading"
              >
                <span className="animate-spin rounded-full h-4 w-4 border-2 border-white/40 border-t-white" aria-hidden="true" />
              </span>
            )}
            {state === 'failed' && (
              <button
                type="button"
                onClick={() => {
                  const localId = pendingIdOf(media.url);
                  if (localId) uploads.retry(localId);
                }}
                className="absolute inset-0 flex items-center justify-center bg-red-900/60 text-white"
                aria-label="Retry upload"
              >
                <RotateCw className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
            {state !== 'failed' && (
              <button
                type="button"
                onClick={() => reEditMedia(index)}
                disabled={uploading}
                className="absolute bottom-0 left-0 w-5 h-5 bg-black/60 text-white rounded-tr-lg flex items-center justify-center hover:bg-violet-600 transition-colors disabled:opacity-50"
                aria-label="Edit media"
              >
                <Pencil className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => removeMedia(index)}
              className="absolute top-0 right-0 w-5 h-5 bg-black/60 text-white rounded-bl-lg flex items-center justify-center hover:bg-red-600 transition-colors"
              aria-label="Remove media"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
          );
        })}
      </div>
    )}
    {editorAssets && (
      <MediaEditor
        assets={editorAssets}
        config={SET_MEDIA_EDITOR_CONFIG}
        onDone={handleEditorDone}
        onCancel={() => {
          setEditorAssets(null);
          setReplacing(null);
          setReplacingPendingId(null);
        }}
      />
    )}
    </div>
  );
}

interface ExerciseCardProps {
  exercise: EntryExercise;
  onChange: (next: EntryExercise) => void;
  onDelete: () => void;
  uploads: SetMediaUploads;
  /** A member of a superset / circuit (PR 3): rows are rounds, a deleted row
   *  is a round across the group, "Add set" is the group's Add round. */
  grouped?: {
    onDeleteRound: (roundIndex: number) => void;
    onRemoveFromGroup: () => void;
    /** Rounds as a swipe (Oct 13 2026): render ONLY this round's row (0-based) — one slide of the group's track. */
    onlyRound?: number;
  };
}

export default function ExerciseCard({ exercise, onChange, onDelete, uploads, grouped }: ExerciseCardProps) {
  const inputMode = inputModeFor(exercise);
  const showNotes = exercise.notes !== null;
  // Rename in place (260): the name is one field of the exercise; the sets,
  // notes, media and group stay — `onChange({ ...exercise, name })`.
  // The field opens holding the current name with the cursor at its end, ONCE
  // (Oct 17 2026: an effect keyed on the draft re-selected the whole text after
  // every keystroke, so each letter replaced the last).
  const [renaming, setRenaming] = useState<string | null>(null);
  const [pickingMuscles, setPickingMuscles] = useState(false);
  const commitRename = () => {
    const next = (renaming ?? '').trim().slice(0, 80);
    setRenaming(null);
    if (next && next !== exercise.name) onChange({ ...exercise, name: next });
  };

  // Tasks C and D: what the live screen knows about this exercise.
  const liveCtx = useWorkoutLive();
  const lift = isLiftExercise(exercise);
  const rated = liveCtx.live && lift;
  const labels = setKeyLabels(exercise.sets, !!grouped);
  const lasts = lastForSets(liveCtx.live ? liveCtx.last[exerciseIdOf(exercise)] : undefined, exercise.sets);
  const range = rangeOfExercise(exercise);
  const targetReps = exercise.sets.find(s => s.setType !== 'warmup' && typeof s.targetReps === 'number')?.targetReps ?? null;
  const calibration = liveCtx.calibration?.clientId === exercise.clientId ? liveCtx.calibration : null;
  // The "Reps left" strip opens under the set that was just ticked, and closes when it is rated or another set is ticked.
  const [strip, setStrip] = useState<number | null>(null);

  const updateSet = (index: number, next: EntrySet) => {
    const before = exercise.sets[index];
    if (rated && next.completedAt && !before?.completedAt) setStrip(index);
    else if (!next.completedAt && before?.completedAt && strip === index) setStrip(null);
    const sets = exercise.sets.map((s, i) => (i === index ? next : s));
    onChange({ ...exercise, sets });
  };

  const deleteSet = (index: number) => {
    if (grouped) {
      grouped.onDeleteRound(index);
      return;
    }
    const sets = exercise.sets
      .filter((_, i) => i !== index)
      .map((s, i) => ({ ...s, setNumber: i + 1 }));
    onChange({ ...exercise, sets });
  };

  const addSet = () => {
    if (exercise.sets.length >= MAX_SETS_PER_EXERCISE) return;
    const previous = exercise.sets[exercise.sets.length - 1];
    // Clone copies reps/weight (the common case) but never media — a new
    // set's clip is its own
    const clone: EntrySet = previous
      ? { ...copyOfSet(previous), setNumber: exercise.sets.length + 1, completedAt: null, media: [], restSeconds: null }
      : emptySet(1);
    onChange({ ...exercise, sets: [...exercise.sets, clone] });
  };

  const doneCount = exercise.sets.filter(s => s.completedAt).length;

  return (
    <div className="ea-gym-panel rounded-2xl p-3 sm:p-4">
      <div className="flex items-center gap-2 mb-2" data-exercise-card={exercise.clientId}>
        {renaming !== null ? (
          <input
            type="text"
            autoFocus
            onFocus={e => placeCaretAtEnd(e.currentTarget)}
            value={renaming}
            onChange={e => setRenaming(e.target.value.slice(0, 80))}
            onBlur={commitRename}
            onKeyDown={e => {
              if (e.key === 'Enter') { e.preventDefault(); commitRename(); }
              if (e.key === 'Escape') { e.preventDefault(); setRenaming(null); }
            }}
            aria-label="Exercise name"
            data-exercise-rename-input=""
            className="ea-gym-well flex-1 min-w-0 h-11 px-3 rounded-[10px] text-[17px] font-semibold"
          />
        ) : (
          <ExerciseName as="h3" name={exercise.name} className="text-[17px] font-semibold flex-1" />
        )}
        {/* Ticked sets of all sets (the redesign): beside the name, never inside it. */}
        {exercise.sets.length > 0 && (
          <span className="ea-mech-readout shrink-0 text-xs font-medium" style={{ color: 'var(--mech-label)' }} aria-label={`${doneCount} of ${exercise.sets.length} sets done`} data-exercise-done-count={`${doneCount}/${exercise.sets.length}`}>
            {doneCount} / {exercise.sets.length}
          </span>
        )}
        <button
          type="button"
          onClick={() => onChange({ ...exercise, notes: showNotes ? null : '' })}
          className={`w-11 h-11 shrink-0 rounded-full flex items-center justify-center ${showNotes ? 'ea-gym-key ea-mech-icon' : ''}`}
          style={showNotes ? undefined : { color: 'var(--mech-chevron)' }}
          aria-label="Toggle exercise notes"
          aria-pressed={showNotes}
          data-tone="plain"
        >
          <StickyNote className="w-4 h-4" />
        </button>
        <ActionMenu
          ariaLabel={`Options for ${exercise.name}`}
          triggerTestAttr="exercise-menu"
          triggerClassName="ea-gym-key shrink-0"
          items={[
            { key: 'rename', label: 'Rename', icon: faPen, onSelect: () => setRenaming(exercise.name), testId: 'exercise-menu-rename' },
            ...(grouped ? [{ key: 'ungroup-one', label: 'Remove from group', icon: faObjectUngroup, onSelect: grouped.onRemoveFromGroup, testId: 'exercise-menu-remove-from-group' }] : []),
            // Task D: the calibration test — a lift in a live workout, on its own (not in a superset), once per workout, never for a supervised profile.
            ...(rated && !grouped && liveCtx.startCalibration ? [{ key: 'calibrate', label: 'Calibrate', icon: faBullseye, onSelect: () => liveCtx.startCalibration?.(exercise.clientId), testId: 'exercise-menu-calibrate' }] : []),
            // Task E1: the athlete's own muscles for this exercise (strength work only — a run is not sets for the legs).
            ...(exercise.category !== 'cardio' && exercise.category !== 'mobility' ? [{ key: 'muscles', label: 'Set muscles', icon: faChildReaching, onSelect: () => setPickingMuscles(true), testId: 'exercise-menu-muscles' }] : []),
            { key: 'delete', label: 'Delete exercise', icon: faTrash, tone: 'danger', onSelect: onDelete, testId: 'exercise-menu-delete' },
          ]}
        />
      </div>

      {/* Task D: the target under a lift's name — "5 reps · 2 to 4 left". */}
      {rated && (
        <p className="ea-mech-micro -mt-1.5 mb-2" data-exercise-target="">{targetLine(targetReps, range)}</p>
      )}
      {pickingMuscles && <MusclePicker exercise={exercise} onChange={onChange} onClose={() => setPickingMuscles(false)} />}
      {calibration && (
        <div className="ea-gym-well ea-gym-ring-gold mb-2 rounded-[12px] p-3" role="status" data-calibration={calibration.stage}>
          <div className="flex items-start gap-2">
            <span className="ea-gym-lamp mt-1.5" data-tone={calibration.stage === 'done' && calibration.result?.pass ? 'good' : 'gold'} aria-hidden="true" />
            <div className="min-w-0 flex-1 text-sm">
              {calibration.stage === 'set1' && (
                <>
                  <p className="font-semibold">Calibration · set {labels[calibration.first] ?? ''}</p>
                  <p style={{ color: 'var(--mech-label)' }}>Do a normal set of 12 reps or fewer, tick it, and pick how many reps you had left (0 to 4).</p>
                </>
              )}
              {(calibration.stage === 'set2' || calibration.stage === 'saving') && (
                <>
                  <p className="font-semibold">Calibration · set {labels[calibration.second] ?? ''}: to failure</p>
                  <p style={{ color: 'var(--mech-label)' }}>Same weight. Go until you cannot do another rep, type the reps you got, and tick it.</p>
                  <p className="mt-1 font-semibold" style={{ color: 'var(--mech-gold-text)' }} data-calibration-safety="">Spotter or safety bars</p>
                </>
              )}
              {calibration.stage === 'done' && calibration.result && (
                <>
                  <p className="font-semibold" data-calibration-result={calibration.result.pass ? 'pass' : 'fail'}>{calibration.result.pass ? 'Suggestions on' : 'Keep logging, try again next session'}</p>
                  <p style={{ color: 'var(--mech-label)' }}>You guessed {calibration.result.guessed} reps and did {calibration.result.did}.</p>
                </>
              )}
              {calibration.error && <p className="mt-1" style={{ color: 'var(--mech-bad-text)' }} role="alert">{calibration.error}</p>}
            </div>
            <button type="button" onClick={liveCtx.endCalibration} className="ea-gym-key min-h-[44px] shrink-0 rounded-full px-3 text-sm font-semibold" data-calibration-close="">
              {calibration.stage === 'done' ? 'Done' : 'Cancel'}
            </button>
          </div>
        </div>
      )}

      {showNotes && (
        <input
          type="text"
          value={exercise.notes ?? ''}
          onChange={e => onChange({ ...exercise, notes: e.target.value.slice(0, 500) })}
          placeholder="Notes (tempo, cues, how it felt…)"
          className="ea-gym-well w-full mb-2 h-11 px-3 rounded-[10px] text-base"
        />
      )}

      <div>
        {exercise.sets.map((set, index) => (grouped?.onlyRound === undefined || grouped.onlyRound === index) && (
          <SetRow
            key={index}
            set={set}
            inputMode={inputMode}
            onChange={next => updateSet(index, next)}
            onDelete={() => deleteSet(index)}
            uploads={uploads}
            exerciseName={exercise.name}
            exerciseClientId={exercise.clientId}
            label={labels[index]}
            last={lasts[index]}
            rated={rated}
            stripOpen={strip === index}
            onStrip={open => setStrip(open ? index : null)}
            suggesting={liveCtx.training.suggestionsEnabled}
            {...(calibration && calibration.stage !== 'done' && (index === calibration.first || index === calibration.second) ? { calibrationSet: index === calibration.first ? 1 as const : 2 as const } : {})}
          />
        ))}
      </div>

      {!grouped && (
        <button
          type="button"
          onClick={addSet}
          disabled={exercise.sets.length >= MAX_SETS_PER_EXERCISE}
          className="ea-gym-outline mt-2 w-full flex min-h-[44px] items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold disabled:opacity-50"
          aria-label="Add set"
          data-exercise-add-set=""
        >
          <Plus className="w-3.5 h-3.5" aria-hidden="true" />
          Set
        </button>
      )}
    </div>
  );
}
