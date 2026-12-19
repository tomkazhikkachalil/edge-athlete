import { describe, it, expect } from 'vitest';
import { sharedPostSummary } from '../shared-post-summary';

describe('sharedPostSummary (the two lines a shared post says about its stats in a chat)', () => {
  it('a golf round: the course and the score', () => {
    const s = sharedPostSummary({ golfRound: { course: 'Eagle Creek', gross_score: 77, par: 72, holes: 18 } });
    expect(s?.primaryLine).toContain('77');
    expect(`${s?.primaryLine} ${s?.secondaryLine}`).toContain('18H');
  });
  it('a stat line: the headline number', () => {
    const s = sharedPostSummary({ statsData: { type: 'stat_line', sport_key: 'basketball', opponent: 'Rivals', stats: { points: 28, rebounds: 9 } } });
    expect(s).not.toBeNull();
    expect(`${s?.primaryLine} ${s?.secondaryLine ?? ''}`).toMatch(/28|Rivals/);
  });
  it('a workout: its top line, never the rest time', () => {
    const s = sharedPostSummary({ statsData: { type: 'workout_session', top_line: 'Deadlift 300 lbs × 6', exercise_count: 4, total_sets: 12, rest_seconds: 900 } });
    expect(s?.primaryLine).toBe('Deadlift 300 lbs × 6');
    expect(s?.secondaryLine).toContain('4 exercises');
    expect(JSON.stringify(s)).not.toContain('900');
  });
  it('an activity: its name, distance and time', () => {
    const s = sharedPostSummary({ statsData: { type: 'activity', name: 'Evening run', distance_m: 8420, moving_s: 2710 } });
    expect(s?.primaryLine).toBe('Evening run');
    expect(s?.secondaryLine).toContain('8.42 km');
  });
  it('anything else says nothing: a payload is never printed key by key', () => {
    expect(sharedPostSummary({ statsData: { some: 'thing', sets: 3 } })).toBeNull();
    expect(sharedPostSummary({ statsData: null })).toBeNull();
    expect(sharedPostSummary({})).toBeNull();
  });
});
