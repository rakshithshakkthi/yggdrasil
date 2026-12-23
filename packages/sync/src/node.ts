import crypto from 'node:crypto';
import https from 'node:https';
import type { AddressInfo } from 'node:net';
import type { TLSSocket } from 'node:tls';
import type {
  AuthorisedDeviceRecord,
  IncomingSyncOperation,
  SyncSeqVector,
  YggdrasilDatabaseRuntime
} from '@yggdrasil/database';
import {
  createAppError,
  err,
  ok,
  systemLogger,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type { DevicePlatform } from '@yggdrasil/validation';
import type {
  CryptographicIdentitySummary,
  DiscoveredLanPeer,
  PairingCompletionResponse,
  SyncNetworkAdapter,
  VerifiedPeerPingResult
} from './networkTypes.js';
import {
  computePairingHmacProof,
  constantTimeEqualHex,
  deriveShortAuthenticationCode,
  isPrivateLanHost,
  PAIRING_TTL_SECONDS,
  PairingWindowController,
  type PairingSessionOffer
} from './pairing.js';
import {
  executeTwoWaySyncSession,
  type SyncAckRequest,
  type SyncAckResponse,
  type SyncHelloRequest,
  type SyncHelloResponse,
  type SyncPeerRpcClient,
  type SyncPullRequest,
  type SyncPullResponse,
  type SyncPushRequest,
  type SyncPushResponse,
  type TwoWaySyncOptions,
  type TwoWaySyncSummary
} from './syncEngine.js';

// ============================================================================
// RFC 5280 ASN.1 DER Self-Signed ECDSA P-256 (secp256r1) X.509 v3 Generator
// ============================================================================

function derEncodeLength(len: number): Buffer {
  if (len < 0x80) {
    return Buffer.from([len]);
  }
  const bytes: number[] = [];
  let remaining = len;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTlv(tag: number, content: Buffer): Buffer {
  return Buffer.concat([Buffer.from([tag]), derEncodeLength(content.length), content]);
}

function derSequence(items: readonly Buffer[]): Buffer {
  return derTlv(0x30, Buffer.concat(items));
}

function derSet(items: readonly Buffer[]): Buffer {
  return derTlv(0x31, Buffer.concat(items));
}

function derInteger(positiveBigEndianBytes: Buffer): Buffer {
  const first = positiveBigEndianBytes[0] ?? 0;
  const padded =
    (first & 0x80) !== 0
      ? Buffer.concat([Buffer.from([0x00]), positiveBigEndianBytes])
      : positiveBigEndianBytes;
  return derTlv(0x02, padded);
}

function derBitString(rawBytes: Buffer): Buffer {
  // Leading 0x00 indicates zero unused bits in final octet
  return derTlv(0x03, Buffer.concat([Buffer.from([0x00]), rawBytes]));
}

function derUtf8String(text: string): Buffer {
  return derTlv(0x0c, Buffer.from(text, 'utf8'));
}

function derGeneralizedTime(date: Date): Buffer {
  const y = date.getUTCFullYear().toString().padStart(4, '0');
  const m = (date.getUTCMonth() + 1).toString().padStart(2, '0');
  const d = date.getUTCDate().toString().padStart(2, '0');
  const hh = date.getUTCHours().toString().padStart(2, '0');
  const mm = date.getUTCMinutes().toString().padStart(2, '0');
  const ss = date.getUTCSeconds().toString().padStart(2, '0');
  return derTlv(0x18, Buffer.from(`${y}${m}${d}${hh}${mm}${ss}Z`, 'ascii'));
}

// OID 1.2.840.10045.4.3.2 (ecdsa-with-SHA256)
const OID_ECDSA_WITH_SHA256 = Buffer.from([
  0x06, 0x08, 0x2a, 0x86, 0x48, 0xce, 0x3d, 0x04, 0x03, 0x02
]);
// OID 2.5.4.3 (commonName)
const OID_COMMON_NAME = Buffer.from([0x06, 0x03, 0x55, 0x04, 0x03]);

function buildCommonNameDistinguishedName(cn: string): Buffer {
  const attrTypeAndVal = derSequence([OID_COMMON_NAME, derUtf8String(cn)]);
  return derSequence([derSet([attrTypeAndVal])]);
}

export interface GeneratedDeviceKeyMaterial {
  readonly privateKeyPem: string;
  readonly certPem: string;
  readonly certFingerprintSha256: string;
}

export function generateEcdsaP256DeviceCertificate(deviceId: string): GeneratedDeviceKeyMaterial {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1'
  });

  const spkiDer = publicKey.export({ type: 'spki', format: 'der' });
  const serialBytes = crypto.randomBytes(16);
  serialBytes[0] = (serialBytes[0] ?? 1) & 0x7f || 0x01;

  const now = new Date();
  const notBefore = new Date(now.getTime() - 60 * 60 * 1000);
  const notAfter = new Date(now.getTime() + 10 * 365 * 24 * 60 * 60 * 1000);

  const versionExplicitV3 = derTlv(0xa0, derInteger(Buffer.from([0x02])));
  const sigAlgSeq = derSequence([OID_ECDSA_WITH_SHA256]);
  const dn = buildCommonNameDistinguishedName(`yggdrasil-device:${deviceId}`);
  const validity = derSequence([derGeneralizedTime(notBefore), derGeneralizedTime(notAfter)]);

  const tbsCertificate = derSequence([
    versionExplicitV3,
    derInteger(serialBytes),
    sigAlgSeq,
    dn,
    validity,
    dn,
    spkiDer
  ]);

  const signatureDer = crypto.sign('sha256', tbsCertificate, privateKey);
  const fullCertDer = derSequence([tbsCertificate, sigAlgSeq, derBitString(signatureDer)]);

  const base64Body = fullCertDer.toString('base64').match(/.{1,64}/g)?.join('\n') ?? '';
  const certPem = `-----BEGIN CERTIFICATE-----\n${base64Body}\n-----END CERTIFICATE-----\n`;
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const certFingerprintSha256 = sha256HexOfDer(fullCertDer);

  // Sanity-parse through OpenSSL X509Certificate to guarantee strict RFC compliance
  const parsed = new crypto.X509Certificate(certPem);
  if (!parsed.subject.includes(deviceId)) {
    throw new Error('Generated X.509 certificate subject sanity check failed');
  }

  return {
    privateKeyPem,
    certPem,
    certFingerprintSha256
  };
}

