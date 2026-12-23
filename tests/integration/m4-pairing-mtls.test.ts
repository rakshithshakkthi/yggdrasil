import { afterEach, describe, expect, it } from 'vitest';
import { initializeDatabaseRuntime } from '@yggdrasil/database';
import { NodeSqliteDatabaseAdapter } from '@yggdrasil/database/node';
import { encodePairingQrUri, parsePairingQrUri, type DiscoveredLanPeer } from '@yggdrasil/sync';
import { NodeMtlsSyncTransport } from '@yggdrasil/sync/node';

interface TestDeviceBundle {
  readonly adapter: NodeSqliteDatabaseAdapter;
  readonly transport: NodeMtlsSyncTransport;
}

const activeBundles: TestDeviceBundle[] = [];

async function spawnDeviceNode(
  platform: 'macos' | 'android',
  name: string,
  lanDir?: Map<string, DiscoveredLanPeer>
) {
  const adapter = new NodeSqliteDatabaseAdapter(':memory:');
  const rtRes = await initializeDatabaseRuntime(adapter, platform, name);
  if (!rtRes.ok) {
    throw new Error(`Failed to init test runtime: ${rtRes.error.userMessage}`);
  }
  const transport = new NodeMtlsSyncTransport({
    runtime: rtRes.value,
    allowLoopback: true,
    ...(lanDir ? { lanDiscoveryDirectory: lanDir } : {})
  });
  activeBundles.push({ adapter, transport });
  return { runtime: rtRes.value, transport };
}

afterEach(async () => {
  while (activeBundles.length > 0) {
    const b = activeBundles.pop();
    if (b) {
      await b.transport.close();
      await b.adapter.close();
    }
  }
});

describe('Milestone M4 — Two-Device Pairing, TLS 1.3 mTLS Pinning & Revocation', () => {
  it('completes QR pairing over TLS 1.3 mTLS, verifies encrypted bidirectional ping, blocks a 3rd device, and enforces revocation', async () => {
    const sharedLan = new Map<string, DiscoveredLanPeer>();
    const mac = await spawnDeviceNode('macos', 'MacBook Air M2', sharedLan);
    const android = await spawnDeviceNode('android', 'Pixel 9', sharedLan);
    const roguePhone = await spawnDeviceNode('android', 'Unknown Rogue Phone', sharedLan);

    await mac.transport.ensureCryptographicIdentity();
    await android.transport.ensureCryptographicIdentity();
    await roguePhone.transport.ensureCryptographicIdentity();

    // 1. Local mDNS discovery finds peer on same LAN
    const discoveredByMac = await mac.transport.discoverLanPeers();
    expect(discoveredByMac.ok).toBe(true);
    if (discoveredByMac.ok) {
      expect(discoveredByMac.value.some((p) => p.deviceName === 'Pixel 9')).toBe(true);
    }

    // 2. Unpaired ping attempt BEFORE pairing MUST be rejected (401 UNAUTHORIZED)
    const macEndpoint = mac.transport.getBoundEndpoint()!;
    const macSelf = await mac.runtime.devices.getSelfDevice();
    expect(macSelf.ok).toBe(true);
    if (!macSelf.ok) return;

    const prematurePing = await android.transport.verifySecurePeerConnection({
      host: macEndpoint.host,
      port: macEndpoint.port,
      expectedPeerFingerprintSha256: macSelf.value.certFingerprintSha256
    });
    expect(prematurePing.ok).toBe(false);
    if (!prematurePing.ok) {
      expect(prematurePing.error.code).toBe('AUTHENTICATION_FAILURE');
    }

    // 3. MacBook opens 300s QR pairing window -> Android scans & completes pairing over TLS 1.3 mTLS
    const offerRes = await mac.transport.openPairingWindow(300);
    expect(offerRes.ok).toBe(true);
    if (!offerRes.ok) return;

    const qrUri = encodePairingQrUri(offerRes.value);
    const scannedOffer = parsePairingQrUri(qrUri, { allowLoopback: true });
    expect(scannedOffer.ok).toBe(true);
    if (!scannedOffer.ok) return;

    // MITM server certificate pin mismatch test: wrong expected fingerprint MUST abort immediately
    const mitmAttempt = await android.transport.pairWithOffer({
      ...scannedOffer.value,
      initiatorFingerprintSha256: 'b'.repeat(64)
    });
    expect(mitmAttempt.ok).toBe(false);
    if (!mitmAttempt.ok) {
      expect(mitmAttempt.error.diagnosticCode).toBe('SERVER_CERT_PIN_MISMATCH');
    }

    // Genuine pairing succeeds
    const pairRes = await android.transport.pairWithOffer(scannedOffer.value);
    expect(pairRes.ok).toBe(true);
    if (!pairRes.ok) return;
    expect(pairRes.value.initiatorDeviceName).toBe('MacBook Air M2');

    // Replaying the exact same single-use offer MUST fail because the token was consumed!
    const replayAttempt = await roguePhone.transport.pairWithOffer(scannedOffer.value);
    expect(replayAttempt.ok).toBe(false);

    // 4. Both devices verify mutual TLS 1.3 encrypted connection
    const androidEndpoint = android.transport.getBoundEndpoint()!;
    const androidSelf = await android.runtime.devices.getSelfDevice();
    expect(androidSelf.ok).toBe(true);
    if (!androidSelf.ok) return;

    const pingMacFromAndroid = await android.transport.verifySecurePeerConnection({
      host: macEndpoint.host,
      port: macEndpoint.port,
      expectedPeerFingerprintSha256: macSelf.value.certFingerprintSha256
    });
    expect(pingMacFromAndroid.ok).toBe(true);
    if (pingMacFromAndroid.ok) {
      expect(pingMacFromAndroid.value.tlsProtocol).toBe('TLSv1.3');
    }

    const pingAndroidFromMac = await mac.transport.verifySecurePeerConnection({
      host: androidEndpoint.host,
      port: androidEndpoint.port,
      expectedPeerFingerprintSha256: androidSelf.value.certFingerprintSha256
    });
    expect(pingAndroidFromMac.ok).toBe(true);

    // 5. Opening a pairing window for a 3rd device while already paired is blocked (max 2 authorised devices!)
    const thirdDeviceWindow = await mac.transport.openPairingWindow();
    expect(thirdDeviceWindow.ok).toBe(false);
    if (!thirdDeviceWindow.ok) {
      expect(thirdDeviceWindow.error.diagnosticCode).toBe('MAX_TWO_DEVICES_EXCEEDED');
    }

    // 6. MacBook revokes Android -> reconnecting Android immediately receives DEVICE_REVOKED
    const revokeRes = await mac.runtime.devices.revokePeerDevice(android.runtime.identity.deviceId);
    expect(revokeRes.ok).toBe(true);

    const postRevokePing = await android.transport.verifySecurePeerConnection({
      host: macEndpoint.host,
      port: macEndpoint.port,
      expectedPeerFingerprintSha256: macSelf.value.certFingerprintSha256
    });
    expect(postRevokePing.ok).toBe(false);
    if (!postRevokePing.ok) {
      expect(postRevokePing.error.code).toBe('DEVICE_REVOKED');
    }

    // 7. After revoking old phone, MacBook CAN open a fresh pairing window for a replacement phone
    const replacementWindow = await mac.transport.openPairingWindow();
    expect(replacementWindow.ok).toBe(true);
  });
});
