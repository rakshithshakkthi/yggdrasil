import {
  advanceLocalHlc,
  createAppError,
  createInitialHlc,
  createUuidV7,
  err,
  nowUtcIso,
  ok,
  systemLogger,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type { DevicePlatform, SyncEntityType, VersionMap } from '@yggdrasil/validation';
import type {
  DatabaseAdapter,
  LocalDeviceIdentity,
  ParameterizedSql,
  PendingSyncOperationSpec
} from './types.js';

interface LocalIdentityRow extends Record<string, unknown> {
  readonly device_id: string;
  readonly device_name: string;
  readonly platform: DevicePlatform;
  readonly cert_fingerprint_sha256: string;
  readonly next_local_seq: number;
  readonly last_hlc: string;
}

export type DatabaseChangeListener = (changedEntities: readonly SyncEntityType[]) => void;

export interface PreparedMutationPlan {
  readonly deviceId: string;
  readonly timestampUtc: string;
  readonly hlc: string;
  nextEntityVersionMap(baseVersionMap: VersionMap): VersionMap;
}

export class TransactionManager {
  private readonly adapter: DatabaseAdapter;
  private writeQueue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<DatabaseChangeListener>();

  public constructor(adapter: DatabaseAdapter) {
    this.adapter = adapter;
  }

  public subscribe(listener: DatabaseChangeListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emitChange(entities: readonly SyncEntityType[]): void {
    if (entities.length === 0) {
      return;
    }
    for (const listener of this.listeners) {
      listener(entities);
    }
  }

  public notifyEntitiesChanged(entities: readonly SyncEntityType[]): void {
    this.emitChange(entities);
  }

  public async runSerializedExclusive<T>(fn: () => Promise<T>): Promise<T> {
    return this.withSerializedWriteLock(fn);
  }

  private async withSerializedWriteLock<T>(fn: () => Promise<T>): Promise<T> {
    const previous = this.writeQueue;
    let release!: () => void;
    this.writeQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  public async ensureLocalIdentity(
    platform: DevicePlatform,
    defaultDeviceName?: string
  ): Promise<Result<LocalDeviceIdentity, AppError>> {
    return this.withSerializedWriteLock(async () => {
      const existing = await this.readIdentityUnlocked();
      if (!existing.ok) {
        return err(existing.error);
      }
      if (existing.value) {
        return ok(existing.value);
      }

      const deviceId = createUuidV7();
      const deviceName =
        defaultDeviceName ?? (platform === 'macos' ? 'MacBook Air M2' : 'Android Phone');
      const now = nowUtcIso();
      const initialHlc = createInitialHlc(deviceId);
      // Pre-M4 local placeholder fingerprint; upgraded in M4 when Keychain/AndroidKeyStore ECDSA P-256 cert is provisioned
      const placeholderFingerprint = `unpaired-local-sha256:${deviceId}`;
      const placeholderPem = `LOCAL_IDENTITY_PENDING_M4:${deviceId}`;

      const initBatch: ParameterizedSql[] = [
        {
          sql: `INSERT INTO local_identity (
                  singleton_id, device_id, device_name, platform, cert_pem,
                  cert_fingerprint_sha256, next_local_seq, last_hlc, created_at
                ) VALUES (1, ?, ?, ?, ?, ?, 1, ?, ?)`,
          params: [
            deviceId,
            deviceName,
            platform,
            placeholderPem,
            placeholderFingerprint,
            initialHlc,
            now
          ]
        },
        {
          sql: `INSERT INTO devices (
                  id, device_name, platform, is_self, cert_pem,
                  cert_fingerprint_sha256, status, paired_at, updated_at
                ) VALUES (?, ?, ?, 1, ?, ?, 'authorised', ?, ?)`,
          params: [
            deviceId,
            deviceName,
            platform,
            placeholderPem,
            placeholderFingerprint,
            now,
            now
          ]
        }
      ];

      const commit = await this.adapter.executeBatchTransaction(initBatch);
      if (!commit.ok) {
        return err(commit.error);
      }

      systemLogger.info('database', 'local_identity_initialized', {
        platform
      });

      return ok({
        deviceId,
        deviceName,
        platform,
        certFingerprintSha256: placeholderFingerprint,
        nextLocalSeq: 1,
        lastHlc: initialHlc
      });
    });
  }

  public async getLocalIdentity(): Promise<Result<LocalDeviceIdentity, AppError>> {
    const res = await this.readIdentityUnlocked();
    if (!res.ok) {
      return err(res.error);
    }
    if (!res.value) {
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'Local device identity has not been initialized yet.',
          'LOCAL_IDENTITY_MISSING',
          true
        )
      );
    }
    return ok(res.value);
  }

  private async readIdentityUnlocked(): Promise<Result<LocalDeviceIdentity | null, AppError>> {
    const queryRes = await this.adapter.query<LocalIdentityRow>(
      `SELECT device_id, device_name, platform, cert_fingerprint_sha256, next_local_seq, last_hlc
       FROM local_identity
       WHERE singleton_id = 1`
    );
    if (!queryRes.ok) {
      return err(queryRes.error);
    }
    const row = queryRes.value[0];
    if (!row) {
      return ok(null);
    }
    return ok({
      deviceId: String(row.device_id),
      deviceName: String(row.device_name),
      platform: row.platform,
      certFingerprintSha256: String(row.cert_fingerprint_sha256),
      nextLocalSeq: Number(row.next_local_seq),
      lastHlc: String(row.last_hlc)
    });
  }

  /**
   * Executes one or more domain table mutations together with their mandatory
   * `sync_changes` operation-log entries and `local_identity` sequence increment
   * inside a SINGLE atomic SQLite transaction.
   */
  public async executeAtomicMutation<TResult>(
    buildPlan: (context: PreparedMutationPlan) => Promise<
      Result<
        {
          readonly statements: readonly ParameterizedSql[];
          readonly syncOperations: readonly PendingSyncOperationSpec[];
          readonly result: TResult;
        },
        AppError
      >
    >
  ): Promise<Result<TResult, AppError>> {
    return this.withSerializedWriteLock(async () => {
      const identityRes = await this.readIdentityUnlocked();
      if (!identityRes.ok) {
        return err(identityRes.error);
      }
      const identity = identityRes.value;
      if (!identity) {
        return err(
          createAppError(
            'DATABASE_UNAVAILABLE',
            'Local database identity is not initialized.',
            'TX_IDENTITY_UNINITIALIZED',
            false
          )
        );
      }

      const timestampUtc = nowUtcIso();
      let runningHlc = advanceLocalHlc(identity.lastHlc, identity.deviceId);

      const planContext: PreparedMutationPlan = {
        deviceId: identity.deviceId,
        timestampUtc,
        hlc: runningHlc,
        nextEntityVersionMap(baseVersionMap: VersionMap): VersionMap {
          const prevCounter = baseVersionMap[identity.deviceId] ?? 0;
          return {
            ...baseVersionMap,
            [identity.deviceId]: prevCounter + 1
          };
        }
      };

      const built = await buildPlan(planContext);
      if (!built.ok) {
        return err(built.error);
      }

      const { statements, syncOperations, result } = built.value;
      if (statements.length === 0 && syncOperations.length === 0) {
        return ok(result);
      }

      let seqCursor = identity.nextLocalSeq;
      const syncStatements: ParameterizedSql[] = [];

      for (let i = 0; i < syncOperations.length; i += 1) {
        const op = syncOperations[i]!;
        if (i > 0) {
          runningHlc = advanceLocalHlc(runningHlc, identity.deviceId);
        }
        const opId = createUuidV7();
        const opSeq = seqCursor;
        seqCursor += 1;

        syncStatements.push({
          sql: `INSERT INTO sync_changes (
                  op_id, device_id, device_seq, hlc, entity_type, entity_id,
                  op_type, base_version_map, new_version_map, changed_fields,
                  created_at, applied_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          params: [
            opId,
            identity.deviceId,
            opSeq,
            runningHlc,
            op.entityType,
            op.entityId,
            op.opType,
            JSON.stringify(op.baseVersionMap),
            JSON.stringify(op.newVersionMap),
            JSON.stringify(op.changedFields),
            timestampUtc,
            timestampUtc
          ]
        });
      }

      const identityUpdateStatement: ParameterizedSql = {
        sql: `UPDATE local_identity
              SET next_local_seq = ?, last_hlc = ?
              WHERE singleton_id = 1 AND next_local_seq = ?`,
        params: [seqCursor, runningHlc, identity.nextLocalSeq]
      };

      const fullBatch: ParameterizedSql[] = [
        ...statements,
        ...syncStatements,
        identityUpdateStatement
      ];

      const commitRes = await this.adapter.executeBatchTransaction(fullBatch);
      if (!commitRes.ok) {
        return err(commitRes.error);
      }

      const affectedTypes = Array.from(new Set(syncOperations.map((op) => op.entityType)));
      this.emitChange(affectedTypes);

      return ok(result);
    });
  }
}
