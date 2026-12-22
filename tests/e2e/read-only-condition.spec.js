// ── E2E: a read-only condition (cqf-expression on readOnly) set in the States modal locks the field while it holds ──
// Preview items are located by data-preview-id (runtime form output — exempt from the data-testid rule).
// ── data-testid registry ─────────────────────────────────────────────────────
//   action-states / statesModal / statesModalApply   States link of an item and its modal
//   states-readonly-expr     "Read-only when" FHIRPath input in the States modal
//   preview-readonly-value   the value shown in place of the control of a read-only item
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInputAndRender } from './helpers/preview.js';

const CQF = 'http://hl7.org/fhir/StructureDefinition/cqf-expression';
const EXPR = "%resource.repeat(item).where(linkId='age').answer.first().valueInteger < 18";
const FILE = { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
  resourceType: 'Questionnaire', status: 'draft', title: 'T',
  item: [
    { linkId: 'age', type: 'integer', text: 'Age' },
    { linkId: 'g', type: 'string', text: 'Guardian', readOnly: false, _readOnly: { extension: [{ url: CQF, valueExpression: { language: 'text/fhirpath', expression: EXPR } }] } },
  ],
})) };

async function load(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, FILE);
  await expect(page.locator('[data-preview-id="g"]')).toBeVisible({ timeout: 10_000 });
}

test('the field is read-only while the condition holds and editable when it does not', async ({ page }) => {
  await load(page);
  const g = page.locator('[data-preview-id="g"]');
  await expect(g.locator('textarea, input').first()).toBeVisible(); // nothing answered: not locked
  await page.locator('[data-preview-id="age"] input').first().fill('10');
  await commitInputAndRender(page);
  await expect(g.locator('textarea, input')).toHaveCount(0);
  await expect(g.getByTestId('preview-readonly-value')).toBeVisible();
  await page.locator('[data-preview-id="age"] input').first().fill('40');
  await commitInputAndRender(page);
  await expect(g.locator('textarea, input').first()).toBeVisible();
});

test('the States modal shows the condition and a new one is applied', async ({ page }) => {
  await load(page);
  await page.locator('[data-node-id="g"]').getByTestId('action-states').first().click();
  await expect(page.getByTestId('statesModal')).toBeVisible();
  const input = page.getByTestId('states-readonly-expr');
  await expect(input).toHaveValue(EXPR);
  await input.fill("%resource.repeat(item).where(linkId='age').answer.first().valueInteger > 65");
  await page.getByTestId('statesModalApply').click();
  await expect(page.getByTestId('statesModal')).toBeHidden();
  await page.locator('[data-preview-id="age"] input').first().fill('70');
  await commitInputAndRender(page);
  await expect(page.locator('[data-preview-id="g"]').locator('textarea, input')).toHaveCount(0);
});

test('a field inside a repeating group follows an answer outside the group', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, { name: 'r.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    resourceType: 'Questionnaire', status: 'draft', title: 'T',
    item: [
      { linkId: 'age', type: 'integer', text: 'Age' },
      { linkId: 'rp', type: 'group', text: 'Rows', repeats: true, item: [{ linkId: 'g', type: 'string', text: 'Guardian', readOnly: false, _readOnly: { extension: [{ url: CQF, valueExpression: { language: 'text/fhirpath', expression: EXPR } }] } }] },
    ],
  })) });
  const g = page.locator('[data-preview-id="g"]').first();
  await expect(g.locator('textarea, input').first()).toBeVisible({ timeout: 10_000 });
  await page.locator('[data-preview-id="age"] input').first().fill('10');
  await commitInputAndRender(page);
  await expect(page.locator('[data-preview-id="g"]').first().locator('textarea, input')).toHaveCount(0);
  await page.locator('[data-preview-id="age"] input').first().fill('40');
  await commitInputAndRender(page);
  await expect(page.locator('[data-preview-id="g"]').first().locator('textarea, input').first()).toBeVisible();
});
