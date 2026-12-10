import { test, expect } from './helpers/test';
import { adminClient, apiAs, E2E_TARGET, loadQaUser, readErrorBody } from './helpers/qa-user';
import { cleanup } from './helpers/cleanup';
import { cardRowFor, readScorecard, scoreHoles } from './helpers/sport-events';
import { closeScorerIfOpen, liveStage, openLiveMap, openRoundOptions, openStageTab } from './helpers/live-stage';

// The live stage (Tom's spec, Dec 1 2026): the page of a casual golf round in
// progress. The hole being played by the followed player on top (drawn from
// the course's map data), the scores and the cheers over it, the hole strip,
// three tabs, Continue scoring at the foot and the round options behind the
// three dot key. Every function of the old page works from its new place
// (the spec's A3). A round that belongs to an event keeps the old page.

type LatLng = [number, number];

/** A QA course with eighteen mapped holes (hole 3 with a green outline) and a place on the map. */
async function seedCourse(stamp: number) {
  const admin = adminClient();
  const holes = Array.from({ length: 18 }, (_, i) => {
    const lat = 45.3 + i * 0.004;
    return { hole: i + 1, par: 4, line: [[lat, -75.7], [lat + 0.0015, -75.6996], [lat + 0.003, -75.699]] as LatLng[] };
  });
  const end = holes[2].line[2];
  const d = 0.0001;
  const ring: LatLng[] = [[end[0] - d, end[1] - d], [end[0] - d, end[1] + d], [end[0] + d, end[1] + d], [end[0] + d, end[1] - d], [end[0] - d, end[1] - d]];
  const seeded = await admin
    .from('golf_courses')
    .insert({ external_source: 'qa-e2e', external_id: `stage-${stamp}`, name: `QA Stage Links ${stamp}`, city: 'Ottawa', region: 'Ontario', lat: holes[0].line[0][0], lng: holes[0].line[0][1], hole_geometry: { holes, source: 'osm', greens: [{ hole: 3, ring }] }, hole_geometry_at: new Date().toISOString() })
    .select('id')
    .single();
  expect(seeded.error, seeded.error?.message).toBeNull();
  return seeded.data!.id as string;
}

async function startRound(api: Awaited<ReturnType<typeof apiAs>>, stamp: number, courseId: string | null, partnerIds: string[]) {
  const res = await api.post('/api/group-posts', {
    data: {
      type: 'golf_round', title: `QA Stage ${stamp}`, date: new Date().toISOString().split('T')[0], visibility: 'public', participant_ids: partnerIds,
      golf_data: { course_name: `QA Stage Links ${stamp}`, ...(courseId ? { course_id: courseId } : {}), round_type: 'outdoor', holes_played: 18, tee_color: 'blue', course_rating: 69.9, slope_rating: 118, hole_data: Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: i === 2 ? 5 : 4, yardage: i === 2 ? 538 : 350 })) },
    },
  });
  expect(res.ok(), await readErrorBody(res)).toBe(true);
  const body = await res.json();
  return { groupPostId: body.group_post.id as string, postId: body.group_post.post_id as string };
}

