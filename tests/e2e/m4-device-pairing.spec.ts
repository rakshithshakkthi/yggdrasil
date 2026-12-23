import { expect, test } from '@playwright/test';

const SAMPLE_PEER_FP = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
const SAMPLE_ONE_TIME_TOKEN = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

test.describe('Milestone M4: Device Identity, Offline QR Pairing, Manual IP Fallback & Revocation', () => {
  test('generates offline QR code, blocks public IPs, pairs peer via manual LAN IP, persists, and revokes with honest disclosure', async ({
    page
  }) => {
    const externalRequests: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (
        !url.startsWith('http://127.0.0.1') &&
        !url.startsWith('http://localhost') &&
        !url.startsWith('data:') &&
        !url.startsWith('blob:')
      ) {
        externalRequests.push(url);
      }
    });

    await page.setViewportSize({ width: 1280, height: 832 });
    await page.goto('/');

    // Navigate to Settings -> Sync & Devices via desktop sidebar
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sync & Devices' }).click();

    // Verify local self identity and 1 / 2 authorised state
    await expect(page.getByText('Device Identity, Pairing & Revocation')).toBeVisible();
    await expect(page.getByText('1 / 2 Authorised')).toBeVisible();
    await expect(page.getByTestId('self-cert-fingerprint')).toBeVisible();
    await expect(page.getByTestId('desktop-sidebar')).toContainText('No peer paired');

    // 1. Open Pairing QR modal & verify public IP rejection + offline QR generation
    await page.getByRole('button', { name: 'Show Pairing QR' }).click();
    await page.getByLabel('Local LAN IP Address').fill('8.8.8.8');
    await page.getByRole('button', { name: 'Generate One-Time QR' }).click();
    await expect(page.getByRole('alert')).toContainText('Public IP addresses are blocked');

    await page.getByLabel('Local LAN IP Address').fill('192.168.1.10');
    await page.getByRole('button', { name: 'Generate One-Time QR' }).click();

    const qrImg = page.getByTestId('pairing-qr-image');
    await expect(qrImg).toBeVisible();
    const qrSrc = await qrImg.getAttribute('src');
    expect(qrSrc).toMatch(/^data:image\/png;base64,/);
    await expect(page.getByText(/Expires in 0[45]:/)).toBeVisible();
    await expect(page.getByLabel('Pairing URI (Copyable)')).toHaveValue(
      /^yggdrasil:\/\/pair\?v=1&ip=192\.168\.1\.10&port=48443/
    );

    await page.getByRole('button', { name: 'Close Window' }).click();

    // 2. Pair via Manual LAN IP fallback: reject public IP first, then accept private LAN peer
    await page.getByRole('button', { name: 'Pair with Device' }).click();
    await page.getByRole('button', { name: 'Manual LAN IP' }).click();

    await page.getByLabel('Peer Device Name').fill('Pixel 9 Pro');
    await page.getByLabel('Private LAN IP Address').fill('8.8.8.8');
    await page.getByLabel('Peer Certificate SHA-256 Fingerprint (64 hex)').fill(SAMPLE_PEER_FP);
    await page.getByLabel('One-Time Pairing Token (64 hex)').fill(SAMPLE_ONE_TIME_TOKEN);

    // Live 6-character Short Authentication Code (XXX-XXX) is derived deterministically
    await expect(page.getByTestId('pairing-sas-code')).toHaveText(/^[0-9A-Z]{3}-[0-9A-Z]{3}$/);

    await page.getByRole('button', { name: 'Verify & Authorise Device' }).click();
    await expect(page.getByRole('alert')).toContainText('Public internet addresses are rejected');

    // Fix IP to private RFC1918 LAN address and authorise
    await page.getByLabel('Private LAN IP Address').fill('192.168.1.42');
    await page.getByRole('button', { name: 'Verify & Authorise Device' }).click();

    // Verify 2 / 2 Authorised state, peer card, and live sidebar update
    await expect(page.getByText('2 / 2 Authorised')).toBeVisible();
    const peerCard = page.getByTestId('authorised-peer-card');
    await expect(peerCard).toBeVisible();
    await expect(peerCard).toContainText('Pixel 9 Pro');
    await expect(peerCard).toContainText('192.168.1.42:48443');
    await expect(peerCard).toContainText(
      'cannot reach or remotely erase a disconnected or lost device'
    );
    await expect(page.getByTestId('desktop-sidebar')).toContainText('Paired: Pixel 9 Pro');

    // Reload page and confirm persistence in SQLite
    await page.reload();
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sync & Devices' }).click();
    await expect(page.getByText('2 / 2 Authorised')).toBeVisible();
    await expect(page.getByTestId('authorised-peer-card')).toContainText('Pixel 9 Pro');
    await expect(page.getByTestId('desktop-sidebar')).toContainText('Paired: Pixel 9 Pro');

    // 3. Revoke peer using HoldToConfirmButton (1300ms continuous press)
    const revokeBtn = page.getByRole('button', { name: 'Hold to Revoke Device' });
    await revokeBtn.scrollIntoViewIfNeeded();
    await expect(revokeBtn).toBeVisible();
    await revokeBtn.click({ delay: 1450 });

    await expect(page.getByText('1 / 2 Authorised')).toBeVisible();
    await expect(page.getByText('Revoked Devices (1)')).toBeVisible();
    await expect(page.getByTestId('desktop-sidebar')).toContainText('No peer paired');

    // Persist revocation across reload
    await page.reload();
    await page.getByTestId('desktop-sidebar').getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sync & Devices' }).click();
    await expect(page.getByText('1 / 2 Authorised')).toBeVisible();
    await expect(page.getByText('Revoked Devices (1)')).toBeVisible();

    // Confirm zero external requests throughout the entire pairing flow
    expect(externalRequests).toEqual([]);
  });

  test('renders pairing and device management cleanly at 390px mobile width without horizontal overflow', async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');

    // Navigate via mobile bottom nav -> Settings -> Sync & Devices
    await page.getByTestId('mobile-bottom-nav').getByRole('button', { name: 'Settings' }).click();
    await page.getByRole('button', { name: 'Sync & Devices' }).click();

    await expect(page.getByText('Device Identity, Pairing & Revocation')).toBeVisible();
    const overflowPx = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflowPx).toBeLessThanOrEqual(1);
  });
});
