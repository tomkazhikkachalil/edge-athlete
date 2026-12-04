// Family console, Phase 6c: the recruiting share card and the weekly recap
// (docs/specs/family-console.md). PURE, zero imports.

// ── The share card ──────────────────────────────────────────────────────────

export const SHARE_DAYS = [7, 30, 90] as const;
export type ShareDays = (typeof SHARE_DAYS)[number];
export const isShareDays = (v: unknown): v is ShareDays => SHARE_DAYS.includes(v as ShareDays);

/** 32 random bytes, base64url. */
export const SHARE_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export const shareExpiry = (nowMs: number, days: ShareDays): string => new Date(nowMs + days * 86_400_000).toISOString();

export interface ShareRow { expires_at: string; revoked_at: string | null }
export type ShareState = 'on' | 'expired' | 'off';

export function shareState(row: ShareRow | null | undefined, nowMs: number): ShareState {
  if (!row || row.revoked_at) return 'off';
  return Date.parse(row.expires_at) > nowMs ? 'on' : 'expired';
}

/** One link at a time: the newest row that is still on. */
export function liveShare<T extends ShareRow & { created_at: string }>(rows: readonly T[], nowMs: number): T | null {
  return [...rows].filter(r => shareState(r, nowMs) === 'on').sort((a, b) => b.created_at.localeCompare(a.created_at))[0] ?? null;
}

const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** The Recruiting row's second half: "Share card" / "Card link until Jan 3". */
export function shareRowLabel(row: ShareRow | null | undefined, nowMs: number): string {
  return row && shareState(row, nowMs) === 'on' ? `Card link until ${day(row.expires_at)}` : 'Share card';
}

export interface ShareCard {
  name: string;
  avatarUrl: string | null;
  sport: string | null;
  school: string | null;
  classOf: number | null;
  heightCm: number | null;
  tiles: Array<{ label: string; value: string }>;
  expiresAt: string;
}

/** 178 → 5'10". */
export function heightLabel(cm: number | null | undefined): string | null {
  if (!cm || cm < 90 || cm > 250) return null;
  const inches = Math.round(cm / 2.54);
  return `${Math.floor(inches / 12)}'${inches % 12}" (${cm} cm)`;
}

// ── The weekly recap ────────────────────────────────────────────────────────

export const RECAP_DAYS = 7;
export const recapSince = (nowMs: number): string => new Date(nowMs - RECAP_DAYS * 86_400_000).toISOString();

export interface Recap {
  athleteId: string;
  activities: number;
  bests: number;
  posts: number;
  /** A photo (or a clip's still) from the week's newest published post. */
  photoUrl: string | null;
}

/** A week with nothing in it makes no card. */
export const recapWorthShowing = (r: Pick<Recap, 'activities' | 'bests' | 'posts'>): boolean => r.activities + r.bests + r.posts > 0;

export const recapStats = (r: Pick<Recap, 'activities' | 'bests' | 'posts'>): Array<{ label: string; value: number }> => [
  { label: r.activities === 1 ? 'Activity' : 'Activities', value: r.activities },
  { label: r.bests === 1 ? 'New best' : 'New bests', value: r.bests },
  { label: r.posts === 1 ? 'Post' : 'Posts', value: r.posts },
];

/** A golf best: an 18-hole round this week lower than every one before it. */
export function golfBestThisWeek(rounds: ReadonlyArray<{ date: string; gross_score: number | null; holes: number | null }>, sinceDay: string): boolean {
  const full = rounds.filter(r => (r.holes ?? 18) === 18 && typeof r.gross_score === 'number' && r.gross_score > 0);
  const before = full.filter(r => r.date < sinceDay).map(r => r.gross_score as number);
  const week = full.filter(r => r.date >= sinceDay).map(r => r.gross_score as number);
  if (before.length === 0 || week.length === 0) return false; // a first round is a baseline, never a best
  return Math.min(...week) < Math.min(...before);
}
