import { test, expect } from './helpers/test';
import { adminClient, apiAs, loadQaUser, readErrorBody } from './helpers/qa-user';

// DM loop: conversation + first message created via API as A (the New Message
// modal's athlete search is public-only, so private users can't find each
// other through the UI), then B reads and replies in the real UI, and A sees
// the reply. Privacy does not block DMs (messaging_permission defaults to
// 'everyone').
test('direct message: A sends via API, B reads and replies in UI, A sees reply', { tag: '@smoke' }, async ({ page }) => {
  const userB = loadQaUser('user-b.json');
  const stamp = Date.now();

  const apiA = await apiAs('state.json');
  let conversationId: string;
  try {
    const convRes = await apiA.post('/api/messages', {
      data: { type: 'direct', participantId: userB.id },
    });
    expect(convRes.ok(), await readErrorBody(convRes)).toBe(true);
    conversationId = (await convRes.json()).conversationId;

    const msgRes = await apiA.post(`/api/messages/${conversationId}/messages`, {
      data: { type: 'text', content: `qa-dm-${stamp}` },
    });
    expect(msgRes.ok(), await readErrorBody(msgRes)).toBe(true);
  } finally {
    await apiA.dispose();
  }

  // B reads the message and replies in the UI (1280px viewport = split pane).
  const ctxB = await page.context().browser()!.newContext({
    storageState: 'e2e/.auth/state-b.json',
  });
  try {
    const pageB = await ctxB.newPage();
    await pageB.goto(`/messages?c=${conversationId}`);
    await expect(pageB.getByText(`qa-dm-${stamp}`).first()).toBeVisible({ timeout: 15_000 });
    await pageB.getByPlaceholder('Message…').fill(`qa-reply-${stamp}`);
    // Wait for the send to LAND before leaving the page. The thread only
    // renders a message after the POST answers, and until then the reply's
    // text sits in the textarea — which getByText matches, so
    // asserting on the text alone passed at once and the navigation below
    // aborted the in-flight send (the route reads its body after the write
    // gate and the rate-limit round trips). The textarea clears on success.
    const sent = pageB.waitForResponse(
      (r) => r.url().includes(`/api/messages/${conversationId}/messages`) && r.request().method() === 'POST',
    );
    await pageB.getByRole('button', { name: 'Send message' }).click();
    const sendRes = await sent;
    expect(sendRes.ok(), await readErrorBody(sendRes)).toBe(true);
    await expect(pageB.getByPlaceholder('Message…')).toHaveValue('');
    await expect(pageB.getByText(`qa-reply-${stamp}`).first()).toBeVisible({ timeout: 15_000 });

    // B also received a notification for A's message (title copy is the DB
    // title — new_message has no getNotificationText case; "All" tab only).
    await pageB.goto('/app/notifications');
    await expect(pageB.getByText('Edge QA Alpha sent you a message').first())
      .toBeVisible({ timeout: 15_000 });
  } finally {
    await ctxB.close();
  }

  // A sees B's reply in the UI — poll with reloads rather than trusting a
  // single page load (the thread read is not realtime-ordered with B's write).
  await page.goto(`/messages?c=${conversationId}`);
  await expect(async () => {
    await page.reload();
    await expect(page.getByText(`qa-reply-${stamp}`).first()).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 30_000 });
});

