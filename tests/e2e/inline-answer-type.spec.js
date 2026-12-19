// ── E2E: inline answer-type selector ──────────────────────────────────────────
// Every item card shows an inline answer-type dropdown (in both view modes) plus
// a config button that opens the full Answer Type dialog. The config button
// carries the `action-type` testid (it is the successor of the old "Answer Type"
// action link) and is highlighted for choice-family types, whose answer options
// are configured in the dialog. The inline dropdown reuses the shared
// changeNodeType core.
//
// Run: npx playwright test tests/e2e/inline-answer-type.spec.js
//
// data-testid registry:
//   more-btn             More ▾ menu toggle
//   view-simple-item     "Simple" menu item
//   inline-answer-type   inline type custom-select trigger (data-value = current type)
//   action-type          config button opening the Answer Type dialog (highlighted for choice)
//   csel-drop            shared custom-select dropdown panel
//   type-select          type dropdown inside the Answer Type modal

import { test, expect } from '@playwright/test';
import { freshStart, addRootGroup, addItemToGroup } from './helpers/builder.js';
import { openDropdownItem, pickCustomSelect } from './helpers/dropdown.js';
import { loadFixtureFile } from './helpers/load-fixture.js';
import { exportFHIR } from './helpers/metadata.js';
import { FHIR } from '../../js/fhir/urls/fhir.js';

async function seed(page) {
  await page.addInitScript(() => localStorage.clear());
  await freshStart(page);
  await addRootGroup(page);
  return addItemToGroup(page, '1'); // "1.1", default type text
}

async function setInlineType(page, nodeId, type) {
  const node = page.locator(`[data-node-id="${nodeId}"]`).first();
  await pickCustomSelect(page, node.getByTestId('inline-answer-type'), type);
}

const cfgOf = (page, id) => page.locator(`[data-node-id="${id}"]`).first().getByTestId('action-type');

test.describe('inline answer-type selector', () => {
  test('inline type selector is visible in both view modes', async ({ page }) => {
    const id = await seed(page);
    const trigger = page.locator(`[data-node-id="${id}"]`).first().getByTestId('inline-answer-type');
    // Advanced (default)
    await expect(trigger).toBeVisible();
    // Simple
    await openDropdownItem(page, 'more-btn', 'view-simple-item');
    await expect(trigger).toBeVisible();
  });

  test('changing the inline type updates the item type', async ({ page }) => {
    const id = await seed(page);
    await setInlineType(page, id, 'integer');
    await expect(page.locator(`[data-node-id="${id}"]`).first().getByTestId('inline-answer-type'))
      .toHaveAttribute('data-value', 'integer');
  });

  test('config button is highlighted for choice types', async ({ page }) => {
    const id = await seed(page);
    // text → no highlight (modal config is optional)
    await expect(cfgOf(page, id)).not.toHaveClass(/node-inline-type-config--attn/);
    // choice type → highlighted (options are configured in the dialog)
    await setInlineType(page, id, 'select');
    await expect(cfgOf(page, id)).toHaveClass(/node-inline-type-config--attn/);
  });

  test('config button stays highlighted for choice types after options are added', async ({ page }) => {
    const id = await seed(page);
    await setInlineType(page, id, 'select');
    await expect(cfgOf(page, id)).toHaveClass(/node-inline-type-config--attn/);
    // open the dialog via the config button, add an option, apply
    await cfgOf(page, id).click();
    await expect(page.getByTestId('answerTypeModal')).toBeVisible();
    await page.getByTestId('opt-add-btn').click();
    await page.getByTestId('opt-label-0').fill('Alpha');
    await page.getByTestId('answerTypeModalApply').click();
    await expect(page.getByTestId('answerTypeModal')).toBeHidden();
    // still highlighted — the highlight marks "configured in the dialog", not "missing"
    await expect(cfgOf(page, id)).toHaveClass(/node-inline-type-config--attn/);
  });

  test('config button opens the Answer Type dialog', async ({ page }) => {
    const id = await seed(page);
    await cfgOf(page, id).click();
    await expect(page.getByTestId('type-select')).toBeVisible();
  });

  test('changing type to integer updates preview to show number input', async ({ page }) => {
    const id = await seed(page);
    await setInlineType(page, id, 'integer');
    // integer renders as a number input in preview
    await expect(page.locator(`[data-preview-id="${id}"]`).locator('input[type="number"], input:not([type])')
      .first()).toBeVisible({ timeout: 5_000 });
  });

  test('changing type to checkbox renders a boolean segmented control in preview', async ({ page }) => {
    const id = await seed(page);
    await setInlineType(page, id, 'checkbox');
    await expect(page.locator(`[data-preview-id="${id}"]`).locator('.bool-seg').first())
      .toBeVisible({ timeout: 5_000 });
  });

  test('type is preserved in FHIR export', async ({ page }) => {
    const id = await seed(page);
    await setInlineType(page, id, 'date');

    const json = await page.evaluate(async () => {
      const { buildFHIRObject } = await import('/js/fhir/export.js');
      return JSON.stringify(buildFHIRObject());
    });
    const q = JSON.parse(json);
    function findItem(items, linkId) {
      for (const it of items ?? []) {
        if (it.linkId === linkId) return it;
        const found = findItem(it.item ?? [], linkId);
        if (found) return found;
      }
    }
    expect(findItem(q.item, id)?.type).toBe('date');
  });

  test('switching back to text removes choice highlight from config button', async ({ page }) => {
    const id = await seed(page);
    await setInlineType(page, id, 'select');
    await expect(cfgOf(page, id)).toHaveClass(/node-inline-type-config--attn/);
    // Switch back to text
    await setInlineType(page, id, 'text');
    await expect(cfgOf(page, id)).not.toHaveClass(/node-inline-type-config--attn/);
  });

  test('all major types can be selected from the inline dropdown', async ({ page }) => {
    const id = await seed(page);
    const types = ['integer', 'decimal', 'date', 'text'];
    for (const t of types) {
      await setInlineType(page, id, t);
      await expect(page.locator(`[data-node-id="${id}"]`).first().getByTestId('inline-answer-type'))
        .toHaveAttribute('data-value', t);
    }
  });

  test('config button dialog shows current type pre-selected', async ({ page }) => {
    const id = await seed(page);
    await setInlineType(page, id, 'integer');
    await cfgOf(page, id).click();
    await expect(page.getByTestId('answerTypeModal')).toBeVisible();
    // The type select inside the modal should show 'integer'
    await expect(page.getByTestId('type-select')).toHaveAttribute('data-value', 'integer');
    await page.getByTestId('answerTypeModalApply').click();
  });

  test('changing the inline type drops the bounds of the old type from the export', async ({ page }) => {
    await page.addInitScript(() => localStorage.clear());
    await page.goto('/');
    await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
    await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
      resourceType: 'Questionnaire', status: 'draft',
      item: [{ linkId: 'n', type: 'integer', text: 'N', extension: [
        { url: FHIR.minValue, valueInteger: 1 }, { url: FHIR.maxValue, valueInteger: 9 }] }],
    })) });
    await expect(page.locator('[data-node-id="n"]').first()).toBeVisible({ timeout: 10_000 });
    await setInlineType(page, 'n', 'text');
    await expect(page.locator('[data-node-id="n"]').first().getByTestId('inline-answer-type'))
      .toHaveAttribute('data-value', 'text');
    const out = await exportFHIR(page);
    expect(out.item[0].type).toBe('string');
    expect(JSON.stringify(out.item[0])).not.toContain(FHIR.minValue);
    expect(JSON.stringify(out.item[0])).not.toContain(FHIR.maxValue);
  });
});
