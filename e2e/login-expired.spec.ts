import { expect, test, type Page } from '@playwright/test';

import { authSession, installApi } from './session';
import { waitForTodayLoaded } from './selectors';

test.describe.configure({ timeout: 60_000 });
test.use({ actionTimeout: 8_000 });

const json = { 'access-control-allow-origin': '*', 'content-type': 'application/json' };
const EXPIRED_ZH = '登录已过期，请重新登录。';
const EXPIRED_EN = 'Your session expired. Please sign in again.';
const BACK = { name: '‹ 返回', exact: true } as const;

/** Signed out, with the auth endpoints mocked so an email code signs in. */
async function signedOutApi(page: Page): Promise<void> {
  await installApi(page, { weights: [] });
  await page.route('**/auth/v1/verify**', async (route) => {
    await route.fulfill({ status: 200, headers: json, body: JSON.stringify(authSession()) });
  });
}

async function signInWithCode(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: '邮箱' }).fill('yifeng@example.com');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
}

/**
 * A page whose navigation stack is [privacy, login]. The app has no link from the privacy policy to /login, so the
 * test asks the privacy screen's own navigation object to go there, the same call a real in-app link would make.
 */
async function openLoginFromPrivacy(page: Page, params?: Record<string, string>): Promise<void> {
  await page.goto('/privacy');
  await expect(page.getByRole('heading', { name: '隐私政策' })).toBeVisible();
  const moved = await page.evaluate((routeParams) => {
    const heading = document.querySelector('[role=heading]') as HTMLElement | null;
    const key = heading ? Object.keys(heading).find((name) => name.startsWith('__reactFiber$')) : undefined;
    let fiber = heading && key ? (heading as unknown as Record<string, any>)[key] : null;
    while (fiber) {
      const nav = fiber.memoizedProps?.navigation;
      if (nav && typeof nav.navigate === 'function') {
        nav.navigate('login', routeParams);
        return true;
      }
      fiber = fiber.return;
    }
    return false;
  }, params);
  expect(moved).toBe(true);
  await expect(page.getByRole('button', { name: '发送验证码' })).toBeVisible();
}

test('the notice shows for reason=expired exactly, with the exact copy, and nothing else does', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await signedOutApi(page);

  await page.goto('/login');
  await expect(page.getByRole('button', { name: '发送验证码' })).toBeVisible();
  await expect(page.getByText(EXPIRED_ZH)).toHaveCount(0);

  for (const other of ['reason=other', 'reason=Expired', 'reason=', 'reason=expired&reason=x']) {
    await page.goto(`/login?${other}`);
    await expect(page.getByRole('button', { name: '发送验证码' })).toBeVisible();
    await expect(page.getByText(EXPIRED_ZH)).toHaveCount(0);
  }

  await page.goto('/login?reason=expired');
  await expect(page.getByText(EXPIRED_ZH, { exact: true })).toBeVisible();
  await expect(page.getByText('知道了')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test('English copy is exact, for the notice and the back button', async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('viastela.locale.v1', 'en'));
  await signedOutApi(page);
  await page.goto('/login?reason=expired');
  await expect(page.getByText(EXPIRED_EN, { exact: true })).toBeVisible();
  await expect(page.getByText(EXPIRED_ZH)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '‹ Back', exact: true })).toHaveCount(0);

  await openLoginFromPrivacy(page);
  await expect(page.getByRole('button', { name: '‹ Back', exact: true })).toBeVisible();
});

test('an expired session never offers 「返回」; a plain first visit does not either', async ({ page }) => {
  await signedOutApi(page);
  await page.goto('/login?reason=expired');
  await expect(page.getByText(EXPIRED_ZH)).toBeVisible();
  await expect(page.getByRole('button', BACK)).toHaveCount(0);
  await page.goto('/login');
  await expect(page.getByRole('button', { name: '发送验证码' })).toBeVisible();
  await expect(page.getByRole('button', BACK)).toHaveCount(0);

  // Even with somewhere to go back to, an expired login does not offer it.
  await openLoginFromPrivacy(page, { reason: 'expired' });
  await expect(page.getByText(EXPIRED_ZH)).toBeVisible();
  await expect(page.getByRole('button', BACK)).toHaveCount(0);
});

test('from the privacy policy, 「‹ 返回」 shows top-left, goes back to it, and does not loop', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signedOutApi(page);
  await openLoginFromPrivacy(page);
  const back = page.getByRole('button', BACK);
  await expect(back).toBeVisible();
  const box = await back.boundingBox();
  expect(box && box.x < 80 && box.y < 80).toBe(true);
  await expect(page.getByText(EXPIRED_ZH)).toHaveCount(0);

  await back.click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { name: '隐私政策' })).toBeVisible();
  await expect(page.getByRole('button', { name: '发送验证码' })).toHaveCount(0);
});

