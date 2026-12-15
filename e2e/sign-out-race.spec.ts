/**
 * P0 sign-out, round 2: a push still in flight when 「仍然退出」 is pressed must never land, and the
 * unsynced-changes dialog sits on top of everything. Made-up data only.
 */
import { expect, test, type Page, type Request, type Route } from '@playwright/test';

import { recordButton, waitForTodayLoaded } from './selectors';
import { authSession, userId } from './session';

test.describe.configure({ timeout: 90_000 });
test.use({ actionTimeout: 15_000 });

const SCREENSHOT = process.env.P0_DIALOG_SCREENSHOT ?? '';

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};

type Mode = 'ok' | '503' | 'hold';
type Row = Record<string, unknown>;
type Write = { at: number; url: string; method: string; body: string };

/** A fake Supabase. A write is applied only when the server "answers" it; a request the client aborted first is not. */
type Cloud = {
  studio: Mode;
  records: Mode;
  ledger: Row[];
  weights: Row[];
  writes: Write[];
  held: (() => void)[];
  failed: Set<Request>;
};

function newCloud(): Cloud {
  return { studio: 'ok', records: 'ok', ledger: [], weights: [], writes: [], held: [], failed: new Set() };
}

const STUDIO = ['ledger_transactions', 'ledger_settings', 'time_blocks', 'mastery_goals', 'life_milestones', 'okr_objectives', 'habit_checkins'];
const RECORDS = ['weight_records', 'training_sets', 'study_records'];

function rows(postData: string | null): Row[] {
  if (!postData) return [];
  try {
    const parsed: unknown = JSON.parse(postData);
    if (Array.isArray(parsed)) return parsed as Row[];
    return parsed && typeof parsed === 'object' ? [parsed as Row] : [];
  } catch {
    return [];
  }
}

function upsert(target: Row[], incoming: Row[]): void {
  for (const row of incoming) {
    const index = target.findIndex((item) => item.id === row.id);
    if (index >= 0) target[index] = { ...target[index], ...row };
    else target.push({ ...row });
  }
}