export function sha256HexOfDer(derBytes: Uint8Array): string {
  return crypto.createHash('sha256').update(derBytes).digest('hex').toLowerCase();
}

export function sha256HexOfPemCert(certPem: string): string {
  const x509 = new crypto.X509Certificate(certPem);
  return sha256HexOfDer(x509.raw);
}

// ============================================================================
// Node TLS 1.3 Mutual TLS (mTLS) Local Sync & Pairing Transport
// ============================================================================

const MAX_REQUEST_BYTES = 2 * 1024 * 1024; // 2 MiB hard cap

function readJsonBody(req: import('node:http').IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > MAX_REQUEST_BYTES) {
        reject(new Error('PAYLOAD_TOO_LARGE'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed: unknown = raw ? JSON.parse(raw) : {};
        if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
          resolve(parsed as Record<string, unknown>);
        } else {
          reject(new Error('INVALID_JSON_OBJECT'));
        }
      } catch (e) {
        reject(e instanceof Error ? e : new Error('JSON_PARSE_ERR'));
      }
    });
    req.on('error', reject);
  });
}

function writeJson(
  res: import('node:http').ServerResponse,
  statusCode: number,
  body: Record<string, unknown>
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  });
  res.end(payload);
}

export interface NodeMtlsSyncTransportOptions {
  readonly runtime: YggdrasilDatabaseRuntime;
  readonly listenHost?: string;
  readonly listenPort?: number;
  readonly allowLoopback?: boolean;
  readonly keyMaterial?: GeneratedDeviceKeyMaterial;
  readonly lanDiscoveryDirectory?: Map<string, DiscoveredLanPeer>;
}

export class NodeMtlsSyncTransport implements SyncNetworkAdapter {
  private readonly runtime: YggdrasilDatabaseRuntime;
  private readonly allowLoopback: boolean;
  private readonly listenHost: string;
  private readonly requestedPort: number;
  private readonly keyMaterial: GeneratedDeviceKeyMaterial;
  private readonly pairingWindow = new PairingWindowController();
  private readonly discoveryDir: Map<string, DiscoveredLanPeer> | undefined;

  private server: https.Server | null = null;
  private boundEndpoint: { readonly host: string; readonly port: number } | null = null;
  private identitySummary: CryptographicIdentitySummary | null = null;

  public constructor(options: NodeMtlsSyncTransportOptions) {
    this.runtime = options.runtime;
    this.allowLoopback = options.allowLoopback ?? false;
    this.listenHost = options.listenHost ?? (this.allowLoopback ? '127.0.0.1' : '0.0.0.0');
    this.requestedPort = options.listenPort ?? 0;
    this.keyMaterial =
      options.keyMaterial ??
      generateEcdsaP256DeviceCertificate(options.runtime.identity.deviceId);
    this.discoveryDir = options.lanDiscoveryDirectory;
  }

  public async ensureCryptographicIdentity(): Promise<
    Result<CryptographicIdentitySummary, AppError>
  > {
    if (this.identitySummary) {
      return ok(this.identitySummary);
    }

    const bindRes = await this.runtime.devices.bindLocalCertificateIdentity(
      this.keyMaterial.certPem,
      this.keyMaterial.certFingerprintSha256
    );
    if (!bindRes.ok) {
      return err(bindRes.error);
    }

    this.identitySummary = {
      deviceId: this.runtime.identity.deviceId,
      deviceName: this.runtime.identity.deviceName,
      platform: this.runtime.identity.platform,
      certPem: this.keyMaterial.certPem,
      certFingerprintSha256: this.keyMaterial.certFingerprintSha256
    };

    const startRes = await this.ensureServerListening();
    if (!startRes.ok) {
      return err(startRes.error);
    }

    return ok(this.identitySummary);
  }

  public getBoundEndpoint(): { readonly host: string; readonly port: number } | null {
    return this.boundEndpoint;
  }

