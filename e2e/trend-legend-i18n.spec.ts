/**
 * /trend chart legend and the rest of the trend page follow the language switch.
 * The legend labels 「每日晨重」/「平滑趋势」 used to be written in Chinese only.
 * Made-up data only.
 */
import { expect, test } from '@playwright/test';

import { accountingDay, installApi, signIn, weightRow } from './session';

test.use({ timezoneId: 'UTC' });

async function openTrend(page: import('@playwright/test').Page, lang: 'zh' | 'en') {
  await page.setViewportSize({ width: 390, height: 844 });
  if (lang === 'en') await page.addInitScript(() => localStorage.setItem('viastela.locale.v1', 'en'));
  await signIn(page);
  const today = accountingDay();
  await installApi(page, {
    weights: [0, 1, 2, 3, 4].map((back) => {
      const d = new Date(today + 'T00:00:00Z');
      d.setUTCDate(d.getUTCDate() - back);
      return weightRow('w' + back, d.toISOString().slice(0, 10), 71 + back * 0.3);
    }),
  });
  await page.goto('/trend');
}

test('English: the trend page legend and copy are in English', async ({ page }) => {
  await openTrend(page, 'en');
  await expect(page.getByText('Daily morning weight', { exact: true })).toBeVisible();
  await expect(page.getByText('Smoothed trend', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Last 7 days', exact: true })).toBeVisible();
  await expect(page.getByText('Last 28 days', { exact: true })).toBeVisible();
  await expect(page.getByText('Newest day first', { exact: true })).toBeVisible();
  await expect(page.getByText('Daily breakdown', { exact: true })).toBeVisible();
  await expect(page.getByText('Last 7 days', { exact: true })).toHaveCount(1);
  await expect(page.getByText('Daily morning weight')).toHaveCount(1);
  await expect(page.getByText('每日晨重')).toHaveCount(0);
  await expect(page.getByText('平滑趋势')).toHaveCount(0);
});

test('Chinese: the trend page legend and copy stay in Chinese', async ({ page }) => {
  await openTrend(page, 'zh');
  await expect(page.getByText('每日晨重', { exact: true })).toBeVisible();
  await expect(page.getByText('平滑趋势', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: '近 7 日', exact: true })).toBeVisible();
  await expect(page.getByText('近 28 天走势', { exact: true })).toBeVisible();
  await expect(page.getByText('按记账日倒序', { exact: true })).toBeVisible();
  await expect(page.getByText('Daily morning weight')).toHaveCount(0);
  await expect(page.getByText('Smoothed trend')).toHaveCount(0);
});