async function installCloud(page: Page, cloud: Cloud): Promise<void> {
  const session = authSession();
  page.on('requestfailed', (request) => {
    cloud.failed.add(request);
  });
  await page.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = request.url();
    if (!url.includes(':54321')) {
      await route.continue();
      return;
    }
    const method = request.method();
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const table = /\/rest\/v1\/([a-z_]+)/.exec(url)?.[1] ?? '';
    const isStudio = STUDIO.includes(table);
    const isRecord = RECORDS.includes(table);
    if ((isStudio || isRecord) && method !== 'GET') {
      cloud.writes.push({ at: Date.now(), url, method, body: request.postData() ?? '' });
      const mode = isStudio ? cloud.studio : cloud.records;
      if (mode === '503') {
        await route.fulfill({ status: 503, headers: cors, body: JSON.stringify({ message: 'Simulated outage' }) });
        return;
      }
      if (mode === 'hold') {
        await new Promise<void>((resolve) => cloud.held.push(resolve));
        // The client gave up on it (aborted) before the server got it: nothing is written.
        if (cloud.failed.has(request)) return;
      }
      if (method !== 'PATCH' && table === 'ledger_transactions') upsert(cloud.ledger, rows(request.postData()));
      if (method !== 'PATCH' && table === 'weight_records') upsert(cloud.weights, rows(request.postData()));
      try {
        await route.fulfill({ status: 201, headers: cors, body: '[]' });
      } catch {
        // The page went away meanwhile.
      }
      return;
    }
    if (method === 'GET' && (isStudio || isRecord)) {
      const single = (request.headers().accept ?? '').includes('vnd.pgrst.object');
      let list: Row[] = [];
      if (table === 'ledger_transactions') list = cloud.ledger.filter((row) => !row.deleted_at);
      if (table === 'weight_records') {
        list = [...cloud.weights].sort((a, b) => String(b.recorded_at).localeCompare(String(a.recorded_at)));
      }
      const body = single || url.includes('limit=1') && table === 'weight_records' ? JSON.stringify(list[0] ?? null) : JSON.stringify(list);
      await route.fulfill({ status: 200, headers: cors, body });
      return;
    }
    if (url.includes('/rest/v1/profiles')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ user_id: userId, day_switch: '04:00:00' }) });
      return;
    }
    if (url.includes('/rest/v1/')) {
      await route.fulfill({ status: 200, headers: cors, body: method === 'GET' ? '[]' : '[]' });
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

async function logWeight(page: Page, kilograms: string): Promise<void> {
  await recordButton(page).click();
  await page.getByRole('textbox', { name: '体重（kg）' }).fill(kilograms);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect(page.getByText('未保存 ·', { exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
}

async function pendingCount(page: Page): Promise<number> {
  return page.evaluate((id) => {
    const studio = JSON.parse(localStorage.getItem(`viastela.studio-outbox.v1.${id}`) ?? '[]') as unknown[];
    const record = JSON.parse(localStorage.getItem(`viastela.record-outbox.v1.${id}`) ?? '{}') as Record<string, unknown[]>;
    return studio.length + (record.weights?.length ?? 0) + (record.trainingSets?.length ?? 0) + (record.studyRecords?.length ?? 0);
  }, userId);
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

async function signBackIn(page: Page): Promise<void> {
  await page.getByRole('textbox', { name: '邮箱' }).fill('yifeng@example.com');
  await page.getByRole('button', { name: '发送验证码' }).click();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
  await expect(page).not.toHaveURL(/\/login$/);
}

/**
 * Nina's probe: hold the pre-sign-out push on the wire, let the 8 s budget run out, press 「仍然退出」,
 * then let the held request through. Nothing of the discarded queue may reach the cloud, no request may
 * leave after the discard, and signing back into the same account shows none of it.
 */
async function discardWhileHeld(page: Page, cloud: Cloud, group: 'studio' | 'records', marker: string) {
  await page.getByRole('button', { name: '我的' }).click();
  await expect.poll(() => pendingCount(page)).toBeGreaterThan(0);
  const pending = await pendingCount(page);
  cloud[group] = 'hold';
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('heading', { name: `还有 ${pending} 条没同步` })).toBeVisible({ timeout: 20_000 });
  expect(cloud.held.length, 'a push was on the wire when the dialog opened').toBeGreaterThan(0);

  await page.getByRole('button', { name: `仍然退出，丢弃 ${pending} 条`, exact: true }).click();
  const discardedAt = Date.now();
  await expect(page).toHaveURL(/\/login$/);
  for (const release of cloud.held.splice(0)) release();
  await page.waitForTimeout(1_000);

  const lateWrites = cloud.writes.filter((write) => write.at >= discardedAt);
  const lateWriteLanded =
    group === 'studio'
      ? cloud.ledger.some((row) => String(row.note ?? '').includes(marker))
      : cloud.weights.some((row) => String(row.weight_kg ?? '') === marker);
  expect(lateWrites, 'no request for the old account after 「仍然退出」').toEqual([]);
  expect(lateWriteLanded, 'the held push must not land after 「仍然退出」').toBe(false);
  expect(await deviceHas(page, marker)).toBe(false);

  // Same account again: the cloud never got it, so it does not come back.
  cloud[group] = 'ok';
  await signBackIn(page);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await page.waitForTimeout(1_000);
  expect(await deviceHas(page, marker)).toBe(false);
  expect(lateWriteLanded).toBe(false);
}

test('Studio: a push held on the wire when 「仍然退出」 is pressed never lands; re-login shows nothing', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  cloud.studio = '503';
  await page.goto('/');
  await waitForTodayLoaded(page);
  await logLedger(page, '测试丢弃竞态 11 现金');
  await discardWhileHeld(page, cloud, 'studio', '测试丢弃竞态');
  expect(cloud.ledger).toEqual([]);
});

test('Records: a weigh-in held on the wire when 「仍然退出」 is pressed never lands; re-login shows nothing', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  cloud.records = '503';
  await page.goto('/');
  await waitForTodayLoaded(page);
  await logWeight(page, '71.3');
  await discardWhileHeld(page, cloud, 'records', '71.3');
  expect(cloud.weights).toEqual([]);
});

/** The weigh-in the person just saw as 「已记」, with its request held on the wire (slow network). */
async function recordHeldWeight(page: Page, cloud: Cloud, kilograms: string): Promise<void> {
  cloud.records = 'hold';
  await recordButton(page).click();
  await page.getByRole('textbox', { name: '体重（kg）' }).fill(kilograms);
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await expect.poll(() => cloud.held.length).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(page.getByText(new RegExp(`${kilograms.replace('.', '\\.')}\\s*kg`)).first()).toBeVisible();
}

function weightRequestsAborted(cloud: Cloud): number {
  return [...cloud.failed].filter((request) => request.url().includes('weight_records')).length;
}

test('B1: a weigh-in still on the wire when 退出登录 is tapped is counted (N≥1), not aborted; 先不退出 keeps it and it lands', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await recordHeldWeight(page, cloud, '72.4');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();

  // The save does not settle inside the 8 s budget: the dialog counts it. Nothing is aborted.
  await expect(page.getByRole('heading', { name: '还有 1 条没同步' })).toBeVisible({ timeout: 20_000 });
  expect(weightRequestsAborted(cloud)).toBe(0);
  expect(cloud.held.length).toBeGreaterThan(0);
  await page.getByRole('button', { name: '先不退出', exact: true }).click();
  await expect(page).toHaveURL(/\/me$/);

  // Still there: the request is alive, and when it lands the row is in the cloud and on Today.
  for (const release of cloud.held.splice(0)) release();
  await expect.poll(() => cloud.weights.length).toBe(1);
  expect(String(cloud.weights[0]?.weight_kg)).toBe('72.4');
  await page.getByRole('button', { name: '今日' }).first().click();
  await expect(page.getByText(/72\.4\s*kg/).first()).toBeVisible();
  await expect(page.getByText('未保存 ·', { exact: true })).toHaveCount(0);
});

test('B1: the held weigh-in lands while the dialog is open: N falls to 0 and 退出登录 goes ahead with the row in the cloud', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await recordHeldWeight(page, cloud, '72.4');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('heading', { name: '还有 1 条没同步' })).toBeVisible({ timeout: 20_000 });
  for (const release of cloud.held.splice(0)) release();
  await expect(page).toHaveURL(/\/login$/, { timeout: 10_000 });
  expect(cloud.weights).toHaveLength(1);
  expect(weightRequestsAborted(cloud)).toBe(0);
});

