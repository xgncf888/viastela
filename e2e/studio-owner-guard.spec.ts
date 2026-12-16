/**
 * Sign-in Studio owner guard: the next account on a device never sees or pushes the previous account's local Studio
 * data (owner = A: reset), nor data nobody owns (no owner: quarantined byte for byte under
 * viastela.studio-orphan.v1:<login ms>:<key>, never deleted by sign-out). Studio waits for the owner check: from the
 * first frame no A content appears, only the page header (at its loaded height) and, after 300 ms, the shared loading
 * card. A quarantine copy that cannot be made shows Studio's error state with 「重试」 and changes nothing. Local mode
 * records owner = local; an account's data found there (session expired) is held: untouched, never shown. Made-up data only.
 */
import { expect as baseExpect, test, type Page, type Route } from '@playwright/test';

import { authSession } from './session';

test.describe.configure({ timeout: 90_000 });
// Waits for the app to get somewhere (a first page load, the chunk after its release) get the action timeout, not the
// default 5 s: on a busy machine a first load alone can take longer. What each assertion requires is unchanged.
const WAIT_MS = 15_000;
const expect = baseExpect.configure({ timeout: WAIT_MS });
// The service worker would answer the chunk request itself and page.route would never see it.
test.use({ actionTimeout: WAIT_MS, serviceWorkers: 'block', viewport: { width: 390, height: 844 } });

const SHOTS = process.env.OWNER_GUARD_SHOTS_DIR;
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
  'content-type': 'application/json',
};
const B = { userId: '22222222-2222-4222-8222-222222222222', email: 'b@example.com' };
const A_ID = '11111111-1111-4111-8111-111111111111';
const A_NOTE = 'A账号私密账单';
const OWNER_KEY = 'viastela.studio-owner.v1';
const LEDGER_KEY = 'viastela.bookkeeping.v1';
const BLOCKS_KEY = 'viastela.timeblocks.v1';
const ORPHAN_PREFIX = 'viastela.studio-orphan.v1:';
const LEDGER_TITLE = '日常收支与预算账本';
const LOADING = '正在加载工作室模块…';
const LEDGER_DESCRIPTION = '支持一句话智能记账、一键高频闪记、分类算式键盘与 14 日消费脉搏，自动同步至全量备份。';
const STUDY_TITLE = '《AI 从零到架构师 · 交互式插图读本》';
const STUDY_DESCRIPTION = '像翻开一本带有活动插图的精装书：一页开篇故事、一页可拨动的书中插图、一页划线旁批、一页掩卷手札。';
const COPY_FAILED = 'Studio 暂时打不开。本地数据还没能安全备份，为了不丢数据先暂停在这里，其他功能不受影响。';
const LOCAL_OWNER = 'local';
const HELD_COPY = '这台设备上有某个账号的 Studio 数据，本地模式下不显示。登录该账号后可以继续使用。';
/** Only Studio code mentions this table name; the first-screen chunks do not. */
const STUDIO_CHUNK_MARKER = 'ledger_transactions';

function ledgerRaw(note: string): string {
  return JSON.stringify({
    transactions: [
      {
        id: 'tx-' + note,
        kind: 'expense',
        amountCny: 66,
        categoryId: 'coffee',
        accountId: 'wechat',
        note,
        localDay: '2026-12-15',
        createdAt: '2026-12-15T08:00:00.000Z',
        owner: 'me',
        ledgerId: 'ledger-daily',
      },
    ],
    recurringRules: [],
  });
}

function blocksRaw(title: string): string {
  return JSON.stringify([
    { id: 'tb-' + title, localDay: '2026-12-15', startMinute: 600, endMinute: 660, durationMinutes: 60, category: 'deep-work', title, goalId: null, note: '', recordedAt: '2026-12-15T10:00:00.000Z' },
  ]);
}

type State = {
  holdChunk: boolean;
  held: (() => void)[];
  pushed: string[];
  restSeen: number;
  /** Token refreshes wait on this while set. */
  holdToken?: Promise<void>;
};

