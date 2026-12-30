// ── E2E: REDCap import & export ───────────────────────────────────────────────
// Tests for REDCap CSV import (via Load from file → format picker modal) and
// REDCap CSV export (via Save menu → REDCap CSV item).
//
// Run: npx playwright test tests/e2e/redcap-import-export.spec.js
//
// ── data-testid registry ─────────────────────────────────────────────────────
//   load-fhir-btn          "Questionnaires ▾" dropdown trigger
//   load-from-file-item    "From file…" menu item
//   loadFormatModal        format picker modal backdrop
//   loadFormatModalApply   "Choose file…" button
//   loadFormatModalCancel  Cancel button
//   load-format-select     custom select trigger inside load modal
//   fhir-file-input        hidden <input type=file> for JSON files
//   redcap-csv-input       hidden <input type=file> for CSV files
//   export-btn             "⬇ Save ▾" dropdown trigger
//   export-quest-item      "Questionnaire as…" menu item (opens save format modal)
//   saveFormatModal        save format picker modal backdrop
//   saveFormatModalApply   "Export" button
//   saveFormatModalCancel  Cancel button
//   save-format-select     custom select inside save modal
//   prompt-save            "Save" button in the filename prompt modal
//   validateModal          backdrop <div> (display:flex when open)
//   validateModalTitle     <span> in validate modal header
//   validateModalBody      scrollable body
//   validateModalClose     × close button
//   node-wrap            wrapper around a builder node and its drop zones
// ─────────────────────────────────────────────────────────────────────────────

import { test, expect } from '@playwright/test';
import { openDropdownItem, pickCustomSelect } from './helpers/dropdown.js';
import path from 'path';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'url';
import { clickAddRootGroup } from './helpers/builder.js';
import { commitInput } from './helpers/preview.js';
import { parseCSV } from '../../js/fhir/converters/redcap/parse-csv.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_CSV  = path.resolve(__dirname, '../../sampledata/redcap-clinical-demo.csv');
const SAMPLE_FHIR = path.resolve(__dirname, '../../sampledata/redcap-clinical-demo.fhir.json');

// ── Helpers ───────────────────────────────────────────────────────────────────

async function waitForLoad(page) {
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
}

async function freshStart(page) {
  await page.goto('/');
  await waitForLoad(page);
}

/** Open "From file…" → select REDCap format in modal → choose file. */
async function loadREDCapCSV(page, filePath) {
  await openDropdownItem(page, 'load-fhir-btn', 'load-from-file-item');

  // Format picker modal should open
  await expect(page.getByTestId('loadFormatModal')).toBeVisible();

  // Select REDCap CSV format
  await pickCustomSelect(page, 'load-format-select', 'redcap');

  // Click "Choose file…" and supply the CSV file
  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('loadFormatModalApply').click(),
  ]);
  await fileChooser.setFiles(filePath);
}

/** Open "From file…" → keep FHIR JSON format (default) → choose file. */
async function loadFHIRJSON(page, filePath) {
  await openDropdownItem(page, 'load-fhir-btn', 'load-from-file-item');

  await expect(page.getByTestId('loadFormatModal')).toBeVisible();

  // Ensure FHIR JSON is selected (it's the default)
  await pickCustomSelect(page, 'load-format-select', 'fhir');

  const [fileChooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByTestId('loadFormatModalApply').click(),
  ]);
  await fileChooser.setFiles(filePath);
}

const validateModal      = (page) => page.locator('[data-testid="validateModal"]');
const validateModalTitle = (page) => page.locator('[data-testid="validateModalTitle"]');
const validateModalBody  = (page) => page.locator('[data-testid="validateModalBody"]');
const validateModalClose = (page) => page.locator('[data-testid="validateModalClose"]');

// ── Tests: REDCap Import ──────────────────────────────────────────────────────

