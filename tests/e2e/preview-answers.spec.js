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

test('each answer of a repeating question keeps its own sub-answers', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  const item = [{ linkId: 'med', type: 'string', repeats: true, text: 'Medication', item: [{ linkId: 'dose', type: 'string', text: 'Dose' }] }];
  const buffer = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item }));
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer });
  const rows = page.locator('#lform [data-preview-id="med"] .repeat-row textarea, #lform [data-preview-id="med"] .repeat-row input');
  const doses = page.locator('#lform [data-preview-id="dose"] textarea, #lform [data-preview-id="dose"] input');
  await rows.first().fill('aspirin');
  await commitInput(page);
  await doses.first().fill('1');
  await commitInput(page);
  await page.getByTestId('repeat-add-btn').click();
  await rows.nth(1).fill('ibuprofen');
  await commitInput(page);
  await doses.nth(1).fill('2');
  await commitInput(page);
  await expect(doses).toHaveCount(2);
  await expect.poll(async () => (await response(page))[0].answer.map((a) => [a.valueString, a.item[0].answer?.[0].valueString])).toEqual([['aspirin', '1'], ['ibuprofen', '2']]);
  await page.getByTestId('repeat-remove-btn').first().click();
  await expect(doses).toHaveCount(1);
  await expect(doses.first()).toHaveValue('2');
});

test('an initial value shows in its field and too few or too long answers fail', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  const SDC = 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-';
  const item = [
    { linkId: 'z', type: 'string', text: 'Z', extension: [{ url: SDC + 'initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'10'" } }] },
    { linkId: 'short', type: 'string', text: 'Short', maxLength: 3 },
    { linkId: 'many', type: 'string', text: 'Many', repeats: true, required: true, extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-minOccurs', valueInteger: 3 }] },
  ];
  const buffer = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item }));
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer });
  await expect(field(page, 'z')).toHaveValue('10');
  await answers(page, [str('short', 'toolong'), str('many', 'x')]);
  await expect(page.locator('#lform [data-preview-id="short"] .icon-fail')).toBeVisible();
  await expect(page.locator('#lform [data-preview-id="many"] .icon-fail').first()).toBeVisible();
});
