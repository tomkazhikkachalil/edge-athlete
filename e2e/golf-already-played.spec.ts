import path from 'node:path';
import { test, expect, type Page, type Locator } from './helpers/test';
import { adminClient, apiAs, createQaUser, deleteQaUser, loadQaUser, readErrorBody, type QaUser } from './helpers/qa-user';
import { cleanup } from './helpers/cleanup';

// An ALREADY-PLAYED golf round, outdoor and indoor (Nov 27 2026). Tom: rounds
// already played follow the live round. Step 1's Already played key adds a
// date to the course step and a Scores step after Players. Outdoor (Nov 28
// 2026, Tom's played-round spec): the round is entered on the step itself, as
// a scorecard or hole by hole. Indoor (Dec 2 2026): the same step, with putts
// that follow the round's putting rule. The last step is the final preview (Nov 30 2026):
// the round plate, each player's card, media and caption, and a slide that
// saves the round finished AND posts it, landing on the feed. A round that
// is saved but cannot be posted stays a draft and opens on its page. A
// finished round without scores can never be left behind: the Scores step
// and the slide wait for one hole, and a round whose scores could not be
// saved is removed.

const FLOW = '[data-step-flow="golf-round"]';
const CARD = '[data-score-card]';

const header = (flow: Locator) => flow.locator('[data-step-header]');
async function next(flow: Locator, reached: RegExp) {
  await flow.locator('[data-step-next]').click();
  await expect(header(flow)).toHaveText(reached);
}

