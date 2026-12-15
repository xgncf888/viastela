/**
 * Studio loads on demand (one chunk). 「退出登录」 must stay safe while that chunk is missing or still
 * downloading: the unsynced Studio changes count as "unsynced" (never 0), 「仍然退出」 clears the Studio data
 * on this device, and the next account on the same device sees none of it. Made-up data only.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

import { closeRecordSheet, recordButton, waitForTodayLoaded } from './selectors';
import { authSession, userId } from './session';
import { dumpLeftovers, finishStorageTrace, installSlowCacheLookup, installStorageTrace, STORAGE_TRACE, traceMark, type LeftoverDump } from './storage-trace';

test.describe.configure({ timeout: 90_000 });
// The service worker would answer the chunk request itself and page.route would never see it.
test.use({ actionTimeout: 15_000, serviceWorkers: 'block' });

// Race investigation (STORAGE_TRACE=1 only): localStorage writes are logged, see storage-trace.ts.
const leftoverDumps = new WeakMap<Page, LeftoverDump[]>();
test.afterEach(async ({ page }, testInfo) => {
  await finishStorageTrace(page, testInfo, leftoverDumps.get(page) ?? null);
});

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};

const STUDIO_TABLES = ['ledger_transactions', 'ledger_settings', 'time_blocks', 'mastery_goals', 'life_milestones', 'okr_objectives', 'habit_checkins'];
const SECOND_PERSON = { userId: '22222222-2222-4222-8222-222222222222', email: 'second@example.com' };
const MARKER = '块未载入测试';
/** Only Studio code mentions this table name; the first-screen chunks do not. */
const STUDIO_CHUNK_MARKER = 'ledger_transactions';

type ChunkMode = 'ok' | 'abort' | 'hold';
type State = {
  chunk: ChunkMode;
  held: (() => void)[];
  chunkRequests: number;
  person: { userId?: string; email?: string };
  writes: { at: number; url: string }[];
};

function newState(): State {
  return { chunk: 'ok', held: [], chunkRequests: 0, person: {}, writes: [] };
}

async function install(page: Page, state: State): Promise<void> {
  await installStorageTrace(page);
  await installSlowCacheLookup(page);
  await page.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();

    if (/\/_expo\/static\/js\/web\/index-[0-9a-f]+\.js/.test(url)) {
      // Find the Studio chunk by what is in it, so the test does not depend on a hashed file name.
      const response = await route.fetch();
      const body = await response.body();
      const headers = { ...response.headers() };
      delete headers['content-encoding'];
      delete headers['content-length'];
      if (!body.toString('utf8').includes(STUDIO_CHUNK_MARKER) || state.chunk === 'ok') {
        if (body.toString('utf8').includes(STUDIO_CHUNK_MARKER)) state.chunkRequests += 1;
        await route.fulfill({ status: response.status(), headers, body });
        return;
      }
      state.chunkRequests += 1;
      if (state.chunk === 'abort') {
        await route.abort('failed');
        return;
      }
      await new Promise<void>((resolve) => state.held.push(resolve));
      try {
        await route.fulfill({ status: response.status(), headers, body });
      } catch {
        // The page went away meanwhile.
      }
      return;
    }

    if (!url.includes(':54321')) {
      await route.continue();
      return;
    }
    const session = authSession(state.person);
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const table = /\/rest\/v1\/([a-z_]+)/.exec(url)?.[1] ?? '';
    if (STUDIO_TABLES.includes(table) && method !== 'GET') {
      // Studio pushes fail, so the logged entry stays unsynced in the outbox.
      state.writes.push({ at: Date.now(), url });
      await route.fulfill({ status: 503, headers: cors, body: JSON.stringify({ message: 'Simulated outage' }) });
      return;
    }
    if (url.includes('/rest/v1/profiles')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ user_id: session.user.id, day_switch: '04:00:00' }) });
      return;
    }
    if (url.includes('/rest/v1/')) {
      await route.fulfill({ status: 200, headers: cors, body: '[]' });
      return;
    }
    if (url.includes('/auth/v1/logout')) {
      await route.fulfill({ status: 204, headers: cors, body: '' });
      return;
    }
    if (url.includes('/auth/v1/otp')) {
      await route.fulfill({ status: 200, headers: cors, body: '{}' });
      return;
    }
    if (url.includes('/auth/v1/verify') || url.includes('/auth/v1/token')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session) });
      return;
    }
    if (url.includes('/auth/v1/user')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session.user) });
      return;
    }
    await route.fulfill({ status: 200, headers: cors, body: '{}' });
  });
}

async function seedSessionOnce(page: Page): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('e2e-seeded') === '1') return;
    sessionStorage.setItem('e2e-seeded', '1');
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, authSession());
}

async function logLedger(page: Page, sentence: string): Promise<void> {
  await page.getByRole('button', { name: '记录' }).first().click();
  await page.getByRole('button', { name: '记账' }).click();
  await page.getByRole('textbox', { name: '一句话智能记账（选填，输入后回车直接入账）' }).fill(sentence);
  await page.getByRole('button', { name: '保存账单' }).click();
}

