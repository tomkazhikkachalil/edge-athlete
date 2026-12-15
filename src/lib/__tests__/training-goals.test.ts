import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  GOAL_KINDS,
  MAX_ACTIVE_GOALS,
  checkTarget,
  formatGoalValue,
  goalItemKey,
  goalOfRow,
  goalProgress,
  goalReached,
  goalStatusLine,
  goalStep,
  goalTitle,
  goalsForCard,
  steppedTarget,
  suggestedTarget,
  validateGoalInput,
} from '@/lib/training/goals';
import { NEXT_WEIGH_IN_LINE, convertBodyWeight, formatBodyWeight, weighInsOf, weightAtSessions, weightChangeText, weightLineState } from '@/lib/training/body';
import { MAX_PROGRESS_PHOTOS, isProgressKeyOf, photoOfRow, progressKey, progressPhotoUrl, validateTakenOn } from '@/lib/training/photos';
import { PROTECTED_PREFIXES, isProtectedPath } from '@/lib/storage-sweep';
import { settingsOfRow, validateSettingsPatch } from '@/lib/workouts/training-settings';

// Training tab redesign, Task F (Dec 15 2026): goals (migration 343), progress photos (344), weight on
// charts (345), and the body view's weight line.

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8');

describe('goal progress: (current - start) / (target - start), held between 0 and 100%', () => {
  it('a value that must rise', () => {
    expect(goalProgress(200, 250, 200)).toBe(0);
    expect(goalProgress(200, 250, 225)).toBe(50);
    expect(goalProgress(200, 250, 250)).toBe(100);
    expect(goalProgress(200, 250, 300)).toBe(100);
    expect(goalProgress(200, 250, 180)).toBe(0);
  });

  it('a time to beat: lower is better, the same formula', () => {
    // 7:00 → 6:00, now 6:30.
    expect(goalProgress(420, 360, 390)).toBe(50);
    expect(goalProgress(420, 360, 360)).toBe(100);
    expect(goalProgress(420, 360, 450)).toBe(0);
  });

  it('nothing recorded yet is 0; a lift never done starts at zero', () => {
    expect(goalProgress(0, 100, null)).toBe(0);
    expect(goalProgress(0, 100, 25)).toBe(25);
  });

  it('reached is at the target or past it, in the goal\'s direction', () => {
    expect(goalReached(250, 250, false)).toBe(true);
    expect(goalReached(250, 249.9, false)).toBe(false);
    expect(goalReached(360, 359, true)).toBe(true);
    expect(goalReached(360, 361, true)).toBe(false);
    expect(goalReached(250, null, false)).toBe(false);
  });
});

describe('a goal in words', () => {
  it('values carry their unit, always', () => {
    expect(formatGoalValue(225, 'lbs')).toBe('225 lbs');
    expect(formatGoalValue(102.5, 'kg')).toBe('102.5 kg');
    expect(formatGoalValue(12, 'reps')).toBe('12 reps');
    expect(formatGoalValue(1, 'reps')).toBe('1 rep');
    expect(formatGoalValue(405, 'time')).toBe('6:45');
    expect(formatGoalValue(4.95, 'sec')).toBe('4.95 sec');
    expect(formatGoalValue(4, 'workouts')).toBe('4 workouts');
    expect(formatGoalValue(1, 'workouts')).toBe('1 workout');
  });

  it('the line under the bar: how far to go, or "Reached"', () => {
    const goal = { state: 'active' as const, startValue: 200, targetValue: 225, current: 205 as number | null, lowerIsBetter: false, unit: 'lbs' };
    expect(goalStatusLine(goal)).toBe('20 lbs to go');
    expect(goalStatusLine({ ...goal, current: 225 })).toBe('Reached');
    expect(goalStatusLine({ ...goal, state: 'reached', current: 210 })).toBe('Reached');
    expect(goalStatusLine({ ...goal, current: null })).toBe('25 lbs to go');
    expect(goalStatusLine({ ...goal, startValue: 420, targetValue: 360, current: 375, lowerIsBetter: true, unit: 'time' })).toBe('0:15 to go');
  });

  it('titles and the four kinds', () => {
    expect(GOAL_KINDS.map(k => k.label)).toEqual(['A lift', 'A fitness test', 'Body weight', 'Workouts a week']);
    expect(goalTitle({ kind: 'lift', itemName: 'Bench Press' })).toBe('Bench Press');
    expect(goalTitle({ kind: 'body_weight', itemName: 'x' })).toBe('Body weight');
    expect(goalTitle({ kind: 'workouts_per_week', itemName: 'x' })).toBe('Workouts a week');
  });
});

