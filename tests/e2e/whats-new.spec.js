// The "What's new" page opens from the builder. data-testid: preview-placeholder-link-whats-new, news-content, news-open-builder.
import { test, expect } from '@playwright/test';

test('the empty builder opens the news, newest entry first', async ({ page }) => {
  await page.goto('/index.html');
  await page.getByTestId('preview-placeholder-link-whats-new').click();
  await expect(page.getByTestId('news-content').locator('h2').first()).toHaveText('25 December 2026');
  await expect(page.getByTestId('news-open-builder')).toBeVisible();
});

test('the news fit a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/whats-new.html');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
