import path from 'node:path';
import { test, expect } from './helpers/test';
import { adminClient, apiAs, loadQaUser, readErrorBody } from './helpers/qa-user';
import { cardRowFor, readScorecard, scoreHoles } from './helpers/sport-events';

// Drafts round PR 2 (Oct 2026): the private Drafts area and the review
// screen. A round in progress is listed with Resume / Finish / Discard (the
// creator) or Resume alone (a partner); Finish lands on the review screen;
// notes are saved as you type and Keep as draft keeps them; the draft is off
// the owner's own profile grid; Post puts it on the feed and empties Drafts.
//
// Nov 30 2026: a finished golf round's review is the final preview (the same
// one an already-played round ends on in the composer): the round plate, each
// player's card, the round's media, the notes as its caption, and a slide
// that posts. A live round lands here when it is finished.

const stamp = () => Date.now();

async function startRound(api: Awaited<ReturnType<typeof apiAs>>, course: string, participantIds: string[] = []) {
  const res = await api.post('/api/group-posts', {
    data: { type: 'golf_round', title: `QA Drafts ${stamp()}`, date: new Date().toISOString().split('T')[0], visibility: 'public', participant_ids: participantIds, golf_data: { course_name: course, round_type: 'outdoor', holes_played: 9 } },
  });
  expect(res.ok(), await readErrorBody(res)).toBe(true);
  const body = await res.json();
  return { groupPostId: body.group_post.id as string, postId: body.group_post.post_id as string };
}