test.describe('REDCap CSV import', () => {
  test('format picker modal opens on "From file…" click', async ({ page }) => {
    await freshStart(page);
    await openDropdownItem(page, 'load-fhir-btn', 'load-from-file-item');
    await expect(page.getByTestId('loadFormatModal')).toBeVisible();
    await expect(page.getByTestId('load-format-select')).toBeVisible();
    await page.getByTestId('loadFormatModalCancel').click();
    await expect(page.getByTestId('loadFormatModal')).not.toBeVisible();
  });

  test('importing the demo CSV loads the questionnaire tree', async ({ page }) => {
    await freshStart(page);
    await loadREDCapCSV(page, SAMPLE_CSV);

    // The REDCap converter uses linkId as node id ("demographics", not "1")
    const firstGroup = page.locator('[data-node-id="demographics"]');
    await expect(firstGroup).toBeVisible({ timeout: 15_000 });
    const title = await firstGroup.getByTestId('node-title-display').first().innerText();
    expect(title.toLowerCase()).toContain('demo');
  });

  test('imported questionnaire shows expected number of groups', async ({ page }) => {
    await freshStart(page);
    await loadREDCapCSV(page, SAMPLE_CSV);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 10_000 });

    // The demo CSV has 7 forms → 7 root groups (direct children of the tree container)
    const rootGroups = page.getByTestId('tree-container').locator(':scope > [data-testid="node-wrap"]');
    await expect(rootGroups).toHaveCount(7, { timeout: 10_000 });
  });

  test('importing REDCap-originated FHIR JSON round-trips cleanly', async ({ page }) => {
    await freshStart(page);
    await loadFHIRJSON(page, SAMPLE_FHIR);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 10_000 });
    // Should have the same 7 groups as the CSV import (direct children of the tree container)
    const rootGroups = page.getByTestId('tree-container').locator(':scope > [data-testid="node-wrap"]');
    await expect(rootGroups).toHaveCount(7, { timeout: 10_000 });
  });
});

// ── Tests: REDCap Export ──────────────────────────────────────────────────────

test.describe('REDCap CSV export', () => {
  test('save format modal opens on "Questionnaire as…" click', async ({ page }) => {
    await freshStart(page);    // export-btn is hidden until a questionnaire is loaded/started
    await clickAddRootGroup(page);    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await expect(page.getByTestId('saveFormatModal')).toBeVisible();
    await expect(page.getByTestId('save-format-select')).toBeVisible();
    await page.getByTestId('saveFormatModalCancel').click();
    await expect(page.getByTestId('saveFormatModal')).not.toBeVisible();
  });

  test('exporting REDCap-originated FHIR triggers download (no compat modal)', async ({ page }) => {
    await freshStart(page);
    await loadFHIRJSON(page, SAMPLE_FHIR);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 10_000 });

    // Open Save → Questionnaire as… → select REDCap format → Export
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 12_000 }),
      (async () => {
        await openDropdownItem(page, 'export-btn', 'export-quest-item');
        await expect(page.getByTestId('saveFormatModal')).toBeVisible();
        await pickCustomSelect(page, 'save-format-select', 'redcap');
        await page.getByTestId('saveFormatModalApply').click();
        // No compat issues → validate modal skipped; filename prompt appears
        await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 8_000 });
        await page.getByTestId('prompt-save').click();
      })(),
    ]);

    expect(download.suggestedFilename()).toMatch(/\.csv$/i);
  });

  test('exporting non-REDCap FHIR shows compat modal', async ({ page }) => {
    await freshStart(page);

    const answerExprPath = path.resolve(__dirname, '../../sampledata/answer-expression-demo.fhir.json');
    await loadFHIRJSON(page, answerExprPath);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 10_000 });

    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await expect(page.getByTestId('saveFormatModal')).toBeVisible();
    await pickCustomSelect(page, 'save-format-select', 'redcap');
    await page.getByTestId('saveFormatModalApply').click();
    await expect(validateModal(page)).toBeVisible({ timeout: 10_000 });
    await expect(validateModalTitle(page)).toContainText('REDCap Export');
    await expect(validateModalBody(page)).toContainText('REDCap');

    // Close the modal
    await validateModalClose(page).click();
    await expect(validateModal(page)).not.toBeVisible();
  });

  test('switching from REDCap to FHIR format does not show REDCap warnings', async ({ page }) => {
    await freshStart(page);

    const answerExprPath = path.resolve(__dirname, '../../sampledata/answer-expression-demo.fhir.json');
    await loadFHIRJSON(page, answerExprPath);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 10_000 });

    // Step 1: export as REDCap → compat modal appears
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await expect(page.getByTestId('saveFormatModal')).toBeVisible();
    await pickCustomSelect(page, 'save-format-select', 'redcap');
    await page.getByTestId('saveFormatModalApply').click();
    await expect(validateModal(page)).toBeVisible({ timeout: 10_000 });
    await expect(validateModalBody(page)).toContainText('REDCap does not use');
    await validateModalClose(page).click();
    await expect(validateModal(page)).not.toBeVisible();

    // Step 2: export as FHIR R4 — REDCap compat validator must NOT fire
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await expect(page.getByTestId('saveFormatModal')).toBeVisible();
    // saveFormatModal now defaults to R4 (REDCap was previous selection; onCancel resets it)
    // Select R4 explicitly to be safe
    await pickCustomSelect(page, 'save-format-select', 'R4');
    await page.getByTestId('saveFormatModalApply').click();

    // R4 export has no REDCap issues: no compat modal, straight to the filename prompt
    await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 8_000 });
    await expect(validateModal(page)).not.toBeVisible();
    await page.keyboard.press('Escape');
  });
});

