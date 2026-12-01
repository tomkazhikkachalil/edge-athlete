import { expect, type Locator, type Page } from '@playwright/test';

// The live stage (Dec 1 2026): the page of a casual golf round in progress.
// What used to be buttons on a card stack now has one place each; a spec
// that only needs to GET somewhere uses these.

export const liveStage = (page: Page): Locator => page.locator('[data-live-stage]');

/** The scoring card opens by itself once for someone who is scoring: close it to reach the stage. */
export async function closeScorerIfOpen(page: Page): Promise<void> {
  const card = page.locator('[data-score-card]');
  const stage = liveStage(page);
  await expect(card.or(stage).first()).toBeVisible({ timeout: 25_000 });
  if (await card.isVisible()) {
    await card.getByRole('button', { name: 'Close' }).click();
    await expect(card).toHaveCount(0);
  }
  await expect(stage).toBeVisible();
}

/** The stage's Map key: the existing map view. */
export async function openLiveMap(page: Page): Promise<void> {
  await page.locator('[data-live-map-key]').click();
  await expect(page.locator('[data-live-map]')).toBeVisible();
}

/** The three dot key: the round options (the round's owner, or a playing partner). */
export async function openRoundOptions(page: Page): Promise<Locator> {
  await page.locator('[data-live-options]').click();
  const sheet = page.getByRole('dialog', { name: 'Round options' });
  await expect(sheet).toBeVisible();
  return sheet;
}

/** The full scorecard dialog (every player's card, the media, fixing a score): its door for
 *  everyone is the line under the Scorecard tab. The scoring card is closed first if it is open. */
export async function openFullScorecard(page: Page): Promise<void> {
  await closeScorerIfOpen(page);
  await page.locator('[data-live-tab="scorecard"]').click();
  await page.locator('[data-live-full-card]').click();
}

/** One of the stage's tabs. */
export async function openStageTab(page: Page, tab: 'feed' | 'scorecard' | 'course'): Promise<Locator> {
  await page.locator(`[data-live-tab="${tab}"]`).click();
  const panel = page.locator(`[data-live-tab-panel="${tab}"]`);
  await expect(panel).toBeVisible();
  return panel;
}
