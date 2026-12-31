// ── E2E: XLSForm import & export ──────────────────────────────────────────────
// Import: Questionnaires ▾ → From file… → XLSForm (.xlsx). Export: Save ▾ → Questionnaire as… → XLSForm.
//
// Run: npx playwright test tests/e2e/xlsform-import-export.spec.js
//
// data-testid registry:
//   load-fhir-btn / load-from-file-item   Questionnaires ▾ menu and its "From file…" item
//   loadFormatModal / loadFormatModalApply / load-format-select   format picker, "Choose file…", its select
//   fhir-file-input        hidden file input for FHIR JSON
//   export-btn / export-quest-item        Save ▾ menu and its "Questionnaire as…" item
//   saveFormatModal / saveFormatModalApply / save-format-select   export picker, Export, its select
//   validateModal / validateModalTitle / validateModalBody / validateModalClose / validate-export-btn   report dialog
//   save-option-embedOriginal / save-legend-embedOriginal   "Keep the original questionnaire in the file" box and its explanation
//   prompt-save            "Save" in the filename prompt
//   date-input / dp-cal / dp-day   a date control in the preview and its calendar
//   notif-box-error / notif-body-error    error dialog and its text
//   tree-container         builder tree
// Preview controls (data-preview-id) are the runtime form and carry no testids.

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { openDropdownItem, pickCustomSelect } from './helpers/dropdown.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInput, commitInputAndRender, clickAndRender } from './helpers/preview.js';
import { readZip, writeZip, bytesToText, textToBytes } from '../../js/core/archive.js';
import { writeWorkbook } from '../../js/fhir/converters/xlsform/xlsx.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_XLSX = path.resolve(__dirname, '../../sampledata/xlsform-health-intake.xlsx');
const SAMPLE_FHIR = path.resolve(__dirname, '../../sampledata/xlsform-health-intake.fhir.json');
const SAMPLE_CALC = path.resolve(__dirname, '../../sampledata/input-constraints-demo.fhir.json');
const SAMPLE_REPEATS = path.resolve(__dirname, '../../sampledata/repeating-group-demo.fhir.json');

async function start(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
}

async function loadXlsform(page, file) {
  await openDropdownItem(page, 'load-fhir-btn', 'load-from-file-item');
  await expect(page.getByTestId('loadFormatModal')).toBeVisible();
  await pickCustomSelect(page, 'load-format-select', 'xlsform');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('loadFormatModalApply').click()]);
  await chooser.setFiles(file);
}

