import { expect, test } from '@playwright/test';

test.describe('Milestone M7: Encrypted Backup (.yggbak), Verification & Verified Restore UI', () => {
  test('validates passphrase, creates & downloads encrypted .yggbak, verifies archive, and restores with Hold-to-Confirm', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 832 });
    await page.goto('/');

    // 1. Create a real task so the backup has verifiable user data
    await page.getByRole('button', { name: 'Quick Add Task' }).click();
    await page.getByLabel('Task Title').fill('Vault Backup Verification Task');
    await page.getByRole('button', { name: 'Save Quick Task' }).click();
    await expect(page.getByText('Vault Backup Verification Task')).toBeVisible();

    // 2. Open Settings -> Backups panel
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: /Settings/ }).click();
    await page.getByRole('button', { name: 'Backups' }).click();
    await expect(page.getByText('Encrypted Backups (.yggbak) & Verified Restore')).toBeVisible();

    // Short passphrase rejected cleanly
    await page.getByLabel(/Encryption Passphrase/).fill('too-short');
    await page.getByLabel('Confirm Passphrase').fill('too-short');
    await page.getByRole('button', { name: 'Create & Download .yggbak' }).click();
    await expect(page.getByRole('alert')).toContainText('at least 12 characters');

    // Create valid encrypted backup and capture downloaded .yggbak file
    const passphrase = 'yggdrasil-secure-passphrase-2026';
    await page.getByLabel(/Encryption Passphrase/).fill(passphrase);
    await page.getByLabel('Confirm Passphrase').fill(passphrase);

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Create & Download .yggbak' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/^Yggdrasil-.*\.yggbak$/);
    const savedPath = await download.path();
    expect(savedPath).not.toBeNull();

    await expect(page.getByTestId('backup-status-banner')).toContainText('self-verified');
    await expect(page.getByTestId('backup-history-list')).toContainText(
      download.suggestedFilename()
    );

    // 3. Upload the downloaded .yggbak file into Verify & Restore, reject wrong passphrase, then verify & restore
    await page.getByLabel('Select .yggbak File').setInputFiles(savedPath!);
    await page.getByLabel('Archive Passphrase').fill('wrong-passphrase-123456');
    await page.getByRole('button', { name: 'Verify Backup File' }).click();
    await expect(page.getByRole('alert')).toContainText('Backup decryption failed');

    await page.getByLabel('Archive Passphrase').fill(passphrase);
    await page.getByRole('button', { name: 'Verify Backup File' }).click();
    await expect(page.getByTestId('verified-backup-preview')).toBeVisible();
    await expect(page.getByTestId('verified-backup-preview')).toContainText('Integrity Verified');

    // Hold-to-Confirm restore
    const restoreHoldBtn = page.getByRole('button', { name: 'Hold to Restore Verified Backup' });
    await restoreHoldBtn.scrollIntoViewIfNeeded();
    await restoreHoldBtn.click({ delay: 1450 });

    await expect(page.getByTestId('restore-outcome-summary')).toContainText(
      'Verified Restore Completed'
    );
  });
});