async function install(page: Page, state: State): Promise<void> {
  const session = authSession(B);
  await page.route('**/*', async (route: Route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();
    if (/\/_expo\/static\/js\/web\/index-[0-9a-f]+\.js/.test(url)) {
      const response = await route.fetch();
      const body = await response.body();
      const headers = { ...response.headers() };
      delete headers['content-encoding'];
      delete headers['content-length'];
      if (state.holdChunk && body.toString('utf8').includes(STUDIO_CHUNK_MARKER)) {
        await new Promise<void>((resolve) => state.held.push(resolve));
      }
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
    if (method === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    if (method !== 'GET') state.pushed.push(url + ' ' + (request.postData() ?? ''));
    if (url.includes('/rest/v1/profiles')) {
      state.restSeen += 1;
      await route.fulfill({ status: 200, headers: cors, body: JSON.stringify({ user_id: B.userId, day_switch: '04:00:00' }) });
      return;
    }
    if (url.includes('/rest/v1/')) {
      state.restSeen += 1;
      const single = (request.headers().accept ?? '').includes('vnd.pgrst.object');
      await route.fulfill({ status: method === 'GET' ? 200 : 201, headers: cors, body: single ? 'null' : '[]' });
      return;
    }
    if (url.includes('/auth/v1/token')) {
      if (state.holdToken) await state.holdToken;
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

/** B's stored session plus the given device storage, once per tab (a reload keeps what the app wrote since). */
async function seed(page: Page, items: Record<string, string>): Promise<void> {
  await page.addInitScript(
    ({ token, stored }) => {
      if (sessionStorage.getItem('owner-guard-seeded') === '1') return;
      sessionStorage.setItem('owner-guard-seeded', '1');
      localStorage.setItem('sb-127-auth-token', JSON.stringify(token));
      for (const [key, value] of Object.entries(stored)) localStorage.setItem(key, value);
    },
    { token: authSession(B), stored: items },
  );
}

/** From the first frame: flags any moment the page shows \`text\` (mutations and every animation frame). */
async function watchFor(page: Page, text: string): Promise<void> {
  await page.addInitScript((needle) => {
    const w = window as unknown as { __sawForbidden?: string[] };
    w.__sawForbidden = w.__sawForbidden ?? [];
    const check = (where: string) => {
      const body = document.body;
      if (body && (body.innerText || body.textContent || '').includes(needle)) w.__sawForbidden?.push(where);
    };
    new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.addedNodes) {
          if ((node.textContent ?? '').includes(needle)) w.__sawForbidden?.push('mutation');
        }
        if (record.type === 'characterData' && (record.target.textContent ?? '').includes(needle)) w.__sawForbidden?.push('text');
      }
    }).observe(document, { childList: true, subtree: true, characterData: true });
    const frame = () => {
      check('frame');
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, text);
}

async function sawForbidden(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __sawForbidden?: string[] }).__sawForbidden ?? []);
}

async function orphans(page: Page): Promise<Record<string, string>> {
  return page.evaluate((prefix) => {
    const out: Record<string, string> = {};
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && key.startsWith(prefix)) out[key] = localStorage.getItem(key) ?? '';
    }
    return out;
  }, ORPHAN_PREFIX);
}

async function ownerIs(page: Page, id: string, timeout = WAIT_MS): Promise<void> {
  // A dev-server page may still be navigating (first bundle load); read again on the next poll.
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), OWNER_KEY).catch(() => null), { timeout }).toBe(id);
}

type Box = { x: number; y: number; width: number; height: number };

/** The header's title and description boxes (the description's bottom is where the content starts). */
async function headerBoxes(page: Page, title: string, description: string): Promise<{ title: Box; description: Box }> {
  const titleBox = await page.getByRole('heading', { name: title }).first().boundingBox();
  const descriptionBox = await page.getByText(description, { exact: true }).first().boundingBox();
  if (!titleBox || !descriptionBox) throw new Error('header not laid out');
  return { title: titleBox, description: descriptionBox };
}

function expectSameHeader(before: { title: Box; description: Box }, after: { title: Box; description: Box }): void {
  for (const part of ['title', 'description'] as const) {
    expect(Math.abs(after[part].y - before[part].y)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(after[part].height - before[part].height)).toBeLessThanOrEqual(0.5);
  }
}

/**
 * From the first frame: when each text first appears on the page (ms since navigation, rendered text only). Checked
 * when the DOM changes (the commit that renders it) and on every animation frame; the earlier time wins. Sampling
 * frames alone adds each text's wait for its next frame, which a busy machine stretches unevenly (a late first frame
 * for the header made the gap read under 200 ms on a green build), so the difference measured the machine, not the app.
 */
