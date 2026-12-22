// ── E2E: the message of a constraint is translated: shown in the language chosen, editable in the Translate modal ──
// Preview items are located by data-preview-id (runtime form output — exempt from the data-testid rule).
// ── data-testid registry ─────────────────────────────────────────────────────
//   lang-menu-btn / lang-menu-item-fr / lang-menu-item-original   language switcher
//   tools-btn / translate-item          Tools ▾ → Translate questionnaire…
//   translateModal / translate-lang-select / translate-edit-btn / translate-apply-btn   the Translate modal
//   translate-input-<item>__<key>       the translated message of a rule
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { pickCustomSelect } from './helpers/dropdown.js';

const tr = (lang, text) => ({ url: 'http://hl7.org/fhir/StructureDefinition/translation', extension: [{ url: 'lang', valueCode: lang }, { url: 'content', valueString: text }] });
const FILE = { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
  resourceType: 'Questionnaire', status: 'draft', title: 'T',
  item: [{ linkId: 'age', type: 'integer', text: 'Age', _text: { extension: [tr('fr', 'Âge')] }, extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [
    { url: 'key', valueId: 'c1' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: '%resource.repeat(item).where(linkId=\'age\').answer.first().valueInteger < 120' },
    { url: 'human', valueString: 'Too old', _valueString: { extension: [tr('fr', 'Trop âgé')] } },
  ] }] }],
})) };

async function load(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, FILE);
  await expect(page.locator('[data-preview-id="age"]')).toBeVisible({ timeout: 10_000 });
}
const badge = (page) => page.locator('[data-preview-id="age"] .preview-constraint-badge').first();

test('the message shows in the language chosen', async ({ page }) => {
  await load(page);
  await expect(badge(page)).toHaveAttribute('data-tip-body', /Too old/);
  await page.getByTestId('lang-menu-btn').click();
  await page.getByTestId('lang-menu-item-fr').click();
  await expect(badge(page)).toHaveAttribute('data-tip-body', /Trop âgé/);
  await page.getByTestId('lang-menu-btn').click();
  await page.getByTestId('lang-menu-item-original').click();
  await expect(badge(page)).toHaveAttribute('data-tip-body', /Too old/);
});

test('the Translate modal lists the message and an edit is shown and kept', async ({ page }) => {
  await load(page);
  await page.getByTestId('tools-btn').click();
  await page.getByTestId('translate-item').click();
  await expect(page.getByTestId('translateModal')).toBeVisible();
  await pickCustomSelect(page, 'translate-lang-select', 'fr');
  await page.getByTestId('translate-edit-btn').click();
  const input = page.getByTestId('translate-input-age__c1');
  await expect(input).toHaveValue('Trop âgé');
  await input.fill('Âge dépassé');
  await page.getByTestId('translate-apply-btn').click();
  await page.getByTestId('lang-menu-btn').click();
  await page.getByTestId('lang-menu-item-fr').click();
  await expect(badge(page)).toHaveAttribute('data-tip-body', /Âge dépassé/);
});

test('a message translation cleared in the Translate modal falls back to the message as written', async ({ page }) => {
  await load(page);
  await page.getByTestId('tools-btn').click();
  await page.getByTestId('translate-item').click();
  await pickCustomSelect(page, 'translate-lang-select', 'fr');
  await page.getByTestId('translate-edit-btn').click();
  await page.getByTestId('translate-input-age__c1').fill('');
  await page.getByTestId('translate-apply-btn').click();
  await page.getByTestId('lang-menu-btn').click();
  await page.getByTestId('lang-menu-item-fr').click();
  await expect(badge(page)).toHaveAttribute('data-tip-body', /Too old/);
});
