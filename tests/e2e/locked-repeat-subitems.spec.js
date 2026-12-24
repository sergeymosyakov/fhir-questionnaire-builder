// ── E2E: a locked repeating question keeps one block of sub-items per answer ─
// data-testid registry:
//   preview-panel        wrapper for the preview
//   preview-search-input commits a typed value
//   fhir-file-input      loads the form
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';
import { freshStart, waitForLoad } from './helpers/builder.js';
import { commitInputAndRender } from './helpers/preview.js';

const FORM = {
  resourceType: 'Questionnaire', status: 'draft', title: 'Locked repeat',
  item: [
    { linkId: 'trig', type: 'string', text: 'Trigger' },
    { linkId: 'med', type: 'string', text: 'Medication', repeats: true, readOnly: true, item: [
      { linkId: 'note', type: 'string', text: 'Note', enableWhen: [{ question: 'trig', operator: 'exists', answerBoolean: true }] },
    ] },
  ],
};

test('rebuilding the row does not add sub-item blocks', async ({ page }) => {
  await freshStart(page);
  await page.getByTestId('fhir-file-input').setInputFiles({ name: 'locked.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(FORM)) });
  await waitForLoad(page);
  const panel = page.getByTestId('preview-panel');
  const notes = panel.getByRole('textbox', { name: 'Note' }); // preview controls carry no testids
  const trigger = panel.getByRole('textbox', { name: 'Trigger' });
  for (const value of ['a', '', 'b', '', 'c']) {
    await trigger.fill(value);
    await commitInputAndRender(page);
  }
  await expect(notes).toHaveCount(1);
});

test('a repeating checkbox keeps one block of sub-items', async ({ page }) => {
  await freshStart(page);
  const form = { ...FORM, item: [{ linkId: 'on', type: 'boolean', text: 'On', repeats: true, item: [{ linkId: 'note', type: 'string', text: 'Note' }] }] };
  await page.getByTestId('fhir-file-input').setInputFiles({ name: 'bool.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(form)) });
  await waitForLoad(page);
  const panel = page.getByTestId('preview-panel');
  await panel.getByText('Yes', { exact: true }).click(); // preview controls carry no testids
  await commitInputAndRender(page);
  await panel.getByText('No', { exact: true }).click();
  await commitInputAndRender(page);
  await expect(panel.getByRole('textbox', { name: 'Note' })).toHaveCount(1);
});
