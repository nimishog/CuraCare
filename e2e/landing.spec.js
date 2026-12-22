import { expect, test } from '@playwright/test';
import { URLS } from './support.js';

test.describe('landing page', () => {
  test('renders the hero, rotating tagline and features', async ({ page }) => {
    await page.goto(URLS.citizen);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Healthcare that');
    // the rotating tagline is visible and actually changes
    const tagline = page.locator('h1 .text-gradient');
    await expect(tagline).toBeVisible();
    const first = await tagline.textContent();
    await expect(tagline).not.toHaveText(first, { timeout: 6000 });
    await expect(page.getByText('Emergencies never wait')).toBeVisible();
  });

  test('links to all four portals, opening the other three in a new tab', async ({ page }) => {
    await page.goto(URLS.citizen);
    const portals = page.locator('#portals');
    await portals.scrollIntoViewIfNeeded();
    for (const [name, url] of [
      ['Open the provider portal', URLS.provider],
      ['Open the hospital panel', URLS.hospital],
      ['Open the admin portal', URLS.admin],
    ]) {
      const link = portals.getByRole('link', { name: new RegExp(name) });
      await expect(link).toHaveAttribute('href', url);
      // Other portals open in a new tab, which can't reach back into this one.
      await expect(link).toHaveAttribute('target', '_blank');
      await expect(link).toHaveAttribute('rel', /noopener/);
    }
    await expect(portals.getByRole('link', { name: /Start a check-in/ })).toHaveAttribute('href', '/login');
    // The patient portal is this site: it opens in the same tab.
    await expect(portals.getByRole('link', { name: /Start a check-in/ })).not.toHaveAttribute('target', '_blank');
  });

  test('is dark by default and remembers the light theme', async ({ page }) => {
    await page.goto(URLS.citizen);
    await expect(page.locator('html')).toHaveClass(/dark/);
    await page.getByRole('button', { name: 'Switch to light mode' }).first().click();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
    await page.reload();
    await expect(page.locator('html')).not.toHaveClass(/dark/);
  });

  test('Indian-language text renders with real glyphs', async ({ page }) => {
    await page.goto(URLS.citizen);
    const width = await page.evaluate(async () => {
      await document.fonts.ready;
      const span = document.createElement('span');
      span.style.fontFamily = getComputedStyle(document.body).fontFamily;
      span.textContent = 'हिंदी';
      document.body.append(span);
      return span.getBoundingClientRect().width;
    });
    expect(width).toBeGreaterThan(10);
  });

  test('start check-in leads to sign-in', async ({ page }) => {
    await page.goto(URLS.citizen);
    await page.getByRole('link', { name: /start your check-in/i }).click();
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('heading', { name: 'Welcome to CuraCare' })).toBeVisible();
  });
});