  private async ensureServerListening(): Promise<Result<void, AppError>> {
    if (this.server && this.boundEndpoint) {
      return ok(undefined);
    }

    const srv = https.createServer(
      {
        key: this.keyMaterial.privateKeyPem,
        cert: this.keyMaterial.certPem,
        minVersion: 'TLSv1.3',
        maxVersion: 'TLSv1.3',
        requestCert: true,
        // Self-signed peer certificates are verified explicitly via SHA-256 DER pinning below
        rejectUnauthorized: false
      },
      (req, res) => {
        void this.handleIncomingRequest(req, res);
      }
    );

    srv.on('secureConnection', (tlsSocket: TLSSocket) => {
      const remoteAddr = tlsSocket.remoteAddress ?? '';
      if (!isPrivateLanHost(remoteAddr, { allowLoopback: this.allowLoopback })) {
        systemLogger.warn('sync_net', 'blocked_non_lan_incoming_socket');
        tlsSocket.destroy();
      }
    });

    try {
      await new Promise<void>((resolve, reject) => {
        srv.once('error', reject);
        srv.listen(this.requestedPort, this.listenHost, () => {
          srv.off('error', reject);
          resolve();
        });
      });
    } catch {
      return err(
        createAppError(
          'NETWORK_TIMEOUT',
          'Failed to bind local encrypted sync listener.',
          'MTLS_BIND_FAILED'
        )
      );
    }

    const addr = srv.address() as AddressInfo;
    const advertisedHost =
      this.listenHost === '0.0.0.0' ? '127.0.0.1' : this.listenHost;
    this.server = srv;
    this.boundEndpoint = { host: advertisedHost, port: addr.port };

    if (this.discoveryDir) {
      this.discoveryDir.set(this.runtime.identity.deviceId, {
        deviceIdHint: this.runtime.identity.deviceId.slice(0, 12),
        deviceName: this.runtime.identity.deviceName,
        platform: this.runtime.identity.platform,
        host: advertisedHost,
        port: addr.port,
        discoveredVia: 'mdns'
      });
    }

    return ok(undefined);
  }

  private async handleIncomingRequest(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse
  ): Promise<void> {
    const tlsSocket = req.socket as TLSSocket;
    const remoteIp = tlsSocket.remoteAddress ?? '';
    if (!isPrivateLanHost(remoteIp, { allowLoopback: this.allowLoopback })) {
      tlsSocket.destroy();
      return;
    }

    const peerX509 = tlsSocket.getPeerX509Certificate();
    if (!peerX509) {
      writeJson(res, 401, {
        error: 'AUTHENTICATION_FAILURE',
        diagnosticCode: 'TLS_CLIENT_CERT_MISSING'
      });
      return;
    }

    const clientCertFp = sha256HexOfDer(peerX509.raw);

    if (req.method === 'POST' && req.url === '/pair/v1/complete') {
      await this.handlePairCompleteRequest(req, res, clientCertFp, remoteIp);
      return;
    }

    if (req.method === 'POST' && req.url === '/sync/v1/ping') {
      await this.handleAuthenticatedPing(req, res, clientCertFp, remoteIp);
      return;
    }

    if (req.method === 'POST' && req.url === '/sync/v1/hello') {
      await this.handleSyncHello(req, res, clientCertFp);
      return;
    }

    if (req.method === 'POST' && req.url === '/sync/v1/pull') {
      await this.handleSyncPull(req, res, clientCertFp);
      return;
    }

    if (req.method === 'POST' && req.url === '/sync/v1/push') {
      await this.handleSyncPush(req, res, clientCertFp);
      return;
    }

    if (req.method === 'POST' && req.url === '/sync/v1/ack') {
      await this.handleSyncAck(req, res, clientCertFp);
      return;
    }

    writeJson(res, 404, { error: 'NOT_FOUND' });
  }

  private async handlePairCompleteRequest(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    presentedClientFp: string,
    remoteIp: string
  ): Promise<void> {
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      writeJson(res, 400, {
        error: 'CORRUPTED_PAYLOAD',
        diagnosticCode: 'PAIR_BODY_INVALID'
      });
      return;
    }

    const joinerDeviceId = String(body['deviceId'] ?? '');
    const joinerDeviceName = String(body['deviceName'] ?? 'Paired Device');
    const joinerPlatform = String(body['platform'] ?? '') as DevicePlatform;
    const joinerCertPem = String(body['certPem'] ?? '');
    const joinerPort =
      typeof body['listeningPort'] === 'number' ? body['listeningPort'] : null;
    const hmacProofHex = String(body['hmacProofHex'] ?? '');

    if (
      !joinerDeviceId ||
      (joinerPlatform !== 'macos' && joinerPlatform !== 'android') ||
      !joinerCertPem
    ) {
      writeJson(res, 400, {
        error: 'VALIDATION_ERROR',
        diagnosticCode: 'PAIR_METADATA_INVALID'
      });
      return;
    }

    // Verify presented TLS client certificate matches declared PEM certificate
    let bodyCertFp: string;
    try {
      bodyCertFp = sha256HexOfPemCert(joinerCertPem);
    } catch {
      writeJson(res, 400, {
        error: 'CORRUPTED_PAYLOAD',
        diagnosticCode: 'PAIR_CERT_PEM_INVALID'
      });
      return;
    }

