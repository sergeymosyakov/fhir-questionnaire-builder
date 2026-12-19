// ── E2E: Apply in the Expression Builder with nothing built yet ───────────────
// Run: npx playwright test tests/e2e/expression-builder-incomplete.spec.js
//
// data-testid used:
//   expressionBuilderModal(+Apply)   the builder modal and its Apply button
//   expr-calc-ta                     the calculated-expression text box of the Expressions modal underneath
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
