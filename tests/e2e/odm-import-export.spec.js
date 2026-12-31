// ── E2E: CDISC ODM import & export ────────────────────────────────────────────
// Import: Questionnaires ▾ → From file… → CDISC ODM (.xml). Export: Save ▾ → Questionnaire as… → CDISC ODM.
//
// data-testid registry:
//   load-fhir-btn / load-from-file-item   Questionnaires ▾ menu and its "From file…" item
//   loadFormatModal / loadFormatModalApply / load-format-select   format picker, "Choose file…", its select
//   export-btn / export-quest-item        Save ▾ menu and its "Questionnaire as…" item
//   saveFormatModal / saveFormatModalApply / save-format-select   export picker, Export, its select
//   validateModal / validateModalTitle / validateModalBody / validate-export-btn   report dialog
//   save-option-embedOriginal / save-legend-embedOriginal   "Keep the original" box and its explanation
//   prompt-save            "Save" in the filename prompt
//   lang-menu-btn / lang-menu-item-fr   preview language switcher and its French entry
//   status-badge-btn       PASS/FAIL pill of the preview
//   odmVersionModal / odm-version-select / odm-version-import-btn / odm-version-cancel-btn   which MetaDataVersion to import
// Preview answers ([data-preview-id]) and the constraint badge are the sanctioned preview exceptions.

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { openDropdownItem, pickCustomSelect } from './helpers/dropdown.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { clickAndRender, commitInputAndRender } from './helpers/preview.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SAMPLE_XML = path.resolve(__dirname, '../../sampledata/odm-demographics.xml');
const SAMPLE_FHIR = path.resolve(__dirname, '../../sampledata/odm-demographics.fhir.json');

async function start(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
}

async function loadOdm(page, file) {
  await openDropdownItem(page, 'load-fhir-btn', 'load-from-file-item');
  await expect(page.getByTestId('loadFormatModal')).toBeVisible();
  await pickCustomSelect(page, 'load-format-select', 'odm');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByTestId('loadFormatModalApply').click()]);
  await chooser.setFiles(file);
}

