/**
 * Route-by-route data isolation for the four modules that live behind 「工作室」 today: /ledger, /study, /fitness
 * and /browser. Every one of them is reached through lazyStudio (owner gate) and its data is wiped by the same
 * sign-out key list. This file is the route table for that promise, so a module that moves to a new tab or a new
 * URL can be added here in the same change:
 *
 *   1. A signs in and records something on that route (or, for 记账, from the one place that records it: the
 *      「记录」 sheet on 今日). The marker must be on the device before A signs out, so a test never passes
 *      because nothing was written.
 *   2. A signs out (「退出登录」 -> 「仍然退出」). Nothing of A is left on the device.
 *   3. B signs in on the same device and opens the route: B's owner is recorded, the page loads, and A's marker
 *      is nowhere, on screen or in storage.
 *   4. The same, but the Studio chunk fails to download (aborted) or never arrives (held on the wire) while A
 *      signs out from that route: the count dialog still shows a number, 「仍然退出」 clears the device, B sees
 *      nothing.
 *
 * /browser has no user-typed data of its own: its tabs and bookmarks live in component state, and the search
 * results are canned by the app (the query text is not stored). What it does write is 「一键收录进我的知识图谱」,
 * which adds a knowledge-graph node (an account key), a study time block 「浏览器研读: …」 (Studio, synced through
 * the outbox) and a pledge reward. That is what A does here, and 「浏览器研读: AI-109」 is the marker.
 *
 * Made-up data only. Needs no change under src/.
 */
import { expect, test, type Page, type Route } from '@playwright/test';

import { waitForTodayLoaded } from './selectors';
import { authSession, userId } from './session';

test.describe.configure({ timeout: 120_000 });
// The service worker would answer the chunk request itself and page.route would never see it.
test.use({ actionTimeout: 15_000, serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};

const STUDIO_TABLES = ['ledger_transactions', 'ledger_settings', 'time_blocks', 'mastery_goals', 'life_milestones', 'okr_objectives', 'habit_checkins'];
const PERSON_B = { userId: '22222222-2222-4222-8222-222222222222', email: 'b@example.com' };
/** Only Studio code mentions this table name; the first-screen chunks do not. */
const STUDIO_CHUNK_MARKER = 'ledger_transactions';
const OWNER_KEY = 'viastela.studio-owner.v1';
const LOAD_FAILED_TEXT = '工作室没加载出来，记录和其他功能不受影响。';
const KEEP = '先不退出';

type ChunkMode = 'ok' | 'abort' | 'hold';
type State = {
  chunk: ChunkMode;
  held: (() => void)[];
  chunkRequests: number;
  person: { userId?: string; email?: string };
};

function newState(): State {
  return { chunk: 'ok', held: [], chunkRequests: 0, person: {} };
}

async function install(page: Page, state: State): Promise<void> {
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
      const isStudio = body.toString('utf8').includes(STUDIO_CHUNK_MARKER);
      if (!isStudio || state.chunk === 'ok') {
        if (isStudio) state.chunkRequests += 1;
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
      // No real internet: anything that is not this machine's own server (127.0.0.1 / localhost) gets an empty,
      // fixed answer, so the /browser search always ends the same way, online or offline.
      const target = new URL(url);
      if (/^https?:$/.test(target.protocol) && target.hostname !== '127.0.0.1' && target.hostname !== 'localhost') {
        await route.fulfill({ status: 200, headers: cors, body: target.hostname === 'export.arxiv.org' ? '<feed></feed>' : '{}' });
        return;
      }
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
      // Studio pushes fail, so what A logged stays unsynced in the outbox and sign-out has to ask.
      await route.fulfill({ status: 503, headers: cors, body: JSON.stringify({ message: 'Simulated outage' }) });
      return;
    }
    if (url.includes('/rest/v1/profiles')) {
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ user_id: session.user.id, day_switch: '04:00:00' }) });
      return;
    }
    if (url.includes('/rest/v1/')) {
      await route.fulfill({ status: method === 'GET' ? 200 : 201, headers: cors, body: '[]' });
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

async function studioOutboxLength(page: Page): Promise<number> {
  return page.evaluate((id) => (JSON.parse(localStorage.getItem('viastela.studio-outbox.v1.' + id) ?? '[]') as unknown[]).length, userId);
}

async function studioKeysOnDevice(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const found: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && /^viastela\.(studio-|bookkeeping|pledge_vault|time_capsules|sanctuary_stage|life_milestones|okr_objectives|daily_habits|timeblocks|mastery_goals|active_timer|knowledge_graph)/.test(key)) found.push(key);
    }
    return found;
  });
}

/** Whether any localStorage value carries `needle`. */
async function storageHas(page: Page, needle: string): Promise<boolean> {
  return page.evaluate((text) => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && (localStorage.getItem(key) ?? '').includes(text)) return true;
    }
    return false;
  }, needle);
}

