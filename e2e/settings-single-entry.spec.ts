import { expect, test, type Page } from '@playwright/test';

import { installApi, signIn, weightRow } from './session';

// Theme and language have one on-screen home: 「我的 › 设置」. The page header pills (「黑金 ⇄ 暖色」「中/EN」) and the
// sidebar footer (「暖色」「EN」) are gone. ⌘T, ⌥L and the ⌘P commands are not on-screen switches and stay.
// Storage keys are the ones main already uses. Every number and name here is made up.

const day = '2026-10-27';
const THEME_KEY = 'viastela.theme_mode.v4';
const LOCALE_KEY = 'viastela.locale.v1';
const THEME_SWITCH = /^(暖纸|暗金|Warm|Gold)$|暖色|黑金|切换主题|Toggle theme|切换暖色调/;
const LANGUAGE_SWITCH = /^(中文|English|EN|中)$|中\/EN|EN\/中|切换语言|切换中英文|Switch language|Switch ZH/;
const ROUTES = ['/', '/assets', '/trend', '/timeline', '/me', '/reminders', '/studio', '/ledger', '/study', '/browser', '/fitness'];

test.use({ timezoneId: 'UTC' });

async function open(page: Page, path: string, width: number) {
  await page.setViewportSize({ width, height: 844 });
  await page.clock.install({ time: new Date(`${day}T09:00:00.000Z`) });
  await signIn(page);
  await installApi(page, { weights: [weightRow('w-1', day, 72.4)] });
  await page.goto(path);
}

async function visibleCount(page: Page, name: RegExp): Promise<number> {
  const buttons = page.getByRole('button', { name });
  let visible = 0;
  for (const button of await buttons.all()) {
    if (await button.isVisible()) visible += 1;
  }
  return visible;
}

async function settledNav(page: Page) {
  await expect(page.getByRole('button', { name: /^(我的|Me)$/ }).first()).toBeVisible();
  // Studio screens load on demand; give the header bar time to mount before counting.
  await page.waitForTimeout(800);
}

for (const width of [390, 1280]) {
  test(`at ${width}: theme and language switches show only on 「我的 › 设置」, once each`, async ({ page }) => {
    await open(page, '/', width);
    for (const path of ROUTES) {
      await page.goto(path);
      await settledNav(page);
      const theme = await visibleCount(page, THEME_SWITCH);
      const language = await visibleCount(page, LANGUAGE_SWITCH);
      if (path === '/me') {
        // One segmented group each: 暖纸 | 暗金 and 中文 | English, inside the 设置 card.
        const settings = page.getByText('设置', { exact: true });
        await settings.scrollIntoViewIfNeeded();
        await expect(settings).toHaveCount(1);
        expect(theme, path).toBe(2);
        expect(language, path).toBe(2);
        await expect(page.getByRole('button', { name: '暖纸', exact: true })).toHaveCount(1);
        await expect(page.getByRole('button', { name: '中文', exact: true })).toHaveCount(1);
      } else {
        expect(theme, path).toBe(0);
        expect(language, path).toBe(0);
      }
    }
  });
}

test('「我的 › 设置」: switching applies to the whole app at once and survives a reload', async ({ page }) => {
  await open(page, '/me', 1280);
  await expect(page.getByRole('button', { name: '暖纸', exact: true })).toHaveAttribute('aria-selected', 'true');
  // Not signing out: the shared Chip lock must not catch these (Nina).
  for (const name of ['暖纸', '暗金', '中文', 'English']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeEnabled();
  }
  await page.getByRole('button', { name: '暗金', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(await page.evaluate((key) => localStorage.getItem(key), THEME_KEY)).toBe('dark');

  await page.getByRole('button', { name: 'English', exact: true }).click();
  await expect(page.getByText('Settings', { exact: true })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), LOCALE_KEY)).toBe('en');

  // Another screen picks both up without a reload.
  await page.getByRole('button', { name: 'Today', exact: true }).first().click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Today', exact: true }).first()).toBeVisible();

  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByRole('button', { name: 'Today', exact: true }).first()).toBeVisible();
  await page.goto('/me');
  await expect(page.getByRole('button', { name: 'Gold', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'English', exact: true })).toHaveAttribute('aria-selected', 'true');

  // Back to the defaults from the same place.
  await page.getByRole('button', { name: 'Warm', exact: true }).click();
  await page.getByRole('button', { name: '中文', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.getByText('设置', { exact: true })).toBeVisible();
});

test('upgrade: theme and language saved under the existing keys before this change still apply', async ({ page }) => {
  // What main wrote through the old header and sidebar switches.
  await page.addInitScript(
    ([themeKey, localeKey]) => {
      if (sessionStorage.getItem('seeded')) return;
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem(themeKey, 'dark');
      localStorage.setItem(localeKey, 'en');
    },
    [THEME_KEY, LOCALE_KEY],
  );
  await open(page, '/me', 390);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.getByText('Settings', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Gold', exact: true })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'English', exact: true })).toHaveAttribute('aria-selected', 'true');
  // No new key appears; the old ones keep their values.
  const keys = await page.evaluate(() => Object.keys(localStorage).filter((key) => /theme|locale/i.test(key)).sort());
  expect(keys).toEqual([LOCALE_KEY, THEME_KEY].sort());
});

test('⌘T and ⌥L still switch theme and language without an on-screen switch', async ({ page }) => {
  await open(page, '/', 1280);
  await expect(page.getByRole('button', { name: '今日', exact: true }).first()).toBeVisible();
  await page.keyboard.press('ControlOrMeta+t');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.keyboard.press('Alt+l');
  await expect(page.getByRole('button', { name: 'Today', exact: true }).first()).toBeVisible();
});
