/**
 * /review: hidden page, trend and timeline behind one segmented switch. Made-up data only.
 * The page is not in the bottom bar or the sidebar, so every test opens it by URL.
 *
 * Known limit of the Studio check ('the review chunks do not load or contain the Studio module'): it reads the export
 * and relies on `lazy-studio` (the only static holder of `import('@/features/studio')`) staying in `__common`. If Metro
 * ever moves `lazy-studio` out of `__common` into the review door, that test reports a false failure and has to be
 * changed. It does not turn silently green: it fails when it cannot find the one Studio main chunk or the review chunks.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { expect, test, type Page } from '@playwright/test';

import { LOADING_DELAY_MS } from '../src/lib/timing';
import { accountingDay, installApi, signIn, weightRow, type WeightRow } from './session';

test.use({ timezoneId: 'UTC' });
test.describe.configure({ timeout: 60_000 });

/**
 * The trend card title in the language the page is showing: 「近 28 天走势」, or "Last 28 days" in English.
 * Read from the stored locale, so a test that switches language waits for the title that language shows.
 */
async function trendTitle(page: Page): Promise<string> {
  const locale = await page.evaluate(() => window.localStorage.getItem('viastela.locale.v1'));
  return locale === 'en' ? 'Last 28 days' : '近 28 天走势';
}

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

const TREND_NOTE = '均重用每天最早的一笔。同一天更晚的记录是复测，不进均重。';

