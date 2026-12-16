/**
 * /trend chart legend and the rest of the trend page follow the language switch.
 * The legend labels 「每日晨重」/「平滑趋势」 used to be written in Chinese only.
 * Made-up data only.
 */
import { expect, test } from '@playwright/test';

import { accountingDay, installApi, signIn, weightRow } from './session';

test.use({ timezoneId: 'UTC' });

const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS_EN_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The accounting days of the 7-day list, newest first, as the page computes them (today from the fixture). */
function lastSevenDays(today: string): string[] {
  return [0, 1, 2, 3, 4, 5, 6].map((back) => {
    const d = new Date(today + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() - back);
    return d.toISOString().slice(0, 10);
  });
}

function zhDate(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${m}月${d}日`;
}

function enDate(day: string): string {
  const [, m, d] = day.split('-').map(Number);
  return `${MONTHS_EN[m - 1]} ${d}`;
}

/** Date labels of the details rows, in the order shown, from the page text after the details heading. */
async function detailDates(page: import('@playwright/test').Page, heading: string, pattern: RegExp): Promise<string[]> {
  const lines = (await page.locator('body').innerText()).split('\n').map((line) => line.trim());
  const start = lines.indexOf(heading);
  expect(start).toBeGreaterThanOrEqual(0);
  return lines.slice(start + 1).filter((line) => pattern.test(line));
}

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

  // The details list is newest day first.
  const expected = lastSevenDays(accountingDay()).map(enDate);
  expect(await detailDates(page, 'Daily breakdown', /^[A-Z][a-z]{2} \d{1,2}$/)).toEqual(expected);

  // English weekdays are short: Mon, Tue, ... never Monday, Tuesday.
  const body = await page.locator('body').innerText();
  expect(body).not.toMatch(/\b(Sunday|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday)\b/);
  for (const day of lastSevenDays(accountingDay())) {
    const short = WEEKDAYS_EN_SHORT[new Date(day + 'T00:00:00Z').getUTCDay()];
    await expect(page.getByText(`${enDate(day)}`, { exact: true }).locator('xpath=..').getByText(short, { exact: true })).toBeVisible();
  }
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

  // The details list is newest day first.
  const expected = lastSevenDays(accountingDay()).map(zhDate);
  expect(await detailDates(page, '近 7 日明细', /^\d{1,2}月\d{1,2}日$/)).toEqual(expected);
});