// Scale round 2 leftovers (Nov 7 2026): the thread's shared posts and shared
// profiles are read in batches (four `.in()` reads for the page), not one per
// message. The payload is unchanged — this pins that the cards still ride
// along, and that a private owner's post stays hidden from a non-follower.
test('a thread with shared posts and profiles: the owner sees the cards, a non-follower of a private owner sees the profile card and no post', async () => {
  test.setTimeout(90_000);
  const userA = loadQaUser('user.json');
  const userB = loadQaUser('user-b.json');
  const stamp = Date.now();
  const apiA = await apiAs('state.json');
  const apiB = await apiAs('state-b.json');
  let postId: string | null = null;
  try {
    const post = await apiA.post('/api/posts', { data: { postType: 'general', caption: `qa-share-${stamp}`, visibility: 'public' } });
    expect(post.ok(), await readErrorBody(post)).toBe(true);
    const created = (await post.json()) as { post?: { id: string }; id?: string };
    postId = created.post?.id ?? created.id ?? null;
    expect(postId).toBeTruthy();

    const convRes = await apiA.post('/api/messages', { data: { type: 'direct', participantId: userB.id } });
    expect(convRes.ok(), await readErrorBody(convRes)).toBe(true);
    const conversationId = (await convRes.json()).conversationId as string;

    for (const data of [
      { type: 'shared_post', shared_post_id: postId },
      { type: 'shared_profile', shared_profile_id: userA.id },
      { type: 'shared_post', shared_post_id: postId }, // the same post twice — one read, two cards
      { type: 'text', content: `qa-after-${stamp}` },
    ]) {
      const sent = await apiA.post(`/api/messages/${conversationId}/messages`, { data });
      expect(sent.ok(), await readErrorBody(sent)).toBe(true);
    }

    // The owner reads their own cards (always viewable); the QA accounts are
    // PRIVATE and B does not follow A, so B gets the shared PROFILE card and a
    // null shared post — the rule the batched lookup must keep.
    type Thread = { messages: Array<{ type: string; shared_post?: { id: string; media: unknown[] } | null; shared_profile?: { id: string } | null }> };
    const own = (await (await apiA.get(`/api/messages/${conversationId}`)).json()) as Thread;
    const ownShares = own.messages.filter(m => m.type === 'shared_post');
    expect(ownShares.length).toBeGreaterThanOrEqual(2);
    for (const m of ownShares) {
      expect(m.shared_post?.id).toBe(postId);
      expect(Array.isArray(m.shared_post?.media)).toBe(true);
    }
    expect(own.messages.filter(m => m.type === 'shared_profile')[0]?.shared_profile?.id).toBe(userA.id);

    const read = await apiB.get(`/api/messages/${conversationId}`);
    expect(read.ok(), await readErrorBody(read)).toBe(true);
    const theirs = (await read.json()) as Thread;
    const theirShares = theirs.messages.filter(m => m.type === 'shared_post');
    expect(theirShares.length).toBeGreaterThanOrEqual(2);
    for (const m of theirShares) expect(m.shared_post, 'a private owner\'s post hides from a non-follower').toBeNull();
    expect(theirs.messages.filter(m => m.type === 'shared_profile')[0]?.shared_profile?.id).toBe(userA.id);
  } finally {
    if (postId) await apiA.delete(`/api/posts/${postId}`).catch(() => undefined);
    await apiA.dispose();
    await apiB.dispose();
  }
});

