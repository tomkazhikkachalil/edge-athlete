// ── An already-played round's Scores step (Tom's spec, Nov 28 2026; indoor Dec 2) ──
// Pure. The step enters a round two ways on one screen — the SCORECARD (the
// card and a quick editor) and HOLE BY HOLE (the live card's controls) — and
// both read and write the same holes through `patchPlayedHole`, the one
// writer. The rules:
//   • a hole is RECORDED when it has strokes (the app's one signal). Putts,
//     a lamp or a drop on a hole without strokes stay on screen, count in no
//     total, and are not sent;
//   • putts never exceed the strokes: lowering the strokes pulls them down;
//   • a drop is a penalty row (`penalties` + `penalty_strokes`, migration
//     320) and NEVER changes the strokes: the golfer enters the hole's total;
//   • the score keys are the hole's own: par − 2 to par + 3, never under 1;
//   • a score's mark is the paper card's: circles under par, squares over.
// Dec 2 2026: an INDOOR played round is entered on the same step, and its
// putts follow the round's putting rule (the writer takes the rule):
//   • Auto 2: a recorded hole's putts are 2 (never above the strokes),
//     whatever the patch says;
//   • Gimme: the patch that first RECORDS a hole gives it 1 putt, unless the
//     hole already had putts or the patch brings its own. After that the
//     golfer's number stands, 0 included;
//   • Putt out, and outdoors (no rule): by hand, as before.

import { CARD_PUTTS_MAX, CARD_PUTTS_MIN, CARD_STROKES_MAX, CARD_STROKES_MIN, scoreMark, scoreName, type ScoreMarkKind, type ScoreTone } from './score-card';
import { PENALTY_STROKES_DEFAULT, penaltyColumns, penaltyEntries, type PenaltyEntry } from './penalties';
import { fixedPutts, startingPutts, type PlayedHole } from './played-scores';

const scored = (h: { strokes?: number | null } | undefined): h is { strokes: number } => typeof h?.strokes === 'number' && h.strokes > 0;
const whole = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));

/** A score's name here: a 1 is an Ace whatever the par; the rest are the
 *  live card's names and tones (`scoreName`). */
export function playedScoreName(strokes: number, par: number): { name: string; tone: ScoreTone } {
  if (strokes === 1) return { name: 'Ace', tone: 'great' };
  return scoreName(strokes, par);
}

export { scoreMark, type ScoreMarkKind } from './score-card';

export interface ScoreKey {
  strokes: number;
  name: string;
  tone: ScoreTone;
  mark: ScoreMarkKind;
}

/** The quick editor's keys for a hole: par − 2 … par + 3, inside the card's
 *  1..15. A par 3 starts at the Ace; a par 2 has five keys. */
export function scoreKeys(par: number): ScoreKey[] {
  const keys: ScoreKey[] = [];
  for (let strokes = par - 2; strokes <= par + 3; strokes++) {
    if (strokes < CARD_STROKES_MIN || strokes > CARD_STROKES_MAX) continue;
    keys.push({ strokes, ...playedScoreName(strokes, par), mark: scoreMark(strokes, par) });
  }
  return keys;
}

/** The putts tray: 0, 1, 2, 3 and "4+". */
export const PUTT_KEYS = [0, 1, 2, 3, 4] as const;
export const puttKeyLabel = (key: number): string => (key >= 4 ? '4+' : String(key));
/** Which tray key a putt count lights: 4 and above light "4+". */
export const puttKeyFor = (putts: number | null | undefined): number | null =>
  typeof putts === 'number' ? Math.min(4, Math.max(0, putts)) : null;

// ── The one writer ───────────────────────────────────────────────────────────
export interface HolePatch {
  /** null clears the score: the hole is unrecorded again. */
  strokes?: number | null;
  putts?: number;
  fairway_hit?: boolean;
  green_in_regulation?: boolean;
  /** The hole's whole drop list, in order. */
  drops?: readonly PenaltyEntry[];
}

/** The round's putting rule as the writer reads it; null outdoors. */
export type EntryRule = { mode: string } | null | undefined;

/** One hole after a patch, under the round's putting rule. */
export function patchedHole(hole: PlayedHole, patch: HolePatch, rule?: EntryRule): PlayedHole {
  const next: PlayedHole = { ...hole };
  if (patch.strokes === null) delete next.strokes;
  else if (typeof patch.strokes === 'number') next.strokes = whole(patch.strokes, CARD_STROKES_MIN, CARD_STROKES_MAX);
  if (typeof patch.putts === 'number') next.putts = whole(patch.putts, CARD_PUTTS_MIN, CARD_PUTTS_MAX);
  if (scored(next)) {
    const fixed = fixedPutts(rule);
    if (fixed !== null) next.putts = fixed;
    else if (!scored(hole) && typeof hole.putts !== 'number' && typeof patch.putts !== 'number') {
      const start = startingPutts(rule);
      if (start !== null) next.putts = start;
    }
  }
  // Putts never above the strokes (the scores API refuses it).
  if (scored(next) && typeof next.putts === 'number' && next.putts > next.strokes) next.putts = next.strokes;
  if (typeof patch.fairway_hit === 'boolean') next.fairway_hit = patch.fairway_hit;
  if (typeof patch.green_in_regulation === 'boolean') next.green_in_regulation = patch.green_in_regulation;
  if (patch.drops) {
    const cols = penaltyColumns(patch.drops);
    if (cols.penalties.length === 0) {
      delete next.penalties;
      delete next.penalty_strokes;
    } else {
      next.penalties = cols.penalties;
      next.penalty_strokes = cols.penalty_strokes;
    }
  }
  return next;
}