describe('setting a goal', () => {
  it('the plus and minus keys step in the unit', () => {
    expect([goalStep('lbs'), goalStep('kg'), goalStep('reps'), goalStep('time'), goalStep('sec'), goalStep('workouts'), goalStep('in')]).toEqual([5, 2.5, 1, 5, 0.05, 1, 1]);
    expect(steppedTarget(225, 'lbs', 1)).toBe(230);
    expect(steppedTarget(227, 'lbs', -1)).toBe(220);
    expect(steppedTarget(5, 'lbs', -1)).toBe(5);
    expect(steppedTarget(4.95, 'sec', -1)).toBe(4.9);
  });

  it('the first target offered is one step past today, in the goal\'s direction', () => {
    expect(suggestedTarget(203, 'lbs', false)).toBe(210);
    expect(suggestedTarget(405, 'time', true)).toBe(400);
    expect(suggestedTarget(0, 'reps', false)).toBe(1);
  });

  it('a lift, a count and a "more is better" test go up; a time goes down; body weight goes either way', () => {
    expect(checkTarget('lift', 200, 225, false)).toEqual({ ok: true, lowerIsBetter: false });
    expect(checkTarget('lift', 200, 180, false).ok).toBe(false);
    expect(checkTarget('lift', 200, 200, false).ok).toBe(false);
    expect(checkTarget('test', 405, 390, true)).toEqual({ ok: true, lowerIsBetter: true });
    expect(checkTarget('test', 405, 420, true).ok).toBe(false);
    expect(checkTarget('body_weight', 180, 170, false)).toEqual({ ok: true, lowerIsBetter: true });
    expect(checkTarget('body_weight', 180, 190, false)).toEqual({ ok: true, lowerIsBetter: false });
    expect(checkTarget('workouts_per_week', 0, 4, false)).toEqual({ ok: true, lowerIsBetter: false });
  });

  it('what a POST may ask for', () => {
    const today = '2026-12-15';
    expect(validateGoalInput({ kind: 'lift', itemRef: 'bench_press', targetValue: 225 }, today)).toEqual({ ok: true, input: { kind: 'lift', itemRef: 'bench_press', targetValue: 225, targetDate: null } });
    expect(validateGoalInput({ kind: 'body_weight', itemRef: 'ignored', targetValue: 170, targetDate: '2027-03-01' }, today)).toEqual({ ok: true, input: { kind: 'body_weight', itemRef: null, targetValue: 170, targetDate: '2027-03-01' } });
    for (const bad of [null, {}, { kind: 'mile' }, { kind: 'lift', targetValue: 225 }, { kind: 'lift', itemRef: 'x', targetValue: 0 }, { kind: 'lift', itemRef: 'x', targetValue: '225' }, { kind: 'workouts_per_week', targetValue: 2.5 }, { kind: 'workouts_per_week', targetValue: 15 }, { kind: 'body_weight', targetValue: 170, targetDate: '2026-12-01' }, { kind: 'body_weight', targetValue: 170, targetDate: 'soon' }]) {
      expect(validateGoalInput(bad, today).ok, JSON.stringify(bad)).toBe(false);
    }
  });

  it('one active goal per item', () => {
    expect(goalItemKey('lift', 'bench_press')).toBe('lift:bench_press');
    expect(goalItemKey('body_weight', null)).toBe('body_weight:');
    expect(read('database/migrations/343_training_goals.sql')).toMatch(/CREATE UNIQUE INDEX IF NOT EXISTS uq_training_goals_active_item ON public\.training_goals \(profile_id, kind, COALESCE\(item_ref, ''\)\) WHERE state = 'active';/);
  });
});

