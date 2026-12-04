import { describe, it, expect } from 'vitest';
import { familyWatchAllows, hidesLocation, liveLocationOf, liveWatchOf, roundStamp, stripScorecardLocation } from '../live';

describe('live event controls', () => {
  it('nothing saved is today: everyone, live, nothing stamped', () => {
    expect(liveWatchOf(null)).toBe('everyone');
    expect(liveLocationOf(undefined)).toBe('live');
    expect(roundStamp({ watch: 'everyone', location: 'live' }, 'public')).toBeNull();
    expect(roundStamp({ watch: 'everyone', location: 'live' }, undefined)).toBeNull();
  });
  it('a restricted round is participants only while live and remembers what to go back to', () => {
    expect(roundStamp({ watch: 'managers', location: 'live' }, undefined)).toEqual({
      visibility: 'participants_only', family_live_watch: 'managers', family_live_location: null, family_live_restore: 'public',
    });
    expect(roundStamp({ watch: 'nobody', location: 'hidden' }, 'public')).toEqual({
      visibility: 'participants_only', family_live_watch: 'nobody', family_live_location: 'hidden', family_live_restore: 'public',
    });
  });
  it('a round the athlete made private stays as they made it', () => {
    expect(roundStamp({ watch: 'fans', location: 'live' }, 'private')).toEqual({
      visibility: 'private', family_live_watch: null, family_live_location: null, family_live_restore: null,
    });
  });
  it('location alone does not change who can watch', () => {
    expect(roundStamp({ watch: 'everyone', location: 'after' }, 'public')).toEqual({
      visibility: 'public', family_live_watch: null, family_live_location: 'after', family_live_restore: null,
    });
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
    expect(out.group_post).toEqual({ id: 'g', title: 'Golf round', location: null, status: 'active' });
    expect(out.golf_data).toEqual({ course_name: null, course_id: null, course: null, course_composition: null, weather_conditions: null, temperature: null, wind_speed: null, holes_played: 18 });
    expect(out.participants).toEqual([1]);
  });
});
