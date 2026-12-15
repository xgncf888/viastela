import { expect, test, type Page, type Route } from '@playwright/test';

import { authSession, installApi } from './session';
import { recordButton, waitForTodayLoaded } from './selectors';

test.describe.configure({ timeout: 60_000 });
test.use({ actionTimeout: 8_000 });

const json = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };

async function broadcastAuthEvent(page: Page, event: string, session: unknown): Promise<void> {
  // Supabase's cross-tab channel: the client re-emits the event to onAuthStateChange, like a refresh would.
  await page.evaluate(
    ({ name, payload }) => {
      const channel = new BroadcastChannel('sb-127-auth-token');
      channel.postMessage({ event: name, session: payload });
      channel.close();
    },
    { name: event, payload: session },
  );
}

test('a weigh-in that failed with 503 sits in the record outbox: 退出登录 is blocked until it is pushed', async ({ page }) => {
  const writes: string[] = [];
  let failWrites = true;
  let attempts = 0;
  let slowFailure = false;
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('e2e-seeded') === '1') return;
    sessionStorage.setItem('e2e-seeded', '1');
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, authSession());
  await installApi(page, {
    weights: [],
    onWrite: async (route: Route) => {
      attempts += 1;
      if (failWrites) {
        if (slowFailure) await new Promise((resolve) => setTimeout(resolve, 1_500));
        await route.fulfill({ status: 503, headers: json, body: JSON.stringify({ message: 'Simulated outage' }) });
        return;
      }
      writes.push(route.request().postData() ?? '');
      await route.fulfill({ status: 201, headers: json, body: '[]' });
    },
  });
  await page.route('**/auth/v1/logout**', async (route) => {
    await route.fulfill({ status: 204, body: '' });
  });

  await page.goto('/');
  await waitForTodayLoaded(page);
  await recordButton(page).click();
  await page.getByRole('textbox', { name: '体重（kg）' }).fill('72.4');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('未保存 ·', { exact: true })).toBeVisible();

  expect(attempts).toBe(1);

  // While the one pre-sign-out push runs, the button reads 正在同步… and ignores further presses.
  slowFailure = true;
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();
  const syncing = page.getByRole('button', { name: '正在同步…' });
  await expect(syncing).toBeVisible();
  await expect(syncing).toBeDisabled();
  await syncing.click({ force: true });
  await expect(page.getByRole('heading', { name: '还有 1 条没同步' })).toBeVisible();
  expect(attempts).toBe(2);
  await page.getByRole('button', { name: '先不退出', exact: true }).click();
  await expect(page.getByRole('heading', { name: '还有 1 条没同步' })).toHaveCount(0);
  await expect(page).toHaveURL(/\/me$/);
  expect(writes).toEqual([]);

  // Network back: the pre-sign-out push writes the weigh-in once, then signs out.
  failWrites = false;
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page).toHaveURL(/\/login$/);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain('72.4');
});

test('after 重新登录, a token refresh of the old session keeps /login and does not touch session state', async ({ page }) => {
  const writes: string[] = [];
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('e2e-seeded') === '1') return;
    sessionStorage.setItem('e2e-seeded', '1');
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, authSession());
  await installApi(page, {
    weights: [],
    onWrite: async (route: Route) => {
      writes.push(route.request().postData() ?? '');
      await route.fulfill({ status: 201, headers: json, body: '[]' });
    },
  });
  await page.route('**/auth/v1/otp**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route('**/auth/v1/verify**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authSession()) });
  });

  await page.goto('/');
  await waitForTodayLoaded(page);
  await page.evaluate(() => localStorage.removeItem('sb-127-auth-token'));
  await recordButton(page).click();
  await page.getByRole('textbox', { name: '体重（kg）' }).fill('72.4');
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('未保存 ·', { exact: true })).toBeVisible();
  await expect(page.getByText('登录已过期，记录还没保存')).toBeVisible();

  // A refresh while the expired banner shows does not clear it.
  await broadcastAuthEvent(page, 'TOKEN_REFRESHED', authSession());
  await page.waitForTimeout(300);
  await expect(page.getByText('登录已过期，记录还没保存')).toBeVisible();

  await page.getByRole('button', { name: '重新登录', exact: true }).click();
  await expect(page).toHaveURL(/\/login\?reason=expired$/);
  await expect(page.getByText('登录已过期，请重新登录。', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '‹ 返回', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '使用 Google 登录' })).toBeVisible();

  // The old in-memory session is re-emitted (refresh / focus re-check): stay on /login.
  await broadcastAuthEvent(page, 'TOKEN_REFRESHED', authSession());
  await broadcastAuthEvent(page, 'SIGNED_IN', authSession());
  await page.waitForTimeout(800);
  await expect(page).toHaveURL(/\/login\?reason=expired$/);
  await expect(page.getByRole('button', { name: '使用 Google 登录' })).toBeVisible();
  expect(writes).toEqual([]);

  // A completed sign-in (same account, email code) returns to Today with the unsaved row intact.
  await page.getByRole('textbox', { name: '邮箱' }).fill('yifeng@example.com');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
  await waitForTodayLoaded(page);
  await expect(page.getByText('未保存 ·', { exact: true })).toHaveCount(1);
  await expect(page.getByText('登录已过期，记录还没保存')).toHaveCount(0);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect.poll(() => writes.length).toBe(1);
  await expect(page.getByText('未保存 ·', { exact: true })).toHaveCount(0);
});
