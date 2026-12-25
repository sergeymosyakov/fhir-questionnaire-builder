// The "What's new" page opens from the builder. data-testid: whats-new-link, news-content, news-open-builder.
import { test, expect } from '@playwright/test';

test('the top panel opens the news, newest entry first', async ({ page }) => {
  await page.goto('/index.html');
  const [news] = await Promise.all([page.waitForEvent('popup'), page.getByTestId('whats-new-link').click()]);
  await expect(news.getByTestId('news-content').locator('h2').first()).toHaveText('25 December 2026');
  await expect(news.getByTestId('news-open-builder')).toBeVisible();
});

test('the news fit a phone screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 });
  await page.goto('/whats-new.html');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});