async function studioOutboxLength(page: Page): Promise<number> {
  return page.evaluate((id) => (JSON.parse(localStorage.getItem('viastela.studio-outbox.v1.' + id) ?? '[]') as unknown[]).length, userId);
}

async function studioKeysOnDevice(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && /^viastela\.(studio-|bookkeeping|pledge_vault|time_capsules|sanctuary_stage|life_milestones|okr_objectives|daily_habits|timeblocks|mastery_goals|active_timer)/.test(key)) found.push(key);
    }
    return found;
  });
}

async function deviceHas(page: Page, needle: string): Promise<boolean> {
  return page.evaluate((text) => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (localStorage.getItem(key) ?? '').includes(text)) return true;
    }
    return document.body.innerText.includes(text);
  }, needle);
}

async function signIn(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: '邮箱' }).fill('someone@example.com');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
  await expect(page).not.toHaveURL(/\/login$/);
}

/** One Studio entry unsynced in the outbox, then the same page reloaded with the Studio chunk in mode. */
async function startWithUnsyncedStudioEntry(page: Page, state: State, mode: ChunkMode): Promise<void> {
  await seedSessionOnce(page);
  await install(page, state);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await logLedger(page, MARKER + ' 11 现金');
  await expect.poll(() => studioOutboxLength(page)).toBeGreaterThan(0);
  state.chunk = mode;
  state.chunkRequests = 0;
  await page.reload();
  await waitForTodayLoaded(page);
}

const LOAD_FAILED_TEXT = '工作室没加载出来，记录和其他功能不受影响。';
const KEEP = '先不退出';

/** The dialog with a number: the Studio changes are counted from storage, so no chunk is needed for it. */
async function expectCountDialog(page: Page, count?: number): Promise<void> {
  const title = count === undefined ? /^还有 \d+ 条没同步$/ : '还有 ' + count + ' 条没同步';
  await expect(page.getByRole('heading', { name: title })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: KEEP, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^仍然退出，丢弃 \d+ 条$/ })).toBeVisible();
}

/**
 * Chunk missing: the key sweep leaves no Studio key at all. Chunk present: the real clear resets each store to
 * its empty default (keys stay, content is empty), and drops the outbox and the owner.
 */
async function expectDeviceCleared(page: Page, sweep = true): Promise<void> {
  if (STORAGE_TRACE) leftoverDumps.set(page, await dumpLeftovers(page, MARKER, userId));
  const keys = await studioKeysOnDevice(page);
  if (sweep) expect(keys, 'no Studio key is left on the device').toEqual([]);
  else expect(keys.filter((key) => key.startsWith('viastela.studio-')), 'no outbox, no owner').toEqual([]);
  expect(await deviceHas(page, MARKER)).toBe(false);
}

/** The next account on this device must not see the previous account's Studio entry, on screen or in storage. */
async function expectNextAccountSeesNothing(page: Page, state: State): Promise<void> {
  state.chunk = 'ok';
  state.person = SECOND_PERSON;
  await traceMark(page, 'b-signin');
  await signIn(page);
  await page.goto('/ledger');
  await expect(page.getByText('记账', { exact: false }).first()).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(await deviceHas(page, MARKER)).toBe(false);
  await expect(page.getByText(MARKER)).toHaveCount(0);
  expect(await studioKeysOnDevice(page)).not.toContain('viastela.studio-outbox.v1.' + userId);
}

