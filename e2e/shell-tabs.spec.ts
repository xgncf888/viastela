import { expect, test, type Page } from '@playwright/test';

import { installApi, signIn, weightRow, type StudyRow, type TrainingRow } from './session';

// The phone tab bar is five tabs with icons, Studio is an entry on 「我的」, and English mode has no Chinese on 今日.
// Every number and name here is made up.

const day = '2026-10-27';
const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;

test.use({ timezoneId: 'UTC' });

async function open(page: Page, path: string, width = 390, height = 844) {
  await page.setViewportSize({ width, height });
  await page.clock.install({ time: new Date(`${day}T09:00:00.000Z`) });
  await signIn(page);
  await installApi(page, { weights: [weightRow('w-1', day, 72.4)] });
  await page.goto(path);
}

test('the phone tab bar has exactly five tabs, each with an icon, and no 工作室 tab', async ({ page }) => {
  await open(page, '/');
  const names = ['今日', '资产', '趋势', '时间线', '我的'];
  for (const name of names) {
    const tab = page.getByRole('button', { name, exact: true });
    await expect(tab).toHaveCount(1);
    await expect(tab.locator('svg[data-component="NavIcon"]')).toHaveCount(1);
  }
  const bar = page.getByRole('button', { name: '今日', exact: true }).locator('xpath=../..');
  await expect(bar.getByRole('button')).toHaveCount(5);
  await expect(bar.getByRole('button', { name: /工作室/ })).toHaveCount(0);
  const box = await bar.boundingBox();
  expect(box?.height).toBeLessThanOrEqual(56 + 40);
});

test('「我的」 opens Studio from a one-row entry above the account card, and the Studio screens load on demand', async ({
  page,
}) => {
  await open(page, '/me');
  const entry = page.getByRole('button', { name: '工作室', exact: true });
  await expect(entry).toBeVisible();
  // The entry sits above the account card.
  const account = page.getByText('账户与记账偏好', { exact: true });
  const entryBox = await entry.boundingBox();
  const accountBox = await account.boundingBox();
  expect(entryBox!.y + entryBox!.height).toBeLessThanOrEqual(accountBox!.y);
  await entry.click();
  await expect(page).toHaveURL(/\/studio$/);
  for (const name of ['记账', '学习角', '浏览器', '健身']) {
    await expect(page.getByRole('button', { name: new RegExp('^' + name + ' ') })).toBeVisible();
  }
  // 「我的」 stays lit on the Studio home and on the Studio screens under it.
  await expect(page.getByRole('button', { name: '我的', exact: true })).toHaveAttribute('aria-selected', 'true');
  await page.getByRole('button', { name: /^学习角 / }).click();
  await expect(page).toHaveURL(/\/study$/);
  await expect(page.getByRole('button', { name: '我的', exact: true })).toHaveAttribute('aria-selected', 'true');
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 844 },
]) {
  test('「我的」 at ' + viewport.width + ': the Studio entry does not cover sign-out or delete account', async ({
    page,
  }) => {
    await open(page, '/me', viewport.width, viewport.height);
    const signOut = page.getByRole('button', { name: '退出登录', exact: true });
    const remove = page.getByRole('button', { name: '删除账号', exact: true });
    await signOut.scrollIntoViewIfNeeded();
    await expect(signOut).toBeVisible();
    await expect(remove).toBeVisible();
    // A real click lands on each button, not on whatever sits above it.
    for (const button of [signOut, remove]) {
      const hit = await button.evaluate((node) => {
        const box = node.getBoundingClientRect();
        const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
        return top !== null && node.contains(top);
      });
      expect(hit).toBe(true);
    }
  });
}

test('English mode: 今日 shows no Chinese, with weight, training and study logged', async ({ page }) => {
  const training: TrainingRow = {
    id: 't-1',
    exercise: 'Squat',
    reps: 8,
    weight_kg: 20,
    band_level: null,
    recorded_at: `${day}T07:00:00.000Z`,
    tz: 'UTC',
    local_day: day,
    updated_at: `${day}T07:00:00.000Z`,
  };
  const study: StudyRow = {
    id: 's-1',
    topic: 'Spanish',
    duration_minutes: 30,
    note: null,
    recorded_at: `${day}T08:00:00.000Z`,
    tz: 'UTC',
    local_day: day,
    updated_at: `${day}T08:00:00.000Z`,
  };
  await page.addInitScript(() => window.localStorage.setItem('viastela.locale.v1', 'en'));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.install({ time: new Date(`${day}T09:00:00.000Z`) });
  await signIn(page);
  await installApi(page, { weights: [weightRow('w-1', day, 72.4)], training: [training], study: [study] });
  await page.goto('/');
  await expect(page.getByText('Squat 1 set')).toBeVisible();
  await expect(page.getByText('Spanish 30 min')).toBeVisible();
  const seen = await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('[aria-label]')).map((node) => node.getAttribute('aria-label') ?? '');
    return [document.body.innerText, ...labels].join('\n');
  });
  expect(seen.match(new RegExp(CJK.source, 'g')) ?? [], seen).toEqual([]);
  await expect(page.getByRole('button', { name: 'Today', exact: true })).toBeVisible();
});
