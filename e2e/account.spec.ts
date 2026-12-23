import { expect, test, type Page } from '@playwright/test';

import { reauthBeforeDeleteMessage } from '../src/core/account-policy';
import { brand } from '../src/config/brand';

const userId = '11111111-1111-4111-8111-111111111111';

function unsignedJwt(payload: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(payload)}.sig`;
}

function session(amrTimestamp: number) {
  return {
    access_token: unsignedJwt({
      sub: userId,
      email: 'yifeng@example.com',
      role: 'authenticated',
      exp: 4_000_000_000,
      amr: [{ method: 'otp', timestamp: amrTimestamp }],
    }),
    refresh_token: 'refresh-token',
    expires_at: 4_000_000_000,
    expires_in: 3_600,
    token_type: 'bearer',
    user: {
      id: userId,
      aud: 'authenticated',
      email: 'yifeng@example.com',
      app_metadata: { provider: 'email' },
      user_metadata: {},
      created_at: '2026-10-24T00:00:00.000Z',
    },
  };
}

async function signedIn(page: Page, amrTimestamp = Math.floor(Date.now() / 1000)) {
  await page.addInitScript((stored) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, session(amrTimestamp));
}

/**
 * Like signedIn, but writes the session only on the first load. signedIn re-seeds the token on every
 * navigation, so after a reload it would put the session back and hide whether the app cleared it.
 */
async function signedInOnce(page: Page) {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('e2e-g3-seeded') === '1') return;
    sessionStorage.setItem('e2e-g3-seeded', '1');
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, session(Math.floor(Date.now() / 1000)));
}

async function columnMaxWidth(page: Page, heading: string): Promise<number | null> {
  return page.getByRole('heading', { name: heading }).evaluate((node) => {
    let current: HTMLElement | null = node.parentElement;
    while (current) {
      const max = getComputedStyle(current).maxWidth;
      if (max.endsWith('px')) {
        const value = Number.parseFloat(max);
        if (value > 0 && value < 2000) return value;
      }
      current = current.parentElement;
    }
    return null;
  });
}

test('privacy policy is a narrow document with the contact address', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('/privacy');
  await expect(page.getByText('更新日期：2026年10月27日')).toBeVisible();
  await expect(page.getByRole('heading', { name: '隐私政策' })).toBeVisible();
  await expect(page.getByText('保存体重、训练组、学习记录', { exact: false })).toBeVisible();
  await expect(page.getByText('邮箱、显示名和头像', { exact: false }).first()).toBeVisible();
  await expect(page.getByText('个人资料目前只有日切时间这一项设置。')).toBeVisible();
  await expect(page.getByText('我们不出售数据，不展示广告，也不把你的数据发给任何人工智能服务。')).toBeVisible();
  await expect(page.getByText('前提是每种登录方式给出的是同一个邮箱', { exact: false })).toBeVisible();
  await expect(page.getByText('邮箱验证码、Google 和 GitHub', { exact: false })).toBeVisible();
  await expect(page.getByText('xgncf888@gmail.com')).toBeVisible();
  await expect(page.getByText(brand.displayName, { exact: false }).first()).toBeVisible();

  const body = page.getByText('我们不出售数据，不展示广告，也不把你的数据发给任何人工智能服务。');
  const type = await body.evaluate((node) => {
    const style = getComputedStyle(node);
    return { fontSize: style.fontSize, lineHeight: style.lineHeight };
  });
  expect(type.lineHeight).toBe('24px');
  expect(await columnMaxWidth(page, '隐私政策')).toBe(680);
});

test('account deletion requires 删除, then shows the deleted page', async ({ page }) => {
  await signedIn(page);
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/functions/v1/delete-account', async (route) => {
    await gate;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204, body: '' }));

  await page.goto('/');
  await page.getByRole('button', { name: '我的' }).click();
  const signOutBox = await page.getByRole('button', { name: '退出登录' }).boundingBox();
  const deleteBox = await page.getByRole('button', { name: '删除账号' }).boundingBox();
  expect(signOutBox).not.toBeNull();
  expect(deleteBox).not.toBeNull();
  expect(deleteBox!.y - (signOutBox!.y + signOutBox!.height)).toBeCloseTo(24, 0);
  const deleteColor = await page.getByRole('button', { name: '删除账号' }).evaluate((node) => {
    const label = node.querySelector('div') ?? node;
    return getComputedStyle(label).color;
  });
  expect(deleteColor).toBe('rgb(181, 51, 51)');
  await page.getByRole('button', { name: '删除账号' }).click();
  await expect(page.getByRole('heading', { name: '删除账号' })).toBeVisible();
  await expect(page.getByText('将删除你的体重记录。')).toBeVisible();
  await expect(page.getByText('将删除你的训练组。')).toBeVisible();
  await expect(page.getByText('将删除你的学习记录。')).toBeVisible();
  await expect(page.getByText('将删除你的个人资料，包括邮箱、显示名和头像。')).toBeVisible();
  await expect(page.getByText('删除后不能恢复。')).toBeVisible();
  await expect(page.getByText('xgncf888@gmail.com')).toBeVisible();

  const confirm = page.getByRole('textbox', { name: '确认' });
  const submit = page.getByRole('button', { name: '删除账号' });
  await expect(submit).toBeDisabled();
  await confirm.fill('删');
  await expect(submit).toBeDisabled();
  await confirm.fill('删除');
  await expect(submit).toBeEnabled();
  await expect(submit).toHaveCSS('background-color', 'rgb(181, 51, 51)');
  await submit.click();

  await expect(page.getByRole('heading', { name: '正在删除账号' })).toBeVisible();
  await expect(page.getByRole('progressbar', { name: '正在删除' })).toBeVisible();
  await expect(page.getByRole('button', { name: '取消' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '删除账号' })).toHaveCount(0);
  await page.goBack().catch(() => undefined);
  await expect(page.getByRole('heading', { name: '正在删除账号' })).toBeVisible();

  release();
  await expect(page.getByRole('heading', { name: '账号已删除' })).toBeVisible();
  await expect(page.getByText('你的记录已从星途中删除，数据库备份会在 30 天内清除')).toBeVisible();
  await page.getByRole('button', { name: '好的' }).click();
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  await expect(page.getByText('用邮箱登录')).toBeVisible();
});

test('a failed account deletion returns to the explanation', async ({ page }) => {
  await signedIn(page);
  await page.route('**/functions/v1/delete-account', (route) =>
    route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'delete_failed' }) }),
  );

  await page.goto('/');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '删除账号' }).click();
  await page.getByRole('textbox', { name: '确认' }).fill('删除');
  await page.getByRole('button', { name: '删除账号' }).click();
  await expect(page.getByRole('heading', { name: '删除账号' })).toBeVisible();
  await expect(page.getByText('删除失败，请重试')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '确认' })).toHaveValue('删除');
});

test('a stale sign-in explains reauth, and re-login returns to confirmation without deleting', async ({ page }) => {
  await signedIn(page, Math.floor(Date.now() / 1000) - 11 * 60);
  let deletes = 0;
  await page.route('**/functions/v1/delete-account', (route) => {
    deletes += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  await page.route('**/auth/v1/otp**', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{}' }),
  );
  await page.route('**/auth/v1/verify**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(session(Math.floor(Date.now() / 1000))),
    }),
  );

  await page.goto('/');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '删除账号' }).click();
  await expect(page.getByText(reauthBeforeDeleteMessage)).toBeVisible();
  await expect(page.getByRole('button', { name: '重新登录' })).toBeVisible();
  await expect(page.getByRole('button', { name: '取消' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: '确认' })).toHaveCount(0);
  await expect(page.getByText('删除失败，请重试')).toHaveCount(0);

  await page.getByRole('button', { name: '重新登录' }).click();
  await expect(page.getByText('验证码已发送至 yifeng@example.com')).toBeVisible();
  await page.getByRole('textbox', { name: '验证码' }).fill('123456');
  await page.getByRole('button', { name: '验证并进入' }).click();

  await expect(page.getByRole('textbox', { name: '确认' })).toBeVisible();
  await expect(page.getByText('将删除你的体重记录。')).toBeVisible();
  await expect(page.getByText(reauthBeforeDeleteMessage)).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '正在删除账号' })).toHaveCount(0);
  expect(deletes).toBe(0);
});

test('cancelling reauth keeps the person signed in', async ({ page }) => {
  await signedIn(page, Math.floor(Date.now() / 1000) - 11 * 60);
  await page.goto('/');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '删除账号' }).click();
  await page.getByRole('button', { name: '取消' }).click();
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
  await expect(page.getByText(reauthBeforeDeleteMessage)).toHaveCount(0);
});

test('a server reauth_required response shows the same explanation', async ({ page }) => {
  await signedIn(page);
  await page.route('**/functions/v1/delete-account', (route) =>
    route.fulfill({
      status: 403,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'reauth_required' }),
    }),
  );

  await page.goto('/');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '删除账号' }).click();
  await page.getByRole('textbox', { name: '确认' }).fill('删除');
  await page.getByRole('button', { name: '删除账号' }).click();
  await expect(page.getByText(reauthBeforeDeleteMessage)).toBeVisible();
  await expect(page.getByText('删除失败，请重试')).toHaveCount(0);
});

// ---- G3: after account deletion the device keeps no session token and none of A's account data ----

/** Keys sign-out must remove, spelled out here as the independent check (same list as account-data-sign-out.spec.ts). */
const G3_ACCOUNT_KEYS = [
  'viastela.bookkeeping.v1',
  'viastela.pledge_vault.v1',
  'viastela.time_capsules.v1',
  'viastela.sanctuary_stage.v1',
  'viastela.life_milestones.v1',
  'viastela.okr_objectives.v1',
  'viastela.daily_habits.v1',
  'viastela.timeblocks.v1',
  'viastela.mastery_goals.v1',
  'viastela.active_timer.v1',
  'viastela.studio-owner.v1',
  'viastela.wearable.telemetry.v1',
  'viastela.wearable.hr_history.v1',
  'viastela.wearable.grants.v1',
  'viastela.wearable.autosync_day.v1',
  'viastela.knowledge_graph.v1',
  'viastela.time_pricing.v1',
  'viastela.market.watchlist.v1',
  'viastela.market.finnhub_key.v1',
  'viastela.studio-outbox.v1.' + userId,
];

async function seedAccountData(page: Page) {
  await page.addInitScript(
    ({ keys, owner }) => {
      // Seed once only, so a reload cannot put A's data back after the cleanup.
      if (sessionStorage.getItem('e2e-g3-data-seeded') === '1') return;
      sessionStorage.setItem('e2e-g3-data-seeded', '1');
      for (const key of keys) {
        if (localStorage.getItem(key) !== null) continue;
        localStorage.setItem(key, key === 'viastela.studio-owner.v1' ? owner : JSON.stringify({ note: '甲账号本机数据' }));
      }
    },
    { keys: G3_ACCOUNT_KEYS, owner: userId },
  );
}

async function localStorageSnapshot(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const all: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key) all[key] = localStorage.getItem(key) ?? '';
    }
    return all;
  });
}

async function expectDeviceClean(page: Page, step: string) {
  const all = await localStorageSnapshot(page);
  expect(Object.keys(all).filter((key) => key.startsWith('sb-') && key.includes('auth-token')), step + ': session token').toEqual([]);
  expect(Object.keys(all).filter((key) => G3_ACCOUNT_KEYS.includes(key)), step + ': A account keys').toEqual([]);
  expect(Object.entries(all).filter(([, value]) => value.includes('甲账号本机数据')).map(([key]) => key), step + ': A markers').toEqual([]);
}

async function expectLoginPage(page: Page, step: string) {
  await expect(page.getByText('用邮箱登录'), step).toBeVisible();
  await expect(page.getByRole('button', { name: '退出登录' }), step + ': no signed-in control').toHaveCount(0);
  await expect(page.getByRole('button', { name: '我的' }), step + ': no signed-in tab').toHaveCount(0);
}

for (const logoutStatus of [204, 403, 500] as const) {
  test('G3: deletion, logout ' + logoutStatus + ', then 好的 clears the token and A account keys and stays on login after a reload', async ({ page }) => {
    await signedInOnce(page);
    await seedAccountData(page);
    await page.route('**/functions/v1/delete-account', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) }),
    );
    let logouts = 0;
    await page.route('**/auth/v1/logout**', (route) => {
      logouts += 1;
      if (logoutStatus === 204) return route.fulfill({ status: 204, body: '' });
      return route.fulfill({
        status: logoutStatus,
        contentType: 'application/json',
        body: JSON.stringify({ code: logoutStatus, msg: 'logout failed' }),
      });
    });

    await page.goto('/');
    await page.getByRole('button', { name: '我的' }).click();
    const before = await localStorageSnapshot(page);
    expect(G3_ACCOUNT_KEYS.filter((key) => before[key] === undefined)).toEqual([]);
    expect(Object.keys(before).some((key) => key.startsWith('sb-') && key.includes('auth-token'))).toBe(true);

    await page.getByRole('button', { name: '删除账号' }).click();
    await page.getByRole('textbox', { name: '确认' }).fill('删除');
    await page.getByRole('button', { name: '删除账号' }).click();
    await expect(page.getByRole('heading', { name: '账号已删除' })).toBeVisible();
    await page.getByRole('button', { name: '好的' }).click();

    await expectLoginPage(page, 'after 好的');
    await expect(page).toHaveURL(/\/login/);
    await expect.poll(() => logouts).toBeGreaterThan(0);
    await expectDeviceClean(page, 'after 好的');

    await page.reload();
    await expectLoginPage(page, 'after reload');
    await expect(page).toHaveURL(/\/login/);
    await expectDeviceClean(page, 'after reload');
  });
}

// ---- G5: an expired Google / GitHub session re-authenticates through that provider and returns to /account/delete ----

function oauthSession(provider: 'google' | 'github', amrTimestamp: number) {
  const base = session(amrTimestamp);
  return {
    ...base,
    access_token: unsignedJwt({
      sub: userId,
      email: 'yifeng@example.com',
      role: 'authenticated',
      exp: 4_000_000_000,
      amr: [{ method: 'oauth', provider, timestamp: amrTimestamp }],
    }),
    user: { ...base.user, app_metadata: { provider, providers: [provider] } },
  };
}

for (const provider of ['google', 'github'] as const) {
  test('G5: an expired ' + provider + ' session re-logs in via ' + provider + ' with redirect_to /account/delete and returns to confirmation without deleting', async ({ page }) => {
    const stale = Math.floor(Date.now() / 1000) - 11 * 60;
    await page.addInitScript(
      ({ old, fresh }) => {
        if (sessionStorage.getItem('e2e-g5-oauth-return') === '1') {
          sessionStorage.removeItem('e2e-g5-oauth-return');
          localStorage.setItem('sb-127-auth-token', JSON.stringify(fresh));
          return;
        }
        if (localStorage.getItem('sb-127-auth-token') === null && sessionStorage.getItem('e2e-g5-seeded') !== '1') {
          sessionStorage.setItem('e2e-g5-seeded', '1');
          localStorage.setItem('sb-127-auth-token', JSON.stringify(old));
        }
      },
      { old: oauthSession(provider, stale), fresh: oauthSession(provider, Math.floor(Date.now() / 1000)) },
    );
    let deletes = 0;
    await page.route('**/functions/v1/delete-account', (route) => {
      deletes += 1;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
    });
    const authorizeUrls: string[] = [];
    await page.route('**/auth/v1/authorize**', async (route) => {
      authorizeUrls.push(route.request().url());
      await route.fulfill({ status: 302, headers: { location: 'http://127.0.0.1:4173/account/delete' }, body: '' });
    });

    await page.goto('/');
    await page.getByRole('button', { name: '我的' }).click();
    await page.getByRole('button', { name: '删除账号' }).click();
    await expect(page.getByText(reauthBeforeDeleteMessage)).toBeVisible();
    await page.getByRole('button', { name: '重新登录' }).click();

    await expect.poll(() => authorizeUrls.length).toBe(1);
    const authorize = new URL(authorizeUrls[0]);
    expect(authorize.searchParams.get('provider')).toBe(provider);
    const redirectTo = authorize.searchParams.get('redirect_to') ?? '';
    expect(redirectTo.endsWith('/account/delete')).toBe(true);

    // Simulate the provider returning with a fresh sign-in on /account/delete.
    await page.evaluate(() => sessionStorage.setItem('e2e-g5-oauth-return', '1'));
    await page.goto('/account/delete');
    await expect(page.getByRole('heading', { name: '删除账号' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: '确认' })).toBeVisible();
    await expect(page.getByText('将删除你的体重记录。')).toBeVisible();
    await expect(page.getByText(reauthBeforeDeleteMessage)).toHaveCount(0);
    await expect(page.getByRole('heading', { name: '正在删除账号' })).toHaveCount(0);
    expect(deletes).toBe(0);
  });
}

// ---- G6: a failed deletion can be retried without re-entering the confirmation word ----

test('G6: a deletion that fails with 500, then succeeds, shows 账号已删除 after exactly 2 requests without re-entering 删除', async ({ page }) => {
  await signedIn(page);
  let deletes = 0;
  await page.route('**/functions/v1/delete-account', (route) => {
    deletes += 1;
    if (deletes === 1) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'delete_failed' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true }) });
  });
  await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204, body: '' }));

  await page.goto('/');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '删除账号' }).click();
  await page.getByRole('textbox', { name: '确认' }).fill('删除');
  await page.getByRole('button', { name: '删除账号' }).click();
  await expect(page.getByText('删除失败，请重试')).toBeVisible();
  await expect(page.getByRole('textbox', { name: '确认' })).toHaveValue('删除');
  expect(deletes).toBe(1);

  await page.getByRole('button', { name: '删除账号' }).click();
  await expect(page.getByRole('heading', { name: '账号已删除' })).toBeVisible();
  expect(deletes).toBe(2);
});
