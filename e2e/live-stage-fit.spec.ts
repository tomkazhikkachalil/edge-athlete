import { test, expect, type Page } from './helpers/test';
import { adminClient, apiAs, loadQaUser, readErrorBody } from './helpers/qa-user';
import { cleanup } from './helpers/cleanup';
import { walkLadder } from './helpers/fit-ladder';
import { cardRowFor, readScorecard, scoreHoles } from './helpers/sport-events';
import { closeScorerIfOpen, openStageTab } from './helpers/live-stage';

// The live stage on every screen size and every engine (the rule in
// docs/specs/ui-conventions.md): a round on a mapped course, taken through
// the ladder on each of its tabs. Measured: nothing leaves the screen, the
// stage's overlays (top row, hole title, cheer rail, scoreboard, credit) do
// not sit on one another, every key is a real target, and the tabs keep room.

type LatLng = [number, number];

async function stageProblems(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const doc = document.documentElement;
    if (doc.scrollWidth > vw + 1) out.push(`the page scrolls sideways (${doc.scrollWidth} > ${vw})`);
    const shell = document.querySelector<HTMLElement>('[data-live-stage]');
    const stage = shell?.querySelector<HTMLElement>('section');
    if (!shell || !stage) return ['no live stage'];
    const box = (el: Element | null | undefined) => (el ? el.getBoundingClientRect() : null);
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
    };
    const name = (el: Element) => (el.getAttribute('aria-label') || el.textContent || el.tagName).trim().slice(0, 28);
    const sh = shell.getBoundingClientRect();
    if (sh.left < -0.5 || sh.right > vw + 0.5 || sh.bottom > vh + 0.5) out.push(`the stage's page leaves the screen (${Math.round(sh.left)}–${Math.round(sh.right)} × ${Math.round(sh.bottom)} of ${vw} × ${vh})`);
    const st = stage.getBoundingClientRect();

    // Every key is on screen and a real target.
    for (const el of shell.querySelectorAll('button, a[href]')) {
      // The map data's credit is a line of small print, as on the map view.
      if (!visible(el) || el.closest('[data-live-feed]') || el.closest('[data-course-panels]') || el.hasAttribute('data-stage-credit')) continue;
      const r = el.getBoundingClientRect();
      if (r.left < -0.5 || r.right > vw + 0.5) out.push(`"${name(el)}" leaves the screen sideways (${Math.round(r.left)}–${Math.round(r.right)} of ${vw})`);
      if (r.height < 43.5 || r.width < 43.5) out.push(`"${name(el)}" is ${Math.round(r.width)} × ${Math.round(r.height)} (under 44)`);
    }

    // The stage's overlays stay inside it and off one another.
    const parts: Array<[string, DOMRect | null]> = [
      ['the top row', box(stage.querySelector('.live-stage-top'))],
      ['the hole title', box(stage.querySelector('[data-live-hole]'))],
      ['the cheer rail', box(stage.querySelector('[data-cheers]'))],
      ['the scoreboard', box(stage.querySelector('[data-live-scoreboard]'))],
    ];
    for (const [label, r] of parts) {
      if (!r) { out.push(`${label} is missing`); continue; }
      if (r.top < st.top - 0.5 || r.bottom > st.bottom + 0.5 || r.left < st.left - 0.5 || r.right > st.right + 0.5) out.push(`${label} leaves the stage (${Math.round(r.top)}–${Math.round(r.bottom)} in ${Math.round(st.top)}–${Math.round(st.bottom)})`);
    }
    const apart = (a: DOMRect, b: DOMRect) => a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 || b.bottom <= a.top + 0.5;
    for (let i = 0; i < parts.length; i += 1) {
      for (let j = i + 1; j < parts.length; j += 1) {
        const [la, a] = parts[i];
        const [lb, b] = parts[j];
        if (a && b && !apart(a, b)) out.push(`${la} sits on ${lb}`);
      }
    }
    // The top row's own keys do not sit on each other, and the row's words are whole.
    const keys = [...stage.querySelectorAll('.live-stage-top > a, .live-stage-top > button, .live-stage-top > [data-live-status]')].filter(visible).map(el => ({ el, r: el.getBoundingClientRect() }));
    for (let i = 1; i < keys.length; i += 1) if (keys[i].r.left < keys[i - 1].r.right - 0.5) out.push(`"${name(keys[i].el)}" overlaps "${name(keys[i - 1].el)}" in the top row`);
    // The map's credit is whole and clear of the scoreboard.
    const credit = stage.querySelector('[data-stage-credit]');
    const board = box(stage.querySelector('[data-live-scoreboard]'));
    if (credit) {
      const c = credit.getBoundingClientRect();
      if (c.left < st.left - 0.5 || c.right > st.right + 0.5 || c.bottom > st.bottom + 0.5) out.push('the map credit leaves the stage');
      if ((credit as HTMLElement).scrollWidth > (credit as HTMLElement).clientWidth + 1) out.push('the map credit is cut off');
      if (board && !apart(c, board)) out.push('the map credit sits under the scoreboard');
    }
    // A name on the scoreboard keeps room beside its numbers.
    for (const row of stage.querySelectorAll('[data-live-player]')) {
      const n = row.querySelector('[data-live-player-name]');
      if (n && n.getBoundingClientRect().width < 28) out.push('a scoreboard name has no room');
    }
    // The strip, the tabs and the foot are on screen; the tab's content keeps room.
    const strip = box(shell.querySelector('[data-live-strip]'));
    if (!strip || strip.bottom > vh + 0.5) out.push('the hole strip is off the screen');
    const panel = box(shell.querySelector('[data-live-tab-panel]'));
    if (!panel || panel.height < 56) out.push(`the tab's content has ${panel ? Math.round(panel.height) : 0} px`);
    if (panel && panel.bottom > vh + 0.5) out.push('the tab\'s content runs off the screen');
    const foot = box(shell.querySelector('[data-live-foot]'));
    if (foot && foot.bottom > vh + 0.5) out.push('Continue scoring is off the screen');
    for (const tab of shell.querySelectorAll('[role="tab"]')) {
      if ((tab as HTMLElement).scrollWidth > (tab as HTMLElement).clientWidth + 1) out.push(`the tab "${name(tab)}" is cut off`);
    }
    return out;
  });
}