    if (!constantTimeEqualHex(presentedClientFp, bodyCertFp)) {
      writeJson(res, 401, {
        error: 'AUTHENTICATION_FAILURE',
        diagnosticCode: 'PAIR_CLIENT_CERT_MISMATCH'
      });
      return;
    }

    // Enforce max-2-devices BEFORE consuming valid pairing window
    const existingPeer = await this.runtime.devices.getActiveAuthorisedPeer();
    if (!existingPeer.ok) {
      writeJson(res, 500, { error: 'DATABASE_UNAVAILABLE' });
      return;
    }
    if (existingPeer.value && existingPeer.value.id !== joinerDeviceId) {
      writeJson(res, 403, {
        error: 'PAIRING_FAILURE',
        diagnosticCode: 'MAX_TWO_DEVICES_EXCEEDED'
      });
      return;
    }

    const verifiedOffer = await this.pairingWindow.verifyAndConsumeJoinRequest({
      joinerFingerprintSha256: presentedClientFp,
      providedProofHex: hmacProofHex
    });

    if (!verifiedOffer.ok) {
      const status = verifiedOffer.error.code === 'AUTHENTICATION_FAILURE' ? 401 : 403;
      writeJson(res, status, {
        error: verifiedOffer.error.code,
        diagnosticCode: verifiedOffer.error.diagnosticCode,
        message: verifiedOffer.error.userMessage
      });
      return;
    }

    const authRes = await this.runtime.devices.authorizePeerDevice({
      deviceId: joinerDeviceId,
      deviceName: joinerDeviceName,
      platform: joinerPlatform,
      certPem: joinerCertPem,
      certFingerprintSha256: presentedClientFp,
      lastKnownIp: remoteIp,
      lastKnownPort: joinerPort
    });

    if (!authRes.ok) {
      writeJson(res, 403, {
        error: authRes.error.code,
        diagnosticCode: authRes.error.diagnosticCode,
        message: authRes.error.userMessage
      });
      return;
    }

    const sas = await deriveShortAuthenticationCode(
      this.keyMaterial.certFingerprintSha256,
      presentedClientFp,
      verifiedOffer.value.tokenHex
    );

