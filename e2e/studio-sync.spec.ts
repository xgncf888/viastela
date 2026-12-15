import { expect, test, type Page } from '@playwright/test';

import { accountingDay, authSession, userId } from './session';

type StudioCloudStore = {
  ledgerTransactions: Record<string, unknown>[];
  ledgerSettings: Record<string, unknown> | null;
  timeBlocks: Record<string, unknown>[];
  masteryGoals: Record<string, unknown>[];
  lifeMilestones: Record<string, unknown>[];
  okrObjectives: Record<string, unknown>[];
  habitCheckins: Record<string, unknown>[];
  studioOffline: boolean;
};

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};

function parseJsonRows(postData: string | null): Record<string, unknown>[] {
  if (!postData) return [];
  try {
    const parsed: unknown = JSON.parse(postData);
    if (Array.isArray(parsed)) return parsed as Record<string, unknown>[];
    if (parsed && typeof parsed === 'object') return [parsed as Record<string, unknown>];
    return [];
  } catch {
    return [];
  }
}

function upsertById(target: Record<string, unknown>[], incoming: Record<string, unknown>[]): void {
  for (const row of incoming) {
    const idx = target.findIndex((item) => item.id === row.id);
    if (idx >= 0) target[idx] = { ...target[idx], ...row };
    else target.push({ ...row });
  }
}

function applySoftDelete(target: Record<string, unknown>[], url: string, postData: string | null): void {
  const idMatch = /(?:\?|&)id=eq\.([^&]+)/.exec(url);
  if (!idMatch) return;
  const id = decodeURIComponent(idMatch[1]);
  const patch = parseJsonRows(postData)[0] ?? {};
  for (let i = 0; i < target.length; i += 1) {
    if (target[i]?.id === id) {
      target[i] = { ...target[i], ...patch };
    }
  }
}

async function installStudioCloudApi(
  page: Page,
  cloud: StudioCloudStore,
  person?: { userId: string; email: string },
): Promise<void> {
  const session = authSession(person);
  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = req.url();
    if (!url.includes(':54321')) {
      await route.continue();
      return;
    }
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }

    const studioEndpoint =
      url.includes('/rest/v1/ledger_transactions') ||
      url.includes('/rest/v1/ledger_settings') ||
      url.includes('/rest/v1/time_blocks') ||
      url.includes('/rest/v1/mastery_goals') ||
      url.includes('/rest/v1/life_milestones') ||
      url.includes('/rest/v1/okr_objectives') ||
      url.includes('/rest/v1/habit_checkins');

    if (studioEndpoint && cloud.studioOffline) {
      await route.fulfill({
        status: 503,
        headers: cors,
        body: JSON.stringify({ code: 'OFFLINE', message: 'Simulated offline network' }),
      });
      return;
    }

    if (url.includes('/rest/v1/ledger_transactions')) {
      if (req.method() === 'GET') {
        const active = cloud.ledgerTransactions.filter((r) => !r.deleted_at);
        await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(active) });
        return;
      }
      if (req.method() === 'PATCH') {
        applySoftDelete(cloud.ledgerTransactions, url, req.postData());
        await route.fulfill({ status: 200, headers: cors, body: '[]' });
        return;
      }
      upsertById(cloud.ledgerTransactions, parseJsonRows(req.postData()));
      await route.fulfill({ status: 201, headers: cors, body: '[]' });
      return;
    }

    if (url.includes('/rest/v1/ledger_settings')) {
      if (req.method() === 'GET') {
        const single = (req.headers().accept ?? '').includes('vnd.pgrst.object');
        const body = single
          ? JSON.stringify(cloud.ledgerSettings)
          : JSON.stringify(cloud.ledgerSettings ? [cloud.ledgerSettings] : []);
        await route.fulfill({
          status: 200,
          headers: cors,
          body,
        });
        return;
      }
      const next = parseJsonRows(req.postData())[0];
      if (next) cloud.ledgerSettings = { ...(cloud.ledgerSettings ?? {}), ...next };
      await route.fulfill({ status: 201, headers: cors, body: '[]' });
      return;
    }

    if (url.includes('/rest/v1/time_blocks')) {
      if (req.method() === 'GET') {
        const active = cloud.timeBlocks.filter((r) => !r.deleted_at);
        await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(active) });
        return;
      }
      if (req.method() === 'PATCH') {
        applySoftDelete(cloud.timeBlocks, url, req.postData());
        await route.fulfill({ status: 200, headers: cors, body: '[]' });
        return;
      }
      upsertById(cloud.timeBlocks, parseJsonRows(req.postData()));
      await route.fulfill({ status: 201, headers: cors, body: '[]' });
      return;
    }

    if (
      url.includes('/rest/v1/mastery_goals') ||
      url.includes('/rest/v1/life_milestones') ||
      url.includes('/rest/v1/okr_objectives') ||
      url.includes('/rest/v1/habit_checkins')
    ) {
      if (req.method() === 'GET') {
        await route.fulfill({ status: 200, headers: cors, body: '[]' });
        return;
      }
      await route.fulfill({ status: 201, headers: cors, body: '[]' });
      return;
    }

    if (
      url.includes('/rest/v1/weight_records') ||
      url.includes('/rest/v1/training_sets') ||
      url.includes('/rest/v1/study_records') ||
      url.includes('/rest/v1/timeline_journals') ||
      url.includes('/rest/v1/push_subscriptions') ||
      url.includes('/rest/v1/account_balances') ||
      url.includes('/rest/v1/asset_goals')
    ) {
      if (req.method() === 'GET') {
        const single =
          (req.headers().accept ?? '').includes('vnd.pgrst.object') || url.includes('limit=1');
        await route.fulfill({ status: 200, headers: cors, body: single ? 'null' : '[]' });
        return;
      }
      await route.fulfill({ status: 201, headers: cors, body: '[]' });
      return;
    }

    if (url.includes('/rest/v1/profiles')) {
      await route.fulfill({
        status: 200,
        headers: cors,
        body: JSON.stringify({ user_id: session.user.id, day_switch: '04:00:00' }),
      });
      return;
    }
    if (url.includes('/auth/v1/logout')) {
      await route.fulfill({ status: 204, headers: cors, body: '' });
      return;
    }
    if (url.includes('/auth/v1/user')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session.user) });
      return;
    }
    if (url.includes('/auth/v1/token')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session) });
      return;
    }
    await route.fulfill({ status: 200, headers: cors, body: '{}' });
  });
}

