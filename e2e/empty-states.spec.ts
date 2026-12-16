import { expect, test, type Locator, type Page } from '@playwright/test';

import { recordSheetHeading } from './selectors';
import { installApi, signIn, weightRow, type StudyRow, type TrainingRow } from './session';

// Empty states of the record line (Hazel's rules): one EmptyState per surface, testID empty-<module>,
// no illustration or description, one button that opens the right record sheet, and never a flash of
// empty while loading or after a failed load.

const day = '2026-10-27';
const older = '2026-10-26';
const LOAD_FAILED = '没加载出来，检查网络后再试';

test.use({ timezoneId: 'UTC', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });

function trainingRow(): TrainingRow {
  return {
    id: 't-1',
    exercise: '深蹲',
    reps: 8,
    weight_kg: 60,
    band_level: null,
    recorded_at: `${older}T09:00:00.000Z`,
    tz: 'UTC',
    local_day: older,
    updated_at: `${older}T09:00:00.000Z`,
  };
}

function studyRow(): StudyRow {
  return {
    id: 's-1',
    topic: '英语',
    duration_minutes: 30,
    note: null,
    recorded_at: `${older}T09:00:00.000Z`,
    tz: 'UTC',
    local_day: older,
    updated_at: `${older}T09:00:00.000Z`,
  };
}

async function start(page: Page, options: Parameters<typeof installApi>[1], locale: 'zh' | 'en' = 'zh') {
  await page.clock.install({ time: new Date(`${day}T09:00:00.000Z`) });
  await signIn(page);
  if (locale === 'en') {
    await page.addInitScript(() => localStorage.setItem('viastela.locale.v1', 'en'));
  }
  await installApi(page, options);
}

type Table = 'weight_records' | 'training_sets' | 'study_records';

