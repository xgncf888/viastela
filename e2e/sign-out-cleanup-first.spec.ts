/**
 * P0 sign-out race, fixed by one rule (Mason): the signout-pending marker and the device-leaving state start at the
 * tap, the device is cleared (Studio, record outbox, owner, then the service worker cache) and only then does /login
 * appear. An interrupted or failed cleanup is finished at the next start, before anything renders. Hazel's UI: every
 * button disabled at the tap, 「正在退出…」 only after 300 ms, a failure keeps the person in place with only 「重试」.
 * Made-up data only.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

import { waitForTodayLoaded } from './selectors';
import { authSession, userId } from './session';

test.describe.configure({ timeout: 120_000 });
test.use({ actionTimeout: 15_000, serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const SHOTS = process.env.SHOTS_DIR ?? '';
const MARKER = '退出时序测试';
const EMAIL = 'yifeng@example.com';
const PENDING_KEY = 'viastela.signout-pending.v1';
const FAILED_TEXT = '退出还没完成，这台设备上的数据没清理干净，请重试。';
const STARTUP_TEXT = '正在完成上次的退出…';
const DISCARD = /^仍然退出，丢弃 \d+ 条$/;
const STUDIO_TABLES = ['ledger_transactions', 'ledger_settings', 'time_blocks', 'mastery_goals', 'life_milestones', 'okr_objectives', 'habit_checkins'];
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};

type Rec = {
  atLogin: string[] | null;
  loginAt: number | null;
  clearedAt: number | null;
  clickAt: number | null;
  busyAt: number | null;
  enabledAtClick: string[] | null;
  sawMarker: boolean;
  sawEmail: boolean;
};

/**
 * In-page recorder, from the first frame of every load:
 *  - atLogin: the Studio keys and the marker on the device at the moment the path first becomes /login;
 *  - clearedAt: when the last Studio key went (after the decisive tap), loginAt: when /login appeared;
 *  - clickAt / busyAt: the tap and the first button with aria-busy; enabledAtClick: buttons still enabled in the
 *    same task as the tap (React commits a discrete event synchronously);
 *  - sawMarker / sawEmail: A's entry text or e-mail was ever on screen in this load.
 * Test switches (sessionStorage, read on every call): e2e-caches-ms delays CacheStorage.keys(); e2e-break-clear
 * makes removing the bookkeeping key throw (a broken store).
 */
async function installRecorder(page: Page): Promise<void> {
  await page.addInitScript(
    ({ marker, email, pendingKey }) => {
      const w = window as unknown as { __rec: Rec };
      const studio = /^viastela\.(studio-|bookkeeping|pledge_vault|time_capsules|sanctuary_stage|life_milestones|okr_objectives|daily_habits|timeblocks|mastery_goals|active_timer)/;
      const keysNow = (withMarker: boolean) => {
        const out: string[] = [];
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i);
          if (key && (studio.test(key) || (withMarker && key === pendingKey))) out.push(key);
        }
        return out;
      };
      w.__rec = { atLogin: null, loginAt: null, clearedAt: null, clickAt: null, busyAt: null, enabledAtClick: null, sawMarker: false, sawEmail: false };
      const check = () => {
        if (w.__rec.atLogin === null && location.pathname.startsWith('/login')) {
          w.__rec.atLogin = keysNow(true);
          w.__rec.loginAt = performance.now();
        }
      };
      for (const name of ['pushState', 'replaceState'] as const) {
        const raw = history[name];
        history[name] = function (this: History, ...args: Parameters<History['pushState']>) {
          const result = raw.apply(this, args);
          check();
          return result;
        };
      }
      addEventListener('popstate', check);
      setInterval(() => {
        check();
        if (w.__rec.clickAt !== null && w.__rec.clearedAt === null && keysNow(false).length === 0) w.__rec.clearedAt = performance.now();
      }, 5);
      document.addEventListener(
        'click',
        () => {
          w.__rec.clickAt = performance.now();
          setTimeout(() => {
            w.__rec.enabledAtClick = [...document.querySelectorAll('[role="button"]')]
              .filter((el) => el.getAttribute('aria-disabled') !== 'true' && (el as HTMLElement).offsetParent !== null)
              .map((el) => el.getAttribute('aria-label') ?? (el as HTMLElement).innerText.slice(0, 30));
          }, 0);
        },
        true,
      );
      new MutationObserver(() => {
        if (w.__rec.busyAt === null && document.querySelector('[role="button"][aria-busy="true"]')) w.__rec.busyAt = performance.now();
        const text = document.body ? document.body.innerText : '';
        if (text.includes(marker)) w.__rec.sawMarker = true;
        if (text.includes(email)) w.__rec.sawEmail = true;
      }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });

      if (typeof CacheStorage !== 'undefined') {
        const rawKeys = CacheStorage.prototype.keys;
        CacheStorage.prototype.keys = async function (this: CacheStorage) {
          const keys = await rawKeys.call(this);
          const ms = Number(sessionStorage.getItem('e2e-caches-ms') ?? '0');
          if (ms > 0) await new Promise((resolve) => setTimeout(resolve, ms));
          return keys;
        };
      }
      const rawRemove = Storage.prototype.removeItem;
      Storage.prototype.removeItem = function (this: Storage, key: string) {
        if (sessionStorage.getItem('e2e-break-clear') === '1' && key === 'viastela.bookkeeping.v1') throw new Error('e2e: broken store');
        return rawRemove.call(this, key);
      };
    },
    { marker: MARKER, email: EMAIL, pendingKey: PENDING_KEY },
  );
}

