/**
 * G1 baseline, measured on main before the 5-tab navigation work. Two things are fixed here so the new navigation
 * can only match or beat them:
 *
 *   1. Where the 「记录」 button is on 今日 (y in CSS px, 390 and 1280 wide), for an account with a weigh-in
 *      (the design baseline loading.spec.ts also holds: 236 / 252) and for a new account with nothing logged.
 *   2. How many presses it takes to log weight, one training set and one study record, as e2e/g1.spec.ts does it
 *      (the per-row buttons), and through the one main 「记录」 button and its type chips, which is the entry the
 *      new 今日 keeps. A press is a trusted pointerdown on the page; a field is one fill. Ledger (记账) goes through
 *      the main button only. 时间块 is not measured: its form is not a click path yet (PROGRESS.md "Stubbed").
 *
 * Presses and fields may only go down. If a change makes the numbers smaller, lower the constants in the same
 * change; if it makes them larger, that is a G1 regression and the change is wrong. Made-up data only.
 */
import { expect, test, type Page } from '@playwright/test';

import { recordSheetHeading, rowRecordButton, typeChip, waitForTodayLoaded } from './selectors';
import { installApi, signIn, weightRow } from './session';

test.use({ timezoneId: 'UTC' });
test.describe.configure({ timeout: 90_000 });

const day = '2026-10-29';

/** The 「记录」 button's top edge on 今日. Equal on purpose: moving it is a design change, not a regression to tolerate. */
const RECORD_Y = { phone: 236, desktop: 252 } as const;

/**
 * Presses (pointerdown) and fields (fill) per record kind, as measured on main 0ea6379. Ceilings: fewer is fine,
 * more is a regression.
 */
const MAX = {
  rows: {
    weight: { presses: 2, fields: 1 },
    training: { presses: 4, fields: 2 },
    study: { presses: 2, fields: 1 },
  },
  main: {
    weight: { presses: 2, fields: 1 },
    training: { presses: 5, fields: 2 },
    study: { presses: 3, fields: 1 },
    ledger: { presses: 3, fields: 1 },
  },
} as const;

async function countPresses(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const w = window as unknown as { __presses: number };
    w.__presses = 0;
    document.addEventListener(
      'pointerdown',
      (event) => {
        if (event.isTrusted) w.__presses += 1;
      },
      true,
    );
  });
}

async function presses(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __presses: number }).__presses);
}

/** Runs one step and returns how many presses and fields it took. */
async function measure(page: Page, step: (field: () => void) => Promise<void>): Promise<{ presses: number; fields: number }> {
  const before = await presses(page);
  let fields = 0;
  await step(() => {
    fields += 1;
  });
  return { presses: (await presses(page)) - before, fields };
}

async function recordButtonY(page: Page): Promise<number> {
  const box = await page.getByRole('button', { name: '记录', exact: true }).first().boundingBox();
  expect(box).not.toBeNull();
  return box!.y;
}

for (const viewport of [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 844 },
] as const) {
  test('G1 baseline: 「记录」 sits at y=' + RECORD_Y[viewport.name] + ' at ' + viewport.width + ' wide, with a weigh-in and on a new account', async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.clock.install({ time: new Date(day + 'T08:00:00.000Z') });
    await signIn(page);
    await installApi(page, { weights: [weightRow('w-1', day, 76.4)] });
    await page.goto('/');
    await expect(page.getByTestId('today-records').getByText('晨重', { exact: true })).toBeVisible();
    expect(await recordButtonY(page), 'with a weigh-in').toBe(RECORD_Y[viewport.name]);

    // A new account: nothing logged, so the empty states ("先记第一笔") sit under the same header. Same y.
    const fresh = await page.context().newPage();
    await fresh.setViewportSize({ width: viewport.width, height: viewport.height });
    await fresh.clock.install({ time: new Date(day + 'T08:00:00.000Z') });
    await signIn(fresh);
    await installApi(fresh, { weights: [] });
    await fresh.goto('/');
    await waitForTodayLoaded(fresh);
    expect(await recordButtonY(fresh), 'new account').toBe(RECORD_Y[viewport.name]);
    test.info().annotations.push({ type: 'record-y-' + viewport.width, description: String(RECORD_Y[viewport.name]) });
  });
}

/** `freezeClock`: the record forms need no timers; the ledger form loads Studio, which does (owner gate, sync bridge). */
async function startToday(page: Page, freezeClock = true): Promise<void> {
  await page.setViewportSize({ width: 390, height: 844 });
  await countPresses(page);
  await page.clock.install({ time: new Date(day + 'T08:00:00.000Z') });
  await signIn(page);
  await installApi(page, { weights: [] });
  await page.goto('/');
  await waitForTodayLoaded(page);
  if (freezeClock) await page.clock.pauseAt(day + 'T08:01:00.000Z');
}

