import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { ActivityView } from '../activities/visibility';
import { decodeCursor } from '../activities/read-server';
import { calendarEntryOf, calendarWorkout } from '../training/calendar-entry';
import { HISTORY_PAGE, parseHistoryBefore } from '../training/history';
import { listTrainingHistory } from '../training/history-server';
import { listTrainingPosts, TRAINING_POSTS_PAGE } from '../training/posts-server';
import { projectWorkoutForVisitor } from '../workouts/visitor-projection';
import type { ServerWorkoutSession } from '../workouts/serialize';

// Past workouts (Dec 17 2026): the Calendar shows one month, so everything before it is listed under it,
// and the training posts no longer stop at twenty.

const src = (p: string) => readFileSync(join(process.cwd(), 'src', p), 'utf8');
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

type Row = Record<string, unknown>;
/** A stand-in for the query builder: it applies the filters the readers use to rows in memory. */
function fakeAdmin(tables: Record<string, Row[]>): SupabaseClient {
  const from = (table: string) => {
    let rows = [...(tables[table] ?? [])];
    let limit = Infinity;
    let head = false;
    const column = table === 'posts' ? 'created_at' : 'started_at';
    const q = {
      select: (_: string, o?: { head?: boolean }) => { head = o?.head === true; return q; },
      eq: (c: string, v: unknown) => { if (!c.includes('.')) rows = rows.filter(r => r[c] === v); return q; },
      is: (c: string, v: unknown) => { rows = rows.filter(r => (r[c] ?? null) === v); return q; },
      not: (c: string) => { rows = rows.filter(r => (r[c] ?? null) !== null); return q; },
      lt: (c: string, v: string) => { rows = rows.filter(r => Date.parse(r[c] as string) < Date.parse(v)); return q; },
      or: (f: string) => {
        const [, at, id] = /\.lt\."([^"]+)",and\([a-z_]+\.eq\."[^"]+",id\.lt\.([0-9a-f-]+)\)/.exec(f)!;
        rows = rows.filter(r => (r[column] as string) < at || (r[column] === at && (r.id as string) < id));
        return q;
      },
      order: () => q,
      limit: (n: number) => { limit = n; return q; },
      then: (done: (v: unknown) => unknown) => {
        const sorted = [...rows].sort((a, b) => ((b[column] as string).localeCompare(a[column] as string)) || (b.id as string).localeCompare(a.id as string));
        return Promise.resolve(head ? { data: null, count: rows.length, error: null } : { data: sorted.slice(0, limit), error: null }).then(done);
      },
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const workout = (n: number, startedAt: string, extra: Row = {}) => ({ id: uuid(n), profile_id: 'p', status: 'completed', title: `W${n}`, started_at: startedAt, ended_at: startedAt, duration_seconds: 1800, share_decided_at: startedAt, profile_hidden_at: null, exercises: [], ...extra });

describe('?before=', () => {
  it('takes a strict instant, in any offset, and nothing else', () => {
    expect(parseHistoryBefore('2026-12-01T05:00:00.000Z')).toBe('2026-12-01T05:00:00.000Z');
    expect(parseHistoryBefore('2026-12-01T00:00:00-05:00')).toBe('2026-12-01T05:00:00.000Z');
    for (const bad of [null, undefined, '', '2026-12-01', 'yesterday', '2026-13-01T00:00:00Z', '2026-12-01T05:00:00Z,id.gt.0']) expect(parseHistoryBefore(bad)).toBeNull();
  });

  it('walking the pages gives every session before the month once, none from it, and never a hidden or undecided one', async () => {
    const before = '2026-12-01T05:00:00.000Z';
    const at = (i: number) => new Date(Date.parse(before) - (i + 1) * 36 * 3_600_000).toISOString();
    const old = Array.from({ length: 45 }, (_, i) => workout(i + 1, at(i)));
    const admin = fakeAdmin({
      workout_sessions: [
        ...old,
        workout(100, before), // the month's first midnight is the month's
        workout(101, '2026-12-14T15:00:00.000Z'),
        workout(102, at(2), { profile_hidden_at: at(2) }),
        workout(103, at(3), { share_decided_at: null }),
        workout(104, at(4), { status: 'active' }),
      ],
      activities: [],
    });
    const seen: string[] = [];
    let cursor: ReturnType<typeof decodeCursor> = null;
    for (let page = 0; page < 10; page++) {
      const read = await listTrainingHistory(admin, 'p', 'visitor' as never, 'all', cursor, before);
      if (!read.ok) throw new Error('read failed');
      seen.push(...read.items.map(i => i.id));
      if (!read.next) break;
      expect(read.items).toHaveLength(HISTORY_PAGE);
      cursor = decodeCursor(read.next);
    }
    expect(seen).toEqual(old.map(w => w.id));
  });

  it('the route refuses anything that is not an instant, behind the same gate', () => {
    const route = src('app/api/profile/[profileId]/training/history/route.ts');
    expect(route).toContain("if (rawBefore && !before) return NextResponse.json({ error: 'Invalid before' }, { status: 400, headers: NO_STORE });");
    expect(route.indexOf('aspectHidden(')).toBeLessThan(route.indexOf('parseHistoryBefore(rawBefore)'));
  });
});

describe('a session as a Calendar row', () => {
  const set = (n: number, extra: Row = {}) => ({ set_number: n, reps: 6, weight: 135, weight_unit: 'lbs', duration_seconds: null, distance: null, distance_unit: null, completed_at: null, media: [], ...extra });
  const session = workout(1, '2026-10-26T17:09:05.362+00:00', {
    title: 'Monday Push', duration_seconds: 3523, timed: true, effort: 8, notes: 'mine',
    exercises: [{ id: 'e', name: 'Zercher Squat', exercise_key: null, category: 'strength', position: 0, notes: null, sets: [set(1), set(2), set(3, { reps: null, weight: null })] }],
  }) as unknown as ServerWorkoutSession;

  it('a set with nothing in it is not counted; the visitor\'s copy gives the same row as the stored one', () => {
    const row = calendarWorkout(session, false);
    expect(row).toEqual({ kind: 'workout', id: uuid(1), at: session.started_at, title: 'Monday Push', seconds: 3523, sets: 2, volumeLbs: 1620, best: false, clip: null });
    expect(calendarEntryOf({ kind: 'workout', session: projectWorkoutForVisitor(session) }, false)).toEqual(row);
  });
  it('only the athlete\'s side reads that a workout still waits for its answer', () => {
    const waiting = { ...session, share_decided_at: null };
    expect(calendarWorkout(waiting, true).unposted).toBe(true);
    expect(calendarWorkout(waiting, false)).not.toHaveProperty('unposted');
    expect(calendarWorkout(session, true)).not.toHaveProperty('unposted');
  });
  it('an activity keeps its moving time, distance and credit', () => {
    const activity = { id: 'a', type: 'run', name: 'Hills', startedAt: '2026-11-01T10:00:00Z', elapsedS: 1900, movingS: 1800, distanceM: 5000, credit: 'Recorded with Polar' } as unknown as ActivityView;
    expect(calendarEntryOf({ kind: 'activity', activity }, false)).toEqual({ kind: 'activity', id: 'a', at: '2026-11-01T10:00:00Z', title: 'Hills', type: 'run', seconds: 1800, distanceM: 5000, credit: 'Recorded with Polar' });
  });
  it('the month\'s read builds its rows with the same function', () => {
    expect(src('lib/training/calendar-server.ts')).toContain('entries.push(calendarWorkout(session, isOwner, firstClip(session)));');
  });
});

describe('training posts past the first twenty', () => {
  const post = (n: number, extra: Row = {}) => ({ id: uuid(n), profile_id: 'p', post_category: 'training', status: 'published', visibility: 'public', created_at: new Date(Date.UTC(2026, 11, 14) - n * 86_400_000).toISOString(), media: null, ...extra });
  const admin = fakeAdmin({ posts: [...Array.from({ length: 43 }, (_, i) => post(i + 1)), post(90, { visibility: 'private' }), post(91, { status: 'draft' }), post(92, { post_category: null })] });
  const walk = async (isOwner: boolean) => {
    const ids: string[] = [];
    const sizes: number[] = [];
    let cursor: ReturnType<typeof decodeCursor> = null;
    let total: number | null = null;
    for (let page = 0; page < 10; page++) {
      const read = await listTrainingPosts(admin, 'p', { isOwner, viewerId: null, cursor });
      if (!read.ok) throw new Error('read failed');
      ids.push(...read.posts.map(p => p.id));
      sizes.push(read.posts.length);
      total = read.total;
      if (!read.next) break;
      cursor = decodeCursor(read.next);
    }
    return { ids, sizes, total };
  };
  it('every post once, newest first, and the true total; a visitor never gets a private one, nobody a draft', async () => {
    const visitor = await walk(false);
    expect(visitor.sizes).toEqual([TRAINING_POSTS_PAGE, TRAINING_POSTS_PAGE, 3]);
    expect(visitor.ids).toEqual(Array.from({ length: 43 }, (_, i) => uuid(i + 1)));
    expect(visitor.total).toBe(43);
    const owner = await walk(true);
    expect(owner.total).toBe(44);
    expect(owner.ids).toContain(uuid(90));
    expect(owner.ids).not.toContain(uuid(91));
  });
  it('the route: the one gate, the whole-tab switch, then the read; every answer private, no-store', () => {
    const route = src('app/api/profile/[profileId]/training/posts/route.ts');
    expect(route.indexOf('resolveActivityAccess(admin')).toBeLessThan(route.indexOf('listTrainingPosts(admin'));
    expect(route.indexOf('fetchTrainingPrivacy(admin, profileId)).hidden')).toBeLessThan(route.indexOf('listTrainingPosts(admin'));
    expect(route.match(/headers: NO_STORE/g)?.length).toBe(route.match(/NextResponse\.json\(/g)?.length);
    expect(src('app/api/vitals/route.ts')).toContain('listTrainingPosts(supabase, profileId, { isOwner, viewerId: currentUserId, cursor: null })');
  });
  it('the page no longer calls twenty the total', () => {
    const tab = src('components/TrainingTab.tsx');
    expect(tab).not.toContain('most recent 20');
    expect(tab).toContain('data-training-posts-more');
    expect(tab).toContain('data-training-all-sessions');
  });
});
