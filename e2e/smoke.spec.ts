import { expect, test } from '@playwright/test';

import { brand } from '../src/config/brand';
import { authSession, installApi, signIn } from './session';
import { closeRecordSheet, recordButton, recordSheetHeading, typeChip } from './selectors';

test('fresh browser visiting / redirects to /login', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  await expect(page.getByText('用邮箱登录')).toBeVisible();
});

test('signed-in user retains their own session after page reload', async ({ page }) => {
  await page.addInitScript((stored) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
    localStorage.setItem('viastela.local_mode', '1');
  }, authSession({ userId: '22222222-2222-4222-8222-222222222222', email: 'yifeng@example.com' }));
  await installApi(page, { weights: [] });

  await page.goto('/');
  await expect(page.getByText('今日').first()).toBeVisible();
  await page.reload();
  await expect(page.getByText('今日').first()).toBeVisible();
  await page.getByRole('button', { name: '我的' }).click();
  await expect(page.getByText('yifeng@example.com')).toBeVisible();
  await expect(page.getByText('未登录 · 数据仅存本机')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '退出本地模式' })).toHaveCount(0);
});

test('production build hides both entries, leaves fetch native, and ignores a bad stored config', async ({ page }) => {
  const secret = ['sb', 'secret', 'a'.repeat(24)].join('_');
  const remote: string[] = [];
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('evil.example') || url.includes('.supabase.co') || url.includes(':54321')) remote.push(url);
  });
  await page.addInitScript((key) => {
    localStorage.setItem('viastela.custom_supabase_url', 'http://evil.example');
    localStorage.setItem('viastela.custom_supabase_anon_key', key);
  }, secret);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('button', { name: '先不登录，直接用' })).toHaveCount(0);
  await expect(page.getByText('数据只存在这台设备上，不会同步。清除浏览器数据或卸载后无法恢复。')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '配置云端 Supabase 地址与 Key' })).toHaveCount(0);
  await expect(page.getByLabel('SUPABASE URL')).toHaveCount(0);
  await expect(page.getByLabel('SUPABASE ANON KEY')).toHaveCount(0);
  await expect(page.getByText('日记与资产')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '发送验证码' })).toBeVisible();
  const fetchText = await page.evaluate(() => Function.prototype.toString.call(window.fetch));
  expect(fetchText).toContain('[native code]');
  expect(remote).toEqual([]);
  const headBody = await (await page.request.get('/pwa-head.js')).text();
  expect(headBody).not.toContain('initPwaHead');
  expect(headBody).not.toContain('handleLocalRest');
  expect(headBody).not.toContain('window.fetch =');
  const html = await (await page.request.get('/')).text();
  expect(html.match(/pwa-head\.js/g) ?? []).toHaveLength(0);
});

test('an iOS standalone home-screen session stays on the cloud account', async ({ page }) => {
  await page.addInitScript((stored) => {
    Object.defineProperty(window.navigator, 'standalone', { configurable: true, get: () => true });
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
    localStorage.setItem('viastela.local_mode', '1');
  }, authSession({ email: 'yifeng@example.com' }));
  await installApi(page, { weights: [] });
  await page.goto('/');
  await expect(page.getByText('今日').first()).toBeVisible();
  await page.getByRole('button', { name: '我的' }).click();
  await expect(page.getByText('yifeng@example.com')).toBeVisible();
  await expect(page.getByText('未登录 · 数据仅存本机')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '退出本地模式' })).toHaveCount(0);
});

test('web build shows the email login screen', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/');
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  await expect(page.getByText('用邮箱登录')).toBeVisible();
  await expect(page.getByRole('button', { name: '使用 Google 登录' })).toBeVisible();
  await expect(page.getByRole('button', { name: '使用 GitHub 登录' })).toBeVisible();
  await expect(page.getByText('或', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '发送验证码' })).toBeVisible();

  const send = page.getByRole('button', { name: '发送验证码' });
  const privacy = page.getByRole('button', { name: '隐私政策' });
  await expect(privacy).toBeVisible();
  const sendBox = await send.boundingBox();
  const privacyBox = await privacy.boundingBox();
  expect(sendBox && privacyBox && privacyBox.y).toBeGreaterThan(sendBox.y);

  await send.click();
  await expect(page.getByText('请输入有效邮箱')).toBeVisible();
  await privacy.click();
  await expect(page.getByRole('heading', { name: '隐私政策' })).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test('an unknown path offers 回到今日 and opens Today', async ({ page }) => {
  await signIn(page);
  await installApi(page, { weights: [] });
  await page.goto('/does-not-exist');
  await expect(page.getByText('找不到这一页')).toBeVisible();
  const home = page.getByRole('button', { name: '回到今日' });
  await expect(home).toBeVisible();
  await home.click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('button', { name: '回到今日' })).toHaveCount(0);
  await expect(page.getByText('今天还没有记录', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '今日' })).toBeVisible();
});

