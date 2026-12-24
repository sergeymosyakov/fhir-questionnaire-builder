// ── E2E: keyboard, rename and patient-context fixes from the pre-release review ──
// data-testid registry:
//   add-menu-btn / add-root-group-btn / group-add-btn / add-menu-item   building a form
//   node-linkid-input              linkId field of a node card
//   variables-card-count           number of variables
//   patient-preset-btn / patientCtxModal / patientCtxModalApply         Patient ▾ → Custom…
//   more-btn / view-simple-item    a header menu and one of its items
//   rich-tooltip                   the tooltip
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';
import { freshStart, addRootGroup, addItemToGroup } from './helpers/builder.js';
import { openMenu } from './helpers/dropdown.js';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await freshStart(page);
});

test('a renamed linkId stays the one the response uses', async ({ page }) => {
  await addRootGroup(page);
  const itemId = await addItemToGroup(page, '1');
  const input = page.locator(`[data-node-id="${itemId}"]`).getByTestId('node-linkid-input');
  await input.fill('smoker');
  // one click leaves the field and reaches what was clicked
  await page.locator('[data-node-id="1"]').getByTestId('group-add-btn').click();
  await expect(page.locator('[data-testid="add-menu-item"]:visible').first()).toBeVisible();
  await expect(page.locator('[data-preview-id="smoker"]')).toBeVisible();
});

test('Custom patient context applied without a change writes no variables', async ({ page }) => {
  await addRootGroup(page);
  await openMenu(page.getByTestId('patient-preset-btn'), page.locator('[data-preset="custom"]'));
  await page.locator('[data-preset="custom"]').click();
  await page.getByTestId('patientCtxModalApply').click();
  await expect(page.getByTestId('patientCtxModal')).toBeHidden();
  await expect(page.getByTestId('variables-card-count')).toHaveText('');
});

test('Escape closes a header menu and returns focus to its button', async ({ page }) => {
  const button = page.getByTestId('more-btn');
  await openMenu(button, page.getByTestId('view-simple-item'));
  await button.focus();
  await page.keyboard.press('Escape');
  await expect(button).toHaveAttribute('aria-expanded', 'false');
  await expect(button).toBeFocused();
});

test('a control focused from the keyboard shows its tooltip', async ({ page }) => {
  await page.keyboard.press('Tab');
  for (let i = 0; i < 20 && !(await page.evaluate(() => !!document.activeElement?.closest('[data-tip-title]'))); i++) {
    await page.keyboard.press('Tab');
  }
  await expect(page.getByTestId('rich-tooltip')).toBeVisible();
});
