import { test, expect, request as pwRequest, type Browser } from './helpers/test';
import { ownContextOptions, tallShot } from './helpers/workouts';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState } from './helpers/qa-user';

// Past workouts (Dec 17 2026). The Calendar shows one month; a visitor saw nothing that said older
// workouts existed, and the training posts stopped at twenty. An athlete with three months of workouts,
// opened by a VISITOR on both profile addresses: every workout and every post can be reached, and the
// ones that are not a visitor's (hidden, undecided, all of them when workouts are private) never appear.

const DAY = 86_400_000;

async function pastWorkouts(browser: Browser, phone: boolean) {
  const admin = adminClient();
  const owner = await createQaUser({ displayName: 'Pat Past', firstName: 'Pat', lastName: 'Past' });
  const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
  const handle = `patpast${Math.floor(Math.random() * 1e6)}`;
  const visitorState = await mintStorageState(visitor);
  const api = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ ...ownContextOptions(test.info().project.use as Record<string, unknown>, phone), storageState: visitorState, extraHTTPHeaders: bypassHeaders() });
  ctx.setDefaultTimeout(30_000);
  try {
    expect((await admin.from('profiles').update({ visibility: 'public', vitals_privacy: null, handle }).eq('id', owner.id)).error).toBeNull();

    // 26 workouts before this month, three days apart; two this month; one hidden and one undecided before it.
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
    const row = (title: string, at: number, extra: Record<string, unknown> = {}) => {
      const started = new Date(at).toISOString();
      return { profile_id: owner.id, title, status: 'completed', source: 'manual', started_at: started, ended_at: new Date(at + 1800_000).toISOString(), duration_seconds: 1800, last_activity_at: started, share_decided_at: started, profile_hidden_at: null as string | null, ...extra };
    };
    const OLD = 26;
    const { data: made, error } = await admin
      .from('workout_sessions')
      .insert([
        ...Array.from({ length: OLD }, (_, i) => row(`QA past ${i}`, monthStart - DAY / 2 - i * 3 * DAY)),
        row('QA now 0', now.getTime() - 60_000),
        row('QA now 1', now.getTime() - 120_000),
        row('QA hidden', monthStart - 2 * DAY, { profile_hidden_at: now.toISOString() }),
        row('QA undecided', monthStart - 5 * DAY, { share_decided_at: null }),
      ])
      .select('id, title');
    expect(error, error?.message).toBeNull();
    const idOf = (title: string) => made!.find(r => r.title === title)!.id as string;
    // The oldest one holds an exercise: two sets done, one left blank.
    const { data: ex, error: exErr } = await admin
      .from('workout_exercises')
      .insert({ session_id: idOf(`QA past ${OLD - 1}`), profile_id: owner.id, name: 'Zercher Squat', category: 'strength', position: 0 })
      .select('id')
      .single();
    expect(exErr, exErr?.message).toBeNull();
    const { error: setErr } = await admin.from('workout_sets').insert(
      [1, 2, 3].map(n => ({ exercise_id: ex!.id, profile_id: owner.id, set_number: n, reps: n < 3 ? 6 : null, weight: n < 3 ? 135 : null, weight_unit: n < 3 ? 'lbs' : null }))
    );
    expect(setErr, setErr?.message).toBeNull();
    const POSTS = 23;
    const { error: postErr } = await admin.from('posts').insert([
      ...Array.from({ length: POSTS }, (_, i) => ({ profile_id: owner.id, sport_key: 'general', post_category: 'training', caption: `QA training post ${i}`, visibility: 'public', status: 'published', created_at: new Date(now.getTime() - (i + 1) * DAY).toISOString() })),
      { profile_id: owner.id, sport_key: 'general', post_category: 'training', caption: 'QA private post', visibility: 'private', status: 'published', created_at: new Date(now.getTime() - 2.5 * DAY).toISOString() },
    ]);
    expect(postErr, postErr?.message).toBeNull();

    const page = await ctx.newPage();
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    const shot = async (name: string) => {
      if (process.env.EA_SHOTS) await tallShot(page, `${process.env.EA_SHOTS}/past-${name}-${phone ? 'phone' : 'large'}.png`);
    };
    for (const address of [`/u/${handle}`, `/athlete/${owner.id}`]) {
      // ── The Overview says how many there are, and leads to them; Back returns.
      await page.goto(`${address}?tab=training`);
      const door = page.locator('[data-training-all-sessions]');
      await expect(door).toHaveText(`All ${OLD + 2} sessions`, { timeout: 30_000 });
      await shot('overview');
      await door.click();
      const before = page.locator('[data-calendar-before]');
      await expect(before).toBeVisible({ timeout: 30_000 });
      expect(await fits()).toBe(true);

      // ── Everything before this month, each once: twenty, then the rest.
      const rows = before.locator('[data-calendar-row="workout"]');
      await expect(rows).toHaveCount(20);
      await before.locator('[data-calendar-before-more]').click();
      await expect(rows).toHaveCount(OLD);
      await expect(before.locator('[data-calendar-before-more]')).toHaveCount(0);
      const ids = await rows.evaluateAll(els => els.map(el => el.getAttribute('data-calendar-entry')));
      expect(new Set(ids).size).toBe(OLD);
      expect([...ids].sort()).toEqual(Array.from({ length: OLD }, (_, i) => idOf(`QA past ${i}`)).sort());
      expect(await before.locator('[data-calendar-before-month]').count()).toBeGreaterThanOrEqual(3);
      await expect(page.locator('[data-training-calendar]')).not.toContainText('QA hidden');
      await expect(page.locator('[data-training-calendar]')).not.toContainText('QA undecided');
      // A blank set is not counted, and the volume is the two sets'.
      const oldest = rows.filter({ hasText: `QA past ${OLD - 1}` });
      await expect(oldest).toContainText('2 sets');
      await expect(oldest).toContainText('1,620');
      await shot('calendar');

      // ── An old workout opens its own page; Back returns to the Calendar.
      await oldest.click();
      await expect(page.locator(`[data-workout-page="${idOf(`QA past ${OLD - 1}`)}"]`)).toBeVisible({ timeout: 30_000 });
      await page.goBack();
      await expect(before).toBeVisible({ timeout: 30_000 });

      // ── The training posts: the true total, and every one of them.
      await expect(page.getByText(`${POSTS} posts`, { exact: true })).toBeVisible();
      const grid = page.locator('[data-training-activity-grid]');
      await expect(grid.locator('[data-post-id]')).toHaveCount(6);
      await page.getByRole('button', { name: 'Show more posts' }).click();
      await expect(grid.locator('[data-post-id]')).toHaveCount(20);
      await page.locator('[data-training-posts-more]').click();
      await expect(grid.locator('[data-post-id]')).toHaveCount(POSTS);
      await expect(page.locator('[data-training-posts-more]')).toHaveCount(0);
    }

    // ── A month further back lists only what is before THAT month; the last card of all is no card.
    const last = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    await page.locator('[data-calendar-prev]').click();
    await expect(page.locator('[data-calendar-month]')).toHaveText(last.toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    const older = Array.from({ length: OLD }, (_, i) => monthStart - DAY / 2 - i * 3 * DAY).filter(t => t < last.getTime()).length;
    await expect(page.locator('[data-calendar-before] [data-calendar-row="workout"]')).toHaveCount(Math.min(20, older), { timeout: 30_000 });

    // ── With workouts private: the line, no card, no door, no row in the answer.
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: false, workouts: true } }).eq('id', owner.id)).error).toBeNull();
    await page.goto(`/u/${handle}?tab=training&view=calendar`);
    await expect(page.locator('[data-training-private="workouts"]')).toBeVisible({ timeout: 30_000 });
    await expect(page.locator('[data-calendar-before]')).toHaveCount(0);
    const beforeParam = encodeURIComponent(new Date(monthStart).toISOString());
    expect(await (await api.get(`/api/profile/${owner.id}/training/history?before=${beforeParam}`)).json()).toEqual({ items: [], next: null, isOwner: false, hidden: true });
    // With all of Training hidden the posts' route holds none either. An address that is not an instant is refused.
    expect((await admin.from('profiles').update({ vitals_privacy: { hidden: true, body: false, records: false, workouts: false } }).eq('id', owner.id)).error).toBeNull();
    expect(await (await api.get(`/api/profile/${owner.id}/training/posts`)).json()).toEqual({ posts: [], next: null, total: null, hidden: true });
    expect((await admin.from('profiles').update({ vitals_privacy: null }).eq('id', owner.id)).error).toBeNull();
    expect((await api.get(`/api/profile/${owner.id}/training/history?before=nonsense`)).status()).toBe(400);
    expect((await api.get(`/api/profile/${owner.id}/training/posts?cursor=nonsense`)).status()).toBe(400);
  } finally {
    await ctx.close();
    await api.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
}

const NAME = 'Past workouts: a visitor reaches every workout before this month and every training post, on both profile addresses';

test(`${NAME} (large)`, async ({ browser }) => {
  test.setTimeout(240_000);
  await pastWorkouts(browser, false);
});

test(`${NAME} (phone) @mobile`, async ({ browser }) => {
  test.setTimeout(240_000);
  await pastWorkouts(browser, true);
});