for (const tag of ['', ' @mobile']) {
  test(`live stage, the round's owner: the stage, a followed player, the three tabs, and every function from its new place${tag}`, async ({ page }) => {
    test.setTimeout(180_000);
    const alpha = loadQaUser('user.json');
    const bravo = loadQaUser('user-b.json');
    const api = await apiAs('state.json');
    const stamp = Date.now();
    let courseId = '';
    let groupPostId = '';
    try {
      courseId = await seedCourse(stamp);
      const made = await startRound(api, stamp, courseId, [bravo.id]);
      groupPostId = made.groupPostId;
      const card = await readScorecard(api, groupPostId);
      await scoreHoles(api, cardRowFor(card, alpha.id), [{ hole_number: 1, strokes: 5, putts: 2 }, { hole_number: 2, strokes: 3, putts: 1 }]);
      await scoreHoles(api, cardRowFor(card, bravo.id), [{ hole_number: 1, strokes: 4 }]);

      await page.goto(`/live/${groupPostId}`);
      await closeScorerIfOpen(page);
      const stage = liveStage(page);
      await expect(stage).toHaveAttribute('data-live-mode', 'player');
      const phone = (page.viewportSize()?.width ?? 0) < 900;
      // Nothing above the stage on a phone: the app's top bar is hidden there. A large screen keeps it.
      if (phone) await expect(page.locator('[data-live-app-bar]')).toBeHidden();
      else await expect(page.locator('[data-live-app-bar]')).toBeVisible();
      await expect(page.locator('[data-live-bar]')).toHaveCount(0);
      // Removed from the page: the round card's buttons and the cheer card.
      await expect(page.getByRole('button', { name: 'View Full Scorecard' })).toHaveCount(0);
      await expect(page.getByText('Cheer them on')).toHaveCount(0);

      // The top row: Back, LIVE, Map, the options key.
      await expect(stage.locator('[data-live-back]')).toHaveAttribute('href', '/live');
      await expect(stage.locator('[data-live-status="live"]')).toBeVisible();
      await expect(stage.locator('[data-live-map-key]')).toBeVisible();
      await expect(stage.locator('[data-live-options]')).toBeVisible();

      // The stage shows the hole the followed player (the owner, at first) is on: hole 3, drawn.
      await expect(stage.locator('[data-live-hole]')).toHaveAttribute('data-live-hole', '3');
      await expect(stage.locator('[data-live-hole-line]')).toHaveText('PAR 5 · 538 YDS');
      const hole = stage.locator('[data-stage-hole]');
      await expect(hole).toHaveAttribute('data-stage-hole', '3');
      await expect(hole).toHaveAttribute('data-stage-drawn', 'line', { timeout: 20_000 });
      await expect(hole.locator('svg path.live-stage-green')).toHaveCount(1);
      await expect(stage.locator('[data-stage-credit]')).toHaveText('© OpenStreetMap contributors');

      // The scoreboard: every player, the owner followed.
      const rows = stage.locator('[data-live-player]');
      await expect(rows).toHaveCount(2);
      const mine = stage.locator(`[data-live-player="${alpha.id}"]`);
      const theirs = stage.locator(`[data-live-player="${bravo.id}"]`);
      await expect(mine).toHaveAttribute('aria-pressed', 'true');
      await expect(mine.locator('[data-live-thru]')).toHaveText('Thru 2');
      await expect(mine.locator('[data-live-to-par]')).toHaveText('E');
      await expect(theirs.locator('[data-live-thru]')).toHaveText('Thru 1');

      // The strip: the followed player's card, the hole being played ringed.
      const strip = page.locator('[data-live-strip]');
      await expect(strip.locator('[data-strip-hole]')).toHaveCount(18);
      await expect(strip.locator('[data-strip-hole="1"]')).toHaveAttribute('data-scored', '5');
      await expect(strip.locator('[data-strip-hole="1"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'square');
      await expect(strip.locator('[data-strip-hole="2"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'circle');
      await expect(strip.locator('[data-current]')).toHaveAttribute('data-strip-hole', '3');
      await expect(strip.locator('[data-strip-hole="3"]')).toBeInViewport();

      // Feed is open first: the holes finished, newest first, the round's start last.
      await expect(page.locator('[data-live-tab="feed"]')).toHaveAttribute('aria-selected', 'true');
      const feed = page.locator('[data-live-feed]');
      await expect(feed.locator('[data-feed-item="hole"]')).toHaveCount(3);
      await expect(feed.locator('[data-feed-item]').last()).toContainText('Round started');
      await expect(feed.getByText('You finished hole 2')).toBeVisible();
      await expect(feed.locator('[data-feed-item="hole"]', { hasText: 'finished hole 2' }).locator('[data-feed-chip]')).toHaveText('3 BIRDIE');

      // Following the partner moves the stage, the strip and the Scorecard tab.
      await theirs.click();
      await expect(theirs).toHaveAttribute('aria-pressed', 'true');
      await expect(stage.locator('[data-live-hole]')).toHaveAttribute('data-live-hole', '2');
      await expect(strip.locator('[data-current]')).toHaveAttribute('data-strip-hole', '2');
      const scorecard = await openStageTab(page, 'scorecard');
      await expect(scorecard.locator('[data-live-scorecard]')).toHaveAttribute('data-live-scorecard', bravo.id);
      await expect(scorecard.locator('[data-final-nine]')).toHaveCount(2);
      await expect(scorecard.locator('[data-final-cell="1"]')).toHaveAttribute('data-scored', '4');
      await expect(scorecard.locator('[data-final-cell="2"]')).toHaveAttribute('data-current', '');
      // Scores with no stat recorded: no stats row. The owner's card has putts.
      await expect(scorecard.locator('[data-final-stats]')).toHaveCount(0);
      await mine.click();
      await expect(scorecard.locator('[data-final-stat="putts"]')).toContainText('3');

      // Course: the name once, the round's line, the tee being played.
      const course = await openStageTab(page, 'course');
      await expect(course.locator('[data-live-course-name]')).toHaveText(`QA Stage Links ${stamp}`);
      await expect(course.locator('[data-live-course-line]')).toContainText('Outdoor');
      await expect(course.locator('[data-live-course-line]')).toContainText('18 holes · Par 73');
      await expect(course.locator('[data-live-tee="blue"]')).toHaveAttribute('data-in-play', '');

      // Map: the existing map view, with its own bar; Scorecard there is one tap back to scoring.
      await openLiveMap(page);
      await expect(page.locator('[data-live-bar]')).toBeVisible();
      await expect(stage).toBeHidden();
      await page.locator('[data-live-bar]').getByRole('tab', { name: 'Scorecard' }).click();
      await closeScorerIfOpen(page);

      // Continue scoring: the scoring card.
      await page.locator('[data-live-continue]').click();
      await expect(page.locator('[data-score-card]')).toBeVisible();
      await closeScorerIfOpen(page);

      // A large screen: the arrows move the followed player, and 1 to 6 send the cheers.
      if (!phone) {
        await page.locator('body').click({ position: { x: 5, y: 5 } });
        await page.keyboard.press('ArrowRight');
        await expect(theirs).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('ArrowLeft');
        await expect(mine).toHaveAttribute('aria-pressed', 'true');
        await page.keyboard.press('3');
        await expect(stage.locator('[data-cheer="flex"] [data-cheer-count]')).toHaveText('1');
        await expect(stage.locator('[data-cheer="flex"]')).toHaveAttribute('data-cheer-sent', '');
      }

      // The round options: Manage opens the full scorecard; Delete asks first; Finish asks, then the draft.
      let sheet = await openRoundOptions(page);
      if (!phone) {
        // …a small menu under the three dot key, not a sheet at the foot.
        const key = (await page.locator('[data-live-options]').boundingBox())!;
        const menu = (await sheet.boundingBox())!;
        expect(menu.y, 'the menu opens under its key').toBeGreaterThanOrEqual(key.y + key.height);
        expect(menu.y).toBeLessThan(key.y + key.height + 24);
        expect(Math.abs(menu.x + menu.width - (key.x + key.width))).toBeLessThanOrEqual(2);
        expect(menu.width).toBeLessThan(300);
      }
      await expect(sheet.locator('[data-round-finish]')).toBeVisible();
      await expect(sheet.locator('[data-round-delete]')).toBeVisible();
      await sheet.locator('[data-round-manage]').click();
      await expect(page.getByRole('tab', { name: /Full Scorecard/i })).toBeVisible();
      await page.getByRole('button', { name: /^close/i }).last().click();
      await expect(page.getByRole('tab', { name: /Full Scorecard/i })).toHaveCount(0);
      sheet = await openRoundOptions(page);
      await sheet.locator('[data-round-options-cancel]').click();
      await expect(sheet).toHaveCount(0);
      sheet = await openRoundOptions(page);
      await sheet.locator('[data-round-delete]').click();
      await expect(page.getByRole('button', { name: 'Delete Round', exact: true })).toBeVisible();
      await page.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(stage).toBeVisible();
      // Finish is a slide (Dec 10 2026): the slide is the confirmation, no dialog asks again.
      // A plain tap on the key does nothing; the info icon holds what the dialog said.
      sheet = await openRoundOptions(page);
      await sheet.locator('[data-round-finish]').click();
      await expect(page.getByText('Finish this round?')).toHaveCount(0);
      await expect(stage).toBeVisible();
      await sheet.getByRole('button', { name: 'About finishing the round' }).click();
      await expect(sheet.locator('[data-round-finish-info]')).toContainText('Nothing is posted until you slide to post');
      await expect(sheet.getByRole('button', { name: 'Slide to finish' })).toBeVisible();
      await sheet.locator('[data-round-finish]').press('Enter');
      await page.waitForURL(`**/athlete/drafts/${made.postId}`, { timeout: 30_000 });
    } finally {
      await cleanup('live-stage-owner', [
        () => groupPostId && api.delete(`/api/group-posts/${groupPostId}?mode=delete`),
        () => courseId && adminClient().from('golf_courses').delete().eq('id', courseId),
        () => api.dispose(),
      ]);
    }
  });
}

test('live stage, a partner and a spectator: what each sees; a cheer; the round finishing while it is watched @mobile', { tag: '@mobile' }, async ({ browser }) => {
  test.setTimeout(360_000);
  const alpha = loadQaUser('user.json');
  const bravo = loadQaUser('user-b.json');
  const apiA = await apiAs('state.json');
  const stamp = Date.now();
  let groupPostId = '';
  const partnerCtx = await browser.newContext({ storageState: 'e2e/.auth/state-b.json', viewport: { width: 390, height: 844 } });
  const fanCtx = await browser.newContext({ storageState: 'e2e/.auth/state-c.json', viewport: { width: 390, height: 844 } });
  try {
    // An unmapped, typed course: the stage is the gradient and the hole number.
    const made = await startRound(apiA, stamp, null, [bravo.id]);
    groupPostId = made.groupPostId;
    const card = await readScorecard(apiA, groupPostId);
    await scoreHoles(apiA, cardRowFor(card, alpha.id), [{ hole_number: 1, strokes: 4 }]);

    // A playing partner scores their own card: Continue scoring, and one row behind the options key.
    const partner = await partnerCtx.newPage();
    await partner.goto(`/live/${groupPostId}`);
    await closeScorerIfOpen(partner);
    await expect(liveStage(partner)).toHaveAttribute('data-live-mode', 'player');
    await expect(partner.locator('[data-live-continue]')).toBeVisible();
    await expect(partner.locator('[data-stage-hole]')).toHaveAttribute('data-stage-drawn', 'none');
    await expect(partner.locator('[data-stage-credit]')).toHaveCount(0);
    await expect(partner.locator('[data-live-map-key]')).toHaveCount(0);
    // The owner is followed at first, whoever is looking.
    await expect(partner.locator(`[data-live-player="${alpha.id}"]`)).toHaveAttribute('aria-pressed', 'true');
    const sheet = await openRoundOptions(partner);
    await expect(sheet.locator('[data-round-full-card]')).toBeVisible();
    await expect(sheet.locator('[data-round-finish], [data-round-manage], [data-round-delete]')).toHaveCount(0);
    await sheet.locator('[data-round-full-card]').click();
    await expect(partner.getByRole('tab', { name: /Full Scorecard/i })).toBeVisible();
    await partner.getByRole('button', { name: /^close/i }).last().click();
    await expect(partner.getByRole('tab', { name: /Full Scorecard/i })).toHaveCount(0);

    // A spectator: no options key, no foot; the rail is active.
    const fan = await fanCtx.newPage();
    await fan.goto(`/live/${groupPostId}`);
    const stage = liveStage(fan);
    await expect(stage).toBeVisible({ timeout: 25_000 });
    await expect(stage).toHaveAttribute('data-live-mode', 'viewer');
    await expect(fan.locator('[data-live-options]')).toHaveCount(0);
    await expect(fan.locator('[data-live-foot]')).toHaveCount(0);
    await expect(fan.locator('[data-score-card]')).toHaveCount(0);
    const fire = fan.locator('[data-cheer="fire"]');
    await expect(fan.locator('[data-cheer]')).toHaveCount(6);
    await expect(fire.locator('[data-cheer-count]')).toHaveText('0');
    await fire.click();
    await expect(fire.locator('[data-cheer-count]')).toHaveText('1');
    await expect(fire).toHaveAttribute('data-cheer-sent', '');
    await expect(fan.locator('[data-cheer-float]').first()).toBeAttached();
    // The same reaction again: every tap is a cheer.
    await fire.click();
    await expect(fire.locator('[data-cheer-count]')).toHaveText('2');
    await expect(fan.locator('[data-cheers-total]')).toHaveText('2 cheers');
    // The Feed says it at once, as one row: the viewer's own cheers read "You".
    const fanCheer = fan.locator('[data-live-feed] [data-feed-item="cheer"]');
    await expect(fanCheer).toHaveCount(1);
    await expect(fanCheer).toContainText('You cheered ×2');
    // Someone else's page names the sender (the app's masked name), never "You" and never a count of people.
    const seenByPartner = partner.locator('[data-live-feed] [data-feed-item="cheer"]');
    await expect(seenByPartner).toHaveCount(1, { timeout: 40_000 });
    await expect(seenByPartner).toContainText('cheered ×2');
    await expect(seenByPartner).not.toContainText('You');
    await expect(seenByPartner).not.toContainText(/people|person/);
    // The partner has not used that key: it is not lit on their rail, and it counts 2.
    await expect(partner.locator('[data-cheer="fire"]')).not.toHaveAttribute('data-cheer-sent', /.*/);
    await expect(partner.locator('[data-cheer="fire"] [data-cheer-count]')).toHaveText('2');

    // Watching: the two pages open on the round, each counted once.
    await expect(fan.locator('[data-live-watching]')).toHaveAttribute('data-live-watching', '2', { timeout: 40_000 });
    await expect(partner.locator('[data-live-watching]')).toHaveAttribute('data-live-watching', '2', { timeout: 40_000 });
    // A second tab of the same browser is the same watcher.
    const secondTab = await fanCtx.newPage();
    await secondTab.goto(`/live/${groupPostId}`);
    await expect(secondTab.locator('[data-live-watching]')).toHaveAttribute('data-live-watching', '2', { timeout: 40_000 });
    await secondTab.close();
    // Production is behind its launch gate: a signed-out visitor sees "coming soon", not a round.
    // So the signed-out part is proven where the gate is off.
    if (E2E_TARGET !== 'prod') {
      // A signed-out visitor to a public round is counted too.
      // An empty session: a new context would otherwise inherit the project's signed-in one.
      const anonCtx = await browser.newContext({ storageState: { cookies: [], origins: [] }, viewport: { width: 390, height: 844 } });
      const anon = await anonCtx.newPage();
      await anon.goto(`/live/${groupPostId}`);
      await expect(anon.locator('[data-live-stage]')).toBeVisible({ timeout: 25_000 });
      await expect(fan.locator('[data-live-watching]')).toHaveAttribute('data-live-watching', '3', { timeout: 40_000 });
      // …and a signed-out tap on a cheer goes to log in, with the way back.
      await anon.locator('[data-cheer="clap"]').click({ timeout: 20_000 });
      await anon.waitForURL(/\/\?next=/, { timeout: 20_000 });
      await anonCtx.close();
      // A closed browser leaves when its connection is seen to be gone (the service's own heartbeat).
      await expect(fan.locator('[data-live-watching]')).toHaveAttribute('data-live-watching', '2', { timeout: 120_000 });
    }

    // A new score reaches the open page: the scoreboard and the feed move without a reload.
    await scoreHoles(apiA, cardRowFor(card, alpha.id), [{ hole_number: 2, strokes: 6 }]);
    await expect(fan.locator(`[data-live-player="${alpha.id}"] [data-live-thru]`)).toHaveText('Thru 2', { timeout: 45_000 });
    await expect(fan.locator('[data-live-feed] [data-feed-item="hole"]')).toHaveCount(2);
    await expect(fan.locator('[data-live-hole]')).toHaveAttribute('data-live-hole', '3');

    // The owner finishes the round: FINAL, no pulse, the rail stays and takes no cheer, the post is one tap away.
    const end = await apiA.patch(`/api/group-posts/${groupPostId}`, { data: { status: 'completed' } });
    expect(end.ok(), await readErrorBody(end)).toBe(true);
    await expect(fan.locator('[data-live-status="final"]')).toBeVisible({ timeout: 45_000 });
    await expect(fan.locator('[data-live-status="live"]')).toHaveCount(0);
    await expect(fan.locator('[data-live-strip] [data-current]')).toHaveCount(0);
    // Dec 10 2026: the course is the headline, and the two actions are pinned at the foot.
    await expect(fan.getByText('This round is final')).toHaveCount(0);
    await expect(fan.locator('[data-live-hole]')).toHaveCount(0);
    await expect(fan.locator('[data-live-final-headline] [data-live-final-course]')).not.toBeEmpty();
    await expect(fan.locator('[data-live-foot][data-live-final]').getByRole('link', { name: 'View the post' })).toBeVisible();
    await expect(fan.locator('[data-live-final] [data-live-final-card]')).toHaveText('Scorecard');
    await expect(fan.locator(`[data-live-player="${alpha.id}"] [data-live-strokes]`)).not.toBeEmpty();
    await expect(fan.locator('[data-live-thru]')).toHaveCount(0);
    await expect(fan.locator('[data-cheer]')).toHaveCount(6);
    // The partner's page: Continue scoring and the options key are gone; the foot holds the final actions.
    await expect(partner.locator('[data-live-status="final"]')).toBeVisible({ timeout: 45_000 });
    await expect(partner.locator('[data-live-continue]')).toHaveCount(0);
    await expect(partner.locator('[data-live-foot] [data-live-final-card]')).toBeVisible();
    await expect(partner.locator('[data-live-options]')).toHaveCount(0);
  } finally {
    await partnerCtx.close();
    await fanCtx.close();
    await cleanup('live-stage-viewers', [
      () => groupPostId && apiA.delete(`/api/group-posts/${groupPostId}?mode=delete`),
      () => apiA.dispose(),
    ]);
  }
});
