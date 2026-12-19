import { test, expect } from './helpers/test';
import { createQaOrg, deleteQaOrgs } from './helpers/org';
import { adminClient, apiAs, loadQaUser, readErrorBody, resetRateBucket } from './helpers/qa-user';
import { publishSite, revisionsSupported } from './helpers/org-site';

// Site Builder phase 11 — the template gallery. An entry is family + design
// tokens + a seed plan; `apply_gallery` writes it over the DRAFT, generating
// the welcome from the org's real facts and a map from its first venue with
// coordinates. 'keep' leaves the manager's tiles alone; 'clean' clears them.
// Skips (green) pre-180 — the layout has nowhere to live without revisions.
//
// P11-A drives the API; P11-B drives the gallery window on a FRESH site
// (never arranged, never published — the editor opens it by itself).

type CanvasWidget = { id: string; key: string; x: number; y: number; w: number; h: number; cv: number; config: Record<string, unknown>; visibility: string };
type Canvas = {
  site: { template_id: string; theme_token_set: Record<string, unknown> };
  layout: { version: 1; cols: 12; widgets: CanvasWidget[] };
  draft: unknown;
  gallery: { orgName: string; city: string | null; region: string | null; venues: { id: string; name: string; lat: number | null; lng: number | null }[] };
};