type Cost = { presses: number; fields: number };
function expectWithin(label: string, got: Cost, max: Cost): void {
  test.info().annotations.push({ type: 'g1-' + label, description: 'presses=' + got.presses + ' fields=' + got.fields });
  expect(got.presses, label + ' presses').toBeLessThanOrEqual(max.presses);
  expect(got.fields, label + ' fields').toBeLessThanOrEqual(max.fields);
}

test('G1 baseline: presses to log weight, a training set and a study record from the per-row buttons (the e2e/g1.spec.ts path)', async ({ page }) => {
  await startToday(page);

  const weight = await measure(page, async (field) => {
    await rowRecordButton(page, 'weight').click();
    await expect(recordSheetHeading(page, 'weight')).toBeVisible();
    await page.getByRole('textbox', { name: '体重（kg）' }).fill('72.4');
    field();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('晨重', { exact: true })).toBeVisible();
  });

  const training = await measure(page, async (field) => {
    await rowRecordButton(page, 'training').click();
    await expect(recordSheetHeading(page, 'training')).toBeVisible();
    await page.getByRole('button', { name: '深蹲', exact: true }).click();
    await page.getByRole('textbox', { name: '重量（kg）' }).fill('40');
    field();
    await page.getByRole('textbox', { name: '次数' }).fill('8');
    field();
    await page.getByRole('button', { name: '保存这一组' }).click();
    await expect(page.getByText('8 次 · 40 kg')).toBeVisible();
    await page.getByRole('button', { name: '完成' }).click();
    await expect(page.getByRole('button', { name: '深蹲 1 组' })).toBeVisible();
  });

  const study = await measure(page, async (field) => {
    await rowRecordButton(page, 'study').click();
    await expect(recordSheetHeading(page, 'study')).toBeVisible();
    await page.getByRole('textbox', { name: '主题' }).fill('英语');
    field();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByRole('button', { name: '英语 30 分钟' })).toBeVisible();
  });

  expectWithin('rows-weight', weight, MAX.rows.weight);
  expectWithin('rows-training', training, MAX.rows.training);
  expectWithin('rows-study', study, MAX.rows.study);
});

test('G1 baseline: presses to log weight, a training set, and a study record through the main 「记录」 button', async ({ page }) => {
  await startToday(page);
  const main = page.getByRole('button', { name: '记录', exact: true }).first();

  const weight = await measure(page, async (field) => {
    await main.click();
    await expect(recordSheetHeading(page)).toBeVisible();
    await page.getByRole('textbox', { name: '体重（kg）' }).fill('72.4');
    field();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByText('晨重', { exact: true })).toBeVisible();
  });

  const training = await measure(page, async (field) => {
    await main.click();
    await typeChip(page, '训练').click();
    await page.getByRole('button', { name: '深蹲', exact: true }).click();
    await page.getByRole('textbox', { name: '重量（kg）' }).fill('40');
    field();
    await page.getByRole('textbox', { name: '次数' }).fill('8');
    field();
    await page.getByRole('button', { name: '保存这一组' }).click();
    await expect(page.getByText('8 次 · 40 kg')).toBeVisible();
    await page.getByRole('button', { name: '完成' }).click();
    await expect(page.getByRole('button', { name: '深蹲 1 组' })).toBeVisible();
  });

  const study = await measure(page, async (field) => {
    await main.click();
    await typeChip(page, '学习').click();
    await page.getByRole('textbox', { name: '主题' }).fill('英语');
    field();
    await page.getByRole('button', { name: '保存', exact: true }).click();
    await expect(page.getByRole('button', { name: '英语 30 分钟' })).toBeVisible();
  });

  expectWithin('main-weight', weight, MAX.main.weight);
  expectWithin('main-training', training, MAX.main.training);
  expectWithin('main-study', study, MAX.main.study);
});

test('G1 baseline: presses to log a ledger entry (记账) through the main 「记录」 button', async ({ page }) => {
  await startToday(page, false);
  const main = page.getByRole('button', { name: '记录', exact: true }).first();

  const ledger = await measure(page, async (field) => {
    await main.click();
    await page.getByRole('button', { name: '记账' }).click();
    await page.getByRole('textbox', { name: '一句话智能记账（选填，输入后回车直接入账）' }).fill('基线早餐 11 现金');
    field();
    await page.getByRole('button', { name: '保存账单' }).click();
    await expect(page.getByRole('textbox', { name: '一句话智能记账（选填，输入后回车直接入账）' })).toHaveCount(0);
  });

  expectWithin('main-ledger', ledger, MAX.main.ledger);
});