async function timeFirstSeen(page: Page, texts: string[]): Promise<void> {
  await page.addInitScript((needles) => {
    const w = window as unknown as { __firstSeen?: Record<string, number> };
    const seen: Record<string, number> = {};
    w.__firstSeen = seen;
    const record = (): boolean => {
      const body = document.body ? document.body.innerText || '' : '';
      for (const needle of needles) if (seen[needle] === undefined && body.includes(needle)) seen[needle] = performance.now();
      return needles.every((needle) => seen[needle] !== undefined);
    };
    const observer = new MutationObserver(() => {
      if (record()) observer.disconnect();
    });
    observer.observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
    const frame = () => {
      if (!record()) requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, texts);
}

async function firstSeen(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => (window as unknown as { __firstSeen?: Record<string, number> }).__firstSeen ?? {});
}

/**
 * The first-seen times once the per-frame sampler has recorded every one of the texts. A text Playwright already sees
 * in the DOM is only sampled on the next animation frame, which a busy machine can delay past the read: reading at
 * once then gets no time for it (NaN in the comparison). A recorded time never changes afterwards.
 */
async function settledFirstSeen(page: Page, texts: string[]): Promise<Record<string, number>> {
  await expect
    .poll(async () => {
      const seen = await firstSeen(page);
      return texts.filter((text) => typeof seen[text] !== 'number');
    }, { message: 'texts the page never showed (no first-seen time; a timing check needs both)' })
    .toEqual([]);
  return firstSeen(page);
}

/** Makes the quarantine copy fail (a full disk) while sessionStorage 'fail-orphan-copy' is '1'. */
async function failOrphanCopies(page: Page): Promise<void> {
  await page.addInitScript((prefix) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function setItem(this: Storage, key: string, value: string) {
      if (String(key).startsWith(prefix) && window.sessionStorage.getItem('fail-orphan-copy') === '1') {
        const w = window as unknown as { __orphanCopyFailures?: number };
        w.__orphanCopyFailures = (w.__orphanCopyFailures ?? 0) + 1;
        throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      }
      return original.call(this, key, value);
    };
    if (window.sessionStorage.getItem('fail-orphan-copy') === null) window.sessionStorage.setItem('fail-orphan-copy', '1');
  }, ORPHAN_PREFIX);
}

test('owner = A, B signs in: B never sees or pushes A ledger, nothing is quarantined', async ({ page }) => {
  const state: State = { holdChunk: false, held: [], pushed: [], restSeen: 0 };
  await install(page, state);
  await watchFor(page, A_NOTE);
  await seed(page, { [OWNER_KEY]: A_ID, [LEDGER_KEY]: ledgerRaw(A_NOTE) });
  await page.goto('/ledger');
  await ownerIs(page, B.userId);
  await expect(page.getByText(LEDGER_TITLE).first()).toBeVisible();
  await expect(page.getByText(LOADING)).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(await sawForbidden(page)).toEqual([]);
  expect(state.pushed.filter((p) => p.includes(A_NOTE))).toEqual([]);
  expect(Object.keys(await orphans(page))).toEqual([]);
});