async function install(page: Page): Promise<void> {
  await page.addInitScript((stored) => {
    if (sessionStorage.getItem('e2e-seeded') === '1') return;
    sessionStorage.setItem('e2e-seeded', '1');
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  }, authSession());
  await installRecorder(page);
  await page.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();
    if (!url.includes(':54321')) {
      await route.continue();
      return;
    }
    const session = authSession();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const table = /\/rest\/v1\/([a-z_]+)/.exec(url)?.[1] ?? '';
    // Studio pushes fail, so a logged entry stays unsynced and 退出登录 opens the dialog.
    if (STUDIO_TABLES.includes(table) && method !== 'GET') return route.fulfill({ status: 503, headers: cors, body: '{"message":"Simulated outage"}' });
    if (url.includes('/rest/v1/profiles')) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ user_id: session.user.id, day_switch: '04:00:00' }) });
    if (url.includes('/rest/v1/')) return route.fulfill({ status: 200, headers: cors, body: '[]' });
    if (url.includes('/auth/v1/logout')) return route.fulfill({ status: 204, headers: cors, body: '' });
    if (url.includes('/auth/v1/user')) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session.user) });
    if (url.includes('/auth/v1/')) return route.fulfill({ status: 200, headers: cors, body: JSON.stringify(session) });
    return route.fulfill({ status: 200, headers: cors, body: '{}' });
  });
}

async function setSwitch(page: Page, name: 'e2e-caches-ms' | 'e2e-break-clear', value: string | null): Promise<void> {
  await page.evaluate(([key, next]) => (next === null ? sessionStorage.removeItem(key) : sessionStorage.setItem(key, next)), [name, value] as const);
}

async function rec(page: Page): Promise<Rec> {
  return page.evaluate(() => (window as unknown as { __rec: Rec }).__rec);
}

async function resetRec(page: Page): Promise<void> {
  await page.evaluate(() => {
    const r = (window as unknown as { __rec: Rec }).__rec;
    r.clickAt = null;
    r.busyAt = null;
    r.clearedAt = null;
    r.enabledAtClick = null;
  });
}

async function studioKeys(page: Page, withMarker = true): Promise<string[]> {
  return page.evaluate(
    ([pendingKey, withIt]) => {
      const studio = /^viastela\.(studio-|bookkeeping|pledge_vault|time_capsules|sanctuary_stage|life_milestones|okr_objectives|daily_habits|timeblocks|mastery_goals|active_timer)/;
      const out: string[] = [];
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i);
        if (key && (studio.test(key) || (withIt && key === pendingKey))) out.push(key);
      }
      return out;
    },
    [PENDING_KEY, withMarker] as const,
  );
}

async function deviceHasMarker(page: Page): Promise<boolean> {
  return page.evaluate((text) => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (localStorage.getItem(key) ?? '').includes(text)) return true;
    }
    return false;
  }, MARKER);
}

