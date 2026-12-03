import { test, expect } from './helpers/test';
import { adminClient, apiAs, readErrorBody } from './helpers/qa-user';
import { cleanup } from './helpers/cleanup';
import { expectScorerOnHole, nextHole, scoreCard } from './helpers/score-card';
import { closeScorerIfOpen, openStageTab } from './helpers/live-stage';

// A LIVE indoor round's scoring card follows the round's putting rule (Dec 2
// 2026), as the already-played step does: on Auto 2 the putts are the rule's
// (a read-only plate where the capsule was), on a Gimme round a hole rests at
// 1 putt instead of 2 and the golfer's own number stands. The Course tab
// names the rule. Two self-seeded rounds, purged in the finally.

type Saved = { hole_number: number; strokes: number; putts: number | null };

for (const tag of ['', ' @mobile']) {
  test(`a live indoor round: the scoring card follows the putting rule, and the Course tab names it${tag}`, async ({ page }) => {
    test.setTimeout(180_000);
    const admin = adminClient();
    const api = await apiAs('state.json');
    const stamp = Date.now();
    const rounds: string[] = [];
    const make = async (name: string, putting: Record<string, unknown>) => {
      const made = await api.post('/api/group-posts', {
        data: {
          type: 'golf_round', title: `QA Sim ${name} ${stamp}`, date: new Date().toISOString().split('T')[0], visibility: 'private', participant_ids: [],
          golf_data: { course_name: `QA Sim Bay ${name} ${stamp}`, round_type: 'indoor', holes_played: 9, tee_color: 'white', hole_data: Array.from({ length: 9 }, (_, i) => ({ hole: i + 1, par: 4, yardage: 380 })), ...putting },
        },
      });
      expect(made.ok(), await readErrorBody(made)).toBe(true);
      const id = (await made.json()).group_post.id as string;
      rounds.push(id);
      return id;
    };
    const saved = async (roundId: string): Promise<Saved[]> => {
      const body = await (await api.get(`/api/group-posts/${roundId}/scorecard`)).json();
      const holes = (body.scorecard.participants[0].scores.hole_scores ?? []) as Saved[];
      return holes.map(h => ({ hole_number: h.hole_number, strokes: h.strokes, putts: h.putts })).sort((a, b) => a.hole_number - b.hole_number);
    };
    try {
      // ── Gimme, 8 ft ────────────────────────────────────────────────────────
      const gimme = await make('Gimme', { putting_rule: 'gimme', gimme_feet: 8 });
      await page.goto(`/live/${gimme}`);
      const card = scoreCard(page);
      await expectScorerOnHole(page, 1, 30_000);
      const capsule = card.locator('[data-putts-capsule]');
      await expect(card.locator('[data-putts-fixed]')).toHaveCount(0);
      // The hole rests at par and ONE putt.
      await expect(card.locator('[data-dial-number]')).toHaveText('4');
      await expect(capsule.locator('[data-putts-number]')).toHaveText('1');
      await nextHole(page).click();
      await expectScorerOnHole(page, 2);
      await expect.poll(() => saved(gimme), { timeout: 15_000 }).toEqual([{ hole_number: 1, strokes: 4, putts: 1 }]);
      // Hole 2: the golfer's own number stands (2, then back on hole 3 to rest at 1).
      await capsule.locator('[data-putts-plus]').click();
      await expect(capsule.locator('[data-putts-number]')).toHaveText('2');
      await nextHole(page).click();
      await expectScorerOnHole(page, 3);
      await expect(capsule.locator('[data-putts-number]')).toHaveText('1');
      // Hole 3: holed from off the green, 0 putts.
      await capsule.locator('[data-putts-minus]').click();
      await expect(capsule.locator('[data-putts-number]')).toHaveText('0');
      await nextHole(page).click();
      await expectScorerOnHole(page, 4);
      await expect.poll(() => saved(gimme), { timeout: 15_000 }).toEqual([
        { hole_number: 1, strokes: 4, putts: 1 },
        { hole_number: 2, strokes: 4, putts: 2 },
        { hole_number: 3, strokes: 4, putts: 0 },
      ]);
      await closeScorerIfOpen(page);
      const course = await openStageTab(page, 'course');
      await expect(course.locator('[data-live-course-line]')).toContainText('Indoor · Gimme inside 8 ft');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);

      // ── Auto 2 ─────────────────────────────────────────────────────────────
      const auto = await make('Auto', { putting_rule: 'auto_2' });
      await page.goto(`/live/${auto}`);
      await expectScorerOnHole(page, 1, 30_000);
      await expect(card.locator('[data-putts-capsule]')).toHaveCount(0);
      const fixed = card.locator('[data-putts-fixed]');
      await expect(fixed.locator('[data-putts-number]')).toHaveText('2');
      await expect(fixed.locator('[data-putts-rule]')).toHaveText('Auto 2');
      // A hole in one is one stroke: one putt at most.
      for (let i = 0; i < 3; i++) await card.locator('[data-strokes-minus]').click();
      await expect(card.locator('[data-dial-number]')).toHaveText('1');
      await expect(fixed.locator('[data-putts-number]')).toHaveText('1');
      for (let i = 0; i < 4; i++) await card.locator('[data-strokes-plus]').click();
      await expect(fixed.locator('[data-putts-number]')).toHaveText('2');
      await nextHole(page).click();
      await expectScorerOnHole(page, 2);
      await expect.poll(() => saved(auto), { timeout: 15_000 }).toEqual([{ hole_number: 1, strokes: 5, putts: 2 }]);
      await closeScorerIfOpen(page);
      const autoCourse = await openStageTab(page, 'course');
      await expect(autoCourse.locator('[data-live-course-line]')).toContainText('Indoor · Auto 2 putt');
    } finally {
      await cleanup('live-indoor-putting', [
        ...rounds.map(id => () => api.delete(`/api/group-posts/${id}?mode=delete`)),
        ...rounds.map(id => () => admin.from('group_posts').delete().eq('id', id)),
        () => api.dispose(),
      ]);
    }
  });
}