async function signInAs(page: Page, state: State, person: { userId: string; email: string }): Promise<void> {
  state.person = person;
  await page.getByRole('textbox', { name: '邮箱' }).fill(person.email);
  await page.getByRole('button', { name: '发送验证码' }).click();
  await page.getByRole('textbox', { name: '验证码', exact: true }).fill('123456');
  await expect(page).not.toHaveURL(/\/login$/);
}

/** The dialog with a number. Resolves to that number. */
async function readCountDialog(page: Page): Promise<number> {
  const heading = page.getByRole('heading', { name: /^还有 \d+ 条没同步$/ });
  await expect(heading).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: KEEP, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /^仍然退出，丢弃 \d+ 条$/ })).toBeVisible();
  const text = (await heading.textContent()) ?? '';
  return Number(/\d+/.exec(text)?.[0]);
}

type Module = {
  /** URL under test. */
  path: string;
  /** What the page shows when it has loaded for B (the page header, which is the same for every account). */
  title: string | RegExp;
  /** Made-up text that only A writes. */
  marker: string;
  /** A records something that carries the marker, and leaves the page in a state where it is visible on the device. */
  write: (page: Page, marker: string) => Promise<void>;
  /** Where to start A: the module's own route, or 今日 for the one entry that records 记账. */
  startAt: string;
};

const MODULES: Module[] = [
  {
    path: '/ledger',
    title: '日常收支与预算账本',
    marker: '甲的记账隔离',
    startAt: '/',
    // 记账 is recorded from 今日 only (the 「记录」 sheet); the ledger page is where it shows.
    write: async (page, marker) => {
      await waitForTodayLoaded(page);
      await page.getByRole('button', { name: '记录', exact: true }).first().click();
      await page.getByRole('button', { name: '记账' }).click();
      await page.getByRole('textbox', { name: '一句话智能记账（选填，输入后回车直接入账）' }).fill(marker + ' 11 现金');
      await page.getByRole('button', { name: '保存账单' }).click();
      await expect.poll(() => storageHas(page, marker), 'A\u2019s marker is stored on the device').toBe(true);
    },
  },
  {
    path: '/study',
    title: '《AI 从零到架构师 · 交互式插图读本》',
    marker: '甲的学习隔离',
    startAt: '/study',
    // 读书打卡 writes a study record (record line) and a study time block (Studio).
    write: async (page, marker) => {
      await page.getByRole('button', { name: /^📖 今日已读/ }).click();
      await page.getByPlaceholder('输入所读书籍或章节名').fill(marker);
      await page.getByRole('button', { name: '✓ 记入书房台账' }).click();
      await expect.poll(() => storageHas(page, marker), 'A\u2019s marker is stored on the device').toBe(true);
    },
  },
  {
    path: '/fitness',
    title: /^💪 健身中心/,
    marker: '甲的训练隔离',
    startAt: '/fitness',
    // 记录此组 writes a training set (record line), a fitness time block and a pledge reward (Studio).
    write: async (page, marker) => {
      await page.getByPlaceholder('动作名称 (如：深蹲 / 卧推)').fill(marker);
      // A plain Pressable without a role, so it is found by its text.
      await page.getByText('✓ 记录此组 (+5m)', { exact: true }).click();
      await expect.poll(() => storageHas(page, marker), 'A\u2019s marker is stored on the device').toBe(true);
    },
  },
  {
    path: '/browser',
    title: /^🌐 独立探索浏览器/,
    // The search results are canned by the app, so the query text never reaches storage; 收录 stores this title.
    marker: '浏览器研读: AI-109',
    startAt: '/browser',
    // See the header of this file: 收录 writes a knowledge-graph node, a study time block and a pledge reward.
    write: async (page, marker) => {
      await page.getByPlaceholder(/^输入论文名/).fill('DeepSeek-R1');
      await page.getByRole('button', { name: '立即执行搜索' }).click();
      // Wait until the search results have rendered. The curated arXiv paper is not in the initial local list;
      // it only appears once the search has finished.
      await expect(page.getByText(/^📄 ArXiv:2501\.12948/).first()).toBeVisible();
      // Pick the local chapter by its own title, not by position: 收录 then stores 「浏览器研读: AI-109 · …」.
      await page.getByText(/^AI-109 · DeepSeek-R1 怎么学会/).click();
      await page.getByText('📌 一键收录进我的知识图谱 (+15m)', { exact: true }).click();
      await expect.poll(() => storageHas(page, marker), 'A\u2019s marker is stored on the device').toBe(true);
    },
  },
];

/** Studio-kept data of A is on this device, and the chunk mode is set for the next load. */
async function startWithData(page: Page, state: State, module: Module): Promise<number> {
  await seedSessionOnce(page);
  await install(page, state);
  await page.goto(module.startAt);
  if (module.startAt === '/') await waitForTodayLoaded(page);
  else await expect(page.getByRole('heading', { name: module.title }).first()).toBeVisible({ timeout: 30_000 });
  await module.write(page, module.marker);
  await expect.poll(() => studioOutboxLength(page), 'A has an unsynced Studio change').toBeGreaterThan(0);
  return studioOutboxLength(page);
}

