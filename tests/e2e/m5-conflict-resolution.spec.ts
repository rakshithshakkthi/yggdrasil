import { expect, test } from '@playwright/test';

test.describe('Milestone M5: Synchronisation Engine & Conflict Resolution UI', () => {
  test('tracks pending local operations from real mutations and runs safe 90-day tombstone check without horizontal overflow', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 832 });
    await page.goto('/');

    // Create a real task so sync_changes records a pending local operation
    await page.getByRole('button', { name: 'Tasks' }).first().click();
    await page.getByRole('button', { name: 'New Task' }).click();
    await page.getByLabel('Title').fill('Verify M5 Operation Log');
    await page.getByRole('button', { name: 'Save Task' }).click();
    await expect(page.getByText('Verify M5 Operation Log')).toBeVisible();

    // Navigate to Settings -> Sync & Devices -> Synchronisation Engine & Conflict Resolution panel
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sync & Devices' }).click();
    await expect(page.getByText('Synchronisation Engine & Conflict Resolution')).toBeVisible();
    await expect(page.getByText('0 Open Conflicts')).toBeVisible();
    await expect(page.getByText(/[1-9]\d* Pending Ops/)).toBeVisible();

    // Run 90-day tombstone check while unpaired -> honest retention disclosure
    await page.getByRole('button', { name: 'Run 90-Day Tombstone Check' }).click();
    await expect(page.getByRole('status')).toContainText(
      'No paired peer device yet; tombstones retained'
    );

    // Check responsive 390px mobile layout has zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflowPx).toBeLessThanOrEqual(1);
  });
});
