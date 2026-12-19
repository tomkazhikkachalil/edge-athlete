import { readFileSync } from 'node:fs';
import { test, expect, type Page } from './helpers/test';
import { loadQaUser } from './helpers/qa-user';

// The profile grid tile (Tom's spec, Dec 18 2026): one shell and one bottom
// panel for every tile, sized from the tile, in a grid whose columns follow
// its own width. Every tile type is drawn from a FIXTURE (the media route is
// answered here, so no post is written), at seven widths from a small phone
// to a wide desktop, in light and dark, and its GEOMETRY is measured:
//   • the rows of a panel never overlap, and nothing leaves its tile;
//   • the score is never cut, a face is round and clear of the panel's edge;
//   • every hole column of the strip has width, at every tile size;
//   • a tile with media paints a preview that fills it, under one fade;
//   • a photo that cannot load becomes the plate, never a broken image;
//   • no text under 10 px, tiles between 120 and 270 px, no sideways scroll.
// One body, two registrations (desktop / the phone projects).

const WIDTHS = (process.env.TILE_WIDTHS ?? '320,375,430,768,1024,1440,1920').split(',').map(Number);
const SHOTS = process.env.EA_SHOTS ?? '';

function holes18(shift = 0) {
  const pars = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 5, 4];
  const diff = [0, 1, -1, 0, 2, 0, 0, 1, -1, 0, 1, 0, 0, 3, 0, -2, 1, 0];
  return pars.map((par, i) => ({ hole_number: i + 1, par, strokes: par + diff[(i + shift) % 18] }));
}

