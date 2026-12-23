import { expect, test, type Page } from '@playwright/test';

const EMOJI_REGEX = /\p{Extended_Pictographic}/u;

const VIEWPORTS = [
  { name: 'android-360', width: 360, height: 800, isDesktop: false },
  { name: 'android-390', width: 390, height: 844, isDesktop: false },
  { name: 'android-430', width: 430, height: 932, isDesktop: false },
  { name: 'tablet-768', width: 768, height: 1024, isDesktop: false },
  { name: 'macbook-1280', width: 1280, height: 832, isDesktop: true },
  { name: 'desktop-1728', width: 1728, height: 1117, isDesktop: true }
] as const;

async function assertNoHorizontalOverflowAndNoEmojis(page: Page): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
    bodyText: document.body.innerText
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
  expect(EMOJI_REGEX.test(metrics.bodyText)).toBe(false);
}

test.describe('Milestone M1 — Obsidian & Alchemy Shell Foundation', () => {
  test('makes zero external network requests and bundles local WOFF2 fonts and backdrops', async ({
    page
  }) => {
    const externalRequests: string[] = [];
    const loadedAssets: string[] = [];

    page.on('request', (req) => {
      const url = req.url();
      loadedAssets.push(url);
      if (
        !url.startsWith('http://127.0.0.1:4173') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });

    await page.setViewportSize({ width: 1280, height: 832 });
    await page.goto('/');
    await expect(page.getByTestId('philosophical-quotation')).toBeVisible();
    await expect(page.getByTestId('celestial-backdrop')).toBeVisible();

    expect(externalRequests).toEqual([]);
    expect(loadedAssets.some((u) => u.endsWith('.woff2'))).toBe(true);
    expect(loadedAssets.some((u) => u.endsWith('.jpg'))).toBe(true);
  });

  for (const vp of VIEWPORTS) {
    test(`renders dedicated shell without horizontal overflow at ${vp.name} (${vp.width}x${vp.height})`, async ({
      page
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto('/');

      if (vp.isDesktop) {
        await expect(page.getByTestId('desktop-sidebar')).toBeVisible();
        await expect(page.getByTestId('mobile-bottom-nav')).toBeHidden();
      } else {
        await expect(page.getByTestId('desktop-sidebar')).toBeHidden();
        await expect(page.getByTestId('mobile-bottom-nav')).toBeVisible();
        await expect(page.getByTestId('mobile-top-bar')).toBeVisible();
      }

      await assertNoHorizontalOverflowAndNoEmojis(page);

      if (vp.name === 'macbook-1280' || vp.name === 'android-390') {
        await page.evaluate(() => document.fonts.ready);
        await page.screenshot({
          path: `test-results/m1-${vp.name}.png`,
          fullPage: false
        });
      }
    });
  }

  test('navigates all 6 modules on 360px Android width with zero horizontal overflow', async ({
    page
  }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto('/');

    const bottomNav = page.getByTestId('mobile-bottom-nav');

    // 1. Dashboard (Home)
    await assertNoHorizontalOverflowAndNoEmojis(page);

    // 2. Tasks
    await bottomNav.getByRole('button', { name: 'Tasks' }).click();
    await expect(page.getByTestId('mobile-top-bar')).toContainText('Tasks');
    await assertNoHorizontalOverflowAndNoEmojis(page);

    // 3. Study -> Academics & Placement & DSA
    await bottomNav.getByRole('button', { name: 'Study' }).click();
    await expect(page.getByTestId('mobile-top-bar')).toContainText('Academics');
    await assertNoHorizontalOverflowAndNoEmojis(page);

    await page.getByRole('tab', { name: 'DSA' }).click();
    await expect(page.getByTestId('mobile-top-bar')).toContainText('Placement & DSA');
    await assertNoHorizontalOverflowAndNoEmojis(page);

    // 4. Fitness
    await bottomNav.getByRole('button', { name: 'Fitness' }).click();
    await expect(page.getByTestId('mobile-top-bar')).toContainText('Fitness & Running');
    await page.getByRole('button', { name: 'Weekly Structure' }).click();
    await expect(page.getByText('Mandatory one-hour run')).toBeVisible();
    await assertNoHorizontalOverflowAndNoEmojis(page);

    // 5. Settings
    await bottomNav.getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByTestId('mobile-top-bar')).toContainText('Settings');
    await assertNoHorizontalOverflowAndNoEmojis(page);
  });

  test('supports real persisted quotation toggling, command palette filtering, reduced motion, and hold-to-confirm', async ({
    page
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1280, height: 832 });
    await page.goto('/');

    // Reduced motion attribute respected automatically
    await expect(page.locator('html')).toHaveAttribute('data-motion', 'reduce');

    // Quotation visible initially on Command Centre
    await expect(page.getByTestId('philosophical-quotation')).toBeVisible();

    // Navigate to Settings via Command Palette (Ctrl+K)
    await page.keyboard.press('Control+k');
    await page.getByLabel('Filter destinations').fill('Settings');
    await page.getByRole('option', { name: /Settings/ }).click();

    // Toggle quotations off
    const quoteSwitch = page.getByRole('switch', { name: 'Philosophical Quotations' });
    await expect(quoteSwitch).toHaveAttribute('aria-checked', 'true');
    await quoteSwitch.click();
    await expect(quoteSwitch).toHaveAttribute('aria-checked', 'false');

    // Reload page and confirm persistence
    await page.reload();
    await expect(page.getByTestId('philosophical-quotation')).toHaveCount(0);

    // Return to Settings and verify brief click does NOT trigger Hold-to-Confirm reset
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Settings/ }).click();
    const holdBtn = page.getByRole('button', { name: 'Hold to Reset Preferences' });
    await holdBtn.click({ delay: 120 });
    await expect(quoteSwitch).toHaveAttribute('aria-checked', 'false');

    // Deliberate 1300ms hold triggers reset and restores quotations
    await holdBtn.click({ delay: 1300 });
    await expect(quoteSwitch).toHaveAttribute('aria-checked', 'true');
    await expect(
      page.getByText('Interface preferences were restored to their default configuration.')
    ).toBeVisible();
  });
});
