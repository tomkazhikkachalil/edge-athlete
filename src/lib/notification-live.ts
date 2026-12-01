/**
 * A notification that arrives LIVE (the realtime INSERT) is a bare row: it
 * carries `actor_id`, never the person. The browser used to read `profiles`
 * for it under the viewer's own RLS — which answers nothing for a PRIVATE
 * account the viewer does not follow, so the row showed the type icon and
 * "Someone …" until a reload (Nov 30 2026). The person now comes from the
 * server, the same source the list read uses (GET /api/notifications/[id]).
 *
 * The one rule, pure (zero imports):
 *   - the server says the actor is hidden (muted / blocked) → no row, as a
 *     reload would show none;
 *   - the server answered with the row → that row, over the raw one;
 *   - no answer (offline, an error, a deploy ahead of the route) → the raw
 *     row: a live notification is never lost for want of a picture.
 */
export type LiveAnswer<T> = { hidden: true } | { notification: T } | null | undefined;

export function resolveLiveRow<T extends { id: string }>(raw: T, answer: LiveAnswer<T>): T | null {
  if (!answer || typeof answer !== 'object') return raw;
  if ('hidden' in answer && answer.hidden === true) return null;
  if ('notification' in answer && answer.notification && answer.notification.id === raw.id) {
    return { ...raw, ...answer.notification };
  }
  return raw;
}