function fixture(me: string) {
  const base = (id: string, over: Record<string, unknown>) => ({
    id, caption: null, sport_key: null, stats_data: null, visibility: 'public', created_at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    profile_id: me, profile_first_name: 'Edge', profile_last_name: 'Alpha', profile_full_name: 'Edge Alpha', profile_avatar_url: '/api/media/zz-tile/face-0',
    media_count: 0, likes_count: 12, comments_count: 3, saves_count: 0, is_own_post: true, is_tagged: false, media: [], ...over,
  });
  const img = (n: number) => ({ id: `m${n}`, media_url: `/api/media/zz-tile/photo-${n}`, media_type: 'image', display_order: 0 });
  const h = holes18();
  const gross = h.reduce((s, x) => s + x.strokes, 0);
  const shared = (n: number) => ({
    golf_data: { course_name: 'Camelot Golf and Country Club', holes_played: 18, game_format: 'stroke', hole_data: h.map(x => ({ hole: x.hole_number, par: x.par })) },
    group_post: { date: '2026-12-10' },
    participants: Array.from({ length: n }, (_, i) => {
      const hs = holes18(i * 3);
      const total = hs.reduce((s, x) => s + x.strokes, 0);
      return {
        participant: { profile_id: i === 0 ? me : `p${i}`, profile: { first_name: 'Player', last_name: `N${i}`, full_name: `Player N${i}`, avatar_url: i % 2 === 0 ? `/api/media/zz-tile/face-${i}` : null } },
        scores: { total_score: total, to_par: total - 72, hole_scores: hs.map(x => ({ hole_number: x.hole_number, strokes: x.strokes })) },
      };
    }),
  });
  const round = (course: string, par = 72, g = gross, holes = 18, rows = h) => ({ id: 'r', course, course_location: null, gross_score: g, par, holes, date: '2026-12-08', golf_holes: rows });
  const activity = { type: 'activity', activity_id: 'a1', activity_type: 'run', name: 'Evening run along the canal', occurred_on: '2026-12-10', distance_m: 8420, moving_s: 2710, elapsed_s: 2800, elev_gain_m: 40, elev_loss_m: 40, avg_hr: 150, route_preview: null };
  return [
    base('t01', { caption: 'Solo round, photo', sport_key: 'golf', media_count: 1, media: [img(1)], golf_round: round('Royal Ottawa Golf Club Championship Course') }),
    base('t02', { caption: 'Shared round, 3 photos', sport_key: 'golf', media_count: 3, media: [img(2)], group_scorecard: shared(5), likes_count: 1204, comments_count: 87, created_at: new Date(Date.now() - 40 * 86400_000).toISOString() }),
    base('t03', { caption: 'A clip', media_count: 1, media: [{ id: 'v1', media_url: '/api/media/zz-tile/clip-1', media_type: 'video', thumbnail_url: '/api/media/zz-tile/photo-3', display_order: 0 }] }),
    base('t04', { caption: 'A clip with no poster', media_count: 1, media: [{ id: 'v2', media_url: '/api/media/zz-tile/clip-2', media_type: 'video', thumbnail_url: null, display_order: 0 }] }),
    // (Hidden, so its badge sits in the corner the plate reads from.)
    base('t05', { caption: 'Solo round, no media', sport_key: 'golf', profile_hidden: true, golf_round: round('Eagle Creek') }),
    base('t06', { caption: 'Shared, no media', sport_key: 'golf', group_scorecard: shared(4) }),
    base('t07', { caption: 'Run', stats_data: activity }),
    base('t08', { caption: 'Run with photo', stats_data: { ...activity, name: 'Morning ride' , activity_type: 'ride'}, media_count: 2, media: [img(4)] }),
    base('t09', { caption: 'Game', sport_key: 'basketball', stats_data: { type: 'stat_line', sport_key: 'basketball', opponent: 'Rivals Hoops Club of Ottawa', stats: { points: 28, rebounds: 9, assists: 6 } } }),
    base('t10', { caption: 'Game with photo', sport_key: 'basketball', media_count: 1, media: [img(5)], stats_data: { type: 'stat_line', sport_key: 'basketball', opponent: 'Rivals', stats: { points: 31, rebounds: 4 } } }),
    base('t11', { caption: 'A text-only post with quite a lot to say about the day, the weather, the course and everything else that happened on the way home afterwards.', likes_count: 0, comments_count: 0 }),
    base('t12', { caption: 'Round whose photo fails', sport_key: 'golf', media_count: 3, media: [{ id: 'bad', media_url: '/api/media/zz-tile/broken-1', media_type: 'image', display_order: 0 }], golf_round: round('Broken Pines') }),
    base('t13', { caption: 'Just a photo', media_count: 12, media: [img(6)], is_own_post: false, is_tagged: true }),
    base('t14', { caption: 'Hidden nine, even', sport_key: 'golf', media_count: 1, media: [img(7)], profile_hidden: true, golf_round: round('The Nine', 36, 36, 9, h.slice(0, 9).map(x => ({ ...x, strokes: x.par }))) }),
    base('t15', { caption: 'Photo that fails, nothing else', media_count: 1, media: [{ id: 'bad2', media_url: '/api/media/zz-tile/broken-2', media_type: 'image', display_order: 0 }] }),
    base('t16', { caption: 'Workout-like stats', stats_data: { some: 'thing', sets: 3 } }),
  ];
}

