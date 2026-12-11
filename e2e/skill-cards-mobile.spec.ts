import { test, expect } from './helpers/test';
import { adminClient, loadQaUser } from './helpers/qa-user';

/**
 * Skill cards at phone width (Web & Mobile Ship Together): the profile's
 * Sports section must be REACHABLE at 390×844 on both the public route
 * (/u/[handle], anonymous) and the athlete's own /athlete page — route
 * parity is the reason this section exists, so both routes are asserted.
 *
 * Shared-QA-user hygiene (see e2e order-dependence convention): this spec
 * MUTATES the shared user (public visibility, a handle, golf rounds, sport
 * settings) and RESTORES all of it in afterAll — visibility back to
 * private, handle cleared, seeded rows deleted — so later specs meet the
 * private-by-default state they pin.
 */

const user = () => loadQaUser('user.json');
const probeHandle = () => `skillqa${user().id.replace(/-/g, '').slice(0, 10)}`;

test.beforeAll(async () => {
  const admin = adminClient();
  const u = user();
  await admin.from('profiles').update({ visibility: 'public', handle: probeHandle() }).eq('id', u.id);
  // Guard on THIS spec's rounds, not any rounds: earlier suite specs leave
  // unrated rounds behind, and skipping our rated seed on their account left
  // no computable handicap in full-suite order (the Aug 2026 flake class).
  const { data: existing } = await admin
    .from('golf_rounds')
    .select('id')
    .eq('profile_id', u.id)
    .like('course', 'Skill QA%');
  if ((existing?.length ?? 0) === 0) {
    await admin.from('golf_rounds').insert([
      { profile_id: u.id, date: '2026-08-01', course: 'Skill QA National', holes: 18, par: 72, gross_score: 92, course_rating: 71.4, slope_rating: 128 },
      { profile_id: u.id, date: '2026-08-08', course: 'Skill QA National', holes: 18, par: 72, gross_score: 88, course_rating: 71.4, slope_rating: 128 },
      { profile_id: u.id, date: '2026-08-15', course: 'Skill QA Links', holes: 18, par: 71, gross_score: 95, course_rating: 70.2, slope_rating: 122 },
    ]);
  }
  await admin.from('sport_settings').upsert(
    [{ profile_id: u.id, sport_key: 'ice_hockey', settings: { competitive_level: 'aaa' } }],
    { onConflict: 'profile_id,sport_key' }
  );
});

test.afterAll(async () => {
  const admin = adminClient();
  const u = user();
  await admin.from('golf_rounds').delete().eq('profile_id', u.id).like('course', 'Skill QA%');
  await admin.from('sport_settings').delete().eq('profile_id', u.id).eq('sport_key', 'ice_hockey');
  await admin.from('profiles').update({ visibility: 'private', handle: null }).eq('id', u.id);
});

test('@mobile /u/ shows the sports skill cards to an anonymous phone viewer', async ({ browser }) => {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    storageState: 'e2e/.auth/anon.json',
  });
  const page = await context.newPage();
  await page.goto(`/u/@${probeHandle()}`);

  const sports = page.locator('#sports');
  await sports.scrollIntoViewIfNeeded();
  await expect(sports.getByText('Handicap est.')).toBeVisible({ timeout: 15_000 });
  await expect(sports.getByText('AAA', { exact: true })).toBeVisible();
  await context.close();
});

test('@mobile own /athlete strip row opens golf\'s sport profile, whose trends link to the full trends page', async ({ page }) => {
  await page.goto('/athlete');

  // Compact strip (Stats Hub round): headline metric on the golf row.
  const sports = page.locator('#sports');
  await sports.scrollIntoViewIfNeeded();
  await expect(sports.getByText('Handicap est.')).toBeVisible({ timeout: 15_000 });

  // Tap the row: golf has its own sport profile since "one wave" phase 3 (it opened the Stats hub's golf layer before).
  await sports.getByRole('button', { name: 'Golf stats' }).click();
  await expect(page).toHaveURL(/\/athlete\/[0-9a-f-]{36}\/sport\/golf$/);
  await expect(page.locator('[data-sport-level="career"]')).toBeVisible({ timeout: 30_000 });

  // The trends moved with it; the owner's path to the full trends page is inside them. Since Dec 10 2026 the career
  // opens on its Overview: "Trends" there opens the Details page with the Trends section open.
  await page.locator('[data-golf-dig-row="trends"]').click();
  const trends = page.locator('[data-golf-trends]');
  await expect(trends.getByText('Avg to par · last 5')).toBeVisible({ timeout: 15_000 });
  await trends.getByRole('link', { name: /Open full trends/ }).click();
  await page.waitForURL('**/app/sport/golf/trends', { timeout: 20_000 });

  // A short chart (the sections' own): the lowest scale number stays above
  // the first date label, never on it (Dec 10 2026).
  const chart = page.locator('[data-mech-section="to-par"]');
  await expect(chart.locator('[data-chart-first-label]')).toBeVisible({ timeout: 15_000 });
  const gap = await chart.evaluate(el => {
    const first = el.querySelector('[data-chart-first-label]')!.getBoundingClientRect();
    const ticks = Array.from(el.querySelectorAll('[data-chart-tick]')).map(t => t.getBoundingClientRect().bottom);
    return { gap: first.top - Math.max(...ticks), firstHeight: first.height, tickHeight: el.querySelector('[data-chart-tick]')!.getBoundingClientRect().height };
  });
  expect(gap.gap, 'lowest scale number → first date label').toBeGreaterThanOrEqual(2);
  // The date label is set in the scale's own small type.
  expect(gap.firstHeight, 'first date label height').toBe(gap.tickHeight);
});
