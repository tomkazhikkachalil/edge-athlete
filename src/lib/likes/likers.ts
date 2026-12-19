/**
 * Who liked a post: the list's paging (Dec 18 2026). Pure; zero imports.
 *
 * Newest like first, by keyset on `created_at` (never an offset: a like that
 * lands while the list is open must not shift a page). The reader asks for
 * one row MORE than a page; its presence is "there are more".
 */

export const LIKERS_PAGE = 30;

export interface Liker {
  id: string;
  first_name: string | null;
  last_name: string | null;
  full_name: string | null;
  avatar_url: string | null;
  handle: string | null;
}

interface LikeRow {
  profile_id?: unknown;
  created_at?: unknown;
  /** The embedded profile: an object, or (an untyped join) a one-item array. */
  profile?: unknown;
}

const text = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v : null);

/** `?before=`: an ISO time, or nothing. Anything else is ignored (the first page), never an error. */
export function parseLikersCursor(raw: string | null | undefined): string | null {
  if (!raw || raw.length > 40) return null;
  const at = Date.parse(raw);
  return Number.isFinite(at) ? new Date(at).toISOString() : null;
}

/** The page from the rows read (`LIKERS_PAGE + 1` asked for). A like whose profile is gone is skipped. */
export function likersPage(rows: readonly LikeRow[], size: number = LIKERS_PAGE): { people: Liker[]; next: string | null } {
  const shown = rows.slice(0, size);
  const people: Liker[] = [];
  for (const row of shown) {
    const p = (Array.isArray(row.profile) ? row.profile[0] : row.profile) as Record<string, unknown> | null | undefined;
    const id = text(p?.id);
    if (!p || !id) continue;
    people.push({
      id,
      first_name: text(p.first_name),
      last_name: text(p.last_name),
      full_name: text(p.full_name),
      avatar_url: text(p.avatar_url),
      handle: text(p.handle),
    });
  }
  const last = shown[shown.length - 1];
  const next = rows.length > size && last && typeof last.created_at === 'string' ? last.created_at : null;
  return { people, next };
}