/** YYYY-MM-DD, `days` before today, in the browser's own day. */
function daysAgo(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() - days);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** "Nov 28" from YYYY-MM-DD, as the plate's date tile reads. */
function shortDate(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${d}`;
}

/** Golf's flow, Already played pressed; indoor when asked. */
async function openPlayed(page: Page, indoor: boolean): Promise<Locator> {
  await page.goto('/feed?create=1&sport=golf');
  const flow = page.locator(FLOW);
  await expect(flow).toBeVisible({ timeout: 20_000 });
  // The defaults never change: Live and Outdoor.
  await expect(flow.getByRole('button', { name: 'Live', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(flow.getByRole('button', { name: 'Outdoor' })).toHaveAttribute('aria-pressed', 'true');
  await flow.getByRole('button', { name: 'Already played', exact: true }).click();
  if (indoor) await flow.getByRole('button', { name: 'Indoor' }).click();
  return flow;
}

/** Post from the final preview through the slide key's keyboard path. */
async function slideToPost(flow: Locator) {
  const key = flow.locator('[data-slide-key]');
  await expect(key).toHaveAttribute('aria-label', 'Slide to post');
  await key.focus();
  await key.press('Enter');
}

/** A typed course, added by hand, on the course step. */
async function nameCourse(page: Page, course: string) {
  await page.getByPlaceholder(/search courses/i).fill(course);
  await page.locator('[data-course-add-manually]').click();
  await expect(page.locator('[data-course-chosen]')).toContainText(course);
}

async function roundOf(course: string, creatorId: string) {
  const { data } = await adminClient()
    .from('group_posts')
    .select('id, status, date, post_id')
    .eq('creator_id', creatorId)
    .eq('title', `Golf at ${course}`)
    .maybeSingle();
  return data as { id: string; status: string; date: string; post_id: string | null } | null;
}

async function holesOf(groupPostId: string, profileId: string) {
  const admin = adminClient();
  const { data: participant } = await admin.from('group_post_participants').select('id').eq('group_post_id', groupPostId).eq('profile_id', profileId).single();
  const { data: card } = await admin.from('golf_participant_scores').select('id').eq('participant_id', participant!.id).maybeSingle();
  if (!card) return [];
  const { data: holes } = await admin.from('golf_hole_scores').select('hole_number, strokes, putts, penalties, penalty_strokes').eq('golf_participant_id', card.id).order('hole_number');
  return holes ?? [];
}

// Both on a large screen and on the phone projects (a title ending @mobile).
for (const tag of ['', ' @mobile']) {
  test(`already played, outdoor: the date, the Scores step (scorecard and hole by hole on one set of holes), the final preview, the slide posts it${tag}`, async ({ page }) => {
    test.setTimeout(150_000);
    const me = loadQaUser('user.json');
    const api = await apiAs('state.json');
    const admin = adminClient();
    const course = `QA Played Links ${Date.now()}`;
    const played = daysAgo(6);
    let groupPostId = '';
    try {
      const flow = await openPlayed(page, false);
      await expect(header(flow)).toHaveText(/Step 1 of 7 · Round type/);

      // The course step carries the date: today by default, never after today.
      await next(flow, /Step 2 of 7 · Course/);
      const date = page.locator('#golf-round-date');
      await expect(date).toHaveValue(daysAgo(0));
      await expect(date).toHaveAttribute('max', daysAgo(0));
      await date.fill(played);
      await nameCourse(page, course);
      await date.fill('');
      await expect(flow.locator('[data-step-next]')).toBeDisabled();
      await expect(flow.locator('[data-step-refusal]')).toHaveText('Pick the date you played');
      await date.fill(played);

      await next(flow, /Step 3 of 7 · Game format/);
      await next(flow, /Step 4 of 7 · Conditions/);
      // A finished round takes no forecast: the person says what it was like.
      await expect(flow.getByRole('button', { name: /forecast/i })).toHaveCount(0);
      await next(flow, /Step 5 of 7 · Players/);
      await expect(flow.locator('[data-round-players-heading]')).toHaveText('Round participants');
      await next(flow, /Step 6 of 7 · Scores/);

      // The Scores step: the round is entered ON the step, Scorecard first.
      // Nothing entered: Next is dimmed and says nothing.
      const step = flow.locator('[data-round-step="scores"]');
      await expect(step).toHaveAttribute('data-played-mode', 'card');
      await expect(flow.locator('[data-round-score-row]')).toHaveCount(0);
      await expect(flow.locator('[data-step-skip]')).toHaveCount(0);
      await expect(flow.locator('[data-step-next]')).toBeDisabled();
      await expect(flow.locator('[data-step-refusal]')).toHaveCount(0);
      await expect(step.locator(`[data-played-player="${me.id}"]`)).toContainText('You');
      await expect(step.locator('[data-played-total]')).toHaveText('');
      // Media is asked for once, on the final preview: no media row here (R6).
      await expect(step.locator('[data-round-media]')).toHaveCount(0);
      await expect(step.locator('input[type="file"]')).toHaveCount(0);
      const editor = step.locator('[data-played-editor]');
      await expect(editor).toHaveAttribute('data-played-editor', '1');

      // Hole 1, a bogey: the cell wears the square. Three putts move on to hole 2.
      await expect(editor.locator('[data-played-score-key]')).toHaveCount(6);
      await editor.locator('[data-played-score-key="5"]').click();
      await expect(step.locator('[data-played-cell="1"]')).toHaveAttribute('data-scored', '5');
      await expect(step.locator('[data-played-cell="1"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'square');
      await expect(flow.locator('[data-step-next]')).toBeEnabled();
      await editor.locator('[data-played-putt-key="3"]').click();
      await expect(editor).toHaveAttribute('data-played-editor', '2');
      await expect(step.locator('[data-played-putts="1"]')).toHaveText('3');

      // Hole 2: a par, the fairway, one drop from the counter, two putts.
      await editor.locator('[data-played-score-key="4"]').click();
      await editor.locator('[data-played-lamp="fir"]').click();
      await expect(editor.locator('[data-played-lamp="fir"]')).toHaveAttribute('aria-pressed', 'true');
      await editor.locator('[data-played-drops-plus]').click();
      await expect(editor.locator('[data-played-drops-count]')).toHaveText('1');
      await expect(step.locator('[data-played-cell="2"] [data-played-drop-dot]')).toHaveCount(1);
      await editor.locator('[data-played-putt-key="2"]').click();
      await expect(editor).toHaveAttribute('data-played-editor', '3');
      await expect(step.locator('[data-played-total]')).toHaveText('9');
      await expect(step.locator('[data-played-to-par]')).toHaveText('+1');

      // Hole by hole: the same holes, on the live card's own controls.
      await step.getByRole('button', { name: 'Hole by hole', exact: true }).click();
      await expect(step).toHaveAttribute('data-played-mode', 'hole');
      const hbh = step.locator('[data-played-hole]');
      await expect(hbh).toHaveAttribute('data-played-hole', '3');
      await expect(hbh.locator('[data-dial-number]')).toHaveText('4');
      await expect(hbh.locator('[data-putts-capsule] [data-putts-number]')).toHaveText('2');
      await expect(hbh.locator('[data-scorer-next]')).toContainText('Hole 4');
      // Previous records nothing: hole 3 was only looked at.
      await hbh.locator('[data-scorer-previous]').click();
      await expect(hbh).toHaveAttribute('data-played-hole', '2');
      await expect(hbh.locator('[data-stat-lamp="fir"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(hbh.locator('[data-played-drops-badge]')).toHaveText('1');
      // A typed drop joins the counter's one, in place of the navigation row.
      await hbh.locator('[data-played-drops-key]').click();
      await expect(hbh.locator('[data-scorer-footer]')).toHaveCount(0);
      await hbh.locator('[data-penalty-type]').selectOption('water');
      await hbh.locator('[data-penalty-add]').click();
      await expect(hbh.locator('[data-scorer-footer]')).toBeVisible();
      await expect(hbh.locator('[data-penalty-row]')).toHaveCount(2);
      await expect(hbh.locator('[data-dial-number]')).toHaveText('4'); // a drop never changes the strokes
      // The hole keys (a phone; a large screen jumps from the card): hole 1's
      // bogey in its square, hole 2's par bare, hole 3 not played. An edited
      // score updates its key at once.
      if ((page.viewportSize()?.width ?? 0) < 900) {
        await expect(hbh.locator('[data-hole-key="1"] [data-hole-key-score]')).toHaveText('5');
        await expect(hbh.locator('[data-hole-key="1"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'square');
        await expect(hbh.locator('[data-hole-key="2"]')).toHaveAttribute('aria-label', 'Hole 2, score 4');
        await expect(hbh.locator('[data-hole-key="3"]')).toHaveAttribute('aria-label', 'Hole 3');
        await hbh.locator('[data-strokes-minus]').click();
        await expect(hbh.locator('[data-hole-key="2"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'circle');
        await hbh.locator('[data-strokes-plus]').click();
        await expect(hbh.locator('[data-hole-key="2"] [data-score-mark]')).toHaveCount(0);
      }

      // Back on the Scorecard: hole 2 has both drops; hole 3 is still empty.
      await step.getByRole('button', { name: 'Scorecard', exact: true }).click();
      await expect(editor).toHaveAttribute('data-played-editor', '2');
      await expect(editor.locator('[data-played-drops-count]')).toHaveText('2');
      await expect(step.locator('[data-played-cell="3"]')).not.toHaveAttribute('data-scored', /./);
      await expect(step.locator('[data-played-stat="drops"]')).toHaveText('2');
      await expect(step.locator('[data-played-stat="putts"]')).toHaveText('5');
      await expect(step.locator('[data-played-stat="fir"]')).toHaveText('1/18');

      // Hole 9: its putts move on to hole 10, on the back nine.
      await step.locator('[data-played-cell="9"]').click();
      await editor.locator('[data-played-score-key="4"]').click();
      await editor.locator('[data-played-putt-key="2"]').click();
      await expect(editor).toHaveAttribute('data-played-editor', '10');
      await expect(step.locator('[data-played-cell="10"]')).toBeVisible();
      await expect(step.locator('[data-played-total]')).toHaveText('13');

      // The final preview: the round plate, the player's card, media, caption, the slide.
      await next(flow, /Step 7 of 7 · Create/);
      const preview = flow.locator('[data-final-round]');
      await expect(flow.locator('[data-round-summary]')).toHaveCount(0);
      await expect(flow.locator('[data-round-lamp]')).toHaveCount(0);
      await expect(preview.getByText('Your round')).toHaveCount(0);
      const plate = preview.locator('[data-final-plate]');
      await expect(plate.locator('[data-final-course]')).toHaveText(course);
      await expect(plate.locator('[data-final-badge]')).toHaveAttribute('data-final-badge', 'initials');
      await expect(plate.locator('[data-final-round-kind]')).toHaveText('Outdoor · Stroke Play');
      // Only front-nine holes were entered: the round is a nine, par 36 on a typed course.
      await expect(plate.locator('[data-final-par]')).toHaveText('Par 36');
      await expect(plate.locator('[data-final-date]')).toHaveText(shortDate(played));
      // No tee was picked: the date stands alone. Nothing recorded: no conditions row.
      await expect(plate.locator('[data-final-tile]')).toHaveCount(1);
      await expect(plate.locator('[data-final-conditions]')).toHaveCount(0);
      await expect(plate.locator('[data-final-cover]')).toHaveCount(0);

      // The date is changed on the plate, never to a day after today.
      const plateDate = plate.locator('[data-final-date-input]');
      await expect(plateDate).toHaveAttribute('max', daysAgo(0));
      await plateDate.fill(daysAgo(4));
      await expect(plate.locator('[data-final-date]')).toHaveText(shortDate(daysAgo(4)));
      await plateDate.fill(played);
      await expect(plate.locator('[data-final-date]')).toHaveText(shortDate(played));

      // Edit goes back to the round's details; the way forward returns here with everything kept.
      await plate.locator('[data-final-edit]').click();
      await expect(header(flow)).toHaveText(/Step 2 of 7 · Course/);
      await expect(page.locator('#golf-round-date')).toHaveValue(played);
      for (const reached of [/Step 3 of 7/, /Step 4 of 7/, /Step 5 of 7/, /Step 6 of 7/, /Step 7 of 7 · Create/]) await next(flow, reached);

      // One player: the card is open, with no chevron. Three of nine holes: "Thru 3".
      const mine = preview.locator(`[data-final-player="${me.id}"]`);
      await expect(preview.locator('[data-final-player]')).toHaveCount(1);
      await expect(mine).toHaveAttribute('data-final-open', '');
      await expect(mine.locator('button[data-final-player-line]')).toHaveCount(0);
      await expect(mine.locator('[data-final-thru]')).toHaveText('Thru 3');
      await expect(mine.locator('[data-final-to-par]')).toHaveText('+1');
      await expect(mine.locator('[data-final-strokes]')).toHaveText('13');
      await expect(mine.locator('[data-final-nine]')).toHaveCount(1);
      await expect(mine.locator('[data-final-nine]')).toHaveAttribute('data-final-nine', 'out');
      await expect(mine.locator('[data-final-cell="1"]')).toHaveAttribute('data-scored', '5');
      await expect(mine.locator('[data-final-cell="1"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'square');
      await expect(mine.locator('[data-final-cell="2"] [data-score-mark]')).toHaveCount(0);
      await expect(mine.locator('[data-final-cell="3"]')).not.toHaveAttribute('data-scored', /./);
      await expect(mine.locator('[data-final-nine-total="out"]')).toHaveText('13');
      // Stats over the holes PLAYED: three holes, each with a fairway on this card.
      await expect(mine.locator('[data-final-stat="putts"]')).toContainText('7');
      await expect(mine.locator('[data-final-stat="fir"]')).toContainText('1/3');
      await expect(mine.locator('[data-final-stat="gir"]')).toContainText('0/3');
      await expect(mine.locator('[data-final-stat="drops"]')).toContainText('2');

      // Media is added here: the first item opens the cover on the plate.
      const slide = flow.locator('[data-slide-key]');
      await expect(slide).toHaveAttribute('aria-label', 'Slide to post');
      await expect(flow.locator('[data-slide-label]')).toHaveText('Slide to post');
      await preview.locator('input[type="file"][accept="image/*"]').setInputFiles(path.join(__dirname, 'fixtures', 'photo.png'));
      const thumbs = preview.locator('[data-compose-thumbs] > li');
      await expect(thumbs).toHaveCount(1, { timeout: 10_000 });
      await expect(page.getByRole('heading', { name: 'Edit media' })).toHaveCount(0);
      const cover = plate.locator('[data-final-cover]');
      await expect(cover).toHaveAttribute('data-final-cover-count', '1');
      await expect(cover.locator('[data-final-cover-tag]')).toHaveCSS('opacity', '1');
      await expect(cover.locator('[data-final-cover-counter]')).toHaveCount(0);
      await expect(thumbs.first().locator('[data-compose-cover]')).toHaveText('COVER');
      await preview.locator('input[type="file"][accept="video/*"]').setInputFiles(path.join(__dirname, 'fixtures', 'clip-h264.mp4'));
      await expect(thumbs).toHaveCount(2, { timeout: 10_000 });
      await expect(cover.locator('[data-final-cover-counter]')).toHaveText('1/2');
      await expect(cover.locator('[data-final-cover-item]')).toHaveCount(2);
      for (let i = 0; i < 2; i += 1) await expect(thumbs.nth(i)).toHaveAttribute('data-media-upload', 'stored', { timeout: 90_000 });
      // The second item comes into view: the count follows and the COVER tag fades.
      await cover.locator('[data-final-cover-item]').nth(1).scrollIntoViewIfNeeded();
      await expect(cover.locator('[data-final-cover-counter]')).toHaveText('2/2');
      await expect(cover.locator('[data-final-cover-tag]')).toHaveCSS('opacity', '0');
      // The video goes again; the photo stays the cover.
      await thumbs.nth(1).getByRole('button', { name: 'Remove media' }).click();
      await expect(thumbs).toHaveCount(1);
      await expect(cover).toHaveAttribute('data-final-cover-count', '1');
      await preview.locator('[data-compose-caption] textarea').fill('Front nine before the rain');

      // The slide posts it: the round is saved finished and its post goes out.
      await slideToPost(flow);
      await page.waitForURL(/\/feed\?post=/, { timeout: 60_000 });

      const round = await roundOf(course, me.id);
      expect(round).not.toBeNull();
      groupPostId = round!.id;
      expect(round).toMatchObject({ status: 'completed', date: played });
      expect(page.url()).toContain(`post=${round!.post_id}`);
      expect(await holesOf(groupPostId, me.id)).toEqual([
        { hole_number: 1, strokes: 5, putts: 3, penalties: null, penalty_strokes: null },
        { hole_number: 2, strokes: 4, putts: 2, penalties: ['drop', 'water'], penalty_strokes: null },
        { hole_number: 9, strokes: 4, putts: 2, penalties: null, penalty_strokes: null },
      ]);
      // The round's record for the profile, the handicap and the stats: dated as
      // played, a nine because only front-nine holes were entered.
      await expect.poll(async () => {
        const { data } = await admin.from('golf_rounds').select('date, holes, gross_score, round_type').eq('group_post_id', groupPostId).eq('profile_id', me.id).maybeSingle();
        return data;
      }, { timeout: 15_000 }).toMatchObject({ date: played, holes: 9, gross_score: 13, round_type: 'outdoor' });
      const { data: posted } = await admin.from('posts').select('status, caption').eq('id', round!.post_id!).single();
      expect(posted).toMatchObject({ status: 'published', caption: 'Front nine before the rain' });
      // The photo is on the round and on its post; the removed video is on neither.
      const { data: roundMedia } = await admin.from('group_post_media').select('media_type').eq('group_post_id', groupPostId);
      expect(roundMedia).toEqual([{ media_type: 'image' }]);
      await expect.poll(async () => {
        const { data } = await admin.from('post_media').select('media_type').eq('post_id', round!.post_id!);
        return data;
      }, { timeout: 15_000 }).toEqual([{ media_type: 'image' }]);
    } finally {
      await cleanup('golf-already-played-outdoor', [
        async () => { if (!groupPostId) groupPostId = (await roundOf(course, me.id))?.id ?? ''; },
        () => groupPostId && api.delete(`/api/group-posts/${groupPostId}?mode=delete`),
        () => groupPostId && admin.from('golf_rounds').delete().eq('group_post_id', groupPostId),
        () => groupPostId && admin.from('group_posts').delete().eq('id', groupPostId),
        () => api.dispose(),
      ]);
    }
  });
}

// Dec 2 2026 (Tom): the putts adapt to the rule the indoor round was played
// under. Gimme: a hole starts at 1 putt when its score is entered, and the
// golfer's own number stands after that, 0 included.
for (const tag of ['', ' @mobile']) {
  test(`already played, indoor on Gimme: a hole starts at 1 putt, in both modes, and the golfer's number stands${tag}`, async ({ page }) => {
    test.setTimeout(180_000);
    const me = loadQaUser('user.json');
    const admin = adminClient();
    const course = `QA Played Gimme ${Date.now()}`;
    let groupPostId = '';
    try {
      const flow = await openPlayed(page, true);
      await expect(flow.locator('[data-indoor-handicap-note]')).toBeVisible();
      await next(flow, /Step 2 of 6 · Course/);
      await nameCourse(page, course);
      await page.locator('[data-tee-row="white"]').click();
      await page.locator('[data-putting-rule]').getByRole('button', { name: 'Gimme', exact: true }).click();
      await expect(page.locator('[data-putting-rule="gimme"]')).toBeVisible();
      await next(flow, /Step 3 of 6 · Game format/);
      await next(flow, /Step 4 of 6 · Players/);
      await next(flow, /Step 5 of 6 · Scores/);

      const step = flow.locator('[data-round-step="scores"]');
      await expect(step.locator('[data-played-rule="gimme"]')).toContainText('Gimme');
      await expect(step.locator('[data-played-rule-line]')).toHaveText('A ball that stops inside 6 ft is holed for 1 putt. Each hole starts at 1 putt.');
      const editor = step.locator('[data-played-editor]');
      // Nothing is lit before the score; the score lights 1 and stays on the hole.
      await expect(editor.locator('[data-played-putt-key][aria-pressed="true"]')).toHaveCount(0);
      await editor.locator('[data-played-score-key="4"]').click();
      await expect(editor.locator('[data-played-putt-key="1"]')).toHaveAttribute('aria-pressed', 'true');
      await expect(step.locator('[data-played-putts="1"]')).toHaveText('1');
      await expect(editor).toHaveAttribute('data-played-editor', '1');
      // Changed by hand: 2 putts, and the card moves on.
      await editor.locator('[data-played-putt-key="2"]').click();
      await expect(editor).toHaveAttribute('data-played-editor', '2');
      await expect(step.locator('[data-played-putts="1"]')).toHaveText('2');
      // Hole 2: holed from off the green. 0 stands, and a changed score keeps it.
      await editor.locator('[data-played-score-key="3"]').click();
      await editor.locator('[data-played-putt-key="0"]').click();
      await expect(editor).toHaveAttribute('data-played-editor', '3');
      await step.locator('[data-played-cell="2"]').click();
      await editor.locator('[data-played-score-key="4"]').click();
      await expect(step.locator('[data-played-putts="2"]')).toHaveText('0');
      // Hole 3, hole by hole: an unscored hole shows 1 putt here, not 2.
      await step.locator('[data-played-cell="3"]').click();
      await step.getByRole('button', { name: 'Hole by hole', exact: true }).click();
      const hbh = step.locator('[data-played-hole]');
      await expect(hbh).toHaveAttribute('data-played-hole', '3');
      await expect(hbh.locator('[data-putts-fixed]')).toHaveCount(0);
      await expect(hbh.locator('[data-putts-capsule] [data-putts-number]')).toHaveText('1');
      await hbh.locator('[data-scorer-next]').click(); // par, 1 putt
      await expect(hbh).toHaveAttribute('data-played-hole', '4');
      await step.getByRole('button', { name: 'Scorecard', exact: true }).click();
      await expect(step.locator('[data-played-putts="3"]')).toHaveText('1');
      await expect(step.locator('[data-played-stat="putts"]')).toHaveText('3');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

      await next(flow, /Step 6 of 6 · Create/);
      await expect(flow.locator('[data-final-putting]')).toHaveText('Gimme inside 6 ft');
      await slideToPost(flow);
      await page.waitForURL(/\/feed\?post=/, { timeout: 60_000 });

      const round = await roundOf(course, me.id);
      expect(round).not.toBeNull();
      groupPostId = round!.id;
      const { data: setup } = await admin.from('golf_scorecard_data').select('round_type, putting_rule, gimme_feet').eq('group_post_id', groupPostId).single();
      expect(setup).toEqual({ round_type: 'indoor', putting_rule: 'gimme', gimme_feet: 6 });
      const mine = await holesOf(groupPostId, me.id);
      expect(mine.map(h => [h.hole_number, h.strokes, h.putts])).toEqual([[1, 4, 2], [2, 4, 0], [3, 4, 1]]);
    } finally {
      await cleanup('golf-already-played-gimme', [
        async () => { if (!groupPostId) groupPostId = (await roundOf(course, me.id))?.id ?? ''; },
        () => groupPostId && admin.from('golf_rounds').delete().eq('group_post_id', groupPostId),
        () => groupPostId && admin.from('group_posts').delete().eq('id', groupPostId),
      ]);
    }
  });
}