test.describe('ODM import', () => {
  test('the sample loads with its groups, a repeating group and its questions', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    await expect(page.locator('[data-preview-id="I.AGE"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-preview-id="IG.AE"]')).toBeVisible();
    await expect(page.locator('[data-rg-group="IG.AE"] > .rg-inst')).toHaveCount(1); // a repeating group starts with one entry
    await expect(page.locator('[data-preview-id="I.SEX"]')).toBeVisible();
  });

  test('the description of a question is its help button', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    const subject = page.locator('[data-preview-id="I.SUBJID"]');
    await expect(subject).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-preview-id="I.SUBJID-help"]')).toHaveCount(0); // the button is on the question itself
    await subject.getByTestId('display-itemcontrol-help-toggle').click();
    await expect(subject.getByTestId('display-itemcontrol-help-content')).toContainText('enrolment card');
  });

  test('a range check is a rule: an age under 18 fails it, 30 passes it', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    const age = page.locator('[data-preview-id="I.AGE"]');
    await expect(age).toBeVisible({ timeout: 15_000 });
    await age.locator('input').first().fill('17');
    await commitInputAndRender(page);
    await expect(age.locator('.preview-constraint-badge').first()).toHaveClass(/preview-constraint-badge--fail/);
    await age.locator('input').first().fill('30');
    await commitInputAndRender(page);
    await expect(age.locator('.preview-constraint-badge').first()).not.toHaveClass(/preview-constraint-badge--fail/);
  });

  test('a calculation fills its question and a collection condition dims the notes of a mild event', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    const age = page.locator('[data-preview-id="I.AGE"]');
    await expect(age).toBeVisible({ timeout: 15_000 });
    await age.locator('input').first().fill('30');
    await commitInputAndRender(page);
    await expect(page.locator('[data-preview-id="I.AGEMONTHS"]')).toContainText('360');
    const notes = page.locator('[data-preview-id="I.AENOTE"]').first();
    await expect(notes).not.toHaveClass(/lform-waiting/);
    await page.locator('[data-preview-id="I.AESEV"] .sc-trigger').first().click();
    await clickAndRender(page, page.locator('.oc-opt', { hasText: 'MILD' }));
    await expect(notes).toHaveClass(/lform-waiting/); // the builder preview shows an excluded question dimmed
  });

  test('a file with several versions asks which one to import; cancelling imports nothing', async ({ page }) => {
    const version = (n) => `<MetaDataVersion OID="M${n}" Name="Version ${n}"><FormDef OID="F${n}" Name="F${n}"><ItemGroupRef ItemGroupOID="G${n}" OrderNumber="1"/></FormDef><ItemGroupDef OID="G${n}" Name="G${n}"><ItemRef ItemOID="Q${n}" OrderNumber="1"/></ItemGroupDef><ItemDef OID="Q${n}" Name="Q${n}" DataType="text"><Question><TranslatedText xml:lang="en">Question ${n}</TranslatedText></Question></ItemDef></MetaDataVersion>`;
    const file = { name: 'two.xml', mimeType: 'application/xml', buffer: Buffer.from(`<?xml version="1.0"?><ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2" FileOID="F" FileType="Snapshot" CreationDateTime="2026-01-01T00:00:00Z"><Study OID="S"><GlobalVariables><StudyName>T</StudyName></GlobalVariables>${version(1)}${version(2)}</Study></ODM>`) };
    await start(page);
    await loadOdm(page, file);
    await expect(page.getByTestId('odmVersionModal')).toBeVisible();
    await page.getByTestId('odm-version-cancel-btn').click();
    await expect(page.getByTestId('odmVersionModal')).toBeHidden();
    await expect(page.locator('[data-preview-id="Q1"]')).toHaveCount(0);
    await loadOdm(page, file);
    await pickCustomSelect(page, 'odm-version-select', 'M2');
    await page.getByTestId('odm-version-import-btn').click();
    await expect(page.locator('[data-preview-id="Q2"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-preview-id="Q1"]')).toHaveCount(0);
  });

  test('a collection condition in a repeating group follows its own entry', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    await expect(page.locator('[data-preview-id="I.AGE"]')).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-rg-group="IG.AE"]').getByTestId('rg-add-btn').first().click();
    await expect(page.locator('[data-rg-group="IG.AE"] > .rg-inst')).toHaveCount(2);
    const second = page.locator('[data-rg-group="IG.AE"] > .rg-inst').nth(1);
    await second.locator('[data-preview-id="I.AESEV"] .sc-trigger').click();
    await clickAndRender(page, page.locator('.oc-opt', { hasText: 'MILD' }));
    await expect(page.locator('[data-rg-group="IG.AE"] > .rg-inst').nth(1).locator('[data-preview-id="I.AENOTE"]')).toHaveClass(/lform-waiting/);
    await expect(page.locator('[data-rg-group="IG.AE"] > .rg-inst').nth(0).locator('[data-preview-id="I.AENOTE"]')).not.toHaveClass(/lform-waiting/);
  });

  test('the French texts of the file are translations the language menu switches to', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    await expect(page.locator('[data-preview-id="I.AGE"]')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('lang-menu-btn').click();
    await page.getByTestId('lang-menu-item-fr').click();
    await expect(page.locator('[data-preview-id="I.AGE"]')).toContainText('Âge (années)');
    await expect(page.locator('[data-preview-id="IG.DM"]')).toContainText('À propos du participant');
    const subject = page.locator('[data-preview-id="I.SUBJID"]');
    await subject.getByTestId('display-itemcontrol-help-toggle').click();
    await expect(subject.getByTestId('display-itemcontrol-help-content')).toContainText('carte d’inclusion');
  });

  test('a file that is not ODM is refused with a message', async ({ page }) => {
    await start(page);
    await loadOdm(page, { name: 'x.xml', mimeType: 'application/xml', buffer: Buffer.from('<a/>') });
    await expect(page.getByTestId('toast-notification-error').or(page.getByText('not a CDISC ODM file'))).toBeVisible({ timeout: 10_000 });
  });
});

