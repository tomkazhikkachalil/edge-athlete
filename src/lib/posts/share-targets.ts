/**
 * Who a shared post goes to (Tom, Dec 19 2026). Pure; zero imports.
 *
 * The share window used to send on the first tap of a name: one tap, one
 * send, no way to gather several people first. A tap now CHOOSES a
 * conversation (a second tap takes it back), the chosen ones are listed, and
 * one Send button sends the post (with its message) to all of them.
 */

/** A tap on a conversation: chosen ones keep the order they were chosen in; one already sent to is left alone. */
export function toggleShareTarget(selected: readonly string[], id: string, sent: ReadonlySet<string>): string[] {
  if (sent.has(id)) return [...selected];
  return selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id];
}

/** The Send button's words. */
export function shareSendLabel(count: number, sending: boolean): string {
  if (sending) return 'Sending…';
  return count > 1 ? `Send to ${count}` : 'Send';
}

/** What the last Send did, in a sentence; null before any send. */
export function shareOutcome(sentCount: number, failedCount: number): string | null {
  if (sentCount === 0 && failedCount === 0) return null;
  const chats = (n: number) => `${n} ${n === 1 ? 'chat' : 'chats'}`;
  if (failedCount === 0) return `Sent to ${chats(sentCount)}.`;
  if (sentCount === 0) return `That did not send. Try again.`;
  return `Sent to ${chats(sentCount)}. ${failedCount} did not send: try again.`;
}
