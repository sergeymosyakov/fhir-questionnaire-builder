// ── E2E: Date/time picker — year/month drill-down + scroll repositioning ──────
// Covers issue #108: fast year navigation, and the popup tracking its field
// when the containing panel scrolls.
//
// Run: npx playwright test tests/e2e/date-picker.spec.js
//
// ── data-testid registry ──────────────────────────────────────────────────────
//   add-root-group-btn   Add menu → "Root group" item
//   group-add-btn         "+" button on a group
//   add-menu-item         "Item" option in add-child menu
//   action-type            "Answer Type" action link
//   answerTypeModal        Answer Type modal backdrop
//   type-select             custom type dropdown inside Answer Type modal
//   answerTypeModalApply    Apply button
//   date-input               date-picker trigger (preview)
//   dp-cal               date picker popup
//   dp-month-lbl         date picker header label (drill-down button)
//   dp-grid-4col         date picker month/year grid
//   dp-cell              date picker month/year cell
//   dp-day               date picker day cell
//   dp-nav-prev          date picker previous button
//   right-panel-body     scrolling body of the right panel
// ─────────────────────────────────────────────────────────────────────────────

import { test, expect } from '@playwright/test';
import { clickAddRootGroup } from './helpers/builder.js';
import { pickCustomSelect } from './helpers/dropdown.js';

async function waitForLoad(page) {
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
}

async function freshStart(page) {
  await page.goto('/');
  await waitForLoad(page);
}

async function addItem(page, groupNodeId, nth) {
  const group = page.locator(`[data-node-id="${groupNodeId}"]`);
  await group.getByTestId('group-add-btn').click();
  await page.locator('[data-testid="add-menu-item"]').filter({ visible: true }).first().click();
  const nodeId = `${groupNodeId}.${nth}`;
  await expect(page.locator(`[data-node-id="${nodeId}"]`)).toBeVisible();
  return nodeId;
}

async function setDateType(page, nodeId) {
  const link = page.locator(`[data-node-id="${nodeId}"]`).getByTestId('action-type');
  await expect(async () => {
    await link.click();
    await expect(page.getByTestId('answerTypeModal')).toBeVisible();
  }).toPass();
  await pickCustomSelect(page, 'type-select', 'date');
  await page.getByTestId('answerTypeModalApply').click();
  await expect(page.getByTestId('answerTypeModal')).not.toBeVisible();
}

// Vertical gap between two bounding boxes, regardless of which sits above the other.
function verticalGap(a, b) {
  if (a.y + a.height <= b.y) return b.y - (a.y + a.height);
  if (b.y + b.height <= a.y) return a.y - (b.y + b.height);
  return 0;
}