async function check(page: Page, label: string) {
  const problems = await page.evaluate(() => {
    const out: string[] = [];
    const EPS = 0.75;
    for (const tile of Array.from(document.querySelectorAll<HTMLElement>('[data-tile-grid] .ea-tile'))) {
      const id = `${tile.dataset.postId}(${tile.dataset.tile})`;
      const t = tile.getBoundingClientRect();
      // One shape for every tile: a little taller than wide (174 : 212).
      if (Math.abs(t.height / t.width - 212 / 174) > 0.02) out.push(`${id}: shape ${t.width}x${t.height}`);
      const inside = (el: Element, what: string) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        if (r.left < t.left - EPS || r.right > t.right + EPS || r.top < t.top - EPS || r.bottom > t.bottom + EPS) out.push(`${id}: ${what} outside the tile`);
      };
      const panel = tile.querySelector('[data-tile-panel]');
      if (!panel) { out.push(`${id}: no panel`); continue; }
      const p = panel.getBoundingClientRect();
      inside(panel, 'panel');
      if (Math.abs(p.bottom - t.bottom) > 1.5) out.push(`${id}: panel not at the bottom (${p.bottom} vs ${t.bottom})`);
      const rows = Array.from(panel.querySelectorAll('[data-tile-row]'));
      rows.forEach((row, i) => {
        inside(row, `row ${i}`);
        if (i > 0 && row.getBoundingClientRect().top < rows[i - 1].getBoundingClientRect().bottom - EPS) out.push(`${id}: row ${i} overlaps row ${i - 1}`);
        for (const child of Array.from(row.querySelectorAll('*'))) inside(child, `row ${i} content <${child.tagName.toLowerCase()} ${(child as HTMLElement).className}>`);
      });
      const score = tile.querySelector<HTMLElement>('[data-tile-score]');
      if (score && score.scrollWidth > score.clientWidth + 1) out.push(`${id}: score cut off`);
      const faces = Array.from(tile.querySelectorAll<HTMLElement>('.ea-tile-face'));
      for (const f of faces) {
        const r = f.getBoundingClientRect();
        if (Math.abs(r.width - r.height) > 0.5 || r.width < 15) out.push(`${id}: face ${r.width}x${r.height}`);
        if (r.left - 1.5 < p.left || r.bottom + 1.5 > p.bottom) out.push(`${id}: face ring at the panel edge`);
      }
      const bars = Array.from(tile.querySelectorAll('[data-trace-bar]'));
      if (bars.length > 0) {
        for (const b of bars) { const r = b.getBoundingClientRect(); if (r.width < 1) out.push(`${id}: a hole column is ${r.width}px`); inside(b, 'hole column'); }
      }
      const badges = tile.querySelector('[data-tile-badges]');
      if (badges && rows[0]) {
        for (const b of Array.from(badges.querySelectorAll('.ea-tile-badge, .ea-tile-play'))) {
          inside(b, 'badge');
          if (b.getBoundingClientRect().bottom > rows[0].getBoundingClientRect().top + EPS) out.push(`${id}: a badge overlaps the first row`);
        }
      }
      const plate = tile.querySelector('.ea-tile-plate');
      if (plate) {
        const pr = plate.getBoundingClientRect();
        if (pr.bottom > p.top + EPS) out.push(`${id}: plate under the panel`);
        for (const c of Array.from(plate.children)) { const r = c.getBoundingClientRect(); if (r.bottom > pr.bottom + EPS || r.top < pr.top - EPS) out.push(`${id}: plate content overflows (${(c as HTMLElement).className})`); }
        if (badges) for (const b of Array.from(badges.querySelectorAll('.ea-tile-badge, .ea-tile-play'))) for (const c of Array.from(plate.children)) {
          const r = c.getBoundingClientRect(); const br = b.getBoundingClientRect();
          if (!(br.right <= r.left || br.left >= r.right || br.bottom <= r.top || br.top >= r.bottom)) out.push(`${id}: badge over plate content`);
        }
      }
      if (tile.dataset.tileMedia === 'yes') {
        const img = tile.querySelector<HTMLImageElement>('[data-tile-media-layer] img');
        const frame = tile.querySelector<HTMLElement>('[data-video-frame]');
        if (img) { if (!(img.complete && img.naturalWidth > 0)) out.push(`${id}: image not painted`); const r = img.getBoundingClientRect(); if (r.width < t.width - 2 || r.height < t.height - 2) out.push(`${id}: media does not fill the tile`); }
        else if (!frame) out.push(`${id}: media tile with no preview`);
        const bg = getComputedStyle(panel).backgroundImage;
        if (!bg.includes('gradient')) out.push(`${id}: no fade`);
        // Text smallest sizes.
      }
      // The Tagged tab: the owner's "Remove tag" control sits in the tile's corner, clear of every word.
      const untag = tile.parentElement?.querySelector<HTMLElement>('[data-tile-untag]');
      if (untag) {
        const u = untag.getBoundingClientRect();
        inside(untag, 'remove-tag control');
        if (u.width < 22 || Math.abs(u.width - u.height) > 0.5) out.push(`${id}: remove-tag control ${u.width}x${u.height}`);
        const over = (el: Element) => { const r = el.getBoundingClientRect(); return r.width > 0 && !(u.right <= r.left || u.left >= r.right || u.bottom <= r.top || u.top >= r.bottom); };
        for (const el of [...Array.from(tile.querySelectorAll('.ea-tile-badge, .ea-tile-play')), ...rows, ...(plate ? Array.from(plate.children) : [])]) {
          if (over(el)) out.push(`${id}: remove-tag control over <${el.tagName.toLowerCase()} ${(el as HTMLElement).className}>`);
        }
        if (!tile.querySelector('[data-tile-tagged-by]')) out.push(`${id}: no "by" line`);
      }
      for (const el of Array.from(panel.querySelectorAll<HTMLElement>('.ea-tile-title, .ea-tile-meta, .ea-tile-score'))) {
        const fs = parseFloat(getComputedStyle(el).fontSize);
        if (fs < 10) out.push(`${id}: text ${fs}px`);
      }
    }
    return out;
  });
  const info = await page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll<HTMLElement>('[data-tile-grid] .ea-tile'));
    const first = tiles[0].getBoundingClientRect();
    const cols = tiles.filter(t => Math.abs(t.getBoundingClientRect().top - first.top) < 2).length;
    const title = tiles[0].querySelector('.ea-tile-title');
    return { n: tiles.length, cols, tile: Math.round(first.width), title: title ? getComputedStyle(title).fontSize : null, overflowX: document.documentElement.scrollWidth > window.innerWidth, kinds: tiles.map(t => t.dataset.tile).join(',') };
  });
  console.log(`[tiles] ${label}: ${JSON.stringify(info)}${problems.length ? `\n   PROBLEMS:\n   ${problems.join('\n   ')}` : '  ok'}`);
  return problems;
}

