import { POSTER_GRAB_DEADLINE_MS, posterTimeFor } from './poster-plan';
import { uploadPostMedia, type UploadOptions } from './upload';

// ── One file onto a saved round (Nov 30 2026) ────────────────────────────────
// The final preview of a finished round adds media to a round that already
// exists: the file goes DIRECT to storage (`uploadPostMedia`), then one row is
// written through the round's media route, which copies it onto the round's
// post. The same steps the live card takes for a hole's photo, without a hole:
// media added here belongs to the round as a whole.
//
// A video gets its poster AFTER its bytes are up, inside a deadline; a miss is
// no poster (the server's job fills it), never a failed attach.

async function posterOf(file: File): Promise<Blob | null> {
  let timer: number | null = null;
  try {
    return await Promise.race([
      import('./poster').then(({ capturePoster }) => capturePoster(file, posterTimeFor(null))),
      new Promise<null>(resolve => { timer = window.setTimeout(() => resolve(null), POSTER_GRAB_DEADLINE_MS); }),
    ]);
  } catch {
    return null;
  } finally {
    if (timer !== null) window.clearTimeout(timer);
  }
}

/** Uploads the file and attaches it to the round. Throws with a reason a person can read. */
export async function attachRoundMedia(groupPostId: string, file: File, options: Pick<UploadOptions, 'onProgress'> = {}): Promise<void> {
  const uploaded = await uploadPostMedia(file, undefined, options);
  let thumbnailUrl: string | undefined;
  if (uploaded.type === 'video') {
    const poster = await posterOf(file);
    if (poster) {
      try {
        thumbnailUrl = (await uploadPostMedia(new File([poster], 'poster.jpg', { type: 'image/jpeg' }))).url;
      } catch {
        /* no poster: the server's job fills it */
      }
    }
  }
  const res = await fetch(`/api/group-posts/${groupPostId}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ media_url: uploaded.url, media_type: uploaded.type, thumbnail_url: thumbnailUrl }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(typeof body.error === 'string' ? body.error : 'Could not attach it to the round');
  }
}