test.describe('REDCap text validation round trip', () => {
  const HEADER = 'Variable / Field Name,Form Name,Section Header,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Field Note,Text Validation Type OR Show Slider Number,Text Validation Min,Text Validation Max,Identifier?,Branching Logic (Show field only if...),Required Field?,Custom Alignment,Question Number (surveys only),Matrix Group Name,Matrix Ranking?,Field Annotation';
  const csv = [
    HEADER,
    'mail,contact,,text,E-mail,,,email,,,,,,,,,,',
    'visit,contact,,text,Visit date,,,date_dmy,,,,,,,,,,',
  ].join('\n');

  test('email and date_dmy survive CSV import -> REDCap CSV export', async ({ page }) => {
    await freshStart(page);
    await loadREDCapCSV(page, { name: 'dict.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 10_000 });

    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 12_000 }),
      (async () => {
        await openDropdownItem(page, 'export-btn', 'export-quest-item');
        await expect(page.getByTestId('saveFormatModal')).toBeVisible();
        await pickCustomSelect(page, 'save-format-select', 'redcap');
        await page.getByTestId('saveFormatModalApply').click();
        await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 8_000 });
        await page.getByTestId('prompt-save').click();
      })(),
    ]);

    const text = readFileSync(await download.path(), 'utf8');
    expect(text).toMatch(/^mail,.*,email,/m);
    expect(text).toMatch(/^visit,.*,date_dmy,/m);
  });
});

test.describe('REDCap CSV round trip', () => {
  test('an untouched import exports the same conditions, formulas, choices, names, notes and action tags', async ({ page }) => {
    await freshStart(page);
    await loadREDCapCSV(page, SAMPLE_CSV);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 15_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'redcap');
    await page.getByTestId('saveFormatModalApply').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('prompt-save').click()]);
    // a section header may repeat on each field or sit on the first one only: carried down before comparing
    const pick = (text) => {
      let form; let header = '';
      return parseCSV(text).map((r) => {
        if (r.form !== form) { form = r.form; header = ''; }
        header = r.sectionHeader || header;
        return [r.variable, r.form, header, r.fieldType, r.choices, r.branchingLogic, r.fieldNote, r.annotation];
      });
    };
    expect(pick(readFileSync(await download.path(), 'utf8'))).toEqual(pick(readFileSync(SAMPLE_CSV, 'utf8')));
  });
});

test.describe('REDCap action tags in the form', () => {
  test('@TODAY fills the date and @READONLY locks the field', async ({ page }) => {
    await freshStart(page);
    await loadREDCapCSV(page, SAMPLE_CSV);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 15_000 });
    const today = await page.evaluate(() => { const d = new Date(); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); });
    const form = page.locator('#lform');
    await expect(form).toContainText(new RegExp(`Date of Lab Tests.{0,20}read-only\\s*${today}`)); // locked and already filled
    await expect(form.getByRole('textbox', { name: 'First Name' })).toBeVisible();
  });
});

test.describe('REDCap import report', () => {
  test('reads a Windows-1252 file and names the logic it cannot apply', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('windows-1252.csv');
    const head = 'Variable / Field Name,Form Name,Field Type,Field Label,Branching Logic (Show field only if...)';
    writeFileSync(file, Buffer.from(`${head}\na,f,text,Température,\nb,f,text,Second,[a] = [record-name]\n`, 'latin1'));
    await freshStart(page);
    await loadREDCapCSV(page, file);
    const report = page.getByTestId('validateModalBody');
    await expect(report).toContainText('Windows-1252');
    await expect(report).toContainText('cannot be converted');
    await page.getByTestId('validateModalClose').click();
    await expect(page.locator('#lform')).toContainText('Température');
  });
});