test('a direct /account/delete load renders the app', async ({ page }) => {
  const response = await page.goto('/account/delete');
  expect(response?.status()).toBe(200);
  expect(response?.headers()['content-type'] ?? '').toContain('text/html');
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  await expect(page.getByText('用邮箱登录')).toBeVisible();
  await expect(page.getByText('NOT_FOUND')).toHaveCount(0);
});

test('starting Google sign-in disables GitHub and the email code button', async ({ page }) => {
  await page.route('**/auth/v1/authorize**', async (route) => {
    await route.abort('aborted');
  });
  await page.goto('/');
  await page.getByRole('button', { name: '使用 Google 登录' }).click();
  await expect(page.getByRole('button', { name: '使用 Google 登录' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '使用 GitHub 登录' })).toBeDisabled();
  await expect(page.getByRole('button', { name: '发送验证码' })).toBeDisabled();
});

test('a failed provider return keeps the email and clears the error from the URL', async ({ page }) => {
  await page.addInitScript(() => {
    sessionStorage.setItem('login-email', 'yifeng@example.com');
  });
  await page.goto('/?error=access_denied');
  const banner = page.getByRole('alert');
  await expect(banner).toHaveCount(1);
  await expect(banner.getByText('登录没有完成，请重试', { exact: true })).toBeVisible();
  await expect(banner.getByRole('button', { name: '关闭提示' })).toBeVisible();
  await expect(banner.getByText('知道了', { exact: true })).toBeVisible();
  await expect(banner).toHaveCSS('background-color', 'rgb(248, 238, 235)');
  const bannerBox = await banner.boundingBox();
  const googleBox = await page.getByRole('button', { name: '使用 Google 登录' }).boundingBox();
  expect(bannerBox && googleBox && bannerBox.y + bannerBox.height).toBeLessThanOrEqual(googleBox.y);
  await expect(page.getByLabel('邮箱')).toHaveValue('yifeng@example.com');
  await expect.poll(() => new URL(page.url()).searchParams.has('error')).toBe(false);
});

test('a failed provider return shows the alert once and a reload drops it', async ({ page }) => {
  await page.goto('/?error=access_denied');
  const banner = page.getByRole('alert');
  await expect(banner).toHaveCount(1);
  await expect(banner.getByText('登录没有完成，请重试', { exact: true })).toBeVisible();
  await expect(banner.getByRole('button', { name: '关闭提示' })).toBeVisible();
  await expect.poll(() => new URL(page.url()).searchParams.has('error')).toBe(false);
  await page.reload();
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  await expect(page.getByText('登录没有完成，请重试')).toHaveCount(0);
});

test('email sign-in after a provider failure shows no error after sign-out', async ({ page }) => {
  const otpBodies: Record<string, unknown>[] = [];
  const verifyBodies: Record<string, unknown>[] = [];
  await installApi(page, { weights: [] });
  await page.route('**/auth/v1/otp**', async (route) => {
    if (route.request().method() === 'POST') otpBodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route('**/auth/v1/verify**', async (route) => {
    if (route.request().method() === 'POST') verifyBodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authSession()) });
  });
  await page.goto('/?error=access_denied');
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.getByRole('alert').getByText('登录没有完成，请重试', { exact: true })).toBeVisible();
  await expect(page.getByRole('alert').getByRole('button', { name: '关闭提示' })).toBeVisible();
  await page.getByRole('textbox', { name: '邮箱' }).fill('yifeng@example.com');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await expect.poll(() => otpBodies[0]).toMatchObject({ email: 'yifeng@example.com', create_user: true });
  await expect(page.getByRole('heading', { name: '验证码已发送，请查收邮箱' })).toBeVisible();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
  await expect
    .poll(() => verifyBodies[0])
    .toMatchObject({ email: 'yifeng@example.com', token: '123456', type: 'email' });
  await expect(page.getByText('今日').first()).toBeVisible();
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  await expect(page.getByText('登录没有完成，请重试')).toHaveCount(0);
});

test('signed-in shell switches tabs and opens the record sheet', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await signIn(page);
  await installApi(page, { weights: [] });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await expect(page.getByText('今日').first()).toBeVisible();
  await expect(page.getByText('今天还没有记录', { exact: true })).toBeVisible();

  await recordButton(page).click();
  await expect(recordSheetHeading(page)).toBeVisible();
  await expect(typeChip(page, '训练')).toBeVisible();
  await typeChip(page, '学习').click();
  await expect(page.getByRole('textbox', { name: '主题' })).toBeVisible();
  await typeChip(page, '时间块').click();
  await expect(page.getByText('即将推出')).toBeVisible();
  await closeRecordSheet(page).click();

  await page.getByRole('button', { name: '趋势' }).click();
  await expect(page.getByRole('heading', { name: '近 7 日' })).toBeVisible();
  await page.getByRole('button', { name: '我的' }).click();
  await expect(page.getByText('日切时间')).toBeVisible();
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole('heading', { name: brand.displayName })).toBeVisible();
  expect(pageErrors).toEqual([]);
});
