// ── E2E: dragging a text selection out of a dialog must not close it ──────────
// Run: npx playwright test tests/e2e/modal-drag-close.spec.js
//
// data-testid registry:
//   add-menu-btn / group-add-btn / add-menu-item   builder: root group + one item
//   action-constraint                              "Constraints" link on an item
//   constraintModal / constraintModalBody          the dialog and its body
//   constraint-add-btn                             "+ Add constraint"

import { test, expect } from '@playwright/test';
import { freshStart, clickAddRootGroup } from './helpers/builder.js';

test('a drag that starts in the dialog and ends on the backdrop keeps it open; a plain backdrop click closes it', async ({ page }) => {
  await freshStart(page);
  await clickAddRootGroup(page);
  const group = page.locator('[data-node-id="1"]');
  await expect(group).toBeVisible();
  await group.getByTestId('group-add-btn').click();
  await page.locator('[data-testid="add-menu-item"]').first().click();
  const item = page.locator('[data-node-id="1.1"]');
  await expect(item).toBeVisible();

  await item.getByTestId('action-constraint').click();
  const modal = page.getByTestId('constraintModal');
  await expect(modal).toBeVisible();
  await page.getByTestId('constraintModalBody').getByTestId('constraint-add-btn').click();

  const ta = page.getByTestId('constraintModalBody').locator('textarea').first();
  await ta.fill('true');
  const box = await ta.boundingBox();
  await page.mouse.move(box.x + 10, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(2, 2, { steps: 5 }); // over the backdrop, outside the dialog box
  await page.mouse.up();
  await expect(modal).toBeVisible();
  await expect(ta).toHaveValue('true');

  await page.mouse.click(2, 2); // a plain click on the backdrop still closes it
  await expect(modal).toBeHidden();
});
