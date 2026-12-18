// ── E2E: import keeps what it cannot represent, and refuses what is broken ────
// Run: npx playwright test tests/e2e/import-fidelity.spec.js
//
// data-testid registry:
//   validateModalBody / validate-export-btn   export report body and its "Export anyway" button
//   prompt-save                                filename prompt confirm
//   fhir-file-input                   hidden FHIR file input
//   loadConfirmModal / load-confirm-proceed-btn            "replace the open form?" dialog
//   notif-box-error / notif-body-error                     error dialog

import { test, expect } from '@playwright/test';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { readFileSync } from 'node:fs';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { exportFHIR } from './helpers/metadata.js';
import { openDropdownItem } from './helpers/dropdown.js';

const json = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
const HELP = { url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code: 'help' }] } };

async function start(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
}

test('a help child keeps its own linkId on export', async ({ page }) => {
  await start(page);
  await loadFixtureFile(page, json('q.json', {
    resourceType: 'Questionnaire', status: 'draft',
    item: [{ linkId: 'q1', type: 'string', text: 'Q', item: [{ linkId: 'q1_help', type: 'display', text: 'Hint', extension: [HELP] }] }],
  }));
  await expect(page.locator('[data-preview-id="q1"]')).toBeVisible({ timeout: 10_000 });
  const out = await exportFHIR(page);
  expect(out.item[0].item[0]).toMatchObject({ linkId: 'q1_help', type: 'display', text: 'Hint' });
});

test('a help child carrying a modifierExtension is kept, not folded away', async ({ page }) => {
  const mod = [{ url: 'http://example.org/mod', valueBoolean: true }];
  await start(page);
  await loadFixtureFile(page, json('q.json', {
    resourceType: 'Questionnaire', status: 'draft',
    item: [{ linkId: 'q1', type: 'string', text: 'Q', item: [{ linkId: 'q1_help', type: 'display', text: 'Hint', extension: [HELP], modifierExtension: mod }] }],
  }));
  await expect(page.locator('[data-preview-id="q1"]')).toBeVisible({ timeout: 10_000 });

  // the builder keeps the extension but does not interpret it: the export report says so before saving
  await openDropdownItem(page, 'export-btn', 'export-quest-item');
  await expect(page.getByTestId('saveFormatModal')).toBeVisible();
  await page.getByTestId('saveFormatModalApply').click();
  await expect(page.getByTestId('validateModalBody')).toContainText('modifierExtension');
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByTestId('validate-export-btn').click().then(() => page.getByTestId('prompt-save').click()),
  ]);
  const out = JSON.parse(readFileSync(await download.path(), 'utf8'));
  expect(out.item[0].item[0].modifierExtension).toEqual(mod);
});

test('a group keeps disabledDisplay through import and export', async ({ page }) => {
  await start(page);
  await loadFixtureFile(page, json('q.json', {
    resourceType: 'Questionnaire', status: 'draft',
    item: [{ linkId: 'g', type: 'group', text: 'G', disabledDisplay: 'hidden', item: [{ linkId: 'c', type: 'string', text: 'C' }] }],
  }));
  await expect(page.locator('[data-preview-id="g"]')).toBeVisible({ timeout: 10_000 });
  const out = await exportFHIR(page);
  const group = out.item[0];
  const viaExtension = (group.extension || []).some(e => e.url.endsWith('item-disabledDisplay') && e.valueCode === 'hidden');
  expect(group.disabledDisplay === 'hidden' || viaExtension).toBe(true);
});

test('a broken file is refused and the open form stays', async ({ page }) => {
  await start(page);
  await loadFixtureFile(page, json('good.json', {
    resourceType: 'Questionnaire', status: 'draft', title: 'Good',
    item: [{ linkId: 'keep-me', type: 'string', text: 'Kept' }],
  }));
  await expect(page.locator('[data-preview-id="keep-me"]')).toBeVisible({ timeout: 10_000 });

  await loadFixtureFile(page, json('bad.json', {
    resourceType: 'Questionnaire', status: 'draft', title: 'Bad',
    item: [{ linkId: 'x', type: 'string', text: 'X', enableWhen: 5 }],
  }), { expectConfirm: true });

  await expect(page.getByTestId('notif-box-error')).toBeVisible();
  await expect(page.getByTestId('notif-body-error')).toContainText('could not be imported');
  await expect(page.locator('[data-preview-id="keep-me"]')).toBeVisible();
  await expect(page.locator('[data-preview-id="x"]')).toHaveCount(0);
});
