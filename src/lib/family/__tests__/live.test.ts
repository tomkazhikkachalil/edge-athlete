import { readFileSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from 'vitest';
import { familyWatchAllows, hiddenGameTitle, hidesLocation, liveLocationOf, liveWatchOf, mayWatchLive, scorecardForViewer, stripScorecardLocation, LIVE_LOCATION_LABEL, LIVE_LOCATION_LINE, LIVE_WATCH_LINE } from '../live';

describe('live event controls', () => {
  it('nothing saved is today: everyone, live', () => {
    expect(liveWatchOf(null)).toBe('everyone');
    expect(liveLocationOf(undefined)).toBe('live');
  });
  it('a course kept back closes the row; everyone may still watch through the gate', () => {
    const stranger = { isManager: false, isFan: false };
    expect(familyWatchAllows(null, stranger, 'public')).toBe(true);
    expect(familyWatchAllows(null, stranger, null)).toBe(false);
    expect(familyWatchAllows('managers', stranger, 'public')).toBe(false);
  });
  it('who gets in while it is live', () => {
    const fan = { isManager: false, isFan: true };
    const manager = { isManager: true, isFan: false };
    const stranger = { isManager: false, isFan: false };
    expect([familyWatchAllows('managers', manager), familyWatchAllows('managers', fan)]).toEqual([true, false]);
    expect([familyWatchAllows('fans', manager), familyWatchAllows('fans', fan), familyWatchAllows('fans', stranger)]).toEqual([true, true, false]);
    expect([familyWatchAllows('nobody', manager), familyWatchAllows(null, manager)]).toEqual([false, false]);
  });
  it('the course: hidden always, after only while live', () => {
    expect([hidesLocation('hidden', true), hidesLocation('hidden', false)]).toEqual([true, true]);
    expect([hidesLocation('after', true), hidesLocation('after', false)]).toEqual([true, false]);
    expect(hidesLocation(null, true)).toBe(false);
  });
  it('strips every place the course shows through, and nothing else', () => {
    const out = stripScorecardLocation({
      group_post: { id: 'g', title: 'Golf at Pine Hills', location: 'Pine Hills', status: 'active' },
      golf_data: { course_name: 'Pine Hills', course_id: 'c', course: { lat: 1, lng: 2 }, course_composition: {}, weather_conditions: 'sunny', temperature: 20, wind_speed: 5, holes_played: 18 },
      participants: [1],
    });
    expect(out.group_post).toEqual({ id: 'g', title: 'Game', location: null, status: 'active' });
    expect(out.golf_data).toEqual({ course_name: null, course_id: null, course: null, course_composition: null, weather_conditions: null, temperature: null, wind_speed: null, holes_played: 18 });
    expect(out.participants).toEqual([1]);
  });
});

describe('the stamp is the database\'s own (329)', () => {
  // group_posts is writable from the browser by its creator: the triggers,
  // not the route, are what a managed athlete cannot get around.
  const sql = readFileSync(join(process.cwd(), 'database/migrations/329_family_schedule_live.sql'), 'utf8');
  it('a browser can never write the three family columns, on insert or update', () => {
    expect(sql).toContain('CREATE TRIGGER family_live_stamp BEFORE INSERT ON public.group_posts');
    // Every update, not a column list: a write that names only the family columns must be caught too.
    expect(sql).toContain('CREATE TRIGGER family_live_restore BEFORE UPDATE ON public.group_posts FOR EACH ROW');
    for (const col of ['family_live_watch', 'family_live_location', 'family_live_restore']) {
      expect(sql).toContain(`NEW.${col} := OLD.${col};`);
      expect(sql).toContain(`NEW.${col} := NULL;`);
    }
    expect(sql.match(/caller IN \('authenticated', 'anon'\)/g)).toHaveLength(2);
  });
  it('the insert trigger reads the settings itself and leaves a private round alone', () => {
    expect(sql).toContain("WHERE s.profile_id = NEW.creator_id AND p.supervision_state = 'supervised'");
    expect(sql).toContain("IF COALESCE(NEW.visibility, 'public') = 'public' THEN");
    expect(sql).toMatch(/family_live_stamp\(\)[\s\S]*?SECURITY DEFINER\s+SET search_path TO ''/);
  });
});

describe('live limits are per game, for every sport', () => {
  const stranger = { isSelf: false, isManager: false, isFan: false, isPlayer: false };
  it('a shared game: who may see the athlete in it while it is live', () => {
    expect(mayWatchLive('everyone', stranger)).toBe(true);
    for (const w of ['fans', 'managers', 'nobody'] as const) expect(mayWatchLive(w, stranger)).toBe(false);
    expect(mayWatchLive('fans', { ...stranger, isFan: true })).toBe(true);
    expect(mayWatchLive('managers', { ...stranger, isFan: true })).toBe(false);
    // The athlete, a manager and anyone playing in the same game always may.
    for (const w of ['fans', 'managers', 'nobody'] as const) {
      expect(mayWatchLive(w, { ...stranger, isSelf: true })).toBe(true);
      expect(mayWatchLive(w, { ...stranger, isManager: true })).toBe(true);
      expect(mayWatchLive(w, { ...stranger, isPlayer: true })).toBe(true);
    }
  });
  it('no wording names a sport', () => {
    const words = [...Object.values(LIVE_WATCH_LINE), ...Object.values(LIVE_LOCATION_LINE), ...Object.values(LIVE_LOCATION_LABEL), hiddenGameTitle(), hiddenGameTitle('  ')].join(' ').toLowerCase();
    for (const golf of ['golf', 'round', 'course', 'hole', 'tee']) expect(words).not.toContain(golf);
    expect(hiddenGameTitle('Basketball')).toBe('Basketball game');
  });
  it('an embedded card keeps the place from someone who did not play', () => {
    const card = (stamp: string | null) => ({
      group_post: { id: 'g', creator_id: 'kid', title: 'Golf at Pine Hills', location: 'Pine Hills', family_live_location: stamp },
      golf_data: { course_name: 'Pine Hills' },
      participants: [{ participant: { profile_id: 'kid' } }, { participant: { profile_id: 'pal' } }],
    });
    // hidden: after the game too. after: only while live. Nothing stamped: untouched.
    expect(scorecardForViewer(card('hidden'), 'fan', false).golf_data.course_name).toBeNull();
    expect(scorecardForViewer(card('hidden'), null, false).group_post.title).toBe('Game');
    expect(scorecardForViewer(card('after'), 'fan', true).golf_data.course_name).toBeNull();
    expect(scorecardForViewer(card('after'), 'fan', false).golf_data.course_name).toBe('Pine Hills');
    expect(scorecardForViewer(card(null), 'fan', true).golf_data.course_name).toBe('Pine Hills');
    for (const player of ['kid', 'pal']) expect(scorecardForViewer(card('hidden'), player, true).golf_data.course_name).toBe('Pine Hills');
  });
});
