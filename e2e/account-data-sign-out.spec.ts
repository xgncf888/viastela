/**
 * Item 3: sign-out clears the account's local data by one key list (src/data/studio-storage-keys.ts), including
 * the running Studio timer, and keeps device preferences. The next account on the same device sees none of it,
 * in storage or on screen. The keys are spelled out here on purpose: this test is the independent check of that
 * list. Made-up data only.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

import { navItem, waitForTodayLoaded } from './selectors';
import { authSession, userId } from './session';

test.describe.configure({ timeout: 90_000 });
// The service worker would answer the chunk request itself and page.route would never see it.
test.use({ actionTimeout: 15_000, serviceWorkers: 'block' });

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};

const SECOND_PERSON = { userId: '22222222-2222-4222-8222-222222222222', email: 'second@example.com' };
const OTHER_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const MARKER = '甲账号本机数据';
const TIMER_MARKER = '甲账号的计时';
/** Only Studio code mentions this table name; the first-screen chunks do not. */
const STUDIO_CHUNK_MARKER = 'ledger_transactions';
const OUTBOX = 'viastela.studio-outbox.v1.';
const TIMER_KEY = 'viastela.active_timer.v1';

/** Account data outside Studio sync that sign-out must remove. */
const ACCOUNT_KEYS = [
  'viastela.wearable.telemetry.v1',
  'viastela.wearable.hr_history.v1',
  'viastela.wearable.grants.v1',
  'viastela.wearable.autosync_day.v1',
  'viastela.knowledge_graph.v1',
  'viastela.time_pricing.v1',
  'viastela.market.watchlist.v1',
  'viastela.market.finnhub_key.v1',
];
/** Device preferences and the market quote cache: sign-out keeps them as they are. */
const PRESERVED: Record<string, string> = {
  'viastela.theme_mode.v4': 'light',
  'viastela.market.quotes.v1': '{}',
  'viastela.market.color_convention.v1': 'cn',
  'viastela.market.refresh_sec.v1': '30',
};

type State = { chunk: 'ok' | 'abort'; person: { userId?: string; email?: string }; ledgerWrites?: string[] };

async function install(page: Page, state: State): Promise<void> {
  await page.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = request.url();
    if (/\/_expo\/static\/js\/web\/index-[0-9a-f]+\.js/.test(url)) {
      const response = await route.fetch();
      const body = await response.body();
      if (state.chunk === 'abort' && body.toString('utf8').includes(STUDIO_CHUNK_MARKER)) {
        await route.abort('failed');
        return;
      }
      const headers = { ...response.headers() };
      delete headers['content-encoding'];
      delete headers['content-length'];
      await route.fulfill({ status: response.status(), headers, body });
      return;
    }
    if (!url.includes(':54321')) {
      await route.continue();
      return;
    }
    const session = authSession(state.person);
    if (request.method() === 'OPTIONS') return void (await route.fulfill({ status: 204, headers: cors }));
    if (state.ledgerWrites && request.method() !== 'GET' && url.includes('/rest/v1/ledger_transactions')) {
      state.ledgerWrites.push(request.postData() ?? '');
      return void (await route.fulfill({ status: 201, headers: cors, body: '[]' }));
    }
    if (url.includes('/rest/v1/profiles')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ user_id: session.user.id, day_switch: '04:00:00' }) });
      return;
    }
    if (url.includes('/rest/v1/')) return void (await route.fulfill({ status: 200, headers: cors, body: '[]' }));
    if (url.includes('/auth/v1/logout')) return void (await route.fulfill({ status: 204, headers: cors, body: '' }));
    if (url.includes('/auth/v1/otp')) return void (await route.fulfill({ status: 200, headers: cors, body: '{}' }));
    if (url.includes('/auth/v1/verify') || url.includes('/auth/v1/token')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session) });
      return;
    }
    if (url.includes('/auth/v1/user')) return void (await route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session.user) }));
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

/** What A's tools left on this device: account data with the marker, a running timer, and preferences. */
async function seedAccountData(page: Page, extra: Record<string, string> = {}): Promise<void> {
  // This is A's own data: seed it once A's sign-in owner check has run (studio-sync.ts confirmStudioOwner), else the
  // next load finds Studio data with no owner and quarantines it instead.
  await expect.poll(() => page.evaluate(() => localStorage.getItem('viastela.studio-owner.v1'))).toBe(userId);
  await page.evaluate(
    ({ keys, marker, timerKey, timerMarker, preserved, extra }) => {
      for (const key of keys) localStorage.setItem(key, JSON.stringify({ note: marker }));
      localStorage.setItem('viastela.market.watchlist.v1', JSON.stringify([marker]));
      localStorage.setItem('viastela.market.finnhub_key.v1', 'made-up-' + marker);
      localStorage.setItem(
        timerKey,
        JSON.stringify({ isRunning: true, startedAtMs: Date.now() - 90_000, accumulatedSeconds: 0, category: 'study', title: timerMarker, goalId: 'goal-ai-infra' }),
      );
      for (const [key, value] of Object.entries({ ...preserved, ...extra })) localStorage.setItem(key, value);
    },
    { keys: ACCOUNT_KEYS, marker: MARKER, timerKey: TIMER_KEY, timerMarker: TIMER_MARKER, preserved: PRESERVED, extra },
  );
}

