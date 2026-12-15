import { test, expect, request as pwRequest } from './helpers/test';
import { E2E_BASE_URL, adminClient, bypassHeaders, createQaUser, deleteQaUser, mintStorageState } from './helpers/qa-user';

// Training's History (Training redesign PR 4, Nov 11 2026): every workout and
// activity in ONE list, paged by a keyset cursor — past the old "last 50", and
// a visitor never receives a workout the owner hid or has not decided.

const DAY = 86_400_000;

test('History pages past twenty, groups by month, filters by kind; a visitor never gets a hidden or undecided workout @mobile', async ({ browser }) => {
  test.setTimeout(240_000);
  const owner = await createQaUser({ displayName: 'Hana History', firstName: 'Hana', lastName: 'History' });
  const visitor = await createQaUser({ displayName: 'Vic Visitor', firstName: 'Vic', lastName: 'Visitor' });
  const admin = adminClient();
  const ownerState = await mintStorageState(owner);
  const ownerApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: ownerState, extraHTTPHeaders: bypassHeaders() });
  const visitorApi = await pwRequest.newContext({ baseURL: E2E_BASE_URL, storageState: await mintStorageState(visitor), extraHTTPHeaders: bypassHeaders() });
  const ctx = await browser.newContext({ storageState: ownerState, viewport: { width: 375, height: 812 }, extraHTTPHeaders: bypassHeaders() });
  try {
    const { error: visErr } = await admin.from('profiles').update({ visibility: 'public' }).eq('id', owner.id);
    expect(visErr, visErr?.message).toBeNull();

    // 23 decided workouts over the last 45 days (two months at least), one the owner hid, one never decided.
    const now = Date.now();
    const base = (i: number, title: string) => {
      const started = new Date(now - (i * 2 + 1) * DAY).toISOString();
      return { profile_id: owner.id, title, status: 'completed', source: 'manual', started_at: started, ended_at: new Date(Date.parse(started) + 1800_000).toISOString(), duration_seconds: 1800, last_activity_at: started };
    };
    const rows = [
      ...Array.from({ length: 23 }, (_, i) => ({ ...base(i, `QA history ${i}`), share_decided_at: new Date(now).toISOString(), profile_hidden_at: null as string | null })),
      { ...base(3.5, 'QA hidden'), share_decided_at: new Date(now).toISOString(), profile_hidden_at: new Date(now).toISOString() },
      { ...base(5.5, 'QA undecided'), share_decided_at: null as string | null, profile_hidden_at: null as string | null },
    ];
    const { data: inserted, error: insErr } = await admin.from('workout_sessions').insert(rows).select('id, title');
    expect(insErr, insErr?.message).toBeNull();
    const idOf = (title: string) => (inserted ?? []).find(r => r.title === title)!.id as string;
    const hiddenId = idOf('QA hidden');
    const undecidedId = idOf('QA undecided');

    // ── The API, as a visitor: two pages, 23 sessions, each once, newest first — never the hidden or the undecided one.
    const walk = async (api: typeof visitorApi, kind = 'all') => {
      const ids: string[] = [];
      const starts: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const res = await api.get(`/api/profile/${owner.id}/training/history?kind=${kind}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
        expect(res.status()).toBe(200);
        expect(res.headers()['cache-control']).toBe('private, no-store');
        const body = (await res.json()) as { items: Array<{ kind: string; id: string; startedAt: string }>; next: string | null };
        ids.push(...body.items.map(i => i.id));
        starts.push(...body.items.map(i => i.startedAt));
        cursor = body.next;
        pages += 1;
      } while (cursor && pages < 10);
      return { ids, starts, pages };
    };
    const seen = await walk(visitorApi);
    expect(seen.pages).toBe(2);
    expect(seen.ids).toHaveLength(23);
    expect(new Set(seen.ids).size).toBe(23);
    expect(seen.ids).not.toContain(hiddenId);
    expect(seen.ids).not.toContain(undecidedId);
    expect([...seen.starts].sort((a, b) => Date.parse(b) - Date.parse(a))).toEqual(seen.starts);
    // The owner has all 25.
    const own = await walk(ownerApi);
    expect(own.ids).toHaveLength(25);
    expect(own.ids).toContain(hiddenId);
    expect(own.ids).toContain(undecidedId);
    // The filter; a bad cursor; a profile that is not there.
    expect((await walk(visitorApi, 'activities')).ids).toHaveLength(0);
    expect((await walk(visitorApi, 'workouts')).ids).toHaveLength(23);
    expect((await visitorApi.get(`/api/profile/${owner.id}/training/history?cursor=nonsense`)).status()).toBe(400);
    expect((await visitorApi.get('/api/profile/00000000-0000-4000-8000-000000000000/training/history')).status()).toBe(404);
    // The week maths reads a year of workouts — the visitor's count is the 23, the owner's the 25.
    const year = (await (await visitorApi.get(`/api/profile/${owner.id}/training/history?sessions=1`)).json()) as { workouts: Array<{ id: string }>; activities: unknown[] };
    expect(year.workouts).toHaveLength(23);
    expect(year.workouts.map(w => w.id)).not.toContain(undecidedId);
    expect(((await (await ownerApi.get(`/api/profile/${owner.id}/training/history?sessions=1`)).json()) as { workouts: unknown[] }).workouts).toHaveLength(25);

    // ── The Workouts privacy aspect hides History from the visitor, never from the owner.
    const { error: privErr } = await admin.from('profiles').update({ vitals_privacy: { hidden: false, body: false, records: false, workouts: true } }).eq('id', owner.id);
    expect(privErr, privErr?.message).toBeNull();
    const hiddenRes = (await (await visitorApi.get(`/api/profile/${owner.id}/training/history`)).json()) as { items: unknown[]; hidden?: boolean };
    expect(hiddenRes.hidden).toBe(true);
    expect(hiddenRes.items).toHaveLength(0);
    expect((await walk(ownerApi)).ids).toHaveLength(25);
    await admin.from('profiles').update({ vitals_privacy: null }).eq('id', owner.id);

    // ── The screen, at phone width: the view's own address, the month, each workout on its day.
    const page = await ctx.newPage();
    await page.goto('/athlete?tab=training&view=calendar');
    // The undecided workout is this owner's draft: the reopen prompt offers it once per device and covers the page until answered.
    await page.getByRole('dialog').getByRole('button', { name: 'Not now' }).click({ timeout: 30_000 });
    // The list (twenty rows, Load more, the kind filter) became the Calendar's month grid (Training tab
    // redesign, Task D, Dec 15 2026): a month is read whole, so nothing is paged on the screen.
    const cal = page.locator('[data-training-calendar]');
    await expect(cal).toBeVisible({ timeout: 30_000 });
    await expect(cal.locator('[data-calendar-month]')).toHaveText(new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
    await expect(cal.locator('[data-calendar-day] [data-calendar-dot="workout"]').first()).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Every one of the 25 has its day: this month's and the two before it hold them all, each once.
    const local = (iso: string) => page.evaluate(v => {
      const d = new Date(v);
      const p = (n: number) => String(n).padStart(2, '0');
      return { month: `${d.getFullYear()}-${p(d.getMonth() + 1)}`, day: `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` };
    }, iso);
    const startOf = async (id: string) => (await admin.from('workout_sessions').select('started_at').eq('id', id).single()).data!.started_at as string;
    // The owner's undecided workout is on its day, and its page says so; the hidden one is the owner's to see too.
    const undecidedDay = await local(await startOf(undecidedId));
    await page.goto(`/athlete?tab=training&view=calendar&month=${undecidedDay.month}&day=${undecidedDay.day}`);
    const undecidedEntry = cal.locator('[data-calendar-selected]').locator('[data-calendar-workout], [data-calendar-row="workout"]').filter({ hasText: 'QA undecided' });
    await expect(undecidedEntry).toBeVisible({ timeout: 30_000 });
    await undecidedEntry.click();
    await expect(page.locator(`[data-workout-page] [data-workout-finish-posting="${undecidedId}"]`)).toBeVisible({ timeout: 30_000 });
    await page.goBack();
    const hiddenDay = await local(await startOf(hiddenId));
    await page.goto(`/athlete?tab=training&view=calendar&month=${hiddenDay.month}&day=${hiddenDay.day}`);
    await expect(cal.locator('[data-calendar-selected]')).toContainText('QA hidden', { timeout: 30_000 });

    // The month's read, as the visitor: neither of the two, in any month; private, never stored.
    const monthOf = async (api: typeof visitorApi, month: string) => {
      const [y, m] = month.split('-').map(Number);
      const w = await page.evaluate(([yy, mm]) => {
        const p = (n: number) => String(n).padStart(2, '0');
        const last = new Date(yy, mm, 0).getDate();
        return { from: new Date(yy, mm - 1, 1).toISOString(), to: new Date(yy, mm, 1).toISOString(), first: `${yy}-${p(mm)}-01`, last: `${yy}-${p(mm)}-${p(last)}` };
      }, [y, m] as const);
      const res = await api.get(`/api/profile/${owner.id}/training/calendar?from=${encodeURIComponent(w.from)}&to=${encodeURIComponent(w.to)}&first=${w.first}&last=${w.last}`);
      expect(res.status()).toBe(200);
      expect(res.headers()['cache-control']).toBe('private, no-store');
      return ((await res.json()) as { entries: Array<{ kind: string; id: string }> }).entries.filter(e => e.kind === 'workout').map(e => e.id);
    };
    for (const month of new Set([undecidedDay.month, hiddenDay.month])) {
      const theirs = await monthOf(visitorApi, month);
      expect(theirs).not.toContain(hiddenId);
      expect(theirs).not.toContain(undecidedId);
      expect(theirs.length).toBeGreaterThan(0);
    }
    expect(await monthOf(ownerApi, undecidedDay.month)).toContain(undecidedId);
    expect(await monthOf(ownerApi, hiddenDay.month)).toContain(hiddenId);
    expect((await visitorApi.get(`/api/profile/${owner.id}/training/calendar?from=nonsense&to=nonsense&first=x&last=y`)).status()).toBe(400);

    // Leaving for the Overview and coming back by the Calendar tab lands on this month again.
    const views = page.getByRole('tablist', { name: 'Training views' });
    await views.getByRole('tab', { name: 'Overview' }).click();
    await expect(cal).toHaveCount(0);
    await views.getByRole('tab', { name: 'Calendar' }).click();
    await expect(page).toHaveURL(/\?tab=training&view=calendar$/);
    await expect(cal.locator('[data-calendar-month]')).toHaveText(new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }));
  } finally {
    await ctx.close();
    await ownerApi.dispose();
    await visitorApi.dispose();
    await deleteQaUser(owner.id);
    await deleteQaUser(visitor.id);
  }
});