test('org site: a gallery entry re-lays the draft — family, tokens, a welcome in the org’s words, a map at the venue; clean clears the manager’s tiles', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = loadQaUser('user-b.json');
  const admin = adminClient();
  await resetRateBucket(admin, 'org-site', owner.id);
  const ownerApi = await apiAs('state-b.json');
  const stamp = Date.now();
  const league = await createQaOrg(admin, 'league', { name: `QA Start League ${stamp}`, sport_key: 'ice_hockey', owner_profile_id: owner.id, city: 'Kanata', region: 'ON' });
  const leagueId = league.id;
  await admin.from('memberships').insert([{ org_id: leagueId, profile_id: owner.id, role: 'owner' }]);

  try {
    // One venue WITH coordinates (mig 141 lat/lng) — the map's source.
    const { data: rink, error: venueError } = await admin
      .from('venues')
      .insert({ org_id: leagueId, name: `QA Rink ${stamp}`, city: 'Kanata', region: 'ON', lat: 45.3, lng: -75.9 })
      .select('id')
      .single();
    expect(venueError, venueError?.message).toBeNull();

    let res = await ownerApi.post(`/api/leagues/${leagueId}/site`);
    expect(res.status(), await readErrorBody(res)).toBe(200);
    const subdomain = (await res.json()).site.subdomain as string;
    res = await ownerApi.patch(`/api/leagues/${leagueId}/site`, { data: { action: 'publish' } });
    expect(res.status(), await readErrorBody(res)).toBe(200);
    test.skip(!(await revisionsSupported(ownerApi, 'league', leagueId)), 'org_site_revisions missing — run migration 180');

    // The canvas carries the org facts the gallery writes from — the same the server applies.
    let canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
    expect(canvas.gallery.orgName).toBe(`QA Start League ${stamp}`);
    expect(canvas.gallery.venues.find(v => v.id === rink!.id)).toMatchObject({ lat: 45.3, lng: -75.9 });
    expect(canvas.site.template_id).toBe('classic');

    // An unknown entry or mode is refused at the schema.
    res = await ownerApi.patch(`/api/leagues/${leagueId}/site`, { data: { action: 'apply_gallery', entryId: 'nope' } });
    expect(res.status()).toBe(400);
    res = await ownerApi.patch(`/api/leagues/${leagueId}/site`, { data: { action: 'apply_gallery', entryId: 'simple', mode: 'wipe' } });
    expect(res.status()).toBe(400);

    // team-scoreboard: bold family, oswald + compact + tiles; the welcome and the map generated.
    res = await ownerApi.patch(`/api/leagues/${leagueId}/site`, { data: { action: 'apply_gallery', entryId: 'team-scoreboard' } });
    expect(res.status(), await readErrorBody(res)).toBe(200);
    const applied = (await res.json()) as { ok: boolean; entryId: string; templateId: string | null; draft: unknown };
    expect(applied.entryId).toBe('team-scoreboard');
    expect(applied.templateId).toBe('bold');
    expect(applied.draft).not.toBeNull();
    canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
    expect(canvas.site.template_id).toBe('bold');
    expect(canvas.site.theme_token_set).toMatchObject({ typeface: 'oswald', density: 'compact', teams: 'tiles' });
    const welcome = canvas.layout.widgets.find(w => w.id === 'seed:welcome');
    expect(welcome?.key).toBe('text');
    expect(JSON.stringify(welcome?.config)).toContain(`Welcome to QA Start League ${stamp}`);
    expect(JSON.stringify(welcome?.config)).toContain('ice hockey');
    expect(JSON.stringify(welcome?.config)).toContain('Kanata, ON');
    const map = canvas.layout.widgets.find(w => w.id === 'seed:map');
    expect(map?.key).toBe('embed');
    expect(map?.config).toMatchObject({ title: 'Where we play', embed: { provider: 'osm', marker: [45.3, -75.9] } });
    expect(canvas.layout.widgets[0].key).toBe('hero');
    // Module instances keep the legacy ids — nothing the org lacks was created.
    for (const w of canvas.layout.widgets) if (w.key !== 'text' && w.key !== 'embed') expect(w.id, w.key).toBe(`legacy:${w.key}`);

    // The manager adds a tile of their own, then re-applies 'simple' in keep mode: the tile survives,
    // the welcome keeps its id; clean mode clears the tile and regenerates the welcome.
    const bottom = Math.max(...canvas.layout.widgets.map(w => w.y + w.h));
    const mine: CanvasWidget = { id: 'w_00000000000011a1', key: 'text', x: 0, y: bottom, w: 12, h: 3, cv: 1, visibility: 'public', config: { blocks: [{ type: 'paragraph', text: `Mine ${stamp}` }] } };
    res = await ownerApi.put(`/api/leagues/${leagueId}/site/draft`, { data: { layout: { ...canvas.layout, widgets: [...canvas.layout.widgets, mine] } } });
    expect(res.status(), await readErrorBody(res)).toBe(200);
    res = await ownerApi.patch(`/api/leagues/${leagueId}/site`, { data: { action: 'apply_gallery', entryId: 'simple', mode: 'keep' } });
    expect(res.status(), await readErrorBody(res)).toBe(200);
    canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
    expect(canvas.site.template_id).toBe('classic');
    // 'simple' names no typeface → the current one stays; the design keys were stripped.
    expect(canvas.site.theme_token_set.typeface).toBe('oswald');
    expect(canvas.site.theme_token_set.density).toBeUndefined();
    expect(canvas.layout.widgets.some(w => w.id === mine.id)).toBe(true);
    expect(canvas.layout.widgets.some(w => w.id === 'seed:welcome')).toBe(true);
    res = await ownerApi.patch(`/api/leagues/${leagueId}/site`, { data: { action: 'apply_gallery', entryId: 'simple', mode: 'clean' } });
    expect(res.status(), await readErrorBody(res)).toBe(200);
    canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
    expect(canvas.layout.widgets.some(w => w.id === mine.id)).toBe(false);
    expect(canvas.layout.widgets.some(w => w.id === 'seed:welcome')).toBe(true);
    // simple + clean = hero, welcome, schedule, contact — the rest omitted.
    expect(canvas.layout.widgets.map(w => w.key).sort()).toEqual(['contact', 'hero', 'schedule', 'text']);

    // B6: an EMPTY content tile reaches the in-app composition for managers only (the door), never for a visitor.
    canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
    const emptyTile: CanvasWidget = { id: 'w_000000000000b6e1', key: 'text', x: 0, y: Math.max(...canvas.layout.widgets.map(w => w.y + w.h)), w: 12, h: 3, cv: 1, visibility: 'public', config: { blocks: [] } };
    res = await ownerApi.put(`/api/leagues/${leagueId}/site/draft`, { data: { layout: { ...canvas.layout, widgets: [...canvas.layout.widgets, emptyTile] } } });
    expect(res.status(), await readErrorBody(res)).toBe(200);
    await publishSite(ownerApi, 'league', leagueId);
    const ownerOrg = (await (await ownerApi.get(`/api/leagues/${leagueId}`)).json()) as { composition: { widgets: { id: string; tile?: unknown }[] } | null };
    const door = ownerOrg.composition?.widgets.find(w => w.id === emptyTile.id);
    expect(door, 'managers get the empty tile as a door').toBeDefined();
    expect(door!.tile).toBeUndefined();
    const anonApi = await browser.newContext({ storageState: 'e2e/.auth/anon.json' });
    try {
      const anonOrg = (await (await anonApi.request.get(`/api/leagues/${leagueId}`)).json()) as { composition: { widgets: { id: string }[] } | null };
      expect(anonOrg.composition?.widgets.some(w => w.id === emptyTile.id) ?? false).toBe(false);
    } finally {
      await anonApi.close();
    }

    // Back to the scoreboard, published: the public page carries the welcome and the OSM frame.
    res = await ownerApi.patch(`/api/leagues/${leagueId}/site`, { data: { action: 'apply_gallery', entryId: 'team-scoreboard', mode: 'clean' } });
    expect(res.status(), await readErrorBody(res)).toBe(200);
    await publishSite(ownerApi, 'league', leagueId);
    const anon = await browser.newContext({ storageState: 'e2e/.auth/anon.json' });
    try {
      let html = '';
      await expect
        .poll(async () => {
          html = await (await anon.request.get(`/org/${subdomain}`)).text();
          return html.includes(`Welcome to QA Start League ${stamp}`);
        }, { timeout: 30_000, intervals: [1000, 2000, 3000] })
        .toBe(true);
      expect(html).toContain('Kanata, ON');
      expect(html).toContain('data-widget-id="seed:welcome"');
      expect(html).toContain('data-widget-id="seed:map"');
      expect(html).toContain('openstreetmap.org/export/embed.html');
      expect(html).toContain('data-template="bold"');
    } finally {
      await anon.close();
    }
  } finally {
    await ownerApi.dispose();
    await deleteQaOrgs(admin, [leagueId]);
  }
});