/** The same sixteen posts as someone else's, with the profile tagged in each (the Tagged tab's rows). */
function taggedFixture(me: string) {
  return fixture(me).map((item, i) => ({
    ...item,
    is_own_post: false,
    is_tagged: true,
    profile_hidden: false,
    profile_id: 'zz-tagger',
    profile_first_name: i % 2 === 0 ? 'Jordan' : 'Maximiliana',
    profile_last_name: i % 2 === 0 ? 'Lee' : 'Featherstonehaugh-Whitaker',
    profile_full_name: i % 2 === 0 ? 'Jordan Lee' : 'Maximiliana Featherstonehaugh-Whitaker',
    profile_avatar_url: i % 3 === 0 ? null : '/api/media/zz-tile/face-9',
  }));
}

async function answerFromFixture(page: Page, me: string) {
  const png = readFileSync('e2e/fixtures/photo.png');
  await page.route('**/api/media/zz-tile/**', route => {
    const url = route.request().url();
    if (url.includes('broken')) return route.fulfill({ status: 404, body: 'no' });
    if (url.includes('clip')) return route.fulfill({ status: 404, body: 'no' });
    return route.fulfill({ status: 200, contentType: 'image/png', body: png });
  });
  await page.route('**/api/profile/*/media?*', async route => {
    const url = new URL(route.request().url());
    const tab = url.searchParams.get('tab');
    if ((tab !== 'all' && tab !== 'tagged') || url.searchParams.get('offset') !== '0') return route.fulfill({ json: { items: [], has_more: false, hasMore: false } });
    return route.fulfill({ json: { items: tab === 'tagged' ? taggedFixture(me) : fixture(me), has_more: false, hasMore: false, total: 16 } });
  });
}

