import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { averageTone, bestAndToughest, courseKeyOf, golfCourseHistory, golfCourses, golfListed, holeAverages, parseCourseKey, traceCode, traceOfCode, type GolfHoleRow, type GolfRound } from '../sport-profile/golf-rules';
import { parseSportView } from '../sport-profile/view';

// The after-the-round spec (Dec 10 2026): courses played (A9), a course's
// history (A10), hole averages (A11), and the round trace as it travels (A1).
const hole = (n: number, par: number, strokes: number | null): GolfHoleRow => ({ n, par, strokes, putts: null, fairway: null, green: null, penalties: 0 });
const round = (id: string, date: string, extra: Partial<GolfRound> = {}): GolfRound => ({ id, date, course: 'Eagle Creek', location: 'Ottawa', tee: 'White', holes: 18, type: 'outdoor', par: 72, gross: 80, complete: true, hidden: false, courseId: null, holeRows: [], ...extra });
const ID = '11111111-2222-3333-4444-555555555555';

const rounds: GolfRound[] = [
  round('a', '2025-06-01', { gross: 84, holeRows: [hole(1, 4, 5), hole(2, 3, 3), hole(3, 5, 7)] }),
  round('b', '2026-06-01', { gross: 78, course: ' eagle creek ', holeRows: [hole(1, 4, 4), hole(2, 3, 2), hole(3, 5, 6)] }),
  round('h', '2026-07-01', { gross: 72, hidden: true, holeRows: [hole(1, 4, 3), hole(2, 3, 3)] }),
  round('c', '2026-08-01', { gross: 90, course: 'Pine Ridge', courseId: ID }),
  round('d', '2026-08-02', { gross: 88, course: 'Pine Ridge GC', courseId: ID }),
  round('n', '2026-09-01', { gross: 40, holes: 9, par: 36, course: 'Pine Ridge' }),
];

describe('which course a round belongs to', () => {
  it('the catalogue course when there is one, else the name as typed (no case, no outer spaces)', () => {
    expect(courseKeyOf(ID, 'Pine Ridge')).toBe(ID);
    expect(courseKeyOf(null, '  Eagle Creek ')).toBe('n:eagle creek');
    expect(courseKeyOf(undefined, 'Eagle Creek')).toBe('n:eagle creek');
  });
  it('a typed name is read loosely: capitals, spaces and punctuation are not a second course; different words are (Tom, Dec 10 2026)', () => {
    const same = ['Pine Ridge', 'pine  ridge', ' PINE RIDGE. ', 'Pine-Ridge', 'pine ridge,'];
    expect(new Set(same.map(n => courseKeyOf(null, n)))).toEqual(new Set(['n:pine ridge']));
    expect(courseKeyOf(null, 'St. Andrews')).toBe(courseKeyOf(null, 'st andrews'));
    expect(courseKeyOf(null, "Devil's Paintbrush")).toBe(courseKeyOf(null, 'Devils Paintbrush'));
    expect(courseKeyOf(null, 'Pine Ridge G.C.')).toBe('n:pine ridge gc');
    expect(courseKeyOf(null, 'Pine Ridge GC')).not.toBe(courseKeyOf(null, 'Pine Ridge'));
    expect(courseKeyOf(null, 'Club de Golf Héritage')).toBe('n:club de golf héritage');
    // A name of marks only keeps its own spelling, and its address still opens.
    expect(courseKeyOf(null, ' ?? ')).toBe('n:??');
    expect(parseCourseKey('n:??')).toBe('n:??');
    // The key a round gets is the key its address parses to, and the page address's own cleaner agrees.
    for (const n of [...same, 'St. Andrews', "Devil's Paintbrush", 'Pine Ridge G.C.', 'Club de Golf Héritage', ' ?? ']) {
      const key = courseKeyOf(null, n);
      expect(parseCourseKey(key)).toBe(key);
      expect(parseCourseKey(`n:${n}`)).toBe(key);
      expect(parseSportView(new URLSearchParams({ course: `n:${n}` })).course).toBe(key);
    }
  });
  it('the address is cleaned, never trusted', () => {
    expect(parseCourseKey(ID)).toBe(ID);
    expect(parseCourseKey('n:  Eagle\n Creek ')).toBe('n:eagle creek');
    for (const bad of [null, '', 'eagle creek', 'n:', 'n:   ', '1234']) expect(parseCourseKey(bad)).toBeNull();
    expect(parseCourseKey(`n:${'x'.repeat(300)}`)).toHaveLength(122);
  });
});

describe('courses played (A9)', () => {
  it('one row per course, all time: a hidden round counts and is never in the line or the last date', () => {
    const rows = golfCourses(rounds);
    expect(rows.map(r => [r.key, r.course, r.rounds])).toEqual([
      ['n:eagle creek', 'Eagle Creek', 3],
      [ID, 'Pine Ridge GC', 2], // one catalogue course however it was spelled; the latest spelling names it
      ['n:pine ridge', 'Pine Ridge', 1], // typed by hand: its own course
    ]);
    const eagle = rows[0];
    expect(eagle.best18).toBe(72); // the hidden round holds the best: counted
    expect(eagle.last).toBe('2026-06-01'); // never the hidden round's date
    expect(eagle.series).toEqual([12, 6]); // oldest first, listed rounds only
    expect(golfCourses(rounds, true)[0].series).toEqual([12, 6, 0]);
    expect(golfCourses(rounds, true)[0].last).toBe('2026-07-01');
    expect(rows[2].best9).toBe(40);
    expect(rows[2].best18).toBeNull();
  });
  it('a listed round says which course it is and carries its trace', () => {
    const listed = golfListed(rounds, false);
    expect(listed.find(r => r.id === 'c')!.courseKey).toBe(ID);
    expect(listed.find(r => r.id === 'b')!.courseKey).toBe('n:eagle creek');
    expect(listed.find(r => r.id === 'b')!.trace).toBe(`546${'.'.repeat(15)}`);
    expect(listed.find(r => r.id === 'c')!.trace).toBeNull();
    expect(listed.every(r => !('courseId' in r))).toBe(true);
  });
});

