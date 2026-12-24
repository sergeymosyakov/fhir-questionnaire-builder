// ── E2E: loaded answers, repeats and switched-off questions in the preview ──
// data-testid registry: rg-add-btn (add an entry), preview-search-input (commit a typed value)

import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInput } from './helpers/preview.js';

const radio = { url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-itemControl', valueCodeableConcept: { coding: [{ code: 'radio-button' }] } };
const whenYes = [{ question: 'on', operator: '=', answerBoolean: true }];
const ITEMS = [
  { linkId: 'on', type: 'boolean', text: 'On' },
  { linkId: 'note', type: 'string', text: 'Note', enableWhen: whenYes },
  { linkId: 'g', type: 'group', repeats: true, text: 'Entries', item: [
    { linkId: 'own', type: 'string', text: 'Own' },
    { linkId: 'pick', type: 'choice', text: 'Pick', extension: [radio], answerOption: [{ valueString: 'a' }, { valueString: 'b' }] },
    { linkId: 'inside', type: 'string', text: 'Inside', enableWhen: whenYes },
  ] },
];

async function load(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  const buffer = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item: ITEMS }));
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer });
  await expect(page.locator('#lform [data-preview-id="on"]')).toBeVisible({ timeout: 10_000 });
}

const answers = (page, item) => page.evaluate((qr) => {
  document.dispatchEvent(new CustomEvent('qr:answers-requested', { detail: { data: { resourceType: 'QuestionnaireResponse', status: 'completed', item: qr } } }));
}, item);
const response = (page) => page.evaluate(async () => {
  const { buildResponse } = await import('/js/fhir/enabled-response.js');
  const { buildFHIRObject } = await import('/js/fhir/export.js');
  const { EventState, AppEvents } = await import('/js/events.js');
  const { questDoc, answerStore } = EventState.get(AppEvents.APP_CONTEXT_READY);
  return buildResponse(buildFHIRObject(), questDoc, answerStore).item;
});
const str = (linkId, v) => ({ linkId, answer: [{ valueString: v }] });
const bool = (linkId, v) => ({ linkId, answer: [{ valueBoolean: v }] });
const field = (page, id, nth = 0) => page.locator(`#lform [data-preview-id="${id}"]`).nth(nth).locator('textarea, input').first();

test('loading answers replaces the earlier ones and leaves switched-off answers out', async ({ page }) => {
  await load(page);
  await answers(page, [bool('on', true), str('note', 'first')]);
  await expect(field(page, 'note')).toHaveValue('first');
  await answers(page, [bool('on', false), str('note', 'second')]);
  await expect.poll(async () => (await response(page)).filter((i) => i.answer).map((i) => i.linkId)).toEqual(['on']);
  await answers(page, [bool('on', true)]);
  await expect(field(page, 'note')).toHaveValue('');
});

test('a condition and radio buttons work in each repeat entry', async ({ page }) => {
  await load(page);
  await answers(page, [{ linkId: 'g', item: [str('own', '1')] }, { linkId: 'g', item: [str('own', '2')] }]);
  await expect(page.locator('#lform [data-preview-id="pick"]')).toHaveCount(2);
  const pick = (nth) => page.locator('#lform [data-preview-id="pick"]').nth(nth).locator('input[type="radio"]').first();
  await pick(0).check();
  await pick(1).check();
  await expect(pick(0)).toBeChecked();
  await page.locator('#lform [data-preview-id="on"] button').first().click();
  await expect(page.locator('#lform [data-preview-id="inside"] textarea, #lform [data-preview-id="inside"] input')).toHaveCount(2);
  await field(page, 'inside', 1).fill('typed');
  await commitInput(page);
  await expect.poll(async () => (await response(page)).filter((i) => i.linkId === 'g')[1].item.find((i) => i.linkId === 'inside')?.answer?.[0].valueString).toBe('typed');
});