describe('the goals card', () => {
  const g = (id: string, state: 'active' | 'reached' | 'removed', createdAt: string, reachedAt: string | null = null) => ({ id, state, createdAt, reachedAt });

  it('three active goals at most, newest first, then the latest reached; a removed goal is never listed', () => {
    expect(MAX_ACTIVE_GOALS).toBe(3);
    const list = [g('a', 'active', '2026-01-01'), g('b', 'active', '2026-03-01'), g('r1', 'reached', '2026-01-05', '2026-02-01'), g('x', 'removed', '2026-04-01'), g('c', 'active', '2026-02-01'), g('r2', 'reached', '2026-01-02', '2026-03-01')];
    expect(goalsForCard(list).map(x => x.id)).toEqual(['b', 'c', 'a', 'r2', 'r1']);
  });

  it('a row reads as a goal', () => {
    const goal = goalOfRow({ id: 'g', kind: 'test', item_ref: 'mile_run', item_name: '1-Mile Run', record_kind: null, unit: 'time', start_value: '420', target_value: '360', lower_is_better: true, target_date: '2027-01-31', state: 'active', created_at: 'c', reached_at: null }, 390);
    expect(goal).toMatchObject({ kind: 'test', itemRef: 'mile_run', startValue: 420, targetValue: 360, lowerIsBetter: true, targetDate: '2027-01-31', state: 'active', current: 390 });
  });
});