test('offline outbox queues ledger + wish + time-block edits, syncs to mobile Device B, and wipes local mirrors on sign-out', async ({
  browser,
}) => {
  const today = accountingDay();
  const cloud: StudioCloudStore = {
    ledgerTransactions: [],
    ledgerSettings: null,
    timeBlocks: [],
    masteryGoals: [],
    lifeMilestones: [],
    okrObjectives: [],
    habitCheckins: [],
    studioOffline: true,
  };

  // 1. Device A (Desktop Mac) logs ledger + wish reward + 1m time block while Studio endpoints are offline
  const contextA = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const pageA = await contextA.newPage();
  await pageA.addInitScript((stored) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, authSession());
  await installStudioCloudApi(pageA, cloud);

  await pageA.goto('/');
  await pageA.getByRole('button', { name: '记录' }).first().click();
  await pageA.getByRole('button', { name: '记账' }).click();
  await pageA
    .getByRole('textbox', { name: '一句话智能记账（选填，输入后回车直接入账）' })
    .fill('瑞幸生椰拿铁 18 微信');
  await pageA.getByRole('button', { name: '保存账单' }).click();

  await pageA.getByRole('button', { name: '记录' }).first().click();
  await pageA.getByRole('button', { name: '时间块' }).click();
  await pageA.getByRole('textbox', { name: '内容' }).fill('跨端云同步联调时间块');
  await pageA.getByRole('button', { name: '保存' }).click();

  // Verify Outbox queued the mutations locally while cloud tables are still empty
  await pageA.getByRole('button', { name: '我的' }).click();
  await pageA.getByText('全量备份同步 · 快捷键协议与穿戴直连').click();
  await expect(pageA.getByText('离线队列缓存中', { exact: false })).toBeVisible();
  expect(cloud.ledgerTransactions).toHaveLength(0);
  expect(cloud.timeBlocks).toHaveLength(0);

  // 2. Network recovers on Device A -> flush persistent Outbox to cloud
  cloud.studioOffline = false;
  await pageA.getByRole('button', { name: '立即刷新云端同步' }).click();
  await expect(pageA.getByText('云端实时同步已就绪', { exact: false })).toBeVisible();
  expect(cloud.ledgerTransactions).toHaveLength(1);
  expect(cloud.ledgerTransactions[0]?.note).toBe('瑞幸生椰拿铁');
  expect(cloud.timeBlocks).toHaveLength(1);
  expect(cloud.timeBlocks[0]?.title).toBe('跨端云同步联调时间块');
  expect(cloud.ledgerSettings).not.toBeNull();

  // 3. Device B (Fresh Mobile Context 390x844, zero prior localStorage) signs into the same account
  const contextB = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageB = await contextB.newPage();
  await pageB.addInitScript((stored) => {
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, authSession());
  await installStudioCloudApi(pageB, cloud);

  await pageB.goto('/ledger');
  await expect(pageB.getByText('瑞幸生椰拿铁').first()).toBeVisible();
  await expect(pageB.getByText('18', { exact: false }).first()).toBeVisible();

  await pageB.goto('/');
  await pageB.getByText('星途工作室 · 2.5D 舞台与专注工坊', { exact: false }).click();
  await expect(pageB.getByText('心愿金库 · ¥10', { exact: false }).first()).toBeVisible();
  await expect(pageB.getByText('跨端云同步联调时间块').first()).toBeVisible();
  expect(today).toMatch(/^\d{4}-\d{2}-\d{2}$/);

  // 4. Device A signs out -> local Studio mirrors are wiped so offline mode does not leak User A's ledger
  await pageA.getByRole('button', { name: '退出登录' }).click();
  await expect(pageA.getByText('用邮箱登录')).toBeVisible();
  const leakedOnDeviceA = await pageA.evaluate(() => {
    const raw = localStorage.getItem('viastela.bookkeeping.v1') ?? '';
    return raw.includes('瑞幸生椰拿铁');
  });
  expect(leakedOnDeviceA).toBe(false);

  await contextA.close();
  await contextB.close();
});

// ---------------------------------------------------------------------------------------------
// P0: 退出登录 must push first and never silently drop unsynced data (Nina's 503 repro).
// ---------------------------------------------------------------------------------------------

const userB = { userId: '22222222-2222-4222-8222-222222222222', email: 'b@example.com' };
const studioOutboxKey = (id: string) => `viastela.studio-outbox.v1.${id}`;

function emptyCloud(offline: boolean): StudioCloudStore {
  return {
    ledgerTransactions: [],
    ledgerSettings: null,
    timeBlocks: [],
    masteryGoals: [],
    lifeMilestones: [],
    okrObjectives: [],
    habitCheckins: [],
    studioOffline: offline,
  };
}

/** Seeds the stored session once per tab, so a reload after sign-out does not sign back in. */
async function seedSessionOnce(page: Page, person?: { userId: string; email: string }): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('e2e-seeded') === '1') return;
    sessionStorage.setItem('e2e-seeded', '1');
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, authSession(person));
}

