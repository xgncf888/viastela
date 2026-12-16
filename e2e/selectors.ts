import { expect, type Locator, type Page } from '@playwright/test';

import { PAST_DAY_EMPTY_TITLE, TODAY_EMPTY_TITLE } from '../src/features/weight/weight-copy';

/**
 * Selectors named after DESIGN §4.2 (arrives with style PR1 #22 / PR3).
 *
 * Current main already uses the §4.2 name for the main button (「记录」) and the sheet title
 * opened from it (「记录」). The per-row buttons are still 「记一笔」 on main, so those locators
 * accept either the §4.2 name or the legacy 「记一笔」 scoped to its Today section. Drop the
 * legacy branch once PR3 lands.
 */

export type RecordKind = 'weight' | 'training' | 'study';

const rowDesignName: Record<RecordKind, string> = {
  weight: '记录体重',
  training: '记录训练',
  study: '记录学习',
};

/** Today section headings on main (before the day switch). */
const rowLegacySection: Record<RecordKind, RegExp> = {
  weight: /^体重$/,
  training: /^(今天|\d+月\d+日)的训练$/,
  study: /^(今天|\d+月\d+日)的学习$/,
};

/** The single primary 「记录」 button (§4.2). Exact, so it never matches 「记录体重」 etc. */
export function recordButton(page: Page): Locator {
  return page.getByRole('button', { name: '记录', exact: true }).first();
}

/** The record sheet's 关闭. Today can also show a month-end card labeled 关闭. */
export function closeRecordSheet(page: Page): Locator {
  return recordSheetHeading(page).locator('xpath=..').getByRole('button', { name: '关闭', exact: true });
}

/** Row-level record button: 「记录体重/训练/学习」 per §4.2, or legacy 「记一笔」 in that section. */
export function rowRecordButton(page: Page, kind: RecordKind): Locator {
  const design = page.getByRole('button', { name: rowDesignName[kind], exact: true });
  const legacy = page
    .getByText(rowLegacySection[kind])
    .locator('xpath=..')
    .getByRole('button', { name: '记一笔', exact: true });
  return design.or(legacy).first();
}

/**
 * Record sheet title. From the main button it is 「记录」; from a row button §4.2 makes it
 * 「记录体重/训练/学习」, while main still shows 「记录」 for every entry point.
 */
export function recordSheetHeading(page: Page, kind?: RecordKind): Locator {
  const name = kind ? new RegExp(`^(记录|${rowDesignName[kind]})$`) : /^记录(体重|训练|学习)?$/;
  return page.getByRole('heading', { name });
}

/** Record-type chip inside the sheet. Exact, so 「训练」 never matches a 「记录训练」 row button. */
export function typeChip(page: Page, label: '体重' | '训练' | '学习' | '时间块'): Locator {
  return page.getByRole('button', { name: label, exact: true });
}

/**
 * Today has finished its first load. The weight region shows a record row (「晨重」, scoped to
 * `today-records`), the page empty state (`empty-today`) or the grey no-weight line
 * (`today-weight-missing`), and no skeleton is still busy. Absence of aria-busy alone is not
 * enough: that attribute is missing during the first second, before the skeleton appears.
 * The empty states are matched by testID, not copy: before the 04:00 day switch they read
 * 「这天没有记录」 / 「这天还没有记体重」 instead of 「今天还没有记录」.
 */
export async function waitForTodayLoaded(page: Page): Promise<void> {
  const loaded = page
    .getByTestId('today-records')
    .getByText('晨重', { exact: true })
    .or(page.getByTestId('empty-today'))
    .or(page.getByTestId('today-weight-missing'));
  await expect(loaded.first()).toBeVisible();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
}

/**
 * The 今日 page empty-state title, whichever wording the day switch picks: 「今天还没有记录」
 * (or "Nothing logged today") from 04:00, 「这天没有记录」 (or "Nothing logged this day") before it.
 * Scoped to `empty-today`, so it is visible only when the page empty state is shown.
 */
export function todayEmptyTitle(page: Page): Locator {
  const titles = [TODAY_EMPTY_TITLE, PAST_DAY_EMPTY_TITLE, 'Nothing logged today', 'Nothing logged this day'];
  const pattern = new RegExp(`^(${titles.join('|')})$`);
  return page.getByTestId('empty-today').getByText(pattern);
}

/** Bottom tab bar / sidebar nav items. */
export const navLabels = ['今日', '资产', '趋势', '我的'] as const;

export function navItem(page: Page, label: (typeof navLabels)[number] | '时间线'): Locator {
  return page.getByRole('button', { name: label, exact: true });
}
