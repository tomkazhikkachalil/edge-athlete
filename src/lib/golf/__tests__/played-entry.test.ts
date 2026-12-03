import { describe, it, expect } from 'vitest';
import {
  cardKey,
  holeDrops,
  nextHole,
  nextHoleLabel,
  nineHoles,
  nineOf,
  nineStrokes,
  patchPlayedHole,
  patchedHole,
  playedScoreName,
  previousHole,
  puttKeyFor,
  puttKeyLabel,
  roundStats,
  scoreKeys,
  scoreMark,
  withDropAdded,
  withDropRemoved,
  DROPS_MAX,
} from '../played-entry';
import type { PlayedHole } from '../played-scores';

const blank = (n: number): PlayedHole[] => Array.from({ length: n }, (_, i) => ({ hole_number: i + 1 }));
const row = (id: string, holes: PlayedHole[]) => ({ participant_id: id, hole_scores: holes });
const eighteen = Array.from({ length: 18 }, (_, i) => i + 1);

describe('the score keys are the hole’s own', () => {
  it('par 4: 2 to 7, Eagle to Triple', () => {
    expect(scoreKeys(4).map(k => [k.strokes, k.name])).toEqual([[2, 'Eagle'], [3, 'Birdie'], [4, 'Par'], [5, 'Bogey'], [6, 'Double'], [7, 'Triple']]);
  });
  it('par 3 starts at the Ace; par 5 at 3', () => {
    expect(scoreKeys(3).map(k => [k.strokes, k.name])).toEqual([[1, 'Ace'], [2, 'Birdie'], [3, 'Par'], [4, 'Bogey'], [5, 'Double'], [6, 'Triple']]);
    expect(scoreKeys(5).map(k => k.strokes)).toEqual([3, 4, 5, 6, 7, 8]);
  });
  it('never a key under 1', () => {
    expect(scoreKeys(2).map(k => k.strokes)).toEqual([1, 2, 3, 4, 5]);
  });
  it('a 1 is an Ace whatever the par; the rest keep the live card’s names and tones', () => {
    expect(playedScoreName(1, 4)).toEqual({ name: 'Ace', tone: 'great' });
    expect(playedScoreName(5, 4)).toEqual({ name: 'Bogey', tone: 'text' });
    expect(playedScoreName(6, 4)).toEqual({ name: 'Double', tone: 'warn' });
    expect(playedScoreName(8, 4)).toEqual({ name: '+4', tone: 'bad' });
  });
});

describe('the score mark', () => {
  it('circles under par, squares over, nothing for a par', () => {
    expect(scoreMark(2, 4)).toBe('double-circle');
    expect(scoreMark(1, 4)).toBe('double-circle');
    expect(scoreMark(3, 4)).toBe('circle');
    expect(scoreMark(4, 4)).toBe('none');
    expect(scoreMark(5, 4)).toBe('square');
    expect(scoreMark(6, 4)).toBe('double-square');
    expect(scoreMark(9, 4)).toBe('double-square');
  });
});

describe('the putts tray', () => {
  it('reads 0 to 3 and 4+, and 4 or more lights the last key', () => {
    expect([0, 1, 2, 3, 4].map(puttKeyLabel)).toEqual(['0', '1', '2', '3', '4+']);
    expect(puttKeyFor(2)).toBe(2);
    expect(puttKeyFor(6)).toBe(4);
    expect(puttKeyFor(undefined)).toBeNull();
  });
});

