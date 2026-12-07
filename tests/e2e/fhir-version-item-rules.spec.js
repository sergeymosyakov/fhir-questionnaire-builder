// ── E2E: what each FHIR version allows on an item ────────────────────────────
// The R5 sample has a display category on a display item: R5 allows it, R4 does not,
// so the Validate report warns about it only after switching to R4.
//
// Run: npx playwright test tests/e2e/fhir-version-item-rules.spec.js
//
// data-testid registry:
//   fhir-version-select          custom-select trigger for the FHIR version
//   tools-btn / validate-item    Settings ▾ trigger / "Validate" item
//   validateModal / validateModalBody / validateModalClose
//   notif-box-warn               warning toast (version downgrade notice)
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import { test, expect } from '@playwright/test';
import { openDropdownItem, pickCustomSelect } from './helpers/dropdown.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { mockTerminologyExpand } from './helpers/terminology.js';

const R5_SAMPLE = path.resolve('sampledata/r5-demo.fhir.json');
const WARNING = 'questionnaire-displayCategory is not allowed on a display item in R4';

async function loadR5Sample(page) {
  await mockTerminologyExpand(page);
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, R5_SAMPLE);
  await expect(page.getByTestId('fhir-version-select')).toHaveAttribute('data-value', 'R5', { timeout: 8_000 });
}

async function validateReport(page) {
  await openDropdownItem(page, 'tools-btn', 'validate-item');
  await expect(page.getByTestId('validateModal')).toBeVisible();
  return page.getByTestId('validateModalBody');
}

test.describe('display category by FHIR version', () => {
  test('R5 accepts a display category on a display item', async ({ page }) => {
    await loadR5Sample(page);
    await expect(await validateReport(page)).not.toContainText(WARNING);
  });

  test('R4 warns that the export omits it', async ({ page }) => {
    await loadR5Sample(page);
    await pickCustomSelect(page, 'fhir-version-select', 'R4');
    await expect(page.getByTestId('fhir-version-select')).toHaveAttribute('data-value', 'R4');
    await expect(page.getByTestId('notif-box-warn')).toBeVisible(); // downgrade notice for the R5-only fields
    await page.keyboard.press('Enter');
    await expect(page.getByTestId('notif-box-warn')).not.toBeVisible();
    await expect(await validateReport(page)).toContainText(WARNING);
  });
});