/** From 「我的」: 退出登录 -> the count dialog (a number >= what A has queued) -> 仍然退出. */
async function signOutThroughDialog(page: Page, atLeast: number): Promise<void> {
  // On a Studio route 「我的」 is already the lit tab and pressing it does nothing, so go through 今日 first.
  if (new URL(page.url()).pathname !== '/') await page.getByRole('button', { name: '今日', exact: true }).click();
  await page.getByRole('button', { name: '我的', exact: true }).click();
  await expect(page).toHaveURL(/\/me$/);
  await page.getByRole('button', { name: '退出登录' }).click();
  const count = await readCountDialog(page);
  expect(count, 'the dialog counts A\u2019s Studio change').toBeGreaterThanOrEqual(atLeast);
  await page.getByRole('button', { name: KEEP, exact: true }).click();
  expect(await studioOutboxLength(page), 'keeping the dialog keeps the entry').toBeGreaterThanOrEqual(atLeast);
  await page.getByRole('button', { name: '退出登录' }).click();
  await readCountDialog(page);
  await page.getByRole('button', { name: /^仍然退出，丢弃 \d+ 条$/ }).click();
  await expect(page).toHaveURL(/\/login$/);
}

/**
 * A is gone. \`sweep\`: the Studio chunk was missing, so the key sweep removed every Studio key. Otherwise the real
 * clear ran: stores are reset to their empty default, and the outbox and the owner are dropped.
 */
async function expectDeviceCleared(page: Page, marker: string, sweep: boolean): Promise<void> {
  const keys = await studioKeysOnDevice(page);
  if (sweep) expect(keys, 'no Studio key is left on the device').toEqual([]);
  else expect(keys.filter((key) => key.startsWith('viastela.studio-')), 'no outbox, no owner').toEqual([]);
  // Storage only: a save toast can still be fading on the login page, and that is not stored data.
  expect(await storageHas(page, marker), 'nothing of A is left in storage').toBe(false);
}

/** B signs in on the same device and opens the route: the page loads for B, and A's marker is nowhere. */
async function expectBSeesNothing(page: Page, state: State, module: Module): Promise<void> {
  state.chunk = 'ok';
  await signInAs(page, state, PERSON_B);
  await page.goto(module.path);
  await expect(page.getByRole('heading', { name: module.title }).first()).toBeVisible({ timeout: 30_000 });
  // The owner check ran for B: B owns the Studio data on this device now.
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), OWNER_KEY)).toBe(PERSON_B.userId);
  await page.waitForTimeout(1_500);
  expect(await storageHas(page, module.marker), 'A\u2019s marker is not on B\u2019s device').toBe(false);
  await expect(page.getByText(module.marker)).toHaveCount(0);
  expect(await studioKeysOnDevice(page)).not.toContain('viastela.studio-outbox.v1.' + userId);
}

for (const module of MODULES) {
  test(module.path + ': A records, signs out, B signs in and sees none of it', async ({ page }) => {
    const state = newState();
    const queued = await startWithData(page, state, module);
    await signOutThroughDialog(page, queued);
    await expectDeviceCleared(page, module.marker, false);
    await expectBSeesNothing(page, state, module);
  });

  test(module.path + ': Studio chunk fails to load, A signs out from here, 仍然退出 clears the device, B sees nothing', async ({ page }) => {
    const state = newState();
    const queued = await startWithData(page, state, module);
    state.chunk = 'abort';
    state.chunkRequests = 0;
    await page.goto(module.path);
    await expect.poll(() => state.chunkRequests).toBeGreaterThan(0);
    // The route shows the one-line card with 重试 inside its frame, never A's content and never a white page.
    await expect(page.getByText(LOAD_FAILED_TEXT)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('button', { name: '重试', exact: true })).toBeVisible();
    expect(await page.locator('body').innerText(), 'A\u2019s content is not drawn').not.toContain(module.marker);
    await signOutThroughDialog(page, queued);
    await expectDeviceCleared(page, module.marker, true);
    await expectBSeesNothing(page, state, module);
  });

  test(module.path + ': Studio chunk held on the wire, A signs out from here, 仍然退出 clears the device before it arrives, B sees nothing', async ({ page }) => {
    const state = newState();
    const queued = await startWithData(page, state, module);
    state.chunk = 'hold';
    state.chunkRequests = 0;
    await page.goto(module.path);
    await expect.poll(() => state.held.length).toBeGreaterThan(0);
    expect(await page.locator('body').innerText(), 'A\u2019s content is not drawn while the chunk is held').not.toContain(module.marker);
    await signOutThroughDialog(page, queued);
    // The chunk is still on the wire: the Studio data, the outbox and the owner are already gone.
    expect(state.held.length).toBeGreaterThan(0);
    await expectDeviceCleared(page, module.marker, true);
    // Then the network recovers and the chunk arrives late; B signs in and sees none of it.
    for (const release of state.held.splice(0)) release();
    await page.waitForTimeout(1_000);
    await expectDeviceCleared(page, module.marker, false);
    await expectBSeesNothing(page, state, module);
  });
}
