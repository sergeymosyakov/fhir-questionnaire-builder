// ── E2E: Apply in the Expression Builder with nothing built yet ───────────────
// Run: npx playwright test tests/e2e/expression-builder-incomplete.spec.js
//
// data-testid used:
//   expressionBuilderModal(+Apply)   the builder modal and its Apply button
//   expr-calc-ta                     the calculated-expression text box of the Expressions modal underneath
//   action-vis / showWhenModal / enablewhen-build-btn / enablewhen-expr-input   the Show When modal, its Build… button and text box
//   eb-leaf-value-input / eb-preview-str   value box of a condition row, the FHIRPath preview
//   eb-edit-as-text / eb-raw-input / eb-leaf-to-text / eb-leaf-text   the whole expression, or one row, as text
//   eb-leaf-apply                    applies the text of one row
//   eb-add-condition / eb-leaf-item   adds a condition row, its question
//   eb-pipe-cmp-value                the value of a filter
//   notif-ok                                                   closes the warning
//   notif-box-warn / notif-body-warn the warning dialog

import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';
import { pickCustomSelect } from './helpers/dropdown.js';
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

const showWhen = async (page, expression) => {
  await freshStart(page);
  await makeForm(page, [{ title: 'N', type: 'integer' }, { title: 'B', type: 'checkbox' }, { title: 'C', type: 'integer' }]);
  await page.locator('[data-node-id="1.3"]').getByTestId('action-vis').click();
  await expect(page.getByTestId('showWhenModal')).toBeVisible();
  const text = page.getByTestId('enablewhen-expr-input');
  await text.fill(expression);
  await page.getByTestId('enablewhen-build-btn').click();
  await expect(modal(page)).toBeVisible();
  return text;
};
const closeWarning = async (page, words) => {
  await expect(page.getByTestId('notif-body-warn')).toContainText(words);
  await page.getByTestId('notif-ok').click();
  await expect(page.getByTestId('notif-box-warn')).toBeHidden();
};
const LIMIT = "%resource.item.where(linkId='1').item.where(linkId='1.1').answer.valueInteger > 5";
const TICKED = "%resource.item.where(linkId='1').item.where(linkId='1.2').answer.valueBoolean = true";

test('"Edit whole as text" waits for an unfinished condition', async ({ page }) => {
  await showWhen(page, `${LIMIT} and ${TICKED}`);
  await modal(page).getByTestId('eb-leaf-value-input').fill('');
  await modal(page).getByTestId('eb-edit-as-text').click();
  await closeWarning(page, 'unfinished');
  await expect(modal(page).getByTestId('eb-raw-input')).toHaveCount(0);

  await modal(page).getByTestId('eb-leaf-value-input').fill('7');
  await modal(page).getByTestId('eb-edit-as-text').click();
  await expect(modal(page).getByTestId('eb-raw-input')).toHaveValue(`${LIMIT.replace('5', '7')} and ${TICKED}`);
});

test('"or" typed into one condition keeps its parentheses', async ({ page }) => {
  const text = await showWhen(page, `${LIMIT} and ${TICKED}`);
  await modal(page).getByTestId('eb-leaf-to-text').nth(1).click();
  await modal(page).getByTestId('eb-leaf-text').fill('1 = 2 or 3 = 3');
  await page.getByTestId('expressionBuilderModalApply').click();
  await expect(modal(page)).toBeHidden();
  await expect(text).toHaveValue(`${LIMIT} and (1 = 2 or 3 = 3)`);
});

test('a filter whose value was cleared is not dropped in silence', async ({ page }) => {
  const expr = "%resource.repeat(item).where(linkId='1.1').answer.valueInteger.where($this > 5).count()";
  await freshStart(page);
  await makeForm(page, [{ title: 'N', type: 'integer' }, { title: 'C', type: 'integer' }]);
  await page.locator('[data-node-id="1.2"]').getByTestId('action-expr').click();
  await expect(page.getByTestId('expressionModal')).toBeVisible();
  const text = page.getByTestId('expr-calc-ta');
  await text.fill(expr);
  await page.getByTestId('expr-calc-ta-build-btn').click();
  await modal(page).getByTestId('eb-pipe-cmp-value').fill('');
  await page.getByTestId('expressionBuilderModalApply').click();
  await closeWarning(page, 'incomplete');
  await expect(text).toHaveValue(expr);

  await modal(page).getByTestId('eb-pipe-cmp-value').fill('7');
  await page.getByTestId('expressionBuilderModalApply').click();
  await expect(modal(page)).toBeHidden();
  await expect(text).toHaveValue(expr.replace('5', '7').replace('repeat(item)', 'descendants()')); // an edited formula counts equal entries too;
});

test('"Apply" of a condition inside NOT keeps the other conditions', async ({ page }) => {
  const text = await showWhen(page, `${LIMIT} and not(${TICKED})`);
  await modal(page).getByTestId('eb-leaf-to-text').nth(1).click();
  await modal(page).getByTestId('eb-leaf-text').fill(TICKED.replace('true', 'false'));
  await modal(page).getByTestId('eb-leaf-apply').click();
  await page.getByTestId('expressionBuilderModalApply').click();
  await expect(modal(page)).toBeHidden();
  await expect(text).toHaveValue(`${LIMIT} and (${TICKED.replace('true', 'false')}).not()`);
});

test('a row left half filled in and shown as text is not dropped in silence', async ({ page }) => {
  const text = await showWhen(page, TICKED);
  await modal(page).getByTestId('eb-add-condition').click();
  await pickCustomSelect(page, modal(page).getByTestId('eb-leaf-item').last(), '1.1');
  await modal(page).getByTestId('eb-leaf-to-text').last().click();
  await page.getByTestId('expressionBuilderModalApply').click();
  await closeWarning(page, 'incomplete');
  await expect(text).toHaveValue(TICKED);
});

test('a comment keeps its line break in the text of a row', async ({ page }) => {
  const expr = `${TICKED} // ticked\nand ${LIMIT}`;
  const text = await showWhen(page, expr);
  await expect(modal(page).getByTestId('eb-leaf-text')).toHaveValue(expr);
  await modal(page).getByTestId('eb-leaf-text').fill(expr.replace('> 5', '> 6'));
  await modal(page).getByTestId('eb-leaf-apply').click();
  await page.getByTestId('expressionBuilderModalApply').click();
  await expect(modal(page)).toBeHidden();
  await expect(text).toHaveValue(expr.replace('> 5', '> 6'));
});