async function logLedger(page: Page, sentence: string): Promise<void> {
  await page.getByRole('button', { name: '记录' }).first().click();
  await page.getByRole('button', { name: '记账' }).click();
  await page.getByRole('textbox', { name: '一句话智能记账（选填，输入后回车直接入账）' }).fill(sentence);
  await page.getByRole('button', { name: '保存账单' }).click();
}

async function outboxLength(page: Page, id: string): Promise<number> {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown[]).length : 0;
  }, studioOutboxKey(id));
}

async function localLedgerHas(page: Page, note: string): Promise<boolean> {
  return page.evaluate((text) => (localStorage.getItem('viastela.bookkeeping.v1') ?? '').includes(text), note);
}

async function broadcastAuthEvent(page: Page, event: string, session: unknown): Promise<void> {
  await page.evaluate(
    ({ name, payload }) => {
      const channel = new BroadcastChannel('sb-127-auth-token');
      channel.postMessage({ event: name, session: payload });
      channel.close();
    },
    { name: event, payload: session },
  );
}

test('503 with queued Studio edits: 退出登录 is blocked with a live count, 先不退出 keeps everything, recovery pushes then signs out', async ({
  browser,
}) => {
  const cloud = emptyCloud(true);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await seedSessionOnce(page);
  await installStudioCloudApi(page, cloud);

  await page.goto('/');
  await logLedger(page, '瑞幸生椰拿铁 18 微信');
  await page.getByRole('button', { name: '记录' }).first().click();
  await page.getByRole('button', { name: '时间块' }).click();
  await page.getByRole('textbox', { name: '内容' }).fill('跨端云同步联调时间块');
  await page.getByRole('button', { name: '保存' }).click();

  await page.getByRole('button', { name: '我的' }).click();
  await expect.poll(() => outboxLength(page, userId)).toBeGreaterThan(0);
  const pending = await outboxLength(page, userId);
  const title = `还有 ${pending} 条没同步`;
  const signOutButton = page.getByRole('button', { name: '退出登录' });

  // Blocked: the dialog names N, defaults focus to 先不退出, and nothing is cleared.
  await signOutButton.click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await expect(page.getByText('这些改动只存在这台设备上，现在退出会丢失。连上网络后再点一次「退出登录」，会先同步再退出。')).toBeVisible();
  await expect(page.getByRole('button', { name: '先不退出', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: `仍然退出，丢弃 ${pending} 条`, exact: true })).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null))
    .toBe('先不退出');

  // Esc = 先不退出. react-native-web's Modal handles Esc once its fade-in finishes and it becomes the active modal.
  await expect(page.locator('[aria-modal="true"][role="dialog"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  await expect(page).toHaveURL(/\/me$/);
  expect(await outboxLength(page, userId)).toBe(pending);
  expect(await localLedgerHas(page, '瑞幸生椰拿铁')).toBe(true);

  // Backdrop = 先不退出.
  await signOutButton.click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  await page.locator('[aria-modal="true"] [aria-label="关闭"]').click({ position: { x: 8, y: 8 } });
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  expect(await outboxLength(page, userId)).toBe(pending);

  // 先不退出 keeps the data local and the person on the page.
  await signOutButton.click();
  await page.getByRole('button', { name: '先不退出', exact: true }).click();
  await expect(page.getByRole('heading', { name: title })).toHaveCount(0);
  await expect(page).toHaveURL(/\/me$/);
  await expect(signOutButton).toBeVisible();
  expect(await outboxLength(page, userId)).toBe(pending);
  expect(await localLedgerHas(page, '瑞幸生椰拿铁')).toBe(true);
  expect(cloud.ledgerTransactions).toHaveLength(0);
  expect(cloud.timeBlocks).toHaveLength(0);

  // The network comes back while the dialog is open: the queue drains, N hits 0, the dialog closes and signs out.
  await signOutButton.click();
  await expect(page.getByRole('heading', { name: title })).toBeVisible();
  cloud.studioOffline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.getByText('用邮箱登录')).toBeVisible();
  expect(cloud.ledgerTransactions).toHaveLength(1);
  expect(cloud.ledgerTransactions[0]?.note).toBe('瑞幸生椰拿铁');
  expect(cloud.timeBlocks).toHaveLength(1);
  expect(cloud.timeBlocks[0]?.title).toBe('跨端云同步联调时间块');
  expect(await outboxLength(page, userId)).toBe(0);
  expect(await localLedgerHas(page, '瑞幸生椰拿铁')).toBe(false);

  // Same account on a fresh device gets everything back from the cloud.
  const contextB = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const pageB = await contextB.newPage();
  await seedSessionOnce(pageB);
  await installStudioCloudApi(pageB, cloud);
  await pageB.goto('/ledger');
  await expect(pageB.getByText('瑞幸生椰拿铁').first()).toBeVisible();

  await context.close();
  await contextB.close();
});

