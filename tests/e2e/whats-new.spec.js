// The "What's new" page opens from the builder. data-testid: preview-placeholder-link-whats-new, news-content, news-open-builder.
import { readFileSync } from 'node:fs';
import { test, expect } from '@playwright/test';

const NEWEST = /^## (.+)$/m.exec(readFileSync('docs-site/whats-new.md', 'utf8'))[1].trim();

test('the empty builder opens the news, newest entry first', async ({ page }) => {
  await page.goto('/index.html');
  await page.getByTestId('preview-placeholder-link-whats-new').click();
  const dates = page.getByTestId('news-content').locator('h2');
  await expect(dates.first()).toHaveText(NEWEST);
  const times = (await dates.allInnerTexts()).map((d) => Date.parse(d));
  expect(times).toEqual([...times].sort((a, b) => b - a));
  await expect(page.getByTestId('news-open-builder')).toBeVisible();
});

test('the news fit a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/whats-new.html');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
