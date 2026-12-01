// ── The Feed of a live round (Tom's live stage spec, Dec 1 2026) ─────────────
// Pure. A running list of what has happened in the round, newest first, built
// from what the page already holds:
//   • a hole finished: each hole score's `created_at` (the time it was FIRST
//     saved: an edit keeps its place and shows the new score);
//   • a photo or video: the round's media rows, by who uploaded them;
//   • a cheer: the cheer history. Cheers in a row from the same person with
//     the same emoji are one row with a count. A cheer with no name (sent
//     while cheers were anonymous) reads "N people cheered";
//   • the round started: the time the round was created. Always the last row.
// The viewer's own rows say "You".

import { playedScoreName } from './played-entry';
import type { ScoreTone } from './score-card';

export interface FeedPlayer {
  id: string;
  name: string;
  avatarUrl?: string | null;
  /** The player's place in the round (their colour follows it). */
  index: number;
  holes: ReadonlyArray<{ hole_number: number; strokes?: number | null; created_at?: string | null }>;
}

export interface FeedMedia {
  id: string;
  uploaded_by?: string | null;
  created_at?: string | null;
  segment_number?: number | null;
  media_type: string;
}

export interface FeedCheer {
  id: string;
  cheer: string;
  at: string;
  /** Null: sent while cheers carried no name. */
  by: { id: string; name: string } | null;
}

interface Base {
  /** Stable across rebuilds (the list's key). */
  id: string;
  at: string;
}

export interface HoleItem extends Base {
  kind: 'hole';
  playerId: string;
  /** The player's own name (the row says "You" when `you`). */
  name: string;
  you: boolean;
  hole: number;
  strokes: number;
  /** "3 PAR", "4 BIRDIE". */
  chip: string;
  tone: ScoreTone;
  /** Birdie or better: the chip gets its ring and glow. */
  lit: boolean;
}

export interface MediaItem extends Base {
  kind: 'media';
  playerId: string | null;
  name: string;
  you: boolean;
  mediaId: string;
  video: boolean;
  /** The hole it was taken on; null for the round as a whole. */
  hole: number | null;
}

export interface CheerItem extends Base {
  kind: 'cheer';
  cheer: string;
  /** Null: nameless cheers; `count` is then how many. */
  name: string | null;
  you: boolean;
  count: number;
}

export interface StartItem extends Base {
  kind: 'start';
}

export type FeedItem = HoleItem | MediaItem | CheerItem | StartItem;

const time = (iso: string | null | undefined): number => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : NaN;
};

/** Cheers newest first, with the ones in a row from one sender and one emoji merged. */
export function mergeCheers(cheers: readonly FeedCheer[], viewerId: string | null | undefined): CheerItem[] {
  const sorted = [...cheers].filter(c => Number.isFinite(time(c.at))).sort((a, b) => time(b.at) - time(a.at) || (a.id < b.id ? 1 : -1));
  const out: CheerItem[] = [];
  let lastSender: string | null | undefined;
  for (const c of sorted) {
    const sender = c.by?.id ?? null;
    const last = out[out.length - 1];
    if (last && last.cheer === c.cheer && lastSender === sender) {
      last.count += 1;
      // The row keeps its newest time; its id follows its oldest cheer, so a
      // new cheer joining the top of a run does not remount the row.
      last.id = `cheer:${c.id}`;
      continue;
    }
    out.push({ kind: 'cheer', id: `cheer:${c.id}`, at: c.at, cheer: c.cheer, name: c.by?.name ?? null, you: !!viewerId && sender === viewerId, count: 1 });
    lastSender = sender;
  }
  return out;
}

export interface LiveFeedInput {
  players: readonly FeedPlayer[];
  parOf: (hole: number) => number;
  media: readonly FeedMedia[];
  cheers: readonly FeedCheer[];
  /** When the round was created. */
  startedAt: string | null | undefined;
  viewerId: string | null | undefined;
}

export function buildLiveFeed(input: LiveFeedInput): FeedItem[] {
  const byId = new Map(input.players.map(p => [p.id, p]));
  const nameOf = (id: string | null | undefined, fallback: string) => (id && byId.get(id)?.name) || fallback;
  const isViewer = (id: string | null | undefined) => !!id && id === input.viewerId;
  const items: FeedItem[] = [];

  for (const p of input.players) {
    for (const h of p.holes) {
      if (typeof h.strokes !== 'number' || h.strokes <= 0 || !Number.isFinite(time(h.created_at))) continue;
      const par = input.parOf(h.hole_number);
      const named = playedScoreName(h.strokes, par);
      items.push({
        kind: 'hole',
        id: `hole:${p.id}:${h.hole_number}`,
        at: h.created_at as string,
        playerId: p.id,
        name: nameOf(p.id, p.name),
        you: isViewer(p.id),
        hole: h.hole_number,
        strokes: h.strokes,
        chip: `${h.strokes} ${named.name.toUpperCase()}`,
        tone: named.tone,
        lit: h.strokes - par <= -1 || h.strokes === 1,
      });
    }
  }

  for (const m of input.media) {
    if (!Number.isFinite(time(m.created_at))) continue;
    const hole = typeof m.segment_number === 'number' && m.segment_number > 0 ? m.segment_number : null;
    items.push({
      kind: 'media',
      id: `media:${m.id}`,
      at: m.created_at as string,
      playerId: m.uploaded_by ?? null,
      name: nameOf(m.uploaded_by, 'A player'),
      you: isViewer(m.uploaded_by),
      mediaId: m.id,
      video: m.media_type === 'video',
      hole,
    });
  }

  items.push(...mergeCheers(input.cheers, input.viewerId));
  // Newest first; at one instant, a stable order by id.
  items.sort((a, b) => time(b.at) - time(a.at) || (a.id < b.id ? -1 : 1));

  if (Number.isFinite(time(input.startedAt))) items.push({ kind: 'start', id: 'start', at: input.startedAt as string });
  return items;
}

/** The row's words: the name in bold, then the rest. */
export function feedWords(item: FeedItem, clock: (iso: string) => string): { name: string; rest: string } {
  switch (item.kind) {
    case 'hole':
      return { name: item.you ? 'You' : item.name, rest: `finished hole ${item.hole}` };
    case 'media':
      return { name: item.you ? 'You' : item.name, rest: `posted a ${item.video ? 'video' : 'photo'}${item.hole === null ? '' : ` on hole ${item.hole}`}` };
    case 'cheer':
      if (item.name === null) return { name: item.count === 1 ? '1 person' : `${item.count} people`, rest: 'cheered' };
      return { name: item.you ? 'You' : item.name, rest: item.count > 1 ? `cheered ×${item.count}` : 'cheered' };
    case 'start':
      return { name: 'Round started', rest: clock(item.at) };
  }
}

/** The time since: "now" inside a minute, then "2m", "3h", "2d". */
export function sinceLabel(at: string, now: number): string {
  const t = time(at);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, Math.floor((now - t) / 1000));
  if (s < 60) return 'now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  return `${Math.floor(h / 24)}d`;
}
