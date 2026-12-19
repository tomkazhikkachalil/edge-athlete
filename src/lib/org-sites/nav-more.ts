// ── The public menu's "More" (Dec 19 2026) — pure, zero imports ─────────────
// Tom's website spec (v2, section 3): the menu follows the section list, and
// with more than six items the rest go under More. Home is not one of the six:
// it is always first. One item is never folded alone — a "More" holding a
// single link is longer than the link — so seven items show as seven.

export const NAV_MORE_AFTER = 6;

export function splitNavForMore<T extends { key: string }>(links: readonly T[], max: number = NAV_MORE_AFTER): { main: T[]; more: T[] } {
  const home = links.filter(l => l.key === 'home');
  const rest = links.filter(l => l.key !== 'home');
  if (rest.length <= max + 1) return { main: [...links], more: [] };
  return { main: [...home, ...rest.slice(0, max)], more: rest.slice(max) };
}
