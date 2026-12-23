/**
 * /trend while the weight list is still loading: the loading text follows the language switch (⌥L),
 * and so does the trend copy once the data arrives.
 * - m1: TrendScreen stops subscribing to the language, so a switch during loading leaves the old language on screen.
 * - m4: TrendScreen hardcodes 「读取中」 instead of calling loadingText().
 * State is located and synchronized with testIDs only (trend-card-title, trend-line); the loading text itself has no
 * testID, so it is found by its position inside the trend-card-title card, never by its translated copy.
 * Made-up data only.
 */
import { expect, test, type Locator, type Page, type Route } from '@playwright/test';

import { accountingDay, installApi, signIn, weightRow } from './session';

test.use({ timezoneId: 'UTC' });

/** The trend chart card: the nearest ancestor of trend-card-title that also contains the chart body. */
function trendCard(page: Page): Locator {
  // [1] on the ancestor axis is the nearest matching ancestor (the Card).
  return page
    .getByTestId('trend-card-title')
    .locator('xpath=ancestor::div[.//*[@data-testid="trend-line"] or count(./*) >= 3][1]');
}

/**
 * The loading text is the card's child right after the title row and the divider.
 * Structure: card > [title row, divider, loading text | empty state | chart].
 */
function loadingTextIn(card: Locator): Locator {
  return card.locator(':scope > *').nth(2);
}

async function holdWeightReads(page: Page): Promise<() => void> {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/rest/v1/weight_records*', async (route: Route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await gate;
    await route.fallback();
  });
  return release;
}

test('/trend loading text and copy follow ⌥L while the weight request is suspended', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem('viastela.locale.v1', 'en'));
  await signIn(page);
  const today = accountingDay();
  await installApi(page, {
    weights: [0, 1, 2, 3, 4].map((back) => {
      const d = new Date(today + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - back);
      return weightRow('w' + back, d.toISOString().slice(0, 10), 71 + back * 0.3);
    }),
  });
  const release = await holdWeightReads(page);

  await page.goto('/trend');
  const title = page.getByTestId('trend-card-title');
  await expect(title).toBeVisible();
  // Still loading: the chart line is not drawn yet.
  await expect(page.getByTestId('trend-line')).toHaveCount(0);

  const card = trendCard(page);
  const loading = loadingTextIn(card);
  await expect(loading).toBeVisible();
  // English start: m4 would show 「读取中」 here.
  await expect(loading).toHaveText('Loading');
  await expect(title).toHaveText('Last 28 days');

  // Switch to Chinese while the request is still suspended.
  await page.keyboard.press('Alt+l');
  // m1 would leave "Loading" here.
  await expect(loading).toHaveText('读取中');
  await expect(title).toHaveText('近 28 天走势');
  await expect(page.getByTestId('trend-line')).toHaveCount(0);

  // Switch back to English, still loading.
  await page.keyboard.press('Alt+l');
  await expect(loading).toHaveText('Loading');
  await expect(title).toHaveText('Last 28 days');

  // Switch to Chinese once more, then let the data arrive: the loaded copy is in the switched language.
  await page.keyboard.press('Alt+l');
  await expect(loading).toHaveText('读取中');
  release();
  await expect(page.getByTestId('trend-line')).toBeVisible();
  await expect(title).toHaveText('近 28 天走势');
  await expect(card.getByText('平滑趋势', { exact: true })).toBeVisible();
  await expect(card.getByText('Smoothed trend', { exact: true })).toHaveCount(0);
});
