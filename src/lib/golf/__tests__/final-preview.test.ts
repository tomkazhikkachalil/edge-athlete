import { describe, expect, it } from 'vitest';
import {
  WIND_RANGE_KMH,
  conditionsParts,
  courseInitials,
  coursePlace,
  courseTitle,
  finalPreviewModel,
  playedStats,
  puttingWords,
  rtgSlp,
  shortDate,
  shownNines,
  statFraction,
  type FinalPreviewInput,
  type PreviewHole,
} from '../final-preview';
import { WIND_RANGE } from '../round-steps';
import { roundMediaOrder } from '../round-media-order';
import { GROUP_SCORECARD_SELECT } from '../scorecard-transform';

const PARS: Record<number, number> = { 1: 4, 2: 3, 3: 5, 4: 4, 5: 4, 6: 3, 7: 4, 8: 5, 9: 4, 10: 4, 11: 3, 12: 5, 13: 4, 14: 4, 15: 3, 16: 4, 17: 5, 18: 4 };
const parOf = (hole: number) => PARS[hole] ?? 4;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const pars = (from: number, to: number): PreviewHole[] => range(from, to).map(n => ({ hole_number: n, strokes: parOf(n) }));

const input = (over: Partial<FinalPreviewInput> = {}): FinalPreviewInput => ({
  course: { name: 'Pine Hollow', city: 'Ottawa', region: 'ON' },
  indoor: false,
  formatLabel: 'Stroke Play',
  date: '2026-11-28',
  tee: { name: 'Blue', colour: '#2563EB', yards: 6512, rating: 69.9, slope: 118 },
  conditions: { weather: 'sunny', tempF: 52, windBand: 'light' },
  units: 'metric',
  holeNumbers: range(1, 18),
  parOf,
  players: [{ id: 'me', name: 'Tom', holes: pars(1, 18) }],
  ...over,
});

describe('the course is named once (X1)', () => {
  it('one course: its name, then the place', () => {
    expect(courseTitle({ name: 'Pine Hollow', city: 'Ottawa', region: 'ON' })).toEqual({ title: 'Pine Hollow', sub: 'Ottawa, ON' });
  });
  it('the club name equal to the course name is not repeated', () => {
    expect(courseTitle({ name: 'Pine Hollow', clubName: 'pine hollow', city: 'Ottawa', region: 'ON' })).toEqual({ title: 'pine hollow', sub: 'Ottawa, ON' });
  });
  it('a club with several courses: club first, course before the place', () => {
    expect(courseTitle({ name: 'Marshes Blue', clubName: 'The Marshes', sectionName: 'Blue', city: 'Kanata', region: 'ON' })).toEqual({ title: 'The Marshes', sub: 'Blue · Kanata, ON' });
  });
  it('takes the club off the front of "Club, Course" and "Club - Course"', () => {
    expect(courseTitle({ name: 'The Marshes, Blue', clubName: 'The Marshes', city: 'Kanata' }).sub).toBe('Blue · Kanata');
    expect(courseTitle({ name: 'The Marshes - Red', clubName: 'The Marshes' })).toEqual({ title: 'The Marshes', sub: 'Red' });
  });
  it('a two-nine combination, saved as "Club (Front & Back)", reads its nines under the club', () => {
    expect(courseTitle({ name: 'The Marshes (Blue & Red)', clubName: 'The Marshes', city: 'Kanata', region: 'ON' })).toEqual({ title: 'The Marshes', sub: 'Blue & Red · Kanata, ON' });
  });
  it('a course with another name than its club keeps both', () => {
    expect(courseTitle({ name: 'Championship', clubName: 'Eagle Creek', region: 'ON' })).toEqual({ title: 'Eagle Creek', sub: 'Championship · ON' });
  });
  it('the place: city and region, the country only when alone', () => {
    expect(coursePlace({ city: ' Ottawa ', region: 'ON', country: 'Canada' })).toBe('Ottawa, ON');
    expect(coursePlace({ country: 'Canada' })).toBe('Canada');
    expect(coursePlace({})).toBe('');
  });
  it('initials for the badge', () => {
    expect(courseInitials('Pine Hollow Golf Club')).toBe('PH');
    expect(courseInitials('the marshes')).toBe('TM');
    expect(courseInitials('Augusta')).toBe('A');
    expect(courseInitials('& Sons')).toBe('S');
    expect(courseInitials('  ')).toBe('?');
  });
});