// Dec 19 2026 (Tom: "best practice on the rest"). On a phone too: a send that
// fails part-way keeps that chat chosen and Send tries it again; and a shared
// post's card in the chat says what was scored (two lines of words made on the
// server; the post's stats never travel with a message).
test('share on a phone: a send that fails part-way is tried again; the card in the chat says the stats @mobile', async ({ page }) => {
  test.setTimeout(120_000);
  const userB = loadQaUser('user-b.json');
  const stamp = Date.now().toString(36);
  const apiA = await apiAs('state.json');
  let postId: string | null = null;
  let groupId = '';
  try {
    const post = await apiA.post('/api/posts', {
      data: { postType: 'ice_hockey', caption: `qa-share-stats-${stamp}`, visibility: 'public', stats_data: { type: 'stat_line', sport_key: 'ice_hockey', date: '2026-12-01', opponent: 'Rivals', stats: { goals: 2, assists: 1 } } },
    });
    expect(post.ok(), await readErrorBody(post)).toBe(true);
    const created = (await post.json()) as { post?: { id: string }; id?: string };
    postId = created.post?.id ?? created.id ?? null;
    const convRes = await apiA.post('/api/messages', { data: { type: 'direct', participantId: userB.id } });
    expect(convRes.ok(), await readErrorBody(convRes)).toBe(true);
    const conversationId = (await convRes.json()).conversationId as string;
    const groupRes = await apiA.post('/api/messages', { data: { type: 'group', name: `qa-share-fail-${stamp}`, participantIds: [userB.id] } });
    expect(groupRes.ok(), await readErrorBody(groupRes)).toBe(true);
    groupId = (await groupRes.json()).conversationId as string;

    await page.goto('/feed');
    const card = page.locator('[data-testid="post-card"]').filter({ hasText: `qa-share-stats-${stamp}` }).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.locator('[data-post-share]').click();
    const share = page.locator('[data-share-post]');
    await share.locator(`[data-share-row="${conversationId}"]`).click();
    await share.locator(`[data-share-row="${groupId}"]`).click();
    const send = share.locator('[data-share-send]');
    await expect(send).toHaveText('Send to 2');
    // The Send button is in view and a full touch target at this width.
    const box = (await send.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.y + box.height).toBeLessThanOrEqual(page.viewportSize()!.height);

    // The group's send fails once.
    const groupSend = `**/api/messages/${groupId}/messages`;
    await page.route(groupSend, route => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"Internal server error"}' }));
    await send.click();
    await expect(share.locator('[data-share-outcome]')).toHaveText('Sent to 1 chat. 1 did not send: try again.');
    await expect(share.locator('[data-share-chip]')).toHaveCount(1);
    await expect(share.locator(`[data-share-chip="${groupId}"]`)).toBeVisible();
    await expect(share.locator(`[data-share-row="${conversationId}"]`)).toContainText('Sent');
    await expect(send).toHaveText('Send');
    // Send again: only the one that failed goes.
    await page.unroute(groupSend);
    const again: string[] = [];
    page.on('request', r => { if (r.method() === 'POST' && /\/api\/messages\/[^/]+\/messages$/.test(new URL(r.url()).pathname)) again.push(new URL(r.url()).pathname); });
    await send.click();
    await expect(share.locator('[data-share-outcome]')).toHaveText('Sent to 1 chat.');
    expect(again).toEqual([`/api/messages/${groupId}/messages`]);
    await share.locator('[data-share-done]').click();
    await expect(share).toHaveCount(0);

    // What the chat is sent: the two lines, never the post's stats.
    const thread = await (await apiA.get(`/api/messages/${conversationId}`)).json() as { messages: Array<{ shared_post_id?: string | null; shared_post?: Record<string, unknown> | null }> };
    const shared = thread.messages.find(m => m.shared_post_id === postId)?.shared_post;
    expect(shared?.summary).toBeTruthy();
    expect(shared).not.toHaveProperty('stats_data');
    expect(shared).not.toHaveProperty('golf_round');

    // In the chat the card says what was scored, and a tap opens the post over the whole screen.
    await page.goto(`/messages?c=${conversationId}`);
    const sharedCard = page.locator('button', { hasText: 'Shared post' }).filter({ hasText: `qa-share-stats-${stamp}` }).last();
    await expect(sharedCard.locator('[data-shared-post-summary]')).toContainText('2', { timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/share-card-${test.info().project.name}.png` });
    await sharedCard.click();
    await expect(page.locator('[data-post-detail] [data-testid="post-card"]').filter({ hasText: `qa-share-stats-${stamp}` })).toBeVisible({ timeout: 20_000 });
  } finally {
    if (postId) await apiA.delete(`/api/posts/${postId}`).catch(() => undefined);
    if (groupId) await adminClient().from('conversations').delete().eq('id', groupId);
    await apiA.dispose();
  }
});

// Dec 18 2026 (Tom): sharing a post to a conversation can carry a message.
// The share window has one message box; its words ride the same message as
// the post and are drawn above the post in the chat. Words typed and sent to
// nobody ask before the window closes.
test('share a post with a message: the words go with the post and show above it in the chat; unsent words ask before closing', async ({ page }) => {
  test.setTimeout(120_000);
  const userB = loadQaUser('user-b.json');
  const stamp = Date.now().toString(36);
  const apiA = await apiAs('state.json');
  let postId: string | null = null;
  let groupId = '';
  try {
    const post = await apiA.post('/api/posts', { data: { postType: 'general', caption: `qa-share-note-${stamp}`, visibility: 'public' } });
    expect(post.ok(), await readErrorBody(post)).toBe(true);
    const created = (await post.json()) as { post?: { id: string }; id?: string };
    postId = created.post?.id ?? created.id ?? null;
    const convRes = await apiA.post('/api/messages', { data: { type: 'direct', participantId: userB.id } });
    expect(convRes.ok(), await readErrorBody(convRes)).toBe(true);
    const conversationId = (await convRes.json()).conversationId as string;
    // A second conversation to choose: a group with the same person.
    const groupRes = await apiA.post('/api/messages', { data: { type: 'group', name: `qa-share-group-${stamp}`, participantIds: [userB.id] } });
    expect(groupRes.ok(), await readErrorBody(groupRes)).toBe(true);
    groupId = (await groupRes.json()).conversationId as string;

    await page.goto('/feed');
    const card = page.locator('[data-testid="post-card"]').filter({ hasText: `qa-share-note-${stamp}` }).first();
    await expect(card).toBeVisible({ timeout: 30_000 });
    await card.locator('[data-post-share]').click();
    const share = page.locator('[data-share-post]');
    const note = share.locator('[data-share-note]');
    await expect(note).toBeVisible();
    await note.fill(`Look at this ${stamp}`);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/share-${test.info().project.name}.png` });

    // Words sent to nobody: Close asks; Cancel keeps the window and the words.
    await share.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('Your message has not been sent to anyone.')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(note).toHaveValue(`Look at this ${stamp}`);

    // Choose, then send (Dec 19 2026). A tap on a name CHOOSES it and sends nothing; the chosen are listed
    // and each can be taken back; one Send sends the post, with the words, to all of them.
    const send = share.locator('[data-share-send]');
    await expect(send).toBeDisabled();
    const posts: string[] = [];
    page.on('request', r => { if (r.method() === 'POST' && /\/api\/messages\/[^/]+\/messages$/.test(new URL(r.url()).pathname)) posts.push(r.url()); });
    await share.locator(`[data-share-row="${conversationId}"]`).click();
    await share.locator(`[data-share-row="${groupId}"]`).click();
    await expect(share.locator('[data-share-chip]')).toHaveCount(2);
    await expect(send).toHaveText('Send to 2');
    // Taken back from the list, chosen again from its row.
    await share.locator(`[data-share-chip="${groupId}"]`).click();
    await expect(share.locator('[data-share-chip]')).toHaveCount(1);
    await expect(share.locator(`[data-share-row="${groupId}"]`)).toHaveAttribute('aria-pressed', 'false');
    await share.locator(`[data-share-row="${groupId}"]`).click();
    await expect(send).toHaveText('Send to 2');
    expect(posts, 'choosing sends nothing').toEqual([]);
    if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/share-chosen-${test.info().project.name}.png` });

    const sentDm = page.waitForResponse(r => r.url().includes(`/api/messages/${conversationId}/messages`) && r.request().method() === 'POST');
    const sentGroup = page.waitForResponse(r => r.url().includes(`/api/messages/${groupId}/messages`) && r.request().method() === 'POST');
    await send.click();
    for (const response of [await sentDm, await sentGroup]) {
      expect(response.status()).toBe(201);
      expect(response.request().postDataJSON()).toMatchObject({ type: 'shared_post', shared_post_id: postId, content: `Look at this ${stamp}` });
    }
    await expect(share.locator('[data-share-outcome]')).toHaveText('Sent to 2 chats.');
    await expect(share.locator('[data-share-chip]')).toHaveCount(0);
    await expect(share.locator(`[data-share-row="${conversationId}"]`)).toContainText('Sent');
    expect(posts).toHaveLength(2);
    // Everything chosen has gone: the button is Done, and it closes (sent words are not unsent work).
    await share.locator('[data-share-done]').click();
    await expect(share).toHaveCount(0);

    // In the chat the words sit above the post's card, in one message.
    await page.goto(`/messages?c=${conversationId}`);
    const words = page.locator('[data-message-share-note]', { hasText: `Look at this ${stamp}` }).last();
    await expect(words).toBeVisible({ timeout: 30_000 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

    // A tap on the shared post opens it in the post window, over the whole screen, as a post opens from the feed…
    const sharedCard = page.locator('button', { hasText: 'Shared post' }).filter({ hasText: `qa-share-note-${stamp}` }).last();
    const openedOverThePage = async () => {
      const detail = page.locator('[data-post-detail]');
      await expect(detail.locator('[data-testid="post-card"]').filter({ hasText: `qa-share-note-${stamp}` })).toBeVisible({ timeout: 20_000 });
      const box = await detail.boundingBox();
      const view = page.viewportSize()!;
      expect(box && Math.round(box.width) === view.width && Math.round(box.height) === view.height, `the window covers the screen: ${JSON.stringify(box)}`).toBe(true);
      await page.keyboard.press('Escape');
      await expect(detail).toHaveCount(0);
    };
    await sharedCard.click();
    await openedOverThePage();

    // …and from the small chat window too (Dec 19 2026): there a tap used to do nothing.
    await page.getByRole('button', { name: 'Minimize to chat dock' }).click();
    const mini = page.getByTestId('mini-chat-window');
    await expect(mini).toBeVisible({ timeout: 15_000 });
    await mini.locator('button', { hasText: 'Shared post' }).filter({ hasText: `qa-share-note-${stamp}` }).last().click();
    if (process.env.EA_SHOTS) { await page.waitForTimeout(1500); await page.screenshot({ path: `${process.env.EA_SHOTS}/share-dock-open-${test.info().project.name}.png` }); }
    await openedOverThePage();
    await expect(mini).toBeVisible();
  } finally {
    if (postId) await apiA.delete(`/api/posts/${postId}`).catch(() => undefined);
    if (groupId) await adminClient().from('conversations').delete().eq('id', groupId);
    await apiA.dispose();
  }
});
