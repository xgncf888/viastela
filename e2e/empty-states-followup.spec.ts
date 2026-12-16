import { expect, test, type Page } from '@playwright/test';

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
