// ── The Overview's latest clips (Training tab redesign, Task A, Dec 14 2026) ──
// Pure, zero-import. A clip is a photo or a video an athlete attached to a SET
// (workout_sets.media, at most four a set). The Overview shows the newest
// three; each opens the workout it was recorded in. Nothing is stored: the
// rows are read newest workout first and this file picks from them.

export interface ClipMedia {
  url?: string | null;
  type?: string | null;
  thumbnailUrl?: string | null;
  blurHash?: string | null;
}

/** One workout as the reader hands it over: its exercises in order, each set's media. */
export interface ClipSession {
  id: string;
  startedAt: string;
  exercises: ReadonlyArray<{ name: string; position: number; sets: ReadonlyArray<{ setNumber: number; media: readonly ClipMedia[] | null | undefined }> }>;
}

export interface TrainingClip {
  sessionId: string;
  startedAt: string;
  /** The exercise the set belongs to ("Squat"): the tile's name. */
  exercise: string;
  url: string;
  type: 'image' | 'video';
  thumbnailUrl: string | null;
  blurHash: string | null;
}

/** How many the Overview shows. */
export const LATEST_CLIPS = 3;

/**
 * The newest `n` clips: newest workout first; inside one workout the order it
 * was done in (exercise by position, set by number, a set's media as attached).
 * A media entry with no address, or of a kind that is neither a photo nor a
 * video, is not a clip.
 */
export function latestClips(sessions: readonly ClipSession[], n: number = LATEST_CLIPS): TrainingClip[] {
  const out: TrainingClip[] = [];
  const ordered = [...sessions].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
  for (const session of ordered) {
    const exercises = [...session.exercises].sort((a, b) => a.position - b.position);
    for (const exercise of exercises) {
      const sets = [...exercise.sets].sort((a, b) => a.setNumber - b.setNumber);
      for (const set of sets) {
        for (const m of set.media ?? []) {
          if (out.length >= n) return out;
          if (!m || typeof m.url !== 'string' || m.url.length === 0) continue;
          if (m.type !== 'image' && m.type !== 'video') continue;
          out.push({
            sessionId: session.id,
            startedAt: session.startedAt,
            exercise: exercise.name,
            url: m.url,
            type: m.type,
            thumbnailUrl: typeof m.thumbnailUrl === 'string' && m.thumbnailUrl ? m.thumbnailUrl : null,
            blurHash: typeof m.blurHash === 'string' && m.blurHash ? m.blurHash : null,
          });
        }
      }
    }
  }
  return out.slice(0, Math.max(0, n));
}

/** One exercise row of one workout, as the lift-clip reader hands it over. */
export interface LiftClipRow {
  sessionId: string;
  startedAt: string;
  /** The exercise's identity (exercise-identity.ts) and its name as logged. */
  ref: string;
  name: string;
  sets: ReadonlyArray<{ setNumber: number; media: readonly ClipMedia[] | null | undefined }>;
}

/** A lift's clip in one workout: `TrainingClip` plus the lift's identity. */
export interface LiftClip extends TrainingClip {
  ref: string;
}

/**
 * Task B (Dec 15 2026): ONE clip per lift per workout — the first attached, in
 * set order — newest workout first. "Then and now" takes a lift's first and
 * latest; a Records card takes the clip of the workout its best was set in.
 */
export function liftClips(rows: readonly LiftClipRow[]): LiftClip[] {
  const out = new Map<string, LiftClip>();
  for (const row of rows) {
    const key = `${row.sessionId}:${row.ref}`;
    if (out.has(key)) continue;
    const [first] = latestClips([{ id: row.sessionId, startedAt: row.startedAt, exercises: [{ name: row.name, position: 0, sets: row.sets }] }], 1);
    if (first) out.set(key, { ...first, ref: row.ref });
  }
  return [...out.values()].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}
