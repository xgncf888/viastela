/**
 * /review: hidden page, trend and timeline behind one segmented switch. Made-up data only.
 * The page is not in the bottom bar or the sidebar, so every test opens it by URL.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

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

/**
 * The export's JS chunks by file name. Chunk names carry a hash and the Studio main chunk is called `index-<hash>.js`,
 * so a test cannot find a chunk by name; it finds it by what the chunk defines.
 */
function webChunks(): Map<string, string> {
  const dir = path.resolve(process.env.DIST_DIR ?? 'dist', '_expo/static/js/web');
  return new Map(
    readdirSync(dir)
      .filter((name) => name.endsWith('.js'))
      .map((name) => [name, readFileSync(path.join(dir, name), 'utf8')] as const),
  );
}

/**
 * The one chunk that `import('@/features/studio')` loads. Only the file that re-exports the Studio door
 * (src/features/studio/index.ts) defines these three exports; the lazy loaders in other chunks only read them.
 */
const STUDIO_DOOR_EXPORTS = [/defineProperty\([^,]+,"StudioHome"/, /defineProperty\([^,]+,"StudioOwnerCheck"/, /defineProperty\([^,]+,"studioSignOut"/];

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
    // The whole block is the empty state: no 7 rows of 「无记录」, no list card, no second title.
    await expect(page.getByText('无记录', { exact: true })).toHaveCount(0);
    await expect(page.getByText('近 7 日明细')).toHaveCount(0);
    await expect(page.getByText('近 28 天走势')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '近 7 日' })).toHaveCount(0);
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
    test(`renders trend and timeline with data at ${size.name} wide`, async ({ page }, testInfo) => {
      await page.setViewportSize({ width: size.width, height: size.height });
      const today = accountingDay();
      await install(page, { weights: [weightRow('w1', today, 71.4), weightRow('w2', today, 71.0, 20)], journals: true });
      await page.goto('/review');
      await expect(chip(page, '趋势')).toBeVisible();
      await expect(page.getByText('近 28 天走势')).toBeVisible();
      await expect(page.getByTestId('empty-trend')).toHaveCount(0);
      // One title: 「回顾」 plus the chips. No second big title under them.
      await expect(page.getByRole('heading', { name: '回顾' })).toBeVisible();
      await expect(page.getByRole('heading', { name: '近 7 日' })).toHaveCount(0);
      // The explanation wraps; it is not cut to one line with an ellipsis.
      const note = page.getByText('均重用每天最早的一笔。同一天更晚的记录是复测，不进均重。', { exact: true });
      await expect(note).toBeVisible();
      expect(await note.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await note.evaluate((el) => getComputedStyle(el).textOverflow)).not.toBe('ellipsis');
      // With a record the 7-day list still shows the days without one.
      await expect(page.getByText('无记录', { exact: true }).first()).toBeVisible();
      await expectNoSideScroll(page);
      await page.screenshot({ path: testInfo.outputPath(`review-trend-${size.name}.png`) });

      await chip(page, '时间线').click();
      await expect(page.getByText('回顾页的日志')).toBeVisible();
      await expect(page.getByTestId('empty-timeline')).toHaveCount(0);
      await expect(page.getByRole('button', { name: '全部', exact: true })).toBeVisible();
      await expect(page.getByRole('heading', { name: '时间线' })).toHaveCount(0);
      await expectNoSideScroll(page);
      await page.screenshot({ path: testInfo.outputPath(`review-timeline-${size.name}.png`) });
    });
  }

  /**
   * Not a request check: a signed-in session loads the Studio main chunk on every page (owner check and sync bridge in the
   * shell, see lazy-studio.tsx), /login and Today included, so a page cannot be told apart by that request. What the page
   * can and must not do is reach Studio itself, so this reads the export: the chunks that hold ReviewScreen (the /review
   * route chunk and the review door) must not point at the Studio main chunk or contain the Studio module.
   */
  test('the review chunks do not load or contain the Studio module', () => {
    const chunks = webChunks();
    const studioMain = [...chunks].filter(([, source]) => STUDIO_DOOR_EXPORTS.every((marker) => marker.test(source))).map(([name]) => name);
    // If the export has no Studio main chunk (or two), nothing below means anything, so fail here first.
    expect(studioMain, 'the Studio main chunk is not in dist').toHaveLength(1);
    const review = [...chunks].filter(([, source]) => source.includes('ReviewScreen'));
    expect(review.length, 'the /review route chunk and the review door should both be in dist').toBeGreaterThanOrEqual(2);
    const offenders = review
      .filter(([, source]) => source.includes(studioMain[0]!) || STUDIO_DOOR_EXPORTS.some((marker) => marker.test(source)))
      .map(([name]) => name);
    expect(offenders).toEqual([]);
  });

  test('reads no Studio data: the /studio route chunk is not requested on either view', async ({ page }) => {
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
