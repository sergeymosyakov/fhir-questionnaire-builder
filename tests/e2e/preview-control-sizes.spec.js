// ── E2E: preview text controls share one size ─────────────────────────────────
// Run: npx playwright test tests/e2e/preview-control-sizes.spec.js
//
// Preview controls are not data-testid targets (see e2e.instructions: preview panel exception).

import { test, expect } from '@playwright/test';
import { loadFixtureFile } from './helpers/load-fixture.js';

test('time input and textarea use the preview font size and control height', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    resourceType: 'Questionnaire', status: 'draft',
    item: [
      { linkId: 'n', type: 'integer', text: 'Number' },
      { linkId: 'tm', type: 'time', text: 'Time' },
      { linkId: 'tx', type: 'text', text: 'Text' },
    ],
  })) });
  const num = page.locator('[data-preview-id="n"] input').first();
  const time = page.locator('[data-preview-id="tm"] input[type=time]');
  const area = page.locator('[data-preview-id="tx"] textarea');
  await expect(time).toBeVisible({ timeout: 10_000 });
  const fs = el => el.evaluate(e => getComputedStyle(e).fontSize);
  const ref = await fs(num);
  expect(await fs(time)).toBe(ref);
  expect(await fs(area)).toBe(ref);
  const h = async el => (await el.boundingBox()).height;
  expect(await h(time)).toBeGreaterThanOrEqual(await h(num));
});

test('a hidden item keeps its dashed border on all four sides, also as the last one', async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto('/');
  await page.waitForSelector('[data-testid="add-menu-btn"]', { timeout: 10_000 });
  await loadFixtureFile(page, { name: 'q.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({
    resourceType: 'Questionnaire', status: 'draft',
    item: [{ linkId: 'g', type: 'group', text: 'G', item: [
      { linkId: 'a', type: 'string', text: 'A' },
      { linkId: 'h', type: 'string', text: 'Hidden', extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/questionnaire-hidden', valueBoolean: true }] },
    ] }],
  })) });
  const hidden = page.locator('[data-preview-id="h"]');
  await expect(hidden).toBeVisible({ timeout: 10_000 });
  const sides = await hidden.evaluate((e) => { const c = getComputedStyle(e); return ['Top', 'Right', 'Bottom', 'Left'].map((s) => `${c['border' + s + 'Style']} ${c['border' + s + 'Width']}`); });
  expect(sides).toEqual(['dashed 2px', 'dashed 2px', 'dashed 2px', 'dashed 2px']);
});