test('Tab goes through the form first and reaches 「返回」 last; the login button is the only solid one', async ({ page }) => {
  await signedOutApi(page);
  await openLoginFromPrivacy(page);
  await expect(page.getByRole('button', BACK)).toBeVisible();

  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return '';
      return el.getAttribute('aria-label') ?? el.getAttribute('placeholder') ?? el.textContent ?? el.tagName;
    });
  const order: string[] = [];
  await page.locator('body').click({ position: { x: 1, y: 1 } });
  for (let step = 0; step < 14 && order[order.length - 1] !== '‹ 返回'; step += 1) {
    await page.keyboard.press('Tab');
    const label = await focused();
    if (label) order.push(label);
  }
  // 「返回」 is reached, and only after every control of the form.
  expect(order[order.length - 1]).toBe('‹ 返回');
  expect(order.filter((label) => label === '‹ 返回')).toHaveLength(1);
  for (const label of ['使用 Google 登录', '使用 GitHub 登录', '邮箱', '发送验证码', '隐私政策']) {
    expect(order).toContain(label);
  }
  // Nothing new comes after it: the next Tab leaves the page or wraps to the first stop.
  await page.keyboard.press('Tab');
  expect([order[0], '']).toContain(await focused());

  const solid = await page.getByRole('button').evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const color = getComputedStyle(button).backgroundColor;
        return color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent';
      })
      .map((button) => button.getAttribute('aria-label') ?? button.textContent),
  );
  expect(solid).toEqual(['发送验证码']);
});

test('the expired page has exactly one solid button', async ({ page }) => {
  await signedOutApi(page);
  await page.goto('/login?reason=expired');
  await expect(page.getByText(EXPIRED_ZH)).toBeVisible();
  const solid = await page.getByRole('button').evaluateAll((buttons) =>
    buttons
      .filter((button) => {
        const color = getComputedStyle(button).backgroundColor;
        return color !== 'rgba(0, 0, 0, 0)' && color !== 'transparent';
      })
      .map((button) => button.getAttribute('aria-label') ?? button.textContent),
  );
  expect(solid).toEqual(['发送验证码']);
});

test('after signing in again, the person returns to the page they were on; with none, to Today', async ({ page }) => {
  await signedOutApi(page);
  await page.goto('/login?reason=expired&next=%2Ftimeline');
  await expect(page.getByText(EXPIRED_ZH)).toBeVisible();
  await signInWithCode(page);
  await expect(page).toHaveURL(/\/timeline$/);
  await expect(page.getByText(EXPIRED_ZH)).toHaveCount(0);
  expect(await page.evaluate(() => sessionStorage.getItem('login-return'))).toBeNull();
});

for (const [name, next] of [
  ['protocol-relative', '//evil.example'],
  ['absolute', 'https://evil.example/x'],
  ['javascript:', 'javascript:alert(1)'],
  ['backslash', '/\\evil.example'],
  ['login itself', '/login'],
  ['login with query', '/login?reason=expired'],
] as const) {
  test(`an unsafe return path (${name}) falls back to Today`, async ({ page }) => {
    await signedOutApi(page);
    await page.goto(`/login?reason=expired&next=${encodeURIComponent(next)}`);
    await expect(page.getByText(EXPIRED_ZH)).toBeVisible();
    await signInWithCode(page);
    await waitForTodayLoaded(page);
    expect(new URL(page.url()).origin).toBe('http://127.0.0.1:4173');
    expect(new URL(page.url()).pathname).toBe('/');
  });
}

