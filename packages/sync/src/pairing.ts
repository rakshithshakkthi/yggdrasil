import { z } from 'zod';
import { createAppError, err, ok, type AppError, type Result } from '@yggdrasil/shared';
import { DevicePlatformSchema, UuidSchema, type DevicePlatform } from '@yggdrasil/validation';

export const PAIRING_TTL_SECONDS = 300;
export const MAX_PAIRING_ATTEMPTS = 3;
export const MDNS_SERVICE_TYPE = '_yggdrasil-sync._tcp.local.';

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const TOKEN_HEX_REGEX = /^[0-9a-f]{64}$/;
const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export const Sha256HexSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => SHA256_HEX_REGEX.test(v), {
    message: 'Certificate SHA-256 fingerprint must be 64 hexadecimal characters.'
  });

export const PairingTokenHexSchema = z
  .string()
  .trim()
  .toLowerCase()
  .refine((v) => TOKEN_HEX_REGEX.test(v), {
    message: 'One-time pairing token must be 64 hexadecimal characters (256 bits).'
  });

export interface PairingSessionOffer {
  readonly version: 1;
  readonly host: string;
  readonly port: number;
  readonly initiatorDeviceId: string;
  readonly initiatorDeviceName: string;
  readonly initiatorPlatform: DevicePlatform;
  readonly initiatorFingerprintSha256: string;
  readonly tokenHex: string;
  readonly expiresAtEpochSec: number;
}

function stripIpv6ZoneAndMappedPrefix(rawIp: string): string {
  let ip = rawIp.trim();
  if (ip.startsWith('[') && ip.endsWith(']')) {
    ip = ip.slice(1, -1);
  }
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) {
    ip = ip.slice(0, zoneIdx);
  }
  if (ip.toLowerCase().startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  return ip;
}

/**
 * Enforces Directive Part 4.5 & Part 5.2: listeners and sync connections
 * are strictly limited to private RFC1918 / link-local LAN addresses.
 * Loopback (`127.0.0.1` / `::1`) is allowed only when `allowLoopback` is explicitly true in tests.
 */
export function isPrivateLanHost(
  rawHost: string,
  options?: { readonly allowLoopback?: boolean }
): boolean {
  const host = stripIpv6ZoneAndMappedPrefix(rawHost);
  if (!host) return false;

  const allowLoopback = options?.allowLoopback ?? false;

  // IPv4 numeric check
  const ipv4Parts = host.split('.');
  if (ipv4Parts.length === 4 && ipv4Parts.every((p) => /^\d{1,3}$/.test(p))) {
    const nums = ipv4Parts.map(Number);
    if (nums.some((n) => n < 0 || n > 255)) return false;
    const [a = 0, b = 0] = nums;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
    if (allowLoopback && a === 127) return true;
    return false;
  }

  // IPv6 check (link-local fe80::/10, unique-local fc00::/7 -> fc.. / fd..)
  const lower = host.toLowerCase();
  if (lower.includes(':')) {
    if (allowLoopback && lower === '::1') return true;
    if (/^fe[89ab][0-9a-f]:/.test(lower)) return true;
    if (/^f[cd][0-9a-f]{2}:/.test(lower)) return true;
    return false;
  }

  // Local mDNS `.local` hostname only
  if (lower.endsWith('.local') && !lower.includes('..') && /^[a-z0-9.-]+\.local$/.test(lower)) {
    return true;
  }

  return false;
}

