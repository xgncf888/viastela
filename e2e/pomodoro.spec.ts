import { expect, test } from '@playwright/test';

import { waitForTodayLoaded } from './selectors';
import { installApi, signIn } from './session';

const DAY = '2026-12-17';

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

test('Today Pomodoro: keeps 记录 as sole solid button, counts down via wall clock, auto-logs study + time_blocks on finish, and supports break skip', async ({
  page,
}) => {
  await page.clock.install({ time: new Date(`${DAY}T09:00:00.000Z`) });
  await signIn(page);

  const studyPosts: string[] = [];
  const timeBlockPosts: string[] = [];

  await installApi(page, {
    weights: [],
    onStudyWrite: async (route) => {
      studyPosts.push(route.request().postData() ?? '');
      await route.fulfill({
        status: 201,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: '[]',
      });
    },
  });

  await page.route('**/rest/v1/time_blocks*', async (route) => {
    if (route.request().method() !== 'GET') {
      timeBlockPosts.push(route.request().postData() ?? '');
      await route.fulfill({
        status: 201,
        headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
        body: '[]',
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: '[]',
    });
  });

  await page.goto('/');
  await waitForTodayLoaded(page);

  // StudioSyncBridge confirms owner after 280ms; advance clock so Pomodoro card mounts cleanly.
  await page.clock.fastForward(500);
  const card = page.getByTestId('today-pomodoro-card');
  await expect(card).toBeVisible();

  // DESIGN.md §3.1: 「记录」 must remain the ONLY solid accent-filled (#D97757 -> rgb(217, 119, 87)) button on Today's first screen.
  const solidAccentButtons = await page.getByRole('button').evaluateAll((buttons) =>
    buttons
      .filter((button) => getComputedStyle(button).backgroundColor === 'rgb(217, 119, 87)')
      .map((button) => button.getAttribute('aria-label') ?? button.textContent),
  );
  expect(solidAccentButtons).toEqual(['记录']);

  // Start 25/5 Classic Pomodoro
  await card.getByRole('button', { name: '开始番茄 (25m)' }).click();
  await expect(card.getByText('25:00')).toBeVisible();
  await expect(card.getByText('计时中')).toBeVisible();

  // Pause after 5 minutes, verify wall-clock pause holds at 20:00
  await page.clock.fastForward(5 * 60 * 1000);
  await card.getByRole('button', { name: '暂停番茄' }).click();
  await expect(card.getByText('20:00')).toBeVisible();
  await expect(card.getByText('已暂停')).toBeVisible();

  // Resume and fast-forward remaining 20 minutes -> auto-settles focus & enters 5m short break
  await card.getByRole('button', { name: '继续番茄' }).click();
  await page.clock.fastForward(20 * 60 * 1000 + 1500);

  await expect(card.getByText('短休恢复')).toBeVisible();
  await expect(card.getByText('今日 1 个番茄 · 25 分钟')).toBeVisible();
  expect(studyPosts.length).toBe(1);
  expect(studyPosts[0]).toContain('"duration_minutes":25');
  await expect.poll(() => timeBlockPosts.length).toBeGreaterThanOrEqual(1);
  expect(timeBlockPosts.join('\n')).toContain('"duration_minutes":25');

  // Skip break returns cleanly to idle focus state while keeping today's Pomodoro count
  await card.getByRole('button', { name: '跳过休息' }).click();
  await expect(card.getByRole('button', { name: '开始番茄 (25m)' })).toBeVisible();
  await expect(card.getByText('今日 1 个番茄 · 25 分钟')).toBeVisible();
});

test('Record sheet -> 时间块: 1-tap 🍅 50/10 深度 launches Pomodoro countdown on Today', async ({ page }) => {
  await page.clock.install({ time: new Date(`${DAY}T10:00:00.000Z`) });
  await signIn(page);
  await installApi(page, { weights: [] });
  await page.goto('/');
  await waitForTodayLoaded(page);
  await page.clock.fastForward(500);

  await page.getByRole('button', { name: '记录', exact: true }).first().click();
  await page.getByRole('button', { name: '时间块' }).click();
  await page.getByRole('textbox', { name: '内容' }).fill('SGLang 架构复盘');
  await page.getByRole('button', { name: '🍅 50/10 深度' }).click();

  const card = page.getByTestId('today-pomodoro-card');
  await expect(card.getByText('50:00')).toBeVisible();
  await expect(card.getByText('SGLang 架构复盘 · 50 min')).toBeVisible();
});
