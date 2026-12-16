import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isStaleTrainingQuery, parseExerciseParam, parseTrainingAddress, TRAINING_VIEWS, trainingAddressSearch, trainingViewSearch, trainingViewsFor } from '../training/views';
import { historyScopeSearch } from '../training/timeline';

// Training's four views (Training tab redesign, Task A, Dec 14 2026): Overview, Progress, Calendar, Routines.
describe('training views', () => {
  it('are three for a visitor, in the spec\'s order; the athlete has a fourth, Routines', () => {
    expect(trainingViewsFor(false).map(v => v.label)).toEqual(['Overview', 'Progress', 'Calendar']);
    expect(trainingViewsFor(true).map(v => v.label)).toEqual(['Overview', 'Progress', 'Calendar', 'Routines']);
    expect(TRAINING_VIEWS.filter(v => v.ownerOnly).map(v => v.id)).toEqual(['routines']);
  });

  it('the URL names the place; anything else is the Overview', () => {
    expect(parseTrainingAddress({ tab: 'training', view: 'progress' })).toEqual({ view: 'progress', show: null, lift: null });
    expect(parseTrainingAddress({ tab: 'training', view: 'calendar' })).toEqual({ view: 'calendar', show: null, lift: null });
    expect(parseTrainingAddress({ tab: 'training', view: 'overview' }).view).toBe('overview');
    for (const view of [null, undefined, '', 'constructor', '<script>', 'toString']) expect(parseTrainingAddress({ tab: 'training', view }).view).toBe('overview');
    expect(parseTrainingAddress({}).view).toBe('overview');
    expect(parseTrainingAddress({ tab: 'vitals' }).view).toBe('overview');
  });

  it('Routines and the muscle map are the athlete\'s alone: anyone else lands on the nearest shared place', () => {
    expect(parseTrainingAddress({ view: 'routines' }, true).view).toBe('routines');
    expect(parseTrainingAddress({ view: 'routines' }, false).view).toBe('overview');
    expect(parseTrainingAddress({ view: 'routines' }).view).toBe('overview');
    expect(parseTrainingAddress({ view: 'progress', show: 'muscles' }, true)).toEqual({ view: 'progress', show: 'muscles', lift: null });
    expect(parseTrainingAddress({ view: 'progress', show: 'muscles' }, false)).toEqual({ view: 'progress', show: null, lift: null });
    // The body and the tests are shared.
    expect(parseTrainingAddress({ view: 'progress', show: 'body' }, false)).toEqual({ view: 'progress', show: 'body', lift: null });
  });

  it('Progress shows one lift, or the muscle map, or the body: a `show` wins over a lift, an unknown `show` is the plain Progress', () => {
    expect(parseTrainingAddress({ view: 'progress', lift: 'bench_press' })).toEqual({ view: 'progress', show: null, lift: 'bench_press' });
    expect(parseTrainingAddress({ view: 'progress', lift: 'élévation_latérale' }).lift).toBe('élévation_latérale');
    expect(parseTrainingAddress({ view: 'progress', show: 'body', lift: 'bench_press' })).toEqual({ view: 'progress', show: 'body', lift: null });
    expect(parseTrainingAddress({ view: 'progress', show: 'records', lift: 'bench_press' })).toEqual({ view: 'progress', show: 'records', lift: null });
    expect(parseTrainingAddress({ view: 'progress', show: 'nonsense', lift: 'bench_press' })).toEqual({ view: 'progress', show: null, lift: null });
    for (const lift of ['bench press', 'a,b', 'x.eq.1', '"', 'x'.repeat(81), '']) expect(parseTrainingAddress({ view: 'progress', lift }).lift).toBeNull();
    // A lift is Progress's alone.
    expect(parseTrainingAddress({ view: 'calendar', lift: 'bench_press' })).toEqual({ view: 'calendar', show: null, lift: null });
    expect(parseTrainingAddress({ lift: 'bench_press' }).view).toBe('overview');
  });

  it('every address the five old views wrote still lands on its new home', () => {
    // History → Calendar (its year / month / week / session ride along, read by timeline.ts).
    expect(parseTrainingAddress({ tab: 'training', view: 'history' }).view).toBe('calendar');
    // Exercises → Progress; an open exercise → that lift.
    expect(parseTrainingAddress({ tab: 'training', view: 'exercises' })).toEqual({ view: 'progress', show: null, lift: null });
    expect(parseTrainingAddress({ tab: 'training', view: 'exercises', exercise: 'bench_press' })).toEqual({ view: 'progress', show: null, lift: 'bench_press' });
    // Muscles → Progress's muscle map, for the athlete; Progress for anyone else.
    expect(parseTrainingAddress({ tab: 'training', view: 'muscles' }, true)).toEqual({ view: 'progress', show: 'muscles', lift: null });
    expect(parseTrainingAddress({ tab: 'training', view: 'muscles' }, false)).toEqual({ view: 'progress', show: null, lift: null });
    // Body & tests → Progress's body.
    expect(parseTrainingAddress({ tab: 'training', view: 'body' })).toEqual({ view: 'progress', show: 'body', lift: null });
    // The old activities tab → Calendar; a named view still wins over it.
    expect(parseTrainingAddress({ tab: 'activities' }).view).toBe('calendar');
    expect(parseTrainingAddress({ tab: 'activities', view: 'body' })).toEqual({ view: 'progress', show: 'body', lift: null });
    // The old name of a lift is read only where it was written.
    expect(parseTrainingAddress({ view: 'progress', exercise: 'bench_press' }).lift).toBeNull();
  });

  it('a place round-trips through its address; the Overview is the bare tab every old link has', () => {
    expect(trainingViewSearch('overview')).toBe('?tab=training');
    expect(trainingViewSearch('overview', { lift: 'bench_press' })).toBe('?tab=training');
    expect(trainingViewSearch('progress')).toBe('?tab=training&view=progress');
    expect(trainingViewSearch('progress', { lift: 'bench_press' })).toBe('?tab=training&view=progress&lift=bench_press');
    expect(trainingViewSearch('progress', { show: 'muscles' })).toBe('?tab=training&view=progress&show=muscles');
    expect(trainingViewSearch('progress', { show: 'body', lift: 'bench_press' })).toBe('?tab=training&view=progress&show=body');
    expect(trainingViewSearch('calendar', { lift: 'bench_press' })).toBe('?tab=training&view=calendar');
    expect(trainingViewSearch('routines')).toBe('?tab=training&view=routines');
    const places = [
      { view: 'overview', show: null, lift: null },
      { view: 'progress', show: null, lift: null },
      { view: 'progress', show: null, lift: 'bench_press' },
      { view: 'progress', show: 'muscles', lift: null },
      { view: 'progress', show: 'body', lift: null },
      { view: 'calendar', show: null, lift: null },
      { view: 'routines', show: null, lift: null },
    ] as const;
    for (const place of places) {
      const q = new URLSearchParams(trainingAddressSearch(place));
      expect(q.get('tab')).toBe('training');
      const query = { tab: q.get('tab'), view: q.get('view'), show: q.get('show'), lift: q.get('lift'), exercise: q.get('exercise') };
      expect(parseTrainingAddress(query, true)).toEqual(place);
      // What this file writes is never rewritten.
      expect(isStaleTrainingQuery(query, true)).toBe(false);
    }
    // History's levels sit under Calendar.
    expect(historyScopeSearch({ level: 'all' })).toBe('?tab=training&view=calendar');
    expect(historyScopeSearch({ level: 'session', id: 'abc' })).toBe('?tab=training&view=calendar&session=abc');
    expect(historyScopeSearch({ level: 'month', year: 2026, month: 3 })).toBe('?tab=training&view=calendar&month=2026-03');
  });

  it('an address in the old words, or one the viewer may not have, is stale: the tab rewrites it in place', () => {
    for (const q of [
      { tab: 'training', view: 'history' },
      { tab: 'training', view: 'exercises' },
      { tab: 'training', view: 'exercises', exercise: 'bench_press' },
      { tab: 'training', view: 'muscles' },
      { tab: 'training', view: 'body' },
      { tab: 'activities' },
      { tab: 'vitals' },
      { tab: 'training', view: 'overview' },
      { tab: 'training', view: 'nonsense' },
      { tab: 'training', view: 'progress', show: 'nonsense' },
      { tab: 'training', view: 'progress', lift: 'bench press' },
      { tab: 'training', view: 'progress', lift: 'bench_press', exercise: 'squat' },
    ]) expect(isStaleTrainingQuery(q, true)).toBe(true);
    // An owner-only place on someone else's page.
    expect(isStaleTrainingQuery({ tab: 'training', view: 'routines' }, false)).toBe(true);
    expect(isStaleTrainingQuery({ tab: 'training', view: 'progress', show: 'muscles' }, false)).toBe(true);
    expect(isStaleTrainingQuery({ tab: 'training', view: 'routines' }, true)).toBe(false);
    expect(isStaleTrainingQuery({ tab: 'training', view: 'progress', show: 'muscles' }, true)).toBe(false);
    // The bare tab and a current address are left alone.
    expect(isStaleTrainingQuery({ tab: 'training' })).toBe(false);
    expect(isStaleTrainingQuery({ tab: 'training', view: 'calendar' })).toBe(false);
    expect(isStaleTrainingQuery({ tab: 'training', view: 'progress', lift: 'bench_press' })).toBe(false);
  });

  it('an exercise identity from the URL is letters, digits and underscores, or nothing', () => {
    expect(parseExerciseParam('bench_press')).toBe('bench_press');
    expect(parseExerciseParam('élévation_latérale')).toBe('élévation_latérale');
    for (const v of [null, undefined, '', 'bench press', 'a,b', 'x.eq.1', '"', 'x'.repeat(81)]) expect(parseExerciseParam(v)).toBeNull();
  });

  it('the rule file imports nothing; the tab reads the place from the URL and mirrors it without navigating', () => {
    const src = (p: string) => readFileSync(join(process.cwd(), 'src', p), 'utf8');
    expect(src('lib/training/views.ts')).not.toMatch(/^import /m);
    const tab = src('components/TrainingTab.tsx');
    expect(tab).toContain('parseTrainingAddress(typeof window === \'undefined\' ? { tab: aliasTab } : trainingQueryOf(window.location.search, aliasTab), true)');
    expect(tab).toContain('window.history.replaceState(null, \'\', `${window.location.pathname}${trainingViewSearch(next)}`)');
    expect(tab).not.toMatch(/router\.(push|replace)\([^)]*view=/);
    // Every section sits under exactly one view.
    // (Task G, Dec 15 2026: on the large screen the Overview's middle column is the Progress view too,
    // so that one block is under either; it is never mounted on a narrower Overview.)
    for (const v of TRAINING_VIEWS) expect(tab).toContain(v.id === 'progress' ? "(overviewWide || view === 'progress') && (" : `view === '${v.id}' && (`);
    expect(tab).toContain("const overviewWide = view === 'overview' && wide;");
    // An old or a forbidden address is rewritten in place, once the viewer is known.
    expect(tab).toMatch(/const owner = initialAuthCheckComplete \? ownsTab : true;/);
    // Task D: the old History's levels (&week=, &year=) are rewritten to the Calendar's month as well.
    expect(tab).toMatch(/if \(!isStaleTrainingQuery\(q, owner\) && !oldLevel\) return;/);
    expect(tab).toContain("session.level === 'session' ? historyScopeSearch(session) : calendarSearch(month.month, month.day, new Date())");
  });

  it('the owner-only places are the athlete\'s alone on the screen too, and the muscle read takes no profile id', () => {
    const tab = readFileSync(join(process.cwd(), 'src/components/TrainingTab.tsx'), 'utf8');
    expect(tab).toMatch(/const ownsTab = !!isOwnProfile && isSelf;/);
    expect(tab).toMatch(/const view: TrainingView = asked\.view === 'routines' && !ownsTab \? 'overview' : asked\.view;/);
    expect(tab).toMatch(/const show: ProgressShow \| null = view !== 'progress' \|\| \(asked\.show === 'muscles' && !ownsTab\) \? null : asked\.show;/);
    expect(tab).toMatch(/<TrainingTabs view=\{view\} onChange=\{next => guarded\(\(\) => changeView\(next\)\)\} owner=\{ownsTab\} \/>/);
    // The owner on their own /u/<handle> is on the way to /athlete: the visitor page (and so this tab's visitor rewrite) is never drawn meanwhile.
    const handlePage = readFileSync(join(process.cwd(), 'src/app/(app)/u/[username]/page.tsx'), 'utf8');
    expect(handlePage).toMatch(/const leavingForOwnPage = !!user && profileData\?\.profile\?\.id === user\.id;\s+if \(loading \|\| leavingForOwnPage\) \{/);
    // A tested-max form on the page: leaving it with something typed asks first (the one discard rule).
    expect(tab).toMatch(/useDirtyClose\(\s*\(\) => formDirty\.current,/);
    expect(tab).toMatch(/onLift=\{ref => guarded\(\(\) => changeLift\(ref\)\)\}/);
    // Task B: the picker is ProgressView's; the map is handed in only for the athlete, and its key is drawn only for them.
    expect(tab).toMatch(/muscles=\{ownsTab \? <TrainingMuscles profileId=\{profileId\} [^>]*\/> : null\}/);
    const progress = readFileSync(join(process.cwd(), 'src/components/training/ProgressView.tsx'), 'utf8');
    expect(progress).toMatch(/\{owner && \(\s*<button type="button" aria-pressed=\{show === 'muscles'\}/);
    expect(progress).toMatch(/data-training-only-you=""/);
    // The route takes no profile id: it can only read the caller's own rows, and never caches.
    const route = readFileSync(join(process.cwd(), 'src/app/api/workouts/muscles/route.ts'), 'utf8');
    expect(route).toMatch(/const user = await requireAuth\(request\);/);
    expect(route).toMatch(/readMuscleSessions\(getSupabaseAdmin\(\), user\.id\)/);
    expect(route).not.toMatch(/searchParams|profileId/);
    expect(route.match(/headers: NO_STORE/g)?.length).toBe(3);
    expect(route).toMatch(/if \(error instanceof Response\) return error;/);
  });
});
