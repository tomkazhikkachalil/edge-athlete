import { test, expect, type Browser } from './helpers/test';
import { adminClient, apiAs, loadQaUser, readErrorBody, resetRateBucket } from './helpers/qa-user';

// Likes you can trust (Tom, Oct 4 2026): the count is the recount; the heart
// agrees on every surface (the feed, the profile's detail modal) because the
// tab keeps ONE liked truth (src/lib/likes/store.ts) and the server says who
// it resolved; a heart that is only a count is an outline; the like count
// never touches the comment icon. One body, two registrations (desktop /
// the phone projects).

async function likes(browser: Browser) {
  const admin = adminClient();
  const alpha = loadQaUser('user.json');
  const bravo = loadQaUser('user-b.json');
  const alphaApi = await apiAs('state.json');
  const bravoApi = await apiAs('state-b.json');
  const stamp = Date.now().toString(36);
  let postId: string | null = null;
  const { data: prior } = await admin.from('profiles').select('visibility').eq('id', bravo.id).single();
  try {
    // The like bucket is 120 / 10 min per user; three projects × many toggles in a run can meet it.
    await resetRateBucket(admin, 'like', alpha.id);
    await admin.from('profiles').update({ visibility: 'public' }).eq('id', bravo.id);
    // Bravo's public post — a stat line, so it is a TILE on the profile grid
    // (a text-only post is a notion: the rail, not the grid) — with a comment to like.
    let res = await bravoApi.post('/api/posts', {
      data: { caption: `Heart me ${stamp}`, visibility: 'public', postType: 'ice_hockey', stats_data: { type: 'stat_line', sport_key: 'ice_hockey', date: '2026-09-21', opponent: 'Bears', result: 'W', stats: { goals: 2, assists: 0 } } },
    });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    postId = (await res.json()).post.id as string;
    res = await bravoApi.post('/api/comments', { data: { postId, content: `A comment ${stamp}` } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    const commentId = ((await res.json()).comment?.id ?? (await admin.from('post_comments').select('id').eq('post_id', postId).limit(1).single()).data?.id) as string;

    // The API: like → count 1 and the viewer's flag; the single-post GET says who it resolved.
    res = await alphaApi.post('/api/posts/like', { data: { postId } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect((await res.json()).likesCount).toBe(1);
    res = await alphaApi.get(`/api/posts?postId=${postId}`);
    const single = (await res.json()) as { post: { likes_count: number; likes: { profile_id: string }[] }; viewer: string | null };
    expect(single.viewer).toBe(alpha.id);
    expect(single.post.likes_count).toBe(1);
    expect(single.post.likes.map(l => l.profile_id)).toEqual([alpha.id]);
    expect(res.headers()['cache-control']).toContain('no-store');
    // A comment like's count is the recount, and the row carries only the viewer's own like.
    res = await alphaApi.post('/api/comments/like', { data: { commentId } });
    expect(res.ok(), await readErrorBody(res)).toBe(true);
    expect(await res.json()).toMatchObject({ isLiked: true, likes_count: 1 });
    res = await alphaApi.get(`/api/comments?postId=${postId}`);
    const comments = ((await res.json()).comments as { id: string; likes_count: number; comment_likes: { profile_id: string }[] }[]);
    const mine = comments.find(c => c.id === commentId)!;
    expect(mine.likes_count).toBe(1);
    expect(mine.comment_likes.map(l => l.profile_id)).toEqual([alpha.id]);
    // Unlike through the API so the UI pass starts clean.
    res = await alphaApi.post('/api/posts/like', { data: { postId } });
    expect((await res.json()).likesCount).toBe(0);

    // The UI, as alpha.
    const ctx = await browser.newContext({ storageState: 'e2e/.auth/state.json' });
    try {
      const page = await ctx.newPage();
      // 1. The feed: like it — heart on, count 1.
      await page.goto('/feed');
      const card = page.locator('[data-testid="post-card"]').filter({ hasText: `Heart me ${stamp}` }).first();
      await expect(card).toBeVisible({ timeout: 30_000 });
      const likeBtn = card.locator('[data-post-like]');
      await expect(likeBtn).toHaveAttribute('data-post-like', 'off');
      // Dec 18 2026: the heart is an OUTLINE until liked, then filled. (It had been the filled glyph in both states.)
      await expect(likeBtn.locator('use[href$="#heart-regular"]')).toHaveCount(1);
      // Nobody has liked it: the count opens nothing.
      const likeCount = card.locator('[data-post-like-count]');
      await expect(likeCount).toBeDisabled();
      await likeBtn.click();
      await expect(likeBtn).toHaveAttribute('data-post-like', 'on');
      await expect(likeBtn.locator('use[href$="#heart"]')).toHaveCount(1);
      await expect(likeCount).toContainText('1');
      await expect.poll(async () => (await admin.from('posts').select('likes_count').eq('id', postId!).single()).data?.likes_count, { timeout: 10_000 }).toBe(1);
      // A tap on the count opens the list of who liked: alpha, once. Escape closes it.
      await likeCount.click();
      const likers = page.locator('[data-post-likers]');
      await expect(likers.locator(`[data-post-liker="${alpha.id}"]`)).toBeVisible({ timeout: 15_000 });
      await expect(likers.locator('[data-post-liker]')).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      const shot = async (name: string) => {
        if (!process.env.EA_SHOTS) return;
        await page.waitForTimeout(600);
        await page.screenshot({ path: `${process.env.EA_SHOTS}/${name}-${test.info().project.name}.png` });
      };
      await shot('likers');
      await page.keyboard.press('Escape');
      await expect(likers).toHaveCount(0);
      await card.locator('[data-post-save]').scrollIntoViewIfNeeded();
      await shot('actions');
      // Save sits beside Share, the last control of the row; an outline until saved.
      const order = await card.evaluate(el => {
        const share = el.querySelector('[data-post-share]')!.getBoundingClientRect();
        const save = el.querySelector('[data-post-save]')!.getBoundingClientRect();
        const row = el.querySelector('[data-post-save]')!.parentElement!;
        const controls = Array.from(row.querySelectorAll('button'));
        return { sameLine: Math.abs(share.top - save.top) < 4, after: save.left >= share.right - 1, last: controls[controls.length - 1].hasAttribute('data-post-save') };
      });
      expect(order).toEqual({ sameLine: true, after: true, last: true });
      await expect(card.locator('[data-post-save] use[href$="#bookmark-regular"]')).toHaveCount(1);
      // The gap: the like count never touches the comment icon.
      const gap = await card.evaluate(el => {
        const like = el.querySelector('[data-post-like-count]')!.getBoundingClientRect();
        const comment = el.querySelector('[data-post-comment]')!.getBoundingClientRect();
        return comment.left - like.right;
      });
      expect(gap, 'air between the like count and the comment icon').toBeGreaterThanOrEqual(12);

      // 2. The same post from bravo's profile: the modal's heart is FILLED, the count agrees.
      await page.goto(`/athlete/${bravo.id}`);
      const tile = page.locator(`[data-post-id="${postId}"]`).first();
      await expect(tile).toBeVisible({ timeout: 30_000 });
      // The grid's heart is a count, never state — an outline.
      // (Icons are symbols on one SVG sprite since Nov 8 2026: the OUTLINE heart is the `heart-regular` symbol.)
      expect(await tile.locator('svg[data-fa="heart"] use[href$="#heart-regular"]').count()).toBe(1);
      expect(await tile.locator('svg[data-fa="heart"] use[href$="#heart"]').count()).toBe(0);
      await tile.click();
      const modal = page.locator('[data-post-detail]');
      const modalLike = modal.locator('[data-post-like]');
      await expect(modalLike).toHaveAttribute('data-post-like', 'on', { timeout: 20_000 });
      await expect(modalLike.locator('use[href$="#heart"]')).toHaveCount(1);
      await expect(modal.locator('[data-post-like-count]')).toContainText('1');
      // The list opens over the post window too (both layers are z-[60]; the later one wins).
      await modal.locator('[data-post-like-count]').click();
      await expect(page.locator(`[data-post-likers] [data-post-liker="${alpha.id}"]`)).toBeVisible({ timeout: 15_000 });
      await page.locator('[data-post-likers]').getByRole('button', { name: 'Close' }).click();
      await expect(page.locator('[data-post-likers]')).toHaveCount(0);
      await expect(modal).toBeVisible();
      // 3. Unlike there; the feed agrees after a reload.
      await modalLike.click();
      await expect(modalLike).toHaveAttribute('data-post-like', 'off');
      await expect.poll(async () => (await admin.from('posts').select('likes_count').eq('id', postId!).single()).data?.likes_count, { timeout: 10_000 }).toBe(0);
      await page.goto('/feed');
      const again = page.locator('[data-testid="post-card"]').filter({ hasText: `Heart me ${stamp}` }).first();
      await expect(again).toBeVisible({ timeout: 30_000 });
      await expect(again.locator('[data-post-like]')).toHaveAttribute('data-post-like', 'off');
      await expect(again.locator('[data-post-like-count]')).toContainText('0');
      // Saved posts have a door on the person's own profile (they were behind the avatar menu only).
      await page.goto('/athlete');
      const saved = page.locator('[data-profile-saved-link]');
      await expect(saved).toBeVisible({ timeout: 30_000 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (process.env.EA_SHOTS) await page.screenshot({ path: `${process.env.EA_SHOTS}/profile-${test.info().project.name}.png` });
      await saved.click();
      await expect(page).toHaveURL(/\/athlete\/saved$/);
    } finally {
      await ctx.close();
    }
  } finally {
    if (postId) await admin.from('posts').delete().eq('id', postId);
    await admin.from('profiles').update({ visibility: prior?.visibility ?? 'private' }).eq('id', bravo.id);
    await alphaApi.dispose();
    await bravoApi.dispose();
  }
}

test('likes: the recount, one heart on the feed and the profile, outline counts, air before the comment icon', async ({ browser }) => {
  test.setTimeout(180_000);
  await likes(browser);
});

test('likes: the recount, one heart on the feed and the profile, outline counts, air before the comment icon @mobile', async ({ browser }) => {
  test.setTimeout(180_000);
  await likes(browser);
});
