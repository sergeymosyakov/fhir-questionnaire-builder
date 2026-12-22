// ── E2E: CDISC ODM import & export ────────────────────────────────────────────
// Import: Questionnaires ▾ → From file… → CDISC ODM (.xml). Export: Save ▾ → Questionnaire → CDISC ODM.
//
// data-testid registry:
//   load-fhir-btn / load-from-file-item   Questionnaires ▾ menu and its "From file…" item
//   loadFormatModal / loadFormatModalApply / load-format-select   format picker, "Choose file…", its select
//   export-btn / export-quest-item        Save ▾ menu and its "Questionnaire…" item
//   saveFormatModal / saveFormatModalApply / save-format-select   export picker, Export, its select
//   validateModal / validateModalTitle / validateModalBody / validate-export-btn   report dialog
//   prompt-save            "Save" in the filename prompt
//   lang-menu-btn / lang-menu-item-fr   preview language switcher and its French entry
//   status-badge-btn       PASS/FAIL pill of the preview
// Preview answers ([data-preview-id]) and the constraint badge are the sanctioned preview exceptions.

import path from 'node:path';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';
import { openDropdownItem, pickCustomSelect } from './helpers/dropdown.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { commitInputAndRender } from './helpers/preview.js';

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

  test('the French texts of the file are translations the language menu switches to', async ({ page }) => {
    await start(page);
    await loadOdm(page, SAMPLE_XML);
    await expect(page.locator('[data-preview-id="I.AGE"]')).toBeVisible({ timeout: 15_000 });
    await page.getByTestId('lang-menu-btn').click();
    await page.getByTestId('lang-menu-item-fr').click();
    await expect(page.locator('[data-preview-id="I.AGE"]')).toContainText('Âge (années)');
    await expect(page.locator('[data-preview-id="IG.DM"]')).toContainText('À propos du participant');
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
    for (const piece of ['<FormDef OID="F.DM"', '<ItemGroupDef OID="IG.AE" Name="AE" Repeating="Yes"', '<ItemDef OID="I.AGE" Name="AGE" DataType="integer"', '<RangeCheck Comparator="GE" SoftHard="Hard">', '<CodeList OID="CL.SEX"', 'xml:lang="fr"']) expect(xml).toContain(piece);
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
});