// Both on a large screen and on the phone projects (a title ending @mobile).
for (const tag of ['', ' @mobile']) {
  test(`already played, indoor on Auto 2: the step fixes the putts in both modes; a partner is scored from a tab; a penalty keeps its strokes${tag}`, async ({ page }) => {
    test.setTimeout(180_000);
    const me = loadQaUser('user.json');
    const api = await apiAs('state.json');
    const admin = adminClient();
    const stamp = Date.now();
    const course = `QA Played Bay ${stamp}`;
    const partnerName = `Robin Sim${stamp}`;
    let partner: QaUser | null = null;
    let earlier = '';
    let groupPostId = '';
    // The seeded earlier round is open: the feed offers to resume it. Say no.
    await page.addLocatorHandler(page.getByRole('heading', { name: 'Pick up where you left off?' }), async () => {
      await page.getByRole('button', { name: 'Not now' }).click();
    });
    try {
      // A partner the Players step offers on its quick add row.
      partner = await createQaUser({ displayName: partnerName, firstName: 'Robin', lastName: `Sim${stamp}` });
      expect((await admin.from('profiles').update({ visibility: 'public' }).eq('id', partner.id)).error).toBeNull();
      const before = await api.post('/api/group-posts', {
        data: { type: 'golf_round', title: `QA Earlier Bay ${stamp}`, date: new Date().toISOString().split('T')[0], participant_ids: [partner.id] },
      });
      expect(before.ok(), await readErrorBody(before)).toBe(true);
      earlier = ((await before.json()) as { group_post?: { id?: string } }).group_post?.id ?? '';

      const flow = await openPlayed(page, true);
      await expect(header(flow)).toHaveText(/Step 1 of 6 · Round type/);
      await next(flow, /Step 2 of 6 · Course/);
      await expect(page.locator('#golf-round-date')).toHaveValue(daysAgo(0));
      await nameCourse(page, course);
      await page.locator('[data-tee-row="white"]').click();
      await page.locator('[data-putting-rule]').getByRole('button', { name: 'Auto 2', exact: true }).click();
      await expect(page.locator('[data-putting-rule="auto_2"]')).toBeVisible();
      await next(flow, /Step 3 of 6 · Game format/);
      await next(flow, /Step 4 of 6 · Players/);
      const quick = flow.locator(`[data-round-quick-add-person="${partner.id}"]`);
      await expect(quick).toBeVisible({ timeout: 15_000 });
      await quick.click();
      await expect(flow.locator(`[data-round-partner="${partner.id}"]`)).toBeVisible();
      await next(flow, /Step 5 of 6 · Scores/);

      // Dec 2 2026: an indoor round is entered ON the step, like an outdoor
      // one: the scorecard opens first, two tabs, and the rule in words.
      const step = flow.locator('[data-round-step="scores"]');
      await expect(step).toHaveAttribute('data-played-mode', 'card');
      await expect(flow.locator('[data-round-score-row]')).toHaveCount(0);
      await expect(page.locator(CARD)).toHaveCount(0);
      await expect(step.locator('[data-played-rule="auto_2"]')).toContainText('Auto 2');
      await expect(step.locator('[data-played-rule-line]')).toHaveText('Any ball on the green is holed for 2 putts.');
      const tabs = step.locator('[data-scorer-players] [data-scorer-player]');
      await expect(tabs).toHaveCount(2);

      // Quick entry: no putts tray. The rule's plate, never above the strokes.
      const editor = step.locator('[data-played-editor]');
      await expect(editor).toHaveAttribute('data-played-editor', '1');
      await expect(editor.locator('[data-played-putt-key]')).toHaveCount(0);
      const plate = editor.locator('[data-played-putts-fixed]');
      await expect(plate.locator('[data-played-putts-number]')).toHaveText('2');
      await expect(plate.locator('[data-played-putts-rule]')).toHaveText('Auto 2');
      await expect(plate.locator('[data-played-next-hole]')).toBeDisabled(); // no score yet
      for (let i = 0; i < 4; i++) await editor.locator('[data-played-score-minus]').click(); // par 4 … a hole in one
      await expect(step.locator('[data-played-cell="1"]')).toHaveAttribute('data-scored', '1');
      await expect(plate.locator('[data-played-putts-number]')).toHaveText('1');
      await expect(step.locator('[data-played-putts="1"]')).toHaveText('1');
      await editor.locator('[data-played-score-key="6"]').click();
      await expect(step.locator('[data-played-cell="1"]')).toHaveAttribute('data-scored', '6');
      await expect(plate.locator('[data-played-putts-number]')).toHaveText('2');
      await expect(step.locator('[data-played-putts="1"]')).toHaveText('2');
      await expect(editor).toHaveAttribute('data-played-editor', '1'); // a score alone never moves on

      // Full entry: the live card's read-only plate where its capsule was.
      await step.getByRole('button', { name: 'Hole by hole', exact: true }).click();
      const hbh = step.locator('[data-played-hole]');
      await expect(hbh).toHaveAttribute('data-played-hole', '1');
      await expect(hbh.locator('[data-putts-capsule]')).toHaveCount(0);
      const fixed = hbh.locator('[data-putts-fixed]');
      await expect(fixed.locator('[data-putts-number]')).toHaveText('2');
      await expect(fixed.locator('[data-putts-rule]')).toHaveText('Auto 2');
      await expect(hbh.locator('[data-dial-number]')).toHaveText('6');
      // A penalty on the hole: the strokes stay the golfer's.
      await hbh.locator('[data-played-drops-key]').click();
      await hbh.locator('[data-penalty-type]').selectOption('water');
      await hbh.locator('[data-penalty-add]').click();
      await expect(hbh.locator('[data-penalty-row]')).toHaveCount(1);
      await expect(hbh.locator('[data-dial-number]')).toHaveText('6');
      await step.getByRole('button', { name: 'Scorecard', exact: true }).click();

      // The partner, from a tab: a par, then the plate's Next hole key.
      await tabs.nth(1).click();
      await expect(step.locator(`[data-played-player="${partner.id}"]`)).toBeVisible();
      await expect(step.locator('[data-played-cell="1"]')).not.toHaveAttribute('data-scored', /./);
      await editor.locator('[data-played-score-key="4"]').click();
      await expect(step.locator('[data-played-putts="1"]')).toHaveText('2');
      await plate.locator('[data-played-next-hole]').click();
      await expect(editor).toHaveAttribute('data-played-editor', '2');
      await expect(step.locator('[data-played-total]')).toHaveText('4');
      await tabs.nth(0).click();
      await expect(step.locator('[data-played-total]')).toHaveText('6');
      await expect(step.locator('[data-played-to-par]')).toHaveText('+2');

      // The final preview of an indoor round: the putting rule where the weather would be.
      await next(flow, /Step 6 of 6 · Create/);
      const preview = flow.locator('[data-final-round]');
      await expect(preview.locator('[data-final-round-kind]')).toHaveText('Indoor · Stroke Play');
      await expect(preview.locator('[data-final-putting]')).toHaveText('Auto 2 putt');
      await expect(preview.locator('[data-final-conditions]')).toHaveCount(0);
      await expect(preview.locator('[data-final-tile="tee"]')).toContainText('White');
      await expect(preview.locator('[data-final-tile]')).toHaveCount(4);
      // Two players, in the order added: mine is open, one card at a time.
      const lines = preview.locator('[data-final-player]');
      await expect(lines).toHaveCount(2);
      const mineLine = preview.locator(`[data-final-player="${me.id}"]`);
      const theirLine = preview.locator(`[data-final-player="${partner.id}"]`);
      await expect(lines.first()).toHaveAttribute('data-final-player', me.id);
      await expect(mineLine).toHaveAttribute('data-final-open', '');
      await expect(theirLine).not.toHaveAttribute('data-final-open', /.*/);
      await expect(mineLine.locator('[data-final-to-par]')).toHaveText('+2');
      await expect(mineLine.locator('[data-final-strokes]')).toHaveText('6');
      await expect(mineLine.locator('[data-final-thru]')).toHaveText('Thru 1');
      // Auto 2: the putts are the rule's. The penalty is a drop.
      await expect(mineLine.locator('[data-final-stat="putts"]')).toContainText('2');
      await expect(mineLine.locator('[data-final-stat="drops"]')).toContainText('1');
      await expect(theirLine.locator('[data-final-to-par]')).toHaveText('E');
      await theirLine.locator('button[data-final-player-line]').click();
      await expect(theirLine).toHaveAttribute('data-final-open', '');
      await expect(mineLine).not.toHaveAttribute('data-final-open', /.*/);
      await expect(theirLine.locator('button[data-final-player-line]')).toHaveAttribute('aria-expanded', 'true');
      await expect(theirLine.locator('[data-final-cell="1"]')).toHaveAttribute('data-scored', '4');
      await expect(theirLine.locator('[data-final-cell="1"]')).toBeVisible();
      // A tap on the open line closes it.
      await theirLine.locator('button[data-final-player-line]').click();
      await expect(theirLine).not.toHaveAttribute('data-final-open', /.*/);
      await slideToPost(flow);
      await page.waitForURL(/\/feed\?post=/, { timeout: 60_000 });

      const round = await roundOf(course, me.id);
      expect(round).not.toBeNull();
      groupPostId = round!.id;
      expect(round!.status).toBe('completed');
      const { data: setup } = await admin.from('golf_scorecard_data').select('round_type, putting_rule, gimme_feet, tee_color').eq('group_post_id', groupPostId).single();
      expect(setup).toEqual({ round_type: 'indoor', putting_rule: 'auto_2', gimme_feet: null, tee_color: 'white' });
      const mine = await holesOf(groupPostId, me.id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ hole_number: 1, strokes: 6, putts: 2 });
      expect(mine[0].penalties).toHaveLength(1);
      expect(await holesOf(groupPostId, partner.id)).toEqual([{ hole_number: 1, strokes: 4, putts: 2, penalties: null, penalty_strokes: null }]);
      // Both players have the round on record.
      await expect.poll(async () => {
        const { data } = await admin.from('golf_rounds').select('profile_id').eq('group_post_id', groupPostId);
        return (data ?? []).map(r => r.profile_id).sort();
      }, { timeout: 15_000 }).toEqual([me.id, partner.id].sort());
    } finally {
      await cleanup('golf-already-played-indoor', [
        async () => { if (!groupPostId) groupPostId = (await roundOf(course, me.id))?.id ?? ''; },
        ...[() => groupPostId, () => earlier].map(id => () => id() && api.delete(`/api/group-posts/${id()}?mode=delete`)),
        () => groupPostId && admin.from('golf_rounds').delete().eq('group_post_id', groupPostId),
        () => groupPostId && admin.from('group_posts').delete().eq('id', groupPostId),
        () => earlier && admin.from('group_posts').delete().eq('id', earlier),
        () => partner && deleteQaUser(partner.id),
        () => api.dispose(),
      ]);
    }
  });
}

