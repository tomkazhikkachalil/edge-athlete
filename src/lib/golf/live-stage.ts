// ── The live stage of a round in progress (Tom's spec, Dec 1 2026) ───────────
// Pure. The page of a live golf round is built like a broadcast: ONE player is
// followed at a time, and the stage, the hole strip and the Scorecard tab all
// show that player. The rules:
//   • the followed player starts on the person who owns the round; a tap on
//     the scoreboard follows another; a followed player who left the round
//     falls back to the owner, then to the first player;
//   • a player's CURRENT hole is the first hole of the round they have no
//     score on (a skipped hole counts). A full card has none: the stage then
//     shows the round's last hole and nothing pulses;
//   • the scoreboard lists every player in the round's order, with the holes
//     they are through and their score to par ("E" before any hole);
//   • the strip is the followed player's card, one cell per hole of the round.
// Built on the final preview's view-model (final-preview.ts): the same card,
// the same score colours and marks.

import type { FinalPreviewModel, PreviewCell, PreviewPlayer } from './final-preview';

/** The first hole of the round without a score on this card; null when full. */
export function playerCurrentHole(player: Pick<PreviewPlayer, 'nines'>): number | null {
  for (const nine of player.nines) {
    for (const cell of nine.cells) if (cell.strokes === null) return cell.hole;
  }
  return null;
}

/** Who is followed: the pick while that player is in the round, else the owner, else the first player. */
export function followedPlayerId(playerIds: readonly string[], picked: string | null | undefined, ownerId: string | null | undefined): string | null {
  if (picked && playerIds.includes(picked)) return picked;
  if (ownerId && playerIds.includes(ownerId)) return ownerId;
  return playerIds[0] ?? null;
}

/** The next player to follow (the arrow keys); it stops at the ends. */
export function stepFollowed(playerIds: readonly string[], current: string | null, dir: 1 | -1): string | null {
  if (playerIds.length === 0) return null;
  const i = current ? playerIds.indexOf(current) : -1;
  if (i < 0) return playerIds[0];
  return playerIds[Math.min(playerIds.length - 1, Math.max(0, i + dir))];
}

export interface ScoreboardRow {
  id: string;
  name: string;
  avatarUrl: string | null;
  /** The player's place in the round (their colour follows it). */
  index: number;
  /** Holes with a score. */
  thru: number;
  /** "E", "+3", "−2". */
  toPar: string;
  atOrUnderPar: boolean;
  /** Total strokes; null before any hole. */
  strokes: number | null;
  followed: boolean;
}

export interface StripCell extends PreviewCell {
  /** The hole being played by the followed player. */
  current: boolean;
}

export interface LiveStageModel {
  followedId: string | null;
  rows: ScoreboardRow[];
  /** The followed player's card, one cell per hole of the round. */
  strip: StripCell[];
  /** The hole the followed player is on; null when their card is full (or nobody is followed). */
  currentHole: number | null;
  /** The hole the stage shows: the current hole, else the round's last hole; null with no holes. */
  stageHole: number | null;
  /** The followed player's own preview row (the Scorecard tab draws it). */
  followed: PreviewPlayer | null;
}

const thruOf = (p: PreviewPlayer): number => p.nines.reduce((n, nine) => n + nine.cells.filter(c => c.strokes !== null).length, 0);

export function liveStageModel(model: Pick<FinalPreviewModel, 'players'>, picked: string | null | undefined, ownerId: string | null | undefined): LiveStageModel {
  const followedId = followedPlayerId(model.players.map(p => p.id), picked, ownerId);
  const followed = model.players.find(p => p.id === followedId) ?? null;
  const cells = followed ? followed.nines.flatMap(n => n.cells) : (model.players[0]?.nines.flatMap(n => n.cells) ?? []);
  const currentHole = followed ? playerCurrentHole(followed) : null;
  return {
    followedId,
    rows: model.players.map(p => ({
      id: p.id,
      name: p.name,
      avatarUrl: p.avatarUrl,
      index: p.index,
      thru: thruOf(p),
      toPar: p.toPar ?? 'E',
      atOrUnderPar: p.toPar === null || p.atOrUnderPar,
      strokes: p.strokes,
      followed: p.id === followedId,
    })),
    strip: cells.map(c => ({ ...c, current: followed !== null && c.hole === currentHole })),
    currentHole,
    stageHole: currentHole ?? (cells.length > 0 ? cells[cells.length - 1].hole : null),
    followed,
  };
}

/** "PAR 72 · 6,711 YDS · WHITE": a FINAL round's line under the course name
 *  (Dec 10 2026); a part the round does not know is left out. The preview
 *  model's own words, upper-cased. */
export function finalTitleLine(model: Pick<FinalPreviewModel, 'par' | 'tee'>): string {
  const parts: string[] = [];
  if (model.par) parts.push(model.par.toUpperCase());
  if (model.tee) {
    if (/\d/.test(model.tee.yards)) parts.push(`${model.tee.yards} YDS`);
    if (model.tee.name) parts.push(model.tee.name.toUpperCase());
  }
  return parts.join(' · ');
}

/** "PAR 5 · 538 YDS": the stage's line under the hole number; a part the hole does not know is left out. */
export function holeTitleLine(par: number | null | undefined, yards: number | null | undefined): string {
  const parts: string[] = [];
  if (typeof par === 'number' && par > 0) parts.push(`PAR ${par}`);
  if (typeof yards === 'number' && yards > 0) parts.push(`${Math.round(yards)} YDS`);
  return parts.join(' · ');
}