async function profileGridTile(page: Page) {
  test.setTimeout(300_000);
  const me = loadQaUser('user.json');
  await answerFromFixture(page, me.id);
  const all: string[] = [];
  const columns: number[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/athlete');
    const grid = page.locator('[data-tile-grid]').first();
    await expect(grid).toBeVisible({ timeout: 30_000 });
    await expect(grid.locator('.ea-tile')).toHaveCount(16);
    await grid.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
    // What each tile became: a photo that cannot load is a plate (the round's, or the caption's).
    await expect(grid.locator('[data-post-id="t12"]')).toHaveAttribute('data-tile', 'round');
    await expect(grid.locator('[data-post-id="t15"]')).toHaveAttribute('data-tile', 'text');
    await expect(grid.locator('[data-post-id="t03"] [data-video-frame]')).toHaveAttribute('data-video-frame', 'poster');
    await expect(grid.locator('[data-post-id="t04"] [data-video-frame]')).toHaveAttribute('data-video-frame', 'placeholder');
    // A video wears the tile's own play mark; a round keeps its score colour on a photo (even par is green) and on a plate.
    await expect(grid.locator('[data-post-id="t03"] [data-tile-play]')).toBeVisible();
    await expect(grid.locator('[data-tile-play]')).toHaveCount(2);
    await expect(grid.locator('[data-post-id="t14"] [data-tile-score]')).toHaveCSS('color', 'rgb(52, 211, 153)');
    await expect(grid.locator('[data-post-id="t01"] [data-tile-score]')).toHaveCSS('color', 'rgb(255, 255, 255)');
    await expect(grid.locator('[data-post-id="t06"] .ea-tile-figure')).toHaveText('+5');
    await expect(grid.locator('[data-post-id="t02"] time')).toHaveText('1 mo ago');
    await expect(grid.locator('[data-post-id="t02"] [data-tile-count]')).toHaveText('3');
    await expect(grid.locator('[data-post-id="t01"] [data-trace-bar]')).toHaveCount(18);
    const shape = await grid.evaluate(el => {
      const tiles = Array.from(el.querySelectorAll<HTMLElement>('.ea-tile')).map(t => t.getBoundingClientRect());
      return { cols: tiles.filter(t => Math.abs(t.top - tiles[0].top) < 2).length, size: tiles[0].width, sideways: document.documentElement.scrollWidth > window.innerWidth };
    });
    columns.push(shape.cols);
    expect(shape.size, `tile size at ${width}`).toBeGreaterThanOrEqual(120);
    expect(shape.size, `tile size at ${width}`).toBeLessThanOrEqual(270);
    expect(shape.sideways, `sideways scroll at ${width}`).toBe(false);
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
      await page.waitForTimeout(300);
      const problems = await check(page, `${width} ${theme}`);
      all.push(...problems.map(p => `${width} ${theme}: ${p}`));
      if (SHOTS) await grid.screenshot({ path: `${SHOTS}/tiles-${test.info().project.name}-${width}-${theme}.png` });
    }
  }
  expect(all).toEqual([]);
  // Hover feedback is for a pointer only: the picture eases in where the device hovers, and nowhere else.
  const hovers = await page.evaluate(() => window.matchMedia('(hover: hover)').matches);
  const photo = page.locator('[data-tile-grid] [data-post-id="t13"]').first();
  await photo.scrollIntoViewIfNeeded();
  await photo.hover();
  await page.waitForTimeout(500);
  const scaled = await photo.locator('[data-tile-media-layer]').evaluate(el => {
    // Tailwind 4 scales with the `scale` property (the transform stays `none`).
    const s = getComputedStyle(el).scale;
    return s !== 'none' && s !== '1' && s !== '1 1';
  });
  expect(scaled, `hover feedback with (hover: hover) = ${hovers}`).toBe(hovers);
  // The grid adds columns as it gets wider: never fewer, and more at the wide end than the narrow.
  expect(columns.every((c, i) => i === 0 || c >= columns[i - 1]), `columns by width: ${columns.join(', ')}`).toBe(true);
  expect(columns[columns.length - 1]).toBeGreaterThan(columns[0]);
}

