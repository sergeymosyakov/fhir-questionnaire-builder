// ── E2E: Apply in the Expression Builder with nothing built yet ───────────────
// Run: npx playwright test tests/e2e/expression-builder-incomplete.spec.js
//
// data-testid used:
//   expressionBuilderModal(+Apply)   the builder modal and its Apply button
//   expr-calc-ta                     the calculated-expression text box of the Expressions modal underneath
//   action-vis / showWhenModal / enablewhen-build-btn / enablewhen-expr-input   the Show When modal, its Build… button and text box
//   eb-leaf-value-input / eb-preview-str   value box of a condition row, the FHIRPath preview
//   notif-ok                                                   closes the warning
//   notif-box-warn / notif-body-warn the warning dialog

import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';
import { makeForm, openBuilder, modal } from './helpers/expr-builder.js';

test('Apply with an empty value editor warns and keeps the builder open', async ({ page }) => {
  await freshStart(page);
  await makeForm(page, [{ title: 'A', type: 'integer' }, { title: 'B', type: 'integer' }]);
  await openBuilder(page, '1.2');
  await expect(page.getByTestId('expr-calc-ta')).toHaveValue('');

  await page.getByTestId('expressionBuilderModalApply').click();

  await expect(page.getByTestId('notif-box-warn')).toBeVisible();
  await expect(page.getByTestId('notif-body-warn')).toContainText('incomplete');
  await expect(modal(page)).toBeVisible(); // nothing was thrown away
  await expect(page.getByTestId('expr-calc-ta')).toHaveValue('');
});

test('a condition whose number was cleared is not dropped in silence', async ({ page }) => {
  const N = "%resource.item.where(linkId='1').item.where(linkId='1.1').answer.valueInteger";
  const B = "%resource.item.where(linkId='1').item.where(linkId='1.2').answer.valueBoolean = true";
  await freshStart(page);
  await makeForm(page, [{ title: 'N', type: 'integer' }, { title: 'B', type: 'checkbox' }, { title: 'C', type: 'integer' }]);
  await page.locator('[data-node-id="1.3"]').getByTestId('action-vis').click();
  await expect(page.getByTestId('showWhenModal')).toBeVisible();
  const text = page.getByTestId('enablewhen-expr-input');
  await text.fill(`${N} > 5 and ${B}`);
  await page.getByTestId('enablewhen-build-btn').click();
  await expect(modal(page)).toBeVisible();

  await page.getByTestId('eb-leaf-value-input').fill('');
  await page.getByTestId('expressionBuilderModalApply').click();
  await expect(page.getByTestId('notif-body-warn')).toContainText('incomplete');
  await expect(modal(page)).toBeVisible();
  await expect(text).toHaveValue(`${N} > 5 and ${B}`);
  await page.getByTestId('notif-ok').click();
  await expect(page.getByTestId('notif-box-warn')).toBeHidden();

  await page.getByTestId('eb-leaf-value-input').fill('7');
  await page.getByTestId('expressionBuilderModalApply').click();
  await expect(modal(page)).toBeHidden();
  await expect(text).toHaveValue(`${N} > 7 and ${B}`);
});