describe('small words', () => {
  it('the short date never moves a day', () => {
    expect(shortDate('2026-11-28')).toBe('Nov 28');
    expect(shortDate('2026-01-05T23:30:00+00:00')).toBe('Jan 5');
    expect(shortDate('yesterday')).toBe('yesterday');
  });
  it('rating and slope', () => {
    expect(rtgSlp(69.9, 118)).toBe('69.9/118');
    expect(rtgSlp(71, null)).toBe('71/–');
    expect(rtgSlp(null, 128)).toBe('–/128');
    expect(rtgSlp(null, undefined)).toBeNull();
  });
  it('the putting rule', () => {
    expect(puttingWords('putt_out', 6)).toBe('Putt out');
    expect(puttingWords('gimme', 6)).toBe('Gimme inside 6 ft');
    expect(puttingWords('gimme', 9)).toBe('Gimme inside 9 ft');
    expect(puttingWords('auto_2', 6)).toBe('Auto 2 putt');
  });
  it('a stat fraction', () => {
    expect(statFraction(5, 7)).toBe('5/7');
  });
});

describe('conditions speak one unit system (X2)', () => {
  it('metric: °C with km/h', () => {
    expect(conditionsParts({ weather: 'sunny', tempF: 52, windBand: 'light', units: 'metric' })).toEqual({ sky: 'sunny', skyWord: 'Sunny', temperature: '11 °C', wind: '8 to 16 km/h' });
  });
  it('imperial: °F with mph', () => {
    expect(conditionsParts({ weather: 'partly-cloudy', tempF: 54, windBand: 'moderate', units: 'imperial' })).toEqual({ sky: 'partly-cloudy', skyWord: 'Partly cloudy', temperature: '54 °F', wind: '10 to 20 mph' });
  });
  it('never mixes: every band has both spellings, each in its own unit', () => {
    for (const band of Object.keys(WIND_RANGE)) {
      expect(WIND_RANGE[band]).toMatch(/mph$/);
      expect(WIND_RANGE_KMH[band]).toMatch(/km\/h$/);
      const metric = conditionsParts({ tempF: 50, windBand: band, units: 'metric' });
      expect(`${metric?.temperature} ${metric?.wind}`).not.toMatch(/°F|mph/);
      const imperial = conditionsParts({ tempF: 50, windBand: band, units: 'imperial' });
      expect(`${imperial?.temperature} ${imperial?.wind}`).not.toMatch(/°C|km\/h/);
    }
  });
  it('nothing recorded: no row', () => {
    expect(conditionsParts({ weather: '', tempF: null, windBand: '', units: 'metric' })).toBeNull();
    expect(conditionsParts({ weather: 'made-up', units: 'metric' })).toBeNull();
  });
  it('a part alone still shows', () => {
    expect(conditionsParts({ weather: '', tempF: 68, windBand: '', units: 'metric' })).toEqual({ sky: '', skyWord: null, temperature: '20 °C', wind: null });
  });
});

describe('the nines of the round', () => {
  it('18 holes: both', () => {
    expect(shownNines(range(1, 18)).map(n => [n.label, n.holes.length])).toEqual([['Out', 9], ['In', 9]]);
  });
  it('9 holes: only the nine played, with its label', () => {
    expect(shownNines(range(1, 9)).map(n => n.label)).toEqual(['Out']);
    expect(shownNines(range(10, 18))).toEqual([{ label: 'In', holes: range(10, 18) }]);
  });
  it('ignores what is not a hole', () => {
    expect(shownNines([3, 3, 0, 19, 2.5, 1])).toEqual([{ label: 'Out', holes: [1, 3] }]);
  });
});

