/**
 * /review: hidden page, trend and timeline behind one segmented switch. Made-up data only.
 * The page is not in the bottom bar or the sidebar, so every test opens it by URL.
 */
import { expect, test, type Page } from '@playwright/test';

import { LOADING_DELAY_MS } from '../src/lib/timing';
import { accountingDay, installApi, signIn, weightRow, type WeightRow } from './session';

test.use({ timezoneId: 'UTC' });
test.describe.configure({ timeout: 60_000 });

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};

type Fixture = { weights: WeightRow[]; journals: boolean; holdTimelineMs?: number };

async function install(page: Page, fixture: Fixture): Promise<void> {
  await signIn(page);
  await installApi(page, { weights: fixture.weights });
  const today = accountingDay();
  await page.route(/\/rest\/v1\/asset_accounts/, (route) => route.fulfill({ status: 200, headers: cors, body: '[]' }));
  await page.route(/\/rest\/v1\/timeline/, async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    if (fixture.holdTimelineMs) await new Promise((resolve) => setTimeout(resolve, fixture.holdTimelineMs));
    const rows = fixture.journals
      ? [
          {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
            kind: 'journal',
            occurred_at: `${today}T08:00:00.000Z`,
            local_day: today,
            ref_id: null,
            payload: { body: '回顾页的日志', mood: null, tags: [] },
          },
        ]
      : [];
    await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(rows) });
  });
}

/** The segmented chip, not the nav item of the same name (the nav item carries an aria-label, the chip does not). */
function chip(page: Page, label: '趋势' | '时间线') {
  return page.locator('button[aria-selected]:not([aria-label])').filter({ hasText: new RegExp('^' + label + '$') });
}

async function expectNoSideScroll(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('review page', () => {
  test('switches between trend and timeline with the chips', async ({ page }) => {
    await install(page, { weights: [], journals: false });
    await page.goto('/review');
    await expect(page.getByRole('heading', { name: '回顾' })).toBeVisible();
    await expect(chip(page, '趋势')).toHaveAttribute('aria-selected', 'true');
    await expect(chip(page, '时间线')).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByTestId('empty-trend')).toBeVisible();

    await chip(page, '时间线').click();
    await expect(chip(page, '时间线')).toHaveAttribute('aria-selected', 'true');
    await expect(chip(page, '趋势')).toHaveAttribute('aria-selected', 'false');
    await expect(page.getByTestId('empty-timeline')).toBeVisible();
    await expect(page.getByTestId('empty-trend')).toHaveCount(0);
    await expect(page).toHaveURL(/\/review$/);

    await chip(page, '趋势').click();
    await expect(page.getByTestId('empty-trend')).toBeVisible();
    await expect(page.getByTestId('empty-timeline')).toHaveCount(0);
  });

  test('trend empty state: one title, one button that opens the weight sheet', async ({ page }) => {
    await install(page, { weights: [], journals: false });
    await page.goto('/review');
    const empty = page.getByTestId('empty-trend');
    await expect(empty.getByText('还没有体重', { exact: true })).toBeVisible();
    await expect(empty.getByRole('button')).toHaveCount(1);
    await empty.getByRole('button', { name: '记体重', exact: true }).click();
    await expect(page.getByRole('heading', { name: '记体重' }).or(page.getByRole('dialog')).first()).toBeVisible();
  });

  test('timeline empty state: one title, one button that opens the journal sheet', async ({ page }) => {
    await install(page, { weights: [], journals: false });
    await page.goto('/review');
    await chip(page, '时间线').click();
    const empty = page.getByTestId('empty-timeline');
    await expect(empty.getByText('还没有记录', { exact: true })).toBeVisible();
    await expect(empty.getByRole('button')).toHaveCount(1);
    await empty.getByRole('button', { name: '写一条日志', exact: true }).click();
    await expect(page.getByRole('textbox').first()).toBeVisible();
  });

  test('shows 读取中… while trend and timeline load', async ({ page }) => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    await install(page, { weights: [], journals: false, holdTimelineMs: LOADING_DELAY_MS + 1500 });
    await page.route(/\/rest\/v1\/weight_records/, async (route) => {
      if (route.request().method() === 'GET') await gate;
      await route.fallback();
    });
    await page.goto('/review');
    await expect(page.getByText('读取中…', { exact: true })).toBeVisible();
    await expect(page.getByTestId('empty-trend')).toHaveCount(0);
    release();
    await expect(page.getByTestId('empty-trend')).toBeVisible();
    await expect(page.getByText('读取中…', { exact: true })).toHaveCount(0);

    await page.unroute(/\/rest\/v1\/weight_records/);
    await chip(page, '时间线').click();
    await expect(page.getByText('读取中…', { exact: true })).toBeVisible({ timeout: LOADING_DELAY_MS + 1000 });
    await expect(page.getByTestId('empty-timeline')).toBeVisible();
    await expect(page.getByText('读取中…', { exact: true })).toHaveCount(0);
  });

  for (const size of [
    { name: '390', width: 390, height: 844 },
    { name: '1280', width: 1280, height: 800 },
  ]) {
    test(`renders trend and timeline with data at ${size.name} wide`, async ({ page }) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const today = accountingDay();
      await install(page, { weights: [weightRow('w1', today, 71.4), weightRow('w2', today, 71.0, 20)], journals: true });
      await page.goto('/review');
      await expect(chip(page, '趋势')).toBeVisible();
      await expect(page.getByText('近 28 天走势')).toBeVisible();
      await expect(page.getByTestId('empty-trend')).toHaveCount(0);
      await expectNoSideScroll(page);
      await page.screenshot({ path: `review-shots/review-trend-${size.name}.png` });

      await chip(page, '时间线').click();
      await expect(page.getByText('回顾页的日志')).toBeVisible();
      await expect(page.getByTestId('empty-timeline')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '全部', exact: true })).toBeVisible();
      await expectNoSideScroll(page);
      await page.screenshot({ path: `review-shots/review-timeline-${size.name}.png` });
    });
  }

  test('reads no Studio data: the Studio chunk is not requested on either view', async ({ page }) => {
    const studio: string[] = [];
    page.on('request', (request) => {
      if (/\/_expo\/static\/js\/web\/studio-/.test(request.url())) studio.push(request.url());
    });
    await install(page, { weights: [], journals: false });
    await page.goto('/review');
    await expect(page.getByTestId('empty-trend')).toBeVisible();
    await chip(page, '时间线').click();
    await expect(page.getByTestId('empty-timeline')).toBeVisible();
    await page.waitForTimeout(500);
    expect(studio).toEqual([]);
  });

  test('is not in the bottom bar or the sidebar, and /trend and /timeline keep their own pages', async ({ page }) => {
    await install(page, { weights: [], journals: false });
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/');
      await expect(page.getByRole('button', { name: '今日', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '回顾', exact: true })).toHaveCount(0);
      await expect(page.getByRole('link', { name: '回顾', exact: true })).toHaveCount(0);
    }
    await page.goto('/trend');
    await expect(page.getByRole('heading', { name: '近 7 日' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '回顾' })).toHaveCount(0);
    await expect(page.getByTestId('empty-trend')).toHaveCount(0);
    await page.goto('/timeline');
    await expect(page.getByRole('heading', { name: '时间线' })).toBeVisible();
    await expect(page.getByRole('heading', { name: '回顾' })).toHaveCount(0);
    await expect(page.getByTestId('empty-timeline')).toHaveCount(0);
  });
});
