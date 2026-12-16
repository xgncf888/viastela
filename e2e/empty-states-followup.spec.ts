import { expect, test, type Page } from '@playwright/test';

import { todayEmptyTitle } from './selectors';
import { installApi, signIn, weightRow, type WeightRow } from './session';

// Follow-up to the record-line empty states: a soft-deleted newest weight never feeds 「再记 X kg」.

const day = '2026-10-27';
const older = '2026-10-26';
const oldest = '2026-10-25';

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

function deleted(row: WeightRow): WeightRow {
  return { ...row, deleted_at: `${day}T07:00:00.000Z` };
}

async function start(page: Page, weights: WeightRow[]) {
  await page.clock.install({ time: new Date(`${day}T09:00:00.000Z`) });
  await signIn(page);
  const weightReads: string[] = [];
  page.on('request', (request) => {
    if (request.method() === 'GET' && request.url().includes('/rest/v1/weight_records')) weightReads.push(request.url());
  });
  await installApi(page, { weights });
  return weightReads;
}

test('newest weight soft-deleted: 今日 falls back to the newest weight still live for 再记 X kg', async ({ page }) => {
  const reads = await start(page, [
    weightRow('w-1', oldest, 70),
    weightRow('w-2', older, 72.4),
    deleted(weightRow('w-3', day, 66.2)),
  ]);
  await page.goto('/');
  const box = page.getByTestId('empty-today');
  await expect(box.getByRole('button', { name: '再记 72.4 kg', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '再记 66.2 kg' })).toHaveCount(0);
  await expect(page.getByText('66.2', { exact: false })).toHaveCount(0);
  await expect(page.getByText('晨重', { exact: true })).toHaveCount(0);
  expect(reads.length).toBeGreaterThan(0);
  for (const url of reads) expect(url).toContain('deleted_at=is.null');
  await box.getByRole('button', { name: '再记 72.4 kg', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '体重（kg）' })).toHaveValue('72.4');
});

test('only weight soft-deleted: 今日 offers 记一笔, not 再记 of the deleted weight', async ({ page }) => {
  await start(page, [deleted(weightRow('w-1', older, 66.2))]);
  await page.goto('/');
  const box = page.getByTestId('empty-today');
  await expect(box.getByRole('button', { name: '记一笔', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: /再记/ })).toHaveCount(0);
  await expect(page.getByText('66.2', { exact: false })).toHaveCount(0);
});

// The page empty-state title follows the 04:00 day switch. Pin both sides with page.clock so the
// result does not depend on when CI runs.
for (const { at, title, other } of [
  { at: `${day}T02:00:00.000Z`, title: '这天没有记录', other: '今天还没有记录' },
  { at: `${day}T12:00:00.000Z`, title: '今天还没有记录', other: '这天没有记录' },
]) {
  test(`empty 今日 at UTC ${at.slice(11, 16)}: the empty-state title is 「${title}」`, async ({ page }) => {
    await page.clock.install({ time: new Date(at) });
    await signIn(page);
    await installApi(page, { weights: [] });
    await page.goto('/');
    const box = page.getByTestId('empty-today');
    await expect(box).toBeVisible();
    await expect(box.getByText(title, { exact: true })).toBeVisible();
    await expect(page.getByText(other, { exact: true })).toHaveCount(0);
    await expect(todayEmptyTitle(page)).toHaveText(title);
  });
}

// Partial day: training logged on the accounting day, no weight. The grey line follows the same
// day switch: 「这天还没有记体重」 before 04:00, 「今天还没有记体重」 from 04:00.
for (const { at, accountingDay, line, other } of [
  { at: `${day}T02:00:00.000Z`, accountingDay: older, line: '这天还没有记体重', other: '今天还没有记体重' },
  { at: `${day}T12:00:00.000Z`, accountingDay: day, line: '今天还没有记体重', other: '这天还没有记体重' },
]) {
  test(`training but no weight at UTC ${at.slice(11, 16)}: the grey line is 「${line}」`, async ({ page }) => {
    await page.clock.install({ time: new Date(at) });
    await signIn(page);
    await installApi(page, {
      weights: [],
      training: [
        {
          id: 't-1',
          exercise: '深蹲',
          reps: 8,
          weight_kg: 60,
          band_level: null,
          recorded_at: `${accountingDay}T09:00:00.000Z`,
          tz: 'UTC',
          local_day: accountingDay,
          updated_at: `${accountingDay}T09:00:00.000Z`,
        },
      ],
    });
    await page.goto('/');
    const missing = page.getByTestId('today-weight-missing');
    await expect(missing).toBeVisible();
    await expect(missing).toHaveText(line);
    await expect(page.getByText(other, { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('empty-today')).toHaveCount(0);
  });
}
