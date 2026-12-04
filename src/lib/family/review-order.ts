// Family console, full-screen review: one deck of posts and comments,
// oldest first (the queue's own order), optionally for one athlete. Pure.

export interface ReviewEntry<T> {
  kind: 'post' | 'comment';
  id: string;
  athleteId: string;
  createdAt: string;
  item: T;
}

export function buildReviewDeck<P, C>(
  posts: Array<ReviewEntry<P>>,
  comments: Array<ReviewEntry<C>>,
  athleteId?: string | null
): Array<ReviewEntry<P | C>> {
  const all: Array<ReviewEntry<P | C>> = [...posts, ...comments];
  return all
    .filter(e => !athleteId || e.athleteId === athleteId)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}

/** Where the deck stands after the entry at `index` is handled: the same
 *  index now holds the next entry; past the end steps back; empty → -1. */
export function indexAfterRemoval(index: number, lengthAfter: number): number {
  if (lengthAfter <= 0) return -1;
  return Math.min(index, lengthAfter - 1);
}

export function positionLabel(index: number, length: number): string {
  return length > 0 ? `${index + 1} of ${length}` : '';
}
