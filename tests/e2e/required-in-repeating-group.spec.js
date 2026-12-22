// ── E2E: required and range rules of repeat entries count towards the form PASS/FAIL badge ────────────
// ── data-testid used ──────────────────────────────────────────────────────────
//   fhir-file-input / rg-add-btn / preview-search-input / status-badge-btn     loading the fixture, adding entries, committing input, the form's badge
// Entries ([data-rg-group] / .rg-inst) and preview answers ([data-preview-id]) are the sanctioned preview exceptions.
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInputAndRender } from './helpers/preview.js';

const REQUIRED = path.resolve('tests/fixtures/required-in-repeating-group.fhir.json');
const entries = (page) => page.locator('[data-rg-group="meds"] > .rg-inst');
const entry = (page, i) => entries(page).nth(i);
const dose = async (page, i, value) => {
  await entry(page, i).locator('[data-preview-id="dose"] input').fill(String(value));
  await commitInputAndRender(page);
};
const name = async (page, i, value) => {
  await entry(page, i).locator('[data-preview-id="name"] textarea, [data-preview-id="name"] input').first().fill(value);
  await commitInputAndRender(page);
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await freshStart(page);
  await loadFixtureFile(page, REQUIRED);
  await expect(entries(page)).toHaveCount(1);
});

test('an empty required item of an entry fails the badge; an added entry needs its own answer', async ({ page }) => {
  await expect(page.getByTestId('status-badge-btn')).toContainText('FAIL');
  await name(page, 0, 'Aspirin');
  await expect(page.getByTestId('status-badge-btn')).toContainText('PASS');
  await page.getByTestId('rg-add-btn').click();
  await expect(entries(page)).toHaveCount(2);
  await expect(page.getByTestId('status-badge-btn')).toContainText('FAIL');
  await name(page, 1, 'Ibuprofen');
  await expect(page.getByTestId('status-badge-btn')).toContainText('PASS');
});

test('a value outside its range in one entry fails the badge', async ({ page }) => {
  await name(page, 0, 'Aspirin');
  await dose(page, 0, 50);
  await expect(page.getByTestId('status-badge-btn')).toContainText('FAIL');
  await dose(page, 0, 5);
  await expect(page.getByTestId('status-badge-btn')).toContainText('PASS');
});