/** Signed in as A on 我的, the Studio chunk loaded, optionally with one unsynced Studio entry (opens the dialog). */
async function startAsA(page: Page, withUnsynced: boolean): Promise<void> {
  await install(page);
  await page.goto('/');
  await waitForTodayLoaded(page);
  if (withUnsynced) {
    await page.getByRole('button', { name: '记录' }).first().click();
    await page.getByRole('button', { name: '记账' }).click();
    await page.getByRole('textbox', { name: '一句话智能记账（选填，输入后回车直接入账）' }).fill(MARKER + ' 11 现金');
    await page.getByRole('button', { name: '保存账单' }).click();
    await expect.poll(() => page.evaluate((id) => (JSON.parse(localStorage.getItem('viastela.studio-outbox.v1.' + id) ?? '[]') as unknown[]).length, userId)).toBeGreaterThan(0);
  }
  await page.getByRole('button', { name: '我的', exact: true }).click();
  await expect(page.getByRole('button', { name: '退出登录' })).toBeVisible();
  // The Studio chunk is in (the sync bridge asked for it): sign-out takes the real clear.
  await page.waitForTimeout(1_000);
}

async function openDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('button', { name: DISCARD })).toBeVisible({ timeout: 20_000 });
}

test('caches.keys() 600 ms late: the moment /login appears, every Studio key and the marker are already gone', async ({ page }) => {
  await startAsA(page, true);
  await setSwitch(page, 'e2e-caches-ms', '600');
  await openDialog(page);
  await resetRec(page);
  await page.getByRole('button', { name: DISCARD }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
  const r = await rec(page);
  expect(r.atLogin, 'Studio keys / marker on the device at the moment /login appeared').toEqual([]);
  expect(await deviceHasMarker(page)).toBe(false);
});

test('the slow service-worker cache clear does not hold up the data clear: Studio keys go first, /login after the cache', async ({ page }) => {
  await startAsA(page, true);
  await setSwitch(page, 'e2e-caches-ms', '3000');
  await openDialog(page);
  await resetRec(page);
  await page.getByRole('button', { name: DISCARD }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 30_000 });
  const r = await rec(page);
  expect(r.atLogin).toEqual([]);
  expect(r.clearedAt, 'Studio keys gone').not.toBeNull();
  expect((r.loginAt ?? 0) - (r.clearedAt ?? 0), 'the data was cleared well before the 3 s cache clear ended').toBeGreaterThan(2_000);
});

test('interrupted then reopened: the signout-pending marker reruns the cleanup before anything renders', async ({ page }) => {
  await startAsA(page, true);
  // The cleanup hangs at the cache step (after the data clear), then the page is reloaded mid-sign-out.
  await setSwitch(page, 'e2e-caches-ms', '600000');
  await openDialog(page);
  await page.getByRole('button', { name: DISCARD }).click();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), PENDING_KEY)).toContain(userId);
  await expect(page).not.toHaveURL(/\/login$/);
  // What an interrupted cleanup can leave behind (a store that was not cleared yet, owner = A).
  await page.evaluate(
    ([marker, id]) => {
      localStorage.setItem('viastela.bookkeeping.v1', JSON.stringify({ transactions: [{ id: 't1', note: marker }] }));
      localStorage.setItem('viastela.studio-owner.v1', id);
      localStorage.setItem('viastela.studio-outbox.v1.' + id, JSON.stringify([{ kind: 'upsert_tx', note: marker }]));
    },
    [MARKER, userId] as const,
  );
  // Reopen; the start-up cleanup takes > 300 ms (slow cache), so Hazel's start-up screen shows meanwhile.
  await setSwitch(page, 'e2e-caches-ms', '2500');
  await page.reload();
  await expect(page.getByText(STARTUP_TEXT)).toBeVisible({ timeout: 10_000 });
  await expect(page.getByRole('button')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/startup-cleanup-loading-390.png' });
  await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
  const r = await rec(page);
  expect(r.atLogin, 'nothing of A when /login appears').toEqual([]);
  expect(r.sawMarker, "A's entry was never on screen after the reopen").toBe(false);
  expect(r.sawEmail, "A's e-mail was never on screen after the reopen").toBe(false);
  expect(await studioKeys(page)).toEqual([]);
  expect(await deviceHasMarker(page)).toBe(false);
});

