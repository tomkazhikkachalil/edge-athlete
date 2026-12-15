// The ONE reader and the ONE writer of `progress_photos` (migration 344; Training tab redesign, Task F,
// Dec 15 2026). The table is service role only and every function here takes the ATHLETE's own id: the
// routes pass the session's user, never a profile from the request. A file arrives by the direct upload
// (incoming/<owner>/…) and is moved here to progress/<profile id>/ by finalizeIncomingUpload, which also
// checks it is an image and strips its metadata.

import type { SupabaseClient } from '@supabase/supabase-js';
import { finalizeIncomingUpload } from '@/lib/media/upload-server';
import { MAX_PROGRESS_PHOTOS, PROGRESS_BUCKET, isProgressKeyOf, photoOfRow, progressKey, type ProgressPhoto } from './photos';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client is untyped across the app
type Admin = SupabaseClient<any, 'public', any>;

/** The athlete's photos, newest day first. null = the read failed. */
export async function readProgressPhotos(admin: Admin, profileId: string): Promise<ProgressPhoto[] | null> {
  const { data, error } = await admin
    .from('progress_photos')
    .select('id, taken_on')
    .eq('profile_id', profileId)
    .order('taken_on', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(MAX_PROGRESS_PHOTOS);
  if (error) {
    console.error('[progress-photos] read failed:', error.message);
    return null;
  }
  return ((data ?? []) as Array<{ id: string; taken_on: string }>).map(photoOfRow);
}

export type AddPhotoResult = { ok: true; photo: ProgressPhoto } | { ok: false; status: 400 | 403 | 404 | 409 | 413 | 500; error: string };

/** Keep an uploaded picture as a progress photo of `takenOn`. */
export async function addProgressPhoto(admin: Admin, profileId: string, incomingPath: unknown, takenOn: string): Promise<AddPhotoResult> {
  const { count, error: countError } = await admin.from('progress_photos').select('id', { count: 'exact', head: true }).eq('profile_id', profileId);
  if (countError) return { ok: false, status: 500, error: 'The photo could not be saved. Try again.' };
  if ((count ?? 0) >= MAX_PROGRESS_PHOTOS) return { ok: false, status: 409, error: `You have ${MAX_PROGRESS_PHOTOS} progress photos, the most an account keeps. Delete one to add another.` };

  const file = await finalizeIncomingUpload(admin, profileId, incomingPath, { targetKey: (id, ext) => progressKey(profileId, id, ext) });
  if (!file.ok) return { ok: false, status: file.status === 400 && file.error === 'Unknown upload' ? 403 : file.status, error: file.error };
  const discard = () => admin.storage.from(file.bucket).remove([file.path]).then(() => undefined, () => undefined);
  if (file.type !== 'image' || file.bucket !== PROGRESS_BUCKET || !isProgressKeyOf(file.path, profileId)) {
    await discard();
    return { ok: false, status: 400, error: 'A progress photo must be a picture' };
  }
  const { data, error } = await admin.from('progress_photos').insert({ profile_id: profileId, storage_path: file.path, taken_on: takenOn }).select('id, taken_on').single();
  if (error) {
    console.error('[progress-photos] insert failed:', error.message);
    await discard();
    return { ok: false, status: 500, error: 'The photo could not be saved. Try again.' };
  }
  return { ok: true, photo: photoOfRow(data as { id: string; taken_on: string }) };
}

/** The file behind one of the athlete's OWN photos; null when the photo is not theirs or does not exist. */
export async function progressPhotoPath(admin: Admin, profileId: string, photoId: string): Promise<string | null> {
  const { data } = await admin.from('progress_photos').select('storage_path').eq('id', photoId).eq('profile_id', profileId).maybeSingle();
  const path = (data as { storage_path?: string } | null)?.storage_path;
  return isProgressKeyOf(path, profileId) ? path : null;
}

/** Delete one of the athlete's own photos: the row, then its file. false = not theirs; null = the delete failed. */
export async function deleteProgressPhoto(admin: Admin, profileId: string, photoId: string): Promise<boolean | null> {
  const { data, error } = await admin.from('progress_photos').delete().eq('id', photoId).eq('profile_id', profileId).select('storage_path');
  if (error) {
    console.error('[progress-photos] delete failed:', error.message);
    return null;
  }
  const rows = (data ?? []) as Array<{ storage_path: string }>;
  if (rows.length === 0) return false;
  const paths = rows.map(r => r.storage_path).filter(p => isProgressKeyOf(p, profileId));
  // The row is gone, so nobody can reach the file; a failed remove leaves it for the weekly sweep's own report.
  if (paths.length > 0) await admin.storage.from(PROGRESS_BUCKET).remove(paths).then(() => undefined, () => undefined);
  return true;
}