test('drafts: in progress → Finish → review → Keep as draft → Post', { tag: '@mobile' }, async ({ page, browser }) => {
  test.setTimeout(150_000);
  const alpha = loadQaUser('user.json');
  const bravo = loadQaUser('user-b.json');
  const apiA = await apiAs('state.json');
  let groupPostId = '';
  try {
    const course = `QA Drafts Course ${stamp()}`;
    const made = await startRound(apiA, course, [bravo.id]);
    groupPostId = made.groupPostId;
    const card = await readScorecard(apiA, groupPostId);
    await scoreHoles(apiA, cardRowFor(card, alpha.id), [{ hole_number: 1, strokes: 4 }, { hole_number: 2, strokes: 5 }]);

    // The creator's Drafts: the round is in progress, with all three doors.
    await page.goto('/athlete/drafts');
    const row = page.locator(`[data-draft-row="round:${groupPostId}"]`);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).toHaveAttribute('data-draft-state', 'in_progress');
    await expect(row.locator('[data-draft-resume]')).toBeVisible();
    await expect(row.locator('[data-draft-finish]')).toBeVisible();
    await expect(row.locator('[data-draft-discard]')).toBeVisible();

    // A partner's Drafts: in progress, Resume only — the draft is the creator's.
    const ctxB = await browser.newContext({ storageState: 'e2e/.auth/state-b.json' });
    try {
      const pageB = await ctxB.newPage();
      await pageB.goto('/athlete/drafts');
      const rowB = pageB.locator(`[data-draft-row="round:${groupPostId}"]`);
      await expect(rowB).toBeVisible({ timeout: 15_000 });
      await expect(rowB.locator('[data-draft-finish]')).toHaveCount(0);
      await expect(rowB.locator('[data-draft-discard]')).toHaveCount(0);
    } finally {
      await ctxB.close();
    }

    // Finish → the review screen, with the draft's card.
    await row.locator('[data-draft-finish]').click();
    await page.waitForURL(`**/athlete/drafts/${made.postId}`, { timeout: 20_000 });
    await expect(page.locator('[data-draft-review]')).toBeVisible();
    const preview = page.locator('[data-draft-preview]');
    await expect(preview).toBeVisible({ timeout: 15_000 });
    await expect(preview.locator('[data-final-course]')).toHaveText(course);
    await expect(preview.locator('[data-final-round-kind]')).toHaveText('Outdoor · Stroke Play');
    // A finished live round: the day it was played, not changed here; nothing to go back to.
    await expect(preview.locator('[data-final-date-input]')).toHaveCount(0);
    await expect(preview.locator('[data-final-edit]')).toHaveCount(0);
    // The creator first, with two of nine holes; the partner has no hole and does not open.
    const lines = preview.locator('[data-final-player]');
    await expect(lines).toHaveCount(2);
    await expect(lines.first()).toHaveAttribute('data-final-player', alpha.id);
    await expect(lines.first()).toHaveAttribute('data-final-open', '');
    await expect(lines.first().locator('[data-final-thru]')).toHaveText('Thru 2');
    await expect(lines.first().locator('[data-final-strokes]')).toHaveText('9');
    await expect(lines.first().locator('[data-final-nine]')).toHaveCount(1);
    const partnerLine = preview.locator(`[data-final-player="${bravo.id}"]`);
    await expect(partnerLine.locator('button[data-final-player-line]')).toHaveCount(0);
    await expect(partnerLine.locator('[data-final-to-par]')).toHaveCount(0);

    // Media is added to the round here: it uploads and attaches at once, and the first is the cover.
    await expect(preview.locator('[data-final-cover]')).toHaveCount(0);
    await preview.locator('input[type="file"][accept="image/*"]').setInputFiles(path.join(__dirname, 'fixtures', 'photo.png'));
    await expect(preview.locator('[data-final-cover]')).toHaveAttribute('data-final-cover-count', '1', { timeout: 90_000 });
    await preview.locator('input[type="file"][accept="video/*"]').setInputFiles(path.join(__dirname, 'fixtures', 'clip-h264.mp4'));
    await expect(preview.locator('[data-final-cover]')).toHaveAttribute('data-final-cover-count', '2', { timeout: 90_000 });
    const thumbs = preview.locator('[data-compose-thumbs] > li');
    await expect(thumbs).toHaveCount(2);
    for (let i = 0; i < 2; i += 1) await expect(thumbs.nth(i)).toHaveAttribute('data-media-upload', 'stored');
    // Nothing is arranged or edited on a saved round.
    await expect(preview.locator('[data-compose-select]')).toHaveCount(0);
    // A remove is asked first; then the video is off the round.
    await thumbs.nth(1).getByRole('button', { name: 'Remove media' }).click();
    await page.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(thumbs).toHaveCount(1, { timeout: 20_000 });
    await expect(preview.locator('[data-final-cover]')).toHaveAttribute('data-final-cover-count', '1');

    // Notes are saved as you type; Keep as draft goes back to the list, where
    // the round is now ready to post — and it is still off the owner's grid.
    await page.locator('[data-draft-notes] textarea').fill(`Windy back nine ${stamp()}`);
    await expect(page.locator('[data-draft-saved="saved"]')).toBeVisible({ timeout: 10_000 });
    await page.locator('[data-draft-keep]').click();
    await page.waitForURL('**/athlete/drafts', { timeout: 20_000 });
    await expect(row).toHaveAttribute('data-draft-state', 'draft', { timeout: 15_000 });
    const grid = await apiA.get(`/api/profile/${alpha.id}/media?tab=stats&limit=50`);
    expect(grid.ok(), await readErrorBody(grid)).toBe(true);
    expect(((await grid.json()).items as Array<{ id: string }>).map(i => i.id)).not.toContain(made.postId);
    const feed = await apiA.get('/api/posts?limit=50');
    expect(((await feed.json()).posts as Array<{ id: string }>).map(p => p.id)).not.toContain(made.postId);

    // Review → the notes survived → Post with the feed switch OFF (269): published,
    // in Stats, not on the feed — and Drafts is empty of it.
    await row.locator('[data-draft-review]').click();
    await page.waitForURL(`**/athlete/drafts/${made.postId}`, { timeout: 20_000 });
    await expect(page.locator('[data-draft-notes] textarea')).toHaveValue(/Windy back nine/);
    await expect(page.locator('[data-final-cover]')).toHaveAttribute('data-final-cover-count', '1');
    await expect(page.locator('[data-feed-toggle]')).toHaveAttribute('aria-checked', 'true');
    await page.locator('[data-feed-toggle="on"]').click();
    // The slide posts it (its key's keyboard path).
    const slide = page.locator('[data-draft-footer] [data-slide-key]');
    await expect(slide).toHaveAttribute('aria-label', 'Slide to post');
    await slide.focus();
    await slide.press('Enter');
    await page.waitForURL(/\/feed\?post=/, { timeout: 20_000 });
    await page.evaluate(() => localStorage.removeItem('ea:post:feed:v1'));
    await expect.poll(async () => {
      const g = await apiA.get(`/api/profile/${alpha.id}/media?tab=stats&limit=50`);
      return ((await g.json()).items as Array<{ id: string }>).map(i => i.id);
    }, { timeout: 15_000 }).toContain(made.postId);
    const { data: postedRow } = await adminClient().from('posts').select('status, on_feed, caption').eq('id', made.postId).single();
    expect(postedRow).toMatchObject({ status: 'published', on_feed: false });
    expect(postedRow!.caption).toMatch(/Windy back nine/);
    // The photo added on the preview is on the post; the removed video is not.
    const { data: postMedia } = await adminClient().from('post_media').select('media_type').eq('post_id', made.postId);
    expect(postMedia).toEqual([{ media_type: 'image' }]);
    const feedAfter = await apiA.get('/api/posts?limit=50');
    expect(((await feedAfter.json()).posts as Array<{ id: string }>).map(p => p.id)).not.toContain(made.postId);
    const own = await apiA.get(`/api/posts?userId=${alpha.id}&limit=50`);
    expect(((await own.json()).posts as Array<{ id: string }>).map(p => p.id)).toContain(made.postId);
    await page.goto('/athlete/drafts');
    await expect(page.locator('[data-drafts-page]')).toBeVisible({ timeout: 15_000 });
    await expect(row).toHaveCount(0);
    // Opening the posted draft's review URL says so.
    await page.goto(`/athlete/drafts/${made.postId}`);
    await expect(page.locator('[data-draft-already-posted]')).toBeVisible({ timeout: 15_000 });
  } finally {
    if (groupPostId) await apiA.delete(`/api/group-posts/${groupPostId}?mode=delete`);
    await apiA.dispose();
  }
});