async function storage(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const all: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key) all[key] = localStorage.getItem(key) ?? '';
    }
    return all;
  });
}

/** None of A's account data is left: the keys are gone and no value anywhere carries A's markers. */
async function expectNoAccountDataLeft(page: Page, keysGone: boolean): Promise<void> {
  const all = await storage(page);
  if (keysGone) {
    expect(Object.keys(all).filter((key) => ACCOUNT_KEYS.includes(key) || key === TIMER_KEY)).toEqual([]);
  }
  expect(Object.entries(all).filter(([, value]) => value.includes(MARKER) || value.includes(TIMER_MARKER))).toEqual([]);
  const timer = all[TIMER_KEY];
  if (timer) expect((JSON.parse(timer) as { isRunning?: boolean }).isRunning).not.toBe(true);
  expect(all[OUTBOX + userId]).toBeUndefined();
  for (const [key, value] of Object.entries(PRESERVED)) expect(all[key], key + ' stays').toBe(value);
}

async function signOutFromMe(page: Page): Promise<void> {
  await navItem(page, '我的').click();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 30_000 });
}

async function signIn(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: '邮箱' }).fill('someone@example.com');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
  await expect(page).not.toHaveURL(/\/login$/);
}

async function openTimer(page: Page): Promise<void> {
  await navItem(page, '时间线').click();
  await page.getByRole('button', { name: /^展开 多账本流水汇总与 24H 时间块矩阵/ }).click();
  await expect(page.getByText('当前正在做的事（精确到 1 分钟）')).toBeVisible({ timeout: 20_000 });
}

async function timerTitles(page: Page): Promise<string[]> {
  return page.locator('input, textarea').evaluateAll((nodes) => nodes.map((node) => (node as HTMLInputElement).value));
}

test('A signs out with a running timer and account data on the device: B sees none of it, in storage or on screen; preferences stay', async ({ page }) => {
  const state: State = { chunk: 'ok', person: {} };
  await seedSessionOnce(page);
  await install(page, state);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await seedAccountData(page);
  await page.reload();
  await waitForTodayLoaded(page);

  // A sees the running timer (it is in memory now, not only in storage).
  await openTimer(page);
  await expect(page.getByRole('button', { name: '暂停计时' }).first()).toBeVisible();
  expect(await timerTitles(page)).toContain(TIMER_MARKER);

  await signOutFromMe(page);
  await expectNoAccountDataLeft(page, true);

  // B signs in on the same page (no reload, so nothing in memory is reset by the browser).
  state.person = SECOND_PERSON;
  await signIn(page);
  await waitForTodayLoaded(page);
  await openTimer(page);
  await expect(page.getByRole('button', { name: '暂停计时' })).toHaveCount(0);
  await expect(page.getByText('LIVE TIMER · 正在计时')).toHaveCount(0);
  expect(await timerTitles(page)).not.toContain(TIMER_MARKER);
  await expect(page.getByText(MARKER)).toHaveCount(0);
  await page.waitForTimeout(1_000);
  await expectNoAccountDataLeft(page, false);
});

test('Studio chunk blocked: the key sweep clears this account\'s outbox and data keys, and leaves another account\'s outbox as it was', async ({ page }) => {
  const state: State = { chunk: 'ok', person: {} };
  const otherQueue = JSON.stringify([{ kind: 'upsert_tx', made: 'up' }]);
  await seedSessionOnce(page);
  await install(page, state);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await seedAccountData(page, { [OUTBOX + userId]: '[]', [OUTBOX + OTHER_ACCOUNT]: otherQueue });
  state.chunk = 'abort';
  await page.reload();
  await waitForTodayLoaded(page);

  // Nothing of A's is pending (the other account's queue is not A's), so 退出登录 goes straight through.
  await signOutFromMe(page);
  await expectNoAccountDataLeft(page, true);
  const all = await storage(page);
  expect(all[OUTBOX + OTHER_ACCOUNT], 'another account keeps its unsynced queue').toBe(otherQueue);
});

