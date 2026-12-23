// ── E2E: Apply in the Answer Type dialog keeps what a load preserved ──────────
// data-testid registry:
//   action-type   "Answer Type" action link on a builder node
//   answerTypeModal / answerTypeModalApply   the dialog and its Apply button
//   ref-more-types   the further reference types an item allows
//   ref-resource-sel   the reference type selector (inside the preview the allowed types are its options)

import { test, expect } from '@playwright/test';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { loadFixtureFile } from './helpers/load-fixture.js';

const ITEMS = [
  { linkId: 'num', type: 'integer', text: 'Number', answerOption: [{ valueInteger: 1 }, { valueInteger: 2 }] },
  { linkId: 'pick', type: 'open-choice', text: 'Pick', answerOption: [{ valueCoding: { code: 'a', display: 'A' } }], extension: [
    { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'radio-button' }] } },
    { url: FHIR.openLabel, valueString: 'Other' }] },
  { linkId: 'who', type: 'reference', text: 'Who', extension: [
    { url: FHIR.referenceResource, valueCode: 'Patient' }, { url: FHIR.referenceResource, valueCode: 'Practitioner' }] },
];

async function load(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  const buffer = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item: ITEMS }));
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer });
  await expect(page.locator('[data-node-id="who"]')).toBeVisible({ timeout: 10_000 });
}

async function openAnswerType(page, id) {
  await expect(async () => {
    await page.locator(`[data-node-id="${id}"]`).getByTestId('action-type').first().click();
    await expect(page.getByTestId('answerTypeModal')).toBeVisible();
  }).toPass();
}

const exported = (page) => page.evaluate(async () => {
  const { buildFHIRObject } = await import('/js/fhir/export.js');
  return buildFHIRObject().item;
});

for (const id of ['num', 'pick', 'who']) {
  test(`Apply with no change keeps item "${id}" as loaded`, async ({ page }) => {
    await load(page);
    await openAnswerType(page, id);
    await page.getByTestId('answerTypeModalApply').click();
    await expect(page.getByTestId('answerTypeModal')).toBeHidden();
    const item = (await exported(page)).find((i) => i.linkId === id);
    const loaded = ITEMS.find((i) => i.linkId === id);
    expect(item.answerOption).toEqual(loaded.answerOption);
    expect(item.extension).toEqual(loaded.extension);
  });
}

test('the dialog names the further reference types', async ({ page }) => {
  await load(page);
  await openAnswerType(page, 'who');
  await expect(page.getByTestId('ref-more-types')).toContainText('Practitioner');
});
