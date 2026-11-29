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

async function installStudioCloudApi(page: Page, cloud: StudioCloudStore): Promise<void> {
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
        body: JSON.stringify({ user_id: userId, day_switch: '04:00:00' }),
      });
      return;
    }
    if (url.includes('/auth/v1/logout')) {
      await route.fulfill({ status: 204, headers: cors, body: '' });
      return;
    }
    if (url.includes('/auth/v1/user')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(authSession().user) });
      return;
    }
    if (url.includes('/auth/v1/token')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(authSession()) });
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