test('no owner + Studio data, B signs in twice: quarantined byte for byte, never shown or pushed, copies never overwrite each other', async ({ page }) => {
  const state: State = { holdChunk: false, held: [], pushed: [], restSeen: 0 };
  const firstLedger = ledgerRaw('无主账单一');
  const firstBlocks = blocksRaw('无主时间块一');
  await install(page, state);
  await watchFor(page, '无主');
  await seed(page, { [LEDGER_KEY]: firstLedger, [BLOCKS_KEY]: firstBlocks });
  await page.goto('/ledger');
  await ownerIs(page, B.userId);
  await expect(page.getByText(LEDGER_TITLE).first()).toBeVisible();

  const first = await orphans(page);
  const firstLedgerKey = Object.keys(first).find((k) => k.endsWith(':' + LEDGER_KEY));
  const firstBlocksKey = Object.keys(first).find((k) => k.endsWith(':' + BLOCKS_KEY));
  expect(firstLedgerKey).toBeDefined();
  expect(firstBlocksKey).toBeDefined();
  expect(first[firstLedgerKey as string]).toBe(firstLedger);
  expect(first[firstBlocksKey as string]).toBe(firstBlocks);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/quarantined-empty-390.png' });

  // A second sign-in on the same device finds new data with no owner (e.g. the owner key lost in a sign-out race).
  // The app is closed first (about:blank) so no sync of the running page reads the storage being rewritten.
  const secondLedger = ledgerRaw('无主账单二');
  await page.goto('about:blank');
  const editor = await page.context().newPage();
  await editor.goto('/manifest.webmanifest');
  await editor.evaluate(
    ({ owner, key, raw }) => {
      localStorage.removeItem(owner);
      localStorage.setItem(key, raw);
    },
    { owner: OWNER_KEY, key: LEDGER_KEY, raw: secondLedger },
  );
  await editor.close();
  await page.goto('/ledger');
  await ownerIs(page, B.userId);
  await expect(page.getByText(LEDGER_TITLE).first()).toBeVisible();
  await expect.poll(async () => Object.keys(await orphans(page)).filter((k) => k.endsWith(':' + LEDGER_KEY)).length).toBe(2);
  const all = await orphans(page);
  for (const [key, value] of Object.entries(first)) expect(all[key]).toBe(value);
  const secondKey = Object.keys(all).find((k) => k.endsWith(':' + LEDGER_KEY) && k !== firstLedgerKey) as string;
  expect(all[secondKey]).toBe(secondLedger);
  expect(secondKey.split(':')[1]).not.toBe((firstLedgerKey as string).split(':')[1]);

  await page.waitForTimeout(500);
  expect(await sawForbidden(page)).toEqual([]);
  expect(state.pushed.filter((p) => p.includes('无主'))).toEqual([]);
});

test('Studio waits for the owner check from the first frame: header and loading card only, never A content', async ({ page }) => {
  const state: State = { holdChunk: true, held: [], pushed: [], restSeen: 0 };
  await install(page, state);
  await watchFor(page, A_NOTE);
  await timeFirstSeen(page, [LEDGER_TITLE, LOADING]);
  await seed(page, { [OWNER_KEY]: A_ID, [LEDGER_KEY]: ledgerRaw(A_NOTE) });
  await page.goto('/ledger');
  // Signed in (the app asked for B's rows) while the Studio chunk is still held.
  await expect.poll(() => state.restSeen).toBeGreaterThan(0);
  await expect.poll(() => state.held.length).toBeGreaterThan(0);
  // Hold the owner check: the sync reads the session through supabase-js. With the stored token now due, that read
  // refreshes it first, and the refresh waits here (a slow network at sign-in). B stays signed in meanwhile.
  let releaseToken: () => void = () => undefined;
  state.holdToken = new Promise<void>((resolve) => {
    releaseToken = resolve;
  });
  await page.evaluate(() => {
    const raw = localStorage.getItem('sb-127-auth-token');
    if (!raw) throw new Error('no stored session');
    const stored = JSON.parse(raw) as { expires_at: number };
    stored.expires_at = Math.floor(Date.now() / 1000) - 10;
    localStorage.setItem('sb-127-auth-token', JSON.stringify(stored));
  });
  for (const release of state.held.splice(0)) release();
  state.holdChunk = false;

  await expect(page.getByText(LEDGER_TITLE).first()).toBeVisible();
  // The header is complete at once (title and description); the loading card follows only after 300 ms.
  await expect(page.getByText(LEDGER_DESCRIPTION, { exact: true })).toBeVisible();
  await expect(page.getByText(LOADING)).toBeVisible();
  const seen = await settledFirstSeen(page, [LEDGER_TITLE, LOADING]);
  expect(seen[LOADING] - seen[LEDGER_TITLE]).toBeGreaterThanOrEqual(200);
  // Still held a while later: still only the loading card.
  await page.waitForTimeout(800);
  await expect(page.getByText(LOADING)).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), OWNER_KEY)).toBe(A_ID);
  expect(await sawForbidden(page)).toEqual([]);
  const before = await headerBoxes(page, LEDGER_TITLE, LEDGER_DESCRIPTION);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/owner-check-loading-390.png' });
  if (SHOTS) await page.screenshot({ path: SHOTS + '/header-before-load-390.png' });

  // The 「记录」 sheet (on Today) while waiting: no Studio tabs yet, so they cannot be the opening tab.
  await page.getByRole('button', { name: '今日', exact: true }).click();
  await page.getByRole('button', { name: '记录', exact: true }).first().click();
  await expect(page.getByText('体重', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('记账 ¥', { exact: true })).toHaveCount(0);
  await expect(page.getByText('时间块', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '关闭', exact: true }).first().click();
  expect(await sawForbidden(page)).toEqual([]);

  releaseToken();
  state.holdToken = undefined;
  await ownerIs(page, B.userId);
  await page.goto('/ledger');
  await expect(page.getByText(LEDGER_TITLE).first()).toBeVisible();
  await expect(page.getByText(LOADING)).toHaveCount(0);
  await page.waitForTimeout(500);
  expectSameHeader(before, await headerBoxes(page, LEDGER_TITLE, LEDGER_DESCRIPTION));
  if (SHOTS) await page.screenshot({ path: SHOTS + '/header-after-load-390.png' });
  expect(await sawForbidden(page)).toEqual([]);
  expect(state.pushed.filter((p) => p.includes(A_NOTE))).toEqual([]);
});

