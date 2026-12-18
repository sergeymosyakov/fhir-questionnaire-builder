// ── E2E: displayCategory on a question is passed through, not lost ────────────
// Run: npx playwright test tests/e2e/display-category-passthrough.spec.js
//
// data-testid registry:
//   fhir-file-input       hidden FHIR file input
//   export-btn            Export ▾ trigger
//   export-quest-item     "Questionnaire…" item
//   saveFormatModal       save-format dialog
//   saveFormatModalApply  its Save button
//   prompt-save           filename prompt confirm

import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { openDropdownItem } from './helpers/dropdown.js';

const questionnaire = {
  resourceType: 'Questionnaire', status: 'draft',
  item: [{
    linkId: 'q1', type: 'string', text: 'A question',
    extension: [{ url: FHIR.displayCategory, valueCodeableConcept: { coding: [{ system: FHIR.displayCategoryCS, code: 'help' }] } }],
  }],
};

async function exportQuestionnaire(page) {
  await openDropdownItem(page, 'export-btn', 'export-quest-item');
  await expect(page.getByTestId('saveFormatModal')).toBeVisible();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('saveFormatModalApply').click().then(() => page.getByTestId('prompt-save').click()),
  ]);
  return JSON.parse(readFileSync(await download.path(), 'utf8'));
}

test('a displayCategory on a question survives load and export', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(questionnaire)) });
  await expect(page.locator('[data-preview-id="q1"]')).toBeVisible({ timeout: 10_000 });

  const out = await exportQuestionnaire(page);
  const ext = (out.item[0].extension || []).filter(e => e.url === FHIR.displayCategory);
  expect(ext).toHaveLength(1);
  expect(ext[0].valueCodeableConcept.coding[0].code).toBe('help');
});
