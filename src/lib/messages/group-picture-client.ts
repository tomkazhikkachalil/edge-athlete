// ── A group chat's picture: the browser's half (Tom, Dec 18 2026) ──
// The picked photo becomes ONE small square JPEG here (the centre of the
// picture, 512 px), so the server takes a small derived image and never a
// camera original (a Vercel body is capped at 4.5 MB). Browser-only: no unit
// test, kept thin — the square's arithmetic is `centreSquare` (pinned).

import { centreSquare, GROUP_PICTURE_EDGE } from './notices';

export type GroupPictureResult = { ok: true; avatarUrl: string } | { ok: false; error: string };

/** Sets the group's picture from a picked file. Admins only (the server decides). */
export async function uploadGroupPicture(conversationId: string, file: File): Promise<GroupPictureResult> {
  let blob: Blob | null = null;
  try {
    const { decodeImage } = await import('@/lib/media/decode');
    const decoded = await decodeImage(file);
    try {
      const square = centreSquare(decoded.width, decoded.height);
      const edge = Math.min(GROUP_PICTURE_EDGE, square.size);
      const canvas = document.createElement('canvas');
      canvas.width = edge;
      canvas.height = edge;
      const ctx = canvas.getContext('2d');
      if (!ctx) return { ok: false, error: 'This picture could not be read. Try another one.' };
      ctx.drawImage(decoded.source, square.x, square.y, square.size, square.size, 0, 0, edge, edge);
      blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
    } finally {
      decoded.close();
    }
  } catch {
    return { ok: false, error: 'This picture could not be read. Try another one.' };
  }
  if (!blob) return { ok: false, error: 'This picture could not be read. Try another one.' };

  const body = new FormData();
  body.append('avatar', new File([blob], 'group.jpg', { type: 'image/jpeg' }));
  try {
    const res = await fetch(`/api/messages/${conversationId}/avatar`, { method: 'POST', body });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || typeof d.avatar_url !== 'string') return { ok: false, error: d.error || 'The picture was not saved. Try again.' };
    return { ok: true, avatarUrl: d.avatar_url };
  } catch {
    return { ok: false, error: 'The picture was not saved. Check your connection and try again.' };
  }
}

/** Takes the group's picture away (its members' photos show again). */
export async function removeGroupPicture(conversationId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/messages/${conversationId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ avatar_url: null }) });
    if (!res.ok) {
      const d = await res.json().catch(() => ({}));
      return { ok: false, error: d.error || 'The picture was not removed. Try again.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'The picture was not removed. Check your connection and try again.' };
  }
}