/** Holds every GET of one table until release() is called. Later routes win, fallback() hands over to installApi. */
async function holdTable(page: Page, table: Table): Promise<() => void> {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/rest/v1/${table}*`, async (route) => {
    if (route.request().method() === 'GET') await gate;
    await route.fallback();
  });
  return release;
}

async function failTable(page: Page, table: Table): Promise<void> {
  await page.route(`**/rest/v1/${table}*`, async (route) => {
    if (route.request().method() !== 'GET') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 500,
      headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' },
      body: JSON.stringify({ message: 'boom' }),
    });
  });
}

/** One EmptyState: only the title and one button. No description, no illustration. */
async function expectPlainEmpty(box: Locator, title: string, button: string) {
  await expect(box).toBeVisible();
  await expect(box.getByText(title, { exact: true })).toBeVisible();
  await expect(box.getByRole('button')).toHaveCount(1);
  await expect(box.getByRole('button', { name: button, exact: true })).toBeVisible();
  await expect(box.locator('img')).toHaveCount(0);
  await expect(box.getByTestId('empty-illustration')).toHaveCount(0);
  // The title and the button label are the only text.
  await expect(box).toHaveText(new RegExp(`^${title}${button.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`));
}

async function openToggle(page: Page) {
  await page.getByRole('button', { name: /今日已读/ }).click();
}

test.describe('今日 empty-today', () => {
  test('no record ever: title, one 记一笔 button, no illustration or description, opens the weight sheet', async ({ page }) => {
    await start(page, { weights: [] });
    await page.goto('/');
    const box = page.getByTestId('empty-today');
    await expectPlainEmpty(box, '今天还没有记录', '记一笔');
    await expect(page.getByText('记下体重后，这里会显示近 7 日均重。')).toHaveCount(0);
    await box.getByRole('button', { name: '记一笔', exact: true }).click();
    await expect(recordSheetHeading(page)).toBeVisible();
    await expect(page.getByRole('textbox', { name: '体重（kg）' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: '体重（kg）' })).toHaveValue('');
  });

  test('older weight but none today: the one button is 再记 X kg and opens the sheet with that weight', async ({ page }) => {
    await start(page, { weights: [weightRow('w-1', older, 72.4)] });
    await page.goto('/');
    const box = page.getByTestId('empty-today');
    await expectPlainEmpty(box, '今天还没有记录', '再记 72.4 kg');
    await expect(page.getByText('再记会带上上次的体重，点保存后才会写入。')).toHaveCount(0);
    await box.getByRole('button', { name: '再记 72.4 kg', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '体重（kg）' })).toHaveValue('72.4');
  });

  test('a record today means no empty state', async ({ page }) => {
    await start(page, { weights: [weightRow('w-1', day, 72.4)] });
    await page.goto('/');
    await expect(page.getByText('晨重', { exact: true })).toBeVisible();
    await expect(page.getByTestId('empty-today')).toHaveCount(0);
  });

  test('loading is not empty: nothing shows until the list arrives, then the empty state appears', async ({ page }) => {
    await start(page, { weights: [] });
    const release = await holdTable(page, 'weight_records');
    await page.goto('/');
    // Past the skeleton delay, still waiting: the skeleton is on screen and there is no empty state.
    await expect(page.locator('[aria-busy="true"]').first()).toBeVisible();
    await page.waitForTimeout(1_500);
    await expect(page.getByTestId('empty-today')).toHaveCount(0);
    await expect(page.getByText('今天还没有记录', { exact: true })).toHaveCount(0);
    release();
    await expect(page.getByTestId('empty-today')).toBeVisible();
  });

  test('a failed load is an error, not empty', async ({ page }) => {
    await start(page, { weights: [] });
    await failTable(page, 'weight_records');
    await page.goto('/');
    await expect(page.getByText(LOAD_FAILED).first()).toBeVisible();
    await expect(page.getByTestId('empty-today')).toHaveCount(0);
    await expect(page.getByText('今天还没有记录', { exact: true })).toHaveCount(0);
  });

  test('English copy', async ({ page }) => {
    await start(page, { weights: [] }, 'en');
    await page.goto('/');
    await expectPlainEmpty(page.getByTestId('empty-today'), 'Nothing logged today', 'Log');
  });
});

test.describe('训练 empty-training (/fitness)', () => {
  test('no sets ever: 还没有训练记录 with 记训练, opens the training sheet', async ({ page }) => {
    await start(page, { weights: [weightRow('w-1', day, 72.4)] });
    await page.goto('/fitness');
    const box = page.getByTestId('empty-training');
    await expectPlainEmpty(box, '还没有训练记录', '记训练');
    await expect(page.getByText('今日尚未记录训练组', { exact: false })).toHaveCount(0);
    await box.getByRole('button', { name: '记训练', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '体重（kg）' })).toHaveCount(0);
    await expect(recordSheetHeading(page, 'training')).toBeVisible();
  });

  test('older sets but none today: one grey line, no button', async ({ page }) => {
    await start(page, { weights: [], training: [trainingRow()] });
    await page.goto('/fitness');
    const line = page.getByTestId('empty-training-today');
    await expect(line).toHaveText('今天还没有训练记录');
    await expect(line.getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('empty-training')).toHaveCount(0);
  });

  test('loading is not empty', async ({ page }) => {
    await start(page, { weights: [] });
    const release = await holdTable(page, 'training_sets');
    await page.goto('/fitness');
    await page.waitForTimeout(2_000);
    await expect(page.getByTestId('empty-training')).toHaveCount(0);
    await expect(page.getByText('还没有训练记录', { exact: true })).toHaveCount(0);
    release();
    await expect(page.getByTestId('empty-training')).toBeVisible();
  });

  test('a failed load is an error banner, not empty', async ({ page }) => {
    await start(page, { weights: [] });
    await failTable(page, 'training_sets');
    await page.goto('/fitness');
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    await expect(page.getByTestId('empty-training')).toHaveCount(0);
    await expect(page.getByText('还没有训练记录', { exact: true })).toHaveCount(0);
  });

  test('English copy', async ({ page }) => {
    await start(page, { weights: [] }, 'en');
    await page.goto('/fitness');
    await expectPlainEmpty(page.getByTestId('empty-training'), 'No workouts yet', 'Log workout');
  });
});

test.describe('学习 empty-study (/study)', () => {
  test('no study ever: 还没有学习记录 with 记学习, opens the study sheet, the long hint is gone', async ({ page }) => {
    await start(page, { weights: [] });
    await page.goto('/study');
    await openToggle(page);
    const box = page.getByTestId('empty-study');
    await expectPlainEmpty(box, '还没有学习记录', '记学习');
    await expect(page.getByText('已阅藏书印', { exact: false })).toHaveCount(0);
    await expect(page.getByText('+25 分钟', { exact: false })).toHaveCount(0);
    await box.getByRole('button', { name: '记学习', exact: true }).click();
    await expect(page.getByRole('textbox', { name: '主题' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: '体重（kg）' })).toHaveCount(0);
  });

  test('older study but none today: one grey line, no button', async ({ page }) => {
    await start(page, { weights: [], study: [studyRow()] });
    await page.goto('/study');
    await openToggle(page);
    const line = page.getByTestId('empty-study-today');
    await expect(line).toHaveText('今天还没有学习记录');
    await expect(line.getByRole('button')).toHaveCount(0);
    await expect(page.getByTestId('empty-study')).toHaveCount(0);
  });

  test('loading is not empty', async ({ page }) => {
    await start(page, { weights: [] });
    const release = await holdTable(page, 'study_records');
    await page.goto('/study');
    await openToggle(page);
    await page.waitForTimeout(2_000);
    await expect(page.getByTestId('empty-study')).toHaveCount(0);
    await expect(page.getByText('还没有学习记录', { exact: true })).toHaveCount(0);
    release();
    await expect(page.getByTestId('empty-study')).toBeVisible();
  });

  test('a failed load is an error banner, not empty', async ({ page }) => {
    await start(page, { weights: [] });
    await failTable(page, 'study_records');
    await page.goto('/study');
    await openToggle(page);
    await expect(page.getByText(LOAD_FAILED)).toBeVisible();
    await expect(page.getByTestId('empty-study')).toHaveCount(0);
    await expect(page.getByText('还没有学习记录', { exact: true })).toHaveCount(0);
  });

  test('English copy', async ({ page }) => {
    await start(page, { weights: [] }, 'en');
    await page.goto('/study');
    await page.getByRole('button', { name: /Today 0m/ }).click();
    await expectPlainEmpty(page.getByTestId('empty-study'), 'No study logged yet', 'Log study');
  });
});

test.describe('我的 › 同步 empty-sync', () => {
  test('nothing synced: one grey line and no button', async ({ page }) => {
    await start(page, { weights: [] });
    await page.goto('/me');
    await page.getByRole('button', { name: /^展开 全量备份同步/ }).click();
    const line = page.getByTestId('empty-sync');
    await expect(line).toBeVisible();
    await expect(line).toHaveText('还没有同步数据');
    await expect(line.getByRole('button')).toHaveCount(0);
    await expect(page.getByText('暂无同步数据')).toHaveCount(0);
    await expect(page.getByText('可通过 Intervals.icu', { exact: false })).toHaveCount(0);
  });

  test('English copy', async ({ page }) => {
    await start(page, { weights: [] }, 'en');
    await page.goto('/me');
    await page.getByRole('button', { name: /^Expand 全量备份同步/ }).click();
    await expect(page.getByTestId('empty-sync')).toHaveText('No synced data yet');
  });
});