test('the Studio chunk download waits the same way: full header at once (with the blank right-side placeholder), card after 300 ms, no jump', async ({ page }) => {
  const state: State = { holdChunk: true, held: [], pushed: [], restSeen: 0 };
  await install(page, state);
  await timeFirstSeen(page, [STUDY_TITLE, LOADING]);
  await seed(page, { [OWNER_KEY]: B.userId });
  await page.goto('/study');
  await expect.poll(() => state.held.length).toBeGreaterThan(0);
  await expect(page.getByRole('heading', { name: STUDY_TITLE })).toBeVisible();
  await expect(page.getByText(STUDY_DESCRIPTION, { exact: true })).toBeVisible();
  await expect(page.getByText(LOADING)).toBeVisible();
  const seen = await settledFirstSeen(page, [STUDY_TITLE, LOADING]);
  // The card's 300 ms runs from its mount, in (or after) the commit that renders the header.
  expect(seen[LOADING] - seen[STUDY_TITLE]).toBeGreaterThanOrEqual(200);
  const before = await headerBoxes(page, STUDY_TITLE, STUDY_DESCRIPTION);
  for (const release of state.held.splice(0)) release();
  state.holdChunk = false;
  await expect(page.getByText(LOADING)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /今日已读/ })).toBeVisible();
  expectSameHeader(before, await headerBoxes(page, STUDY_TITLE, STUDY_DESCRIPTION));
});

test('a quarantine copy that fails: Studio error state with 「重试」, nothing shown, reset or pushed; retry quarantines', async ({ page }) => {
  const state: State = { holdChunk: false, held: [], pushed: [], restSeen: 0 };
  const raw = ledgerRaw(A_NOTE);
  await install(page, state);
  await watchFor(page, A_NOTE);
  await failOrphanCopies(page);
  await seed(page, { [LEDGER_KEY]: raw });
  await page.goto('/ledger');
  await expect(page.getByText(COPY_FAILED)).toBeVisible();
  await expect(page.getByRole('button', { name: '重试' })).toBeVisible();
  await expect(page.getByText(LEDGER_TITLE).first()).toBeVisible();
  await expect(page.getByText(LOADING)).toHaveCount(0);
  // The original keys are exactly as they were; nothing copied, no owner written.
  expect(await page.evaluate((key) => localStorage.getItem(key), LEDGER_KEY)).toBe(raw);
  expect(await page.evaluate((key) => localStorage.getItem(key), OWNER_KEY)).toBeNull();
  expect(Object.keys(await orphans(page))).toEqual([]);
  expect(await sawForbidden(page)).toEqual([]);
  if (SHOTS) await page.screenshot({ path: SHOTS + '/copy-failed-390.png' });

  // 「重试」 runs the quarantine again: still failing, it tries the copy again and stays in the same state.
  const failures = () => page.evaluate(() => (window as unknown as { __orphanCopyFailures?: number }).__orphanCopyFailures ?? 0);
  const attemptsBefore = await failures();
  expect(attemptsBefore).toBeGreaterThan(0);
  await page.getByRole('button', { name: '重试' }).click();
  await expect.poll(failures).toBeGreaterThan(attemptsBefore);
  await expect(page.getByText(COPY_FAILED)).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), LEDGER_KEY)).toBe(raw);
  expect(Object.keys(await orphans(page))).toEqual([]);

  // The disk is writable again: the next 「重试」 (or the next sync on focus) quarantines.
  await page.evaluate(() => window.sessionStorage.setItem('fail-orphan-copy', '0'));
  const retryButton = page.getByRole('button', { name: '重试' });
  if (await retryButton.isVisible()) await retryButton.click({ timeout: 3_000 }).catch(() => undefined);
  await ownerIs(page, B.userId);
  await expect(page.getByText(COPY_FAILED)).toHaveCount(0);
  const copies = await orphans(page);
  expect(Object.entries(copies).find(([key]) => key.endsWith(':' + LEDGER_KEY))?.[1]).toBe(raw);
  await page.waitForTimeout(500);
  expect(await sawForbidden(page)).toEqual([]);
  expect(state.pushed.filter((p) => p.includes(A_NOTE))).toEqual([]);
});

