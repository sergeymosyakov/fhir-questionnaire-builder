// ── E2E: Apply in the Answer Type modal on imported content ───────────────────
// Run: npx playwright test tests/e2e/answer-type-apply.spec.js
//
// data-testid registry:
//   fhir-file-input        hidden FHIR file input
//   action-type            "Answer Type" action link on a builder node
//   answerTypeModal        Answer Type modal backdrop
//   answerTypeModalApply   its Apply button
//   uo-row / uo-del-btn / uo-add-btn   unit option rows, their remove button, the Add unit button

import { test, expect } from '@playwright/test';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { loadFixtureFile } from './helpers/load-fixture.js';

const json = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });

test('Apply closes the modal for a quantity whose unit option has no system', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, json('q.json', {
    resourceType: 'Questionnaire', status: 'draft',
    item: [{
      linkId: 'wt', type: 'quantity', text: 'Weight',
      extension: [{ url: FHIR.unitOption, valueCoding: { code: 'kg', display: 'kg' } }],
    }],
  }));
  const node = page.locator('[data-node-id="wt"]');
  await expect(node).toBeVisible({ timeout: 10_000 });

  await expect(async () => {
    await node.getByTestId('action-type').first().click();
    await expect(page.getByTestId('answerTypeModal')).toBeVisible();
  }).toPass();
  await page.getByTestId('answerTypeModalApply').click();
  await expect(page.getByTestId('answerTypeModal')).not.toBeVisible();
  await expect(node).toBeVisible();
});

test('removing a unit option keeps focus in the dialog', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, json('q.json', {
    resourceType: 'Questionnaire', status: 'draft',
    item: [{
      linkId: 'wt', type: 'quantity', text: 'Weight',
      extension: [
        { url: FHIR.unitOption, valueCoding: { code: 'kg', display: 'kg' } },
        { url: FHIR.unitOption, valueCoding: { code: 'g', display: 'g' } },
      ],
    }],
  }));
  const node = page.locator('[data-node-id="wt"]');
  await expect(node).toBeVisible({ timeout: 10_000 });
  await expect(async () => {
    await node.getByTestId('action-type').first().click();
    await expect(page.getByTestId('answerTypeModal')).toBeVisible();
  }).toPass();

  await page.getByTestId('uo-del-btn').first().click();
  await expect(page.getByTestId('uo-row')).toHaveCount(1);
  await expect(page.getByTestId('uo-del-btn').first()).toBeFocused();
  await page.getByTestId('uo-del-btn').first().click();
  await expect(page.getByTestId('uo-add-btn')).toBeFocused();
});
