// ── E2E: displayCategory on a question is passed through, not lost ────────────
// Run: npx playwright test tests/e2e/display-category-passthrough.spec.js
//
// data-testid registry:
//   fhir-file-input       hidden FHIR file input
//   export-btn            Export ▾ trigger
//   export-quest-item     "Questionnaire as…" item
//   saveFormatModal       save-format dialog
//   saveFormatModalApply  its Save button
//   prompt-save           filename prompt confirm

import { test, expect } from '@playwright/test';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { exportFHIR } from './helpers/metadata.js';

const questionnaire = {
  resourceType: 'Questionnaire', status: 'draft',
  item: [{
    linkId: 'q1', type: 'string', text: 'A question',
    extension: [{ url: FHIR.displayCategory, valueCodeableConcept: { coding: [{ system: FHIR.displayCategoryCS, code: 'help' }] } }],
  }],
};

test('a displayCategory on a question survives load and export', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(questionnaire)) });
  await expect(page.locator('[data-preview-id="q1"]')).toBeVisible({ timeout: 10_000 });

  const out = await exportFHIR(page);
  const ext = (out.item[0].extension || []).filter(e => e.url === FHIR.displayCategory);
  expect(ext).toHaveLength(1);
  expect(ext[0].valueCodeableConcept.coding[0].code).toBe('help');
});