test('org site: a fresh site’s first editor visit opens the gallery — skip keeps the seed; Start from → Use this re-lays the draft; publish; admin metrics are admin-only', async ({ browser }) => {
  test.setTimeout(180_000);
  const owner = loadQaUser('user-b.json');
  const admin = adminClient();
  await resetRateBucket(admin, 'org-site', owner.id);
  const ownerApi = await apiAs('state-b.json');
  const stamp = Date.now();
  const league = await createQaOrg(admin, 'league', { name: `QA Fresh League ${stamp}`, sport_key: 'ice_hockey', owner_profile_id: owner.id, city: 'Kanata', region: 'ON' });
  const leagueId = league.id;
  await admin.from('memberships').insert([{ org_id: leagueId, profile_id: owner.id, role: 'owner' }]);

  try {
    await admin.from('venues').insert({ org_id: leagueId, name: `QA Fresh Rink ${stamp}`, city: 'Kanata', region: 'ON', lat: 45.3, lng: -75.9 });
    let res = await ownerApi.post(`/api/leagues/${leagueId}/site`);
    expect(res.status(), await readErrorBody(res)).toBe(200);
    const subdomain = (await res.json()).site.subdomain as string;
    test.skip(!(await revisionsSupported(ownerApi, 'league', leagueId)), 'org_site_revisions missing — run migration 180');
    // The metrics route is admin-only: a league owner holds no console cookie and is refused (401 since B3).
    res = await ownerApi.get('/api/admin/site-metrics');
    expect(res.status()).toBe(401);

    const ownerCtx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 1280, height: 900 } });
    try {
      const page = await ownerCtx.newPage();
      await page.goto(`/app/org/league/${leagueId}/site/edit`);
      await expect(page.locator('[data-sb-canvas]')).toBeVisible({ timeout: 30_000 });
      // Fresh site (no draft, not live, the seed layout): the gallery opens itself, with Skip.
      const gallery = page.locator('[data-larger-window="sb-gallery"]');
      await expect(gallery).toBeVisible({ timeout: 15_000 });
      const cards = gallery.locator('[data-sb-gallery-card]');
      expect(await cards.count()).toBeGreaterThanOrEqual(3);
      // A thumbnail shows the org's REAL words (the generated welcome heading).
      await expect(gallery.locator('[data-sb-gallery-card="team-scoreboard"]')).toContainText(`Welcome to QA Fresh League ${stamp}`);
      await expect(gallery.locator('[data-sb-gallery-card="team-scoreboard"]')).toContainText(`Map · QA Fresh Rink ${stamp}`);
      await gallery.locator('[data-sb-gallery-skip]').click();
      await expect(gallery).toBeHidden();
      // Skip wrote nothing: still no draft.
      let canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
      expect(canvas.draft).toBeNull();

      // The pill reopens it (no Skip now — Close); Use this on the scoreboard.
      await page.getByRole('button', { name: 'Start from', exact: true }).click();
      await expect(gallery).toBeVisible();
      await expect(gallery.locator('[data-sb-gallery-skip]')).toHaveText('Close');
      await gallery.locator('[data-sb-gallery-skip]').click();
      // H7: an edit still inside the autosave debounce is SAVED before the
      // design applies — rename a section, open the gallery at once, Use this.
      const kept = page.locator('[data-sb-widget]:not([data-sb-widget="hero"])').first();
      const keptKey = await kept.getAttribute('data-sb-widget');
      await kept.locator('.sb-frame-controls').click();
      await page.locator(`[data-sb-panel="${keptKey}"]`).getByLabel('Section title').fill(`Kept ${stamp}`);
      await expect(page.locator('[data-sb-dirty="1"]')).toBeVisible({ timeout: 5_000 });
      await page.getByRole('button', { name: 'Start from', exact: true }).click();
      await expect(gallery).toBeVisible();
      await gallery.locator('[data-sb-gallery-mode="clean"]').check();
      await gallery.locator('[data-sb-gallery-card="team-scoreboard"] [data-sb-gallery-use]').click();
      await expect(gallery).toBeHidden({ timeout: 15_000 });
      // The editor reloaded from the server: bold family on the canvas, the welcome tile present, nothing unsaved.
      await expect(page.locator('[data-sb-canvas][data-template="bold"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-sb-instance="seed:welcome"]')).toBeVisible();
      await expect(page.locator('[data-sb-instance="seed:welcome"]')).toContainText(`Welcome to QA Fresh League ${stamp}`);
      await expect(page.locator('[data-sb-dirty="0"]')).toBeVisible();
      canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
      expect(canvas.draft).not.toBeNull();
      expect(canvas.site.template_id).toBe('bold');
      // The renamed section kept its title through the design (the flush landed first; keep/clean both keep module titles).
      expect(canvas.layout.widgets.some(w => w.config.title === `Kept ${stamp}`)).toBe(true);
      // B6: KEEP mode from the UI — a manager's own paragraph survives a second design.
      const mineTile: CanvasWidget = { id: 'w_000000000000b6a1', key: 'text', x: 0, y: Math.max(...canvas.layout.widgets.map(w => w.y + w.h)), w: 12, h: 3, cv: 1, visibility: 'public', config: { blocks: [{ type: 'paragraph', text: `Mine ${stamp}` }] } };
      res = await ownerApi.put(`/api/leagues/${leagueId}/site/draft`, { data: { layout: { ...canvas.layout, widgets: [...canvas.layout.widgets, mineTile] } } });
      expect(res.status(), await readErrorBody(res)).toBe(200);
      await page.reload();
      await expect(page.locator('[data-sb-canvas]')).toBeVisible({ timeout: 30_000 });
      await page.getByRole('button', { name: 'Start from', exact: true }).click();
      await expect(gallery).toBeVisible();
      await gallery.locator('[data-sb-gallery-mode="keep"]').check();
      await gallery.locator('[data-sb-gallery-card="simple"] [data-sb-gallery-use]').click();
      await expect(gallery).toBeHidden({ timeout: 15_000 });
      await expect(page.locator('[data-sb-canvas][data-template="classic"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator(`[data-sb-instance="${mineTile.id}"]`)).toBeVisible();
      canvas = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as Canvas;
      expect(canvas.layout.widgets.some(w => w.id === mineTile.id)).toBe(true);
      // Back to the scoreboard for the rest of the flow.
      await page.getByRole('button', { name: 'Start from', exact: true }).click();
      await gallery.locator('[data-sb-gallery-mode="clean"]').check();
      await gallery.locator('[data-sb-gallery-card="team-scoreboard"] [data-sb-gallery-use]').click();
      await expect(gallery).toBeHidden({ timeout: 15_000 });
      await expect(page.locator('[data-sb-canvas][data-template="bold"]')).toBeVisible({ timeout: 30_000 });
      // The arrange step is done (the checklist counts a design as arranging); the gallery is not re-offered on reload.
      await expect(page.locator('[data-sb-checklist-step="arrange"]')).toHaveAttribute('data-done', '1');
      await page.reload();
      await expect(page.locator('[data-sb-canvas]')).toBeVisible({ timeout: 30_000 });
      await expect(gallery).toHaveCount(0);
      // H6: a site that is not live publishes THE SITE from the editor — one
      // button takes it live and promotes the draft; the checklist's last
      // step completes here, with no trip to the console.
      await expect(page.locator('[data-sb-checklist-step="publish"]')).toHaveAttribute('data-done', '0');
      await page.getByRole('button', { name: 'Publish site', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Your site is live' })).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-sb-canvas]')).toBeVisible({ timeout: 30_000 });
      await expect
        .poll(async () => {
          const c = (await (await ownerApi.get(`/api/leagues/${leagueId}/site/canvas`)).json()) as { draft: { hasUnpublishedChanges: boolean } | null; published?: boolean };
          return c.published === true && (c.draft === null || c.draft.hasUnpublishedChanges === false);
        }, { timeout: 20_000 })
        .toBe(true);
      // Live now: the button reads "Publish changes"; the publish step is done (or the rail is gone).
      await expect(page.getByRole('button', { name: 'Publish changes', exact: true })).toBeVisible();
      const publishStep = page.locator('[data-sb-checklist-step="publish"]');
      if ((await publishStep.count()) > 0) await expect(publishStep).toHaveAttribute('data-done', '1');
    } finally {
      await ownerCtx.close();
    }
    const anon = await browser.newContext({ storageState: 'e2e/.auth/anon.json' });
    try {
      let html = '';
      await expect
        .poll(async () => {
          html = await (await anon.request.get(`/org/${subdomain}`)).text();
          return html.includes(`Welcome to QA Fresh League ${stamp}`);
        }, { timeout: 30_000, intervals: [1000, 2000, 3000] })
        .toBe(true);
      expect(html).toContain('data-template="bold"');
      expect(html).toContain('data-widget-id="seed:welcome"');
    } finally {
      await anon.close();
    }
  } finally {
    await ownerApi.dispose();
    await deleteQaOrgs(admin, [leagueId]);
  }
});

