import { test, expect } from './helpers/test';
import { createQaOrg, deleteQaOrgs } from './helpers/org';
import { adminClient, apiAs, loadQaUser, resetRateBucket } from './helpers/qa-user';
import { publishSite } from './helpers/org-site';

// Website setup, step 3 (Dec 19 2026, migration 350): a site's address can be
// changed from the setup's Address step. The old address forwards to the new
// one, is closed to every other organization for twelve months, and stays
// open to the site that left it. `docs/specs/site-setup.md`, "Step 3".

const stamp = Date.now().toString(); // the epoch: the sweep's QA-name rule keys on it

/** The setup names every section (a new golf site's own choice). */
const SECTIONS = { schedule: true, stats: true, media: true, news: false, members: false, venues: true, sponsors: false, registration: true, contact: false };

async function readErrorBody(res: { text: () => Promise<string> }): Promise<string> {
  return (await res.text()).slice(0, 300);
}

test('a golf site changes its address: the old one forwards, another club cannot take it, the site can go back', async ({ browser, request }) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const owner = loadQaUser('user-b.json');
  const ownerApi = await apiAs('state-b.json');

  const probe = await admin.from('org_site_old_addresses').select('subdomain').limit(1);
  test.skip(!!probe.error, `org_site_old_addresses missing — run migration 350 (${probe.error?.message})`);

  const make = (name: string) =>
    createQaOrg(admin, 'club', { name, owner_profile_id: owner.id, sport_key: 'golf', city: 'Kanata', region: 'ON', approved_at: new Date().toISOString() });
  const club = await make(`QA Address Golf Club ${stamp}`);
  const other = await make(`QA Address Other Club ${stamp}`);
  try {
    await admin.from('memberships').insert([
      { org_id: club.id, profile_id: owner.id, role: 'owner' },
      { org_id: other.id, profile_id: owner.id, role: 'owner' },
    ]);
    await resetRateBucket(admin, 'org-site', owner.id);

    // A live site at the first free idea.
    const ideasRes = await ownerApi.get(`/api/clubs/${club.id}/site/slug-options`);
    expect(ideasRes.status(), await readErrorBody(ideasRes)).toBe(200);
    const free = ((await ideasRes.json()) as { suggestions: { slug: string; available: boolean }[] }).suggestions.filter(s => s.available).map(s => s.slug);
    expect(free.length, 'two free address ideas').toBeGreaterThanOrEqual(2);
    const [first, second] = free;
    const setup = await ownerApi.post(`/api/clubs/${club.id}/site/setup`, {
      data: { subdomain: first, main: '#2e8b57', second: '#23406e', appearance: 'light', sections: SECTIONS },
    });
    expect(setup.status(), await readErrorBody(setup)).toBe(201);
    await publishSite(ownerApi, 'club', club.id);
    const live = await ownerApi.patch(`/api/clubs/${club.id}/site`, { data: { action: 'publish' } });
    expect(live.status(), await readErrorBody(live)).toBe(200);
    await expect.poll(async () => (await request.get(`/org/${first}`)).status(), { timeout: 30_000, intervals: [1000, 2000, 3000] }).toBe(200);

    // The setup's Address step: locked, then Change address, an idea, Use this address.
    const ctx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 1280, height: 900 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`/app/org/club/${club.id}/site/setup`);
      await expect(page.locator('[data-site-setup="edit"]')).toBeVisible({ timeout: 30_000 });
      await page.locator('[data-setup-step="address"]').click();
      const address = page.getByLabel('Web address');
      await expect(address).toHaveValue(first);
      await expect(address).toHaveAttribute('readonly', '');
      await page.locator('[data-setup-address-change]').click();
      const apply = page.locator('[data-setup-address-apply]');
      await expect(apply).toBeDisabled(); // nothing chosen yet: the address is still its own
      await expect(page.locator('[data-setup-address-changing]')).toContainText('12 months');
      // A reserved word is refused in the same words as on a new site.
      await address.fill('admin');
      await expect(page.locator('[data-setup-address-status="bad"]')).toHaveText('Reserved', { timeout: 15_000 });
      await expect(apply).toBeDisabled();
      await page.locator(`[data-setup-idea="${second}"]`).click();
      await expect(page.locator('[data-setup-address-status="free"]')).toHaveText('Free');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);
      await apply.click();
      await expect(page.locator('[data-setup-address-status="free"]')).toHaveText('Yours', { timeout: 30_000 });
      await expect(address).toHaveValue(second);
      await expect(page.locator('[data-setup-address-bar]')).toContainText(second);
      await expect(page.locator('[data-setup-address-changing]')).toHaveCount(0);

      // 390 px: the change controls fit and are reachable.
      await page.setViewportSize({ width: 390, height: 844 });
      await page.locator('[data-setup-address-change]').click();
      const keep = page.locator('[data-setup-address-keep]');
      await keep.scrollIntoViewIfNeeded();
      const box = await keep.boundingBox();
      expect(box && box.height >= 44 && box.x >= 0 && box.x + box.width <= 390, 'Keep my address is a full tap target inside the screen').toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await keep.click();
      await expect(address).toHaveValue(second);
    } finally {
      await ctx.close();
    }

    // The database: the site moved, the old address is kept for about a year.
    const { data: siteRow } = await admin.from('org_sites').select('id, subdomain').eq('org_id', club.id).single();
    expect(siteRow?.subdomain).toBe(second);
    const { data: oldRow } = await admin.from('org_site_old_addresses').select('site_id, reserved_until, retired_by').eq('subdomain', first).single();
    expect(oldRow?.site_id).toBe(siteRow?.id);
    expect(oldRow?.retired_by).toBe(owner.id);
    const days = (Date.parse(oldRow!.reserved_until as string) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(360);
    expect(days).toBeLessThan(367);

    // The new address serves the site; the old one forwards to it, permanently.
    await expect.poll(async () => (await request.get(`/org/${second}`)).status(), { timeout: 30_000, intervals: [1000, 2000, 3000] }).toBe(200);
    await expect
      .poll(
        async () => {
          const res = await request.get(`/org/${first}`);
          return res.ok() && new URL(res.url()).pathname.endsWith(`/${second}`);
        },
        { timeout: 30_000, intervals: [1000, 2000, 3000] }
      )
      .toBe(true);
    let hop = await request.get(`/org/${first}`, { maxRedirects: 0 });
    // With the short addresses on, /org/{old} first 301s to /{old}; follow that one hop.
    if ((hop.headers().location ?? '').endsWith(`/${first}`)) hop = await request.get(hop.headers().location, { maxRedirects: 0 });
    expect([301, 308]).toContain(hop.status());
    expect(hop.headers().location ?? '').toMatch(new RegExp(`/${second}$`));

    // Another club cannot take the old address; the club that left it can.
    const asOther = await ownerApi.get(`/api/clubs/${other.id}/site/slug-options?candidate=${first}`);
    expect(((await asOther.json()) as { candidate: { availability: string } }).candidate.availability).toBe('taken');
    const refused = await ownerApi.post(`/api/clubs/${other.id}/site/setup`, {
      data: { subdomain: first, main: '#2e8b57', second: '#23406e', appearance: 'light', sections: SECTIONS },
    });
    expect(refused.status()).toBe(400);
    expect(await refused.text()).toContain('already taken');
    const asSelf = await ownerApi.get(`/api/clubs/${club.id}/site/slug-options?candidate=${first}`);
    expect(((await asSelf.json()) as { candidate: { availability: string } }).candidate.availability).toBe('available');

    // Going back: the first address is the site's again, and the second forwards to it.
    const back = await ownerApi.post(`/api/clubs/${club.id}/site/address`, { data: { subdomain: first } });
    expect(back.status(), await readErrorBody(back)).toBe(200);
    expect(((await back.json()) as { changed: boolean; subdomain: string }).subdomain).toBe(first);
    const { data: rows } = await admin.from('org_site_old_addresses').select('subdomain').eq('site_id', siteRow!.id);
    expect((rows ?? []).map(r => r.subdomain)).toEqual([second]);
    await expect.poll(async () => (await request.get(`/org/${first}`)).status(), { timeout: 30_000, intervals: [1000, 2000, 3000] }).toBe(200);
    await expect
      .poll(async () => new URL((await request.get(`/org/${second}`)).url()).pathname.endsWith(`/${first}`), { timeout: 30_000, intervals: [1000, 2000, 3000] })
      .toBe(true);

    // The same address again changes nothing; a stranger's request is refused.
    const same = await ownerApi.post(`/api/clubs/${club.id}/site/address`, { data: { subdomain: first } });
    expect(((await same.json()) as { changed: boolean }).changed).toBe(false);
    const strangerApi = await apiAs('state.json');
    try {
      const stranger = await strangerApi.post(`/api/clubs/${club.id}/site/address`, { data: { subdomain: second } });
      expect([403, 404]).toContain(stranger.status());
    } finally {
      await strangerApi.dispose();
    }
  } finally {
    await ownerApi.dispose();
    await admin.from('org_sites').delete().in('org_id', [club.id, other.id]);
    await deleteQaOrgs(admin, [club.id, other.id]);
  }
});
