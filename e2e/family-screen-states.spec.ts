import { test, expect, type Page } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, E2E_BASE_URL } from './helpers/qa-user';

// The family console's screens in the states nobody demos (docs/specs/
// family-console.md): six athletes with long names, in light and in dark,
// at phone width; and a save that fails puts the screen back where it was
// and says so. @mobile

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

async function noOverflow(page: Page, label: string) {
  const width = page.viewportSize()?.width ?? 390;
  const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollWidth, `${label}: no horizontal overflow`).toBeLessThanOrEqual(width);
}
const theme = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme ?? 'light');

test('family screens: six athletes with long names in light and dark; a failed save goes back and says so @mobile', async ({ browser }) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(300_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    ids.push(parent.id);
    const names = ['Maximilienne', 'Bartholomew', 'Wilhelmina', 'Christopher', 'Alexandrina', 'Montgomery'];
    const athletes: string[] = [];
    for (const [i, firstName] of names.entries()) {
      athletes.push(await createQaChild(parent.id, { firstName, lastName: 'Featherstonehaugh-Smythe', handle: `qasix${i}${n}`, ageYears: 11 + i }));
    }
    // A signed-in account's theme is its own setting (profiles.theme_prefs).
    const setTheme = async (mode: 'off' | 'on') => {
      const { error } = await admin.from('profiles').update({ theme_prefs: { mode } }).eq('id', parent.id);
      expect(error, error?.message).toBeNull();
    };
    await setTheme('off');
    const ctx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, baseURL: E2E_BASE_URL });
    const page = await ctx.newPage();
    page.setDefaultTimeout(20_000);

    // ── Six athletes, long names, light.
    await page.goto('/app/guardian');
    const plates = page.locator('[data-family-plate]');
    await expect(plates).toHaveCount(6, { timeout: 30_000 });
    expect(await theme(page)).toBe('light');
    await noOverflow(page, 'six athletes, light');
    const width = page.viewportSize()?.width ?? 390;
    const fits = async (label: string) => {
      for (let i = 0; i < 6; i++) {
        const box = await plates.nth(i).boundingBox();
        expect(box && box.x >= 0 && box.x + box.width <= width + 1, `${label}: plate ${i + 1} fits the screen`).toBeTruthy();
      }
    };
    await fits('light');
    for (const firstName of names) await expect(page.locator('[data-family-home]')).toContainText(firstName);

    // ── The same in dark: the theme really is dark, everything still fits,
    // and a name is not painted in its own background colour.
    await setTheme('on');
    await page.reload();
    await expect(plates).toHaveCount(6, { timeout: 30_000 });
    await expect.poll(() => theme(page), { timeout: 15_000 }).toBe('dark');
    await noOverflow(page, 'six athletes, dark');
    await fits('dark');
    const contrast = await plates.first().evaluate(el => {
      const rgb = (c: string) => (c.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
      const lum = (c: number[]) => c.length < 3 ? 0 : (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 255;
      let bg = 'rgba(0, 0, 0, 0)';
      for (let node: Element | null = el; node; node = node.parentElement) {
        const c = getComputedStyle(node).backgroundColor;
        if (c && !/rgba\(.*,\s*0\)$/.test(c) && c !== 'transparent') { bg = c; break; }
      }
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let text: Element | null = null;
      for (let t = walker.nextNode(); t; t = walker.nextNode()) if ((t.textContent ?? '').trim().length > 3) { text = t.parentElement; break; }
      const fg = text ? getComputedStyle(text).color : 'rgb(0, 0, 0)';
      return Math.abs(lum(rgb(fg)) - lum(rgb(bg)));
    });
    expect(contrast, 'a name is readable on its plate in dark').toBeGreaterThan(0.3);

    // ── A save that fails: the row goes back and the screen says so.
    await setTheme('off');
    const maya = athletes[0];
    await page.goto(`/app/guardian/athlete/${maya}?tab=controls`);
    const panel = page.locator('[data-family-controls="ready"]');
    const posts = panel.locator('[data-family-control-row="posts"]');
    await expect(posts).toHaveAttribute('data-level', 'together');
    await noOverflow(page, 'controls, long name');
    await page.route('**/api/guardian/athletes/*/controls', async route => {
      if (route.request().method() !== 'PATCH') return route.continue();
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Could not save the change' }) });
    });
    await posts.getByRole('radio', { name: 'Heads up' }).click();
    await expect(page.getByText('Not saved').first()).toBeVisible();
    await expect(posts).toHaveAttribute('data-level', 'together');
    expect((await admin.from('athlete_controls').select('posts').eq('profile_id', maya).maybeSingle()).data?.posts ?? 'together').toBe('together');
    // The next try, with the server back, saves.
    await page.unroute('**/api/guardian/athletes/*/controls');
    await posts.getByRole('radio', { name: 'Heads up' }).click();
    await expect(posts).toHaveAttribute('data-level', 'heads_up');
    await expect.poll(async () => (await admin.from('athlete_controls').select('posts').eq('profile_id', maya).maybeSingle()).data?.posts).toBe('heads_up');
    await ctx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
