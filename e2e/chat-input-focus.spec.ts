import { expect, test, type Page } from '@playwright/test';

/**
 * Couple chat input focus feedback (Hazel): unfocused border is the soft pink (pinkBorder), focused border is solid pink.
 * The border width is the same in both states, and the browser focus outline must not add a second ring.
 */
const PALETTE = {
  light: { pinkBorder: 'rgba(219, 39, 119, 0.25)', pink: 'rgb(219, 39, 119)' },
  dark: { pinkBorder: 'rgba(244, 114, 182, 0.3)', pink: 'rgb(244, 114, 182)' },
} as const;

async function openChat(page: Page, theme: 'light' | 'dark') {
  await page.addInitScript((scheme) => {
    if (sessionStorage.getItem('seeded') === '1') return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('viastela.local_mode', '1');
    localStorage.setItem('viastela.studio-owner.v1', 'local');
    localStorage.setItem('viastela.theme_mode.v4', scheme);
  }, theme);
  await page.goto('http://127.0.0.1:' + (process.env.CHAT_FOCUS_PORT ?? '4174') + '/ledger');
  await page.getByRole('button', { name: /切换记账子视图 双人协同/ }).click({ timeout: 60000 });
  const input = page.getByPlaceholder(/发消息或讨论账单/);
  await input.waitFor({ timeout: 30000 });
  return input;
}

async function border(input: ReturnType<Page['getByPlaceholder']>) {
  return input.evaluate((el) => {
    const cs = getComputedStyle(el);
    return {
      color: cs.borderTopColor,
      width: cs.borderTopWidth,
      widths: [cs.borderTopWidth, cs.borderRightWidth, cs.borderBottomWidth, cs.borderLeftWidth].join(','),
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      boxShadow: cs.boxShadow,
    };
  });
}

for (const theme of ['light', 'dark'] as const) {
  test(`chat input border: pinkBorder unfocused, pink focused, same width (${theme})`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const input = await openChat(page, theme);
    await input.blur();
    const before = await border(input);
    expect(before.color).toBe(PALETTE[theme].pinkBorder);

    await input.focus();
    await expect(input).toBeFocused();
    const after = await border(input);
    expect(after.color).toBe(PALETTE[theme].pink);
    expect(after.widths).toBe(before.widths);
    expect(after.outlineStyle === 'none' || after.outlineWidth === '0px').toBe(true);
    expect(after.boxShadow).toBe('none');

    await input.blur();
    expect((await border(input)).color).toBe(PALETTE[theme].pinkBorder);
  });
}
