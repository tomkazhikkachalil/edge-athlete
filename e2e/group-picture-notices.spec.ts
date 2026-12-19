import { test, expect, type Browser, type Page } from './helpers/test';
import { adminClient, apiAs, createQaUser, deleteQaUser, loadQaUser, readErrorBody } from './helpers/qa-user';

// A group chat's picture and its notices (Tom, Dec 18 2026; migration 349).
//   • no picture: the members' photos stand in (list, header);
//   • the admins set and remove the picture; a member cannot;
//   • the chat says so when the name changes, the picture changes, a person
//     is added, removed, or leaves — live, for the people with it open;
//   • a notice is quiet: never unread, no bell — except the person ADDED,
//     who gets a normal notification that opens the chat.
// One body, two registrations (desktop / the phone projects).

const thread = (page: Page) => page.locator('[data-thread-list]');
const notice = (page: Page, kind: string) => thread(page).locator(`[data-chat-notice="${kind}"]`);

async function groupPictureAndNotices(browser: Browser) {
  test.setTimeout(180_000);
  const admin = adminClient();
  const alpha = loadQaUser('user.json');
  const bravo = loadQaUser('user-b.json');
  const stamp = Date.now().toString(36);
  const carol = await createQaUser({ displayName: `Notice Carol ${stamp}`, firstName: 'Notice', lastName: `Carol ${stamp}` });
  const apiA = await apiAs('state.json');
  const apiB = await apiAs('state-b.json');
  let conversationId = '';
  const ctxA = await browser.newContext({ storageState: 'e2e/.auth/state.json' });
  const ctxB = await browser.newContext({ storageState: 'e2e/.auth/state-b.json' });
  const events = async () => ((await admin.from('conversation_events').select('kind, actor_id, target_id, detail').eq('conversation_id', conversationId).order('created_at', { ascending: true })).data ?? []);
  const bells = async (userId: string) => ((await admin.from('notifications').select('type, title, action_url, metadata').eq('user_id', userId).contains('metadata', { conversation_id: conversationId })).data ?? []);
  try {
    let res = await apiA.post('/api/messages', { data: { type: 'group', name: `Notices ${stamp}`, participantIds: [bravo.id] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    conversationId = (await res.json()).conversationId as string;
    res = await apiA.post(`/api/messages/${conversationId}/messages`, { data: { type: 'text', content: `hello ${stamp}` } });
    expect(res.status(), await readErrorBody(res)).toBe(201);
    // Bravo has read everything so far: whatever is unread later came from this test's notices (it must be nothing).
    await admin.from('conversation_participants').update({ last_read_at: new Date().toISOString() }).eq('conversation_id', conversationId).eq('profile_id', bravo.id);
    // A message's own bell carries its `message_id` and is written AFTER the send is answered (chat speed), so it
    // can land at any moment: only a bell that is not for a message could have come from a notice.
    const noticeBells = async (userId: string) => (await bells(userId)).filter(b => !(b.metadata as { message_id?: string } | null)?.message_id);

    const page = await ctxA.newPage();
    await page.goto(`/messages?c=${conversationId}`);
    await expect(thread(page).getByText(`hello ${stamp}`, { exact: true })).toBeVisible({ timeout: 30_000 });
    const pageB = await ctxB.newPage();
    await pageB.goto(`/messages?c=${conversationId}`);
    await expect(thread(pageB).getByText(`hello ${stamp}`, { exact: true })).toBeVisible({ timeout: 30_000 });

    // ── 1. No picture: the members stand in. ──
    // (`:visible`: on a phone the list behind the open chat is in the page but hidden.)
    await expect(page.locator('[data-group-faces]:visible').first()).toBeVisible();
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/group-faces-${test.info().project.name}.png` });
    // The live channels need a moment to join after the thread draws.
    await pageB.waitForTimeout(3_000);

    // ── 2. A member cannot set or remove the picture; a link is never a picture. ──
    const png = { name: 'group.png', mimeType: 'image/png', buffer: (await import('node:fs')).readFileSync('e2e/fixtures/photo.png') };
    res = await apiB.post(`/api/messages/${conversationId}/avatar`, { multipart: { avatar: png } });
    expect(res.status()).toBe(403);
    res = await apiB.patch(`/api/messages/${conversationId}`, { data: { avatar_url: null } });
    expect(res.status()).toBe(403);
    res = await apiA.patch(`/api/messages/${conversationId}`, { data: { avatar_url: 'https://example.com/x.png' } });
    expect(res.status()).toBe(400);
    res = await apiA.post(`/api/messages/${conversationId}/avatar`, { multipart: { avatar: { name: 'x.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') } } });
    expect(res.status()).toBe(400);
    expect(await events()).toEqual([]);

    // ── 3. The admin sets the picture in Group Settings; both chats say so, live. ──
    await page.getByRole('button', { name: 'Conversation options' }).click();
    await page.getByRole('button', { name: 'Group Settings' }).click();
    const settings = page.locator('[data-group-picture]');
    await expect(settings.locator('[data-group-picture-change]')).toHaveText('Add a picture');
    await settings.locator('[data-group-picture-input]').setInputFiles('e2e/fixtures/photo.png');
    await expect(settings.locator('[data-group-picture-remove]')).toBeVisible({ timeout: 30_000 });
    await expect(settings.getByAltText('Group picture')).toBeVisible();
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/group-settings-${test.info().project.name}.png` });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('button', { name: 'Close' }).first().click();
    const stored = (await admin.from('conversations').select('avatar_url').eq('id', conversationId).single()).data!.avatar_url as string;
    expect(stored).toContain(`/storage/v1/object/public/avatars/avatars/group-${conversationId}-`);
    expect((await fetch(stored)).status, 'the stored picture is served').toBe(200);
    await expect(notice(page, 'picture_changed')).toHaveText('You changed the group picture', { timeout: 20_000 });
    await expect(notice(pageB, 'picture_changed')).toHaveText(/^Edge( QA)? Alpha changed the group picture$/, { timeout: 20_000 });
    // The other member's header now draws the picture, not the faces.
    await expect(pageB.locator(`img[src*="group-${conversationId}-"]:visible`).first()).toBeVisible({ timeout: 20_000 });

    // ── 4. Rename, add, remove: one line each, in order. ──
    res = await apiA.patch(`/api/messages/${conversationId}`, { data: { name: `Renamed ${stamp}` } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    await expect(notice(pageB, 'renamed')).toHaveText(new RegExp(`^Edge( QA)? Alpha named the group "Renamed ${stamp}"$`), { timeout: 20_000 });
    // The same name again is not a notice.
    res = await apiA.patch(`/api/messages/${conversationId}`, { data: { name: `Renamed ${stamp}` } });
    expect(res.ok()).toBe(true);

    res = await apiA.post(`/api/messages/${conversationId}/participants`, { data: { profileIds: [carol.id] } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    await expect(notice(pageB, 'added')).toHaveText(new RegExp(`^Edge( QA)? Alpha added Notice Carol ${stamp}$`), { timeout: 20_000 });
    await expect(notice(page, 'added')).toHaveText(`You added Notice Carol ${stamp}`, { timeout: 20_000 });

    // The ONE bell: the person added is told, and it opens the chat.
    const carolBells = await bells(carol.id);
    expect(carolBells).toHaveLength(1);
    expect(carolBells[0]).toMatchObject({ type: 'new_message', action_url: `/messages?c=${conversationId}`, metadata: { added: true } });
    expect(carolBells[0].title).toMatch(new RegExp(`^Edge( QA)? Alpha added you to Renamed ${stamp}$`));

    res = await apiA.delete(`/api/messages/${conversationId}/participants/${carol.id}`);
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    await expect(notice(pageB, 'removed')).toHaveText(new RegExp(`^Edge( QA)? Alpha removed Notice Carol ${stamp}$`), { timeout: 20_000 });

    // In order, between the messages, nothing wider than the screen.
    const lines = await thread(pageB).locator('[data-chat-notice]').allTextContents();
    expect(lines.map(l => l.replace(/^Edge( QA)? Alpha /, ''))).toEqual(['changed the group picture', `named the group "Renamed ${stamp}"`, `added Notice Carol ${stamp}`, `removed Notice Carol ${stamp}`]);
    const helloY = (await thread(pageB).getByText(`hello ${stamp}`, { exact: true }).boundingBox())!.y;
    expect((await notice(pageB, 'picture_changed').boundingBox())!.y, 'a notice sits after the message it followed').toBeGreaterThan(helloY);
    expect(await pageB.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await pageB.screenshot({ path: `${process.env.EA_SHOTS}/group-notices-${test.info().project.name}.png` });

    // ── 5. Quiet: none of that is unread for the other member, and none of it rang their bell. ──
    res = await apiB.get(`/api/messages/${conversationId}?limit=1`);
    expect((await res.json()).conversation.unread_count).toBe(0);
    const listed = ((await (await apiB.get('/api/messages')).json()).conversations as Array<{ id: string; unread_count: number; name: string; last_message: { content: string | null } | null }>).find(c => c.id === conversationId)!;
    expect(listed.unread_count).toBe(0);
    expect(listed.name).toBe(`Renamed ${stamp}`);
    expect(listed.last_message?.content, 'the list still previews the last MESSAGE').toBe(`hello ${stamp}`);
    expect(await noticeBells(bravo.id), 'no notice rang the other member\'s bell').toEqual([]);

    // ── 6. A reload draws the same notices from the thread read. ──
    await pageB.reload();
    await expect(thread(pageB).locator('[data-chat-notice]')).toHaveCount(4, { timeout: 30_000 });

    // ── 7. The admin removes the picture: the file goes, the faces return. ──
    res = await apiA.patch(`/api/messages/${conversationId}`, { data: { avatar_url: null } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    await expect(notice(pageB, 'picture_removed')).toHaveText(/^Edge( QA)? Alpha removed the group picture$/, { timeout: 20_000 });
    await expect(pageB.locator('[data-group-faces]:visible').first()).toBeVisible({ timeout: 20_000 });
    expect((await admin.from('conversations').select('avatar_url').eq('id', conversationId).single()).data!.avatar_url).toBeNull();
    const path = stored.split('/storage/v1/object/public/avatars/')[1];
    const { data: left } = await admin.storage.from('avatars').list('avatars', { search: path.split('/')[1] });
    expect(left ?? [], 'the removed picture is deleted from storage').toHaveLength(0);

    // ── 8. A member leaves: the admin's open chat says so. ──
    res = await apiB.delete(`/api/messages/${conversationId}/participants/${bravo.id}`);
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    await expect(notice(page, 'left')).toHaveText(/^Edge( QA)? Bravo left the group$/, { timeout: 20_000 });

    expect((await events()).map(e => e.kind)).toEqual(['picture_changed', 'renamed', 'added', 'removed', 'picture_removed', 'left']);
    expect((await events()).every(e => e.actor_id === alpha.id || e.kind === 'left')).toBe(true);
  } finally {
    await ctxA.close();
    await ctxB.close();
    await apiA.dispose();
    await apiB.dispose();
    if (conversationId) {
      const { data: row } = await admin.from('conversations').select('avatar_url').eq('id', conversationId).maybeSingle();
      const leftover = (row?.avatar_url as string | null)?.split('/storage/v1/object/public/avatars/')[1];
      if (leftover) await admin.storage.from('avatars').remove([leftover]);
      await admin.from('notifications').delete().eq('user_id', carol.id);
      await admin.from('conversations').delete().eq('id', conversationId);
    }
    await deleteQaUser(carol.id);
  }
}

test('group chat: members\' faces, an admin\'s picture, a notice for every change, quiet except for the person added', async ({ browser }) => {
  await groupPictureAndNotices(browser);
});

test('group chat: members\' faces, an admin\'s picture, a notice for every change, quiet except for the person added @mobile', async ({ browser }) => {
  await groupPictureAndNotices(browser);
});