test('@mobile org site editor on a phone: the sections list, the gallery offer (Skip), Preview opens a tab, Publish site takes it live', async ({ browser }) => {
  test.setTimeout(120_000);
  const owner = loadQaUser('user-b.json');
  const admin = adminClient();
  await resetRateBucket(admin, 'org-site', owner.id);
  const ownerApi = await apiAs('state-b.json');
  const stamp = Date.now();
  const league = await createQaOrg(admin, 'league', { name: `QA Phone League ${stamp}`, sport_key: 'ice_hockey', owner_profile_id: owner.id });
  const leagueId = league.id;
  await admin.from('memberships').insert([{ org_id: leagueId, profile_id: owner.id, role: 'owner' }]);
  try {
    const res = await ownerApi.post(`/api/leagues/${leagueId}/site`);
    expect(res.status(), await readErrorBody(res)).toBe(200);
    const subdomain = (await res.json()).site.subdomain as string;
    test.skip(!(await revisionsSupported(ownerApi, 'league', leagueId)), 'org_site_revisions missing — run migration 180');
    const ctx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 390, height: 844 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`/app/org/league/${leagueId}/site/edit`);
      // Sep 11 2026: the phone editor is the Sections list, and a fresh site's
      // gallery offer shows here too (a bottom sheet) — Skip keeps the seed.
      const gallery = page.locator('[data-larger-window="sb-gallery"]');
      await expect(gallery).toBeVisible({ timeout: 30_000 });
      await gallery.locator('[data-sb-gallery-skip]').click();
      await expect(gallery).toBeHidden();
      await expect(page.locator('[data-sb-sections]')).toBeVisible();
      expect(await page.locator('[data-sb-section]').count()).toBeGreaterThan(3);
      // H7: Preview opens a tab ON the click (popup-safe), pointed at the preview.
      const [popup] = await Promise.all([ctx.waitForEvent('page'), page.getByRole('button', { name: 'Preview', exact: true }).click()]);
      await popup.waitForURL(/\/preview\//, { timeout: 30_000 });
      await popup.close();
      // H6/H7: the phone notice's Publish takes the site live.
      await page.getByRole('button', { name: 'Publish site', exact: true }).click();
      await expect(page.getByRole('status').filter({ hasText: 'Your site is live' })).toBeVisible({ timeout: 15_000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    } finally {
      await ctx.close();
    }
    await expect.poll(async () => (await ownerApi.get(`/org/${subdomain}`)).status(), { timeout: 30_000, intervals: [1000, 2000, 3000] }).toBe(200);
  } finally {
    await ownerApi.dispose();
    await deleteQaOrgs(admin, [leagueId]);
  }
});

// Dec 19 2026 — the five-step setup (Sport, Address, Look, Sections, Admin).
// For a GOLF organization it replaces the Sep 11 welcome card of twelve
// designs: the wizard still lands a manager on the console's `?welcome=1`,
// where the card now opens the setup. One call stores the sections and the
// look in the draft; nothing goes live. Every other sport keeps the design
// card and the console's address picker.
/** A club request provisions the org AND its site (Onboarding v2) — the
 *  exact path the wizard takes before it lands on `?welcome=1`. Sweeps the
 *  owner's stale requests and rate buckets first. Both welcome tests use it. */
async function provisionGolfClub(admin: ReturnType<typeof adminClient>, owner: { id: string }, ownerApi: Awaited<ReturnType<typeof apiAs>>, name: string): Promise<{ clubId: string; subdomain: string }> {
  const { data: stale } = await admin.from('org_requests').select('created_org_id').eq('requester_profile_id', owner.id);
  const staleIds = (stale ?? []).map(r => r.created_org_id as string | null).filter((id): id is string => !!id);
  if (staleIds.length) await deleteQaOrgs(admin, staleIds);
  await admin.from('org_requests').delete().eq('requester_profile_id', owner.id);
  await resetRateBucket(admin, 'club-request', owner.id);
  await resetRateBucket(admin, 'org-site', owner.id);
  await resetRateBucket(admin, 'org-site-draft', owner.id);
  const requested = await ownerApi.post('/api/clubs/requests', {
    data: { name, capabilities: { operatesCompetitions: true, operatesTeams: false }, siteDraft: { sports: ['golf'] } },
  });
  expect(requested.status(), await readErrorBody(requested)).toBe(200);
  const clubId = ((await requested.json()) as { orgId: string | null }).orgId;
  expect(clubId, 'the club was provisioned').toBeTruthy();
  const { data: siteRow } = await admin.from('org_sites').select('subdomain').eq('org_id', clubId!).single();
  return { clubId: clubId!, subdomain: siteRow!.subdomain as string };
}

test('@mobile a golf club on a phone: the welcome card opens the setup, the bigger-screen notice shows once, Save stores the sections and the look in the draft', async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = loadQaUser('user-b.json');
  const admin = adminClient();
  const stamp = Date.now();
  const ownerApi = await apiAs('state-b.json');
  let clubId: string | null = null;
  try {
    const provisioned = await provisionGolfClub(admin, owner, ownerApi, `QA Welcome Golf Club ${stamp}`);
    clubId = provisioned.clubId;
    const subdomain = provisioned.subdomain;
    test.skip(!(await revisionsSupported(ownerApi, 'club', clubId)), 'org_site_revisions missing — run migration 180');

    const ctx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 390, height: 844 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`/app/org/club/${clubId}?welcome=1`);
      // The welcome card is the setup's door; the design gallery is not offered.
      const door = page.locator('[data-welcome-setup]');
      await expect(door).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-welcome-design]')).toHaveCount(0);
      await door.getByRole('link', { name: 'Start' }).click();
      await expect(page).toHaveURL(new RegExp(`/app/org/club/${clubId}/site/setup`), { timeout: 30_000 });

      // Under 768 px the notice comes first, once.
      await expect(page.locator('[data-setup-notice]')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByRole('heading', { name: 'Best on a bigger screen' })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await page.locator('[data-setup-notice-continue]').click();

      // The wizard already made the site, so this is "Edit site": golf is lit
      // and the address is the site's own, locked.
      await expect(page.locator('[data-site-setup="edit"]')).toBeVisible();
      await expect(page.locator('[data-setup-sport="golf"]')).toHaveAttribute('aria-pressed', 'true');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await page.locator('[data-setup-step="address"]').click();
      await expect(page.getByLabel('Web address')).toHaveValue(subdomain);
      await expect(page.locator('[data-setup-address-status="free"]')).toHaveText('Yours');

      // Look: both colours and the background; the preview opens under its button.
      await page.locator('[data-setup-next]').click();
      await page.locator('[data-setup-swatch="main"][aria-label="Green"]').click();
      await page.locator('[data-setup-swatch="second"][aria-label="Navy"]').click();
      await page.locator('[data-setup-ground="light"]').click();
      await page.locator('[data-setup-preview-toggle]').click();
      await expect(page.locator('[data-setup-home][data-setup-appearance="light"]')).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
      await page.locator('[data-setup-preview-toggle]').click();

      // Sections: a wizard site starts with its sections on; Announcements goes off.
      await page.locator('[data-setup-next]').click();
      const news = page.locator('[data-setup-switch="news"]');
      await expect(news).toHaveAttribute('aria-checked', 'true');
      await news.click();
      await expect(news).toHaveAttribute('aria-checked', 'false');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

      // Admin, then Save: back on the console's Website section.
      await page.locator('[data-setup-next]').click();
      await expect(page.locator('[data-setup-panel="admin"]')).toBeVisible();
      await page.locator('[data-setup-finish]').click();
      await expect(page).toHaveURL(new RegExp(`/app/org/club/${clubId}#website$`), { timeout: 30_000 });

      // The draft holds what was chosen; modules outside the golf list are off.
      const read = await ownerApi.get(`/api/clubs/${clubId}/site`);
      expect(read.status(), await readErrorBody(read)).toBe(200);
      const body = (await read.json()) as { site: { theme_token_set: Record<string, unknown> }; modules: { module_key: string; enabled: boolean }[]; draft: unknown };
      expect(body.draft, 'the setup wrote a draft').not.toBeNull();
      expect(body.site.theme_token_set).toMatchObject({ accent: '#2e8b57', second: '#23406e', appearance: 'light', typeface: 'playfair' });
      const enabled = Object.fromEntries(body.modules.map(m => [m.module_key, m.enabled]));
      expect(enabled.news).toBe(false);
      expect(enabled.teams).toBe(false);
      expect(enabled.schedule).toBe(true);
      expect(enabled.standings).toBe(true);

      // The notice does not come back on this phone.
      await page.goto(`/app/org/club/${clubId}/site/setup`);
      await expect(page.locator('[data-site-setup="edit"]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-setup-notice]')).toHaveCount(0);
    } finally {
      await ctx.close();
    }
    // Nothing went live: the public address still answers "no site here".
    expect((await ownerApi.get(`/org/${subdomain}`)).status()).toBe(404);
  } finally {
    await ownerApi.dispose();
    if (clubId) await deleteQaOrgs(admin, [clubId]);
    await admin.from('org_requests').delete().eq('requester_profile_id', owner.id);
  }
});