/** The Tagged tab draws the SAME tile: its row under the name says who tagged
 *  the profile, and the owner's "Remove tag" control sits in the corner. */
async function taggedGridTile(page: Page) {
  test.setTimeout(300_000);
  const me = loadQaUser('user.json');
  await answerFromFixture(page, me.id);
  const all: string[] = [];
  const columns: number[] = [];
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/athlete?tab=tagged');
    const grid = page.locator('[data-tile-grid]').first();
    await expect(grid).toBeVisible({ timeout: 30_000 });
    await expect(grid.locator('[data-tagged-tile] .ea-tile')).toHaveCount(16);
    await grid.scrollIntoViewIfNeeded();
    await page.waitForTimeout(1500);
    // Who tagged, on every tile; never the green chip; the owner's control on every tile, named.
    await expect(grid.locator('[data-tile-tagged-by]')).toHaveCount(16);
    await expect(grid.locator('[data-post-id="t01"] [data-tile-tagged-by]')).toHaveText('by Jordan Lee');
    await expect(grid.getByText('Tagged', { exact: true })).toHaveCount(0);
    await expect(grid.getByRole('button', { name: 'Remove tag from post by Jordan Lee' })).toHaveCount(8);
    await expect(grid.locator('[data-post-id="t12"]')).toHaveAttribute('data-tile', 'round');
    await expect(grid.locator('[data-post-id="t02"] [data-tile-count]')).toHaveText('3');
    columns.push(await grid.evaluate(el => {
      const tiles = Array.from(el.querySelectorAll<HTMLElement>('.ea-tile')).map(t => t.getBoundingClientRect());
      return tiles.filter(t => Math.abs(t.top - tiles[0].top) < 2).length;
    }));
    for (const theme of ['light', 'dark']) {
      await page.evaluate(t => document.documentElement.setAttribute('data-theme', t), theme);
      await page.waitForTimeout(300);
      const problems = await check(page, `tagged ${width} ${theme}`);
      all.push(...problems.map(p => `${width} ${theme}: ${p}`));
      if (SHOTS) await grid.screenshot({ path: `${SHOTS}/tagged-${test.info().project.name}-${width}-${theme}.png` });
    }
  }
  expect(all).toEqual([]);
  expect(columns[columns.length - 1]).toBeGreaterThan(columns[0]);
  // The control opens the same confirmation as before; nothing is removed here.
  // (A tile in the middle of the screen, clear of the sticky bars; a real click, so the control must be the thing hit.)
  const wrap = page.locator('[data-tile-grid] [data-tagged-tile]').nth(7);
  await wrap.evaluate(el => el.scrollIntoView({ block: 'center' }));
  await wrap.hover();
  await wrap.locator('[data-tile-untag]').click();
  await expect(page.getByText('Remove this tag of you?')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
}

test('tagged tab tile: the same shell and panel, who tagged under the name, the remove control clear of every word', async ({ page }) => {
  await taggedGridTile(page);
});

test('tagged tab tile: the same shell and panel, who tagged under the name, the remove control clear of every word @mobile', async ({ page }) => {
  await taggedGridTile(page);
});

test('profile grid tile: one panel, nothing overlapping or cut, every size from a small phone to a wide desktop, light and dark', async ({ page }) => {
  await profileGridTile(page);
});

test('profile grid tile: one panel, nothing overlapping or cut, every size from a small phone to a wide desktop, light and dark @mobile', async ({ page }) => {
  await profileGridTile(page);
});
