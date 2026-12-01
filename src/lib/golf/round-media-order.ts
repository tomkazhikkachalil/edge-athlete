// ── The order a round's media takes on its post ──────────────────────────────
// Pure, zero imports. Round media (no segment) leads, then the holes in play
// order, then capture time: the carousel reads like the round did, and the
// FIRST item is the post's cover. One comparator for the server's mirror
// (`buildMirrorMedia`, round-mirror.ts) and for the final preview of a saved
// round, so the cover shown before posting is the cover the feed card gets.
//
// Event-level media (NULL) sorts to 0 so it LEADS: the round shot, then the
// round as it was played. Deliberately the opposite of the detail view's
// grouping, which puts "Round" last after the segments.

export function roundMediaOrder(
  a: { segment_number?: number | null; created_at?: string | null },
  b: { segment_number?: number | null; created_at?: string | null },
): number {
  const ah = a.segment_number ?? 0;
  const bh = b.segment_number ?? 0;
  if (ah !== bh) return ah - bh;
  return (a.created_at ?? '').localeCompare(b.created_at ?? '');
}