// Both on a large screen and on the phone projects (a title ending @mobile).
for (const tag of ['', ' @mobile']) {
  test(`already played, outdoor with a partner: the player tabs, each card its own; the keyboard on a large screen${tag}`, async ({ page }) => {
    test.setTimeout(180_000);
    const me = loadQaUser('user.json');
    const api = await apiAs('state.json');
    const admin = adminClient();
    const stamp = Date.now();
    const course = `QA Played Pair ${stamp}`;
    const partnerName = `Robin Pair${stamp}`;
    let partner: QaUser | null = null;
    let earlier = '';
    let groupPostId = '';
    await page.addLocatorHandler(page.getByRole('heading', { name: 'Pick up where you left off?' }), async () => {
      await page.getByRole('button', { name: 'Not now' }).click();
    });
    try {
      partner = await createQaUser({ displayName: partnerName, firstName: 'Robin', lastName: `Pair${stamp}` });
      expect((await admin.from('profiles').update({ visibility: 'public' }).eq('id', partner.id)).error).toBeNull();
      const before = await api.post('/api/group-posts', {
        data: { type: 'golf_round', title: `QA Earlier Pair ${stamp}`, date: new Date().toISOString().split('T')[0], participant_ids: [partner.id] },
      });
      expect(before.ok(), await readErrorBody(before)).toBe(true);
      earlier = ((await before.json()) as { group_post?: { id?: string } }).group_post?.id ?? '';

      const flow = await openPlayed(page, false);
      await next(flow, /Step 2 of 7/);
      await nameCourse(page, course);
      await next(flow, /Step 3 of 7/);
      await next(flow, /Step 4 of 7/);
      await next(flow, /Step 5 of 7 · Players/);
      const quick = flow.locator(`[data-round-quick-add-person="${partner.id}"]`);
      await expect(quick).toBeVisible({ timeout: 15_000 });
      await quick.click();
      await expect(flow.locator(`[data-round-partner="${partner.id}"]`)).toBeVisible();
      await next(flow, /Step 6 of 7 · Scores/);

      // Two tabs; the step follows the selected one.
      const step = flow.locator('[data-round-step="scores"]');
      const tabs = step.locator('[data-scorer-players] [data-scorer-player]');
      await expect(tabs).toHaveCount(2);
      const editor = step.locator('[data-played-editor]');
      await editor.locator('[data-played-score-key="3"]').click(); // my hole 1: a birdie
      await expect(step.locator('[data-played-cell="1"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'circle');
      await tabs.nth(1).click();
      await expect(step.locator(`[data-played-player="${partner.id}"]`)).toBeVisible();
      await expect(step.locator('[data-played-cell="1"]')).not.toHaveAttribute('data-scored', /./);
      await expect(step.locator('[data-played-total]')).toHaveText('');
      // The partner's hole 1, a double with the − and + keys' reach: 6, then 7.
      await editor.locator('[data-played-score-key="6"]').click();
      await editor.locator('[data-played-score-plus]').click();
      await expect(step.locator('[data-played-cell="1"]')).toHaveAttribute('data-scored', '7');
      // A tap on the lit key clears a score; set it again.
      await editor.locator('[data-played-score-key="7"]').click();
      await expect(step.locator('[data-played-cell="1"]')).not.toHaveAttribute('data-scored', /./);
      await editor.locator('[data-played-score-key="6"]').click();

      // A large screen: the arrows move on the card, a digit sets the score.
      if ((page.viewportSize()?.width ?? 0) >= 900) {
        await step.locator('[data-played-cell="1"]').focus();
        await page.keyboard.press('ArrowRight');
        await expect(editor).toHaveAttribute('data-played-editor', '2');
        await page.keyboard.press('5');
        await expect(step.locator('[data-played-cell="2"]')).toHaveAttribute('data-scored', '5');
        // Both nines show at once, with Out and In.
        await expect(step.locator('[data-played-cell="18"]')).toBeVisible();
        await expect(step.locator('[data-played-nine-total="out"]')).toHaveText('11');
        await page.keyboard.press('ArrowLeft');
        await expect(editor).toHaveAttribute('data-played-editor', '1');
      } else {
        await step.locator('[data-played-cell="2"]').click();
        await editor.locator('[data-played-score-key="5"]').click();
      }
      await tabs.first().click();
      await expect(step.locator('[data-played-total]')).toHaveText('3');
      await expect(step.locator('[data-played-to-par]')).toHaveText('−1');

      await next(flow, /Step 7 of 7 · Create/);
      // The preview: the person posting first, never ranked; under par in a real minus.
      const preview = flow.locator('[data-final-round]');
      const mineLine = preview.locator(`[data-final-player="${me.id}"]`);
      const theirLine = preview.locator(`[data-final-player="${partner.id}"]`);
      await expect(preview.locator('[data-final-player]').first()).toHaveAttribute('data-final-player', me.id);
      await expect(mineLine.locator('[data-final-to-par]')).toHaveText('−1');
      await expect(mineLine.locator('[data-final-strokes]')).toHaveText('3');
      await expect(mineLine.locator('[data-final-thru]')).toHaveText('Thru 1');
      await expect(mineLine.locator('[data-final-cell="1"] [data-score-mark]')).toHaveAttribute('data-score-mark', 'circle');
      // Scores with no stat recorded: the card has no stats row.
      await expect(mineLine.locator('[data-final-stats]')).toHaveCount(0);
      await expect(theirLine.locator('[data-final-to-par]')).toHaveText('+3');
      await expect(theirLine.locator('[data-final-strokes]')).toHaveText('11');
      await expect(theirLine.locator('[data-final-thru]')).toHaveText('Thru 2');
      await expect(preview.getByText(/index/i)).toHaveCount(0);
      await slideToPost(flow);
      await page.waitForURL(/\/feed\?post=/, { timeout: 60_000 });

      const round = await roundOf(course, me.id);
      expect(round).not.toBeNull();
      groupPostId = round!.id;
      expect(await holesOf(groupPostId, me.id)).toEqual([{ hole_number: 1, strokes: 3, putts: null, penalties: null, penalty_strokes: null }]);
      expect((await holesOf(groupPostId, partner.id)).map(h => [h.hole_number, h.strokes])).toEqual([[1, 6], [2, 5]]);
    } finally {
      await cleanup('golf-already-played-pair', [
        async () => { if (!groupPostId) groupPostId = (await roundOf(course, me.id))?.id ?? ''; },
        ...[() => groupPostId, () => earlier].map(id => () => id() && api.delete(`/api/group-posts/${id()}?mode=delete`)),
        () => groupPostId && admin.from('golf_rounds').delete().eq('group_post_id', groupPostId),
        () => groupPostId && admin.from('group_posts').delete().eq('id', groupPostId),
        () => earlier && admin.from('group_posts').delete().eq('id', earlier),
        () => partner && deleteQaUser(partner.id),
        () => api.dispose(),
      ]);
    }
  });
}

test('already played: scores that cannot be saved leave no round behind, and the composer keeps them', async ({ page }) => {
  test.setTimeout(120_000);
  const me = loadQaUser('user.json');
  const api = await apiAs('state.json');
  const admin = adminClient();
  const course = `QA Played Lost ${Date.now()}`;
  let attempts = 0;
  try {
    await page.route('**/api/golf/participant-scores', async route => {
      attempts += 1;
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to save scores' }) });
    });
    const flow = await openPlayed(page, false);
    await next(flow, /Step 2 of 7/);
    await nameCourse(page, course);
    await next(flow, /Step 3 of 7/);
    await next(flow, /Step 4 of 7/);
    await next(flow, /Step 5 of 7/);
    await next(flow, /Step 6 of 7/);
    // Hole by hole: the green key records the par and two putts showing.
    await flow.getByRole('button', { name: 'Hole by hole', exact: true }).click();
    await flow.locator('[data-played-hole] [data-scorer-next]').click();
    await expect(flow.locator('[data-played-hole]')).toHaveAttribute('data-played-hole', '2');
    await next(flow, /Step 7 of 7/);
    await slideToPost(flow);

    // Three tries, then the round is taken away and the person is told.
    await expect(page.getByText(/the round was not created/i)).toBeVisible({ timeout: 30_000 });
    expect(attempts).toBe(3);
    await expect(flow).toBeVisible();
    // The slide is back at rest, ready for another try; the card is still here.
    await expect(flow.locator('[data-slide-track]')).toHaveAttribute('data-slide-state', 'rest');
    await expect(flow.locator('[data-slide-key]')).toBeEnabled();
    const mineLine = flow.locator(`[data-final-player="${me.id}"]`);
    await expect(mineLine.locator('[data-final-to-par]')).toHaveText('E');
    await expect(mineLine.locator('[data-final-strokes]')).toHaveText('4');
    await expect.poll(async () => roundOf(course, me.id), { timeout: 15_000 }).toBeNull();

    // With the save working again, the same slide posts it.
    await page.unroute('**/api/golf/participant-scores');
    await slideToPost(flow);
    await page.waitForURL(/\/feed\?post=/, { timeout: 60_000 });
    const round = await roundOf(course, me.id);
    expect(round!.status).toBe('completed');
    expect(await holesOf(round!.id, me.id)).toHaveLength(1);
    const { data: post } = await admin.from('posts').select('status').eq('id', round!.post_id!).single();
    expect(post!.status).toBe('published');
  } finally {
    await cleanup('golf-already-played-lost', [
      async () => {
        const round = await roundOf(course, me.id);
        if (!round) return;
        await api.delete(`/api/group-posts/${round.id}?mode=delete`);
        await admin.from('golf_rounds').delete().eq('group_post_id', round.id);
        await admin.from('group_posts').delete().eq('id', round.id);
      },
      () => api.dispose(),
    ]);
  }
});

test('already played: a round that is saved but cannot be posted stays a draft and opens on its own page', async ({ page }) => {
  test.setTimeout(120_000);
  const me = loadQaUser('user.json');
  const api = await apiAs('state.json');
  const admin = adminClient();
  const course = `QA Played Unposted ${Date.now()}`;
  try {
    // The post call fails once: the round and its scores are saved, the post is not out.
    await page.route('**/api/posts', async route => {
      if (route.request().method() !== 'PATCH') return route.fallback();
      await route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Failed to post' }) });
    });
    const flow = await openPlayed(page, false);
    await next(flow, /Step 2 of 7/);
    await nameCourse(page, course);
    await next(flow, /Step 3 of 7/);
    await next(flow, /Step 4 of 7/);
    await next(flow, /Step 5 of 7/);
    await next(flow, /Step 6 of 7/);
    await flow.locator('[data-played-editor] [data-played-score-key="4"]').click();
    await next(flow, /Step 7 of 7/);
    await slideToPost(flow);

    await page.waitForURL(/\/athlete\/drafts\/[0-9a-f-]+/, { timeout: 60_000 });
    await expect(page.getByText('Saved as a draft')).toBeVisible();
    const round = await roundOf(course, me.id);
    expect(round!.status).toBe('completed');
    expect(await holesOf(round!.id, me.id)).toHaveLength(1);
    const { data: post } = await admin.from('posts').select('status').eq('id', round!.post_id!).single();
    expect(post!.status).toBe('draft');
    await expect(page.locator('[data-draft-review]')).toBeVisible({ timeout: 20_000 });
  } finally {
    await cleanup('golf-already-played-unposted', [
      async () => {
        const round = await roundOf(course, me.id);
        if (!round) return;
        await api.delete(`/api/group-posts/${round.id}?mode=delete`);
        await admin.from('golf_rounds').delete().eq('group_post_id', round.id);
        await admin.from('group_posts').delete().eq('id', round.id);
      },
      () => api.dispose(),
    ]);
  }
});

test('already played: the server refuses a date after today; switching back to Live drops the Scores step and never sends a score', async ({ page }) => {
  test.setTimeout(120_000);
  const me = loadQaUser('user.json');
  const api = await apiAs('state.json');
  const admin = adminClient();
  const course = `QA Played Then Live ${Date.now()}`;
  let groupPostId = '';
  await page.addLocatorHandler(page.getByRole('heading', { name: 'Pick up where you left off?' }), async () => {
    await page.getByRole('button', { name: 'Not now' }).click();
  });
  try {
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const refused = await api.post('/api/group-posts', {
      data: { type: 'golf_round', title: `QA Future ${Date.now()}`, date: future, already_played: true, golf_data: { course_name: 'QA Future', round_type: 'outdoor', holes_played: 18 } },
    });
    expect(refused.status()).toBe(400);
    expect((await refused.json()).error).toMatch(/not after today/);

    // Enter a score as already played, then change the mind: Live.
    const flow = await openPlayed(page, false);
    await next(flow, /Step 2 of 7/);
    await nameCourse(page, course);
    await next(flow, /Step 3 of 7/);
    await next(flow, /Step 4 of 7/);
    await next(flow, /Step 5 of 7/);
    await next(flow, /Step 6 of 7 · Scores/);
    await flow.locator('[data-played-editor] [data-played-score-key="4"]').click();
    await expect(flow.locator('[data-played-total]')).toHaveText('4');
    for (let i = 0; i < 5; i++) await flow.locator('[data-step-back]').click();
    await expect(header(flow)).toHaveText(/Step 1 of 7 · Round type/);
    await flow.getByRole('button', { name: 'Live', exact: true }).click();
    await expect(header(flow)).toHaveText(/Step 1 of 6 · Round type/);
    await next(flow, /Step 2 of 6 · Course/);
    await expect(page.locator('#golf-round-date')).toHaveCount(0);
    await next(flow, /Step 3 of 6/);
    await next(flow, /Step 4 of 6/);
    await next(flow, /Step 5 of 6 · Players/);
    await next(flow, /Step 6 of 6 · Start/);
    await expect(flow.locator('[data-round-player-score]')).toHaveCount(0);
    let scoreCalls = 0;
    page.on('request', req => { if (req.url().includes('/api/golf/participant-scores')) scoreCalls += 1; });
    const key = flow.locator('[data-slide-key]');
    await key.focus();
    await page.keyboard.press('Enter');
    await page.waitForURL(/\/live\/[0-9a-f-]+/, { timeout: 40_000 });
    groupPostId = page.url().match(/\/live\/([0-9a-f-]+)/)?.[1] ?? '';
    expect(scoreCalls).toBe(0);
    const { data: round } = await admin.from('group_posts').select('status, date').eq('id', groupPostId).single();
    expect(round!.status).toBe('pending');
    expect(await holesOf(groupPostId, me.id)).toEqual([]);
  } finally {
    await cleanup('golf-already-played-then-live', [
      () => groupPostId && api.delete(`/api/group-posts/${groupPostId}?mode=delete`),
      () => groupPostId && admin.from('group_posts').delete().eq('id', groupPostId),
      () => api.dispose(),
    ]);
  }
});
