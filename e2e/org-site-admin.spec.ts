import { test, expect } from './helpers/test';
import { createQaOrg, deleteQaOrgs } from './helpers/org';
import { adminClient, apiAs, loadQaUser, resetRateBucket } from './helpers/qa-user';

// Website setup, step 4, first part (Dec 19 2026): site admin, Home. One
// screen for what waits — a request to join (Approve / Decline) and a message
// from the site (Read) — over the lists the app already keeps, through the
// routes the console already uses. `docs/specs/site-setup.md`, "Step 4".

const stamp = Date.now().toString(); // the epoch: the sweep's QA-name rule keys on it

const SECTIONS = { schedule: true, stats: true, media: true, news: false, members: false, venues: true, sponsors: false, registration: true, contact: true };

async function readErrorBody(res: { text: () => Promise<string> }): Promise<string> {
  return (await res.text()).slice(0, 300);
}

test('@mobile site admin on a phone: the console door, the tiles, a message is read, a request to join is approved, a stranger is refused', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const owner = loadQaUser('user-b.json');
  const alpha = loadQaUser('user.json');
  const probe = await admin.from('org_join_requests').select('id').limit(1);
  test.skip(!!probe.error, `org_join_requests missing — run migration 236 (${probe.error?.message})`);

  const club = await createQaOrg(admin, 'club', {
    name: `QA Site Admin Golf Club ${stamp}`,
    owner_profile_id: owner.id,
    sport_key: 'golf',
    city: 'Kanata',
    region: 'ON',
    join_policy: 'approval',
  });
  const clubId = club.id;
  const ownerApi = await apiAs('state-b.json');
  const alphaApi = await apiAs('state.json');
  try {
    await admin.from('memberships').insert([{ org_id: clubId, profile_id: owner.id, role: 'owner', kind: 'follow' }]);
    await resetRateBucket(admin, 'org-site', owner.id);
    await resetRateBucket(admin, 'club-join', alpha.id);

    // A draft site made by the setup.
    const ideas = await ownerApi.get(`/api/clubs/${clubId}/site/slug-options`);
    const slug = ((await ideas.json()) as { suggestions: { slug: string; available: boolean }[] }).suggestions.find(s => s.available)?.slug;
    expect(slug, 'a free address idea').toBeTruthy();
    const setup = await ownerApi.post(`/api/clubs/${clubId}/site/setup`, { data: { subdomain: slug, main: '#2e8b57', second: '#23406e', appearance: 'light', sections: SECTIONS } });
    expect(setup.status(), await readErrorBody(setup)).toBe(201);
    const { data: siteRow } = await admin.from('org_sites').select('id').eq('org_id', clubId).single();

    // Two things wait: a request to join, and a message from the site's contact form.
    const asked = await alphaApi.post(`/api/clubs/${clubId}/members`);
    expect(asked.status(), await readErrorBody(asked)).toBe(200);
    expect(((await asked.json()) as { action: string }).action).toBe('requested');
    const sent = await admin
      .from('org_site_form_submissions')
      .insert({ site_id: siteRow!.id, kind: 'contact', fields: { name: 'Alex Parent', email: 'alex.parent@example.com', message: 'Do you take juniors on Tuesdays?' }, page_path: '/' })
      .select('id')
      .single();
    expect(sent.error?.message ?? null).toBeNull();
    const before = ((await (await ownerApi.get(`/api/clubs/${clubId}`)).json()) as { memberCount: number }).memberCount;

    const ownerCtx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 390, height: 844 } });
    try {
      const page = await ownerCtx.newPage();
      await page.goto(`/app/org/club/${clubId}`);
      const door = page.locator('[data-site-admin-door]');
      await door.scrollIntoViewIfNeeded({ timeout: 30_000 });
      await door.click();
      await expect(page).toHaveURL(new RegExp(`/app/org/club/${clubId}/site/admin$`), { timeout: 30_000 });
      await expect(page.locator('[data-site-admin]')).toBeVisible({ timeout: 30_000 });

      // The top bar and the tiles.
      await expect(page.locator('[data-site-admin-status="offline"]')).toHaveText('Offline');
      await expect(page.locator('[data-site-admin-address]')).toContainText(slug!);
      await expect(page.locator('[data-site-admin-view]')).toHaveCount(0); // a draft has no public page to view
      await expect(page.locator('[data-site-admin-waiting]')).toHaveText('2');
      await expect(page.locator('[data-site-admin-members]')).toHaveText(String(before));
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no horizontal overflow at 390px').toBeLessThanOrEqual(390);

      // The message: one line until it is read, then all of it and the address to answer.
      const message = page.locator('[data-site-admin-row="message"]');
      await expect(message).toContainText('Message from Alex Parent');
      await message.locator('[data-site-admin-read]').click();
      await expect(message.getByRole('link', { name: 'alex.parent@example.com' })).toBeVisible({ timeout: 20_000 });
      await expect(message.locator('[data-site-admin-note]')).toHaveText('Do you take juniors on Tuesdays?');
      await expect(message.locator('[data-site-admin-read]')).toHaveCount(0);
      await expect(page.locator('[data-site-admin-waiting]')).toHaveText('1');
      const { data: readRow } = await admin.from('org_site_form_submissions').select('read_at').eq('id', sent.data!.id).single();
      expect(readRow?.read_at).not.toBeNull();

      // The request to join: Decline asks first and can be backed out of; Approve makes a member.
      const join = page.locator('[data-site-admin-row="join"]');
      await expect(join).toContainText('Asks to join');
      const approve = join.locator('[data-site-admin-approve]');
      const box = await approve.boundingBox();
      expect(box && box.height >= 44 && box.x + box.width <= 390, 'Approve is a full tap target inside the screen').toBe(true);
      await join.locator('[data-site-admin-decline]').click();
      await expect(page.getByText('The request is removed; they can ask again.')).toBeVisible();
      await page.getByRole('button', { name: 'Keep it' }).click();
      await expect(join).toBeVisible();
      await approve.click();
      await expect(join).toHaveCount(0, { timeout: 20_000 });
      await expect(page.locator('[data-site-admin-waiting]')).toHaveText('0');
      await expect(page.locator('[data-site-admin-members]')).toHaveText(String(before + 1));
      const { data: member } = await admin.from('memberships').select('id').eq('org_id', clubId).eq('profile_id', alpha.id);
      expect(member ?? []).toHaveLength(1);
      const { data: left } = await admin.from('org_join_requests').select('id').eq('org_id', clubId);
      expect(left ?? []).toHaveLength(0);

      // Opened again, nothing waits.
      await page.reload();
      await expect(page.locator('[data-site-admin-clear]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-site-admin-waiting]')).toHaveText('0');

      // Edit site opens the setup.
      await page.locator('[data-site-admin-edit]').click();
      await expect(page).toHaveURL(new RegExp(`/app/org/club/${clubId}/site/setup$`), { timeout: 30_000 });
    } finally {
      await ownerCtx.close();
    }

    // A member who does not run the site is refused in plain words.
    const alphaCtx = await browser.newContext({ storageState: 'e2e/.auth/state.json', viewport: { width: 390, height: 844 } });
    try {
      const page = await alphaCtx.newPage();
      await page.goto(`/app/org/club/${clubId}/site/admin`);
      await expect(page.locator('[data-site-admin-refused]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-site-admin]')).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Go home' })).toBeVisible();
    } finally {
      await alphaCtx.close();
    }
  } finally {
    await ownerApi.dispose();
    await alphaApi.dispose();
    await admin.from('org_sites').delete().eq('org_id', clubId);
    await deleteQaOrgs(admin, [clubId]);
  }
});

