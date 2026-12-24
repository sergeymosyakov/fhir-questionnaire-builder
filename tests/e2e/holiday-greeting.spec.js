// ── E2E: the seasonal greeting on the empty preview ─────────────────────────
// data-testid registry:
//   preview-placeholder            the "no questionnaire loaded" card
//   preview-placeholder-greeting   the tree and greeting inside it
// ─────────────────────────────────────────────────────────────────────────────
import { test, expect } from '@playwright/test';
import { freshStart } from './helpers/builder.js';

for (const [date, shown] of [['2026-12-24T12:00:00', true], ['2027-03-01T12:00:00', false]]) {
  test(`on ${date.slice(0, 10)} the greeting is ${shown ? 'shown' : 'hidden'}`, async ({ page }) => {
    await page.clock.setFixedTime(new Date(date));
    await freshStart(page);
    await expect(page.getByTestId('preview-placeholder')).toBeVisible();
    await expect(page.getByTestId('preview-placeholder-greeting')).toHaveCount(shown ? 1 : 0);
  });
}