describe('goals are the athlete\'s alone, on the server', () => {
  const route = read('src/app/api/training/goals/route.ts');
  const server = read('src/lib/training/goals-server.ts');

  it('the table is server only', () => {
    const sql = read('database/migrations/343_training_goals.sql');
    expect(sql).toMatch(/ALTER TABLE public\.training_goals ENABLE ROW LEVEL SECURITY;/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.training_goals FROM PUBLIC, anon, authenticated;/);
    expect(sql).not.toMatch(/CREATE POLICY/);
  });

  it('another athlete\'s goals are read only by someone the server answers as the owner; a write is always the session\'s own', () => {
    expect(route).toMatch(/if \(!access\.ok \|\| access\.audience !== 'owner'\) return NextResponse\.json\(\{ error: 'Profile not found' \}, \{ status: 404/);
    expect(route).toMatch(/createGoal\(admin, user\.id, validated\.input, weekStart\)/);
    expect(read('src/app/api/training/goals/[id]/route.ts')).toMatch(/removeGoal\(getSupabaseAdmin\(\), user\.id, id\)/);
  });

  it('the start value, the unit and the direction are the server\'s; a removed goal keeps its row', () => {
    expect(server).toMatch(/start_value: start,/);
    expect(server).toMatch(/unit: option\.unit,/);
    expect(server).toMatch(/\.update\(\{ state: 'removed', removed_at: new Date\(\)\.toISOString\(\) \}\)/);
    expect(server).not.toMatch(/from\('training_goals'\)\s*\.delete\(/);
  });
});

describe('the weight line (the existing body metrics history, no second table)', () => {
  const entry = (recorded_at: string, value_display: string | null, unit: string, value: number | null = null, metric_key = 'weight') => ({ metric_key, value, value_display, unit, recorded_at });

  it('weigh-ins oldest first, in the unit of the latest', () => {
    const list = weighInsOf([entry('2026-12-14', '178', 'lbs'), entry('2026-11-15', '181', 'lbs'), entry('2026-12-01', '72', 'in', null, 'height'), entry('2026-10-01', null, 'lbs', 183)]);
    expect(list.map(w => [w.at, w.value, w.unit])).toEqual([['2026-10-01', 183, 'lbs'], ['2026-11-15', 181, 'lbs'], ['2026-12-14', 178, 'lbs']]);
    const mixed = weighInsOf([entry('2026-11-15', '180', 'lbs'), entry('2026-12-14', '80', 'kg')]);
    expect(mixed.map(w => [w.value, w.unit])).toEqual([[81.6, 'kg'], [80, 'kg']]);
  });

  it('one weigh-in is a single point with its words; a second makes a line', () => {
    expect([weightLineState(0), weightLineState(1), weightLineState(2), weightLineState(9)]).toEqual(['none', 'point', 'line', 'line']);
    expect(NEXT_WEIGH_IN_LINE).toBe('Your line starts with the next weigh in');
  });

  it('the change from the first to the latest, with its unit', () => {
    const w = (value: number, at = '2026-01-01') => ({ at, value, unit: 'lbs' });
    expect(weightChangeText([w(181), w(178)])).toBe('Down 3 lbs');
    expect(weightChangeText([w(178), w(181.5)])).toBe('Up 3.5 lbs');
    expect(weightChangeText([w(178), w(178)])).toBe('Same');
    expect(weightChangeText([w(178)])).toBeNull();
    expect(formatBodyWeight(80.46, 'kg')).toBe('80.5 kg');
    expect(convertBodyWeight(10, 'stone', 'lbs')).toBe(140);
  });

  it('on a lift\'s chart: the weigh-in that held on each session\'s day; none before the first', () => {
    const weighIns = [{ at: '2026-11-15', value: 181, unit: 'lbs' }, { at: '2026-12-14', value: 178, unit: 'lbs' }];
    expect(weightAtSessions(weighIns, ['2026-11-01T18:00:00.000Z', '2026-11-15T09:00:00.000Z', '2026-12-01T18:00:00.000Z', '2026-12-15T18:00:00.000Z'])).toEqual([null, 181, 181, 178]);
    expect(weightAtSessions([], ['2026-12-15T18:00:00.000Z'])).toEqual([null]);
  });

  it('the setting is stored (345): only a saved true is on, and it travels alone in a PATCH', () => {
    expect(settingsOfRow({ weight_on_charts: true }, false).weightOnCharts).toBe(true);
    expect(settingsOfRow({}, false).weightOnCharts).toBe(false);
    expect(settingsOfRow(null, false).weightOnCharts).toBe(false);
    expect(validateSettingsPatch({ weightOnCharts: true })).toEqual({ ok: true, patch: { weightOnCharts: true } });
    expect(validateSettingsPatch({ weightOnCharts: 'yes' }).ok).toBe(false);
    expect(read('database/migrations/345_weight_on_charts.sql')).toMatch(/ALTER TABLE public\.training_settings ADD COLUMN IF NOT EXISTS weight_on_charts boolean NOT NULL DEFAULT false;/);
  });
});

describe('progress photos are the athlete\'s alone', () => {
  const id = '3f0c8a52-5b7e-4f0e-9a51-2c1d7e9b4a10';

  it('a photo\'s file is in the athlete\'s own private folder, which the weekly sweep never deletes', () => {
    expect(progressKey(id, 'abc-123', 'jpg')).toBe(`progress/${id}/abc-123.jpg`);
    expect(isProgressKeyOf(`progress/${id}/abc-123.jpg`, id)).toBe(true);
    for (const bad of [`progress/${id}/../x.jpg`, `progress/other/abc.jpg`, `posts/${id}/abc.jpg`, `progress/${id}/abc.mp4`, `progress/${id}/a/b.jpg`, null, 7]) expect(isProgressKeyOf(bad, id), String(bad)).toBe(false);
    expect(PROTECTED_PREFIXES).toContain('progress/');
    expect(isProtectedPath(`progress/${id}/abc-123.jpg`)).toBe(true);
  });

  it('the day is a real day, today or earlier', () => {
    expect(validateTakenOn('2026-12-15', '2026-12-15')).toBe('2026-12-15');
    expect(validateTakenOn('2026-12-16', '2026-12-15')).toBeNull();
    expect(validateTakenOn('2026-02-30', '2026-12-15')).toBeNull();
    expect(validateTakenOn('12/15/2026', '2026-12-15')).toBeNull();
    expect(validateTakenOn(null, '2026-12-15')).toBeNull();
  });

  it('a photo is read from its own route and never carries a storage address', () => {
    expect(photoOfRow({ id: 'p1', taken_on: '2026-12-15' })).toEqual({ id: 'p1', takenOn: '2026-12-15', url: '/api/training/photos/p1/file' });
    expect(progressPhotoUrl('p1')).not.toMatch(/storage|supabase|progress\//);
    expect(MAX_PROGRESS_PHOTOS).toBe(200);
  });

  it('the table is server only', () => {
    const sql = read('database/migrations/344_progress_photos.sql');
    expect(sql).toMatch(/ALTER TABLE public\.progress_photos ENABLE ROW LEVEL SECURITY;/);
    expect(sql).toMatch(/REVOKE ALL ON TABLE public\.progress_photos FROM PUBLIC, anon, authenticated;/);
    expect(sql).not.toMatch(/CREATE POLICY/);
  });

  it('every route takes the profile from the session, never from the request; a supervised profile is refused', () => {
    const list = read('src/app/api/training/photos/route.ts');
    const one = read('src/app/api/training/photos/[id]/route.ts');
    const file = read('src/app/api/training/photos/[id]/file/route.ts');
    for (const source of [list, one, file]) {
      expect(source).not.toMatch(/profileId|targetProfileId|resolveActingProfile|getProfileRole|platformRoleFor/);
    }
    expect(list).toMatch(/if \(await isSupervisedProfile\(admin, user\.id\)\) return NextResponse\.json\(\{ error: SUPERVISED_PHOTOS_MESSAGE \}, \{ status: 403/);
    expect(list).toMatch(/addProgressPhoto\(admin, user\.id, body\?\.path, takenOn\)/);
    expect(one).toMatch(/deleteProgressPhoto\(getSupabaseAdmin\(\), user\.id, id\)/);
    expect(file).toMatch(/progressPhotoPath\(admin, user\.id, id\)/);
    expect(file).toMatch(/headers\.set\('Cache-Control', 'private, no-store'\)/);
    // The picture is not served by the signed media proxy (its links can be passed on, and a moderator may open them).
    expect(read('src/lib/media/token.ts')).not.toMatch(/progress/);
  });

  it('no feed, search, profile or public code reads the table', () => {
    const readers = ['src/lib/training/photos-server.ts', 'src/lib/account-deletion.ts', 'src/app/api/account/export/route.ts'];
    expect(read(readers[0])).toMatch(/from\('progress_photos'\)/);
    for (const path of ['src/app/api/posts/route.ts', 'src/app/api/search/route.ts', 'src/app/api/public/profile/route.ts', 'src/app/api/profile/route.ts']) {
      expect(read(path), path).not.toMatch(/progress_photos/);
    }
  });

  it('the photos leave with the account: the rows and the files', () => {
    const deletion = read('src/lib/account-deletion.ts');
    expect(deletion).toMatch(/from\('progress_photos'\)\.select\('storage_path'\)\.eq\('profile_id', userId\)/);
    expect(deletion).toMatch(/mustDelete\('progress_photos', 'profile_id'\)/);
    expect(deletion).toMatch(/mustDelete\('training_goals', 'profile_id'\)/);
  });
});