test('B1: a weigh-in that lands inside the 8 s budget lets 退出登录 go straight through, row in the cloud', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await recordHeldWeight(page, cloud, '72.4');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('button', { name: '正在同步…' })).toBeVisible();
  await page.waitForTimeout(1_000);
  for (const release of cloud.held.splice(0)) release();
  await expect(page).toHaveURL(/\/login$/, { timeout: 6_000 });
  await expect(page.getByRole('heading', { name: /还有 \d+ 条没同步/ })).toHaveCount(0);
  expect(cloud.weights).toHaveLength(1);
});

test('B1: 仍然退出 with the weigh-in on the wire: aborted, never stored, no request after, and the same account does not get it back', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await recordHeldWeight(page, cloud, '71.3');
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('heading', { name: '还有 1 条没同步' })).toBeVisible({ timeout: 20_000 });
  await page.getByRole('button', { name: '仍然退出，丢弃 1 条', exact: true }).click();
  const discardedAt = Date.now();
  await expect(page).toHaveURL(/\/login$/);
  for (const release of cloud.held.splice(0)) release();
  await page.waitForTimeout(1_000);

  expect(weightRequestsAborted(cloud), 'the held request was aborted in the browser').toBe(1);
  expect(cloud.writes.filter((write) => write.at >= discardedAt)).toEqual([]);
  expect(cloud.weights).toEqual([]);
  // The aborted save was not queued behind the discard: nothing is left on the device.
  expect(await deviceHas(page, '71.3')).toBe(false);
  expect(await pendingCount(page)).toBe(0);

  await signBackIn(page);
  await page.goto('/');
  await waitForTodayLoaded(page);
  await page.waitForTimeout(1_000);
  expect(await deviceHas(page, '71.3')).toBe(false);
  expect(cloud.weights).toEqual([]);
});