test('drafts: Discard an unscored round from the list; Delete a finished draft from the review screen', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(120_000);
  const alpha = loadQaUser('user.json');
  const apiA = await apiAs('state.json');
  const ids: string[] = [];
  try {
    const unscored = await startRound(apiA, `QA Drafts Unscored ${stamp()}`);
    ids.push(unscored.groupPostId);
    await page.goto('/athlete/drafts');
    const row = page.locator(`[data-draft-row="round:${unscored.groupPostId}"]`);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await row.locator('[data-draft-discard]').click();
    await page.getByRole('button', { name: 'Delete Round', exact: true }).click();
    await expect(row).toHaveCount(0, { timeout: 15_000 });
    expect((await apiA.get(`/api/group-posts/${unscored.groupPostId}`)).status()).toBe(404);
    ids.pop();

    // A finished for-fun round: Delete on the review screen removes it whole.
    const played = await startRound(apiA, `QA Drafts Delete ${stamp()}`);
    ids.push(played.groupPostId);
    const card = await readScorecard(apiA, played.groupPostId);
    await scoreHoles(apiA, cardRowFor(card, alpha.id), Array.from({ length: 9 }, (_, i) => ({ hole_number: i + 1, strokes: 5 })));
    const end = await apiA.patch(`/api/group-posts/${played.groupPostId}`, { data: { status: 'completed' } });
    expect(end.ok(), await readErrorBody(end)).toBe(true);
    await page.goto(`/athlete/drafts/${played.postId}`);
    await expect(page.locator('[data-draft-review]')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-draft-delete]').click();
    await page.getByRole('button', { name: 'Delete for good', exact: true }).click();
    await page.waitForURL('**/athlete/drafts', { timeout: 20_000 });
    expect((await apiA.get(`/api/posts?postId=${played.postId}`)).status()).toBe(404);
    ids.pop();
  } finally {
    for (const id of ids) await apiA.delete(`/api/group-posts/${id}?mode=delete`);
    await apiA.dispose();
  }
});

// A large screen (Nov 30 2026): the Messages pill is fixed to the bottom-right
// corner and the preview's foot is pinned to the bottom too. The foot rests
// above the pill's lane, so the pill never covers the slide, and a real mouse
// drag of the key to the end of its track posts the round.
test('drafts, large screen: the Messages pill is clear of the slide, and a mouse drag to the end posts', async ({ page }) => {
  test.setTimeout(120_000);
  const alpha = loadQaUser('user.json');
  const apiA = await apiAs('state.json');
  let groupPostId = '';
  try {
    const made = await startRound(apiA, `QA Drafts Dock ${stamp()}`);
    groupPostId = made.groupPostId;
    const card = await readScorecard(apiA, groupPostId);
    await scoreHoles(apiA, cardRowFor(card, alpha.id), Array.from({ length: 9 }, (_, i) => ({ hole_number: i + 1, strokes: 4 })));
    const end = await apiA.patch(`/api/group-posts/${groupPostId}`, { data: { status: 'completed' } });
    expect(end.ok(), await readErrorBody(end)).toBe(true);

    for (const width of [1280, 1100, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      await page.goto(`/athlete/drafts/${made.postId}`);
      const track = page.locator('[data-draft-footer] [data-slide-track]');
      const pill = page.locator('[data-testid="chat-widget"]');
      await expect(track).toBeVisible({ timeout: 20_000 });
      await expect(pill).toBeVisible({ timeout: 20_000 });
      const t = (await track.boundingBox())!;
      const back = (await page.locator('[data-draft-back]').boundingBox())!;
      const p = (await pill.boundingBox())!;
      const apart = (a: { x: number; y: number; width: number; height: number }) => a.x + a.width <= p.x || p.x + p.width <= a.x || a.y + a.height <= p.y || p.y + p.height <= a.y;
      expect(apart(t), `the slide and the pill at ${width} px`).toBe(true);
      expect(apart(back), `Back and the pill at ${width} px`).toBe(true);
      // The foot is still pinned inside the screen.
      expect(t.y + t.height).toBeLessThanOrEqual(800);
    }

    // The gesture itself, at the width where the pill used to reach the track.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/athlete/drafts/${made.postId}`);
    const key = page.locator('[data-draft-footer] [data-slide-key]');
    const track = page.locator('[data-draft-footer] [data-slide-track]');
    await expect(key).toBeVisible({ timeout: 20_000 });
    const k = (await key.boundingBox())!;
    const t = (await track.boundingBox())!;
    const y = k.y + k.height / 2;
    await page.mouse.move(k.x + k.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(t.x + t.width - 4, y, { steps: 14 });
    await page.mouse.up();
    await page.waitForURL(/\/feed\?post=/, { timeout: 30_000 });
    const { data: posted } = await adminClient().from('posts').select('status').eq('id', made.postId).single();
    expect(posted!.status).toBe('published');
  } finally {
    if (groupPostId) await apiA.delete(`/api/group-posts/${groupPostId}?mode=delete`);
    await apiA.dispose();
  }
});