test('@mobile site admin lists on a phone: the Lists tab, message filters with counts, mark read, archive and restore, the download', async ({ browser }) => {
  test.setTimeout(180_000);
  const admin = adminClient();
  const owner = loadQaUser('user-b.json');
  const club = await createQaOrg(admin, 'club', { name: `QA Site Lists Golf Club ${stamp}`, owner_profile_id: owner.id, sport_key: 'golf', city: 'Kanata', region: 'ON' });
  const clubId = club.id;
  const ownerApi = await apiAs('state-b.json');
  try {
    await admin.from('memberships').insert([{ org_id: clubId, profile_id: owner.id, role: 'owner', kind: 'follow' }]);
    await resetRateBucket(admin, 'org-site', owner.id);
    const ideas = await ownerApi.get(`/api/clubs/${clubId}/site/slug-options`);
    const slug = ((await ideas.json()) as { suggestions: { slug: string; available: boolean }[] }).suggestions.find(s => s.available)?.slug;
    const setup = await ownerApi.post(`/api/clubs/${clubId}/site/setup`, { data: { subdomain: slug, main: '#2e8b57', second: '#23406e', appearance: 'light', sections: SECTIONS } });
    expect(setup.status(), await readErrorBody(setup)).toBe(201);
    const { data: siteRow } = await admin.from('org_sites').select('id').eq('org_id', clubId).single();
    const seeded = await admin.from('org_site_form_submissions').insert([
      { site_id: siteRow!.id, kind: 'contact', fields: { name: 'Alex Parent', email: 'alex.parent@example.com', message: 'Do you take juniors, on Tuesdays?' }, page_path: '/' },
      { site_id: siteRow!.id, kind: 'interest', fields: { name: 'Sam Keen', email: 'sam.keen@example.com', phone: '+1 613 555 0100', ageGroup: 'U12' }, page_path: '/', read_at: new Date().toISOString() },
    ]);
    expect(seeded.error?.message ?? null).toBeNull();

    const ctx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 390, height: 844 }, acceptDownloads: true });
    try {
      const page = await ctx.newPage();
      await page.goto(`/app/org/club/${clubId}/site/admin`);
      await page.locator('[data-site-admin-tab="lists"]').click({ timeout: 30_000 });
      await expect(page).toHaveURL(new RegExp(`/app/org/club/${clubId}/site/admin/lists$`), { timeout: 30_000 });
      const panel = page.locator('[data-site-admin-list-panel="messages"]');
      await expect(panel).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-site-admin-tab="lists"]')).toHaveAttribute('aria-current', 'page');

      // The chips carry the counts; a filter narrows the list.
      await expect(page.locator('[data-site-admin-filter="all"]')).toContainText('2');
      await expect(page.locator('[data-site-admin-filter="new"]')).toContainText('1');
      await expect(page.locator('[data-site-admin-filter="read"]')).toContainText('1');
      await expect(panel.locator('[data-site-admin-message]')).toHaveCount(2);
      await expect(panel.getByText('+1 613 555 0100')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth), 'no horizontal overflow at 390px').toBeLessThanOrEqual(390);
      await page.locator('[data-site-admin-filter="new"]').click();
      await expect(panel.locator('[data-site-admin-message]')).toHaveCount(1);
      await expect(panel.locator('[data-site-admin-message="new"]')).toContainText('Alex Parent');

      // Mark read: it leaves New.
      const mark = panel.locator('[data-site-admin-mark="read"]');
      const box = await mark.boundingBox();
      expect(box && box.height >= 44, 'Mark read is a full tap target').toBe(true);
      await mark.click();
      await expect(panel.locator('[data-site-admin-empty]')).toHaveText('Nothing under this filter.', { timeout: 20_000 });
      await expect(page.locator('[data-site-admin-filter="new"]')).toContainText('0');
      await expect(page.locator('[data-site-admin-filter="read"]')).toContainText('2');

      // Archive one, find it under Archived, restore it.
      await page.locator('[data-site-admin-filter="all"]').click();
      await panel.locator('[data-site-admin-message]', { hasText: 'Sam Keen' }).locator('[data-site-admin-mark="archive"]').click();
      await expect(page.locator('[data-site-admin-filter="archived"]')).toContainText('1', { timeout: 20_000 });
      await page.locator('[data-site-admin-filter="archived"]').click();
      await expect(panel.locator('[data-site-admin-message="archived"]')).toContainText('Sam Keen');
      const { data: archivedRows } = await admin.from('org_site_form_submissions').select('id').eq('site_id', siteRow!.id).not('archived_at', 'is', null);
      expect(archivedRows ?? []).toHaveLength(1);
      await panel.locator('[data-site-admin-mark="restore"]').click();
      await expect(page.locator('[data-site-admin-filter="archived"]')).toContainText('0', { timeout: 20_000 });

      // The download is what the admin is looking at: both messages, the phone number made safe for a spreadsheet.
      await page.locator('[data-site-admin-filter="all"]').click();
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-site-admin-download="messages"]').click()]);
      expect(download.suggestedFilename()).toMatch(/^messages-\d{4}-\d{2}-\d{2}\.csv$/);
      const stream = await download.createReadStream();
      const chunks: Buffer[] = [];
      for await (const chunk of stream) chunks.push(chunk as Buffer);
      const csv = Buffer.concat(chunks).toString('utf8');
      expect(csv.split('\r\n')[0]).toBe('Name,Email,Phone,Age group,Message,Form,Received,State');
      expect(csv).toContain('Alex Parent,alex.parent@example.com,,,"Do you take juniors, on Tuesdays?",Contact,');
      expect(csv).toContain("Sam Keen,sam.keen@example.com,'+1 613 555 0100,U12,,Interest,");

      // The other list, and back to Home.
      await page.locator('[data-site-admin-list="joins"]').click();
      await expect(page.locator('[data-site-admin-list-panel="joins"] [data-site-admin-empty]')).toHaveText('Nobody is waiting to join.');
      await page.locator('[data-site-admin-tab="home"]').click();
      await expect(page.locator('[data-site-admin-clear]')).toBeVisible({ timeout: 30_000 });
    } finally {
      await ctx.close();
    }
  } finally {
    await ownerApi.dispose();
    await admin.from('org_sites').delete().eq('org_id', clubId);
    await deleteQaOrgs(admin, [clubId]);
  }
});