test('the live stage fits every screen size, on this engine @mobile', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(300_000);
  const alpha = loadQaUser('user.json');
  const bravo = loadQaUser('user-b.json');
  const api = await apiAs('state.json');
  const admin = adminClient();
  const stamp = Date.now();
  const found: string[] = [];
  let courseId = '';
  let groupPostId = '';
  try {
    const holes = Array.from({ length: 18 }, (_, i) => {
      const lat = 45.3 + i * 0.004;
      return { hole: i + 1, par: 4, line: [[lat, -75.7], [lat + 0.0012, -75.6992], [lat + 0.0024, -75.6996], [lat + 0.0034, -75.6984]] as LatLng[] };
    });
    const d = 0.00012;
    const greens = holes.map(h => {
      const e = h.line[h.line.length - 1];
      return { hole: h.hole, ring: [[e[0] - d, e[1] - d], [e[0] - d, e[1] + d], [e[0] + d, e[1] + d], [e[0] + d, e[1] - d], [e[0] - d, e[1] - d]] as LatLng[] };
    });
    const seeded = await admin.from('golf_courses').insert({ external_source: 'qa-e2e', external_id: `stage-fit-${stamp}`, name: `QA Stage Fit Links ${stamp}`, city: 'Ottawa', region: 'Ontario', lat: 45.3, lng: -75.7, hole_geometry: { holes, source: 'osm', greens }, hole_geometry_at: new Date().toISOString() }).select('id').single();
    expect(seeded.error, seeded.error?.message).toBeNull();
    courseId = seeded.data!.id as string;
    const made = await api.post('/api/group-posts', {
      data: {
        type: 'golf_round', title: `QA Stage Fit ${stamp}`, date: new Date().toISOString().split('T')[0], visibility: 'private', participant_ids: [bravo.id],
        golf_data: { course_name: `QA Stage Fit Links ${stamp}`, course_id: courseId, round_type: 'outdoor', holes_played: 18, tee_color: 'blue', course_rating: 69.9, slope_rating: 118, hole_data: Array.from({ length: 18 }, (_, i) => ({ hole: i + 1, par: i % 4 === 2 ? 5 : 4, yardage: 350 + i * 11 })) },
      },
    });
    expect(made.ok(), await readErrorBody(made)).toBe(true);
    groupPostId = (await made.json()).group_post.id as string;
    const card = await readScorecard(api, groupPostId);
    await scoreHoles(api, cardRowFor(card, alpha.id), [5, 4, 3, 4, 7, 4, 2, 6, 4, 4, 5].map((s, i) => ({ hole_number: i + 1, strokes: s, putts: 2, fairway_hit: i % 2 === 0, green_in_regulation: i % 3 === 0 })));
    await scoreHoles(api, cardRowFor(card, bravo.id), [4, 4, 5].map((s, i) => ({ hole_number: i + 1, strokes: s })));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/live/${groupPostId}`);
    await closeScorerIfOpen(page);
    await expect(page.locator('[data-stage-hole]')).toHaveAttribute('data-stage-drawn', 'line', { timeout: 20_000 });
    await walkLadder(page, 'Stage: Feed', found, () => stageProblems(page));
    await openStageTab(page, 'scorecard');
    await walkLadder(page, 'Stage: Scorecard', found, () => stageProblems(page));
    await openStageTab(page, 'course');
    await walkLadder(page, 'Stage: Course', found, () => stageProblems(page));
    expect(found, `\n${found.join('\n')}\n`).toEqual([]);
  } finally {
    await cleanup('live-stage-fit', [
      () => groupPostId && api.delete(`/api/group-posts/${groupPostId}?mode=delete`),
      () => courseId && admin.from('golf_courses').delete().eq('id', courseId),
      () => api.dispose(),
    ]);
  }
});
