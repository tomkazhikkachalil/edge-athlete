/**
 * The message that goes with a shared post (Tom, Dec 18 2026). Pure; zero imports.
 *
 * Sending a post to a conversation used to send the post alone. The share
 * window now has one message box: its words ride the same message as the
 * post (`messages.content` beside `shared_post_id`) and are drawn above the
 * post in the chat.
 */

/** The box's cap. A note beside a post, not an essay; well inside what a chat message may hold. */
export const SHARE_NOTE_MAX = 500;

/** What is sent: trimmed and capped; null when there is nothing to say (the post goes alone, as before). */
export function shareNoteOf(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const words = raw.trim().slice(0, SHARE_NOTE_MAX).trim();
  return words === '' ? null : words;
}

/**
 * Words would be lost by closing: something is typed, and it is not what the
 * last send carried. Once the note has gone to at least one conversation it
 * is no longer unsent work, until it is changed again.
 */
export function shareNoteDirty(note: string, sentNote: string | null): boolean {
  const words = shareNoteOf(note);
  if (words === null) return false;
  return words !== shareNoteOf(sentNote);
}
