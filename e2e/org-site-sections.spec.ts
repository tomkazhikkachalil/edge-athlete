import { test, expect } from './helpers/test';
import { createQaOrg, deleteQaOrgs } from './helpers/org';
import { adminClient, apiAs, loadQaUser, resetRateBucket } from './helpers/qa-user';
import { publishSite } from './helpers/org-site';

// Website setup, step 2 (Dec 19 2026): a golf site made by the setup follows
// the SECTION LIST — the menu is in the list's order, the links past six sit
// under More on a laptop, and the phone menu lists them all. A club without a
// sport keeps its row. `docs/specs/site-setup.md`.

const stamp = Date.now().toString(); // the epoch: the sweep's QA-name rule keys on it

async function readErrorBody(res: { text: () => Promise<string> }): Promise<string> {
  return (await res.text()).slice(0, 300);
}

test('@mobile a golf site made by the setup: the menu follows the section list, More holds the links past six, the phone menu lists them all', async ({ browser, request }) => {
  test.setTimeout(150_000);
  const admin = adminClient();
  const owner = loadQaUser('user-b.json');
  const ownerApi = await apiAs('state-b.json');
  const club = await createQaOrg(admin, 'club', {
    name: `QA Sections Golf Club ${stamp}`,
    owner_profile_id: owner.id,
    sport_key: 'golf',
    city: 'Kanata',
    region: 'ON',
    approved_at: new Date().toISOString(),
  });
  const clubId = club.id;
  try {
    await admin.from('memberships').insert([{ org_id: clubId, profile_id: owner.id, role: 'owner' }]);
    await resetRateBucket(admin, 'org-site', owner.id);

    // The setup, as the screen sends it: an address from the ideas, every section on.
    const ideas = await ownerApi.get(`/api/clubs/${clubId}/site/slug-options`);
    expect(ideas.status(), await readErrorBody(ideas)).toBe(200);
    const slug = ((await ideas.json()) as { suggestions: { slug: string; available: boolean }[] }).suggestions.find(s => s.available)?.slug;
    expect(slug, 'a free address idea').toBeTruthy();
    const setup = await ownerApi.post(`/api/clubs/${clubId}/site/setup`, {
      data: {
        subdomain: slug,
        main: '#2e8b57',
        second: '#23406e',
        appearance: 'light',
        sections: { schedule: true, stats: true, media: true, news: true, members: true, venues: true, sponsors: true, registration: true, contact: true },
      },
    });
    expect(setup.status(), await readErrorBody(setup)).toBe(201);

    // The draft's order is the section list's.
    const read = await ownerApi.get(`/api/clubs/${clubId}/site`);
    expect(read.status(), await readErrorBody(read)).toBe(200);
    const mods = ((await read.json()) as { modules: { module_key: string; sort_order: number }[] }).modules;
    const order = [...mods].sort((a, b) => a.sort_order - b.sort_order).map(m => m.module_key).filter(k => k !== 'hero');
    expect(order.slice(0, 12)).toEqual(['schedule', 'standings', 'leaders', 'divisions', 'gallery', 'news', 'members', 'courses', 'venues', 'sponsors', 'register', 'contact']);

    await publishSite(ownerApi, 'club', clubId);
    const live = await ownerApi.patch(`/api/clubs/${clubId}/site`, { data: { action: 'publish' } });
    expect(live.status(), await readErrorBody(live)).toBe(200);
    await expect
      .poll(async () => (await request.get(`/org/${slug}`)).status(), { timeout: 30_000, intervals: [1000, 2000, 3000] })
      .toBe(200);

    // A laptop: Home and six links in the row, the rest under More.
    const wide = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    try {
      const page = await wide.newPage();
      await page.goto(`/org/${slug}`);
      const nav = page.getByRole('navigation', { name: 'Site navigation' });
      await expect(nav).toBeVisible({ timeout: 30_000 });
      const row = nav.locator(':scope > div > a');
      await expect(row).toHaveCount(7);
      expect((await row.allTextContents()).map(t => t.trim()).slice(0, 5)).toEqual(['Home', 'Rounds & events', 'Season standings', 'This week', 'Leaders']);
      const more = nav.locator('[data-site-more-menu]');
      const folded = more.locator('a');
      expect(await folded.count()).toBeGreaterThanOrEqual(2);
      await expect(folded.first()).toBeHidden();
      await more.locator('summary').click();
      await expect(folded.first()).toBeVisible();      const box = await more.locator('div').boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 1280, 'the More panel is inside the screen').toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
      const target = await folded.last().getAttribute('href');
      await folded.last().click();
      await expect(page).toHaveURL(new RegExp(`${target}$`), { timeout: 30_000 });
    } finally {
      await wide.close();
    }

    // A phone: one Menu, every link in it, no More, nothing wider than the screen.
    const phone = await browser.newContext({ viewport: { width: 375, height: 812 } });
    try {
      const page = await phone.newPage();
      await page.goto(`/org/${slug}`);
      await page.locator('[data-site-menu] > summary').click({ timeout: 20_000 });
      const menu = page.getByRole('navigation', { name: 'Site menu' });
      await expect(menu.getByRole('link', { name: 'Rounds & events' })).toBeVisible();
      expect(await menu.getByRole('link').count()).toBeGreaterThanOrEqual(9);
      await expect(page.locator('[data-site-more-menu]')).toBeHidden();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    } finally {
      await phone.close();
    }
  } finally {
    await ownerApi.dispose();
    await admin.from('org_sites').delete().eq('org_id', clubId);
    await deleteQaOrgs(admin, [clubId]);
  }
});