test.describe('ODM export', () => {
  test('the sample exports to ODM that carries its forms, items and range checks', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, SAMPLE_FHIR);
    await expect(page.locator('[data-preview-id="I.AGE"]')).toBeVisible({ timeout: 10_000 });

    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await expect(page.getByTestId('saveFormatModal')).toBeVisible();
    await pickCustomSelect(page, 'save-format-select', 'odm');
    await page.getByTestId('saveFormatModalApply').click();

    const download = page.waitForEvent('download', { timeout: 15_000 });
    const prompt = page.getByTestId('prompt-save');
    await expect(prompt).toBeVisible({ timeout: 10_000 }); // nothing in the sample stops the export
    await prompt.click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.xml$/i);
    const xml = readFileSync(await file.path(), 'utf8');
    expect(xml).toContain('<ODM xmlns="http://www.cdisc.org/ns/odm/v1.3" ODMVersion="1.3.2"');
    for (const piece of ['<FormDef OID="F.DM"', '<ItemGroupDef OID="IG.AE" Name="AE" Repeating="Yes"', '<ItemDef OID="I.AGE" Name="AGE" DataType="integer"', '<RangeCheck Comparator="GE" SoftHard="Hard">', '<CodeList OID="CL.SEX"', '<MethodDef OID="M.AGEMONTHS"', '<ConditionDef OID="C.MILD"', 'MethodOID="M.AGEMONTHS"', 'CollectionExceptionConditionOID="C.MILD"', 'xml:lang="fr"', 'The number printed on the enrolment card.', '<Alias Context="http://loinc.org" Name="30525-0"/>']) expect(xml).toContain(piece);
  });

  test('a calculation made in the builder is exported in XPath, and an edit of that XPath counts when the file is loaded', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft',
      item: [
        { linkId: 'w', type: 'integer', text: 'W' },
        { linkId: 'x', type: 'integer', text: 'Double W', readOnly: true, extension: [{ url: 'http://hl7.org/fhir/uv/sdc/StructureDefinition/sdc-questionnaire-calculatedExpression', valueExpression: { language: 'text/fhirpath', expression: "%resource.repeat(item).where(linkId='w').answer.first().valueInteger * 2" } }] },
      ],
    })) });
    await expect(page.locator('[data-preview-id="w"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'odm');
    await page.getByTestId('save-option-embedOriginal').uncheck(); // what the conversion itself carries
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('prompt-save').click();
    const xml = readFileSync(await (await download).path(), 'utf8');
    expect(xml).toContain('<MethodDef OID="M.x"');
    expect(xml).toContain('Context="FHIRPath"');
    expect(xml).toContain("linkId='I.w'");
    expect(xml).toContain('MethodOID="M.x"');
    const doubled = /<FormalExpression Context="XPath">[^<]*I\.w \* 2[^<]*</;
    expect(xml).toMatch(doubled);

    await start(page);
    await loadOdm(page, { name: 'edited.xml', mimeType: 'application/xml', buffer: Buffer.from(xml.replace(doubled, (m) => m.replace('* 2', '* 3'))) });
    const w = page.locator('[data-preview-id="I.w"]');
    await expect(w).toBeVisible({ timeout: 15_000 });
    await w.locator('input').first().fill('5');
    await commitInputAndRender(page);
    await expect(page.locator('[data-preview-id="I.x"]')).toContainText('15');
  });

  test('starting values, read-only and hidden come back from the exported file', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft',
      item: [
        { linkId: 'w', type: 'integer', text: 'W', initial: [{ valueInteger: 7 }] },
        { linkId: 'r', type: 'integer', text: 'R', readOnly: true, initial: [{ valueInteger: 8 }] },
        { linkId: 'h', type: 'string', text: 'H', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden', valueBoolean: true }] },
      ],
    })) });
    await expect(page.locator('[data-preview-id="w"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'odm');
    await page.getByTestId('save-option-embedOriginal').uncheck(); // what the conversion itself carries
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('validate-export-btn').click();
    await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('prompt-save').click();
    const xml = readFileSync(await (await download).path(), 'utf8');
    expect(xml).toContain('<FormalExpression Context="XPath">true()</FormalExpression>');
    expect(xml).toContain('<FormalExpression Context="XPath">8</FormalExpression>');

    await start(page);
    await loadOdm(page, { name: 'back.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
    const w = page.locator('[data-preview-id="I.w"]');
    await expect(w).toBeVisible({ timeout: 15_000 });
    await expect(w.locator('input').first()).toHaveValue('7');
    await expect(w.locator('input').first()).toBeEditable();
    const r = page.locator('[data-preview-id="I.r"]');
    await expect(r).toContainText('8');
    await expect(r.locator('input')).toHaveCount(0); // read-only: shown as text
    await expect(page.locator('[data-preview-id="I.h"]')).toContainText(/hidden/i); // the builder marks it
  });

  test('a rule and a pattern made in the builder are range checks, and judge answers when the file is loaded', async ({ page }) => {
    await start(page);
    const answer = (id) => `%resource.repeat(item).where(linkId='${id}').answer`;
    await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft',
      item: [
        { linkId: 'w', type: 'integer', text: 'W', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-constraint', extension: [
          { url: 'key', valueId: 'k' }, { url: 'severity', valueCode: 'error' }, { url: 'expression', valueString: `${answer('w')}.empty() or ${answer('w')}.first().valueInteger > 5` }, { url: 'human', valueString: 'Above five.' }] }] },
        { linkId: 'c', type: 'string', text: 'Code', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/regex', valueString: '^[A-Z]{2}$' }] },
      ],
    })) });
    await expect(page.locator('[data-preview-id="w"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'odm');
    await page.getByTestId('save-option-embedOriginal').uncheck(); // what the conversion itself carries
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('prompt-save').click();
    const xml = readFileSync(await (await download).path(), 'utf8');
    expect(xml).toContain("matches(I.c, '^[A-Z]{2}$')");
    const above = 'I.w &gt; 5';
    expect(xml).toContain(above);

    await start(page);
    await loadOdm(page, { name: 'edited.xml', mimeType: 'application/xml', buffer: Buffer.from(xml.replace(above, 'I.w &gt; 7')) });
    const w = page.locator('[data-preview-id="I.w"]');
    await expect(w).toBeVisible({ timeout: 15_000 });
    await w.locator('input').first().fill('6');
    await commitInputAndRender(page);
    await expect(w.locator('.preview-constraint-badge').first()).toHaveClass(/preview-constraint-badge--fail/);
    await w.locator('input').first().fill('8');
    await commitInputAndRender(page);
    await expect(w.locator('.preview-constraint-badge').first()).not.toHaveClass(/preview-constraint-badge--fail/);
    const code = page.locator('[data-preview-id="I.c"]');
    await code.locator('textarea').first().fill('a1');
    await commitInputAndRender(page);
    await expect(code.getByTestId('regex-err')).toBeVisible();
  });

  test('several answers are yes/no items in the file and one question here, with an option renamed elsewhere', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    const symptoms = page.locator('[data-preview-id="I.SYMPT"]');
    await expect(symptoms).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-preview-id="I.SYMPT.49727002"]')).toHaveCount(0);
    await page.locator('[data-preview-id="I.HEIGHT"] .sc-trigger').click();
    await expect(page.locator('[data-testid="csel-drop"]').getByText('cm', { exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-preview-id="I.MED"]')).toBeVisible();
    await symptoms.getByRole('button', { name: '▾' }).click();
    await clickAndRender(page, page.locator('.oc-opt:visible', { hasText: 'Fever' }));
    await expect(page.locator('[data-preview-id="I.NSYMPT"]')).toContainText(/symptoms\s*1/);
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'odm');
    await page.getByTestId('save-option-embedOriginal').uncheck(); // what the conversion itself carries
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await expect(page.getByTestId('prompt-save')).toBeVisible({ timeout: 10_000 });
    await page.getByTestId('prompt-save').click();
    const xml = readFileSync(await (await download).path(), 'utf8');
    expect(xml).toMatch(/<ItemDef OID="I\.SYMPT\.386661006"[^>]* DataType="boolean"/);
    const label = 'Symptoms in the last week: Fever';
    expect(xml).toContain(label);

    await start(page);
    await loadOdm(page, { name: 'edited.xml', mimeType: 'application/xml', buffer: Buffer.from(xml.replace(label, `${label} above 38`)) });
    await expect(symptoms).toBeVisible({ timeout: 15_000 });
    await symptoms.getByRole('button', { name: '▾' }).click();
    await expect(page.locator('.oc-opt:visible', { hasText: 'Fever above 38' })).toBeVisible();
  });

  test('exporting something ODM cannot hold shows the compatibility report', async ({ page }) => {
    await start(page);
    await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft',
      item: [{ linkId: 'n', type: 'display', text: 'A note' }, { linkId: 'q', type: 'string', text: 'Q' }],
    })) });
    await expect(page.locator('[data-preview-id="q"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'odm');
    await page.getByTestId('saveFormatModalApply').click();
    await expect(page.getByTestId('validateModal')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('validateModalTitle')).toContainText('ODM Export');
    await expect(page.getByTestId('validateModalBody')).toContainText('no static text');
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('validate-export-btn').click();
    await page.getByTestId('prompt-save').click();
    expect((await download).suggestedFilename()).toMatch(/\.xml$/i);
  });
  test('the form details come back from an ODM file', async ({ page }) => {
    await start(page);
    const form = { resourceType: 'Questionnaire', status: 'active', publisher: 'Clinic', title: 'Kept', item: [{ linkId: 'q', type: 'string', text: 'Q' }] };
    await loadFixtureFile(page, { name: 'n.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(form)) });
    await expect(page.locator('[data-preview-id="q"]')).toBeVisible({ timeout: 10_000 });
    const save = async (format) => {
      await openDropdownItem(page, 'export-btn', 'export-quest-item');
      await pickCustomSelect(page, 'save-format-select', format);
      if (format === 'odm') await page.getByTestId('save-option-embedOriginal').uncheck(); // what the conversion itself carries
      await page.getByTestId('saveFormatModalApply').click();
      const download = page.waitForEvent('download', { timeout: 15_000 });
      await page.getByTestId('prompt-save').click();
      return readFileSync(await (await download).path(), 'utf8');
    };
    const xml = await save('odm');

    await start(page);
    await loadOdm(page, { name: 'back.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
    await expect(page.locator('[data-preview-id="I.q"]')).toBeVisible({ timeout: 15_000 }); // ODM names it by its OID
    const saved = JSON.parse(await save('R4'));
    expect([saved.status, saved.publisher]).toEqual(['active', 'Clinic']);
  });

  test('an ODM file that keeps the original gives the questionnaire back whole, and after an edit all but the edit', async ({ page }) => {
    await start(page);
    const original = { resourceType: 'Questionnaire', status: 'draft', title: 'Kept', item: [{ linkId: 'n', type: 'display', text: 'A note ODM cannot hold' }, { linkId: 'q', type: 'string', prefix: '7.', text: 'Question' }] };
    await loadFixtureFile(page, { name: 'n.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(original)) });
    await expect(page.locator('[data-preview-id="q"]')).toBeVisible({ timeout: 10_000 });
    await openDropdownItem(page, 'export-btn', 'export-quest-item');
    await pickCustomSelect(page, 'save-format-select', 'odm');
    await expect(page.getByTestId('save-option-embedOriginal')).toBeChecked(); // on by default, with what it is for
    await expect(page.getByTestId('save-legend-embedOriginal')).toContainText('gives back what ODM cannot hold');
    await page.getByTestId('saveFormatModalApply').click();
    const download = page.waitForEvent('download', { timeout: 15_000 });
    await page.getByTestId('validate-export-btn').click();
    await page.getByTestId('prompt-save').click();
    const xml = readFileSync(await (await download).path(), 'utf8');
    expect(xml).toContain('OriginalQuestionnaire');

    await start(page);
    await loadOdm(page, { name: 'back.xml', mimeType: 'application/xml', buffer: Buffer.from(xml) });
    await expect(page.locator('[data-preview-id="q"]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-preview-id="n"]')).toContainText('A note ODM cannot hold');

    const edited = xml.replace('>Question<', '>Question two<');
    expect(edited).not.toBe(xml);
    await start(page);
    await loadOdm(page, { name: 'edited.xml', mimeType: 'application/xml', buffer: Buffer.from(edited) });
    await expect(page.locator('[data-preview-id="q"]')).toContainText('Question two', { timeout: 15_000 });
    await expect(page.locator('[data-preview-id="q"]')).toContainText('7.');
    await expect(page.locator('[data-preview-id="n"]')).toContainText('A note ODM cannot hold');
  });
});