test.describe('Date picker', () => {
  test('drill-down: day view -> months -> years -> pick year -> pick month -> pick day', async ({ page }) => {
    await freshStart(page);
    await clickAddRootGroup(page);
    const itemId = await addItem(page, '1', 1);
    await setDateType(page, itemId);

    const trigger = page.locator(`[data-preview-id="${itemId}"]`).getByTestId('date-input');
    await trigger.click();

    const cal = page.getByTestId('dp-cal');
    await expect(cal).toBeVisible();

    // Day view -> click header -> months view (12 cells)
    await cal.getByTestId('dp-month-lbl').click();
    await expect(cal.getByTestId('dp-grid-4col').getByTestId('dp-cell')).toHaveCount(12);

    // Months view -> click year header -> years view (12 cells)
    await cal.getByTestId('dp-month-lbl').click();
    const yearCells = cal.getByTestId('dp-grid-4col').getByTestId('dp-cell');
    await expect(yearCells).toHaveCount(12);
    const pickedYear = (await yearCells.first().textContent()).trim();
    await yearCells.first().click();

    // Back in months view, header shows the picked year
    await expect(cal.getByTestId('dp-month-lbl')).toHaveText(pickedYear);
    await cal.getByTestId('dp-grid-4col').getByTestId('dp-cell').first().click(); // January

    // Back in day view, header shows "January <year>"
    await expect(cal.getByTestId('dp-month-lbl')).toHaveText(`January ${pickedYear}`);

    await cal.getByTestId('dp-day').filter({ hasText: /^15$/ }).click();
    await expect(cal).not.toBeVisible();
    await expect(trigger).toHaveAttribute('data-value', `${pickedYear}-01-15`);
  });

  test('keyboard: Enter opens, arrows move between days, Enter picks, Escape closes', async ({ page }) => {
    await freshStart(page);
    await clickAddRootGroup(page);
    const itemId = await addItem(page, '1', 1);
    await setDateType(page, itemId);

    const trigger = page.locator(`[data-preview-id="${itemId}"]`).getByTestId('date-input');
    await trigger.focus();
    await page.keyboard.press('Enter');
    const cal = page.getByTestId('dp-cal');
    await expect(cal).toBeVisible();
    await page.keyboard.press('Home'); // first day of the shown month
    const first = cal.getByTestId('dp-day').filter({ hasText: /^1$/ });
    await expect(first).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(cal.getByTestId('dp-day').filter({ hasText: /^2$/ })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(cal).not.toBeVisible();
    await expect(trigger).toHaveAttribute('data-value', /^\d{4}-\d{2}-02$/);

    await trigger.focus(); // the preview may re-render after a pick
    await page.keyboard.press('Enter');
    await expect(cal).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(cal).not.toBeVisible();
  });

  test('can select a specific month from the months grid', async ({ page }) => {
    await freshStart(page);
    await clickAddRootGroup(page);
    const itemId = await addItem(page, '1', 1);
    await setDateType(page, itemId);

    const trigger = page.locator(`[data-preview-id="${itemId}"]`).getByTestId('date-input');
    await trigger.click();
    const cal = page.getByTestId('dp-cal');
    await cal.getByTestId('dp-month-lbl').click(); // -> months view

    const monthCells = cal.getByTestId('dp-grid-4col').getByTestId('dp-cell');
    await expect(monthCells).toHaveCount(12);
    const yearLabel = (await cal.getByTestId('dp-month-lbl').textContent()).trim();
    await monthCells.nth(5).click(); // June

    // Back in day view, header shows "June <year>"
    await expect(cal.getByTestId('dp-month-lbl')).toHaveText(`June ${yearLabel}`);

    await cal.getByTestId('dp-day').filter({ hasText: /^10$/ }).click();
    await expect(cal).not.toBeVisible();
    await expect(trigger).toHaveAttribute('data-value', `${yearLabel}-06-10`);
  });

  test('can select a specific year from the years grid', async ({ page }) => {
    await freshStart(page);
    await clickAddRootGroup(page);
    const itemId = await addItem(page, '1', 1);
    await setDateType(page, itemId);

    const trigger = page.locator(`[data-preview-id="${itemId}"]`).getByTestId('date-input');
    await trigger.click();
    const cal = page.getByTestId('dp-cal');
    await cal.getByTestId('dp-month-lbl').click(); // -> months
    await cal.getByTestId('dp-month-lbl').click(); // -> years

    const yearCells = cal.getByTestId('dp-grid-4col').getByTestId('dp-cell');
    await expect(yearCells).toHaveCount(12);
    const pickedYear = (await yearCells.nth(11).textContent()).trim(); // last cell in the grid
    await yearCells.nth(11).click();

    // Back in months view, header shows the exact picked year
    await expect(cal.getByTestId('dp-month-lbl')).toHaveText(pickedYear);

    await cal.getByTestId('dp-grid-4col').getByTestId('dp-cell').nth(2).click(); // March
    await expect(cal.getByTestId('dp-month-lbl')).toHaveText(`March ${pickedYear}`);

    await cal.getByTestId('dp-day').filter({ hasText: /^5$/ }).click();
    await expect(cal).not.toBeVisible();
    await expect(trigger).toHaveAttribute('data-value', `${pickedYear}-03-05`);
  });

  test('years view pages by 12 years with the prev/next buttons', async ({ page }) => {
    await freshStart(page);
    await clickAddRootGroup(page);
    const itemId = await addItem(page, '1', 1);
    await setDateType(page, itemId);

    const trigger = page.locator(`[data-preview-id="${itemId}"]`).getByTestId('date-input');
    await trigger.click();
    const cal = page.getByTestId('dp-cal');
    await cal.getByTestId('dp-month-lbl').click(); // -> months
    await cal.getByTestId('dp-month-lbl').click(); // -> years

    const rangeBefore = (await cal.getByTestId('dp-month-lbl').textContent()).trim();
    await cal.getByTestId('dp-nav-prev').click(); // prev 12 years
    const rangeAfter = (await cal.getByTestId('dp-month-lbl').textContent()).trim();
    expect(rangeAfter).not.toBe(rangeBefore);
  });

  test('popup stays anchored to its field when the panel scrolls', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await freshStart(page);
    await clickAddRootGroup(page);
    let lastId = '1';
    for (let i = 1; i <= 8; i++) {
      lastId = await addItem(page, '1', i);
    }
    await setDateType(page, lastId);

    const panel = page.getByTestId('right-panel-body');
    await panel.evaluate(el => { el.scrollTop = el.scrollHeight; });

    const trigger = page.locator(`[data-preview-id="${lastId}"]`).getByTestId('date-input');
    await trigger.click();
    const cal = page.getByTestId('dp-cal');
    await expect(cal).toBeVisible();

    const gap = async () => verticalGap(await cal.boundingBox(), await trigger.boundingBox());
    await expect.poll(gap).toBeLessThan(10);
    const triggerBefore = await trigger.boundingBox();

    await panel.evaluate(el => { el.scrollTop -= 200; });

    // the popup repositions on a later frame: poll the gap instead of reading it once
    await expect.poll(async () => Math.abs((await trigger.boundingBox()).y - triggerBefore.y)).toBeGreaterThan(50); // sanity: scroll actually moved it
    await expect.poll(gap).toBeLessThan(10);                                                                          // popup followed
  });
});