// The same setup on a laptop, for a golf club that has NO site yet: the
// console's "Create your site" is the door, the steps and the preview sit side
// by side, the address is checked as it is typed, and "Create my site" makes
// the site as a draft with the chosen sections and look.
test('a golf club with no site on a laptop: Create your site opens the five steps, the address is checked, Create my site makes a draft site', async ({ browser }) => {
  test.setTimeout(150_000);
  const owner = loadQaUser('user-b.json');
  const admin = adminClient();
  const stamp = Date.now();
  const ownerApi = await apiAs('state-b.json');
  let clubId: string | null = null;
  try {
    await resetRateBucket(admin, 'org-site', owner.id);
    const club = await createQaOrg(admin, 'club', { name: `QA Setup Golf Club ${stamp}`, sport_key: 'golf', owner_profile_id: owner.id, city: 'Kanata', region: 'ON' });
    clubId = club.id;
    await admin.from('memberships').insert([{ org_id: clubId, profile_id: owner.id, role: 'owner' }]);

    const ctx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 1280, height: 900 } });
    try {
      const page = await ctx.newPage();
      await page.goto(`/app/org/club/${clubId}`);
      const door = page.locator('[data-site-setup-door="new"]');
      await expect(door).toBeVisible({ timeout: 30_000 });
      await door.click();
      await expect(page).toHaveURL(new RegExp(`/app/org/club/${clubId}/site/setup`), { timeout: 30_000 });
      await expect(page.locator('[data-site-setup="new"]')).toBeVisible({ timeout: 30_000 });
      // A laptop gets no notice, and the preview sits beside the steps.
      await expect(page.locator('[data-setup-notice]')).toHaveCount(0);
      const [steps, preview] = await Promise.all([page.locator('[data-setup-panel="sport"]').boundingBox(), page.locator('[data-setup-preview]').boundingBox()]);
      expect(steps && preview && preview.x >= steps.x + steps.width, 'the preview is to the right of the steps').toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1280);

      // Address: an idea is already in the field and free; a reserved word is refused; an idea is picked again.
      await page.locator('[data-setup-next]').click();
      const address = page.getByLabel('Web address');
      await expect(address).not.toHaveValue('');
      await expect(page.locator('[data-setup-address-status="free"]')).toHaveText('Free');
      await address.fill('admin');
      await expect(page.locator('[data-setup-address-status="bad"]')).toHaveText('Reserved', { timeout: 15_000 });
      await page.locator('[data-setup-idea]:not([disabled])').first().click();
      await expect(page.locator('[data-setup-address-status="free"]')).toHaveText('Free');
      const slug = await address.inputValue();
      await expect(page.locator('[data-setup-address-bar]')).toContainText(slug);

      // Look.
      await page.locator('[data-setup-next]').click();
      await page.locator('[data-setup-swatch="main"][aria-label="Sky"]').click();
      await page.locator('[data-setup-swatch="second"][aria-label="Maroon"]').click();

      // Sections: a new golf site starts with five on; Announcements adds its two pages to the tree.
      await page.locator('[data-setup-next]').click();
      await expect(page.locator('[data-setup-on-count]')).toHaveText('6 on');
      await expect(page.locator('[data-setup-tree]')).toContainText('9 pages, made for you');
      await page.locator('[data-setup-switch="news"]').click();
      await expect(page.locator('[data-setup-tree-row="news"]')).toBeVisible();
      await expect(page.locator('[data-setup-tree]')).toContainText('11 pages, made for you');

      // Admin, then Create my site: the console shows the draft site.
      await page.locator('[data-setup-next]').click();
      await page.locator('[data-setup-finish]').click();
      await expect(page).toHaveURL(new RegExp(`/app/org/club/${clubId}#website$`), { timeout: 30_000 });
      await expect(page.getByText('offline — take it live when you’re ready')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-site-setup-door="edit"]')).toBeVisible();

      const { data: siteRow } = await admin.from('org_sites').select('subdomain, published_at').eq('org_id', clubId).single();
      expect(siteRow?.subdomain).toBe(slug);
      expect(siteRow?.published_at).toBeNull();
      const read = await ownerApi.get(`/api/clubs/${clubId}/site`);
      expect(read.status(), await readErrorBody(read)).toBe(200);
      const body = (await read.json()) as { site: { theme_token_set: Record<string, unknown> }; modules: { module_key: string; enabled: boolean }[] };
      expect(body.site.theme_token_set).toMatchObject({ accent: '#2f7fc1', second: '#7a2e3a', appearance: 'dark', typeface: 'playfair' });
      const enabled = Object.fromEntries(body.modules.map(m => [m.module_key, m.enabled]));
      expect(enabled.news).toBe(true);
      expect(enabled.sponsors).toBe(false);
      expect(enabled.members).toBe(false);
      expect(enabled.teams).toBe(false);
      expect(enabled.courses).toBe(true);
    } finally {
      await ctx.close();
    }
  } finally {
    await ownerApi.dispose();
    if (clubId) await deleteQaOrgs(admin, [clubId]);
    await admin.from('org_requests').delete().eq('requester_profile_id', owner.id);
  }
});