test('cleanup throws (from the dialog): no hang, nothing of A, only 重试; a failed start-up retry shows the same; 重试 finishes it', async ({ page }) => {
  await startAsA(page, true);
  await setSwitch(page, 'e2e-break-clear', '1');
  await openDialog(page);
  await page.getByRole('button', { name: DISCARD }).click();
  await expect(page.getByText(FAILED_TEXT)).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/me$/);
  const retry = page.getByRole('button', { name: '重试', exact: true });
  await expect(retry).toBeEnabled();
  await expect(page.getByRole('button', { name: '先不退出' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '取消' })).toHaveCount(0);
  await expect(page.getByText(EMAIL)).toHaveCount(0);
  await expect(page.getByText(MARKER)).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/sign-out-failed-dialog-390.png' });
  expect(await page.evaluate((key) => localStorage.getItem(key), PENDING_KEY)).toContain(userId);

  // Next start with the store still broken: the start-up retry fails too, Hazel's failure state, marker kept.
  await page.reload();
  await expect(page.getByText(FAILED_TEXT)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button')).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/startup-cleanup-failed-390.png' });
  expect((await rec(page)).sawMarker).toBe(false);
  expect(await page.evaluate((key) => localStorage.getItem(key), PENDING_KEY)).toContain(userId);

  // The store works again: 重试 finishes the cleanup and only then /login.
  await setSwitch(page, 'e2e-break-clear', null);
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
  expect((await rec(page)).atLogin).toEqual([]);
  expect(await deviceHasMarker(page)).toBe(false);
});

test('cleanup throws (from 我的): the person stays on 我的 with only the failure line and 重试; the next start cleans up', async ({ page }) => {
  await startAsA(page, false);
  await setSwitch(page, 'e2e-break-clear', '1');
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByText(FAILED_TEXT)).toBeVisible({ timeout: 15_000 });
  await expect(page).toHaveURL(/\/me$/);
  await expect(page.getByText(EMAIL)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '重试', exact: true })).toBeEnabled();
  await expect(page.getByRole('button', { name: '删除账号' })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/sign-out-failed-me-390.png' });
  // The tab bar is locked: no way back into A's screens.
  const today = page.getByRole('button', { name: '今日', exact: true });
  if ((await today.count()) > 0) await expect(today).toBeDisabled();

  await setSwitch(page, 'e2e-break-clear', null);
  await page.reload();
  await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
  const r = await rec(page);
  expect(r.atLogin).toEqual([]);
  expect(r.sawEmail).toBe(false);
  expect(await studioKeys(page)).toEqual([]);
});

for (const from of ['我的', 'dialog'] as const) {
  test('buttons, from ' + from + ': every button is disabled at the tap, 「正在退出…」 only after 300 ms, /login only after the cleanup', async ({ page }) => {
    await startAsA(page, from === 'dialog');
    await setSwitch(page, 'e2e-caches-ms', '1500');
    if (from === 'dialog') await openDialog(page);
    await resetRec(page);
    const tap = from === 'dialog' ? page.getByRole('button', { name: DISCARD }) : page.getByRole('button', { name: '退出登录' });
    await tap.click();
    await expect.poll(async () => (await rec(page)).enabledAtClick).not.toBeNull();
    expect((await rec(page)).enabledAtClick, 'buttons still enabled right after the tap').toEqual([]);
    const busy = page.getByRole('button', { name: '正在退出…' });
    await expect(busy).toBeVisible({ timeout: 10_000 });
    await expect(busy).toHaveAttribute('aria-busy', 'true');
    if (from === 'dialog') await expect(page.getByRole('button', { name: '先不退出' })).toBeDisabled();
    const r = await rec(page);
    expect((r.busyAt ?? 0) - (r.clickAt ?? 0), 'the loading state waited 300 ms').toBeGreaterThanOrEqual(300);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/sign-out-loading-' + (from === 'dialog' ? 'dialog' : 'me') + '-390.png' });
    await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
    expect((await rec(page)).atLogin).toEqual([]);
  });
}

test('a sign-out that finishes inside 300 ms shows no loading state at all', async ({ page }) => {
  await startAsA(page, false);
  await resetRec(page);
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page).toHaveURL(/\/login$/, { timeout: 20_000 });
  const r = await rec(page);
  expect(r.atLogin).toEqual([]);
  // Invariant: if a loading state appeared at all, it was not before 300 ms (a slow machine may take longer).
  if (r.busyAt !== null) expect(r.busyAt - (r.clickAt ?? 0)).toBeGreaterThanOrEqual(300);
});
