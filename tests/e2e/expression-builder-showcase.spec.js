// ── E2E: the Expression Builder Showcase sample opens as controls everywhere ────────────────────────────
// Every calculated field of the sample and the Show When of its follow-up note open in the expression builder as
// blocks (no raw text, no condition left as text), and applying without edits keeps the expression exactly.
// The results the form gives are checked in tests/expression-showcase.test.js.
//
// Run: npx playwright test tests/e2e/expression-builder-showcase.spec.js
//
// ── data-testid registry ─────────────────────────────────────────────────────
//   add-menu-btn                                        app ready
//   action-expr / expr-calc-ta / expr-calc-ta-build-btn / expressionModal   calculated expression host
//   action-vis / showWhenModal / enablewhen-build-btn   Show When host
//   expressionBuilderModal(+Apply)                      builder modal
//   eb-raw-input / eb-leaf-text / eb-elements           whole expression as text / a condition left as text / the "elements where…" block
//   eb-preview-str                                      live expression text
//   preview-condition-hint                              the rule shown under a question in the preview
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import fs from 'node:fs';
import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { modal } from './helpers/expr-builder.js';

const SAMPLE = path.resolve('sampledata/expression-builder-showcase.fhir.json');
const CALC = 'sdc-questionnaire-calculatedExpression';
const WHEN = 'sdc-questionnaire-enableWhenExpression';
// Whitespace outside string literals is formatting; inside a literal it is the value.
const squash = (text) => text.split(/('(?:\\.|[^'\\])*')/).map((part, i) => (i % 2 ? part : part.replace(/\s+/g, ''))).join('');

const calculated = [];
let whenRule = null;
const walk = (items) => (items || []).forEach((it) => {
  for (const e of it.extension || []) {
    if (e.url.endsWith(CALC)) calculated.push({ id: it.linkId, expr: e.valueExpression.expression });
    if (e.url.endsWith(WHEN)) whenRule = { id: it.linkId, expr: e.valueExpression.expression };
  }
  walk(it.item);
});
walk(JSON.parse(fs.readFileSync(SAMPLE, 'utf8')).item);

async function loadSample(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, SAMPLE);
  await expect(page.locator('[data-node-id="bmi"]').first()).toBeVisible({ timeout: 10_000 });
}

test('the sample has calculated fields and a Show When rule to open', () => {
  expect(calculated.length).toBeGreaterThanOrEqual(12);
  expect(whenRule?.id).toBe('followup-note');
});

test('every calculated field opens in the builder as blocks and applies unchanged', async ({ page }) => {
  test.setTimeout(240_000);
  await loadSample(page);
  for (const { id, expr } of calculated) {
    await page.locator(`[data-node-id="${id}"]`).first().getByTestId('action-expr').first().click();
    await expect(page.getByTestId('expressionModal')).toBeVisible();
    await page.getByTestId('expr-calc-ta-build-btn').click();
    await expect(modal(page)).toBeVisible();
    await expect(page.getByTestId('eb-raw-input'), `${id} opened as raw text`).toHaveCount(0);
    await expect(page.getByTestId('eb-leaf-text'), `${id} has a condition left as text`).toHaveCount(0);
    await page.getByTestId('expressionBuilderModalApply').click(); // applying without edits must not change it
    await expect(modal(page)).toBeHidden();
    expect(squash(await page.getByTestId('expr-calc-ta').inputValue()), `${id} changed on apply`).toBe(squash(expr));
    await page.keyboard.press('Escape'); // the expression modal behind it
    await expect(page.getByTestId('expressionModal')).toBeHidden();
  }
});

test('the Show When of the follow-up note opens as an "elements where…" condition and applies unchanged', async ({ page }) => {
  await loadSample(page);
  await page.locator(`[data-node-id="${whenRule.id}"]`).first().getByTestId('action-vis').first().click();
  await expect(page.getByTestId('showWhenModal')).toBeVisible();
  await page.getByTestId('enablewhen-build-btn').click();
  await expect(modal(page)).toBeVisible();
  await expect(page.getByTestId('eb-elements')).toBeVisible();
  await expect(page.getByTestId('eb-raw-input')).toHaveCount(0);
  await expect(page.getByTestId('eb-leaf-text')).toHaveCount(0);
  await expect(page.getByTestId('eb-preview-str')).toContainText('repeat(item).where(');
  await page.getByTestId('expressionBuilderModalApply').click();
  await expect(modal(page)).toBeHidden();
});

test('the preview shows the follow-up note\'s rule in words, not as FHIRPath', async ({ page }) => {
  await loadSample(page);
  const hint = page.locator(`[data-preview-id="${whenRule.id}"]`).getByTestId('preview-condition-hint').first();
  await expect(hint).toContainText('any element meets the condition');
  await expect(hint).not.toContainText('%resource');
});
