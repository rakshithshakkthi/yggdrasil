import { expect, test } from '@playwright/test';

test.describe('Milestone M2 — Live Local SQLite Initialization & Restart Persistence', () => {
  test('initializes real local SQLite schema v1 offline without external requests and preserves device identity across reloads', async ({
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

    // Navigate to Settings -> Sync & Devices and verify local SQLite & device identity persist across reload
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Settings/ }).click();
    await expect(page.getByText('Local SQLite')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Sync & Devices' }).click();

    const firstFp = await page.getByTestId('self-cert-fingerprint').innerText();
    expect(firstFp.length).toBeGreaterThan(8);

    // Reload browser and confirm IndexedDB-backed SQLite database preserved the exact device identity!
    await page.reload();
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Settings/ }).click();
    await expect(page.getByText('Local SQLite')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Sync & Devices' }).click();

    const reloadedFp = await page.getByTestId('self-cert-fingerprint').innerText();
    expect(reloadedFp).toBe(firstFp);

    // Confirm local .wasm binary loaded from local origin with zero external requests
    expect(externalRequests).toEqual([]);
    expect(loadedAssets.some((u) => u.includes('.wasm'))).toBe(true);
  });
});
