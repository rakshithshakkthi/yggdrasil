import {
  createAppError,
  err,
  nowUtcIso,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type { DevicePlatform } from '@yggdrasil/validation';
import type { DatabaseAdapter } from '../types.js';

export type DeviceAuthStatus = 'authorised' | 'revoked';

export interface AuthorisedDeviceRecord {
  readonly id: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly isSelf: boolean;
  readonly certPem: string;
  readonly certFingerprintSha256: string;
  readonly status: DeviceAuthStatus;
  readonly lastKnownIp: string | null;
  readonly lastKnownPort: number | null;
  readonly pairedAt: string;
  readonly revokedAt: string | null;
  readonly lastSyncAt: string | null;
  readonly updatedAt: string;
}

export interface AuthorizePeerInput {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly certPem: string;
  readonly certFingerprintSha256: string;
  readonly lastKnownIp?: string | null;
  readonly lastKnownPort?: number | null;
}

function mapDeviceRow(row: Record<string, unknown>): AuthorisedDeviceRecord {
  return {
    id: String(row['id']),
    deviceName: String(row['device_name']),
    platform: String(row['platform']) as DevicePlatform,
    isSelf: Number(row['is_self']) === 1,
    certPem: String(row['cert_pem']),
    certFingerprintSha256: String(row['cert_fingerprint_sha256']).toLowerCase(),
    status: String(row['status']) as DeviceAuthStatus,
    lastKnownIp: row['last_known_ip'] === null ? null : String(row['last_known_ip']),
    lastKnownPort: row['last_known_port'] === null ? null : Number(row['last_known_port']),
    pairedAt: String(row['paired_at']),
    revokedAt: row['revoked_at'] === null ? null : String(row['revoked_at']),
    lastSyncAt: row['last_sync_at'] === null ? null : String(row['last_sync_at']),
    updatedAt: String(row['updated_at'])
  };
}

export class DevicesRepository {
  private readonly adapter: DatabaseAdapter;

  public constructor(adapter: DatabaseAdapter) {
    this.adapter = adapter;
  }

  /**
   * Upgrades this device's placeholder M2 certificate metadata to the real
   * ECDSA P-256 X.509 certificate provisioned in Keychain / AndroidKeyStore.
   */
  public async bindLocalCertificateIdentity(
    certPem: string,
    certFingerprintSha256: string,
    deviceName?: string
  ): Promise<Result<void, AppError>> {
    const normalizedFp = certFingerprintSha256.trim().toLowerCase();
    const now = nowUtcIso();

    const idRes = await this.adapter.query<{ readonly device_id: string; readonly device_name: string }>(
      'SELECT device_id, device_name FROM local_identity WHERE singleton_id = 1'
    );
    if (!idRes.ok) return err(idRes.error);
    const selfRow = idRes.value[0];
    if (!selfRow) {
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'Local identity table is not initialized.',
          'DEVICES_SELF_MISSING'
        )
      );
    }

    const nextName = deviceName?.trim() ? deviceName.trim() : selfRow.device_name;

    return this.adapter.executeBatchTransaction([
      {
        sql: `UPDATE local_identity
              SET cert_pem = ?, cert_fingerprint_sha256 = ?, device_name = ?
              WHERE singleton_id = 1`,
        params: [certPem, normalizedFp, nextName]
      },
      {
        sql: `UPDATE devices
              SET cert_pem = ?, cert_fingerprint_sha256 = ?, device_name = ?, updated_at = ?
              WHERE id = ? AND is_self = 1`,
        params: [certPem, normalizedFp, nextName, now, selfRow.device_id]
      }
    ]);
  }

  public async listDevices(): Promise<Result<readonly AuthorisedDeviceRecord[], AppError>> {
    const res = await this.adapter.query(
      'SELECT * FROM devices ORDER BY is_self DESC, status ASC, paired_at DESC'
    );
    if (!res.ok) return err(res.error);
    return ok(res.value.map(mapDeviceRow));
  }

  public async getSelfDevice(): Promise<Result<AuthorisedDeviceRecord, AppError>> {
    const res = await this.adapter.query('SELECT * FROM devices WHERE is_self = 1 LIMIT 1');
    if (!res.ok) return err(res.error);
    const row = res.value[0];
    if (!row) {
      return err(
        createAppError(
          'NOT_FOUND',
          'Local device identity record was not found.',
          'SELF_DEVICE_NOT_FOUND'
        )
      );
    }
    return ok(mapDeviceRow(row));
  }

  public async getActiveAuthorisedPeer(): Promise<
    Result<AuthorisedDeviceRecord | null, AppError>
  > {
    const res = await this.adapter.query(
      "SELECT * FROM devices WHERE is_self = 0 AND status = 'authorised' LIMIT 1"
    );
    if (!res.ok) return err(res.error);
    const row = res.value[0];
    return ok(row ? mapDeviceRow(row) : null);
  }

  /**
   * Authorises a paired peer while strictly enforcing the Directive Part 1.2
   * ceiling of at most 2 authorised devices (this device + 1 active paired peer).
   */
  public async authorizePeerDevice(
    input: AuthorizePeerInput
  ): Promise<Result<AuthorisedDeviceRecord, AppError>> {
    const normalizedFp = input.certFingerprintSha256.trim().toLowerCase();
    const now = nowUtcIso();

    return this.adapter.withInteractiveTransaction(async (tx) => {
      const selfRes = await tx.query<{ readonly id: string }>(
        'SELECT id FROM devices WHERE is_self = 1 LIMIT 1'
      );
      if (!selfRes.ok) return err(selfRes.error);
      if (selfRes.value[0]?.id === input.deviceId) {
        return err(
          createAppError(
            'PAIRING_FAILURE',
            'A device cannot pair with its own device identifier.',
            'PAIR_SELF_REJECTED'
          )
        );
      }

      const activePeersRes = await tx.query<{ readonly id: string }>(
        "SELECT id FROM devices WHERE is_self = 0 AND status = 'authorised'"
      );
      if (!activePeersRes.ok) return err(activePeersRes.error);

      const otherAuthorisedPeers = activePeersRes.value.filter((r) => r.id !== input.deviceId);
      if (otherAuthorisedPeers.length >= 1) {
        return err(
          createAppError(
            'PAIRING_FAILURE',
            'Yggdrasil permits at most two authorised devices (this device and one paired peer). Revoke the existing paired device before pairing a replacement.',
            'MAX_TWO_DEVICES_EXCEEDED'
          )
        );
      }

      const existingRes = await tx.query(
        'SELECT id FROM devices WHERE id = ? OR cert_fingerprint_sha256 = ?',
        [input.deviceId, normalizedFp]
      );
      if (!existingRes.ok) return err(existingRes.error);

      if (existingRes.value[0]) {
        const exec = await tx.execute(
          `UPDATE devices
           SET device_name = ?, platform = ?, cert_pem = ?, cert_fingerprint_sha256 = ?,
               status = 'authorised', revoked_at = NULL,
               last_known_ip = ?, last_known_port = ?, paired_at = ?, updated_at = ?
           WHERE id = ?`,
          [
            input.deviceName.trim() || 'Paired Device',
            input.platform,
            input.certPem,
            normalizedFp,
            input.lastKnownIp ?? null,
            input.lastKnownPort ?? null,
            now,
            now,
            input.deviceId
          ]
        );
        if (!exec.ok) return err(exec.error);
      } else {
        const exec = await tx.execute(
          `INSERT INTO devices (
             id, device_name, platform, is_self, cert_pem, cert_fingerprint_sha256,
             status, last_known_ip, last_known_port, paired_at, revoked_at, last_sync_at, updated_at
           ) VALUES (?, ?, ?, 0, ?, ?, 'authorised', ?, ?, ?, NULL, NULL, ?)`,
          [
            input.deviceId,
            input.deviceName.trim() || 'Paired Device',
            input.platform,
            input.certPem,
            normalizedFp,
            input.lastKnownIp ?? null,
            input.lastKnownPort ?? null,
            now,
            now
          ]
        );
        if (!exec.ok) return err(exec.error);
      }

      const fetched = await tx.query('SELECT * FROM devices WHERE id = ?', [input.deviceId]);
      if (!fetched.ok || !fetched.value[0]) {
        return err(
          createAppError(
            'PAIRING_FAILURE',
            'Failed to load authorised peer record after pairing.',
            'PAIR_FETCH_FAILED'
          )
        );
      }
      return ok(mapDeviceRow(fetched.value[0]));
    });
  }

  public async revokePeerDevice(
    peerDeviceId: string
  ): Promise<Result<AuthorisedDeviceRecord, AppError>> {
    const now = nowUtcIso();
    const checkRes = await this.adapter.query('SELECT * FROM devices WHERE id = ?', [
      peerDeviceId
    ]);
    if (!checkRes.ok) return err(checkRes.error);
    const existing = checkRes.value[0];
    if (!existing) {
      return err(
        createAppError('NOT_FOUND', 'Paired device was not found.', 'PEER_DEVICE_NOT_FOUND')
      );
    }
    if (Number(existing['is_self']) === 1) {
      return err(
        createAppError(
          'VALIDATION_ERROR',
          'This device cannot revoke its own local identity.',
          'REVOKE_SELF_FORBIDDEN'
        )
      );
    }

    const upd = await this.adapter.executeBatchTransaction([
      {
        sql: `UPDATE devices
              SET status = 'revoked', revoked_at = ?, updated_at = ?
              WHERE id = ? AND is_self = 0`,
        params: [now, now, peerDeviceId]
      }
    ]);
    if (!upd.ok) return err(upd.error);

    const after = await this.adapter.query('SELECT * FROM devices WHERE id = ?', [peerDeviceId]);
    if (!after.ok || !after.value[0]) {
      return err(
        createAppError('NOT_FOUND', 'Revoked device could not be read.', 'REVOKE_READ_FAILED')
      );
    }
    return ok(mapDeviceRow(after.value[0]));
  }

  public async checkPeerCertificateStatus(
    fingerprintSha256: string
  ): Promise<
    Result<
      | { readonly state: 'authorised'; readonly device: AuthorisedDeviceRecord }
      | { readonly state: 'revoked'; readonly device: AuthorisedDeviceRecord }
      | { readonly state: 'unknown' },
      AppError
    >
  > {
    const normalized = fingerprintSha256.trim().toLowerCase();
    const res = await this.adapter.query(
      'SELECT * FROM devices WHERE is_self = 0 AND cert_fingerprint_sha256 = ? LIMIT 1',
      [normalized]
    );
    if (!res.ok) return err(res.error);
    const row = res.value[0];
    if (!row) {
      return ok({ state: 'unknown' });
    }
    const mapped = mapDeviceRow(row);
    return ok({
      state: mapped.status,
      device: mapped
    });
  }

  public async recordPeerContact(
    peerDeviceId: string,
    ip: string,
    port: number,
    markSyncCompleted: boolean = false
  ): Promise<Result<void, AppError>> {
    const now = nowUtcIso();
    const sql = markSyncCompleted
      ? `UPDATE devices
         SET last_known_ip = ?, last_known_port = ?, last_sync_at = ?, updated_at = ?
         WHERE id = ? AND is_self = 0`
      : `UPDATE devices
         SET last_known_ip = ?, last_known_port = ?, updated_at = ?
         WHERE id = ? AND is_self = 0`;
    const params = markSyncCompleted
      ? [ip, port, now, now, peerDeviceId]
      : [ip, port, now, peerDeviceId];
    return this.adapter.executeBatchTransaction([{ sql, params }]);
  }
}