/** The players after one hole of one player is patched; everyone else, and
 *  every other hole, is the same object as before. A hole the row has no
 *  slot for changes nothing. */
export function patchPlayedHole<P extends { participant_id: string; hole_scores: PlayedHole[] }>(
  players: readonly P[],
  participantId: string,
  holeNumber: number,
  patch: HolePatch,
  rule?: EntryRule,
): P[] {
  return players.map(player => {
    if (player.participant_id !== participantId) return player;
    if (!player.hole_scores.some(h => h.hole_number === holeNumber)) return player;
    return { ...player, hole_scores: player.hole_scores.map(h => (h.hole_number === holeNumber ? patchedHole(h, patch, rule) : h)) };
  });
}

// ── Drops ────────────────────────────────────────────────────────────────────
export const holeDrops = (hole: PlayedHole | undefined): PenaltyEntry[] => penaltyEntries(hole?.penalties, hole?.penalty_strokes);

/** The most drops one hole holds (the scores API's limit). */
export const DROPS_MAX = 20;

/** The counter's plus: one more drop of the type "Drop", one stroke. */
export function withDropAdded(entries: readonly PenaltyEntry[]): PenaltyEntry[] {
  return entries.length >= DROPS_MAX ? [...entries] : [...entries, { type: 'drop', strokes: PENALTY_STROKES_DEFAULT }];
}

/** The counter's minus: the newest drop goes, whatever its type. */
export function withDropRemoved(entries: readonly PenaltyEntry[]): PenaltyEntry[] {
  return entries.slice(0, -1);
}

// ── Totals ───────────────────────────────────────────────────────────────────
/** A nine's strokes over its recorded holes; null before any. */
export function nineStrokes(holes: readonly PlayedHole[], from: number, to: number): number | null {
  let sum = 0;
  let any = false;
  for (const h of holes) {
    if (h.hole_number < from || h.hole_number > to || !scored(h)) continue;
    sum += h.strokes;
    any = true;
  }
  return any ? sum : null;
}

export interface RoundStats {
  putts: number;
  firHit: number;
  /** The card's holes that have a fairway (every hole that is not a par 3). */
  firHoles: number;
  girHit: number;
  /** Every hole on the card. */
  girHoles: number;
  drops: number;
}

/** The stats strip, over RECORDED holes: putts, fairways hit of the fairway
 *  holes, greens of the card's holes, and the number of drops. */
export function roundStats(holes: readonly PlayedHole[], parOf: (hole: number) => number): RoundStats {
  const stats: RoundStats = { putts: 0, firHit: 0, firHoles: 0, girHit: 0, girHoles: holes.length, drops: 0 };
  for (const h of holes) {
    const fairway = parOf(h.hole_number) !== 3;
    if (fairway) stats.firHoles += 1;
    if (!scored(h)) continue;
    stats.putts += typeof h.putts === 'number' ? h.putts : 0;
    if (fairway && h.fairway_hit === true) stats.firHit += 1;
    if (h.green_in_regulation === true) stats.girHit += 1;
    stats.drops += holeDrops(h).length;
  }
  return stats;
}

// ── Moving between holes ─────────────────────────────────────────────────────
export type Nine = 'front' | 'back';
export const nineOf = (hole: number): Nine => (hole <= 9 ? 'front' : 'back');
/** The holes of a nine that the card has. */
export function nineHoles(holeNumbers: readonly number[], nine: Nine): number[] {
  return holeNumbers.filter(n => nineOf(n) === nine);
}

/** Auto advance after a putts key: the next hole on the card, or null on the
 *  last one (the step stays where it is). */
export function nextHole(hole: number, holeNumbers: readonly number[]): number | null {
  const i = holeNumbers.indexOf(hole);
  return i >= 0 && i < holeNumbers.length - 1 ? holeNumbers[i + 1] : null;
}

export function previousHole(hole: number, holeNumbers: readonly number[]): number | null {
  const i = holeNumbers.indexOf(hole);
  return i > 0 ? holeNumbers[i - 1] : null;
}

/** How long a putts tap shows before the card moves on. */
export const AUTO_ADVANCE_MS = 300;

/** The card's keyboard (large screens): the arrows move between holes, a
 *  digit 1–9 sets the selected hole's score. Anything else is not ours. */
export type CardKey = { kind: 'hole'; hole: number } | { kind: 'strokes'; strokes: number } | null;
export function cardKey(key: string, hole: number, holeNumbers: readonly number[]): CardKey {
  if (key === 'ArrowLeft') {
    const to = previousHole(hole, holeNumbers);
    return to === null ? null : { kind: 'hole', hole: to };
  }
  if (key === 'ArrowRight') {
    const to = nextHole(hole, holeNumbers);
    return to === null ? null : { kind: 'hole', hole: to };
  }
  if (/^[1-9]$/.test(key)) return { kind: 'strokes', strokes: Number(key) };
  return null;
}

/** The green key in Hole by hole: "Hole 7", or "Save hole 18" on the last. */
export function nextHoleLabel(hole: number, holeNumbers: readonly number[]): string {
  const to = nextHole(hole, holeNumbers);
  return to === null ? `Save hole ${hole}` : `Hole ${to}`;
}
