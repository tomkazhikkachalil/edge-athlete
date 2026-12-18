/**
 * A post's media carousel: the pure rules (Dec 18 2026). Zero imports — pinned.
 *
 * WHY: the card mounted ONE picture at a time, so the next photo began its
 * download (and, on a public account, its on-demand resize) only AFTER the
 * swipe — the swipe looked ignored. The neighbours are now mounted, unseen,
 * while the card is on screen, in the size the card shows them.
 */

/** A horizontal drag shorter than this is a tap, not a swipe (the carousel's and the viewer's one threshold). */
export const SWIPE_MIN_PX = 50;

/** After a swipe ends, a click this soon is the same gesture and opens nothing. */
export const SWIPE_CLICK_GUARD_MS = 400;

/** -1 = previous, 1 = next, 0 = a tap or a small drag. A drag to the LEFT asks for the next item. */
export function swipeStep(deltaX: number): -1 | 0 | 1 {
  if (!Number.isFinite(deltaX) || Math.abs(deltaX) < SWIPE_MIN_PX) return 0;
  return deltaX < 0 ? 1 : -1;
}

/** True when a click lands inside a swipe's guard window: it belongs to the swipe. */
export function clickBelongsToSwipe(lastSwipeAt: number | null, now: number): boolean {
  return lastSwipeAt !== null && now - lastSwipeAt >= 0 && now - lastSwipeAt < SWIPE_CLICK_GUARD_MS;
}

/**
 * The items to hold ready beside the shown one. The NEXT one always (people
 * go forward); the PREVIOUS one only once the person has moved, so a card
 * nobody touches costs one extra picture, never two. `wrap` is the feed
 * card's carousel (the last item's next is the first); the full-screen
 * viewer stops at its ends.
 */
export function neighbourIndexes(index: number, count: number, moved: boolean, wrap: boolean): number[] {
  if (!Number.isInteger(index) || !Number.isInteger(count) || count < 2 || index < 0 || index >= count) return [];
  const out: number[] = [];
  const add = (i: number) => {
    const at = wrap ? ((i % count) + count) % count : i;
    if (at < 0 || at >= count || at === index || out.includes(at)) return;
    out.push(at);
  };
  add(index + 1);
  if (moved) add(index - 1);
  return out;
}

/** A starting index that is always a real item (a stale index from another surface never reads past the list). */
export function clampIndex(index: number | null | undefined, count: number): number {
  if (typeof index !== 'number' || !Number.isInteger(index) || count <= 0) return 0;
  return Math.min(Math.max(index, 0), count - 1);
}
