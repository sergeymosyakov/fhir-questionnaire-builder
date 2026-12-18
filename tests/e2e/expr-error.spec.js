// ── E2E: a failing calculated expression is shown on the form ─────────────────
// Run: npx playwright test tests/e2e/expr-error.spec.js
//
// data-testid registry:
//   fhir-file-input   hidden FHIR file input
//   expr-error        "Expression failed" line under the field in the preview

import { test, expect } from '@playwright/test';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { loadFixtureFile } from './helpers/load-fixture.js';

const questionnaire = (expression) => ({
  resourceType: 'Questionnaire', status: 'draft',
  item: [{
    linkId: 'calc', type: 'integer', text: 'Computed', readOnly: true,
    extension: [{ url: FHIR.calculatedExpression, valueExpression: { language: 'text/fhirpath', expression } }],
  }],
});

const asFile = (q) => ({ name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(q)) });

test.describe('failing expression', () => {
  test('an undefined %variable is reported under the field', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
    await loadFixtureFile(page, asFile(questionnaire('%missingVar + 1')));
    const mark = page.locator('[data-preview-id="calc"]').getByTestId('expr-error');
    await expect(mark).toBeVisible();
    await expect(mark).toContainText('Expression failed');
  });

  test('a working expression shows no error', async ({ page }) => {
    await page.goto('/');
    await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
    await loadFixtureFile(page, asFile(questionnaire('1 + 1')));
    await expect(page.locator('[data-preview-id="calc"]')).toBeVisible();
    await expect(page.getByTestId('expr-error')).toHaveCount(0);
  });
});