describe('the round trace as it travels (A1)', () => {
  it('18 characters: strokes over par plus 5, a dot for a hole with no score', () => {
    const code = traceCode([hole(1, 4, 4), hole(2, 5, 3), hole(3, 3, 9), hole(18, 4, 5), hole(4, 4, null)]);
    expect(code).toBe(`539${'.'.repeat(14)}6`);
    expect(traceCode([])).toBeNull();
    expect(traceCode([hole(1, 4, null)])).toBeNull();
    const back = traceOfCode(code);
    expect(back).toHaveLength(18);
    expect(back[0]).toEqual({ strokes: 4, par: 4 });
    expect(back[1]).toEqual({ strokes: 2, par: 4 });
    expect(back[2]).toEqual({ strokes: 8, par: 4 });
    expect(back[3]).toBeNull();
    for (const bad of [null, undefined, '', '12', 'x'.repeat(18)]) expect(traceOfCode(bad)).toEqual([]);
  });
});

describe('a course\'s history (A10, A11)', () => {
  const eagle = rounds.filter(r => courseKeyOf(r.courseId, r.course) === 'n:eagle creek');
  it('hole averages: every round that scored the hole, a hidden one included', () => {
    const avgs = holeAverages(eagle);
    expect(avgs).toEqual([
      { n: 1, par: 4, avg: 0, played: 3 }, // +1, E, −1
      { n: 2, par: 3, avg: -0.33, played: 3 }, // E, −1, E
      { n: 3, par: 5, avg: 1.5, played: 2 }, // +2, +1
    ]);
    expect(bestAndToughest(avgs)).toEqual({ best: avgs[1], toughest: avgs[2] });
    expect(bestAndToughest(avgs.slice(0, 1))).toBeNull();
    expect(holeAverages([])).toEqual([]);
  });
  it('an average\'s colour: green at even or better, plain under 0.75, yellow under 1.25, red above', () => {
    expect([-0.2, 0, 0.5, 0.75, 1.24, 1.25, 2].map(averageTone)).toEqual(['good', 'good', 'text', 'warn', 'warn', 'danger', 'danger']);
  });
  it('the fold: totals and years count every round; the first round is the first LISTED one', () => {
    const h = golfCourseHistory('n:eagle creek', eagle)!;
    expect(h.course).toBe('Eagle Creek');
    expect(h.par).toBe(72);
    expect(h.totals.rounds).toBe(3);
    expect(h.totals.best18).toEqual({ gross: 72, roundId: null, date: '2026-07-01' });
    expect(h.first).toEqual({ date: '2025-06-01', toPar: 12 });
    expect(h.byYear).toEqual([
      { year: '2026', rounds: 2, avg18: 75, toPar18: 3, best18: 72, best9: null },
      { year: '2025', rounds: 1, avg18: 84, toPar18: 12, best18: 84, best9: null },
    ]);
    expect(h.holeAvg).toHaveLength(3);
    expect(golfCourseHistory('n:nowhere', [])).toBeNull();
    // A course whose every round is hidden has no first round for anyone else.
    expect(golfCourseHistory('x', [round('z', '2026-01-01', { hidden: true })])!.first).toBeNull();
    expect(golfCourseHistory('x', [round('z', '2026-01-01', { hidden: true })], true)!.first).toEqual({ date: '2026-01-01', toPar: 8 });
  });
});

describe('the reader and the route', () => {
  const reader = readFileSync(join(__dirname, '../sport-profile/golf-profile-server.ts'), 'utf8');
  const route = readFileSync(join(__dirname, '../../app/api/profile/[profileId]/sport-profile/route.ts'), 'utf8');
  it('the course page folds over every round and sends holes only for the rounds the viewer may list', () => {
    expect(reader).toContain('courses: golfCourses(rounds, seesHidden)');
    const course = reader.slice(reader.indexOf('export async function readGolfCourse'), reader.indexOf('export const GOLF_MEDIA_MAX'));
    expect(course).toContain('golfCourseHistory(key, at.map(r => toRound(r, holes)), seesHidden)');
    expect(course).toContain('Object.fromEntries(listed.map(r => [r.id, holes.get(r.id) ?? []]))');
    expect(course).toContain('seesHidden || r.profile_hidden_at === null');
    // Official (Tom, Dec 10 2026): asked for the rounds this viewer may list, never a hidden one a visitor cannot see.
    expect(course).toContain('officialRounds(admin, listed)');
    expect(route).toContain('official: course.official');
    const page = readFileSync(join(__dirname, '../../components/sport-profile/golf/CourseLevel.tsx'), 'utf8');
    expect(page).toContain("ready.official.includes(r.id) ? ['Official'] : []");
  });
  it('the course answer sits behind the same gate as the rest of the sport profile', () => {
    expect(route.indexOf('sportProfileViewer(admin')).toBeLessThan(route.indexOf('parseCourseKey(request'));
    expect(route).toContain('readGolfCourse(admin, profileId, courseKey, seesHidden)');
  });
});