export function generateOneTimePairingTokenHex(): string {
  const bytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function formatFingerprintBlocks(sha256Hex: string): string {
  const clean = sha256Hex.trim().toUpperCase();
  return clean.match(/.{1,4}/g)?.join(' ') ?? clean;
}

export function encodePairingQrUri(offer: PairingSessionOffer): string {
  const params = new URLSearchParams({
    v: '1',
    ip: offer.host,
    port: String(offer.port),
    did: offer.initiatorDeviceId,
    name: offer.initiatorDeviceName,
    plat: offer.initiatorPlatform,
    fp: offer.initiatorFingerprintSha256.toLowerCase(),
    tok: offer.tokenHex.toLowerCase(),
    exp: String(offer.expiresAtEpochSec)
  });
  return `yggdrasil://pair?${params.toString()}`;
}

export function parsePairingQrUri(
  rawUri: string,
  options?: { readonly nowEpochSec?: number; readonly allowLoopback?: boolean }
): Result<PairingSessionOffer, AppError> {
  let url: URL;
  try {
    url = new URL(rawUri.trim());
  } catch {
    return err(
      createAppError(
        'PAIRING_FAILURE',
        'Invalid pairing QR code or URI format.',
        'PAIR_URI_MALFORMED'
      )
    );
  }

  if (url.protocol !== 'yggdrasil:' || (url.hostname !== 'pair' && url.pathname !== '//pair')) {
    return err(
      createAppError(
        'PAIRING_FAILURE',
        'Unrecognized pairing URI scheme.',
        'PAIR_URI_SCHEME_INVALID'
      )
    );
  }

  const v = url.searchParams.get('v');
  if (v !== '1') {
    return err(
      createAppError(
        'PAIRING_FAILURE',
        'Unsupported pairing protocol version.',
        'PAIR_VERSION_UNSUPPORTED'
      )
    );
  }

  const host = url.searchParams.get('ip') ?? '';
  if (!isPrivateLanHost(host, { allowLoopback: options?.allowLoopback ?? false })) {
    return err(
      createAppError(
        'PAIRING_FAILURE',
        'Pairing host must be a private local network address. Public internet addresses are blocked.',
        'PAIR_PUBLIC_IP_REJECTED'
      )
    );
  }

  const port = Number(url.searchParams.get('port'));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return err(
      createAppError('PAIRING_FAILURE', 'Invalid pairing TCP port.', 'PAIR_PORT_INVALID')
    );
  }

  const didRes = UuidSchema.safeParse(url.searchParams.get('did') ?? '');
  const platRes = DevicePlatformSchema.safeParse(url.searchParams.get('plat') ?? '');
  const fpRes = Sha256HexSchema.safeParse(url.searchParams.get('fp') ?? '');
  const tokRes = PairingTokenHexSchema.safeParse(url.searchParams.get('tok') ?? '');
  const exp = Number(url.searchParams.get('exp'));

  if (!didRes.success || !platRes.success || !fpRes.success || !tokRes.success || !Number.isInteger(exp)) {
    return err(
      createAppError(
        'PAIRING_FAILURE',
        'Pairing URI is missing required cryptographic identity fields.',
        'PAIR_FIELDS_INVALID'
      )
    );
  }

  const nowSec = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
  if (exp <= nowSec) {
    return err(
      createAppError(
        'PAIRING_FAILURE',
        'This one-time pairing token has expired. Generate a fresh pairing code.',
        'PAIR_TOKEN_EXPIRED'
      )
    );
  }

  const deviceName = (url.searchParams.get('name') ?? 'Paired Device').trim() || 'Paired Device';

  return ok({
    version: 1,
    host,
    port,
    initiatorDeviceId: didRes.data,
    initiatorDeviceName: deviceName.slice(0, 80),
    initiatorPlatform: platRes.data,
    initiatorFingerprintSha256: fpRes.data,
    tokenHex: tokRes.data,
    expiresAtEpochSec: exp
  });
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i += 1) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function constantTimeEqualHex(aHex: string, bHex: string): boolean {
  const a = aHex.trim().toLowerCase();
  const b = bHex.trim().toLowerCase();
  if (a.length !== b.length || a.length === 0) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Computes HMAC-SHA256 binding the 256-bit one-time pairing token to BOTH
 * devices' X.509 certificate SHA-256 fingerprints so a man-in-the-middle
 * substituting either certificate fails verification immediately.
 */
export async function computePairingHmacProof(
  tokenHex: string,
  initiatorFingerprintSha256: string,
  joinerFingerprintSha256: string
): Promise<string> {
  const keyBytes = hexToBytes(tokenHex);
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes.buffer as ArrayBuffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const message = `yggdrasil-pair-v1:${initiatorFingerprintSha256.toLowerCase()}:${joinerFingerprintSha256.toLowerCase()}`;
  const sig = await globalThis.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(message)
  );
  return bytesToHex(new Uint8Array(sig));
}

export async function verifyPairingHmacProof(
  tokenHex: string,
  initiatorFingerprintSha256: string,
  joinerFingerprintSha256: string,
  providedProofHex: string
): Promise<boolean> {
  if (!SHA256_HEX_REGEX.test(providedProofHex.trim().toLowerCase())) {
    return false;
  }
  const expected = await computePairingHmacProof(
    tokenHex,
    initiatorFingerprintSha256,
    joinerFingerprintSha256
  );
  return constantTimeEqualHex(expected, providedProofHex);
}

