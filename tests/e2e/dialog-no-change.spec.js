// ── E2E: a dialog opened and applied changes nothing it was not asked to change ──
// data-testid registry:
//   action-type / action-codes / action-default   dialog links on a builder node
//   answerTypeModal(Apply) / codesModal(Apply) / initialModal(Apply)
//   src-options-radio / src-valueset-radio        answer source in Answer Type
//   initial-number-input / initial-value-input / initial-many-hint   Default Value fields
//   lib-group-hdr-{id} / lib-item-{id}-{n}        Library entries

import { test, expect } from '@playwright/test';
import { FHIR } from '../../js/fhir/urls/fhir.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { openDropdownItem, pickCustomSelect } from './helpers/dropdown.js';

const control = (code) => ({ url: FHIR.itemControl, valueCodeableConcept: { coding: [{ system: FHIR.itemControlCS, code }] } });
const ITEMS = [
  { linkId: 'int', type: 'integer', text: 'Int', extension: [{ url: FHIR.unit, valueCoding: { system: 'http://unitsofmeasure.org', code: 'a' } }, { url: FHIR.regex, valueString: '[0-9]+' }] },
  { linkId: 'qty', type: 'quantity', text: 'Qty', extension: [{ url: FHIR.maxDecimalPlaces, valueInteger: 2 }],
    initial: [{ valueQuantity: { value: 5, unit: 'kg' } }] },
  { linkId: 'list', type: 'choice', repeats: true, text: 'Boxes', extension: [control('check-box'), { url: FHIR.choiceOrientation, valueCode: 'horizontal' }],
    answerOption: [{ valueCoding: { system: 's1', code: '1' }, initialSelected: true }, { valueCoding: { system: 's2', code: '1' } }] },
  { linkId: 'many', type: 'string', repeats: true, text: 'Many', initial: [{ valueString: 'one' }, { valueString: 'two' }] },
  { linkId: 'vs', type: 'choice', text: 'VS', answerValueSet: 'http://example.org/vs' },
  { linkId: 'props', type: 'string', text: 'Props', code: [{ system: 's', display: 'no code' }], extension: [
    { url: 'http://x/nested', extension: [{ url: 'a', valueBoolean: true }] },
    { url: 'http://x/period', valuePeriod: { start: '2020-01-01' } }] },
  { linkId: 'day', type: 'date', text: 'Day', answerOption: [{ valueDate: '2020-01-01', initialSelected: true }, { valueDate: '2021-01-01' }] },
  { linkId: 'who', type: 'reference', text: 'Who', answerOption: [{ valueReference: { reference: 'Patient/1' }, initialSelected: true }, { valueReference: { reference: 'Patient/2' } }] },
  { linkId: 'ref', type: 'reference', text: 'Ref', initial: [{ valueReference: { reference: 'Patient/1', display: 'Ann' } }] },
];

async function load(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.route('**/ValueSet/$expand**', (r) => r.fulfill({ json: { resourceType: 'ValueSet', expansion: { contains: [{ code: 'x', display: 'X' }] } } }));
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  const buffer = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'T', item: ITEMS }));
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer });
  await expect(page.locator('[data-node-id="ref"]')).toBeVisible({ timeout: 10_000 });
}

async function open(page, id, link, modal) {
  await expect(async () => {
    await page.locator(`[data-node-id="${id}"]`).getByTestId(link).first().click();
    await expect(page.getByTestId(modal)).toBeVisible();
  }).toPass();
}
async function apply(page, modal) {
  await page.getByTestId(modal + 'Apply').click();
  await expect(page.getByTestId(modal)).toBeHidden();
}
const exported = (page, id) => page.evaluate(async (linkId) => {
  const { buildFHIRObject } = await import('/js/fhir/export.js');
  return buildFHIRObject().item.find((i) => i.linkId === linkId);
}, id);

const CASES = [
  ...['int', 'qty', 'list', 'vs'].map((id) => [id, 'action-type', 'answerTypeModal']),
  ...['qty', 'many', 'ref', 'day', 'who'].map((id) => [id, 'action-default', 'initialModal']),
  ['props', 'action-codes', 'codesModal'],
];
for (const [id, link, modal] of CASES) {
  test(`${modal}: Apply with no change keeps item "${id}"`, async ({ page }) => {
    await load(page);
    const before = await exported(page, id);
    await open(page, id, link, modal);
    await apply(page, modal);
    expect(await exported(page, id)).toEqual(before);
  });
}

test('looking at another answer source and back keeps the value set', async ({ page }) => {
  await load(page);
  await open(page, 'vs', 'action-type', 'answerTypeModal');
  await page.getByTestId('src-options-radio').check();
  await page.getByTestId('src-valueset-radio').check();
  await apply(page, 'answerTypeModal');
  expect((await exported(page, 'vs')).answerValueSet).toBe('http://example.org/vs');
});