test.describe('XLSForm import', () => {
  test('the sample workbook loads with its groups, repeat and conditions', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);

    const tree = page.getByTestId('tree-container');
    for (const id of ['about', 'body', 'habits', 'medicines', 'full_name', 'bmi', 'pain']) {
      await expect(tree.locator(`[data-node-id="${id}"]`).first()).toBeVisible({ timeout: 15_000 });
    }
    // relevant "${smoker} = 'yes'" became a condition: the follow-up waits until the answer is given
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible();
    await expect(page.locator('[data-preview-id="cigs"]')).toHaveClass(/lform-waiting/);
  });

  test('a condition mixing and/or, a fixed repeat count and a default expression are applied', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 15_000 });

    // repeat_count 2 → two entries from the start, and no third one
    await expect(page.locator('[data-rg-group="contacts"] > .rg-inst')).toHaveCount(2);
    // default now() filled the date-time question
    await expect(page.locator('[data-preview-id="filled_at"]').getByTestId('datetime-input')).toHaveAttribute('data-value', /^\d{4}-\d{2}-\d{2}T/);

    // relevant "age < 18 or age >= 75 and name != ''": an enableWhenExpression
    const helper = page.locator('[data-preview-id="helper"]');
    await expect(helper).toHaveClass(/lform-waiting/);
    await page.locator('[data-preview-id="full_name"] textarea').first().fill('Ann Lee');
    await commitInput(page);
    await page.locator('[data-preview-id="age"] input').first().fill('80');
    await commitInput(page);
    await expect(helper).not.toHaveClass(/lform-waiting/);
    await page.locator('[data-preview-id="age"] input').first().fill('40');
    await commitInput(page);
    await expect(helper).toHaveClass(/lform-waiting/);
  });

  test('an image column is the media of its question and shows in the preview', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="intro"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-preview-id="intro"]').getByTestId('preview-item-media')).toHaveAttribute('src', /favicon\.svg$/);
  });

  test('a choice_filter offers only the options of the answer it reads', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="region"]')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-preview-id="city"] .sc-trigger').click();
    await expect(page.locator('.oc-opt')).toHaveCount(0); // no region yet: no town is offered
    await page.locator('[data-preview-id="region"] .sc-trigger').click();
    await clickAndRender(page, page.locator('.oc-opt', { hasText: 'North' }));
    await page.locator('[data-preview-id="city"] .sc-trigger').click();
    await expect(page.locator('.oc-opt', { hasText: 'Alpha' })).toBeVisible();
    await expect(page.locator('.oc-opt', { hasText: 'Beta' })).toBeVisible();
    await expect(page.locator('.oc-opt', { hasText: 'Gamma' })).toHaveCount(0);
  });

  test('the French columns are translations: the language menu switches the labels and the options', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('lang-menu-btn').click();
    await expect(page.getByTestId('lang-menu-item-fr')).toBeVisible();
    await page.getByTestId('lang-menu-item-fr').click();
    await expect(page.locator('[data-preview-id="full_name"]')).toContainText('Nom complet');
    await expect(page.locator('[data-preview-id="about"]')).toContainText('À propos de vous');
    await page.locator('[data-preview-id="smoker"] .sc-trigger').click();
    await expect(page.locator('.oc-opt', { hasText: 'Oui' })).toBeVisible();
    await expect(page.locator('.oc-opt', { hasText: 'Yes' })).toHaveCount(0);
  });

  test('the message of a rule is shown in the language chosen', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    const badge = page.locator('[data-preview-id="age"] .preview-constraint-badge').first();
    await expect(badge).toHaveAttribute('data-tip-body', /Age must be between 0 and 120/, { timeout: 15_000 });
    await page.getByTestId('lang-menu-btn').click();
    await page.getByTestId('lang-menu-item-fr').click();
    await expect(page.locator('[data-preview-id="age"] .preview-constraint-badge').first()).toHaveAttribute('data-tip-body', /L'âge doit être compris entre 0 et 120/);
  });

  test('a repeat_count that is a calculation sets the number of entries from the answer', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 15_000 });
    const entries = page.locator('[data-rg-group="phones"] > .rg-inst');
    await expect(entries).toHaveCount(2); // the default of the question
    await page.locator('[data-preview-id="phone_count"] input').first().fill('4');
    await commitInputAndRender(page);
    await expect(entries).toHaveCount(4);
    await expect(page.locator('[data-rg-group="phones"]').getByTestId('rg-add-btn')).toBeDisabled(); // no more than the answer
  });

  test('a required that is a condition applies while it holds', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 15_000 });
    const guardian = page.locator('[data-preview-id="guardian"]');
    const badge = guardian.locator('.preview-constraint-badge');
    await page.locator('[data-preview-id="age"] input').first().fill('10');
    await commitInputAndRender(page);
    await expect(badge).toHaveClass(/preview-constraint-badge--fail/);
    await guardian.locator('textarea, input').first().fill('Pat Lee');
    await commitInputAndRender(page);
    await expect(badge).not.toHaveClass(/preview-constraint-badge--fail/);
    await page.locator('[data-preview-id="age"] input').first().fill('40');
    await commitInputAndRender(page);
    await guardian.locator('textarea, input').first().fill('');
    await commitInputAndRender(page);
    await expect(badge).not.toHaveClass(/preview-constraint-badge--fail/);
  });

  test('a read_only condition locks the question while it holds', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 15_000 });
    const school = page.locator('[data-preview-id="school"]');
    await expect(school.locator('textarea, input').first()).toBeVisible();
    await page.locator('[data-preview-id="age"] input').first().fill('10');
    await commitInputAndRender(page);
    await school.locator('textarea, input').first().fill('Oak School');
    await commitInputAndRender(page);
    await expect(school.locator('textarea, input').first()).toHaveValue('Oak School'); // under 18: editable
    await page.locator('[data-preview-id="age"] input').first().fill('40');
    await commitInputAndRender(page);
    await expect(school.locator('textarea, input')).toHaveCount(0);
    await expect(school.getByTestId('preview-readonly-value')).toContainText('Oak School');
  });

  test('a condition inside a repeat follows its own entry', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('rg-add-btn').first().click();
    const entry = (i) => page.locator('[data-rg-group="medicines"] > .rg-inst').nth(i);
    await expect(page.locator('[data-rg-group="medicines"] > .rg-inst')).toHaveCount(2);
    await entry(0).locator('[data-preview-id="dose_mg"] input').fill('800');
    await commitInput(page);
    await entry(1).locator('[data-preview-id="dose_mg"] input').fill('100');
    await commitInput(page);
    await expect(entry(0).locator('[data-preview-id="dose_reason"]')).not.toHaveClass(/lform-waiting/);
    await expect(entry(1).locator('[data-preview-id="dose_reason"]')).toHaveClass(/lform-waiting/);
  });

  test('a workbook without a survey sheet is refused', async ({ page }) => {
    await start(page);
    const bad = Buffer.from(writeWorkbook([{ name: 'other', rows: [['a']] }]));
    await loadXlsform(page, { name: 'bad.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: bad });
    await expect(page.getByTestId('notif-box-error')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('notif-body-error')).toContainText('XLSForm import failed');
  });

  test('a workbook with errors opens the report and loads nothing', async ({ page }) => {
    await start(page);
    const bad = Buffer.from(writeWorkbook([
      { name: 'survey', rows: [['type', 'name', 'label'], ['select_one nope', 'q', 'Q'], ['text', 'q', 'Again']] },
      { name: 'choices', rows: [['list_name', 'name', 'label']] },
    ]));
    await loadXlsform(page, { name: 'bad.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: bad });
    await expect(page.getByTestId('validateModal')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('validateModalTitle')).toContainText('XLSForm Import');
    await expect(page.getByTestId('validateModalBody')).toContainText('nope');
    await expect(page.getByTestId('validateModalBody')).toContainText('used twice');
    await page.getByTestId('validateModalClose').click();
    await expect(page.locator('[data-node-id="q"]')).toHaveCount(0);
  });

  test('a file that is not a workbook is refused', async ({ page }) => {
    await start(page);
    await loadXlsform(page, { name: 'fake.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('not a zip') });
    await expect(page.getByTestId('notif-box-error')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('notif-body-error')).toContainText('XLSForm import failed');
  });
});

test.describe('XLSForm export', () => {
  test('the Save menu item says a format is chosen next', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, SAMPLE_FHIR);
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    const item = page.getByTestId('export-quest-item');
    await expect(item).toContainText('Questionnaire as…');
  });

  test('the form details of the sample arrive from its document properties', async ({ page }) => {
    await start(page);
    await loadXlsform(page, SAMPLE_XLSX);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await expect(page.getByTestId('saveFormatModal')).toBeVisible();
    await pickCustomSelect(page, 'save-format-select', 'R4');
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('saveFormatModalApply').click();
    await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('prompt-save').click();
    const saved = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
    expect(saved.publisher).toBe('FHIR Questionnaire Builder');
    expect(saved.status).toBe('active');
  });

  test('the sample exports to a workbook that carries the form', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, SAMPLE_FHIR);
    await expect(page.locator('[data-preview-id="full_name"]')).toBeVisible({ timeout: 10_000 });

    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await expect(page.getByTestId('saveFormatModal')).toBeVisible();
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await page.getByTestId('saveFormatModalApply').click();

    const download = page.waitForEvent('download', { timeout: 15_000 });
    // the sample has only an info note (yes/no list), so no report stops the export
    const prompt = page.getByTestId('prompt-save');
    await expect(prompt).toBeVisible({ timeout: 10_000 });
    await prompt.click();

    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.xlsx$/i);
    const files = readZip(new Uint8Array(readFileSync(await file.path())));
    const text = [...files.entries()].filter(([n]) => n.startsWith('xl/worksheets/')).map(([, b]) => bytesToText(b)).join('\n');
    expect(text).toContain('full_name');
    expect(text).toContain('begin repeat');
    expect(text).toContain('select_multiple symptoms');
  });

  test('exporting something XLSForm cannot hold shows the compatibility report', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft',
      item: [{ linkId: 'r', type: 'reference', text: 'Doctor', prefix: '1.' }],
    })) });
    await expect(page.locator('[data-preview-id="r"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await page.getByTestId('saveFormatModalApply').click();
    await expect(page.getByTestId('validateModal')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('validateModalTitle')).toContainText('XLSForm Export');
    await expect(page.getByTestId('validateModalBody')).toContainText('prefix');

    // "Export anyway" goes on to the file name and the download
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('validate-export-btn').click();
    await page.getByTestId('prompt-save').click();
    expect((await download).suggestedFilename()).toMatch(/\.xlsx$/i);
  });

  test('a calculated date and upper-case text work in the preview and are written as formulas', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, SAMPLE_CALC);
    const item = (id) => page.locator(`[data-preview-id="${id}"]`);
    await expect(item('visit-date')).toBeVisible({ timeout: 10_000 });
    await item('visit-date').getByTestId('date-input').click();
    await page.getByTestId('dp-cal').getByTestId('dp-day').filter({ hasText: /^15$/ }).click();
    const visit = await item('visit-date').getByTestId('date-input').getAttribute('data-value');
    const followUp = new Date(Date.parse(`${visit}T00:00:00Z`) + 14 * 86_400_000).toISOString().slice(0, 10);
    await item('referral-code').locator('textarea').fill('ab-7');
    await commitInputAndRender(page);
    await expect(item('follow-up-date')).toContainText(followUp);
    await expect(item('referral-code-caps')).toContainText('AB-7');

    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await page.getByTestId('saveFormatModalApply').click();
    await expect(page.getByTestId('validateModal')).toBeVisible({ timeout: 10_000 }); // the attachment question is reported
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('validate-export-btn').click();
    await page.getByTestId('prompt-save').click();
    const files = readZip(new Uint8Array(readFileSync(await (await download).path())));
    const text = [...files.entries()].filter(([n]) => n.startsWith('xl/')).map(([, b]) => bytesToText(b)).join('\n');
    expect(text).toMatch(/if\(\$\{visit-date\} = '', '', date\(round\(decimal-date-time\(\$\{visit-date\}\) .* \+ 14\)\)/);
    expect(text).toContain('translate(${referral-code}');
  });

  test('counted entries and a time moved by hours work in the preview and are written as formulas', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, SAMPLE_REPEATS);
    const item = (id) => page.locator(`[data-preview-id="${id}"]`);
    await expect(item('med-count')).toContainText('1', { timeout: 10_000 });
    await page.locator('[data-rg-group="meds"] > .repeat-add-btn').click();
    await expect(item('med-count')).toContainText('2');
    await expect(item('high-dose-note')).toHaveClass(/lform-waiting/);

    const med = (dose) => ({ linkId: 'meds', item: [{ linkId: 'med-dose', answer: [{ valueDecimal: dose }] }] });
    await page.getByTestId('qr-file-input').setInputFiles({ name: 'answers.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'QuestionnaireResponse', status: 'in-progress', item: [med(600), med(600), { linkId: 'last-dose', answer: [{ valueDateTime: '2024-06-15T09:00:00Z' }] }],
    })) });
    await expect(item('high-dose-note')).not.toHaveClass(/lform-waiting/); // two equal doses are two
    await expect(item('next-dose')).toContainText('2024');


    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await page.getByTestId('saveFormatModalApply').click();
    await expect(page.getByTestId('validateModalBody')).toContainText('questionnaire-minOccurs'); // the only thing ODK does not use
    await page.getByTestId('validate-export-btn').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('prompt-save').click();
    const files = readZip(new Uint8Array(readFileSync(await (await download).path())));
    const text = [...files.entries()].filter(([n]) => n.startsWith('xl/')).map(([, b]) => bytesToText(b)).join('\n');
    expect(text).toContain('count(${meds})');
    expect(text).toMatch(/count\(\$\{meds\}\[\$\{med-dose\} &gt; 500\]\) &gt; 1/);
    expect(text).toContain('decimal-date-time(${last-dose}) + 28800.0001 div 86400');
  });

  test('a quantity, a repeated question and a locked group come back from an edited workbook without the original', async ({ page }) => {
    await start(page);
    const unit = (code, display) => ({ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-unitOption', valueCoding: { system: 'http://unitsofmeasure.org', code, display } });
    await loadFixtureFile(page, { name: 's.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft', title: 'Shapes', item: [
        { linkId: 'w', type: 'quantity', text: 'Weight', extension: [unit('kg', 'kilogram'), unit('g', 'gram')] },
        { linkId: 'names', type: 'string', text: 'Names', repeats: true },
        { linkId: 'heavy', type: 'string', text: 'Why so heavy', enableWhen: [{ question: 'w', operator: '>', answerQuantity: { value: 100 } }] },
        { linkId: 'office', type: 'group', text: 'Office only', readOnly: true, item: [{ linkId: 'room', type: 'string', text: 'Room', initial: [{ valueString: 'A1' }] }] },
      ],
    })) });
    await expect(page.locator('[data-preview-id="w"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await page.getByTestId('save-option-embedOriginal').uncheck();
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('prompt-save').click(); // nothing is lost, so no report stops the export
    const files = readZip(new Uint8Array(readFileSync(await (await download).path())));
    const survey = 'xl/worksheets/sheet1.xml';
    const text = bytesToText(files.get(survey));
    for (const name of ['w_unit', 'names_entries']) expect(text).toContain(name);
    files.set(survey, textToBytes(text.replace('Why so heavy', 'Why this heavy')));

    await start(page);
    await loadXlsform(page, { name: 'back.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(writeZip(Object.fromEntries(files))) });
    const item = (id) => page.locator(`[data-preview-id="${id}"]`);
    await expect(item('heavy')).toContainText('Why this heavy', { timeout: 15_000 });
    await expect(item('w_unit')).toHaveCount(0); // one question again
    await expect(item('names_entries')).toHaveCount(0);
    await expect(item('room').getByTestId('preview-readonly-value')).toContainText('A1');
    await expect(item('heavy')).toHaveClass(/lform-waiting/);
    await item('w').locator('input').first().fill('120');
    await item('w').locator('.sc-trigger').click();
    await clickAndRender(page, page.locator('.oc-opt', { hasText: 'kilogram' }));
    await expect(item('heavy')).not.toHaveClass(/lform-waiting/);
  });

  test('a hand-written enableWhenExpression is exported as relevant', async ({ page }) => {
    await start(page);
    const expression = "%resource.repeat(item).where(linkId='n').answer.first().valueInteger > 5";
    await loadFixtureFile(page, { name: 'e.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft',
      item: [{ linkId: 'n', type: 'integer', text: 'N' }, { linkId: 'z', type: 'string', text: 'Z',
        extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-enableWhenExpression', valueExpression: { language: 'text/fhirpath', expression } }] }],
    })) });
    await expect(page.locator('[data-preview-id="n"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('prompt-save').click();
    const bytes = readFileSync(await (await download).path());
    const files = readZip(new Uint8Array(bytes));
    expect([...files.values()].map((b) => bytesToText(b)).join()).toContain('${n} &gt; 5');
  });

  test('a workbook that keeps the original gives the questionnaire back whole', async ({ page }) => {
    await start(page);
    const original = { resourceType: 'Questionnaire', status: 'draft', title: 'Kept', item: [{ linkId: 'q', type: 'string', text: 'Q', prefix: '7.' }] };
    await loadFixtureFile(page, { name: 'n.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(original)) });
    await expect(page.locator('[data-preview-id="q"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await expect(page.getByTestId('save-option-embedOriginal')).toBeChecked(); // on by default, with what it is for
    await expect(page.getByTestId('save-legend-embedOriginal')).toContainText('gives back what XLSForm cannot hold');
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('validate-export-btn').click();
    await page.getByTestId('prompt-save').click();
    const bytes = readFileSync(await (await download).path());

    await start(page);
    await loadXlsform(page, { name: 'back.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: bytes });
    await expect(page.locator('[data-preview-id="q"]')).toContainText('7.', { timeout: 15_000 }); // XLSForm has no prefix
  });

  test('an edited workbook keeps the edit and takes the rest from the original', async ({ page }) => {
    await start(page);
    const original = { resourceType: 'Questionnaire', status: 'draft', title: 'Edited', item: [
      { linkId: 'a', type: 'string', text: 'First question', prefix: '7.' },
      { linkId: 'b', type: 'string', text: 'Second question', prefix: '8.' },
    ] };
    await loadFixtureFile(page, { name: 'n.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(original)) });
    await expect(page.locator('[data-preview-id="a"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'xlsform');
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('validate-export-btn').click();
    await page.getByTestId('prompt-save').click();
    const files = readZip(new Uint8Array(readFileSync(await (await download).path())));
    // what a person does in a spreadsheet: one label is retyped (the hidden sheet keeps the old words)
    const survey = 'xl/worksheets/sheet1.xml';
    files.set(survey, textToBytes(bytesToText(files.get(survey)).replace('Second question', 'Changed question')));

    await start(page);
    await loadXlsform(page, { name: 'back.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer: Buffer.from(writeZip(Object.fromEntries(files))) });
    await expect(page.locator('[data-preview-id="a"]')).toContainText('7.', { timeout: 15_000 });
    await expect(page.locator('[data-preview-id="b"]')).toContainText('Changed question');
    await expect(page.locator('[data-preview-id="b"]')).not.toContainText('8.');
  });
});
