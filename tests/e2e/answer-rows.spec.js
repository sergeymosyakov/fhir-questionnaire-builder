// ── E2E: answers of repeats and checklists stay with their entry, row and value ──
// Run: npx playwright test tests/e2e/answer-rows.spec.js
//
// data-testid used:
//   fhir-file-input / preview-search-input / preview-panel    load a form, commit a value, the preview
//   repeat-add-btn / repeat-remove-btn                        "Add another" of a repeating question, and the button that removes a row
//   export-btn / export-qr-item / qrExportModal(+Apply)       Export → QuestionnaireResponse
//   answers-btn / sdc-populate-btn / sdc-populate-patient-ref-input / sdcPopulateApply   pre-fill from the server
//   notif-body-info / notif-ok                                the message after a pre-fill, and its button
//   display-control-select                                    how a display item is shown (Help button)
//   prompt-save / saveFormatModal                             export of the form (exportFHIR)
//   action-type / answerTypeModal(+Apply) / atable-toggle     answer type of a question, shown as an answer table
//   node-gear-btn / node-copy-btn / node-paste-after-btn      copy and paste in the gear menu
// Preview controls (radio buttons, check boxes, text boxes) carry no testids.

import { test, expect } from '@playwright/test';
import { freshStart, clickBoolOption } from './helpers/builder.js';
import { openDropdownItem, openMenu } from './helpers/dropdown.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { exportFHIR } from './helpers/metadata.js';
import { commitInput, commitInputAndRender, clickAndRender, exportResponse } from './helpers/preview.js';

const HL7 = 'http://hl7.org/fhir/StructureDefinition/';
const control = (code) => ({ url: HL7 + 'questionnaire-itemControl', valueCodeableConcept: { coding: [{ system: 'http://hl7.org/fhir/questionnaire-item-control', code }] } });
const options = (...codes) => codes.map((code) => ({ valueCoding: { code, display: code } }));
const preview = (page, id) => page.locator(`[data-preview-id="${id}"]`);

