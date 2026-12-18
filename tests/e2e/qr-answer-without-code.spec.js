// ── E2E: a loaded answer whose coding has no code is reported ─────────────────
// Run: npx playwright test tests/e2e/qr-answer-without-code.spec.js
//
// data-testid registry:
//   fhir-file-input / qr-file-input   hidden file inputs (questionnaire / response)
//   validateModal / validateModalBody  the report opened after loading answers
//   validate-issue                     one issue row in it

import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';

const json = (name, data) => ({ name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });

const questionnaire = {
  resourceType: 'Questionnaire', status: 'draft',
  item: [{
    linkId: 'sev', type: 'choice', text: 'Severity',
    answerOption: [{ valueCoding: { code: 'mild', display: 'Mild' } }, { valueCoding: { code: 'severe', display: 'Severe' } }],
  }],
};
const response = (coding) => ({
  resourceType: 'QuestionnaireResponse', status: 'completed',
  item: [{ linkId: 'sev', answer: [{ valueCoding: coding }] }],
});

async function start(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, json('q.json', questionnaire));
  await expect(page.locator('[data-preview-id="sev"]')).toBeVisible({ timeout: 10_000 });
}

test('an answer with a display-only coding is listed in the report', async ({ page }) => {
  await start(page);
  await page.getByTestId('qr-file-input').setInputFiles(json('r.json', response({ display: 'Mild' })));
  const body = page.getByTestId('validateModalBody');
  await expect(body).toBeVisible();
  await expect(body.getByTestId('validate-issue').filter({ hasText: 'without a code' })).toBeVisible();
});

test('an answer with a code loads without any report', async ({ page }) => {
  await start(page);
  await page.getByTestId('qr-file-input').setInputFiles(json('r.json', response({ code: 'mild', display: 'Mild' })));
  await expect(page.locator('[data-preview-id="sev"] .sc-trigger-text')).toHaveText('Mild'); // the answer really loaded
  await expect(page.getByTestId('validateModalBody')).toBeHidden();
});