test.describe('local mode (dev build, no session)', () => {
  test.use({ baseURL: 'http://127.0.0.1:4174' });

  test('entering local mode records owner = local; local records then show as usual', async ({ page }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    await page.getByRole('button', { name: '先不登录，直接用' }).click();
    await expect(page.getByRole('alert', { name: '数据只存在这台设备上' })).toBeVisible();
    await page.goto('/ledger');
    // The dev build's first bundle load: as slow as the held-copy wait below on a busy machine.
    await ownerIs(page, LOCAL_OWNER, 30_000);
    await page.evaluate(
      ({ key, raw }) => localStorage.setItem(key, raw),
      { key: LEDGER_KEY, raw: ledgerRaw('本地模式账单') },
    );
    await page.reload();
    await expect(page.getByText('本地模式账单').first()).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(LOADING)).toHaveCount(0);
    expect(Object.keys(await orphans(page))).toEqual([]);
    expect(await page.evaluate((key) => localStorage.getItem(key), OWNER_KEY)).toBe(LOCAL_OWNER);
  });

  test('local mode over owner = A (session expired): Studio held closed, A data untouched byte for byte, never shown, never written', async ({ page }) => {
    test.setTimeout(90_000);
    await watchFor(page, A_NOTE);
    await page.addInitScript(
      ({ owner, ownerId, key, raw, watched }) => {
        const w = window as unknown as { __studioWrites?: string[] };
        w.__studioWrites = [];
        if (sessionStorage.getItem('local-seeded') !== '1') {
          sessionStorage.setItem('local-seeded', '1');
          localStorage.setItem('viastela.local_mode', '1');
          localStorage.setItem(owner, ownerId);
          localStorage.setItem(key, raw);
        }
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function setItem(this: Storage, k: string, v: string) {
          if (watched.includes(String(k))) w.__studioWrites?.push(String(k));
          return original.call(this, k, v);
        };
        const remove = Storage.prototype.removeItem;
        Storage.prototype.removeItem = function removeItem(this: Storage, k: string) {
          if (watched.includes(String(k))) w.__studioWrites?.push('remove ' + String(k));
          return remove.call(this, k);
        };
      },
      { owner: OWNER_KEY, ownerId: A_ID, key: LEDGER_KEY, raw: ledgerRaw(A_NOTE), watched: [OWNER_KEY, LEDGER_KEY, BLOCKS_KEY] },
    );
    await page.goto('/ledger');
    await expect(page.getByText(HELD_COPY)).toBeVisible({ timeout: 30_000 });
    // Hazel's empty state: no button in the page body (the tab bar aside), nothing of A's account.
    await expect(page.getByRole('button', { name: /重试|登录|Try again|Sign in/ })).toHaveCount(0);
    await expect(page.getByText(/@example.com|user-a|11111111-1111/)).toHaveCount(0);
    await expect(page.getByText(LEDGER_TITLE).first()).toBeVisible();
    await expect(page.getByText(LOADING)).toHaveCount(0);
    await page.waitForTimeout(800);
    expect(await sawForbidden(page)).toEqual([]);
    expect(await page.evaluate((key) => localStorage.getItem(key), OWNER_KEY)).toBe(A_ID);
    expect(await page.evaluate((key) => localStorage.getItem(key), LEDGER_KEY)).toBe(ledgerRaw(A_NOTE));
    expect(Object.keys(await orphans(page))).toEqual([]);
    expect(await page.evaluate(() => (window as unknown as { __studioWrites?: string[] }).__studioWrites ?? [])).toEqual([]);
    if (SHOTS) await page.screenshot({ path: SHOTS + '/local-mode-held-390.png' });
  });
});
