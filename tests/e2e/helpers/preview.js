// Preview-panel helpers shared by the e2e specs.
import { readFileSync } from 'node:fs';
import { expect } from '@playwright/test';
import { openDropdownItem } from './dropdown.js';

// The answers as exported: Export → QuestionnaireResponse.
export async function exportResponse(page) {
  await openDropdownItem(page, 'export-btn', 'export-qr-item');
  await expect(page.getByTestId('qrExportModal')).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('qrExportModalApply').click()]);
  return JSON.parse(readFileSync(await download.path(), 'utf8'));
}

// Commits a value typed in a preview input: blur → RESPONSE_CHANGED. Clicks the search input, a real <input>, so focus always moves.
export async function commitInput(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.getByTestId('preview-search-input').click();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
}

// commitInput, then waits for the form to finish rendering, so the next edit never lands in the middle of a render.
export async function commitInputAndRender(page) {
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const rendered = page.evaluate(() => new Promise((r) => document.addEventListener('preview:render-done', r, { once: true })));
  await page.getByTestId('preview-search-input').click();
  await rendered;
}

// Clicks what re-renders the form at once (an option of a list): listens before the click, so the render cannot be missed.
export async function clickAndRender(page, target) {
  await page.evaluate(() => { window.__renderDone = new Promise((r) => document.addEventListener('preview:render-done', r, { once: true })); });
  await target.click();
  await page.evaluate(() => window.__renderDone);
}
