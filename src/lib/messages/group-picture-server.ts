// ── A group chat's picture: the file (Tom, Dec 18 2026) ──
// The profile-avatar recipe for a GROUP: the small derived render the browser
// made (never the camera original), 5 MB at most, the shared image allowlist
// (no SVG), the bytes checked to BE that image and stripped of location, the
// public `avatars` bucket. `conversations.avatar_url` holds the public URL —
// the storage sweep already treats that column as a reference
// (storage-sweep.ts), so a group's picture is never swept while it is set.
//
// Who may: the group's admins (the name's rule). The route checks that; this
// file only stores and removes.

import type { SupabaseClient } from '@supabase/supabase-js';
import { prepareImage } from '@/lib/media/image-meta';

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the admin client's schema-agnostic alias (authz.ts)
type Admin = SupabaseClient<any, 'public', any>;

export const GROUP_PICTURE_BUCKET = 'avatars';
export const GROUP_PICTURE_PREFIX = 'avatars/group-';
export const GROUP_PICTURE_MAX_BYTES = 5 * 1024 * 1024;

const EXTENSIONS: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

/** The storage path of a picture THIS file stored, or null for any other address (never removed). */
export function groupPicturePath(url: string | null | undefined): string | null {
  if (!url) return null;
  const marker = `/storage/v1/object/public/${GROUP_PICTURE_BUCKET}/`;
  const at = url.indexOf(marker);
  if (at === -1) return null;
  const path = url.slice(at + marker.length).split('?')[0];
  return path.startsWith(GROUP_PICTURE_PREFIX) && !path.includes('..') ? path : null;
}

export type StoredGroupPicture = { ok: true; url: string; path: string } | { ok: false; status: number; error: string };

/** Stores the file and answers with its public URL. The caller writes the row and, on failure, calls `removeGroupPictureFile`. */
export async function storeGroupPictureFile(admin: Admin, conversationId: string, file: File, now: number): Promise<StoredGroupPicture> {
  const ext = EXTENSIONS[file.type];
  if (!ext) return { ok: false, status: 400, error: 'File must be a JPEG, PNG, WebP, or GIF image' };
  if (file.size > GROUP_PICTURE_MAX_BYTES) return { ok: false, status: 400, error: 'File size must be less than 5MB' };
  const prepared = prepareImage(new Uint8Array(await file.arrayBuffer()), file.type);
  if (!prepared.ok) return { ok: false, status: 400, error: prepared.error };
  const path = `${GROUP_PICTURE_PREFIX}${conversationId}-${now}.${ext}`;
  const { error } = await admin.storage.from(GROUP_PICTURE_BUCKET).upload(path, prepared.bytes, { contentType: file.type, upsert: false });
  if (error) return { ok: false, status: 500, error: 'Picture upload failed' };
  const { data } = admin.storage.from(GROUP_PICTURE_BUCKET).getPublicUrl(path);
  if (!data?.publicUrl) {
    await admin.storage.from(GROUP_PICTURE_BUCKET).remove([path]);
    return { ok: false, status: 500, error: 'Picture upload failed' };
  }
  return { ok: true, url: data.publicUrl, path };
}

/** Removes a picture this file stored. Any other address is left alone. Best-effort. */
export async function removeGroupPictureFile(admin: Admin, url: string | null | undefined): Promise<void> {
  const path = groupPicturePath(url);
  if (!path) return;
  const { error } = await admin.storage.from(GROUP_PICTURE_BUCKET).remove([path]);
  if (error) console.warn('[GROUP PICTURE] file cleanup failed:', error);
}