describe('patchPlayedHole — the one writer for both modes', () => {
  it('writes one hole of one player and leaves the rest the same objects', () => {
    const players = [row('me', blank(18)), row('sam', blank(18))];
    const next = patchPlayedHole(players, 'me', 3, { strokes: 5 });
    expect(next[0].hole_scores[2]).toEqual({ hole_number: 3, strokes: 5 });
    expect(next[0].hole_scores[0]).toBe(players[0].hole_scores[0]);
    expect(next[1]).toBe(players[1]);
  });
  it('an unknown player or a hole off the card changes nothing', () => {
    const players = [row('me', blank(9))];
    expect(patchPlayedHole(players, 'nobody', 1, { strokes: 4 })[0]).toBe(players[0]);
    expect(patchPlayedHole(players, 'me', 12, { strokes: 4 })[0]).toBe(players[0]);
  });
  it('strokes stay inside 1..15', () => {
    expect(patchedHole({ hole_number: 1 }, { strokes: 0 }).strokes).toBe(1);
    expect(patchedHole({ hole_number: 1 }, { strokes: 20 }).strokes).toBe(15);
  });
  it('putts never exceed the strokes: lowering the strokes pulls them down', () => {
    expect(patchedHole({ hole_number: 1, strokes: 5, putts: 4 }, { strokes: 3 })).toEqual({ hole_number: 1, strokes: 3, putts: 3 });
    expect(patchedHole({ hole_number: 1, strokes: 2 }, { putts: 4 })).toEqual({ hole_number: 1, strokes: 2, putts: 2 });
  });
  it('putts on a hole without a score are kept, and the hole stays unrecorded', () => {
    const hole = patchedHole({ hole_number: 1 }, { putts: 3 });
    expect(hole).toEqual({ hole_number: 1, putts: 3 });
    expect(hole.strokes).toBeUndefined();
  });
  it('null strokes clears the score and keeps the rest', () => {
    expect(patchedHole({ hole_number: 1, strokes: 5, putts: 2, fairway_hit: true }, { strokes: null })).toEqual({ hole_number: 1, putts: 2, fairway_hit: true });
  });
  it('the lamps are written as they are set', () => {
    expect(patchedHole({ hole_number: 1, strokes: 4 }, { fairway_hit: true, green_in_regulation: false })).toEqual({ hole_number: 1, strokes: 4, fairway_hit: true, green_in_regulation: false });
  });
  it('drops are the penalty columns, and never change the strokes', () => {
    const hole = patchedHole({ hole_number: 1, strokes: 6 }, { drops: [{ type: 'drop', strokes: 1 }, { type: 'water', strokes: 2 }] });
    expect(hole).toEqual({ hole_number: 1, strokes: 6, penalties: ['drop', 'water'], penalty_strokes: [1, 2] });
    expect(patchedHole(hole, { drops: [{ type: 'drop', strokes: 1 }] })).toEqual({ hole_number: 1, strokes: 6, penalties: ['drop'], penalty_strokes: null });
    expect(patchedHole(hole, { drops: [] })).toEqual({ hole_number: 1, strokes: 6 });
  });
});

describe('drops from the counter', () => {
  it('plus adds a "Drop" of one stroke; minus takes the newest away', () => {
    const one = withDropAdded([]);
    expect(one).toEqual([{ type: 'drop', strokes: 1 }]);
    const two = withDropAdded([{ type: 'water', strokes: 2 }]);
    expect(two).toEqual([{ type: 'water', strokes: 2 }, { type: 'drop', strokes: 1 }]);
    expect(withDropRemoved(two)).toEqual([{ type: 'water', strokes: 2 }]);
    expect(withDropRemoved([])).toEqual([]);
  });
  it('stops at the hole’s limit', () => {
    const full = Array.from({ length: DROPS_MAX }, () => ({ type: 'drop' as const, strokes: 1 }));
    expect(withDropAdded(full)).toHaveLength(DROPS_MAX);
  });
  it('reads a hole’s drops back as rows', () => {
    expect(holeDrops({ hole_number: 1, penalties: ['drop', 'water'], penalty_strokes: [1, 2] })).toEqual([{ type: 'drop', strokes: 1 }, { type: 'water', strokes: 2 }]);
    expect(holeDrops(undefined)).toEqual([]);
  });
});

describe('totals', () => {
  const holes: PlayedHole[] = [
    { hole_number: 1, strokes: 5, putts: 2, fairway_hit: true, green_in_regulation: false },
    { hole_number: 2, strokes: 3, putts: 1, fairway_hit: true, green_in_regulation: true },
    { hole_number: 3, putts: 3, green_in_regulation: true },
    { hole_number: 10, strokes: 4, putts: 2, penalties: ['drop', 'drop'], penalty_strokes: null },
  ];
  const parOf = (h: number) => (h === 2 ? 3 : 4);
  it('a nine’s strokes over its recorded holes, null before any', () => {
    expect(nineStrokes(holes, 1, 9)).toBe(8);
    expect(nineStrokes(holes, 10, 18)).toBe(4);
    expect(nineStrokes(blank(18), 1, 9)).toBeNull();
  });
  it('the stats count recorded holes only; a par 3 has no fairway', () => {
    expect(roundStats(holes, parOf)).toEqual({ putts: 5, firHit: 1, firHoles: 3, girHit: 1, girHoles: 4, drops: 2 });
  });
});

