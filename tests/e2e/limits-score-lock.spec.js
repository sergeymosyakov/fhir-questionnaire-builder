// ── E2E: date limits, a score from option weights and a read-only group, on the sample form ──
// Preview items are located by data-preview-id (runtime form output — exempt from the data-testid rule).
// ── data-testid registry ─────────────────────────────────────────────────────
//   temporal-err             the Min / Max message under a date, dateTime or time control
//   time-input               a time control
//   preview-readonly-value   the value shown in place of the control of a read-only item
// ─────────────────────────────────────────────────────────────────────────────
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInputAndRender, clickAndRender } from './helpers/preview.js';

const FILE = { name: 'constraints.json', mimeType: 'application/json', buffer: readFileSync('sampledata/input-constraints-demo.fhir.json') };

test('the sample form judges its time limit, locks its record group and adds up its score', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, FILE);
  const item = (id) => page.locator(`[data-preview-id="${id}"]`);
  await expect(item('record-number').getByTestId('preview-readonly-value')).toHaveText('MRN-00042', { timeout: 10_000 });
  await expect(item('record-number').locator('textarea, input')).toHaveCount(0);

  await item('arrival-time').getByTestId('time-input').fill('19:00');
  await commitInputAndRender(page);
  await expect(item('arrival-time').getByTestId('temporal-err')).toHaveText('Max: 17:30:00');

  await item('pain').locator('.sc-trigger').click();
  await clickAndRender(page, page.locator('.oc-drop .oc-opt', { hasText: 'Severe' }));
  await expect(item('triage-total')).toContainText('3');
});

test('a locked date outside its limit says so', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, { name: 'locked.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    resourceType: 'Questionnaire', status: 'draft', title: 'T',
    item: [{ linkId: 'd', type: 'date', text: 'Date', readOnly: true, initial: [{ valueDate: '2019-01-01' }],
      extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/minValue', valueDate: '2020-01-01' }] }],
  })) });
  await expect(page.locator('[data-preview-id="d"]').getByTestId('temporal-err')).toBeVisible({ timeout: 10_000 });
});