for (const from of ['今日', '我的'] as const) {
  test('Studio chunk fails to load, from ' + from + ': nothing goes white, /studio shows the card, 退出登录 counts the Studio changes, 仍然退出 clears the device, B sees nothing', async ({ page }) => {
    const state = newState();
    await page.setViewportSize({ width: 390, height: 844 });
    await startWithUnsyncedStudioEntry(page, state, 'abort');
    await expect.poll(() => state.chunkRequests).toBeGreaterThan(0);
    const queued = await studioOutboxLength(page);
    const tabBar = page.getByRole('button', { name: '今日', exact: true });

    if (from === '我的') {
      await page.goto('/me');
    } else {
      // Today: the Studio panel is empty, the page still works, and the record sheet opens (G1 does not need Studio).
      await expect(page.getByRole('button', { name: /^展开 星途工作室/ })).toBeVisible();
      await page.getByRole('button', { name: /^展开 星途工作室/ }).click();
      await expect(tabBar).toBeVisible();
      await recordButton(page).click();
      await expect(page.getByRole('textbox', { name: '体重（kg）' })).toBeVisible();
      await expect(page.getByRole('button', { name: '保存', exact: true })).toBeVisible();
      await closeRecordSheet(page).click();
      await expect(page.getByRole('textbox', { name: '体重（kg）' })).toHaveCount(0);
      await page.getByRole('button', { name: '我的', exact: true }).click();
    }
    // 「我的」: its Studio panel is empty and the page works.
    await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
    await page.getByRole('button', { name: /^展开 全量备份同步/ }).click();
    await expect(tabBar).toBeVisible();
    await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();

    // /studio: the one place that shows a card, with 重试 (secondary) and no toast or dialog.
    await page.getByRole('button', { name: '工作室', exact: true }).click();
    await expect(page.getByText(LOAD_FAILED_TEXT)).toBeVisible();
    await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible();
    await expect(tabBar).toBeVisible();
    if (process.env.SHOTS_DIR && from === '今日') {
      await page.screenshot({ path: process.env.SHOTS_DIR + '/studio-load-failed-390x844.png' });
    }
    // 「我的」 is already the lit tab on /studio, so open it again by address (the chunk is still failing).
    await page.goto('/me');

    await page.getByRole('button', { name: '退出登录' }).click();
    await expectCountDialog(page, queued);
    await page.getByRole('button', { name: KEEP, exact: true }).click();
    await expect(page).toHaveURL(/\/me$/);
    expect(await studioOutboxLength(page), 'keeping the dialog keeps the entry').toBe(queued);

    await page.getByRole('button', { name: '退出登录' }).click();
    await expectCountDialog(page, queued);
    const discardedAt = Date.now();
    await traceMark(page, 'cleanup-start');
    await page.getByRole('button', { name: /^仍然退出，丢弃 \d+ 条$/ }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expectDeviceCleared(page);
    expect(state.writes.filter((write) => write.at >= discardedAt)).toEqual([]);

    await expectNextAccountSeesNothing(page, state);
  });
}

test('Studio chunk held on the wire, never arrives: 退出登录 still shows N with the Studio changes in it, 仍然退出 clears the device before the chunk loads, B sees nothing', async ({ page }) => {
  const state = newState();
  await startWithUnsyncedStudioEntry(page, state, 'hold');
  await expect.poll(() => state.held.length).toBeGreaterThan(0);
  const queued = await studioOutboxLength(page);
  expect(queued).toBeGreaterThan(0);
  await page.getByRole('button', { name: '我的', exact: true }).click();

  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('button', { name: '正在同步…' })).toBeVisible();
  await expectCountDialog(page, queued);
  await traceMark(page, 'cleanup-start');
  await page.getByRole('button', { name: /^仍然退出，丢弃 \d+ 条$/ }).click();
  await expect(page).toHaveURL(/\/login$/);
  // The chunk is still on the wire: the Studio data, the outbox and the owner are already gone.
  expect(state.held.length).toBeGreaterThan(0);
  await expectDeviceCleared(page);

  // Then the network recovers and the chunk arrives; B signs in and sees none of it.
  for (const release of state.held.splice(0)) release();
  await page.waitForTimeout(1_000);
  await expectDeviceCleared(page, false);
  await expectNextAccountSeesNothing(page, state);
});

test('Studio chunk arrives while the dialog is open: the count stays a number, and 仍然退出 clears the device', async ({ page }) => {
  const state = newState();
  await startWithUnsyncedStudioEntry(page, state, 'hold');
  await expect.poll(() => state.held.length).toBeGreaterThan(0);
  const queued = await studioOutboxLength(page);
  await page.getByRole('button', { name: '我的', exact: true }).click();

  await page.getByRole('button', { name: '退出登录' }).click();
  await expectCountDialog(page, queued);
  for (const release of state.held.splice(0)) release();
  await page.waitForTimeout(1_500);
  await expectCountDialog(page);
  await traceMark(page, 'cleanup-start');
  await page.getByRole('button', { name: /^仍然退出，丢弃 \d+ 条$/ }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expectDeviceCleared(page, false);
  await expectNextAccountSeesNothing(page, state);
});

test('Studio chunk still downloading when 退出登录 is tapped but lands inside the budget: the real push runs and the dialog counts what is left', async ({ page }) => {
  const state = newState();
  await startWithUnsyncedStudioEntry(page, state, 'hold');
  await expect.poll(() => state.held.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: '我的', exact: true }).click();

  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('button', { name: '正在同步…' })).toBeVisible();
  await page.waitForTimeout(1_000);
  const pushesBefore = state.writes.length;
  for (const release of state.held.splice(0)) release();

  await expectCountDialog(page);
  expect(state.writes.length, 'the real push ran once the chunk arrived').toBeGreaterThan(pushesBefore);
  await traceMark(page, 'cleanup-start');
  await page.getByRole('button', { name: /^仍然退出，丢弃 \d+ 条$/ }).click();
  await expect(page).toHaveURL(/\/login$/);
  await expectDeviceCleared(page, false);
  await expectNextAccountSeesNothing(page, state);
});

test('Studio chunk failed: 重试 loads it again once the network is back; a failed retry keeps the card and shows no toast', async ({ page }) => {
  const state = newState();
  await startWithUnsyncedStudioEntry(page, state, 'abort');
  await page.getByRole('button', { name: '我的', exact: true }).click();
  await page.getByRole('button', { name: '工作室', exact: true }).click();
  await expect(page.getByText(LOAD_FAILED_TEXT)).toBeVisible();

  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.getByText(LOAD_FAILED_TEXT)).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);

  state.chunk = 'ok';
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page.getByRole('button', { name: /^学习角 / })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(LOAD_FAILED_TEXT)).toHaveCount(0);
});
