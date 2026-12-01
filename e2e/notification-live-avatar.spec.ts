import { test, expect } from './helpers/test';
import { adminClient, loadQaUser } from './helpers/qa-user';

// A notification that arrives LIVE from a PRIVATE account the viewer does not
// follow shows the person — name and avatar — at phone width, on the
// Notifications screen AND in the bell, without a reload (Nov 30 2026: the
// browser's own read of `profiles` answered nothing for such a person, and
// the row drew the type icon and "Someone …" until a reload; the actor now
// comes from GET /api/notifications/[id]).
//
// Self-contained: the row is written by the service role (the database
// publishes the same realtime INSERT whoever writes it) and removed after.
test('a live notification from a private account shows the person, on the screen and in the bell @mobile', { tag: '@mobile' }, async ({ page }, testInfo) => {
  const userA = loadQaUser('user.json');
  const userB = loadQaUser('user-b.json');
  const admin = adminClient();
  let rowId: string | null = null;

  try {
    // A's list read and realtime channel are live BEFORE the row exists. "Live"
    // is the server's own word for it: the channel's join is answered first,
    // and the database listener a moment later ("Subscribed to PostgreSQL" on
    // the person's topic). The first production run of this test waited for
    // the first read only, wrote the row at once and saw nothing for 20 s
    // (it passed on the retry); the likely cause, not proven, is a row
    // written between the two. The test waits for the listener.
    const listening = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the realtime database listener did not report ready in 30 s')), 30_000);
      page.on('websocket', ws => {
        ws.on('framereceived', frame => {
          const text = typeof frame.payload === 'string' ? frame.payload : '';
          if (text.includes(`user:${userA.id}`) && text.includes('Subscribed to PostgreSQL')) {
            clearTimeout(timer);
            resolve();
          }
        });
      });
    });
    const firstRead = page.waitForResponse(r => new URL(r.url()).pathname === '/api/notifications' && r.request().method() === 'GET', { timeout: 20_000 });
    await page.goto('/app/notifications');
    await Promise.all([firstRead, listening]);

    const { data, error } = await admin
      .from('notifications')
      .insert({ user_id: userA.id, actor_id: userB.id, type: 'new_follower', title: 'New fan' })
      .select('id')
      .single();
    expect(error).toBeNull();
    rowId = (data as { id: string }).id;

    const viewport = page.viewportSize()!;
    const insideViewport = async (box: { x: number; width: number } | null) => {
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(viewport.width);
    };

    // The screen: the row names the person and carries the avatar (the picture
    // or the initials), at its full 48 px — never the anonymous type icon.
    const card = page.locator(`[data-notification-card="${rowId}"]`);
    await expect(card).toBeVisible({ timeout: 20_000 });
    await expect(card).toContainText('Edge Bravo is now your fan');
    await expect(page.getByText('Someone is now your fan')).toHaveCount(0);
    const cardAvatar = card.locator('img[alt="Edge Bravo"], div.bg-gradient-to-br').first();
    await expect(cardAvatar).toBeVisible();
    const cardBox = await cardAvatar.boundingBox();
    expect(Math.round(cardBox!.width)).toBe(48);
    expect(Math.round(cardBox!.height)).toBe(48);
    await insideViewport(cardBox);
    await insideViewport(await card.boundingBox());
    await page.screenshot({ path: testInfo.outputPath('live-notification-screen.png') });

    // The bell, same page load: the same row, the avatar at its full 40 px.
    await page.getByRole('button', { name: /^Notifications/ }).first().click();
    const bellRow = page.locator(`[data-notification-id="${rowId}"]`);
    await expect(bellRow).toBeVisible({ timeout: 10_000 });
    await expect(bellRow).toContainText('Edge Bravo is now your fan');
    const bellAvatar = bellRow.locator('img[alt="Edge Bravo"], div.bg-gradient-to-br').first();
    await expect(bellAvatar).toBeVisible();
    const bellBox = await bellAvatar.boundingBox();
    expect(Math.round(bellBox!.width)).toBe(40);
    expect(Math.round(bellBox!.height)).toBe(40);
    await insideViewport(bellBox);
    await insideViewport(await bellRow.boundingBox());
    await page.screenshot({ path: testInfo.outputPath('live-notification-bell.png') });

    // No sideways scroll at this width.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  } finally {
    if (rowId) await admin.from('notifications').delete().eq('id', rowId);
  }
});
