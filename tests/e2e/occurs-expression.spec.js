// ── E2E: the number of entries of a repeating group can be a FHIRPath (cqf-expression on minOccurs / maxOccurs) ──
// Preview items are located by data-preview-id / data-rg-group (runtime form output — exempt from the data-testid rule).
// ── data-testid registry ─────────────────────────────────────────────────────
//   action-repeatable / repeatableModal / repeatableModalApply   the Repeatable link of an item and its dialog
//   repeat-modal-max-expr / repeat-modal-min-expr                 calculated limit inputs
//   rg-add-btn                                                    "+ Add another entry" of a repeating group
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInputAndRender } from './helpers/preview.js';

const CQF = 'http://hl7.org/fhir/StructureDefinition/cqf-expression';
const EXPR = "%resource.repeat(item).where(linkId='n').answer.first().valueInteger";
const OCCURS = 'http://hl7.org/fhir/StructureDefinition/questionnaire-';
const cqf = { extension: [{ url: CQF, valueExpression: { language: 'text/fhirpath', expression: EXPR } }] };
const FILE = { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
  resourceType: 'Questionnaire', status: 'draft', title: 'T',
  item: [
    { linkId: 'n', type: 'integer', text: 'How many rows?' },
    { linkId: 'rp', type: 'group', text: 'Rows', repeats: true, required: true, extension: [
      { url: OCCURS + 'minOccurs', valueInteger: 1 },
      { url: OCCURS + 'maxOccurs', _valueInteger: cqf },
    ], item: [{ linkId: 'x', type: 'string', text: 'X' }] },
  ],
})) };

async function load(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, FILE);
  await expect(page.locator('[data-preview-id="n"]')).toBeVisible({ timeout: 10_000 });
}
const entries = (page) => page.locator('[data-rg-group="rp"] > .rg-inst');
const add = (page) => page.locator('[data-rg-group="rp"]').getByTestId('rg-add-btn');

test('the answer limits the number of entries that can be added', async ({ page }) => {
  await load(page);
  await expect(entries(page)).toHaveCount(1);
  await expect(add(page)).toBeEnabled(); // no answer yet: the written limit is none
  await page.locator('[data-preview-id="n"] input').first().fill('2');
  await commitInputAndRender(page);
  await add(page).click();
  await expect(entries(page)).toHaveCount(2);
  await expect(add(page)).toBeDisabled();
  await page.locator('[data-preview-id="n"] input').first().fill('3');
  await commitInputAndRender(page);
  await expect(add(page)).toBeEnabled();
});

test('the Repeatable dialog shows the calculated limit and a new one is applied', async ({ page }) => {
  await load(page);
  await page.locator('[data-node-id="rp"]').getByTestId('action-repeatable').first().click();
  await expect(page.getByTestId('repeatableModal')).toBeVisible();
  await expect(page.getByTestId('repeat-modal-max-expr')).toHaveValue(EXPR);
  await page.getByTestId('repeat-modal-max-expr').fill('');
  await page.getByTestId('repeat-modal-min-expr').fill(EXPR);
  // Apply re-renders the preview: an answer typed while it renders would lose its change event
  const rendered = page.evaluate(() => new Promise((r) => document.addEventListener('preview:render-done', r, { once: true })));
  await page.getByTestId('repeatableModalApply').click();
  await rendered;
  await expect(page.getByTestId('repeatableModal')).toBeHidden();
  await page.locator('[data-preview-id="n"] input').first().fill('3');
  await commitInputAndRender(page);
  await expect(entries(page)).toHaveCount(3); // the minimum follows the answer
  await expect(add(page)).toBeEnabled(); // and there is no maximum any more
});
