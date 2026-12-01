// ── Who is watching a live round (Dec 1 2026) ────────────────────────────────
// Pure, zero imports. The live stage shows how many people have the round
// open now. Each open page joins a Realtime presence channel for the round
// under ONE key per browser: a random id kept on the device, never the
// person's account id (nothing about who is watching goes on the wire). Two
// tabs of one browser are one watcher; a phone and a laptop are two.

export const WATCH_ID_KEY = 'ea:watch-id:v1';

/** The round's presence channel. */
export const watchChannel = (groupPostId: string): string => `round-watch:${groupPostId}`;

/** A fresh watcher id from 16 random bytes. */
export function newWatcherId(bytes: ArrayLike<number>): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) out += (bytes[i] & 0xff).toString(16).padStart(2, '0');
  return `w${out}`;
}

const VALID = /^w[0-9a-f]{16,64}$/;

/** The device's watcher id: the stored one, or a new one that is stored. A device that cannot store keeps the new one for this page. */
export function watcherId(storage: Pick<Storage, 'getItem' | 'setItem'> | null, random: () => ArrayLike<number>): string {
  try {
    const stored = storage?.getItem(WATCH_ID_KEY);
    if (stored && VALID.test(stored)) return stored;
  } catch {
    /* fall through to a fresh id */
  }
  const fresh = newWatcherId(random());
  try {
    storage?.setItem(WATCH_ID_KEY, fresh);
  } catch {
    /* kept in memory by the caller */
  }
  return fresh;
}

/** How many watchers a presence state holds: one per key. */
export function countWatchers(state: Record<string, unknown> | null | undefined): number {
  return state ? Object.keys(state).length : 0;
}

/** The pill's number: "99+" past 99. */
export function watchersLabel(count: number): string {
  return count > 99 ? '99+' : String(Math.max(0, Math.floor(count)));
}