describe('stats over the holes played', () => {
  it('fairways over played fairway holes, greens over played holes', () => {
    const holes: PreviewHole[] = [
      { hole_number: 1, strokes: 4, putts: 2, fairway_hit: true, green_in_regulation: true },
      { hole_number: 2, strokes: 3, putts: 1, fairway_hit: true, green_in_regulation: false }, // par 3: no fairway
      { hole_number: 3, strokes: 6, putts: 3, fairway_hit: false, green_in_regulation: false, penalties: ['drop', 'water'] },
      { hole_number: 4, putts: 2, fairway_hit: true, green_in_regulation: true }, // not played
    ];
    expect(playedStats(holes, parOf)).toEqual({ putts: 6, firHit: 1, firHoles: 2, girHit: 1, girHoles: 3, drops: 2 });
  });
  it('scores with no stat recorded: no row', () => {
    expect(playedStats(pars(1, 9), parOf)).toBeNull();
  });
  it('no hole played: no row', () => {
    expect(playedStats([{ hole_number: 1, putts: 2 }], parOf)).toBeNull();
  });
  it('putts alone are stats', () => {
    expect(playedStats([{ hole_number: 1, strokes: 4, putts: 0 }], parOf)).toEqual({ putts: 0, firHit: 0, firHoles: 1, girHit: 0, girHoles: 1, drops: 0 });
  });
});