/** The recessed bar that holds the two segmented chips. */
function chipBar(page: Page) {
  return chip(page, '趋势').locator('xpath=..');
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

  test('trend empty state sits right under the switch, no blank line between', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await install(page, { weights: [], journals: false });
    await page.goto('/review');
    await expect(page.getByTestId('empty-trend')).toBeVisible();
    const bar = (await chipBar(page).boundingBox())!;
    const card = (await page.getByTestId('empty-trend').locator('xpath=..').boundingBox())!;
    expect(card.y - (bar.y + bar.height)).toBeLessThanOrEqual(28);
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
      const note = page.getByText(TREND_NOTE, { exact: true });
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
      // No blank line between the switch and the filter chips: one block gap (theme.space.lg = 24) and nothing more.
      const bar = (await chipBar(page).boundingBox())!;
      const filters = (await page.getByRole('button', { name: '全部', exact: true }).boundingBox())!;
      expect(filters.y - (bar.y + bar.height)).toBeLessThanOrEqual(28);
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

  test('a refresh and a failed refresh show beside the switch and move nothing (390 wide)', async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const today = accountingDay();
    await install(page, { weights: [weightRow('w1', today, 71.4)], journals: true });
    // Open the app first and move to /review inside it, so leaving and coming back is a real blur and focus.
    await page.goto('/');
    await expect(page.getByRole('button', { name: '今日', exact: true })).toBeVisible();
    const openReview = () =>
      page.evaluate(() => {
        history.pushState({}, '', '/review');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    await openReview();
    const note = page.getByText(TREND_NOTE, { exact: true });
    await expect(note).toBeVisible();
    await expect(page.getByText('近 28 天走势')).toBeVisible();
    const still = async () => ({
      note: await note.boundingBox(),
      bar: await chipBar(page).boundingBox(),
      card: await page.getByText('近 28 天走势').boundingBox(),
    });
    const before = await still();

    // Leave and come back: the trend refreshes in the background. Hold that request.
    let mode: 'idle' | 'hold' | 'fail' = 'idle';
    let release: () => void = () => {};
    let gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/rest\/v1\/weight_records/, async (route) => {
      if (route.request().method() !== 'GET' || mode === 'idle') return route.fallback();
      if (mode === 'fail') return route.fulfill({ status: 500, headers: cors, body: '{}' });
      await gate;
      return route.fallback();
    });
    const away = async (tab: '资产' | '我的') => {
      // The bottom bar highlights 今日 on /review, so go to another tab, not to 今日.
      await page.getByRole('button', { name: tab, exact: true }).click();
      await expect(page).not.toHaveURL(/\/review$/);
    };
    mode = 'hold';
    await away('资产');
    await openReview();
    const refreshing = page.getByText('正在更新…', { exact: true });
    await expect(refreshing).toBeVisible();
    expect(await still()).toEqual(before);
    // Beside the switch: same row, to its right.
    const status = (await refreshing.boundingBox())!;
    expect(status.x).toBeGreaterThanOrEqual(before.bar!.x + before.bar!.width);
    expect(status.y).toBeGreaterThanOrEqual(before.bar!.y - 4);
    expect(status.y + status.height).toBeLessThanOrEqual(before.bar!.y + before.bar!.height + 4);
    await page.screenshot({ path: testInfo.outputPath('trend-refreshing-390.png') });
    release();
    await expect(refreshing).toHaveCount(0);
    expect(await still()).toEqual(before);

    // A refresh that fails: the failure shows in the same place and the description stays.
    mode = 'fail';
    gate = new Promise<void>((resolve) => (release = resolve));
    await away('我的');
    await openReview();
    await expect(page.getByText(/更新失败/)).toBeVisible();
    await expect(note).toBeVisible();
    expect(await still()).toEqual(before);
    const failed = (await page.getByText(/更新失败/).boundingBox())!;
    expect(failed.x).toBeGreaterThanOrEqual(before.bar!.x + before.bar!.width);
    expect(failed.y + failed.height).toBeLessThanOrEqual(before.bar!.y + before.bar!.height + 4);
  });

  test('a timeline refresh shows beside the switch and the filter chips do not move (390 wide)', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await install(page, { weights: [], journals: true });
    await page.goto('/review');
    await chip(page, '时间线').click();
    await expect(page.getByText('回顾页的日志')).toBeVisible();
    const all = page.getByRole('button', { name: '全部', exact: true });
    const before = { all: await all.boundingBox(), bar: await chipBar(page).boundingBox() };
    // Switching the filter refreshes in the background; hold that request.
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/rest\/v1\/timeline/, async (route) => {
      if (route.request().method() === 'GET') await gate;
      await route.fallback();
    });
    await page.getByRole('button', { name: '日志', exact: true }).click();
    const refreshing = page.getByText('正在更新…', { exact: true });
    await expect(refreshing).toBeVisible();
    expect({ all: await all.boundingBox(), bar: await chipBar(page).boundingBox() }).toEqual(before);
    const status = (await refreshing.boundingBox())!;
    expect(status.x).toBeGreaterThanOrEqual(before.bar!.x + before.bar!.width);
    release();
    await expect(refreshing).toHaveCount(0);
    expect({ all: await all.boundingBox(), bar: await chipBar(page).boundingBox() }).toEqual(before);
  });


  for (const view of ['trend', 'timeline'] as const) {
    test(`320 wide, English, failed refresh: Retry is fully inside the viewport (${view})`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 844 });
      await page.addInitScript(() => localStorage.setItem('viastela.locale.v1', 'en'));
      const today = accountingDay();
      await install(page, { weights: [weightRow('w1', today, 71.4)], journals: true });
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
      const openReview = () =>
        page.evaluate(() => {
          history.pushState({}, '', '/review');
          window.dispatchEvent(new PopStateEvent('popstate'));
        });
      await openReview();
      await expect(page.getByText(await trendTitle(page), { exact: true })).toBeVisible();
      if (view === 'timeline') {
        await chip(page, 'Timeline' as '时间线').click();
        await expect(page.getByText('回顾页的日志')).toBeVisible();
        await page.route(/\/rest\/v1\/timeline/, (route) =>
          route.request().method() === 'GET' ? route.fulfill({ status: 500, headers: cors, body: '{}' }) : route.fallback(),
        );
        await page.getByRole('button', { name: '日志', exact: true }).click();
      } else {
        await page.route(/\/rest\/v1\/weight_records/, (route) =>
          route.request().method() === 'GET' ? route.fulfill({ status: 500, headers: cors, body: '{}' }) : route.fallback(),
        );
        await page.getByRole('button', { name: 'Assets', exact: true }).click();
        await expect(page).not.toHaveURL(/\/review$/);
        await openReview();
      }
      const retry = page.getByRole('button', { name: 'Retry', exact: true });
      await expect(retry).toBeVisible();
      const box = (await retry.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      // The visible word, not only the 44px target, is inside too.
      const textRight = await retry.evaluate((el) => {
        const range = document.createRange();
        range.selectNodeContents(el);
        return range.getBoundingClientRect().right;
      });
      expect(textRight).toBeLessThanOrEqual(320);
    });
  }

  test('English failure text keeps a space between "·" and Retry', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => localStorage.setItem('viastela.locale.v1', 'en'));
    const today = accountingDay();
    await install(page, { weights: [weightRow('w1', today, 71.4)], journals: true });
    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
    const openReview = () =>
      page.evaluate(() => {
        history.pushState({}, '', '/review');
        window.dispatchEvent(new PopStateEvent('popstate'));
      });
    await openReview();
    await expect(page.getByText(await trendTitle(page), { exact: true })).toBeVisible();
    await page.route(/\/rest\/v1\/weight_records/, (route) =>
      route.request().method() === 'GET' ? route.fulfill({ status: 500, headers: cors, body: '{}' }) : route.fallback(),
    );
    await page.getByRole('button', { name: 'Assets', exact: true }).click();
    await expect(page).not.toHaveURL(/\/review$/);
    await openReview();
    const lead = page.getByText(/Update failed/).first();
    await expect(lead).toBeVisible();
    // A trailing normal space is dropped when drawn, so the space has to be one the browser keeps, and it has to be
    // there: the gap between the end of "·" and the start of "Retry" is at least the width of a space.
    const gap = await lead.evaluate((el) => {
      const text = el.firstChild as Text;
      const dot = text.data.indexOf('·');
      const range = document.createRange();
      range.setStart(text, dot);
      range.setEnd(text, dot + 1);
      const dotRight = range.getBoundingClientRect().right;
      const retry = el.parentElement!.querySelector('[role="button"]')!;
      const retryRange = document.createRange();
      retryRange.selectNodeContents(retry);
      return { gap: retryRange.getBoundingClientRect().left - dotRight, tail: text.data.slice(dot + 1) };
    });
    expect(gap.tail === ' ' || gap.tail === '\u00a0').toBe(true);
    expect(gap.gap).toBeGreaterThanOrEqual(2.5);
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

  for (const where of ['/review', '/trend'] as const) {
    test(`the trend legend key is an SVG line with the plot line's dash (${where})`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const today = accountingDay();
      await install(page, { weights: [weightRow('w1', today, 71.4), weightRow('w2', today, 71.0, 20)], journals: true });
      await page.goto(where);
      await expect(page.getByText('近 28 天走势')).toBeVisible();
      const label = page.getByText('平滑趋势', { exact: true });
      await expect(label).toBeVisible();
      const key = label.locator('xpath=..');
      // The key is an <svg> (not a CSS border), and its line carries the same dash as the trend line of the plot.
      await expect(key.locator('svg')).toHaveCount(1);
      const legendDash = await key.locator('svg line').getAttribute('stroke-dasharray');
      const plot = page.locator('svg polyline[stroke-dasharray]').first();
      const plotDash = await plot.getAttribute('stroke-dasharray');
      const norm = (value: string | null) => (value ?? '').split(/[\s,]+/).filter(Boolean).join(' ');
      expect(norm(plotDash)).toBe('5 4');
      expect(norm(legendDash)).toBe(norm(plotDash));
      expect(await key.locator('svg line').getAttribute('stroke-width')).toBe(await plot.getAttribute('stroke-width'));
    });
  }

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
