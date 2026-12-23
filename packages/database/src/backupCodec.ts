import {
  createAppError,
  err,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type { DevicePlatform } from '@yggdrasil/validation';

export const YGGBAK_MAGIC_ASCII = 'YGGBAK01';
export const YGGBAK_FORMAT_VERSION = 1;
export const MAX_YGGBAK_HEADER_BYTES = 16 * 1024;
export const MIN_BACKUP_PASSPHRASE_LENGTH = 12;
export const DEFAULT_PBKDF2_ITERATIONS = 210_000;

export interface YggbakHeader {
  readonly formatVersion: 1;
  readonly appVersion: string;
  readonly schemaVersion: number;
  readonly createdAtUtc: string;
  readonly sourcePlatform: DevicePlatform;
  readonly kdf: {
    readonly algorithm: 'pbkdf2-sha256';
    readonly iterations: number;
    readonly saltBase64: string;
  };
  readonly cipher: {
    readonly algorithm: 'aes-256-gcm';
    readonly nonceBase64: string;
  };
}

export interface YggbakManifest {
  readonly backupId: string;
  readonly sourceDeviceId: string;
  readonly sourceDeviceName: string;
  readonly sourcePlatform: DevicePlatform;
  readonly schemaVersion: number;
  readonly createdAtUtc: string;
  readonly payloadSha256: string;
  readonly tableRowCounts: Readonly<Record<string, number>>;
}

export interface YggbakInnerBundle {
  readonly manifest: YggbakManifest;
  readonly tables: Readonly<Record<string, readonly Record<string, unknown>[]>>;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isDevicePlatform(v: unknown): v is DevicePlatform {
  return v === 'macos' || v === 'android';
}

function parseYggbakHeader(raw: unknown): YggbakHeader | null {
  if (!isPlainObject(raw)) return null;
  if (raw['formatVersion'] !== 1) return null;
  if (typeof raw['appVersion'] !== 'string' || raw['appVersion'].length === 0) return null;
  if (typeof raw['schemaVersion'] !== 'number' || !Number.isInteger(raw['schemaVersion']) || raw['schemaVersion'] < 1) {
    return null;
  }
  if (typeof raw['createdAtUtc'] !== 'string' || raw['createdAtUtc'].length < 10) return null;
  if (!isDevicePlatform(raw['sourcePlatform'])) return null;

  const kdf = raw['kdf'];
  const cipher = raw['cipher'];
  if (!isPlainObject(kdf) || !isPlainObject(cipher)) return null;
  if (kdf['algorithm'] !== 'pbkdf2-sha256') return null;
  if (
    typeof kdf['iterations'] !== 'number' ||
    !Number.isInteger(kdf['iterations']) ||
    kdf['iterations'] < 1000 ||
    kdf['iterations'] > 2_000_000
  ) {
    return null;
  }
  if (typeof kdf['saltBase64'] !== 'string' || kdf['saltBase64'].length < 16) return null;
  if (cipher['algorithm'] !== 'aes-256-gcm') return null;
  if (typeof cipher['nonceBase64'] !== 'string' || cipher['nonceBase64'].length < 12) return null;

  return {
    formatVersion: 1,
    appVersion: raw['appVersion'],
    schemaVersion: raw['schemaVersion'],
    createdAtUtc: raw['createdAtUtc'],
    sourcePlatform: raw['sourcePlatform'],
    kdf: {
      algorithm: 'pbkdf2-sha256',
      iterations: kdf['iterations'],
      saltBase64: kdf['saltBase64']
    },
    cipher: {
      algorithm: 'aes-256-gcm',
      nonceBase64: cipher['nonceBase64']
    }
  };
}

function parseYggbakManifest(raw: unknown): YggbakManifest | null {
  if (!isPlainObject(raw)) return null;
  if (typeof raw['backupId'] !== 'string' || raw['backupId'].length < 8) return null;
  if (typeof raw['sourceDeviceId'] !== 'string' || raw['sourceDeviceId'].length < 8) return null;
  if (typeof raw['sourceDeviceName'] !== 'string' || raw['sourceDeviceName'].length === 0) return null;
  if (!isDevicePlatform(raw['sourcePlatform'])) return null;
  if (typeof raw['schemaVersion'] !== 'number' || !Number.isInteger(raw['schemaVersion']) || raw['schemaVersion'] < 1) {
    return null;
  }
  if (typeof raw['createdAtUtc'] !== 'string' || raw['createdAtUtc'].length < 10) return null;
  if (typeof raw['payloadSha256'] !== 'string' || !/^[0-9a-f]{64}$/.test(raw['payloadSha256'])) {
    return null;
  }
  const countsRaw = raw['tableRowCounts'];
  if (!isPlainObject(countsRaw)) return null;
  const tableRowCounts: Record<string, number> = {};
  for (const [k, v] of Object.entries(countsRaw)) {
    if (typeof v !== 'number' || !Number.isInteger(v) || v < 0) return null;
    tableRowCounts[k] = v;
  }

  return {
    backupId: raw['backupId'],
    sourceDeviceId: raw['sourceDeviceId'],
    sourceDeviceName: raw['sourceDeviceName'],
    sourcePlatform: raw['sourcePlatform'],
    schemaVersion: raw['schemaVersion'],
    createdAtUtc: raw['createdAtUtc'],
    payloadSha256: raw['payloadSha256'],
    tableRowCounts
  };
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256HexUtf8(text: string): Promise<string> {
  const encoded = new TextEncoder().encode(text);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

async function deriveAes256GcmKey(
  passphrase: string,
  salt: Uint8Array,
  iterations: number
): Promise<CryptoKey> {
  const keyMaterial = await globalThis.crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  );

  return globalThis.crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: salt.buffer as ArrayBuffer,
      iterations,
      hash: 'SHA-256'
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export function validateBackupPassphrase(passphrase: string): Result<void, AppError> {
  if (passphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
    return err(
      createAppError(
        'VALIDATION_ERROR',
        `Backup passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters long.`,
        'BACKUP_PASSPHRASE_TOO_SHORT'
      )
    );
  }
  return ok(undefined);
}

/**
 * Encrypts a verified backup bundle into the `.yggbak` binary container format
 * (`YGGBAK01` magic + uint32 header len + UTF-8 JSON header bound as AES-256-GCM AAD + ciphertext + GCM tag).
 */
export async function encryptYggbakArchive(params: {
  readonly bundle: YggbakInnerBundle;
  readonly passphrase: string;
  readonly appVersion: string;
  readonly sourcePlatform: DevicePlatform;
  readonly kdfIterations?: number;
}): Promise<Result<Uint8Array, AppError>> {
  const passCheck = validateBackupPassphrase(params.passphrase);
  if (!passCheck.ok) return err(passCheck.error);

  const salt = new Uint8Array(16);
  const nonce = new Uint8Array(12);
  globalThis.crypto.getRandomValues(salt);
  globalThis.crypto.getRandomValues(nonce);

  const iterations = params.kdfIterations ?? DEFAULT_PBKDF2_ITERATIONS;

  const header: YggbakHeader = {
    formatVersion: YGGBAK_FORMAT_VERSION,
    appVersion: params.appVersion,
    schemaVersion: params.bundle.manifest.schemaVersion,
    createdAtUtc: params.bundle.manifest.createdAtUtc,
    sourcePlatform: params.sourcePlatform,
    kdf: {
      algorithm: 'pbkdf2-sha256',
      iterations,
      saltBase64: bytesToBase64(salt)
    },
    cipher: {
      algorithm: 'aes-256-gcm',
      nonceBase64: bytesToBase64(nonce)
    }
  };

  const magicBytes = new TextEncoder().encode(YGGBAK_MAGIC_ASCII);
  const headerBytes = new TextEncoder().encode(JSON.stringify(header));
  if (headerBytes.length > MAX_YGGBAK_HEADER_BYTES) {
    return err(
      createAppError(
        'BACKUP_FAILURE',
        'Backup header exceeded maximum allowed size.',
        'BACKUP_HEADER_TOO_LARGE'
      )
    );
  }

  const prefix = new Uint8Array(8 + 4 + headerBytes.length);
  prefix.set(magicBytes, 0);
  const view = new DataView(prefix.buffer);
  view.setUint32(8, headerBytes.length, false);
  prefix.set(headerBytes, 12);

  try {
    const aesKey = await deriveAes256GcmKey(params.passphrase, salt, iterations);
    const plaintextBytes = new TextEncoder().encode(JSON.stringify(params.bundle));
    const encryptedBuf = await globalThis.crypto.subtle.encrypt(
      {
        name: 'AES-GCM',
        iv: nonce.buffer as ArrayBuffer,
        additionalData: prefix.buffer as ArrayBuffer,
        tagLength: 128
      },
      aesKey,
      plaintextBytes
    );
    const ciphertextBytes = new Uint8Array(encryptedBuf);
    const out = new Uint8Array(prefix.length + ciphertextBytes.length);
    out.set(prefix, 0);
    out.set(ciphertextBytes, prefix.length);
    return ok(out);
  } catch {
    return err(
      createAppError('BACKUP_FAILURE', 'Failed to encrypt backup archive.', 'BACKUP_ENCRYPT_FAILED')
    );
  }
}

/**
 * Parses, authenticates (AES-256-GCM + AAD), decrypts, and digest-verifies a `.yggbak` archive.
 * Any single-bit corruption in magic, header, or ciphertext fails immediately.
 */
export async function decryptAndVerifyYggbakArchive(
  archiveBytes: Uint8Array,
  passphrase: string
): Promise<Result<{ readonly header: YggbakHeader; readonly bundle: YggbakInnerBundle }, AppError>> {
  if (archiveBytes.length < 8 + 4 + 16) {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Selected file is too small to be a valid Yggdrasil .yggbak archive.',
        'YGGBAK_TRUNCATED'
      )
    );
  }

  const magic = new TextDecoder().decode(archiveBytes.subarray(0, 8));
  if (magic !== YGGBAK_MAGIC_ASCII) {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Selected file is not a recognized Yggdrasil encrypted backup (.yggbak).',
        'YGGBAK_INVALID_MAGIC'
      )
    );
  }

  const view = new DataView(archiveBytes.buffer, archiveBytes.byteOffset, archiveBytes.byteLength);
  const headerLen = view.getUint32(8, false);
  if (headerLen === 0 || headerLen > MAX_YGGBAK_HEADER_BYTES || 12 + headerLen >= archiveBytes.length) {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Backup archive header length is corrupted.',
        'YGGBAK_HEADER_LENGTH_INVALID'
      )
    );
  }

  let parsedHeaderJson: unknown;
  try {
    const headerText = new TextDecoder().decode(archiveBytes.subarray(12, 12 + headerLen));
    parsedHeaderJson = JSON.parse(headerText);
  } catch {
    return err(
      createAppError('CORRUPTED_PAYLOAD', 'Backup header JSON is malformed.', 'YGGBAK_HEADER_JSON_INVALID')
    );
  }

  const header = parseYggbakHeader(parsedHeaderJson);
  if (!header) {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Backup header failed cryptographic schema validation.',
        'YGGBAK_HEADER_SCHEMA_INVALID'
      )
    );
  }

  const aadSlice = archiveBytes.slice(0, 12 + headerLen);
  const ciphertextSlice = archiveBytes.slice(12 + headerLen);

  let decryptedBytes: ArrayBuffer;
  try {
    const salt = base64ToBytes(header.kdf.saltBase64);
    const nonce = base64ToBytes(header.cipher.nonceBase64);
    const aesKey = await deriveAes256GcmKey(passphrase, salt, header.kdf.iterations);
    decryptedBytes = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: nonce.buffer as ArrayBuffer,
        additionalData: aadSlice.buffer as ArrayBuffer,
        tagLength: 128
      },
      aesKey,
      ciphertextSlice.buffer as ArrayBuffer
    );
  } catch {
    return err(
      createAppError(
        'AUTHENTICATION_FAILURE',
        'Backup decryption failed. Either the passphrase is incorrect or the backup file has been modified or corrupted.',
        'YGGBAK_GCM_AUTH_FAILED'
      )
    );
  }

  let rawBundle: unknown;
  try {
    rawBundle = JSON.parse(new TextDecoder().decode(new Uint8Array(decryptedBytes)));
  } catch {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Decrypted backup payload is not valid JSON.',
        'YGGBAK_INNER_JSON_INVALID'
      )
    );
  }

  if (!isPlainObject(rawBundle) || !('manifest' in rawBundle) || !('tables' in rawBundle)) {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Decrypted backup bundle is missing manifest or tables.',
        'YGGBAK_BUNDLE_INCOMPLETE'
      )
    );
  }

  const manifest = parseYggbakManifest(rawBundle['manifest']);
  if (!manifest) {
    return err(
      createAppError('CORRUPTED_PAYLOAD', 'Backup manifest failed validation.', 'YGGBAK_MANIFEST_INVALID')
    );
  }

  const tables = rawBundle['tables'];
  if (!isPlainObject(tables)) {
    return err(
      createAppError('CORRUPTED_PAYLOAD', 'Backup table payload is malformed.', 'YGGBAK_TABLES_INVALID')
    );
  }

  const computedSha = await sha256HexUtf8(JSON.stringify(tables));
  if (computedSha !== manifest.payloadSha256) {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Backup inner SHA-256 integrity digest mismatch. Restore aborted safely.',
        'YGGBAK_SHA256_MISMATCH'
      )
    );
  }

  return ok({
    header,
    bundle: {
      manifest,
      tables: tables as Readonly<Record<string, readonly Record<string, unknown>[]>>
    }
  });
}
