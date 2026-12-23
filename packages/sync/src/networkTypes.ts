import type { AppError, Result } from '@yggdrasil/shared';
import type { DevicePlatform } from '@yggdrasil/validation';
import type { PairingSessionOffer } from './pairing.js';

export interface CryptographicIdentitySummary {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly certPem: string;
  readonly certFingerprintSha256: string;
}

export interface DiscoveredLanPeer {
  readonly deviceIdHint: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly host: string;
  readonly port: number;
  readonly discoveredVia: 'mdns' | 'manual_ip';
}

export interface PairingCompletionResponse {
  readonly initiatorDeviceId: string;
  readonly initiatorDeviceName: string;
  readonly initiatorPlatform: DevicePlatform;
  readonly initiatorCertPem: string;
  readonly initiatorFingerprintSha256: string;
  readonly shortAuthCode: string;
}

export interface VerifiedPeerPingResult {
  readonly peerDeviceId: string;
  readonly peerFingerprintSha256: string;
  readonly roundTripMs: number;
  readonly tlsProtocol: string;
}

/**
 * Platform-agnostic encrypted local-network transport contract implemented by:
 * - NodeMtlsSyncTransport (Node TLS 1.3 mTLS for automated multi-device integration suites)
 * - TauriSyncNetAdapter (macOS Rust keyring + mdns-sd + tokio-rustls TLS 1.3 mTLS)
 * - CapacitorSyncNetAdapter (Android Kotlin AndroidKeyStore + NsdManager + SSLContext TLS 1.3 mTLS)
 */
export interface SyncNetworkAdapter {
  ensureCryptographicIdentity(): Promise<Result<CryptographicIdentitySummary, AppError>>;
  getBoundEndpoint(): { readonly host: string; readonly port: number } | null;
  openPairingWindow(ttlSeconds?: number): Promise<Result<PairingSessionOffer, AppError>>;
  closePairingWindow(): Promise<void>;
  pairWithOffer(offer: PairingSessionOffer): Promise<Result<PairingCompletionResponse, AppError>>;
  verifySecurePeerConnection(params: {
    readonly host: string;
    readonly port: number;
    readonly expectedPeerFingerprintSha256: string;
  }): Promise<Result<VerifiedPeerPingResult, AppError>>;
  discoverLanPeers(timeoutMs?: number): Promise<Result<readonly DiscoveredLanPeer[], AppError>>;
  close(): Promise<void>;
}