test('successful sync then 退出登录 signs out at once with no dialog and no loss', async ({ browser }) => {
  const cloud = emptyCloud(false);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await seedSessionOnce(page);
  await installStudioCloudApi(page, cloud);

  await page.goto('/');
  await logLedger(page, '全家饭团 7 微信');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByText('用邮箱登录')).toBeVisible();
  await expect(page.getByRole('heading', { name: /条没同步$/ })).toHaveCount(0);
  expect(cloud.ledgerTransactions.map((row) => row.note)).toContain('全家饭团');
  await context.close();
});

test('an unrecognized outbox entry (no kind) stays in the key after a normal push and is never sent', async ({ browser }) => {
  const cloud = emptyCloud(false);
  const entry = { id: 'no-kind', note: 'UNKNOWN-MARKER-7' };
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await seedSessionOnce(page);
  await page.addInitScript(
    ({ key, value }) => {
      if (sessionStorage.getItem('e2e-outbox-seeded') === '1') return;
      sessionStorage.setItem('e2e-outbox-seeded', '1');
      localStorage.setItem(key, value);
    },
    { key: studioOutboxKey(userId), value: JSON.stringify([entry]) },
  );
  await installStudioCloudApi(page, cloud);

  await page.goto('/');
  await logLedger(page, '便利店饭团 9 微信');
  await expect.poll(() => cloud.ledgerTransactions.map((row) => row.note)).toContain('便利店饭团');
  await page.getByRole('button', { name: '我的' }).click();

  // The push emptied the valid ops; the entry it cannot read is still there, alone, unchanged.
  await expect
    .poll(() => page.evaluate((key) => localStorage.getItem(key), studioOutboxKey(userId)))
    .toBe(JSON.stringify([entry]));
  expect(JSON.stringify(cloud)).not.toContain('UNKNOWN-MARKER-7');
  await context.close();
});