describe('moving between holes', () => {
  it('the nines', () => {
    expect(nineOf(9)).toBe('front');
    expect(nineOf(10)).toBe('back');
    expect(nineHoles(eighteen, 'back')).toEqual([10, 11, 12, 13, 14, 15, 16, 17, 18]);
    expect(nineHoles([1, 2, 3, 4, 5, 6, 7, 8, 9], 'back')).toEqual([]);
  });
  it('next and previous stop at the card’s ends', () => {
    expect(nextHole(9, eighteen)).toBe(10);
    expect(nextHole(18, eighteen)).toBeNull();
    expect(nextHole(9, eighteen.slice(0, 9))).toBeNull();
    expect(previousHole(1, eighteen)).toBeNull();
    expect(previousHole(10, eighteen)).toBe(9);
  });
  it('the green key’s label', () => {
    expect(nextHoleLabel(6, eighteen)).toBe('Hole 7');
    expect(nextHoleLabel(18, eighteen)).toBe('Save hole 18');
    expect(nextHoleLabel(9, eighteen.slice(0, 9))).toBe('Save hole 9');
  });
  it('the keyboard: arrows move, a digit sets the score, the rest is not ours', () => {
    expect(cardKey('ArrowRight', 4, eighteen)).toEqual({ kind: 'hole', hole: 5 });
    expect(cardKey('ArrowLeft', 4, eighteen)).toEqual({ kind: 'hole', hole: 3 });
    expect(cardKey('ArrowLeft', 1, eighteen)).toBeNull();
    expect(cardKey('5', 4, eighteen)).toEqual({ kind: 'strokes', strokes: 5 });
    expect(cardKey('0', 4, eighteen)).toBeNull();
    expect(cardKey('Enter', 4, eighteen)).toBeNull();
  });
});

// Dec 2 2026 (Tom): an indoor played round is entered on the same step, and
// its putts adapt to the putting rule the round was played under.
describe('the putting rule in the one writer', () => {
  const blank = { hole_number: 4 };
  const GIMME = { mode: 'gimme' };
  const AUTO = { mode: 'auto_2' };
  const PUTT_OUT = { mode: 'putt_out' };

  it('outdoors and on Putt out nothing is added: putts are by hand', () => {
    expect(patchedHole(blank, { strokes: 5 })).toEqual({ hole_number: 4, strokes: 5 });
    expect(patchedHole(blank, { strokes: 5 }, null)).toEqual({ hole_number: 4, strokes: 5 });
    expect(patchedHole(blank, { strokes: 5 }, PUTT_OUT)).toEqual({ hole_number: 4, strokes: 5 });
  });

  it('Gimme: the patch that first records a hole starts it at 1 putt', () => {
    expect(patchedHole(blank, { strokes: 5 }, GIMME)).toEqual({ hole_number: 4, strokes: 5, putts: 1 });
  });

  it('Gimme: the golfer\'s own number stands, 0 included, before or after the score', () => {
    // changed after the start
    const started = patchedHole(blank, { strokes: 5 }, GIMME);
    expect(patchedHole(started, { putts: 2 }, GIMME).putts).toBe(2);
    expect(patchedHole(patchedHole(started, { putts: 0 }, GIMME), { strokes: 4 }, GIMME).putts).toBe(0);
    // set before the score
    expect(patchedHole({ hole_number: 4, putts: 3 }, { strokes: 5 }, GIMME).putts).toBe(3);
    // brought by the same patch (Hole by hole writes both numbers)
    expect(patchedHole(blank, { strokes: 5, putts: 2 }, GIMME).putts).toBe(2);
    // a score changed later never resets the putts
    expect(patchedHole({ hole_number: 4, strokes: 5, putts: 3 }, { strokes: 6 }, GIMME).putts).toBe(3);
  });

  it('Gimme: a hole without a score gets no putts, so nothing is invented', () => {
    expect(patchedHole(blank, { fairway_hit: true }, GIMME)).toEqual({ hole_number: 4, fairway_hit: true });
    expect(patchedHole({ hole_number: 4, strokes: 5, putts: 1 }, { strokes: null }, GIMME).strokes).toBeUndefined();
  });

  it('Auto 2: a recorded hole has 2 putts whatever is sent, never above its strokes', () => {
    expect(patchedHole(blank, { strokes: 5 }, AUTO)).toEqual({ hole_number: 4, strokes: 5, putts: 2 });
    expect(patchedHole(blank, { strokes: 5, putts: 4 }, AUTO).putts).toBe(2);
    expect(patchedHole({ hole_number: 4, strokes: 5, putts: 2 }, { putts: 0 }, AUTO).putts).toBe(2);
    expect(patchedHole(blank, { strokes: 1 }, AUTO).putts).toBe(1);
    expect(patchedHole(blank, { green_in_regulation: true }, AUTO)).toEqual({ hole_number: 4, green_in_regulation: true });
  });

  it('a hole in one on a Gimme round is one stroke: the start never exceeds it', () => {
    expect(patchedHole(blank, { strokes: 1 }, GIMME)).toEqual({ hole_number: 4, strokes: 1, putts: 1 });
  });

  it('patchPlayedHole hands the rule to the hole it patches, and to no other', () => {
    const players = [{ participant_id: 'me', hole_scores: [{ hole_number: 1, strokes: 4, putts: 3 }, { hole_number: 2 }] }];
    const next = patchPlayedHole(players, 'me', 2, { strokes: 4 }, AUTO);
    expect(next[0].hole_scores).toEqual([{ hole_number: 1, strokes: 4, putts: 3 }, { hole_number: 2, strokes: 4, putts: 2 }]);
  });
});