    writeJson(res, 200, {
      initiatorDeviceId: this.runtime.identity.deviceId,
      initiatorDeviceName: this.runtime.identity.deviceName,
      initiatorPlatform: this.runtime.identity.platform,
      initiatorCertPem: this.keyMaterial.certPem,
      initiatorFingerprintSha256: this.keyMaterial.certFingerprintSha256,
      shortAuthCode: sas
    });
  }

  private async handleAuthenticatedPing(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    presentedClientFp: string,
    remoteIp: string
  ): Promise<void> {
    const statusRes = await this.runtime.devices.checkPeerCertificateStatus(presentedClientFp);
    if (!statusRes.ok) {
      writeJson(res, 500, { error: 'DATABASE_UNAVAILABLE' });
      return;
    }

    if (statusRes.value.state === 'revoked') {
      writeJson(res, 403, {
        error: 'DEVICE_REVOKED',
        diagnosticCode: 'PEER_CERTIFICATE_REVOKED',
        message: 'This device has been revoked by the paired peer.'
      });
      return;
    }

    if (statusRes.value.state === 'unknown') {
      writeJson(res, 401, {
        error: 'AUTHENTICATION_FAILURE',
        diagnosticCode: 'PEER_CERTIFICATE_UNAUTHORISED',
        message: 'Unauthorised device certificate.'
      });
      return;
    }

    const body: Record<string, unknown> = await readJsonBody(req).catch(
      (): Record<string, unknown> => ({})
    );
    const peerPort =
      typeof body['listeningPort'] === 'number'
        ? body['listeningPort']
        : (statusRes.value.device.lastKnownPort ?? 0);

    if (peerPort >= 1024 && peerPort <= 65535) {
      await this.runtime.devices.recordPeerContact(
        statusRes.value.device.id,
        remoteIp,
        peerPort,
        false
      );
    }

    writeJson(res, 200, {
      peerDeviceId: this.runtime.identity.deviceId,
      peerFingerprintSha256: this.keyMaterial.certFingerprintSha256,
      tlsProtocol: (req.socket as TLSSocket).getProtocol() ?? 'TLSv1.3'
    });
  }

  private async authenticatePeerCertificate(
    presentedClientFp: string,
    res: import('node:http').ServerResponse
  ): Promise<AuthorisedDeviceRecord | null> {
    const statusRes = await this.runtime.devices.checkPeerCertificateStatus(presentedClientFp);
    if (!statusRes.ok) {
      writeJson(res, 500, { error: 'DATABASE_UNAVAILABLE' });
      return null;
    }
    if (statusRes.value.state === 'revoked') {
      writeJson(res, 403, {
        error: 'DEVICE_REVOKED',
        diagnosticCode: 'PEER_CERTIFICATE_REVOKED',
        message: 'This device has been revoked by the paired peer.'
      });
      return null;
    }
    if (statusRes.value.state === 'unknown') {
      writeJson(res, 401, {
        error: 'AUTHENTICATION_FAILURE',
        diagnosticCode: 'PEER_CERTIFICATE_UNAUTHORISED',
        message: 'Unauthorised device certificate.'
      });
      return null;
    }
    return statusRes.value.device;
  }

  private async handleSyncHello(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    presentedClientFp: string
  ): Promise<void> {
    const peer = await this.authenticatePeerCertificate(presentedClientFp, res);
    if (!peer) return;

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      writeJson(res, 400, { error: 'CORRUPTED_PAYLOAD', diagnosticCode: 'HELLO_BODY_INVALID' });
      return;
    }

    const incomingMax = (body['maxLocalSeqVector'] ?? {}) as SyncSeqVector;
    const idRes = await this.runtime.transactions.getLocalIdentity();
    if (!idRes.ok) {
      writeJson(res, 500, { error: 'DATABASE_UNAVAILABLE' });
      return;
    }

    // Only record the peer's progress on OUR own (or other non-peer) origins—never
    // treat the peer's own local seq count as something WE have already received.
    const selfId = idRes.value.deviceId;
    if (typeof incomingMax[selfId] === 'number' && incomingMax[selfId] >= 0) {
      await this.runtime.sync.upsertAckVector(peer.id, { [selfId]: incomingMax[selfId] });
    }

    const maxVecRes = await this.runtime.sync.getMaxSeqVector();
    const ackVecRes = await this.runtime.sync.getAckVectorForPeer(peer.id);
    if (!maxVecRes.ok || !ackVecRes.ok) {
      writeJson(res, 500, { error: 'DATABASE_UNAVAILABLE' });
      return;
    }

    writeJson(res, 200, {
      deviceId: idRes.value.deviceId,
      hlc: idRes.value.lastHlc,
      ackVector: ackVecRes.value,
      maxLocalSeqVector: maxVecRes.value
    });
  }

  private async handleSyncPull(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    presentedClientFp: string
  ): Promise<void> {
    const peer = await this.authenticatePeerCertificate(presentedClientFp, res);
    if (!peer) return;

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      writeJson(res, 400, { error: 'CORRUPTED_PAYLOAD', diagnosticCode: 'PULL_BODY_INVALID' });
      return;
    }

    const sinceVector = (body['sinceVector'] ?? {}) as SyncSeqVector;
    const limit = typeof body['limit'] === 'number' ? body['limit'] : 200;
    const pageRes = await this.runtime.sync.listOperationsSinceVector(sinceVector, limit);
    if (!pageRes.ok) {
      writeJson(res, 500, { error: 'DATABASE_UNAVAILABLE' });
      return;
    }

    writeJson(res, 200, {
      operations: pageRes.value.operations,
      hasMore: pageRes.value.hasMore
    });
  }

  private async handleSyncPush(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    presentedClientFp: string
  ): Promise<void> {
    const peer = await this.authenticatePeerCertificate(presentedClientFp, res);
    if (!peer) return;

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      writeJson(res, 400, { error: 'CORRUPTED_PAYLOAD', diagnosticCode: 'PUSH_BODY_INVALID' });
      return;
    }

    const operations = Array.isArray(body['operations'])
      ? (body['operations'] as IncomingSyncOperation[])
      : [];
    const applyRes = await this.runtime.sync.applyIncomingOperationsBatch(peer.id, operations);
    if (!applyRes.ok) {
      writeJson(res, 500, {
        error: applyRes.error.code,
        diagnosticCode: applyRes.error.diagnosticCode,
        message: applyRes.error.userMessage
      });
      return;
    }

    writeJson(res, 200, {
      appliedCount: applyRes.value.appliedCount,
      duplicateCount: applyRes.value.duplicateCount,
      conflictsCreated: applyRes.value.conflictsCreated,
      appliedThroughVector: applyRes.value.appliedThroughVector
    });
  }

  private async handleSyncAck(
    req: import('node:http').IncomingMessage,
    res: import('node:http').ServerResponse,
    presentedClientFp: string
  ): Promise<void> {
    const peer = await this.authenticatePeerCertificate(presentedClientFp, res);
    if (!peer) return;

    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req);
    } catch {
      writeJson(res, 400, { error: 'CORRUPTED_PAYLOAD', diagnosticCode: 'ACK_BODY_INVALID' });
      return;
    }

    const finalAckVector = (body['finalAckVector'] ?? {}) as SyncSeqVector;
    await this.runtime.sync.upsertAckVector(peer.id, finalAckVector);

    if (peer.lastKnownIp && peer.lastKnownPort) {
      await this.runtime.devices.recordPeerContact(peer.id, peer.lastKnownIp, peer.lastKnownPort, true);
    }

    const maxVecRes = await this.runtime.sync.getMaxSeqVector();
    writeJson(res, 200, {
      finalAckVector: maxVecRes.ok ? maxVecRes.value : {}
    });
  }

  public async openPairingWindow(
    ttlSeconds: number = PAIRING_TTL_SECONDS
  ): Promise<Result<PairingSessionOffer, AppError>> {
    const idRes = await this.ensureCryptographicIdentity();
    if (!idRes.ok) return err(idRes.error);

    const activePeer = await this.runtime.devices.getActiveAuthorisedPeer();
    if (!activePeer.ok) return err(activePeer.error);
    if (activePeer.value) {
      return err(
        createAppError(
          'PAIRING_FAILURE',
          'Another device is already paired. Revoke the existing device before starting a new pairing session.',
          'MAX_TWO_DEVICES_EXCEEDED'
        )
      );
    }

    if (!this.boundEndpoint) {
      return err(
        createAppError(
          'NETWORK_TIMEOUT',
          'Local sync listener is not active.',
          'PAIR_LISTENER_INACTIVE'
        )
      );
    }

    const offer = this.pairingWindow.openWindow({
      host: this.boundEndpoint.host,
      port: this.boundEndpoint.port,
      initiatorDeviceId: idRes.value.deviceId,
      initiatorDeviceName: idRes.value.deviceName,
      initiatorPlatform: idRes.value.platform,
      initiatorFingerprintSha256: idRes.value.certFingerprintSha256,
      ttlSeconds
    });

    return ok(offer);
  }

  public async closePairingWindow(): Promise<void> {
    this.pairingWindow.closeWindow();
  }

  private performPinnedMtlsPost(params: {
    readonly host: string;
    readonly port: number;
    readonly path: string;
    readonly expectedServerFingerprintSha256: string;
    readonly body: Record<string, unknown>;
    readonly timeoutMs?: number;
  }): Promise<
    Result<
      {
        readonly statusCode: number;
        readonly json: Record<string, unknown>;
        readonly negotiatedProtocol: string;
      },
      AppError
    >
  > {
    if (!isPrivateLanHost(params.host, { allowLoopback: this.allowLoopback })) {
      return Promise.resolve(
        err(
          createAppError(
            'AUTHENTICATION_FAILURE',
            'Refusing outbound connection to a non-private network address.',
            'OUTBOUND_PUBLIC_IP_BLOCKED'
          )
        )
      );
    }

    const expectedFp = params.expectedServerFingerprintSha256.trim().toLowerCase();
    const bodyBytes = Buffer.from(JSON.stringify(params.body), 'utf8');

    return new Promise((resolve) => {
      let settled = false;
      const finish = (
        outcome: Result<
          {
            readonly statusCode: number;
            readonly json: Record<string, unknown>;
            readonly negotiatedProtocol: string;
          },
          AppError
        >
      ): void => {
        if (!settled) {
          settled = true;
          resolve(outcome);
        }
      };

      const req = https.request(
        {
          host: params.host,
          port: params.port,
          path: params.path,
          method: 'POST',
          agent: false,
          key: this.keyMaterial.privateKeyPem,
          cert: this.keyMaterial.certPem,
          minVersion: 'TLSv1.3',
          maxVersion: 'TLSv1.3',
          rejectUnauthorized: false,
          timeout: params.timeoutMs ?? 5000,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Content-Length': bodyBytes.length
          }
        },
        (res) => {
          const tlsSocket = res.socket as TLSSocket;
          const negotiatedProtocol = tlsSocket.getProtocol() ?? 'TLSv1.3';
          const chunks: Buffer[] = [];
          res.on('data', (c: Buffer) => chunks.push(c));
          res.on('end', () => {
            try {
              const parsed = JSON.parse(
                Buffer.concat(chunks).toString('utf8') || '{}'
              ) as Record<string, unknown>;
              finish(
                ok({
                  statusCode: res.statusCode ?? 500,
                  json: parsed,
                  negotiatedProtocol
                })
              );
            } catch {
              finish(
                err(
                  createAppError(
                    'CORRUPTED_PAYLOAD',
                    'Received malformed JSON response from peer.',
                    'PEER_JSON_INVALID'
                  )
                )
              );
            }
          });
        }
      );

      // Verify server certificate SHA-256 DER pin immediately upon TLS 1.3 handshake
      // BEFORE transmitting any HTTP request payload!
      req.on('socket', (sock) => {
        const tlsSock = sock as TLSSocket;
        tlsSock.once('secureConnect', () => {
          const peerCert = tlsSock.getPeerCertificate();
          if (!peerCert || !peerCert.raw || peerCert.raw.length === 0) {
            req.destroy();
            finish(
              err(
                createAppError(
                  'AUTHENTICATION_FAILURE',
                  'Remote peer did not present a TLS certificate.',
                  'SERVER_CERT_MISSING'
                )
              )
            );
            return;
          }
          const actualServerFp = sha256HexOfDer(peerCert.raw);
          if (!constantTimeEqualHex(actualServerFp, expectedFp)) {
            req.destroy();
            finish(
              err(
                createAppError(
                  'AUTHENTICATION_FAILURE',
                  'Remote device certificate fingerprint did not match the expected pinned identity.',
                  'SERVER_CERT_PIN_MISMATCH'
                )
              )
            );
            return;
          }
          req.write(bodyBytes);
          req.end();
        });
      });

      req.on('timeout', () => {
        req.destroy();
        finish(
          err(
            createAppError(
              'NETWORK_TIMEOUT',
              'Timed out waiting for paired device on the local network.',
              'MTLS_CONNECT_TIMEOUT'
            )
          )
        );
      });

      req.on('error', () => {
        finish(
          err(
            createAppError(
              'NETWORK_TIMEOUT',
              'Could not reach peer device over the local network.',
              'MTLS_SOCKET_ERROR'
            )
          )
        );
      });
    });
  }

  public async pairWithOffer(
    offer: PairingSessionOffer
  ): Promise<Result<PairingCompletionResponse, AppError>> {
    const idRes = await this.ensureCryptographicIdentity();
    if (!idRes.ok) return err(idRes.error);

    const nowSec = Math.floor(Date.now() / 1000);
    if (offer.expiresAtEpochSec <= nowSec) {
      return err(
        createAppError(
          'PAIRING_FAILURE',
          'This one-time pairing token has expired.',
          'PAIR_OFFER_EXPIRED'
        )
      );
    }

    const existingPeer = await this.runtime.devices.getActiveAuthorisedPeer();
    if (!existingPeer.ok) return err(existingPeer.error);
    if (existingPeer.value && existingPeer.value.id !== offer.initiatorDeviceId) {
      return err(
        createAppError(
          'PAIRING_FAILURE',
          'This device is already paired with another peer. Revoke the existing peer first.',
          'MAX_TWO_DEVICES_EXCEEDED'
        )
      );
    }

    const hmacProofHex = await computePairingHmacProof(
      offer.tokenHex,
      offer.initiatorFingerprintSha256,
      idRes.value.certFingerprintSha256
    );

    const rpc = await this.performPinnedMtlsPost({
      host: offer.host,
      port: offer.port,
      path: '/pair/v1/complete',
      expectedServerFingerprintSha256: offer.initiatorFingerprintSha256,
      body: {
        deviceId: idRes.value.deviceId,
        deviceName: idRes.value.deviceName,
        platform: idRes.value.platform,
        certPem: idRes.value.certPem,
        listeningPort: this.boundEndpoint?.port ?? null,
        hmacProofHex
      }
    });

    if (!rpc.ok) return err(rpc.error);

    if (rpc.value.statusCode !== 200) {
      const diag = String(rpc.value.json['diagnosticCode'] ?? 'PAIR_REMOTE_REJECTED');
      const code =
        rpc.value.statusCode === 401 ? 'AUTHENTICATION_FAILURE' : 'PAIRING_FAILURE';
      return err(
        createAppError(
          code,
          String(rpc.value.json['message'] ?? 'Remote device rejected the pairing request.'),
          diag
        )
      );
    }

    const initiatorCertPem = String(rpc.value.json['initiatorCertPem'] ?? '');
    const initiatorFp = String(rpc.value.json['initiatorFingerprintSha256'] ?? '').toLowerCase();
    if (!constantTimeEqualHex(initiatorFp, offer.initiatorFingerprintSha256)) {
      return err(
        createAppError(
          'AUTHENTICATION_FAILURE',
          'Initiator certificate fingerprint mismatch.',
          'PAIR_INITIATOR_FP_MISMATCH'
        )
      );
    }

    const storeRes = await this.runtime.devices.authorizePeerDevice({
      deviceId: String(rpc.value.json['initiatorDeviceId'] ?? offer.initiatorDeviceId),
      deviceName: String(rpc.value.json['initiatorDeviceName'] ?? offer.initiatorDeviceName),
      platform: String(
        rpc.value.json['initiatorPlatform'] ?? offer.initiatorPlatform
      ) as DevicePlatform,
      certPem: initiatorCertPem,
      certFingerprintSha256: initiatorFp,
      lastKnownIp: offer.host,
      lastKnownPort: offer.port
    });
    if (!storeRes.ok) return err(storeRes.error);

    const sas = await deriveShortAuthenticationCode(
      initiatorFp,
      idRes.value.certFingerprintSha256,
      offer.tokenHex
    );

    return ok({
      initiatorDeviceId: storeRes.value.id,
      initiatorDeviceName: storeRes.value.deviceName,
      initiatorPlatform: storeRes.value.platform,
      initiatorCertPem,
      initiatorFingerprintSha256: initiatorFp,
      shortAuthCode: sas
    });
  }

  public async verifySecurePeerConnection(params: {
    readonly host: string;
    readonly port: number;
    readonly expectedPeerFingerprintSha256: string;
  }): Promise<Result<VerifiedPeerPingResult, AppError>> {
    const idRes = await this.ensureCryptographicIdentity();
    if (!idRes.ok) return err(idRes.error);

    const startedMs = performance.now();
    const rpc = await this.performPinnedMtlsPost({
      host: params.host,
      port: params.port,
      path: '/sync/v1/ping',
      expectedServerFingerprintSha256: params.expectedPeerFingerprintSha256,
      body: {
        deviceId: idRes.value.deviceId,
        listeningPort: this.boundEndpoint?.port ?? null
      }
    });

    if (!rpc.ok) return err(rpc.error);

    if (rpc.value.statusCode === 403 && rpc.value.json['error'] === 'DEVICE_REVOKED') {
      return err(
        createAppError(
          'DEVICE_REVOKED',
          'This device has been revoked by the paired peer and can no longer synchronise.',
          'PEER_REPORTED_REVOKED',
          false
        )
      );
    }

    if (rpc.value.statusCode !== 200) {
      return err(
        createAppError(
          'AUTHENTICATION_FAILURE',
          'Mutual TLS identity verification was rejected by the remote device.',
          String(rpc.value.json['diagnosticCode'] ?? 'PING_AUTH_REJECTED')
        )
      );
    }

    const rtt = Math.max(1, Math.round(performance.now() - startedMs));
    return ok({
      peerDeviceId: String(rpc.value.json['peerDeviceId']),
      peerFingerprintSha256: String(rpc.value.json['peerFingerprintSha256']).toLowerCase(),
      roundTripMs: rtt,
      tlsProtocol: rpc.value.negotiatedProtocol
    });
  }

  public createSyncRpcClientForPeer(params: {
    readonly host: string;
    readonly port: number;
    readonly expectedPeerFingerprintSha256: string;
    readonly timeoutMs?: number;
  }): SyncPeerRpcClient {
    const call = async <TResponse>(
      path: string,
      payload: Record<string, unknown>
    ): Promise<Result<TResponse, AppError>> => {
      const idRes = await this.ensureCryptographicIdentity();
      if (!idRes.ok) return err(idRes.error);

      const rpc = await this.performPinnedMtlsPost({
        host: params.host,
        port: params.port,
        path,
        expectedServerFingerprintSha256: params.expectedPeerFingerprintSha256,
        body: payload,
        timeoutMs: params.timeoutMs ?? 15000
      });
      if (!rpc.ok) return err(rpc.error);

      if (rpc.value.statusCode === 403 && rpc.value.json['error'] === 'DEVICE_REVOKED') {
        return err(
          createAppError(
            'DEVICE_REVOKED',
            'This device has been revoked by the paired peer.',
            'PEER_REPORTED_REVOKED',
            false
          )
        );
      }

      if (rpc.value.statusCode !== 200) {
        const code =
          rpc.value.statusCode === 401 ? 'AUTHENTICATION_FAILURE' : 'CORRUPTED_PAYLOAD';
        return err(
          createAppError(
            code,
            String(rpc.value.json['message'] ?? `Sync RPC ${path} failed with HTTP ${rpc.value.statusCode}.`),
            String(rpc.value.json['diagnosticCode'] ?? 'SYNC_RPC_HTTP_ERROR')
          )
        );
      }

      return ok(rpc.value.json as unknown as TResponse);
    };

    return {
      hello: (req: SyncHelloRequest) =>
        call<SyncHelloResponse>('/sync/v1/hello', req as unknown as Record<string, unknown>),
      pull: (req: SyncPullRequest) =>
        call<SyncPullResponse>('/sync/v1/pull', req as unknown as Record<string, unknown>),
      push: (req: SyncPushRequest) =>
        call<SyncPushResponse>('/sync/v1/push', req as unknown as Record<string, unknown>),
      ack: (req: SyncAckRequest) =>
        call<SyncAckResponse>('/sync/v1/ack', req as unknown as Record<string, unknown>)
    };
  }

  public async syncWithAuthorisedPeer(
    options?: TwoWaySyncOptions & { readonly overrideEndpoint?: { readonly host: string; readonly port: number } }
  ): Promise<Result<TwoWaySyncSummary, AppError>> {
    const peerRes = await this.runtime.devices.getActiveAuthorisedPeer();
    if (!peerRes.ok) return err(peerRes.error);
    const peer = peerRes.value;
    if (!peer) {
      return err(
        createAppError(
          'PAIRING_FAILURE',
          'No authorised paired peer is available for synchronisation.',
          'SYNC_NO_AUTHORISED_PEER'
        )
      );
    }

    const host = options?.overrideEndpoint?.host ?? peer.lastKnownIp;
    const port = options?.overrideEndpoint?.port ?? peer.lastKnownPort;
    if (!host || !port) {
      return err(
        createAppError(
          'NETWORK_TIMEOUT',
          'No known local network IP/port for paired peer. Discover via mDNS or enter manual LAN IP.',
          'SYNC_PEER_ENDPOINT_UNKNOWN'
        )
      );
    }

    const rpc = this.createSyncRpcClientForPeer({
      host,
      port,
      expectedPeerFingerprintSha256: peer.certFingerprintSha256
    });
    return executeTwoWaySyncSession(this.runtime, rpc, options);
  }

  public async discoverLanPeers(): Promise<Result<readonly DiscoveredLanPeer[], AppError>> {
    if (!this.discoveryDir) {
      return ok([]);
    }
    const selfId = this.runtime.identity.deviceId;
    const peers: DiscoveredLanPeer[] = [];
    for (const [deviceId, entry] of this.discoveryDir.entries()) {
      if (deviceId !== selfId) {
        peers.push(entry);
      }
    }
    return ok(peers);
  }

  public async close(): Promise<void> {
    this.pairingWindow.closeWindow();
    if (this.discoveryDir) {
      this.discoveryDir.delete(this.runtime.identity.deviceId);
    }
    if (this.server) {
      const srv = this.server;
      this.server = null;
      this.boundEndpoint = null;
      await new Promise<void>((resolve) => {
        srv.close(() => resolve());
      });
    }
  }
}
