// Progress photos (Training tab redesign, Task F, Dec 15 2026; table `progress_photos`, migration 344).
// PURE: no imports. The reader and writer are photos-server.ts; rules pinned by
// src/lib/__tests__/training-photos.test.ts.
//
// A progress photo is a picture of the athlete's body: the athlete's alone. Not a guardian, not a view-only
// seat, not a moderator, never a visitor; off for a supervised child profile. The file lives in the private
// `uploads` bucket under progress/<profile id>/ and is served only by the photo's own route.

/** The private bucket's folder. The weekly sweep protects it (storage-sweep.ts PROTECTED_PREFIXES). */
export const PROGRESS_PREFIX = 'progress/';
export const PROGRESS_BUCKET = 'uploads';
/** The most photos an account keeps. */
export const MAX_PROGRESS_PHOTOS = 200;

export const SUPERVISED_PHOTOS_MESSAGE = 'Progress photos are off for a supervised profile.';

/** Where a photo's file is kept: progress/<profile id>/<upload id>.<ext>. */
export function progressKey(profileId: string, uploadId: string, ext: string): string {
  return `${PROGRESS_PREFIX}${profileId}/${uploadId}.${ext}`;
}

/** A stored path is this profile's progress photo and nothing else (no "..", no other folder). */
export function isProgressKeyOf(path: unknown, profileId: string): path is string {
  return typeof path === 'string' && new RegExp(`^progress/${profileId}/[0-9a-zA-Z-]{1,80}\\.(jpg|png|gif|webp)$`).test(path);
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The day a photo is of: a real day, today or earlier (`today` is the latest day anywhere on Earth the caller allows). */
export function validateTakenOn(raw: unknown, today: string): string | null {
  if (typeof raw !== 'string' || !DAY.test(raw)) return null;
  const at = Date.parse(`${raw}T00:00:00Z`);
  if (Number.isNaN(at) || new Date(at).toISOString().slice(0, 10) !== raw) return null;
  if (raw > today || raw < '1900-01-01') return null;
  return raw;
}

export interface ProgressPhoto {
  id: string;
  /** YYYY-MM-DD. */
  takenOn: string;
  /** The photo's own route: it answers the athlete alone. Never a storage address. */
  url: string;
}

/** The one address a photo is read from. */
export function progressPhotoUrl(id: string): string {
  return `/api/training/photos/${id}/file`;
}

export function photoOfRow(row: { id: string; taken_on: string }): ProgressPhoto {
  return { id: row.id, takenOn: row.taken_on.slice(0, 10), url: progressPhotoUrl(row.id) };
}

/** "Dec 15, 2026" from a YYYY-MM-DD, read as that calendar day wherever the reader is. */
export function photoDayLabel(takenOn: string): string {
  const [y, m, d] = takenOn.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
