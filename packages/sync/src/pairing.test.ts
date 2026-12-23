import { describe, expect, it } from 'vitest';
import { createUuidV7 } from '@yggdrasil/shared';
import {
  computePairingHmacProof,
  deriveShortAuthenticationCode,
  encodePairingQrUri,
  generateOneTimePairingTokenHex,
  isPrivateLanHost,
  PairingWindowController,
  parsePairingQrUri
} from './index.js';

describe('@yggdrasil/sync pairing & LAN security primitives', () => {
  it('accepts RFC1918 and link-local LAN addresses while blocking public WAN hosts', () => {
    expect(isPrivateLanHost('192.168.1.42')).toBe(true);
    expect(isPrivateLanHost('10.0.4.19')).toBe(true);
    expect(isPrivateLanHost('172.16.0.1')).toBe(true);
    expect(isPrivateLanHost('172.31.255.254')).toBe(true);
    expect(isPrivateLanHost('fe80::1a2b:3c4d')).toBe(true);
    expect(isPrivateLanHost('macbook-air.local')).toBe(true);

    // Public internet & out-of-range 172.x addresses MUST be rejected
    expect(isPrivateLanHost('172.32.0.1')).toBe(false);
    expect(isPrivateLanHost('8.8.8.8')).toBe(false);
    expect(isPrivateLanHost('1.1.1.1')).toBe(false);
    expect(isPrivateLanHost('relay.example.com')).toBe(false);
    expect(isPrivateLanHost('127.0.0.1', { allowLoopback: false })).toBe(false);
    expect(isPrivateLanHost('127.0.0.1', { allowLoopback: true })).toBe(true);
  });

  it('round-trips valid pairing QR URIs and rejects expired tokens or public IPs', () => {
    const fp = 'a'.repeat(64);
    const tok = generateOneTimePairingTokenHex();
    const uri = encodePairingQrUri({
      version: 1,
      host: '192.168.1.15',
      port: 49443,
      initiatorDeviceId: createUuidV7(),
      initiatorDeviceName: 'MacBook Air M2',
      initiatorPlatform: 'macos',
      initiatorFingerprintSha256: fp,
      tokenHex: tok,
      expiresAtEpochSec: 2_000_000_300
    });

    const parsed = parsePairingQrUri(uri, { nowEpochSec: 2_000_000_100 });
    expect(parsed.ok).toBe(true);

    const expired = parsePairingQrUri(uri, { nowEpochSec: 2_000_000_301 });
    expect(expired.ok).toBe(false);
    if (!expired.ok) {
      expect(expired.error.diagnosticCode).toBe('PAIR_TOKEN_EXPIRED');
    }

    const publicUri = uri.replace('192.168.1.15', '34.120.10.5');
    const publicParsed = parsePairingQrUri(publicUri, { nowEpochSec: 2_000_000_100 });
    expect(publicParsed.ok).toBe(false);
    if (!publicParsed.ok) {
      expect(publicParsed.error.diagnosticCode).toBe('PAIR_PUBLIC_IP_REJECTED');
    }
  });

  it('enforces single-use consumption and 3-attempt brute-force lockout on PairingWindowController', async () => {
    const controller = new PairingWindowController();
    const initiatorFp = '1'.repeat(64);
    const joinerFp = '2'.repeat(64);

    const offer = controller.openWindow({
      host: '192.168.1.10',
      port: 49152,
      initiatorDeviceId: createUuidV7(),
      initiatorDeviceName: 'MacBook Air M2',
      initiatorPlatform: 'macos',
      initiatorFingerprintSha256: initiatorFp,
      nowEpochSec: 1_000_000
    });

    // Two bad attempts fail without locking yet; 3rd bad attempt locks and invalidates the token!
    const bad1 = await controller.verifyAndConsumeJoinRequest({
      joinerFingerprintSha256: joinerFp,
      providedProofHex: 'f'.repeat(64),
      nowEpochSec: 1_000_010
    });
    expect(bad1.ok).toBe(false);

    await controller.verifyAndConsumeJoinRequest({
      joinerFingerprintSha256: joinerFp,
      providedProofHex: 'e'.repeat(64),
      nowEpochSec: 1_000_011
    });

    const bad3 = await controller.verifyAndConsumeJoinRequest({
      joinerFingerprintSha256: joinerFp,
      providedProofHex: 'd'.repeat(64),
      nowEpochSec: 1_000_012
    });
    expect(bad3.ok).toBe(false);
    if (!bad3.ok) {
      expect(bad3.error.diagnosticCode).toBe('PAIR_BRUTEFORCE_LOCKED');
    }

    // Even a valid proof now fails because the compromised window was destroyed!
    const lateProof = await computePairingHmacProof(offer.tokenHex, initiatorFp, joinerFp);
    const afterLock = await controller.verifyAndConsumeJoinRequest({
      joinerFingerprintSha256: joinerFp,
      providedProofHex: lateProof,
      nowEpochSec: 1_000_013
    });
    expect(afterLock.ok).toBe(false);

    // Symmetry check on Short Authentication Code
    const sasA = await deriveShortAuthenticationCode(initiatorFp, joinerFp, offer.tokenHex);
    const sasB = await deriveShortAuthenticationCode(joinerFp, initiatorFp, offer.tokenHex);
    expect(sasA).toBe(sasB);
    expect(sasA).toMatch(/^[0-9A-Z]{3}-[0-9A-Z]{3}$/);
  });
});