async function load(page, item, serverUrl, more = {}) {
  await page.addInitScript((url) => { localStorage.clear(); if (url) localStorage.setItem('fhirqb.server.fhirBaseUrl', url); }, serverUrl);
  await freshStart(page);
  const form = { resourceType: 'Questionnaire', status: 'draft', title: 'Answer rows', ...more, item };
  await loadFixtureFile(page, { name: 'form.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(form)) });
  await expect(preview(page, item[0].linkId).first()).toBeVisible();
}

async function type(page, box, value) {
  await box.fill(value);
  await commitInput(page);
}

test('the answers of the second entry are exported when the first is left empty', async ({ page }) => {
  await load(page, [{ linkId: 'g', type: 'group', text: 'Visits', repeats: true, required: true, extension: [{ url: HL7 + 'questionnaire-minOccurs', valueInteger: 2 }], item: [
    { linkId: 'b', type: 'boolean', text: 'Pain' },
    { linkId: 'd', type: 'string', text: 'Where', enableWhen: [{ question: 'b', operator: '=', answerBoolean: true }] },
  ] }]);
  const second = page.locator('[data-rg-group="g"] > .rg-inst').nth(1);
  await clickBoolOption(second, 'b', 'Yes');
  await type(page, second.locator('[data-preview-id="d"]').getByRole('textbox'), 'knee');

  const qr = await exportResponse(page);
  expect(JSON.stringify(qr)).toContain('knee');
});

test.describe('pre-fill from the server', () => {
  const FORM = [
    { linkId: 'q', type: 'string', text: 'Drug', repeats: true, item: [{ linkId: 's', type: 'string', text: 'Dose' }] },
    { linkId: 'c', type: 'choice', text: 'Signs', repeats: true, extension: [control('check-box')], answerOption: options('fever', 'cough') },
    { linkId: 'o', type: 'string', text: 'Other' },
    { linkId: 'g', type: 'group', text: 'Visits', repeats: true, item: [{ linkId: 'x', type: 'string', text: 'Reason' }] },
  ];

  test('keeps sub-answers with their value, ticked boxes and entries the server says nothing about', async ({ page }) => {
    await page.route((url) => decodeURIComponent(url.href).includes('/Questionnaire/$populate'), (route) => route.fulfill({
      status: 200, contentType: 'application/fhir+json', body: JSON.stringify({ resourceType: 'Parameters', parameter: [{ name: 'response', resource: {
        resourceType: 'QuestionnaireResponse', status: 'in-progress', item: [
          { linkId: 'q', answer: [{ valueString: 'ibuprofen' }, { valueString: 'warfarin' }, { valueString: 'aspirin' }] },
          { linkId: 'o', answer: [{ valueString: 'from the server' }] },
          { linkId: 'g', item: [{ linkId: 'x' }] },
        ],
      } }] }),
    }));
    await load(page, FORM, 'https://populate.test/fhir');
    const panel = page.getByTestId('preview-panel');
    const drugs = panel.getByRole('textbox', { name: 'Drug' });
    const doses = panel.getByRole('textbox', { name: 'Dose' });
    await drugs.first().fill('aspirin');
    await commitInputAndRender(page);
    await type(page, doses.first(), '10 mg');
    await clickAndRender(page, preview(page, 'q').first().getByTestId('repeat-add-btn'));
    await type(page, drugs.nth(1), 'ibuprofen');
    await type(page, doses.nth(1), '400 mg');
    await preview(page, 'c').getByLabel('fever').check();
    await preview(page, 'c').getByLabel('cough').check();
    await type(page, panel.getByRole('textbox', { name: 'Reason' }).first(), 'check-up');

    await openDropdownItem(page, 'answers-btn', 'sdc-populate-btn');
    await page.getByTestId('sdc-populate-patient-ref-input').fill('Patient/1');
    await page.getByTestId('sdcPopulateApply').click();
    await expect(panel.getByRole('textbox', { name: 'Other' })).toHaveValue('from the server');
    await page.getByTestId('notif-ok').click();

    await expect(preview(page, 'c').getByLabel('fever')).toBeChecked();
    await expect(preview(page, 'c').getByLabel('cough')).toBeChecked();
    const { item } = await exportResponse(page);
    const of = (id) => item.find((i) => i.linkId === id);
    expect(of('q').answer.map((a) => [a.valueString, a.item?.[0].answer?.[0].valueString])).toEqual([['ibuprofen', '400 mg'], ['warfarin', undefined], ['aspirin', '10 mg']]);
    expect(of('c').answer.map((a) => a.valueCoding.code)).toEqual(['fever', 'cough']);
    expect(of('g').item[0].answer).toEqual([{ valueString: 'check-up' }]);
  });
});

test.describe('pre-fill of repeating entries from the server', () => {
  const strings = (linkId, valueString) => ({ linkId, answer: [{ valueString }] });
  const FORM = [
    { linkId: 'g', type: 'group', text: 'Visits', repeats: true, item: [{ linkId: 'x', type: 'string', text: 'Reason' }, { linkId: 'y', type: 'string', text: 'Remark' }] },
    { linkId: 'q', type: 'string', text: 'Drug', repeats: true, item: [{ linkId: 's', type: 'string', text: 'Dose' }] },
  ];
  async function fillFromServer(page) {
    await openDropdownItem(page, 'answers-btn', 'sdc-populate-btn');
    await page.getByTestId('sdc-populate-patient-ref-input').fill('Patient/1');
    await page.getByTestId('sdcPopulateApply').click();
    const body = page.getByTestId('notif-body-info');
    await expect(body).toContainText('re-filled');
    const message = await body.textContent();
    await page.getByTestId('notif-ok').click();
    return message;
  }
  // Types one visit (and one drug), then pre-fills with `answered`; returns the text of the message.
  async function prefill(page, answered, dose, drug = 'aspirin') {
    await page.route((url) => decodeURIComponent(url.href).includes('/Questionnaire/$populate'), (route) => route.fulfill({
      status: 200, contentType: 'application/fhir+json', body: JSON.stringify({ resourceType: 'QuestionnaireResponse', status: 'in-progress', item: answered }),
    }));
    await load(page, FORM, 'https://populate.test/fhir');
    const panel = page.getByTestId('preview-panel');
    await type(page, panel.getByRole('textbox', { name: 'Reason' }), 'check-up');
    await type(page, panel.getByRole('textbox', { name: 'Remark' }), 'mine');
    await type(page, panel.getByRole('textbox', { name: 'Drug' }), drug);
    if (dose) await type(page, panel.getByRole('textbox', { name: 'Dose' }), dose);
    return fillFromServer(page);
  }
  const answers = async (page) => {
    const { item } = await exportResponse(page);
    return { visits: item.filter((i) => i.linkId === 'g').map((g) => g.item.map((i) => i.answer?.[0].valueString)), drugs: item.find((i) => i.linkId === 'q').answer };
  };

  test('an entry that matches keeps the other answers in it', async ({ page }) => {
    const message = await prefill(page, [{ linkId: 'g', item: [strings('x', 'check-up')] }, { linkId: 'g', item: [strings('x', 'flu')] }]);
    expect(message).not.toContain('replaced');
    expect((await answers(page)).visits).toEqual([['check-up', 'mine'], ['flu', undefined]]);
  });

  test('an entry that does not match is replaced, and the message names the group', async ({ page }) => {
    const message = await prefill(page, [{ linkId: 'g', item: [strings('x', 'flu')] }]);
    expect(message).toContain('replaced');
    expect(message).toContain('Visits');
    expect((await answers(page)).visits).toEqual([['flu', undefined]]);
  });

  test('an answer with sub-items only leaves the typed value', async ({ page }) => {
    await prefill(page, [{ linkId: 'q', answer: [{ item: [strings('s', '10 mg')] }] }]);
    const { drugs } = await answers(page);
    expect(drugs).toMatchObject([{ valueString: 'aspirin', item: [{ linkId: 's', answer: [{ valueString: '10 mg' }] }] }]);
  });

  test('an answer that cannot be read leaves the typed one, and a lost sub-answer is named', async ({ page }) => {
    const kept = await prefill(page, [{ linkId: 'q', answer: [{ valueCoding: { display: 'Aspirin' }, item: [strings('s', '10 mg')] }] }], '5 mg');
    expect(kept).not.toContain('replaced');
    expect(kept).toMatch(/left out.*Drug/);
    expect((await answers(page)).drugs).toMatchObject([{ valueString: 'aspirin', item: [{ linkId: 's', answer: [{ valueString: '5 mg' }] }] }]);
  });

  test('a sub-answer typed before its value stays, beside an answer that cannot be read', async ({ page }) => {
    const message = await prefill(page, [{ linkId: 'q', answer: [{ valueString: 'warfarin' }, { valueCoding: { display: 'Aspirin' }, item: [strings('s', '10 mg')] }] }], '5 mg', '');
    expect(message).toMatch(/left out.*Drug/);
    const { drugs } = await answers(page);
    expect(drugs).toHaveLength(1);
    expect(drugs).toMatchObject([{ valueString: 'warfarin', item: [{ linkId: 's', answer: [{ valueString: '5 mg' }] }] }]);
  });

  test('the message names a question whose typed sub-answer found no value', async ({ page }) => {
    expect(await prefill(page, [{ linkId: 'q', answer: [{ valueString: 'warfarin' }] }], '5 mg')).toMatch(/replaced.*Drug/);
  });

  test('a sub-answer that waits for its value is not replaced by a second pre-fill', async ({ page }) => {
    const known = { valueString: 'aspirin' };
    let answer = [known];
    await page.route((url) => decodeURIComponent(url.href).includes('/Questionnaire/$populate'), (route) => route.fulfill({
      status: 200, contentType: 'application/fhir+json', body: JSON.stringify({ resourceType: 'QuestionnaireResponse', status: 'in-progress', item: [{ linkId: 'q', answer }] }),
    }));
    await load(page, [{ ...FORM[1], extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'aspirin'" } }] }], 'https://populate.test/fhir');
    const row = preview(page, 'q').first();
    const dose = row.getByRole('textbox', { name: 'Dose' });
    await clickAndRender(page, row.getByTestId('repeat-add-btn'));
    await dose.nth(1).fill('5 mg');
    await commitInputAndRender(page);
    await fillFromServer(page);
    await expect(dose).toHaveCount(1);
    answer = [known, { valueCoding: { display: 'Warfarin' }, item: [strings('s', '10 mg')] }];
    expect(await fillFromServer(page)).toMatch(/left out.*Drug/);
    answer = [known, { valueString: 'warfarin' }];
    await fillFromServer(page);
    await expect(dose).toHaveCount(2);
    await expect(dose.nth(1)).toHaveValue('5 mg');
  });

  test('an answer with an unknown sub-item only changes nothing', async ({ page }) => {
    expect(await prefill(page, [{ linkId: 'q', answer: [{ item: [strings('zzz', 'v')] }] }])).toContain('Nothing was pre-filled');
    expect((await answers(page)).drugs[0].valueString).toBe('aspirin');
  });
});

test('a repeating radio shown as an answer table exports every row with its sub-answer', async ({ page }) => {
  await load(page, [{ linkId: 'r', type: 'choice', text: 'Side', repeats: true, extension: [control('radio-button')], answerOption: options('left', 'right'), item: [{ linkId: 's', type: 'string', text: 'Note' }] }]);
  await page.locator('[data-node-id="r"]').getByTestId('action-type').first().click();
  await expect(page.getByTestId('answerTypeModal')).toBeVisible();
  await page.getByTestId('atable-toggle').check();
  await page.getByTestId('answerTypeModalApply').click();
  await expect(page.getByTestId('answerTypeModal')).toBeHidden();

  const row = preview(page, 'r').first();
  const notes = page.getByTestId('preview-panel').getByRole('textbox', { name: 'Note' });
  await clickAndRender(page, row.locator('input[type="radio"][value="left"]').first());
  await type(page, notes.first(), 'one');
  await clickAndRender(page, row.getByTestId('repeat-add-btn'));
  await clickAndRender(page, row.locator('input[type="radio"][value="right"]').nth(1));
  await type(page, notes.nth(1), 'two');

  const { item } = await exportResponse(page);
  expect(item[0].answer.map((a) => [a.valueCoding.code, a.item[0].answer[0].valueString])).toEqual([['left', 'one'], ['right', 'two']]);
});

test('a code with a comma from a value set stays one answer in an answer table', async ({ page }) => {
  const codes = ['No', 'No, never'].map((code) => ({ code, display: code }));
  const contained = [{ resourceType: 'ValueSet', id: 'vs', status: 'active', compose: { include: [{ system: 'urn:s', concept: codes }] }, expansion: { timestamp: '2026-01-01', contains: codes.map((c) => ({ system: 'urn:s', ...c })) } }];
  await load(page, [{ linkId: 'r', type: 'choice', text: 'Smoking', repeats: true, extension: [control('radio-button')], answerValueSet: '#vs' }], undefined, { contained });
  await page.locator('[data-node-id="r"]').getByTestId('action-type').first().click();
  await page.getByTestId('atable-toggle').check();
  await page.getByTestId('answerTypeModalApply').click();
  await expect(page.getByTestId('answerTypeModal')).toBeHidden();
  await clickAndRender(page, preview(page, 'r').first().locator('input[value="No, never"]').first());
  const { item } = await exportResponse(page);
  expect(item[0].answer.map((a) => a.valueCoding.code)).toEqual(['No, never']);
});

test('a sub-answer of a calculated question stays with its value', async ({ page }) => {
  const expression = "%resource.item.where(linkId='src').answer.value";
  await load(page, [
    { linkId: 'src', type: 'string', text: 'Source', repeats: true },
    { linkId: 'q', type: 'string', text: 'Drug', repeats: true, extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression } }], item: [{ linkId: 'dose', type: 'string', text: 'Dose' }] },
  ]);
  const panel = page.getByTestId('preview-panel');
  const sources = panel.getByRole('textbox', { name: 'Source' });
  const doses = panel.getByRole('textbox', { name: 'Dose' });
  await sources.first().fill('aspirin');
  await commitInputAndRender(page);
  await clickAndRender(page, preview(page, 'src').first().getByTestId('repeat-add-btn'));
  await sources.nth(1).fill('ibuprofen');
  await commitInputAndRender(page);
  await expect(doses).toHaveCount(2);
  await type(page, doses.first(), 'of aspirin');
  await type(page, doses.nth(1), 'of ibuprofen');
  await type(page, sources.first(), '');

  const { item } = await exportResponse(page);
  expect(item.find((i) => i.linkId === 'q').answer.map((a) => [a.valueString, a.item[0].answer?.[0].valueString])).toEqual([['ibuprofen', 'of ibuprofen']]);

  // cleared altogether and typed again
  const drugs = async () => (await exportResponse(page)).item.find((i) => i.linkId === 'q').answer?.map((a) => [a.valueString, a.item[0].answer?.[0].valueString]);
  await type(page, sources.nth(1), '');
  expect(await drugs()).toBeUndefined();
  await type(page, sources.first(), 'ibuprofen');
  await type(page, sources.nth(1), 'aspirin');
  expect(await drugs()).toEqual([['ibuprofen', 'of ibuprofen'], ['aspirin', 'of aspirin']]);
});

test('sub-answers of a calculated question go to no other value by way of an empty source, and what was done last wins', async ({ page }) => {
  await load(page, [
    { linkId: 'src', type: 'string', text: 'Source' },
    { linkId: 'q', type: 'string', text: 'Drug', repeats: true, extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='src').answer.value" } }],
      item: [{ linkId: 'dose', type: 'string', text: 'Dose' }, { linkId: 'note', type: 'string', text: 'Remark', initial: [{ valueString: 'no' }] }] },
  ]);
  const panel = page.getByTestId('preview-panel');
  const box = (name) => panel.getByRole('textbox', { name, exact: true });
  const fill = async (name, value) => { await box(name).fill(value); await commitInputAndRender(page); };
  const source = (value) => fill('Source', value);
  await source('aspirin');
  await fill('Dose', '81 mg');
  await fill('Remark', 'yes');
  await source('');
  await source('warfarin');
  await expect(box('Dose')).toHaveValue('');
  await source('');
  await fill('Remark', 'no');
  await source('aspirin');
  await expect(box('Dose')).toHaveValue('81 mg');
  await expect(box('Remark')).toHaveValue('no');
});

test('an older sub-answer does not replace one typed later for a longer value', async ({ page }) => {
  await load(page, [
    { linkId: 'src', type: 'string', text: 'Source', repeats: true },
    { linkId: 'q', type: 'string', text: 'Drug', repeats: true, extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='src').answer.value" } }], item: [{ linkId: 'dose', type: 'string', text: 'Dose' }] },
  ]);
  const panel = page.getByTestId('preview-panel');
  const sources = panel.getByRole('textbox', { name: 'Source' });
  const doses = panel.getByRole('textbox', { name: 'Dose' });
  const fill = async (row, value, boxes = sources) => { await boxes.nth(row).fill(value); await commitInputAndRender(page); };
  await fill(0, '10 mg', doses);
  await fill(0, 'aspirin');
  await clickAndRender(page, preview(page, 'src').first().getByTestId('repeat-add-btn'));
  await fill(1, 'aspirin 500');
  await fill(1, '500 mg', doses);
  await fill(1, '');
  await expect(doses).toHaveCount(1);
  await fill(0, 'aspirin 500');
  await expect(doses).toHaveValue('500 mg');
  await fill(1, 'aspirin');
  await expect(doses.nth(1)).toHaveValue('10 mg');
});

test('removing the first row of a calculated question keeps the sub-answers of a value that comes back', async ({ page }) => {
  await load(page, [
    { linkId: 'src', type: 'string', text: 'Source', repeats: true },
    { linkId: 'q', type: 'string', text: 'Drug', repeats: true, extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.item.where(linkId='src').answer.value" } }], item: [{ linkId: 'dose', type: 'string', text: 'Dose' }] },
  ]);
  const panel = page.getByTestId('preview-panel');
  const sources = panel.getByRole('textbox', { name: 'Source' });
  const doses = panel.getByRole('textbox', { name: 'Dose' });
  const fill = async (row, value, boxes = sources) => { await boxes.nth(row).fill(value); await commitInputAndRender(page); };
  await fill(0, 'aspirin');
  await clickAndRender(page, preview(page, 'src').first().getByTestId('repeat-add-btn'));
  await clickAndRender(page, preview(page, 'src').first().getByTestId('repeat-add-btn'));
  await fill(1, 'ibuprofen');
  await fill(2, 'warfarin');
  await fill(1, '400 mg', doses);
  await fill(2, '5 mg', doses);
  await fill(1, '');
  await expect(doses).toHaveCount(2);
  await clickAndRender(page, preview(page, 'q').first().getByTestId('repeat-remove-btn').first());
  await fill(1, 'ibuprofen');
  await expect(doses.nth(1)).toHaveValue('400 mg');
});

test('sub-answers of a calculated question come back when its source is switched off and on', async ({ page }) => {
  const calculated = (expression) => [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression } }];
  await load(page, [
    { linkId: 'b', type: 'boolean', text: 'No drugs' },
    { linkId: 'src', type: 'string', text: 'Source', enableWhen: [{ question: 'b', operator: '!=', answerBoolean: true }] },
    { linkId: 'q', type: 'string', text: 'Drug', repeats: true, extension: calculated("%resource.item.where(linkId='src').answer.value"), item: [{ linkId: 'dose', type: 'string', text: 'Dose' }] },
    { linkId: 'n', type: 'string', text: 'Doses', extension: calculated("%resource.repeat(item | answer).where(linkId='dose').answer.count().toString()") },
  ]);
  const panel = page.getByTestId('preview-panel');
  const dose = panel.getByRole('textbox', { name: 'Dose', exact: true });
  await panel.getByRole('textbox', { name: 'Source' }).fill('aspirin');
  await commitInputAndRender(page);
  await type(page, dose, '100 mg');
  await clickBoolOption(page, 'b', 'Yes');
  await expect(panel.getByRole('textbox', { name: 'Source' })).toHaveCount(0);
  await expect(dose).toHaveValue('');
  await clickBoolOption(page, 'b', 'No');
  await expect(dose).toHaveValue('100 mg');
  const { item } = await exportResponse(page);
  expect(item.find((i) => i.linkId === 'n').answer).toEqual([{ valueString: '1' }]);
});