test.describe('web OAuth round trip (full-page redirect away and back)', () => {
  async function mockOAuth(page: Page): Promise<void> {
    await signedOutApi(page);
    // On return the page loads signed in, the way a completed OAuth leaves the browser.
    await page.addInitScript((stored) => {
      if (sessionStorage.getItem('e2e-oauth-return') !== '1') return;
      sessionStorage.removeItem('e2e-oauth-return');
      localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
    }, authSession());
    await page.route('**/auth/v1/authorize**', async (route) => {
      expect(route.request().url()).not.toContain('timeline');
      expect(route.request().url()).not.toContain('login-return');
      await route.fulfill({ status: 302, headers: { location: 'http://127.0.0.1:4173/' }, body: '' });
    });
  }

  test('the original page is kept in sessionStorage, not in redirectTo, and used once', async ({ page }) => {
    await mockOAuth(page);
    await page.goto('/login?reason=expired&next=%2Ftimeline');
    await expect(page.getByText(EXPIRED_ZH)).toBeVisible();
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('login-return'))).toMatch(/\/timeline$/);
    await page.evaluate(() => sessionStorage.setItem('e2e-oauth-return', '1'));
    await page.getByRole('button', { name: '使用 Google 登录' }).click();
    await expect(page).toHaveURL(/\/timeline$/);
    await expect(page.getByText(EXPIRED_ZH)).toHaveCount(0);
    expect(await page.evaluate(() => sessionStorage.getItem('login-return'))).toBeNull();
  });

  test('a stored value tampered with during the round trip is ignored: Today, and it is deleted', async ({ page }) => {
    await mockOAuth(page);
    await page.goto('/login?reason=expired');
    await page.evaluate(() => {
      sessionStorage.setItem('login-return', `${Date.now()}//evil.example`);
      sessionStorage.setItem('e2e-oauth-return', '1');
    });
    await page.getByRole('button', { name: '使用 Google 登录' }).click();
    await waitForTodayLoaded(page);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await page.evaluate(() => sessionStorage.getItem('login-return'))).toBeNull();
  });
});

test.describe('the LoginReturnUi chunk fails to load', () => {
  // A service worker would serve the chunk and skip page.route, so the block would not bite.
  test.use({ serviceWorkers: 'block' });

  const entries = [
    ['reason=expired', '/login?reason=expired'],
    ['?next=', '/login?reason=expired&next=%2Ftimeline'],
  ] as const;

  async function blockChunk(page: Page, errors: string[]): Promise<{ aborted: () => number }> {
    let aborted = 0;
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/LoginReturnUi-*.js', async (route) => {
      aborted += 1;
      await route.abort();
    });
    return { aborted: () => aborted };
  }

  /** The form works and the email code signs in, landing on Today (the return path lived in the blocked chunk). */
  async function expectFormWorksAndSignsInToToday(page: Page, errors: string[]): Promise<void> {
    await expect(page.getByRole('textbox', { name: '邮箱' })).toBeVisible();
    await expect(page.getByRole('button', { name: '使用 Google 登录' })).toBeVisible();
    await expect(page.getByRole('button', { name: '使用 GitHub 登录' })).toBeVisible();
    await expect(page.getByRole('button', { name: '发送验证码' })).toBeVisible();
    await expect(page.getByText(EXPIRED_ZH)).toHaveCount(0);
    await expect(page.getByRole('button', BACK)).toHaveCount(0);
    await expect(page.getByRole('alert')).toHaveCount(0);
    await signInWithCode(page);
    await waitForTodayLoaded(page);
    expect(new URL(page.url()).pathname).toBe('/');
    expect(await page.evaluate(() => sessionStorage.getItem('login-return'))).toBeNull();
    // Only the expected chunk load failure may be logged.
    expect(errors.filter((message) => !/LoginReturnUi/.test(message))).toEqual([]);
  }

  for (const [name, url] of entries) {
    test('the form still works and signs in to Today when the chunk is blocked (' + name + ')', async ({ page }) => {
      const errors: string[] = [];
      await signedOutApi(page);
      const chunk = await blockChunk(page, errors);
      await page.goto(url);
      await expectFormWorksAndSignsInToToday(page, errors);
      expect(chunk.aborted()).toBeGreaterThan(0);
    });
  }

  test('the form still works and signs in to Today when the chunk is blocked (from the privacy policy)', async ({ page }) => {
    const errors: string[] = [];
    await page.setViewportSize({ width: 390, height: 844 });
    await signedOutApi(page);
    const chunk = await blockChunk(page, errors);
    await openLoginFromPrivacy(page);
    await expectFormWorksAndSignsInToToday(page, errors);
    expect(chunk.aborted()).toBeGreaterThan(0);
  });

  test('390 wide, reason=expired with the chunk blocked: the whole form is on screen', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await signedOutApi(page);
    await blockChunk(page, []);
    await page.goto('/login?reason=expired');
    for (const name of ['使用 Google 登录', '使用 GitHub 登录', '发送验证码']) {
      await expect(page.getByRole('button', { name })).toBeVisible();
    }
    await expect(page.getByRole('textbox', { name: '邮箱' })).toBeVisible();
    if (process.env.LOGIN_CHUNKFAIL_SHOT) await page.screenshot({ path: process.env.LOGIN_CHUNKFAIL_SHOT });
  });
});