/**
 * Derives a human-comparable 6-character (`XXX-XXX`) Short Authentication String
 * displayed identically on both devices so manual IP fallback users can confirm
 * zero certificate substitution occurred on the local network.
 */
export async function deriveShortAuthenticationCode(
  fingerprintA: string,
  fingerprintB: string,
  tokenHex: string
): Promise<string> {
  const ordered = [fingerprintA.trim().toLowerCase(), fingerprintB.trim().toLowerCase()].sort();
  const input = `yggdrasil-sas-v1:${ordered[0]}:${ordered[1]}:${tokenHex.trim().toLowerCase()}`;
  const digest = new Uint8Array(
    await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
  );
  let chars = '';
  for (let i = 0; i < 6; i += 1) {
    const idx = (digest[i] ?? 0) & 31;
    chars += CROCKFORD_ALPHABET[idx];
  }
  return `${chars.slice(0, 3)}-${chars.slice(3, 6)}`;
}

/**
 * Stateful single-use, expiring, brute-force-protected pairing window controller.
 */
export class PairingWindowController {
  private activeOffer: PairingSessionOffer | null = null;
  private failedAttempts = 0;

  public openWindow(params: {
    readonly host: string;
    readonly port: number;
    readonly initiatorDeviceId: string;
    readonly initiatorDeviceName: string;
    readonly initiatorPlatform: DevicePlatform;
    readonly initiatorFingerprintSha256: string;
    readonly nowEpochSec?: number;
    readonly ttlSeconds?: number;
  }): PairingSessionOffer {
    const nowSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
    const ttl = params.ttlSeconds ?? PAIRING_TTL_SECONDS;
    this.failedAttempts = 0;
    this.activeOffer = {
      version: 1,
      host: params.host,
      port: params.port,
      initiatorDeviceId: params.initiatorDeviceId,
      initiatorDeviceName: params.initiatorDeviceName,
      initiatorPlatform: params.initiatorPlatform,
      initiatorFingerprintSha256: params.initiatorFingerprintSha256.toLowerCase(),
      tokenHex: generateOneTimePairingTokenHex(),
      expiresAtEpochSec: nowSec + ttl
    };
    return this.activeOffer;
  }

  public getActiveOffer(nowEpochSec: number = Math.floor(Date.now() / 1000)): PairingSessionOffer | null {
    if (!this.activeOffer) return null;
    if (this.activeOffer.expiresAtEpochSec <= nowEpochSec) {
      this.activeOffer = null;
      return null;
    }
    return this.activeOffer;
  }

  public closeWindow(): void {
    this.activeOffer = null;
    this.failedAttempts = 0;
  }

  public async verifyAndConsumeJoinRequest(params: {
    readonly joinerFingerprintSha256: string;
    readonly providedProofHex: string;
    readonly nowEpochSec?: number;
  }): Promise<Result<PairingSessionOffer, AppError>> {
    const nowSec = params.nowEpochSec ?? Math.floor(Date.now() / 1000);
    const current = this.activeOffer;
    if (!current) {
      return err(
        createAppError(
          'PAIRING_FAILURE',
          'Pairing mode is not currently open on the target device.',
          'PAIR_WINDOW_CLOSED'
        )
      );
    }

    if (current.expiresAtEpochSec <= nowSec) {
      this.closeWindow();
      return err(
        createAppError(
          'PAIRING_FAILURE',
          'The one-time pairing token expired. Open a new pairing session.',
          'PAIR_WINDOW_EXPIRED'
        )
      );
    }

    const validProof = await verifyPairingHmacProof(
      current.tokenHex,
      current.initiatorFingerprintSha256,
      params.joinerFingerprintSha256,
      params.providedProofHex
    );

    if (!validProof) {
      this.failedAttempts += 1;
      if (this.failedAttempts >= MAX_PAIRING_ATTEMPTS) {
        this.closeWindow();
        return err(
          createAppError(
            'AUTHENTICATION_FAILURE',
            'Maximum failed pairing attempts reached. The pairing token was invalidated.',
            'PAIR_BRUTEFORCE_LOCKED'
          )
        );
      }
      return err(
        createAppError(
          'AUTHENTICATION_FAILURE',
          'Pairing verification token or device certificate proof did not match.',
          'PAIR_HMAC_MISMATCH'
        )
      );
    }

    // Single-use token: consume immediately upon valid verification!
    this.closeWindow();
    return ok(current);
  }
}
