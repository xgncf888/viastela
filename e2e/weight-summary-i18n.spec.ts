/**
 * The 7-day average card on /trend (AverageHeadline) follows the language switch.
 * English used to keep 「7 日均重」, and 「数据不足」 lost its heading style because the
 * style was picked by comparing the Chinese copy. Made-up data only.
 */
import { expect, test, type Page } from '@playwright/test';

import { accountingDay, installApi, signIn, weightRow } from './session';

test.use({ timezoneId: 'UTC' });

async function openTrend(page: Page, lang: 'zh' | 'en', recordedDays: number) {
  await page.setViewportSize({ width: 390, height: 844 });
  if (lang === 'en') await page.addInitScript(() => localStorage.setItem('viastela.locale.v1', 'en'));
  await signIn(page);
  const today = accountingDay();
  await installApi(page, {
    weights: Array.from({ length: recordedDays }, (_, back) => {
      const d = new Date(today + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - back);
      return weightRow('w' + back, d.toISOString().slice(0, 10), 71 + back * 0.3);
    }),
  });
  await page.goto('/trend');
}

/** The headline is the line right under the card label. */
async function headlineStyle(page: Page, label: string, headline: string) {
  const card = page.getByText(label, { exact: true }).locator('..');
  const title = card.getByText(headline, { exact: true });
  await expect(title).toBeVisible();
  return title.evaluate((el) => {
    const style = getComputedStyle(el);
    return { fontSize: style.fontSize, fontWeight: style.fontWeight };
  });
}

test('English: the average card says 7-day average and keeps the heading style for Not enough data', async ({ page }) => {
  await openTrend(page, 'en', 5);
  await expect(page.getByText('7-day average', { exact: true })).toBeVisible();
  await expect(page.getByText('7 日均重', { exact: true })).toHaveCount(0);
  const value = await headlineStyle(page, '7-day average', '71.6');

  await openTrend(page, 'en', 2);
  const insufficient = await headlineStyle(page, '7-day average', 'Not enough data');
  expect(value.fontSize).toBe('36px');
  expect(insufficient.fontSize).toBe('17px');
});

test('Chinese: the average card says 7 日均重 and keeps the heading style for 数据不足', async ({ page }) => {
  await openTrend(page, 'zh', 5);
  await expect(page.getByText('7 日均重', { exact: true })).toBeVisible();
  const value = await headlineStyle(page, '7 日均重', '71.6');

  await openTrend(page, 'zh', 2);
  const insufficient = await headlineStyle(page, '7 日均重', '数据不足');
  expect(value.fontSize).toBe('36px');
  expect(insufficient.fontSize).toBe('17px');
});
