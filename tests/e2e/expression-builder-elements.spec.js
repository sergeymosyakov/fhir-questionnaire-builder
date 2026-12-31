// ── E2E: Expression Builder — "elements where…" condition (a free condition inside repeat(item).where(…)) ────
// The condition looks at the element itself (its linkId, text, answer) and is built with the same and / or tree.
// The parse/emit round trips live in tests/expr-elements.test.js and tests/expr-elements-ui.test.js.
//
// Run: npx playwright test tests/e2e/expression-builder-elements.spec.js
//
// ── data-testid registry ─────────────────────────────────────────────────────
//   add-menu-btn                                       app ready
//   action-vis / showWhenModal / enablewhen-build-btn  Show When host
//   showWhenModalApply                                 apply the Show When rule
//   expressionBuilderModal(+Apply)                     builder modal
//   eb-leaf-kind-elements / eb-elements                the "elements where…" link of a condition row / its block
//   eb-elements-result / eb-elements-op / eb-elements-count   any / none / how many, and the number comparison
//   eb-el-what / eb-el-field / eb-el-op / eb-el-value / eb-el-has / eb-el-answer-kind   the rows of the element condition
//   eb-add-condition / eb-group-type                   add a condition to the tree / all-or-any of a group
//   eb-leaf-text / eb-preview-str                      a row left as text / the live expression text
// ─────────────────────────────────────────────────────────────────────────────

import { test, expect } from '@playwright/test';
import { modal, makeForm, answer } from './helpers/expr-builder.js';
import { pickCustomSelect } from './helpers/dropdown.js';

async function openShowWhenBuilder(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await makeForm(page, [{ title: 'Score', type: 'integer' }, { title: 'Follow-up', type: 'integer' }]);
  await page.locator('[data-node-id="1.2"]').getByTestId('action-vis').click();
  await expect(page.getByTestId('showWhenModal')).toBeVisible();
  await page.getByTestId('enablewhen-build-btn').click();
  await expect(modal(page)).toBeVisible();
}

test('a free condition on the element is built from controls and decides what is shown', async ({ page }) => {
  await openShowWhenBuilder(page);
  await page.getByTestId('eb-leaf-kind-elements').click();
  const block = page.getByTestId('eb-elements');
  await expect(block).toBeVisible();

  await block.getByTestId('eb-el-value').fill('1.1');
  await expect(page.getByTestId('eb-preview-str')).toContainText("descendants().where(linkId.exists()).where(linkId = '1.1').exists()");

  await block.getByTestId('eb-add-condition').click();
  await pickCustomSelect(page, block.getByTestId('eb-el-what').nth(1), 'answer-compare');
  await pickCustomSelect(page, block.getByTestId('eb-el-op').nth(1), '>');
  await block.getByTestId('eb-el-value').nth(1).fill('2');
  await expect(page.getByTestId('eb-preview-str')).toContainText("linkId = '1.1' and answer.where(valueInteger > 2).exists()");

  await page.getByTestId('expressionBuilderModalApply').click();
  await page.getByTestId('showWhenModalApply').click();
  await expect(page.getByTestId('showWhenModal')).toBeHidden();

  const followUp = page.locator('[data-preview-id="1.2"]'); // a question whose rule is not met is dimmed in the designer's preview
  await answer(page, '1.1', 5);
  await expect(followUp).not.toHaveClass(/lform-waiting/);
  await answer(page, '1.1', 1);
  await expect(followUp).toHaveClass(/lform-waiting/);
});

test('any element of a group of conditions: "or" changes the result, and the rule opens again as controls', async ({ page }) => {
  await openShowWhenBuilder(page);
  await page.getByTestId('eb-leaf-kind-elements').click();
  const block = page.getByTestId('eb-elements');
  await block.getByTestId('eb-el-value').fill('nothing');
  await block.getByTestId('eb-add-condition').click();
  await pickCustomSelect(page, block.getByTestId('eb-el-what').nth(1), 'has-answer');
  await pickCustomSelect(page, block.getByTestId('eb-group-type'), 'OR');
  await expect(page.getByTestId('eb-preview-str')).toContainText("linkId = 'nothing' or answer.exists()");

  await page.getByTestId('expressionBuilderModalApply').click();
  await page.getByTestId('showWhenModalApply').click();
  await expect(page.getByTestId('showWhenModal')).toBeHidden();
  await expect(page.locator('[data-preview-id="1.2"]')).toHaveClass(/lform-waiting/);
  await answer(page, '1.1', 4);
  await expect(page.locator('[data-preview-id="1.2"]')).not.toHaveClass(/lform-waiting/);

  // opened again, it is controls, not text
  await page.locator('[data-node-id="1.2"]').getByTestId('action-vis').click();
  await page.getByTestId('enablewhen-build-btn').click();
  await expect(modal(page)).toBeVisible();
  await expect(page.getByTestId('eb-elements')).toBeVisible();
  await expect(page.getByTestId('eb-leaf-text')).toHaveCount(0);
});

test('how many elements meet the condition is compared with a number', async ({ page }) => {
  await openShowWhenBuilder(page);
  await page.getByTestId('eb-leaf-kind-elements').click();
  await pickCustomSelect(page, 'eb-elements-result', 'count');
  await pickCustomSelect(page, 'eb-elements-op', '>=');
  await page.getByTestId('eb-elements-count').fill('2');
  await pickCustomSelect(page, 'eb-el-what', 'has-answer');
  await expect(page.getByTestId('eb-preview-str')).toContainText('descendants().where(linkId.exists()).where(answer.exists()).count() >= 2');
});

test('a test on the question text works in the live form, not only in the builder', async ({ page }) => {
  await openShowWhenBuilder(page);
  await page.getByTestId('eb-leaf-kind-elements').click();
  const block = page.getByTestId('eb-elements');
  await pickCustomSelect(page, block.getByTestId('eb-el-field'), 'text');
  await pickCustomSelect(page, block.getByTestId('eb-el-op'), 'contains');
  await block.getByTestId('eb-el-value').fill('Score');
  await block.getByTestId('eb-add-condition').click();
  await pickCustomSelect(page, block.getByTestId('eb-el-what').nth(1), 'has-answer');
  await expect(page.getByTestId('eb-preview-str')).toContainText("text.contains('Score') and answer.exists()");
  await page.getByTestId('expressionBuilderModalApply').click();
  await page.getByTestId('showWhenModalApply').click();
  await expect(page.getByTestId('showWhenModal')).toBeHidden();

  const followUp = page.locator('[data-preview-id="1.2"]');
  await expect(followUp).toHaveClass(/lform-waiting/);
  await answer(page, '1.1', 3); // the question "Score" has an answer, and its text contains "Score"
  await expect(followUp).not.toHaveClass(/lform-waiting/);
});