test('a changed quantity default keeps its unit', async ({ page }) => {
  await load(page);
  await open(page, 'qty', 'action-default', 'initialModal');
  await expect(page.getByTestId('initial-number-input')).toHaveValue('5');
  await page.getByTestId('initial-number-input').fill('7');
  await apply(page, 'initialModal');
  expect((await exported(page, 'qty')).initial).toEqual([{ valueQuantity: { value: 7, unit: 'kg' } }]);
});

test('the default of an item with options is one of them, or none', async ({ page }) => {
  await load(page);
  await open(page, 'day', 'action-default', 'initialModal');
  await page.getByTestId('initial-option-select').click();
  await page.locator('[data-testid="csel-drop"] [data-val=""]').click();
  await apply(page, 'initialModal');
  expect((await exported(page, 'day')).answerOption).toEqual([{ valueDate: '2020-01-01' }, { valueDate: '2021-01-01' }]);
});

test('another reference option can be made the default', async ({ page }) => {
  await load(page);
  await open(page, 'who', 'action-default', 'initialModal');
  await page.getByTestId('initial-option-select').click();
  await page.locator('[data-testid="csel-drop"] [data-val="Patient/2"]').click();
  await apply(page, 'initialModal');
  expect((await exported(page, 'who')).answerOption.map((o) => !!o.initialSelected)).toEqual([false, true]);
});

test('an edited metadata row that has no code is kept', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  const buffer = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'T',
    jurisdiction: [{ text: 'Everywhere' }], item: [{ linkId: 'q', type: 'string', text: 'Q' }] }));
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer });
  await expect(page.locator('[data-node-id="q"]')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('properties-btn').click();
  await page.getByTestId('meta-jurisdiction-display-0').fill('World');
  await apply(page, 'metadataModal');
  const q = await page.evaluate(async () => (await import('/js/fhir/export.js')).buildFHIRObject());
  expect(q.jurisdiction).toEqual([{ text: 'Everywhere', coding: [{ display: 'World' }] }]);
});

test('a marked reference stays readable after the type becomes text', async ({ page }) => {
  await load(page);
  await open(page, 'who', 'action-type', 'answerTypeModal');
  await pickCustomSelect(page, 'type-select', 'text');
  await apply(page, 'answerTypeModal');
  expect((await exported(page, 'who')).initial).toEqual([{ valueString: 'Patient/1' }]);
  await open(page, 'who', 'action-default', 'initialModal');
  await expect(page.getByTestId('initialModal')).not.toContainText('[object');
  await expect(page.getByTestId('initialModal').locator('textarea, input[type="text"]').first()).toHaveValue('Patient/1');
});

test('the default dialog shows a reference and says when there are several defaults', async ({ page }) => {
  await load(page);
  await open(page, 'ref', 'action-default', 'initialModal');
  await expect(page.getByTestId('initial-value-input')).toHaveValue('Patient/1');
  await apply(page, 'initialModal');
  await open(page, 'many', 'action-default', 'initialModal');
  await expect(page.getByTestId('initial-many-hint')).toContainText('2 default values');
});

test('Questionnaire Properties: Apply with no change keeps partial metadata', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  const partial = {
    identifier: [{ type: { text: 'MRN' } }],
    jurisdiction: [{ text: 'Everywhere' }],
    contact: [{ telecom: [{ system: 'phone' }] }],
    code: [{ system: 's', display: 'no code' }],
    meta: { tag: [{ display: 'only a name' }], security: [{ system: 's' }] },
  };
  const buffer = Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'T', ...partial, item: [{ linkId: 'q', type: 'string', text: 'Q' }] }));
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer });
  await expect(page.locator('[data-node-id="q"]')).toBeVisible({ timeout: 10_000 });
  await page.getByTestId('properties-btn').click();
  await apply(page, 'metadataModal');
  const q = await page.evaluate(async () => (await import('/js/fhir/export.js')).buildFHIRObject());
  for (const key of ['identifier', 'jurisdiction', 'contact', 'code']) expect(q[key]).toEqual(partial[key]);
  expect(q.meta.tag).toEqual(partial.meta.tag);
  expect(q.meta.security).toEqual(partial.meta.security);
});

test('a library entry can be picked with the keyboard', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await openDropdownItem(page, 'load-fhir-btn', 'load-library-item');
  const header = page.locator('[data-testid^="lib-group-hdr-"]').first();
  await header.focus();
  if ((await header.getAttribute('aria-expanded')) === 'false') await page.keyboard.press('Enter');
  await expect(header).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-testid^="lib-item-"]:focus')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('libraryModal')).toBeHidden();
});
