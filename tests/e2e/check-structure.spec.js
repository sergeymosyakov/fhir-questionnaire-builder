// ── E2E: the Structure tab of the Form Check report ──────────────────────────
// Check mode: what the builder would lose or change when it writes the questionnaire back.
// Compare mode: what an edit changed in the questionnaire itself, both written back first.
// ── data-testid registry ─────────────────────────────────────────────────────
//   check-mode-check / check-mode-compare                  what-to-do choice
//   check-upload-file / check-report-summary               check a form (behaviour tab)
//   check-report-export-btn                                save the reference file
//   compare-reference-file / compare-current-file / compare-run-btn / compare-summary   compare a form
//   report-tabs / report-tab-behaviour / report-tab-structure / report-panel-behaviour / report-panel-structure   the tab strip
//   structure-summary / structure-review / structure-rule / structure-normalised / structure-changes / structure-item   the Structure tab
// ─────────────────────────────────────────────────────────────────────────────
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

const TEMPLATE = path.resolve('templates/phq-9.template.json');
const DISPLAY_CATEGORY = 'http://hl7.org/fhir/StructureDefinition/questionnaire-displayCategory';

const small = (item) => ({ name: 'small.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ resourceType: 'Questionnaire', status: 'draft', title: 'Small', item: [item] })) });

async function start(page) {
  await page.addInitScript(() => { try { sessionStorage.clear(); localStorage.clear(); } catch { /* none */ } });
  await page.goto('/questionnaire-check.html');
  await page.getByTestId('check-mode-check').click();
}

test.describe('Structure tab — check mode', () => {
  test('a form the builder writes back whole says nothing is lost', async ({ page }) => {
    await start(page);
    await page.getByTestId('check-upload-file').setInputFiles(TEMPLATE);
    await expect(page.getByTestId('report-tabs')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('report-tab-behaviour')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('check-report-summary')).toBeVisible();
    await page.getByTestId('report-tab-structure').click();
    await expect(page.getByTestId('report-tab-structure')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('structure-summary')).toContainText('Nothing is lost');
    await expect(page.getByTestId('structure-summary')).toContainText('FHIR R4');
    await expect(page.getByTestId('check-report-summary')).not.toBeVisible();
    await page.getByTestId('report-tab-behaviour').click();
    await expect(page.getByTestId('check-report-summary')).toBeVisible();
  });

  test('the arrow keys move between the tabs', async ({ page }) => {
    await start(page);
    await page.getByTestId('check-upload-file').setInputFiles(TEMPLATE);
    await expect(page.getByTestId('report-tabs')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('report-tab-behaviour').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('report-tab-structure')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('report-tab-structure')).toBeFocused();
    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('report-tab-behaviour')).toHaveAttribute('aria-selected', 'true');
  });

  test('something the builder does not keep needs attention', async ({ page }) => {
    await start(page);
    await page.getByTestId('check-upload-file').setInputFiles(small({ linkId: 'a', text: 'A', type: 'string', somethingNew: 'x' }));
    await expect(page.getByTestId('report-tabs')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('report-tab-structure').click();
    await expect(page.getByTestId('structure-summary')).toContainText('attention');
    await expect(page.getByTestId('structure-review')).toContainText('somethingNew');
  });

  test('what the version does not allow is listed with its reason', async ({ page }) => {
    await start(page);
    const display = { linkId: 'd', text: 'Read this', type: 'display', extension: [{ url: DISPLAY_CATEGORY, valueCodeableConcept: { coding: [{ code: 'instructions' }] } }] };
    await page.getByTestId('check-upload-file').setInputFiles(small(display));
    await expect(page.getByTestId('report-tabs')).toBeVisible({ timeout: 30_000 });
    await page.getByTestId('report-tab-structure').click();
    await expect(page.getByTestId('structure-rule')).toContainText('questionnaire-displayCategory');
    await expect(page.getByTestId('structure-rule')).toContainText('does not allow displayCategory');
    await expect(page.getByTestId('structure-review')).toHaveCount(0);
  });
});

test.describe('Structure tab — compare mode', () => {
  let reference;
  test.beforeEach(async ({ page }, testInfo) => {
    await start(page);
    await page.getByTestId('check-upload-file').setInputFiles(TEMPLATE);
    await expect(page.getByTestId('check-report-export-btn')).toBeVisible({ timeout: 30_000 });
    const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('check-report-export-btn').click()]);
    reference = testInfo.outputPath('reference.bundle.json');
    fs.copyFileSync(await download.path(), reference);
    await page.getByTestId('check-mode-compare').click();
  });

  const run = async (page, current) => {
    await page.getByTestId('compare-current-file').setInputFiles(current);
    await page.getByTestId('compare-reference-file').setInputFiles(reference);
    await page.getByTestId('compare-run-btn').click();
    await expect(page.getByTestId('compare-summary')).toBeVisible({ timeout: 60_000 });
    await page.getByTestId('report-tab-structure').click();
  };

  test('an unchanged form says the two questionnaires are the same', async ({ page }) => {
    await run(page, TEMPLATE);
    await expect(page.getByTestId('structure-summary')).toContainText('say the same');
  });

  test('an edited question is listed with its path', async ({ page }, testInfo) => {
    const file = testInfo.outputPath('edited.json');
    fs.writeFileSync(file, fs.readFileSync(TEMPLATE, 'utf8').replace('Little interest or pleasure in doing things', 'Little interest in doing things'));
    await run(page, file);
    await expect(page.getByTestId('structure-changes')).toContainText('text');
    await expect(page.getByTestId('structure-changes')).toContainText('Little interest in doing things');
    await page.getByTestId('report-tab-behaviour').click();
    await expect(page.getByTestId('compare-summary')).toBeVisible();
  });
});
