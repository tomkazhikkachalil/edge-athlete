import { test, expect } from './helpers/test';
import { adminClient, createQaChild, createQaUser, deleteQaUser, guardianFlagOn, loadEnv, mintStorageState, readErrorBody, E2E_BASE_URL } from './helpers/qa-user';

// A child's age (Tom, Dec 10 2026; migration 339). A visitor sees an athlete's
// age as a number and never the birth date. On a supervised profile the age is
// hidden from visitors until a guardian turns it on with ONE switch in the
// family console's Controls, off by default. Only a full guardian can change
// it; the athlete cannot, and the quick sets leave it alone.
//
// Behind the family console's build-time flag (as family-console-v2.spec.ts):
//   NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2=1 npm run build

function familyV2On(): boolean {
  loadEnv();
  return guardianFlagOn() && process.env.NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 === '1';
}

test('a child\'s age is hidden from visitors until a guardian shows it; the birth date never leaves @mobile', { tag: '@mobile' }, async ({ browser }, testInfo) => {
  test.skip(!familyV2On(), 'NEXT_PUBLIC_FEATURE_FAMILY_CONSOLE_V2 is off in this build');
  test.setTimeout(240_000);
  const admin = adminClient();
  const n = Date.now().toString(36).slice(-5);
  const ids: string[] = [];
  const viewport = testInfo.project.use.viewport ?? { width: 390, height: 844 };
  try {
    const parent = await createQaUser({ displayName: 'Jordan Lee', firstName: 'Jordan', lastName: 'Lee' });
    const visitor = await createQaUser({ displayName: 'Visitor Val', firstName: 'Visitor', lastName: 'Val' });
    ids.push(parent.id, visitor.id);
    const handle = `qaage${n}`;
    const child = await createQaChild(parent.id, { firstName: 'Maya', lastName: 'Lee', handle, ageYears: 14 });
    // A public child profile with a height, so its Training tab has a Body card either way.
    const up = await admin.from('profiles').update({ onboarded_at: new Date().toISOString(), visibility: 'public', height_cm: 160 }).eq('id', child);
    expect(up.error, up.error?.message).toBeNull();
    const { data: row } = await admin.from('profiles').select('dob').eq('id', child).single();
    const dob = String(row?.dob).slice(0, 10);
    const age = new Date().getUTCFullYear() - Number(dob.slice(0, 4)) - (new Date().toISOString().slice(5, 10) < dob.slice(5, 10) ? 1 : 0);

    const parentCtx = await browser.newContext({ storageState: (await mintStorageState(parent)) as never, viewport, baseURL: E2E_BASE_URL });
    const visitorCtx = await browser.newContext({ storageState: (await mintStorageState(visitor)) as never, viewport, baseURL: E2E_BASE_URL });
    let res = await parentCtx.request.post(`/api/guardian/athletes/${child}/credentials`, { data: { mode: 'pin', secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const childCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport, baseURL: E2E_BASE_URL });
    res = await childCtx.request.post('/api/auth/username-login', { data: { username: handle, secret: '482915' } });
    expect(res.ok(), await res.text()).toBe(true);
    const controls = async () => (await parentCtx.request.get(`/api/guardian/athletes/${child}/controls`)).json();

    /** What a visitor's browser receives from the three reads of a profile: never the date; the age only when shown. */
    const visitorReads = async (expected: number | null) => {
      // `cb` keeps the public answer off the CDN's and the browser's cache between the two halves of the test.
      for (const url of [`/api/vitals?profileId=${child}`, `/api/profile?id=${child}`, `/api/public/profile?handle=${handle}&cb=${Date.now()}`]) {
        const r = await visitorCtx.request.get(url);
        expect(r.ok(), `${url}: ${await readErrorBody(r)}`).toBe(true);
        const text = await r.text();
        expect(text, url).not.toContain(dob);
        expect(text, url).not.toContain('"dob":"');
        expect(text, url).toContain(expected === null ? '"age":null' : `"age":${expected}`);
      }
    };

    // ── Off by default: no age for a visitor, anywhere; the child and the guardian still see it. ──
    expect((await controls()).showAge).toBe(false);
    await visitorReads(null);
    expect((await (await childCtx.request.get(`/api/vitals?profileId=${child}`)).json()).currentBodyMetrics).toMatchObject({ age, dob });
    expect((await (await parentCtx.request.get(`/api/vitals?profileId=${child}`)).json()).currentBodyMetrics).toMatchObject({ age, dob });
    const v = await visitorCtx.newPage();
    v.setDefaultTimeout(20_000);
    await v.goto(`/athlete/${child}?tab=training&view=progress&show=body`);
    const cardV = v.locator('[data-training-body-card]');
    await expect(cardV).toBeVisible({ timeout: 40_000 });
    await expect(cardV).toContainText('Height');
    await expect(v.locator('[data-training-body-age]')).toHaveCount(0);

    // ── The athlete cannot show it themselves; a malformed or mixed change is refused. ──
    res = await childCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { showAge: true } });
    expect([401, 403]).toContain(res.status());
    for (const data of [{ showAge: 'yes' }, { showAge: true, preset: 'ready' }, { showAge: true, weightSuggestions: true }]) {
      res = await parentCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data });
      expect(res.status(), JSON.stringify(data)).toBe(400);
    }
    expect((await controls()).showAge).toBe(false);
    expect((await controls()).weightSuggestions).toBe(false);

    // ── The guardian's Controls screen: one switch, off, said in words; on with one tap. ──
    const parentPage = await parentCtx.newPage();
    parentPage.setDefaultTimeout(20_000);
    await parentPage.goto(`/app/guardian/athlete/${child}`);
    const card = parentPage.locator('[data-family-show-age]');
    await expect(card).toHaveAttribute('data-family-show-age', 'off');
    await expect(card.locator('[data-family-show-age-line]')).toHaveText('Hidden. Only you and Maya see their age.');
    const toggle = card.getByRole('switch', { name: 'Show Maya\'s age on their profile' });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await toggle.scrollIntoViewIfNeeded();
    await toggle.click();
    await expect(card).toHaveAttribute('data-family-show-age', 'on');
    await expect(toggle).toHaveAttribute('aria-checked', 'true');
    await expect(card.locator('[data-family-show-age-line]')).toHaveText(`Shown. People who can see Maya's profile see their age (${age}). The birth date is never shown.`);
    await expect.poll(async () => (await controls()).showAge).toBe(true);
    expect(await parentPage.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await card.screenshot({ path: `${process.env.EA_SHOTS}/guardian-show-age-${testInfo.project.name}.png` });
    // In the safety feed, and it is not a level: the rows and the other switch are as they were.
    const { data: audit } = await admin.from('safety_settings_audit').select('field, old_value, new_value, actor_id').eq('profile_id', child).eq('field', 'show_age');
    expect(audit).toEqual([{ field: 'show_age', old_value: 'off', new_value: 'on', actor_id: parent.id }]);
    expect((await controls()).controls).toMatchObject({ posts: 'together', chats_adults: 'together' });
    expect((await controls()).weightSuggestions).toBe(false);

    // ── Shown: the number, in all three reads and on the card; still never the date. ──
    await visitorReads(age);
    await v.reload();
    await expect(cardV).toBeVisible({ timeout: 40_000 });
    await expect(cardV.locator('[data-training-body-age]')).toHaveText(`${age}Age`);
    expect(await v.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await cardV.screenshot({ path: `${process.env.EA_SHOTS}/child-age-card-${testInfo.project.name}.png` });

    // ── A quick set leaves the switch alone; taken back, the age is gone at once. ──
    res = await parentCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { preset: 'close' } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect((await controls()).showAge).toBe(true);
    res = await parentCtx.request.patch(`/api/guardian/athletes/${child}/controls`, { data: { showAge: false } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    // The quick set made the profile private again: the visitor's reads are refused, which shows no age either.
    const after = await visitorCtx.request.get(`/api/vitals?profileId=${child}`);
    expect(await after.text()).not.toContain(dob);
    await admin.from('profiles').update({ visibility: 'public' }).eq('id', child);
    await visitorReads(null);

    await v.close();
    await parentPage.close();
    await childCtx.close();
    await visitorCtx.close();
    await parentCtx.close();
  } finally {
    for (const id of ids) await deleteQaUser(id).catch(() => {});
  }
});
