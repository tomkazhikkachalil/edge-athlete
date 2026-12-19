import { test, expect, type Browser, type Page } from './helpers/test';
import { adminClient, apiAs, loadQaUser, readErrorBody } from './helpers/qa-user';

// Chat speed (Tom, Dec 18 2026): a text message is on the sender's screen
// before the server answers, sends overlap, a failed send stays with Retry
// and can never become two messages, and a plain incoming message is drawn
// from the live event — the open chat makes no read for it.
// One body, two registrations (desktop / the phone projects).

async function seedGroup(stamp: string): Promise<string> {
  const bravo = loadQaUser('user-b.json');
  const api = await apiAs('state.json');
  try {
    const res = await api.post('/api/messages', { data: { type: 'group', name: `Speed ${stamp}`, participantIds: [bravo.id] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    return (await res.json()).conversationId as string;
  } finally {
    await api.dispose();
  }
}

const sendPath = (id: string) => `**/api/messages/${id}/messages`;
const box = (page: Page) => page.getByPlaceholder('Message…');
const sendButton = (page: Page) => page.getByRole('button', { name: 'Send message' });

async function chatSpeed(browser: Browser) {
  test.setTimeout(150_000);
  const admin = adminClient();
  const alpha = loadQaUser('user.json');
  const stamp = Date.now().toString(36);
  const conversationId = await seedGroup(stamp);
  const count = async (content: string) => (await admin.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', conversationId).eq('content', content)).count;

  const ctxA = await browser.newContext({ storageState: 'e2e/.auth/state.json' });
  const ctxB = await browser.newContext({ storageState: 'e2e/.auth/state-b.json' });
  try {
    const page = await ctxA.newPage();
    await page.goto(`/messages?c=${conversationId}`);
    await expect(box(page)).toBeVisible({ timeout: 30_000 });

    // ── 1. The bubble is there before the server answers; a second send does not wait for the first. ──
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    await page.route(sendPath(conversationId), async route => {
      if (route.request().method() === 'POST') await held;
      await route.continue();
    });
    await box(page).fill(`first ${stamp}`);
    await sendButton(page).click();
    await expect(box(page)).toHaveValue('');
    // (Exact text: the bubble. The list's preview of the same words is another element, hidden on a phone.)
    await expect(page.getByText(`first ${stamp}`, { exact: true })).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-message-pending="sending"]')).toHaveCount(1);
    await box(page).fill(`second ${stamp}`);
    await sendButton(page).click();
    await expect(page.getByText(`second ${stamp}`, { exact: true })).toBeVisible({ timeout: 5_000 });
    await expect(page.locator('[data-message-pending="sending"]')).toHaveCount(2);
    expect(await count(`first ${stamp}`), 'nothing is stored while the POST is held').toBe(0);
    release();
    await expect(page.locator('[data-message-pending]')).toHaveCount(0, { timeout: 20_000 });
    await page.unroute(sendPath(conversationId));
    // One bubble per message (the answer and the live event are the same id), in the order sent.
    await expect(page.getByText(`first ${stamp}`, { exact: true })).toHaveCount(1);
    await expect(page.getByText(`second ${stamp}`, { exact: true })).toHaveCount(1);
    const top = async (text: string) => (await page.getByText(text, { exact: true }).boundingBox())!.y;
    expect(await top(`first ${stamp}`), 'the first message sits above the second').toBeLessThan(await top(`second ${stamp}`));
    expect(await count(`first ${stamp}`)).toBe(1);
    expect(await count(`second ${stamp}`)).toBe(1);
    // Stored in the order typed: the second POST left only after the first was answered.
    const { data: storedOrder } = await admin.from('messages').select('content').eq('conversation_id', conversationId).order('created_at', { ascending: true });
    expect((storedOrder ?? []).map(m => m.content)).toEqual([`first ${stamp}`, `second ${stamp}`]);

    // ── 2. A failed send keeps its words with Retry; Retry stores it once. ──
    await page.route(sendPath(conversationId), route => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await box(page).fill(`third ${stamp}`);
    await sendButton(page).click();
    const failed = page.locator('[data-message-pending="failed"]');
    await expect(failed).toHaveCount(1, { timeout: 15_000 });
    await expect(page.getByText(`third ${stamp}`, { exact: true })).toHaveCount(1);
    await expect(box(page)).toHaveValue('');
    expect(await count(`third ${stamp}`)).toBe(0);
    // Nothing wider than the screen with the failed line showing.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/chat-failed-${test.info().project.name}.png` });
    await page.unroute(sendPath(conversationId));
    await failed.locator('[data-message-retry]').click();
    await expect(page.locator('[data-message-pending]')).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByText(`third ${stamp}`, { exact: true })).toHaveCount(1);
    await expect.poll(() => count(`third ${stamp}`), { timeout: 10_000 }).toBe(1);

    // Remove takes a failed bubble away; nothing was stored.
    await page.route(sendPath(conversationId), route => (route.request().method() === 'POST' ? route.abort() : route.continue()));
    await box(page).fill(`fourth ${stamp}`);
    await sendButton(page).click();
    await expect(failed).toHaveCount(1, { timeout: 15_000 });
    await page.unroute(sendPath(conversationId));
    await failed.locator('[data-message-remove]').click();
    await expect(page.getByText(`fourth ${stamp}`, { exact: true })).toHaveCount(0);
    expect(await count(`fourth ${stamp}`)).toBe(0);

    // ── 3. The API: the same id twice is one message; another sender cannot answer with it. ──
    const apiA = await apiAs('state.json');
    const apiB = await apiAs('state-b.json');
    try {
      const id = crypto.randomUUID();
      const body = { id, type: 'text', content: `fifth ${stamp}` };
      let res = await apiA.post(`/api/messages/${conversationId}/messages`, { data: body });
      expect(res.status(), await readErrorBody(res)).toBe(201);
      expect((await res.json()).message.id).toBe(id);
      res = await apiA.post(`/api/messages/${conversationId}/messages`, { data: body });
      expect(res.status()).toBe(200);
      expect(await res.json()).toMatchObject({ already_sent: true, message: { id, sender_id: alpha.id } });
      expect(await count(`fifth ${stamp}`)).toBe(1);
      res = await apiB.post(`/api/messages/${conversationId}/messages`, { data: { ...body, content: `stolen ${stamp}` } });
      expect(res.status()).toBe(409);
      res = await apiA.post(`/api/messages/${conversationId}/messages`, { data: { id: 'not-a-uuid', type: 'text', content: 'x' } });
      expect(res.status()).toBe(400);

      // ── 4. An incoming text message is drawn with NO read by the open chat. ──
      const pageB = await ctxB.newPage();
      await pageB.goto(`/messages?c=${conversationId}`);
      // The thread itself: the list beside it previews the same words.
      const threadB = pageB.locator('[data-thread-list]');
      await expect(threadB.getByText(`fifth ${stamp}`, { exact: true })).toBeVisible({ timeout: 30_000 });
      // The live channel needs a moment to join after the thread draws.
      await pageB.waitForTimeout(3_000);
      const threadReads: string[] = [];
      pageB.on('request', r => {
        const url = new URL(r.url());
        if (r.method() === 'GET' && url.pathname === `/api/messages/${conversationId}`) threadReads.push(url.search);
      });
      res = await apiA.post(`/api/messages/${conversationId}/messages`, { data: { type: 'text', content: `sixth ${stamp}` } });
      expect(res.status()).toBe(201);
      await expect(threadB.getByText(`sixth ${stamp}`, { exact: true })).toBeVisible({ timeout: 20_000 });
      // The sender's name is drawn from the members the chat holds.
      await expect(threadB.getByText(/^Edge( QA)? Alpha$/).first()).toBeVisible();
      expect(threadReads, 'a plain text message makes the open chat read nothing').toEqual([]);
      // A reply needs its preview: that one asks the server, once.
      const parent = (await admin.from('messages').select('id').eq('conversation_id', conversationId).eq('content', `sixth ${stamp}`).single()).data!.id as string;
      res = await apiA.post(`/api/messages/${conversationId}/messages`, { data: { type: 'text', content: `seventh ${stamp}`, parent_message_id: parent } });
      expect(res.status()).toBe(201);
      await expect(threadB.getByText(`seventh ${stamp}`, { exact: true })).toBeVisible({ timeout: 20_000 });
      expect(threadReads.length).toBe(1);
    } finally {
      await apiA.dispose();
      await apiB.dispose();
    }
  } finally {
    await ctxA.close();
    await ctxB.close();
    await admin.from('conversations').delete().eq('id', conversationId);
  }
}

test('chat speed: the bubble before the answer, overlapping sends, Retry never doubles, an incoming message without a read', async ({ browser }) => {
  await chatSpeed(browser);
});

test('chat speed: the bubble before the answer, overlapping sends, Retry never doubles, an incoming message without a read @mobile', async ({ browser }) => {
  await chatSpeed(browser);
});