test('session expired at sign-out (no user id): no account\'s unsynced queue is deleted, the fixed keys still are', async ({ page }) => {
  const state: State = { chunk: 'ok', person: {} };
  const queueA = JSON.stringify([{ kind: 'upsert_tx', made: 'up-a' }]);
  const queueB = JSON.stringify([{ kind: 'upsert_tx', made: 'up-b' }]);
  await seedSessionOnce(page);
  await install(page, state);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await seedAccountData(page, { [OUTBOX + userId]: queueA, [OUTBOX + OTHER_ACCOUNT]: queueB });
  await page.reload();
  await waitForTodayLoaded(page);

  // The session is gone from this device (refresh token expired), so sign-out has no user id to go by.
  await page.evaluate(() => localStorage.removeItem('sb-127-auth-token'));
  await navItem(page, '我的').click();
  const leave = page.getByRole('button', { name: '退出登录' });
  await leave.click();
  // A session with no id counts nothing to lose, but if a dialog still shows, leaving anyway is the same path.
  const anyway = page.getByRole('button', { name: '仍然退出' });
  if (await anyway.isVisible().catch(() => false)) await anyway.click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 30_000 });
  await page.waitForTimeout(500);

  const all = await storage(page);
  expect(Object.keys(all).filter((key) => ACCOUNT_KEYS.includes(key) || key === TIMER_KEY)).toEqual([]);
  expect(all[OUTBOX + userId], 'A keeps their unsynced queue').toBe(queueA);
  expect(all[OUTBOX + OTHER_ACCOUNT], 'another account keeps theirs').toBe(queueB);
  for (const [key, value] of Object.entries(PRESERVED)) expect(all[key], key + ' stays').toBe(value);
});


test('expired session, two unsynced queues: B signs in and only B\'s is pushed, A\'s stays untouched; A signs in later and A\'s pushes and empties', async ({ page }) => {
  const state: State = { chunk: 'ok', person: {}, ledgerWrites: [] };
  const op = (id: string, userKind: string) => ({ kind: 'upsert_tx', tx: { id, kind: 'expense', amountCny: 9, categoryId: 'coffee', accountId: 'wechat', note: userKind, localDay: '2026-12-06', createdAt: '2026-12-06T01:00:00.000Z', owner: 'me', ledgerId: 'ledger-daily' } });
  const queueA = JSON.stringify([op('tx-a-unsynced', '甲的未同步账')]);
  const queueB = JSON.stringify([op('tx-b-unsynced', '乙的未同步账')]);
  const keyA = OUTBOX + userId;
  const keyB = OUTBOX + SECOND_PERSON.userId;
  await seedSessionOnce(page);
  await install(page, state);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await page.evaluate(({ a, b, qa, qb }) => {
    localStorage.setItem(a, qa);
    localStorage.setItem(b, qb);
  }, { a: keyA, b: keyB, qa: queueA, qb: queueB });
  // Both queues are made after the page is up (no reload, which would start A's sync), then the session is dropped.
  state.ledgerWrites = [];
  await page.evaluate(() => localStorage.removeItem('sb-127-auth-token'));
  await navItem(page, '我的').click();
  await page.getByRole('button', { name: '退出登录' }).click();
  const anyway = page.getByRole('button', { name: '仍然退出' });
  if (await anyway.isVisible().catch(() => false)) await anyway.click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 30_000 });
  await page.waitForTimeout(500);
  expect((await storage(page))[keyA]).toBe(queueA);
  expect((await storage(page))[keyB]).toBe(queueB);
  expect(state.ledgerWrites).toEqual([]);

  // B signs in: B's queue goes out, A's never does.
  state.person = SECOND_PERSON;
  await signIn(page);
  await waitForTodayLoaded(page);
  await expect.poll(async () => (await storage(page))[keyB], { timeout: 30_000 }).toBeUndefined();
  expect(state.ledgerWrites.join('\n')).toContain('tx-b-unsynced');
  expect(state.ledgerWrites.join('\n')).not.toContain('tx-a-unsynced');
  expect((await storage(page))[keyA], 'A\'s queue is untouched').toBe(queueA);

  // B leaves; A signs in again: A's queue now goes out and empties.
  await signOutFromMe(page);
  expect((await storage(page))[keyA]).toBe(queueA);
  state.ledgerWrites = [];
  state.person = {};
  await signIn(page);
  await waitForTodayLoaded(page);
  await expect.poll(async () => (await storage(page))[keyA], { timeout: 30_000 }).toBeUndefined();
  expect(state.ledgerWrites.join('\n')).toContain('tx-a-unsynced');
  expect(state.ledgerWrites.join('\n')).not.toContain('tx-b-unsynced');
});