/** The count N is by change: one unsynced weigh-in is 「还有 1 条没同步」, never more. */
test('N: one weigh-in that could not sync (offline) -> 退出登录 shows exactly 「还有 1 条没同步」', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  cloud.records = '503';
  await page.goto('/');
  await waitForTodayLoaded(page);
  await logWeight(page, '70.8');
  await page.getByRole('button', { name: '我的' }).click();
  await expect.poll(() => pendingCount(page)).toBe(1);
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('heading', { name: '还有 1 条没同步' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: /还有 [2-9] 条没同步/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '仍然退出，丢弃 1 条', exact: true })).toBeVisible();
});

test('N: a queued weigh-in being retried (still queued, request on the wire) is one change, not two', async ({ page }) => {
  const cloud = newCloud();
  await seedSessionOnce(page);
  await installCloud(page, cloud);
  cloud.records = '503';
  await page.goto('/');
  await waitForTodayLoaded(page);
  await logWeight(page, '70.9');
  await expect.poll(() => pendingCount(page)).toBe(1);
  // Retry while the network is slow: the same row is queued and on the wire at once.
  cloud.records = 'hold';
  await page.getByRole('button', { name: '重试', exact: true }).click();
  await expect.poll(() => cloud.held.length).toBeGreaterThan(0);
  expect(await pendingCount(page)).toBe(1);
  await page.getByRole('button', { name: '我的' }).click();
  await page.getByRole('button', { name: '退出登录' }).click();
  await expect(page.getByRole('heading', { name: '还有 1 条没同步' })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('heading', { name: /还有 [2-9] 条没同步/ })).toHaveCount(0);
  await page.getByRole('button', { name: '先不退出', exact: true }).click();
  for (const release of cloud.held.splice(0)) release();
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`dialog ${viewport.width}: on top of page, toasts and tab bar; toasts wait; no install hint`, async ({ page }) => {
    const cloud = newCloud();
    await page.setViewportSize(viewport);
    await seedSessionOnce(page);
    await installCloud(page, cloud);
    cloud.studio = '503';
    cloud.records = '503';
    await page.goto('/');
    await waitForTodayLoaded(page);
    await logWeight(page, '70.2');
    await logLedger(page, '测试层级 6 现金');
    await page.getByRole('button', { name: '我的' }).click();
    await expect.poll(() => pendingCount(page)).toBeGreaterThan(1);
    const pending = await pendingCount(page);
    await expect(page.getByText('添加到主屏幕', { exact: true })).toBeVisible();
    const tab = await page.getByRole('button', { name: '今日' }).first().boundingBox();
    expect(tab).not.toBeNull();

    await page.getByRole('button', { name: '退出登录' }).click();
    const title = `还有 ${pending} 条没同步`;
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    // Fully opaque from the first frame it is visible (a fade caught midway let the page show through).
    const opacity = await page.evaluate((cardTitle) => {
      let node = document.querySelector(`[role="dialog"][aria-label="${cardTitle}"]`) as HTMLElement | null;
      let product = node ? 1 : 0;
      while (node) {
        product *= parseFloat(getComputedStyle(node).opacity || '1');
        node = node.parentElement;
      }
      return product;
    }, title);
    expect(opacity).toBe(1);
    if (viewport.width === 390 && SCREENSHOT) {
      await page.screenshot({ path: SCREENSHOT.replace(/\.png$/, '-first-frame.png') });
    }
    const toast = page.getByRole('alert').first();
    await expect(toast, 'the save toast is still up when the dialog opens').toBeVisible();
    const toastBox = await toast.boundingBox();

    // Every hit inside the card is the card; the tab bar and the toast are under the backdrop.
    const hits = await page.evaluate(
      ({ cardTitle, points }) => {
        const card = document.querySelector(`[role="dialog"][aria-label="${cardTitle}"]`) as HTMLElement | null;
        const backdrop = document.querySelector('[aria-modal="true"] [aria-label="关闭"]');
        if (!card || !backdrop) return { error: 'missing card or backdrop' };
        const rect = card.getBoundingClientRect();
        const radius = parseFloat(getComputedStyle(card).borderTopLeftRadius) || 0;
        const inset = Math.max(2, Math.ceil(radius * 0.3) + 1);
        const spots = {
          center: [rect.left + rect.width / 2, rect.top + rect.height / 2],
          topLeft: [rect.left + inset, rect.top + inset],
          topRight: [rect.right - inset, rect.top + inset],
          bottomLeft: [rect.left + inset, rect.bottom - inset],
          bottomRight: [rect.right - inset, rect.bottom - inset],
        } as Record<string, number[]>;
        const inCard: Record<string, boolean> = {};
        for (const [name, [x, y]] of Object.entries(spots)) {
          inCard[name] = card.contains(document.elementFromPoint(x, y));
        }
        const underBackdrop: Record<string, boolean> = {};
        for (const [name, point] of Object.entries(points)) {
          if (!point) continue;
          underBackdrop[name] = document.elementFromPoint(point[0], point[1]) === backdrop;
        }
        const background = getComputedStyle(card).backgroundColor;
        return { inCard, underBackdrop, background, inset };
      },
      {
        cardTitle: title,
        points: {
          tabBar: [tab!.x + tab!.width / 2, tab!.y + tab!.height / 2],
          toast: toastBox ? [toastBox.x + toastBox.width / 2, toastBox.y + toastBox.height / 2] : null,
        },
      },
    );
    expect(hits).toMatchObject({
      inCard: { center: true, topLeft: true, topRight: true, bottomLeft: true, bottomRight: true },
      underBackdrop: { tabBar: true, toast: true },
    });
    // Opaque card (no alpha in its background).
    expect((hits as { background: string }).background).toMatch(/^rgb\(/);
    await expect(page.getByText('添加到主屏幕', { exact: true })).toHaveCount(0);

    if (viewport.width === 390 && SCREENSHOT) {
      await page.waitForTimeout(4_500); // let the earlier toasts run out so only the dialog is in the shot
      await page.screenshot({ path: SCREENSHOT });
    }

    // A toast raised while the dialog is open waits: the weigh-in now saves (its 「已记录」 toast is held).
    const before = await page.getByRole('alert').allTextContents();
    cloud.records = 'ok';
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect.poll(() => cloud.weights.length).toBe(1);
    // Studio is still down, so the dialog stays open.
    await expect(page.getByRole('heading', { name: /还有 \d+ 条没同步/ })).toBeVisible();
    await page.waitForTimeout(600);
    const during = await page.getByRole('alert').allTextContents();
    expect(during.filter((text) => !before.includes(text))).toEqual([]);

    await page.getByRole('button', { name: '先不退出', exact: true }).click();
    await expect(page.getByRole('heading', { name: /还有 \d+ 条没同步/ })).toHaveCount(0);
    await expect
      .poll(async () => (await page.getByRole('alert').allTextContents()).filter((text) => !before.includes(text)).length)
      .toBeGreaterThan(0);
    await expect(page.getByText('添加到主屏幕', { exact: true })).toBeVisible();
  });
}