test.describe('REDCap logic', () => {
  const HEAD = 'Variable / Field Name,Form Name,Field Type,Field Label,"Choices, Calculations, OR Slider Labels",Text Validation Type OR Show Slider Number,Branching Logic (Show field only if...),Field Annotation';

  test('mixed AND/OR logic and @CALCTEXT work in the form', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('logic.csv');
    writeFileSync(file, [HEAD, 'a,f,text,First,,integer,,', 'b,f,text,Second,,integer,,', `c,f,text,Shown,,,"[a] > 5 and ([b] = 1 or [b] = 2)",`, `d,f,text,Band,,,,"@CALCTEXT(if([a] > 5, 'high', 'low'))"`].join('\n'));
    await freshStart(page);
    await loadREDCapCSV(page, file);
    const field = (id) => page.locator(`#lform [data-preview-id="${id}"]`);
    await field('a').locator('input').fill('9');
    await commitInput(page);
    await expect(field('d')).toContainText('high');
    await expect(field('c').locator('textarea')).toHaveCount(0);
    await field('b').locator('input').fill('2');
    await commitInput(page);
    await expect(field('c').locator('textarea')).toBeEnabled();
  });

  test('a condition and a calculation of the builder are written in REDCap logic', async ({ page }, testInfo) => {
    const answer = (id) => `%resource.repeat(item).where(linkId='${id}').answer.value`;
    const formula = (url, expression) => [{ url: `http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-${url}`, valueExpression: { language: 'text/fhirpath', expression } }];
    const file = testInfo.outputPath('logic.json');
    writeFileSync(file, JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', item: [
      { linkId: 'a', text: 'First', type: 'integer' }, { linkId: 'b', text: 'Second', type: 'integer' },
      { linkId: 'c', text: 'Sum', type: 'integer', readOnly: true, extension: formula('calculatedExpression', `${answer('a')} + ${answer('b')}`) },
      { linkId: 'd', text: 'Shown', type: 'string', extension: formula('enableWhenExpression', `${answer('a')} > ${answer('b')}`) },
    ] }));
    await freshStart(page);
    await loadFHIRJSON(page, file);
    await expect(page.locator('[data-node-id]').first()).toBeVisible({ timeout: 15_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'redcap');
    await page.getByTestId('saveFormatModalApply').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('prompt-save').click()]);
    const rows = Object.fromEntries(parseCSV(readFileSync(await download.path(), 'utf8')).map((r) => [r.variable, r]));
    expect([rows.c.fieldType, rows.c.choices]).toEqual(['calc', "if([a] = '' or [b] = '', '', [a] + [b])"]);
    expect(rows.d.branchingLogic).toBe("[a] <> '' and [b] <> '' and [a] > [b]");
  });

  test('a questionnaire comes back from REDCap with what a field cannot say, and an edit made there wins', async ({ page }, testInfo) => {
    const unit = (code) => ({ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-unitOption', valueCoding: { system: 'http://unitsofmeasure.org', code, display: code } });
    const file = testInfo.outputPath('whole.json');
    writeFileSync(file, JSON.stringify({ resourceType: 'Questionnaire', title: 'Whole', status: 'active', publisher: 'Clinic', item: [{ linkId: 'main.1', text: 'Main', type: 'group', item: [
      { linkId: 'dose', text: 'Dose', type: 'quantity', extension: [unit('mg'), unit('g')] },
      { linkId: 'via', text: 'Route', type: 'open-choice', answerOption: [{ valueCoding: { system: 'http://s', code: 'po', display: 'By mouth' } }] },
      { linkId: 'site.url', text: 'Site', type: 'url' },
    ] }] }));
    const save = async (format) => {
      await openDropdownItem(page, 'export-btn', 'export-quest-item');
      await pickCustomSelect(page, 'save-format-select', format);
      if (format === 'redcap') await expect(page.getByTestId('save-option-embedOriginal')).toBeChecked(); // on by default
      await page.getByTestId('saveFormatModalApply').click();
      if (format === 'redcap') await page.getByTestId('validate-export-btn').click();
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('prompt-save').click()]);
      return readFileSync(await download.path(), 'utf8');
    };
    await freshStart(page);
    await loadFHIRJSON(page, file);
    await expect(page.locator('[data-node-id="dose"]').first()).toBeVisible({ timeout: 15_000 });
    const csv = await save('redcap');
    const rows = Object.fromEntries(parseCSV(csv).map((r) => [r.variable, r]));
    expect([rows.dose_unit.choices, rows.via.choices, rows.via_other.branchingLogic]).toEqual(['mg, mg | g, g', 'po, By mouth | other, Other', "[via] = 'other'"]);
    const edited = testInfo.outputPath('edited.csv');
    writeFileSync(edited, csv.replace('po, By mouth |', 'po, By mouth | iv, Into a vein |'));
    await freshStart(page);
    await loadREDCapCSV(page, edited);
    await expect(page.locator('[data-node-id="site.url"]').first()).toBeVisible({ timeout: 15_000 });
    const again = JSON.parse(await save('R4'));
    const [group] = again.item;
    expect([again.publisher, again.status, group.linkId, group.item.map((i) => [i.linkId, i.type])]).toEqual(['Clinic', 'active', 'main.1', [['dose', 'quantity'], ['via', 'open-choice'], ['site.url', 'url']]]);
    expect(group.item[1].answerOption.map((o) => [o.valueCoding.code, o.valueCoding.system])).toEqual([['po', 'http://s'], ['iv', undefined]]);
  });
});
