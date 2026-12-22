// ── E2E: the options of a question follow its toggles, per entry of a repeating group ────
// ── data-testid used ──────────────────────────────────────────────────────────
//   fhir-file-input / rg-add-btn / preview-search-input     loading the fixture, adding an entry, committing input
// Entries ([data-rg-group] / .rg-inst), preview answers ([data-preview-id]), .sc-trigger and .oc-opt are the sanctioned preview exceptions.
// ─────────────────────────────────────────────────────────────────────────────

import path from 'node:path';
import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInputAndRender } from './helpers/preview.js';

const FIXTURE = path.resolve('tests/fixtures/choice-filter-in-repeating-group.fhir.json');
const entry = (page, i) => page.locator('[data-rg-group="trips"] > .rg-inst').nth(i);
const trigger = (page, i, id) => entry(page, i).locator(`[data-preview-id="${id}"] .sc-trigger`);
const pick = async (page, i, id, label) => {
  await trigger(page, i, id).click();
  await page.locator('.oc-opt', { hasText: label }).click();
  await commitInputAndRender(page);
};
const offered = async (page, i, id) => {
  await trigger(page, i, id).click();
  const texts = await page.locator('.oc-opt').allInnerTexts();
  await page.keyboard.press('Escape');
  return texts.map((t) => t.trim());
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await freshStart(page);
  await loadFixtureFile(page, FIXTURE);
  await expect(page.locator('[data-rg-group="trips"] > .rg-inst')).toHaveCount(1);
  await page.getByTestId('rg-add-btn').click();
  await expect(page.locator('[data-rg-group="trips"] > .rg-inst')).toHaveCount(2);
});

test('each entry offers the towns of its own region', async ({ page }) => {
  await pick(page, 0, 'region', 'North');
  await pick(page, 1, 'region', 'South');
  expect(await offered(page, 0, 'city')).toEqual(['Alpha', 'Beta']);
  expect(await offered(page, 1, 'city')).toEqual(['Gamma']);
});

test('changing the region offers the towns of the new region, and the old town is not shown any more', async ({ page }) => {
  await pick(page, 0, 'region', 'North');
  await pick(page, 0, 'city', 'Alpha');
  await expect(trigger(page, 0, 'city')).toContainText('Alpha');
  await pick(page, 0, 'region', 'South');
  await expect(trigger(page, 0, 'city')).not.toContainText('Alpha');
  expect(await offered(page, 0, 'city')).toEqual(['Gamma']);
});
