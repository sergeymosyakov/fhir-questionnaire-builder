// ── E2E: the seasonal greeting on the empty preview ─────────────────────────
// data-testid registry:
//   preview-placeholder            the "no questionnaire loaded" card
//   preview-placeholder-greeting   the tree and greeting inside it
//   empty-widget                   the host this spec creates for an empty widget
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';

test('the embedded widget never shows it', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-24T12:00:00'));
  await page.goto('/widget-demo.html');
  await page.evaluate(async () => {
    const { QuestionnaireRenderer } = await import('/js/renderer/index.js');
    const host = document.createElement('div');
    host.dataset.testid = 'empty-widget';
    document.body.appendChild(host);
    new QuestionnaireRenderer(host, { questionnaire: { resourceType: 'Questionnaire', status: 'draft', item: [] } });
  });
  const widget = page.getByTestId('empty-widget');
  await expect(widget.getByTestId('preview-placeholder')).toBeVisible();
  await expect(widget.getByTestId('preview-placeholder-greeting')).toHaveCount(0);
});

for (const [date, shown] of [['2026-12-24T12:00:00', true], ['2027-03-01T12:00:00', false]]) {
  test(`on ${date.slice(0, 10)} the greeting is ${shown ? 'shown' : 'hidden'}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(date));
    await freshStart(page);
    await expect(page.getByTestId('preview-placeholder')).toBeVisible();
    await expect(page.getByTestId('preview-placeholder-greeting')).toHaveCount(shown ? 1 : 0);
  });
}