test('typing over a computed sub-answer begins the row of a mandatory question', async ({ page }) => {
  await load(page, [{ linkId: 'q', type: 'string', text: 'Drug', required: true, repeats: true, item: [{ linkId: 's', type: 'string', text: 'Dose', extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'10 mg'" } }] }] }]);
  const row = preview(page, 'q').first();
  await expect(row.getByRole('textbox', { name: 'Dose' })).toHaveValue('10 mg');
  await type(page, row.getByRole('textbox', { name: 'Drug' }).first(), 'aspirin');
  await clickAndRender(page, row.getByTestId('repeat-add-btn'));
  await expect(row.locator('.icon-fail')).toHaveCount(0);
  await type(page, row.getByRole('textbox', { name: 'Dose' }).nth(1), '500 mg');
  await expect(row.locator('.icon-fail').first()).toBeVisible();
});

test('a condition on "No" is not met by the option "No, never"', async ({ page }) => {
  await load(page, [
    { linkId: 'r', type: 'choice', text: 'Smoking', extension: [control('radio-button')], answerOption: options('No', 'No, never') },
    { linkId: 'd', type: 'string', text: 'Since when', enableWhen: [{ question: 'r', operator: '=', answerCoding: { code: 'No' } }] },
  ]);
  const since = preview(page, 'd').getByRole('textbox');
  await clickAndRender(page, preview(page, 'r').locator('input[value="No"]'));
  await expect(since).toBeEnabled();
  await clickAndRender(page, preview(page, 'r').locator('input[value="No, never"]'));
  await expect(since).toHaveCount(0);
});

test('an empty row added to an answered mandatory question is no error until its sub-question is filled in', async ({ page }) => {
  await load(page, [{ linkId: 'q', type: 'string', text: 'Drug', required: true, repeats: true, item: [{ linkId: 's', type: 'string', text: 'Dose' }] }]);
  const row = preview(page, 'q').first();
  const icon = (kind) => row.locator(`.icon-${kind}`).first(); // the pass / fail mark of the preview
  await expect(icon('fail')).toBeVisible();
  await type(page, row.getByRole('textbox', { name: 'Drug' }).first(), 'aspirin');
  await expect(icon('fail')).toHaveCount(0);
  await expect(icon('ok')).toBeVisible();
  await clickAndRender(page, row.getByTestId('repeat-add-btn'));
  await expect(row.getByRole('textbox', { name: 'Drug' })).toHaveCount(2);
  await expect(icon('ok')).toBeVisible();
  await expect(icon('fail')).toHaveCount(0);
  await row.getByRole('textbox', { name: 'Dose' }).nth(1).fill('10 mg');
  await commitInputAndRender(page);
  await expect(icon('fail')).toBeVisible();
});

test('an initial expression replaces the ticked defaults of a checklist', async ({ page }) => {
  await load(page, [{ linkId: 'c', type: 'choice', text: 'Signs', repeats: true, answerOption: options('a', 'b', 'c'), initial: [{ valueCoding: { code: 'a' } }, { valueCoding: { code: 'b' } }],
    extension: [control('check-box'), { url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-initialExpression', valueExpression: { language: 'text/fhirpath', expression: "'c'" } }] }]);
  await expect(preview(page, 'c').locator('input[value="c"]')).toBeChecked();
  await expect(preview(page, 'c').locator('input[value="a"]')).not.toBeChecked();
});

test('a copy keeps each translation with its own text', async ({ page }) => {
  const translated = (content) => ({ extension: [{ url: HL7 + 'translation', extension: [{ url: 'lang', valueCode: 'fr' }, { url: 'content', valueString: content }] }] });
  await load(page, [{ linkId: 'q', type: 'string', text: 'Drug', _text: translated('Produit'), item: [
    // gets the Help control in the builder: read from a file it would become the help text of q at once
    { linkId: 'i', type: 'display', text: 'hint', _text: translated('indice') },
    { linkId: 's', type: 'string', text: 'Dose', _text: translated('Posologie') },
  ] }]);
  await page.locator('[data-node-id="i"]').getByTestId('action-type').click();
  await expect(page.getByTestId('answerTypeModal')).toBeVisible();
  await openMenu(page.getByTestId('display-control-select'), page.locator('[data-testid="csel-drop"] [data-val="help"]'));
  await page.locator('[data-testid="csel-drop"] [data-val="help"]').click();
  await page.getByTestId('answerTypeModalApply').click();
  await expect(page.getByTestId('answerTypeModal')).toBeHidden();

  const node = page.locator('[data-node-id="q"]').first();
  for (const action of ['node-copy-btn', 'node-paste-after-btn']) {
    await openMenu(node.getByTestId('node-gear-btn').first(), node.getByTestId(action).first());
    await node.getByTestId(action).first().click();
  }
  await expect(page.locator('[data-node-id="q-copy"]')).toBeVisible();
  const { item } = await exportFHIR(page);
  const french = (i) => i._text?.extension?.[0].extension.find((e) => e.url === 'content').valueString;
  expect(item[1].item.map((i) => [i.text, french(i)])).toEqual([['hint', 'indice'], ['Dose', 'Posologie']]);
});