describe('the view-model', () => {
  it('the plate of an outdoor round', () => {
    const m = finalPreviewModel(input());
    expect(m.course).toEqual({ title: 'Pine Hollow', sub: 'Ottawa, ON', initials: 'PH', logoUrl: null });
    expect(m.divider).toBe('Outdoor · Stroke Play');
    expect(m.par).toBe('Par 72');
    expect(m.date).toBe('Nov 28');
    expect(m.tee).toEqual({ name: 'Blue', colour: '#2563EB', yards: '6,512', rtgSlp: '69.9/118' });
    expect(m.conditions?.temperature).toBe('11 °C');
    expect(m.putting).toBeNull();
    expect(m.solo).toBe(true);
  });
  it('the known course par wins over the sum', () => {
    expect(finalPreviewModel(input({ par: 71 })).par).toBe('Par 71');
    expect(finalPreviewModel(input({ holeNumbers: range(1, 9) })).par).toBe('Par 36');
  });
  it('indoor: the putting rule, no weather', () => {
    const m = finalPreviewModel(input({ indoor: true, putting: { mode: 'gimme', gimmeFeet: 6 } }));
    expect(m.divider).toBe('Indoor · Stroke Play');
    expect(m.putting).toBe('Gimme inside 6 ft');
    expect(m.conditions).toBeNull();
  });
  it('outdoor with no conditions: no row', () => {
    expect(finalPreviewModel(input({ conditions: { weather: '', tempF: null, windBand: '' } })).conditions).toBeNull();
    expect(finalPreviewModel(input({ conditions: null })).conditions).toBeNull();
  });
  it('no tee: no tee tiles; a tee without numbers shows dashes', () => {
    expect(finalPreviewModel(input({ tee: null })).tee).toBeNull();
    expect(finalPreviewModel(input({ tee: { name: ' ' } })).tee).toBeNull();
    expect(finalPreviewModel(input({ tee: { name: 'White' } })).tee).toEqual({ name: 'White', colour: null, yards: '–', rtgSlp: '–' });
  });
  it('a finished player: totals per nine, score to par, no tag', () => {
    const holes = pars(1, 18).map(h => (h.hole_number === 1 ? { ...h, strokes: 3 } : h.hole_number === 12 ? { ...h, strokes: 7 } : h));
    const [p] = finalPreviewModel(input({ players: [{ id: 'me', name: 'Tom', holes }] })).players;
    expect(p.thru).toBeNull();
    expect(p.toPar).toBe('+1');
    expect(p.atOrUnderPar).toBe(false);
    expect(p.strokes).toBe(73);
    expect(p.nines.map(n => [n.label, n.total])).toEqual([['Out', 35], ['In', 38]]);
    expect(p.nines[0].cells[0]).toEqual({ hole: 1, strokes: 3, tone: 'good', mark: 'circle' });
    expect(p.nines[1].cells[2]).toEqual({ hole: 12, strokes: 7, tone: 'warn', mark: 'double-square' });
    expect(p.stats).toBeNull();
    expect(p.opens).toBe(true);
  });
  it('under par reads with a real minus and the good colour; even is E', () => {
    const under = pars(1, 9).map(h => (h.hole_number === 3 ? { ...h, strokes: 3 } : h));
    const m = finalPreviewModel(input({ holeNumbers: range(1, 9), players: [{ id: 'a', name: 'A', holes: under }, { id: 'b', name: 'B', holes: pars(1, 9) }] }));
    expect([m.players[0].toPar, m.players[0].atOrUnderPar]).toEqual(['−2', true]);
    expect([m.players[1].toPar, m.players[1].atOrUnderPar]).toEqual(['E', true]);
    expect(m.players[0].nines[0].cells[2]).toMatchObject({ tone: 'great', mark: 'double-circle' });
  });
  it('an unfinished player wears Thru N and keeps empty cells', () => {
    const m = finalPreviewModel(input({ players: [{ id: 'me', name: 'Tom', holes: pars(1, 9) }] }));
    const [p] = m.players;
    expect(p.thru).toBe(9);
    expect(p.nines[1].total).toBeNull();
    expect(p.nines[1].cells.every(c => c.strokes === null)).toBe(true);
    expect(p.nines[1].cells).toHaveLength(9);
  });
  it('a 9-hole round shows its nine alone, and nine holes finish it', () => {
    const m = finalPreviewModel(input({ holeNumbers: range(10, 18), players: [{ id: 'me', name: 'Tom', holes: pars(1, 18) }] }));
    const [p] = m.players;
    expect(p.nines.map(n => n.label)).toEqual(['In']);
    expect(p.thru).toBeNull();
    expect(p.strokes).toBe(36); // holes off the round are not counted
  });
  it('a player with no hole: no numbers, never opens', () => {
    const m = finalPreviewModel(input({ players: [{ id: 'me', name: 'Tom', holes: pars(1, 18) }, { id: 'p2', name: 'Sam', avatarUrl: 'a.jpg', holes: [{ hole_number: 1, putts: 2 }] }] }));
    expect(m.solo).toBe(false);
    expect(m.players[1]).toMatchObject({ id: 'p2', index: 1, avatarUrl: 'a.jpg', thru: null, toPar: null, strokes: null, opens: false, stats: null });
  });
  it('players keep the order given, never ranked (X3)', () => {
    const worse = pars(1, 18).map(h => ({ ...h, strokes: (h.strokes ?? 0) + 2 }));
    const m = finalPreviewModel(input({ players: [{ id: 'poster', name: 'P', holes: worse }, { id: 'b', name: 'B', holes: pars(1, 18) }, { id: 'c', name: 'C', holes: pars(1, 18) }] }));
    expect(m.players.map(p => [p.id, p.index])).toEqual([['poster', 0], ['b', 1], ['c', 2]]);
  });
  it('an ace is great whatever the par', () => {
    const [p] = finalPreviewModel(input({ players: [{ id: 'me', name: 'Tom', holes: [{ hole_number: 2, strokes: 1 }] }] })).players;
    expect(p.nines[0].cells[1]).toEqual({ hole: 2, strokes: 1, tone: 'great', mark: 'double-circle' });
    expect(p.thru).toBe(1);
  });
  it('a course with no name still has a title', () => {
    expect(finalPreviewModel(input({ course: { name: '' } })).course).toMatchObject({ title: 'Golf round', initials: 'GR' });
  });
});

describe('what the saved round must carry', () => {
  it('the select reads the conditions and the club naming', () => {
    for (const column of ['weather_conditions', 'temperature', 'wind_speed', 'club_name', 'section_name', 'country', 'total_par']) {
      expect(GROUP_SCORECARD_SELECT).toMatch(new RegExp(`(^|[\\s,])${column}\\s*,`));
    }
  });
  it('round media leads, then holes in order, then capture time (the cover is first)', () => {
    const media = [
      { id: 'h7', segment_number: 7, created_at: '2026-11-28T10:00:00Z' },
      { id: 'late', segment_number: null, created_at: '2026-11-28T12:00:00Z' },
      { id: 'h2b', segment_number: 2, created_at: '2026-11-28T09:30:00Z' },
      { id: 'h2a', segment_number: 2, created_at: '2026-11-28T09:00:00Z' },
      { id: 'early', segment_number: null, created_at: '2026-11-28T08:00:00Z' },
    ];
    expect([...media].sort(roundMediaOrder).map(m => m.id)).toEqual(['early', 'late', 'h2a', 'h2b', 'h7']);
  });
});
