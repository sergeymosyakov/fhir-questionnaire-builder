// ── E2E: a constraint and an enableWhenExpression inside a repeating group read their own entry ────────
// ── data-testid used ──────────────────────────────────────────────────────────
//   fhir-file-input / rg-add-btn / preview-search-input / status-badge-btn     loading the fixture, adding entries, committing input, the form's PASS/FAIL badge
// Entries ([data-rg-group] / .rg-inst), preview answers ([data-preview-id]), .preview-constraint-badge and .lform-waiting are the sanctioned preview exceptions.
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInputAndRender } from './helpers/preview.js';

const FIXTURE = path.resolve('tests/fixtures/constraint-in-repeating-group.fhir.json');
const entries = (page) => page.locator('[data-rg-group="meds"] > .rg-inst');
const entry = (page, i) => entries(page).nth(i);

const dose = async (page, i, value) => {
  await entry(page, i).locator('[data-preview-id="dose"] input').fill(String(value));
  await commitInputAndRender(page);
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await freshStart(page);
  await loadFixtureFile(page, FIXTURE);
  await expect(entries(page)).toHaveCount(1);
  await page.getByTestId('rg-add-btn').click();
  await expect(entries(page)).toHaveCount(2);
});

test('a constraint fails only the entry whose own answer breaks it', async ({ page }) => {
  await dose(page, 0, 5);
  await dose(page, 1, -3);
  await expect(entry(page, 0).locator('.preview-constraint-badge')).not.toHaveClass(/preview-constraint-badge--fail/);
  await expect(entry(page, 1).locator('.preview-constraint-badge')).toHaveClass(/preview-constraint-badge--fail/);
});

test('the form\'s PASS/FAIL badge fails while an entry breaks its constraint and passes once it is fixed', async ({ page }) => {
  await dose(page, 0, 5);
  await dose(page, 1, -3);
  await expect(page.getByTestId('status-badge-btn')).toContainText('FAIL');
  await dose(page, 1, 3);
  await expect(page.getByTestId('status-badge-btn')).toContainText('PASS');
});

test('%whole lets a rule add up every entry', async ({ page }) => {
  await dose(page, 0, 80);
  await dose(page, 1, 40);
  await expect(entry(page, 0).locator('.preview-constraint-badge').first()).toHaveClass(/preview-constraint-badge--fail/);
  await expect(entry(page, 1).locator('.preview-constraint-badge').first()).toHaveClass(/preview-constraint-badge--fail/);
  await dose(page, 1, 10);
  await expect(entry(page, 0).locator('.preview-constraint-badge').first()).not.toHaveClass(/preview-constraint-badge--fail/);
});

test('an enableWhenExpression enables the field only in the entries whose own answer allows it', async ({ page }) => {
  await dose(page, 0, 5);
  await dose(page, 1, -3);
  await expect(entry(page, 0).locator('[data-preview-id="note"]')).toBeVisible();
  await expect(entry(page, 0).locator('.lform-waiting')).toHaveCount(0);
  await expect(entry(page, 1).locator('.lform-waiting')).toHaveCount(1); // a condition that is not met shows the field dimmed
});