test('503: 仍然退出 drops the N queued edits, lands on /login, and the next account on this device sees none of them', async ({
  browser,
}) => {
  const cloudA = emptyCloud(true);
  const cloudB = emptyCloud(false);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await seedSessionOnce(page);
  await installStudioCloudApi(page, cloudA);

  await page.goto('/');
  await logLedger(page, '便利店矿泉水 3 微信');
  await page.getByRole('button', { name: '我的' }).click();
  await expect.poll(() => outboxLength(page, userId)).toBeGreaterThan(0);
  const pending = await outboxLength(page, userId);

  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('heading', { name: `还有 ${pending} 条没同步` })).toBeVisible();
  await page.getByRole('button', { name: `仍然退出，丢弃 ${pending} 条`, exact: true }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText('用邮箱登录')).toBeVisible();
  expect(await outboxLength(page, userId)).toBe(0);
  expect(await localLedgerHas(page, '便利店矿泉水')).toBe(false);
  expect(cloudA.ledgerTransactions).toHaveLength(0);

  // Account B signs in on the same device (B's own cloud rows, as RLS would return).
  await installStudioCloudApi(page, cloudB, userB);
  await page.route('**/auth/v1/otp**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
  });
  await page.route('**/auth/v1/verify**', async (route) => {
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(authSession(userB)) });
  });
  await page.getByRole('textbox', { name: '邮箱' }).fill(userB.email);
  await page.getByRole('button', { name: '发送验证码' }).click();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
  await expect(page).not.toHaveURL(/\/login$/);
  await page.goto('/ledger');
  await expect(page.getByText('便利店矿泉水')).toHaveCount(0);
  expect(await localLedgerHas(page, '便利店矿泉水')).toBe(false);
  expect(await outboxLength(page, userId)).toBe(0);
  expect(await outboxLength(page, userB.userId)).toBe(0);
  expect(cloudB.ledgerTransactions).toHaveLength(0);
  await context.close();
});

test('a blocked sign-out does not mark the leave as explicit: a later real expiry keeps the person in the app', async ({
  browser,
}) => {
  const cloud = emptyCloud(true);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await seedSessionOnce(page);
  await installStudioCloudApi(page, cloud);

  await page.goto('/');
  await logLedger(page, '地铁通勤 4 微信');
  await page.getByRole('button', { name: '我的' }).click();
  await expect.poll(() => outboxLength(page, userId)).toBeGreaterThan(0);
  const pending = await outboxLength(page, userId);
  await page.getByRole('button', { name: '退出登录' }).click();
  await page.getByRole('button', { name: '先不退出', exact: true }).click();
  await expect(page.getByRole('heading', { name: `还有 ${pending} 条没同步` })).toHaveCount(0);

  // The refresh token is revoked elsewhere: Supabase emits SIGNED_OUT. holdApp must engage.
  await broadcastAuthEvent(page, 'SIGNED_OUT', null);
  await page.waitForTimeout(500);
  await expect(page).not.toHaveURL(/\/login$/);
  await expect(page.getByText('用邮箱登录')).toHaveCount(0);
  expect(await outboxLength(page, userId)).toBe(pending);
  expect(await localLedgerHas(page, '地铁通勤')).toBe(true);
  await context.close();
});
