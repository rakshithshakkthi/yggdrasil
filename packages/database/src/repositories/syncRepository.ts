import {
  createAppError,
  createUuidV7,
  err,
  nowUtcIso,
  ok,
  receiveRemoteHlc,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type {
  DevicePlatform,
  SyncChangeRecord,
  SyncEntityType,
  SyncOperationType,
  VersionMap
} from '@yggdrasil/validation';
import {
  SYNC_ENTITY_REGISTRY,
  isSupportedSyncEntityType,
  isValidSqlValue,
  normalizeChangedFieldsPayload,
  validateChangedFieldsPayload
} from '../syncEntityRegistry.js';
import {
  evaluateRemoteOperation,
  mergeVersionMaps
} from '../syncMerge.js';
import type { TransactionManager } from '../transactionManager.js';
import type { DatabaseAdapter, SqlPrimitive } from '../types.js';
import { parseVersionMapJson } from './helpers.js';

export type SyncSeqVector = Record<string, number>;

export type SyncConflictType =
  | 'concurrent_field_edit'
  | 'edit_vs_delete'
  | 'incompatible_operation';

export type ConflictResolutionChoice =
  | 'keep_macos'
  | 'keep_android'
  | 'custom_merge'
  | 'confirm_delete'
  | 'restore_edited';

export interface SyncConflictRecord {
  readonly id: string;
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly conflictType: SyncConflictType;
  readonly status: 'open' | 'resolved';
  readonly triggerOpId: string;
  readonly localDeviceId: string;
  readonly remoteDeviceId: string;
  readonly localTimestamp: string;
  readonly remoteTimestamp: string;
  readonly conflictingFields: readonly string[];
  readonly localSnapshot: Record<string, unknown>;
  readonly remoteSnapshot: Record<string, unknown>;
  readonly resolutionChoice: ConflictResolutionChoice | null;
  readonly resolvedByOpId: string | null;
  readonly resolvedAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SyncSessionRecord {
  readonly id: string;
  readonly peerDeviceId: string;
  readonly direction: 'initiated' | 'accepted';
  readonly transportMode: 'mdns' | 'manual_ip';
  readonly status: 'in_progress' | 'completed' | 'interrupted' | 'failed';
  readonly opsSent: number;
  readonly opsReceived: number;
  readonly conflictsCreated: number;
  readonly errorCode: string | null;
  readonly errorSummary: string | null;
  readonly startedAt: string;
  readonly completedAt: string | null;
}

export interface IncomingSyncOperation {
  readonly opId: string;
  readonly deviceId: string;
  readonly deviceSeq: number;
  readonly hlc: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly opType: SyncOperationType;
  readonly baseVersionMap: VersionMap;
  readonly newVersionMap: VersionMap;
  readonly changedFields: Record<string, unknown>;
  readonly createdAt: string;
}

export interface ApplyBatchResult {
  readonly appliedCount: number;
  readonly duplicateCount: number;
  readonly conflictsCreated: number;
  readonly appliedThroughVector: SyncSeqVector;
}

export interface TombstoneGcResult {
  readonly deletedRowsCount: number;
  readonly skippedReason: string | null;
}

function safeParseJsonObject(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string') return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return {};
  } catch {
    return {};
  }
}

function safeParseStringArray(raw: unknown): readonly string[] {
  if (typeof raw !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function mapConflictRow(row: Record<string, unknown>): SyncConflictRecord {
  return {
    id: String(row['id']),
    entityType: String(row['entity_type']) as SyncEntityType,
    entityId: String(row['entity_id']),
    conflictType: String(row['conflict_type']) as SyncConflictType,
    status: String(row['status']) as 'open' | 'resolved',
    triggerOpId: String(row['trigger_op_id']),
    localDeviceId: String(row['local_device_id']),
    remoteDeviceId: String(row['remote_device_id']),
    localTimestamp: String(row['local_timestamp']),
    remoteTimestamp: String(row['remote_timestamp']),
    conflictingFields: safeParseStringArray(row['conflicting_fields_json']),
    localSnapshot: safeParseJsonObject(row['local_snapshot_json']),
    remoteSnapshot: safeParseJsonObject(row['remote_snapshot_json']),
    resolutionChoice:
      row['resolution_choice'] === null
        ? null
        : (String(row['resolution_choice']) as ConflictResolutionChoice),
    resolvedByOpId:
      row['resolved_by_op_id'] === null ? null : String(row['resolved_by_op_id']),
    resolvedAt: row['resolved_at'] === null ? null : String(row['resolved_at']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at'])
  };
}

function mapSessionRow(row: Record<string, unknown>): SyncSessionRecord {
  return {
    id: String(row['id']),
    peerDeviceId: String(row['peer_device_id']),
    direction: String(row['direction']) as 'initiated' | 'accepted',
    transportMode: String(row['transport_mode']) as 'mdns' | 'manual_ip',
    status: String(row['status']) as 'in_progress' | 'completed' | 'interrupted' | 'failed',
    opsSent: Number(row['ops_sent']),
    opsReceived: Number(row['ops_received']),
    conflictsCreated: Number(row['conflicts_created']),
    errorCode: row['error_code'] === null ? null : String(row['error_code']),
    errorSummary: row['error_summary'] === null ? null : String(row['error_summary']),
    startedAt: String(row['started_at']),
    completedAt: row['completed_at'] === null ? null : String(row['completed_at'])
  };
}

function mapSyncChangeRow(row: Record<string, unknown>): SyncChangeRecord {
  return {
    opId: String(row['op_id']),
    deviceId: String(row['device_id']),
    deviceSeq: Number(row['device_seq']),
    hlc: String(row['hlc']),
    entityType: String(row['entity_type']) as SyncEntityType,
    entityId: String(row['entity_id']),
    opType: String(row['op_type']) as SyncOperationType,
    baseVersionMap: parseVersionMapJson(row['base_version_map']),
    newVersionMap: parseVersionMapJson(row['new_version_map']),
    changedFieldsJson: String(row['changed_fields']),
    createdAt: String(row['created_at']),
    appliedAt: String(row['applied_at'])
  };
}

export class SyncRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  public async getMaxSeqVector(): Promise<Result<SyncSeqVector, AppError>> {
    const res = await this.adapter.query<{
      readonly device_id: string;
      readonly max_seq: number;
    }>('SELECT device_id, MAX(device_seq) AS max_seq FROM sync_changes GROUP BY device_id');
    if (!res.ok) return err(res.error);
    const vector: SyncSeqVector = {};
    for (const row of res.value) {
      vector[String(row.device_id)] = Number(row.max_seq);
    }
    return ok(vector);
  }

  public async getAckVectorForPeer(peerDeviceId: string): Promise<Result<SyncSeqVector, AppError>> {
    const res = await this.adapter.query<{
      readonly origin_device_id: string;
      readonly acked_seq: number;
    }>(
      'SELECT origin_device_id, acked_seq FROM sync_acknowledgements WHERE peer_device_id = ?',
      [peerDeviceId]
    );
    if (!res.ok) return err(res.error);
    const vector: SyncSeqVector = {};
    for (const row of res.value) {
      vector[String(row.origin_device_id)] = Number(row.acked_seq);
    }
    return ok(vector);
  }

  public async upsertAckVector(
    peerDeviceId: string,
    ackVector: SyncSeqVector
  ): Promise<Result<void, AppError>> {
    const entries = Object.entries(ackVector).filter(
      ([, seq]) => Number.isInteger(seq) && seq >= 0
    );
    if (entries.length === 0) return ok(undefined);

    const now = nowUtcIso();
    return this.adapter.executeBatchTransaction(
      entries.map(([originDeviceId, seq]) => ({
        sql: `INSERT INTO sync_acknowledgements (peer_device_id, origin_device_id, acked_seq, updated_at)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(peer_device_id, origin_device_id) DO UPDATE SET
                acked_seq = MAX(sync_acknowledgements.acked_seq, excluded.acked_seq),
                updated_at = excluded.updated_at`,
        params: [peerDeviceId, originDeviceId, seq, now]
      }))
    );
  }

  /**
   * Lists operations across all origin devices strictly newer than `sinceVector`,
   * ordered deterministically by (device_id, device_seq) for resumable batch pulls/pushes.
   */
  public async listOperationsSinceVector(
    sinceVector: SyncSeqVector,
    limit: number = 200
  ): Promise<
    Result<
      {
        readonly operations: readonly IncomingSyncOperation[];
        readonly hasMore: boolean;
      },
      AppError
    >
  > {
    const safeLimit = Math.max(1, Math.min(limit, 500));
    const originsRes = await this.adapter.query<{ readonly device_id: string }>(
      'SELECT DISTINCT device_id FROM sync_changes ORDER BY device_id ASC'
    );
    if (!originsRes.ok) return err(originsRes.error);

    const collected: SyncChangeRecord[] = [];
    let hasMore = false;

    for (const originRow of originsRes.value) {
      const originId = String(originRow.device_id);
      const afterSeq = sinceVector[originId] ?? 0;
      const remaining = safeLimit - collected.length;
      if (remaining <= 0) {
        // Check if this origin has any pending operations
        const probe = await this.adapter.query<{ readonly c: number }>(
          'SELECT COUNT(*) AS c FROM sync_changes WHERE device_id = ? AND device_seq > ?',
          [originId, afterSeq]
        );
        if (probe.ok && Number(probe.value[0]?.c ?? 0) > 0) {
          hasMore = true;
          break;
        }
        continue;
      }

      const rowsRes = await this.adapter.query(
        `SELECT * FROM sync_changes
         WHERE device_id = ? AND device_seq > ?
         ORDER BY device_seq ASC
         LIMIT ?`,
        [originId, afterSeq, remaining + 1]
      );
      if (!rowsRes.ok) return err(rowsRes.error);

      if (rowsRes.value.length > remaining) {
        hasMore = true;
        for (let i = 0; i < remaining; i += 1) {
          collected.push(mapSyncChangeRow(rowsRes.value[i]!));
        }
        break;
      }

      for (const r of rowsRes.value) {
        collected.push(mapSyncChangeRow(r));
      }
    }

    const operations: IncomingSyncOperation[] = collected.map((rec) => ({
      opId: rec.opId,
      deviceId: rec.deviceId,
      deviceSeq: rec.deviceSeq,
      hlc: rec.hlc,
      entityType: rec.entityType,
      entityId: rec.entityId,
      opType: rec.opType,
      baseVersionMap: rec.baseVersionMap,
      newVersionMap: rec.newVersionMap,
      changedFields: safeParseJsonObject(rec.changedFieldsJson),
      createdAt: rec.createdAt
    }));

    return ok({ operations, hasMore });
  }

  public async countPendingLocalOperations(peerDeviceId: string | null): Promise<number> {
    const idRes = await this.txManager.getLocalIdentity();
    if (!idRes.ok) return 0;
    const selfId = idRes.value.deviceId;
    let ackedSeq = 0;
    if (peerDeviceId) {
      const ackRes = await this.getAckVectorForPeer(peerDeviceId);
      if (ackRes.ok) {
        ackedSeq = ackRes.value[selfId] ?? 0;
      }
    }
    const countRes = await this.adapter.query<{ readonly c: number }>(
      'SELECT COUNT(*) AS c FROM sync_changes WHERE device_id = ? AND device_seq > ?',
      [selfId, ackedSeq]
    );
    return countRes.ok ? Number(countRes.value[0]?.c ?? 0) : 0;
  }

  /**
   * Applies an incoming batch of remote operations inside a single serialized
   * interactive SQLite transaction:
   * - Idempotent by `op_id`
   * - Advances local HLC with 24h drift guard
   * - Evaluates deterministic 3-way field merge & conflict detection
   * - Isolates invalid/corrupted operations via SQLite SAVEPOINT into `incompatible_operation`
   * - Persists `sync_acknowledgements` atomically with the applied operations
   */
  public async applyIncomingOperationsBatch(
    peerDeviceId: string,
    operations: readonly IncomingSyncOperation[]
  ): Promise<Result<ApplyBatchResult, AppError>> {
    return this.txManager.runSerializedExclusive(async () => {
      const changedEntities = new Set<SyncEntityType>();

      const txOutcome = await this.adapter.withInteractiveTransaction(async (tx) => {
        const idRes = await tx.query<{
          readonly device_id: string;
          readonly platform: DevicePlatform;
          readonly last_hlc: string;
        }>('SELECT device_id, platform, last_hlc FROM local_identity WHERE singleton_id = 1');
        if (!idRes.ok || !idRes.value[0]) {
          return err(
            createAppError(
              'DATABASE_UNAVAILABLE',
              'Local device identity is unavailable.',
              'SYNC_APPLY_IDENTITY_MISSING'
            )
          );
        }

        const localDeviceId = String(idRes.value[0].device_id);
        let runningHlc = String(idRes.value[0].last_hlc);
        const now = nowUtcIso();

        let appliedCount = 0;
        let duplicateCount = 0;
        let conflictsCreated = 0;
        const appliedThroughVector: SyncSeqVector = {};

        for (let idx = 0; idx < operations.length; idx += 1) {
          const op = operations[idx]!;
          const prevSeq = appliedThroughVector[op.deviceId] ?? 0;
          if (op.deviceSeq > prevSeq) {
            appliedThroughVector[op.deviceId] = op.deviceSeq;
          }

          // Rule 1: Strict idempotency by globally unique op_id
          const dupRes = await tx.query<{ readonly op_id: string }>(
            'SELECT op_id FROM sync_changes WHERE op_id = ? LIMIT 1',
            [op.opId]
          );
          if (!dupRes.ok) return err(dupRes.error);
          if (dupRes.value[0]) {
            duplicateCount += 1;
            continue;
          }

          // Advance Hybrid Logical Clock with 24h drift guard
          const hlcRes = receiveRemoteHlc(runningHlc, op.hlc, localDeviceId);
          if (hlcRes.ok) {
            runningHlc = hlcRes.value;
          }

          // Record incoming operation in sync_changes first (so trigger_op_id FK works if conflict arises)
          const insertOpRes = await tx.execute(
            `INSERT INTO sync_changes (
               op_id, device_id, device_seq, hlc, entity_type, entity_id,
               op_type, base_version_map, new_version_map, changed_fields,
               created_at, applied_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              op.opId,
              op.deviceId,
              op.deviceSeq,
              op.hlc,
              op.entityType,
              op.entityId,
              op.opType,
              JSON.stringify(op.baseVersionMap),
              JSON.stringify(op.newVersionMap),
              JSON.stringify(op.changedFields),
              op.createdAt,
              now
            ]
          );
          if (!insertOpRes.ok) return err(insertOpRes.error);

          // Rule 5E: Validate entity type and payload columns
          if (!isSupportedSyncEntityType(op.entityType)) {
            await this.insertConflictRow(tx, {
              entityType: 'tasks',
              entityId: op.entityId,
              conflictType: 'incompatible_operation',
              triggerOpId: op.opId,
              localDeviceId,
              remoteDeviceId: op.deviceId,
              localTimestamp: now,
              remoteTimestamp: op.createdAt,
              conflictingFields: ['entity_type'],
              localSnapshot: {},
              remoteSnapshot: { entityType: op.entityType, changedFields: op.changedFields },
              now
            });
            conflictsCreated += 1;
            continue;
          }

          const entityType = op.entityType;
          const normalizedChangedFields = normalizeChangedFieldsPayload(op.changedFields);
          const payloadCheck = validateChangedFieldsPayload(
            entityType,
            op.opType,
            normalizedChangedFields
          );
          if (!payloadCheck.ok) {
            await this.insertConflictRow(tx, {
              entityType,
              entityId: op.entityId,
              conflictType: 'incompatible_operation',
              triggerOpId: op.opId,
              localDeviceId,
              remoteDeviceId: op.deviceId,
              localTimestamp: now,
              remoteTimestamp: op.createdAt,
              conflictingFields: ['payload'],
              localSnapshot: {},
              remoteSnapshot: { reason: payloadCheck.reason, changedFields: op.changedFields },
              now
            });
            conflictsCreated += 1;
            continue;
          }

          const spec = SYNC_ENTITY_REGISTRY[entityType];
          const localRowRes = await tx.query(
            `SELECT * FROM ${spec.tableName} WHERE id = ? LIMIT 1`,
            [op.entityId]
          );
          if (!localRowRes.ok) return err(localRowRes.error);
          const localRow = localRowRes.value[0] ?? null;

          // Deterministic Growth Deduplication (SYNC_PROTOCOL.md Rule 2)
          if (!localRow && op.opType === 'create' && spec.dedupeUniqueColumn) {
            const dedupeVal = normalizedChangedFields[spec.dedupeUniqueColumn];
            if (isValidSqlValue(dedupeVal) && dedupeVal !== null) {
              const dupRowRes = await tx.query(
                `SELECT * FROM ${spec.tableName} WHERE ${spec.dedupeUniqueColumn} = ? LIMIT 1`,
                [dedupeVal]
              );
              if (dupRowRes.ok && dupRowRes.value[0]) {
                const existingDedupeRow = dupRowRes.value[0];
                const mergedVm = mergeVersionMaps(
                  parseVersionMapJson(existingDedupeRow['version_map']),
                  op.newVersionMap
                );
                await tx.execute(
                  `UPDATE ${spec.tableName} SET version_map = ?, updated_at = ? WHERE id = ?`,
                  [JSON.stringify(mergedVm), now, String(existingDedupeRow['id'])]
                );
                appliedCount += 1;
                changedEntities.add(entityType);
                continue;
              }
            }
          }

          const localVm = localRow ? parseVersionMapJson(localRow['version_map']) : {};

          // Reconstruct local concurrent fields modified since remote's baseVersionMap
          const localConcurrentFields = new Set<string>();
          let localLastHlc = '';
          if (localRow) {
            const localOpsRes = await tx.query<{
              readonly hlc: string;
              readonly new_version_map: string;
              readonly changed_fields: string;
            }>(
              `SELECT hlc, new_version_map, changed_fields
               FROM sync_changes
               WHERE entity_type = ? AND entity_id = ? AND device_id = ? AND op_id != ?
               ORDER BY device_seq ASC`,
              [entityType, op.entityId, localDeviceId, op.opId]
            );
            if (!localOpsRes.ok) return err(localOpsRes.error);

            const remoteSeenLocalCounter = op.baseVersionMap[localDeviceId] ?? 0;
            for (const lo of localOpsRes.value) {
              if (String(lo.hlc) > localLastHlc) {
                localLastHlc = String(lo.hlc);
              }
              const loNewVm = parseVersionMapJson(lo.new_version_map);
              const loCounter = loNewVm[localDeviceId] ?? 0;
              if (loCounter > remoteSeenLocalCounter) {
                const parsedFields = safeParseJsonObject(lo.changed_fields);
                for (const key of Object.keys(parsedFields)) {
                  localConcurrentFields.add(key);
                }
              }
            }
          }

          const decision = evaluateRemoteOperation({
            localRow,
            localVersionMap: localVm,
            localLastHlc,
            localConcurrentChangedFields: localConcurrentFields,
            remoteOpType: op.opType,
            remoteBaseVersionMap: op.baseVersionMap,
            remoteNewVersionMap: op.newVersionMap,
            remoteHlc: op.hlc,
            remoteChangedFields: normalizedChangedFields
          });

          const savepointName = `sp_sync_op_${idx}`;
          const spStart = await tx.execute(`SAVEPOINT ${savepointName}`);
          if (!spStart.ok) return err(spStart.error);

          let sqlApplyRes: Result<void, AppError> = ok(undefined);

          if (decision.kind === 'apply_create') {
            sqlApplyRes = await this.executeEntityInsert(
              tx,
              entityType,
              op.entityId,
              normalizedChangedFields,
              op.deviceId,
              op.createdAt,
              decision.mergedVersionMap
            );
          } else if (decision.kind === 'apply_causal_successor') {
            sqlApplyRes = await this.executeEntityUpdate(
              tx,
              entityType,
              op.entityId,
              decision.fieldsToApply,
              op.deviceId,
              op.createdAt,
              decision.mergedVersionMap,
              Number(localRow!['version']) + 1
            );
            if (sqlApplyRes.ok && decision.autoResolveOpenConflicts) {
              await tx.execute(
                `UPDATE sync_conflicts
                 SET status = 'resolved', resolved_by_op_id = ?, resolved_at = ?, updated_at = ?
                 WHERE entity_type = ? AND entity_id = ? AND status = 'open'`,
                [op.opId, now, now, entityType, op.entityId]
              );
            }
          } else if (decision.kind === 'auto_merge_disjoint') {
            sqlApplyRes = await this.executeEntityUpdate(
              tx,
              entityType,
              op.entityId,
              decision.fieldsToApply,
              op.deviceId,
              op.createdAt,
              decision.mergedVersionMap,
              Number(localRow!['version']) + 1
            );
          } else if (
            decision.kind === 'conflict_field_edit' ||
            decision.kind === 'conflict_edit_vs_delete'
          ) {
            sqlApplyRes = await this.executeEntityUpdate(
              tx,
              entityType,
              op.entityId,
              decision.provisionalFieldsToApply,
              op.deviceId,
              op.createdAt,
              decision.mergedVersionMap,
              Number(localRow!['version']) + 1
            );
            if (sqlApplyRes.ok) {
              const remoteSnapshot: Record<string, unknown> = {
                ...localRow!,
                ...normalizedChangedFields
              };
              await this.insertConflictRow(tx, {
                entityType,
                entityId: op.entityId,
                conflictType:
                  decision.kind === 'conflict_edit_vs_delete'
                    ? 'edit_vs_delete'
                    : 'concurrent_field_edit',
                triggerOpId: op.opId,
                localDeviceId,
                remoteDeviceId: op.deviceId,
                localTimestamp: String(localRow!['updated_at'] ?? now),
                remoteTimestamp: op.createdAt,
                conflictingFields: decision.conflictingFields,
                localSnapshot: localRow!,
                remoteSnapshot,
                now
              });
              conflictsCreated += 1;
            }
          }

          if (!sqlApplyRes.ok) {
            // Isolate corrupted / FK-violating operation without aborting valid ops in this batch
            await tx.execute(`ROLLBACK TO SAVEPOINT ${savepointName}`);
            await tx.execute(`RELEASE SAVEPOINT ${savepointName}`);
            await this.insertConflictRow(tx, {
              entityType,
              entityId: op.entityId,
              conflictType: 'incompatible_operation',
              triggerOpId: op.opId,
              localDeviceId,
              remoteDeviceId: op.deviceId,
              localTimestamp: now,
              remoteTimestamp: op.createdAt,
              conflictingFields: ['constraint'],
              localSnapshot: localRow ?? {},
              remoteSnapshot: {
                error: sqlApplyRes.error.diagnosticCode,
                changedFields: op.changedFields
              },
              now
            });
            conflictsCreated += 1;
            continue;
          }

          await tx.execute(`RELEASE SAVEPOINT ${savepointName}`);
          appliedCount += 1;
          changedEntities.add(entityType);
        }

        // Update local HLC and durable peer acknowledgements in the same transaction
        const hlcUpd = await tx.execute(
          'UPDATE local_identity SET last_hlc = ? WHERE singleton_id = 1',
          [runningHlc]
        );
        if (!hlcUpd.ok) return err(hlcUpd.error);

        for (const [originDeviceId, seq] of Object.entries(appliedThroughVector)) {
          const ackUpd = await tx.execute(
            `INSERT INTO sync_acknowledgements (peer_device_id, origin_device_id, acked_seq, updated_at)
             VALUES (?, ?, ?, ?)
             ON CONFLICT(peer_device_id, origin_device_id) DO UPDATE SET
               acked_seq = MAX(sync_acknowledgements.acked_seq, excluded.acked_seq),
               updated_at = excluded.updated_at`,
            [peerDeviceId, originDeviceId, seq, now]
          );
          if (!ackUpd.ok) return err(ackUpd.error);
        }

        return ok({
          appliedCount,
          duplicateCount,
          conflictsCreated,
          appliedThroughVector
        });
      });

      if (txOutcome.ok && changedEntities.size > 0) {
        this.txManager.notifyEntitiesChanged(Array.from(changedEntities));
      }

      return txOutcome;
    });
  }

  private async executeEntityInsert(
    tx: { execute(sql: string, params?: readonly SqlPrimitive[]): Promise<Result<unknown, AppError>> },
    entityType: SyncEntityType,
    entityId: string,
    changedFields: Record<string, unknown>,
    originDeviceId: string,
    timestampUtc: string,
    versionMap: VersionMap
  ): Promise<Result<void, AppError>> {
    const spec = SYNC_ENTITY_REGISTRY[entityType];
    const cols: string[] = ['id'];
    const vals: SqlPrimitive[] = [entityId];

    for (const col of spec.mutableColumns) {
      if (col in changedFields && changedFields[col] !== undefined) {
        cols.push(col);
        vals.push(changedFields[col] as SqlPrimitive);
      }
    }

    if (entityType === 'app_settings' && !cols.includes('scope')) {
      cols.push('scope');
      vals.push('synced');
    }

    cols.push(
      'created_at',
      'updated_at',
      'created_by_device',
      'updated_by_device',
      'version',
      'version_map',
      'deleted_at'
    );
    vals.push(
      timestampUtc,
      timestampUtc,
      originDeviceId,
      originDeviceId,
      1,
      JSON.stringify(versionMap),
      (changedFields['deleted_at'] as SqlPrimitive | undefined) ?? null
    );

    const placeholders = cols.map(() => '?').join(', ');
    const res = await tx.execute(
      `INSERT INTO ${spec.tableName} (${cols.join(', ')}) VALUES (${placeholders})`,
      vals
    );
    return res.ok ? ok(undefined) : err(res.error);
  }

  private async executeEntityUpdate(
    tx: { execute(sql: string, params?: readonly SqlPrimitive[]): Promise<Result<unknown, AppError>> },
    entityType: SyncEntityType,
    entityId: string,
    fieldsToApply: Record<string, unknown>,
    originDeviceId: string,
    timestampUtc: string,
    versionMap: VersionMap,
    nextVersion: number
  ): Promise<Result<void, AppError>> {
    const spec = SYNC_ENTITY_REGISTRY[entityType];
    const allowed = new Set<string>([...spec.mutableColumns, 'deleted_at']);
    const assignments: string[] = [];
    const params: SqlPrimitive[] = [];

    for (const [col, val] of Object.entries(fieldsToApply)) {
      if (allowed.has(col) && isValidSqlValue(val)) {
        assignments.push(`${col} = ?`);
        params.push(val);
      }
    }

    assignments.push(
      'updated_at = ?',
      'updated_by_device = ?',
      'version = ?',
      'version_map = ?'
    );
    params.push(timestampUtc, originDeviceId, nextVersion, JSON.stringify(versionMap), entityId);

    const res = await tx.execute(
      `UPDATE ${spec.tableName} SET ${assignments.join(', ')} WHERE id = ?`,
      params
    );
    return res.ok ? ok(undefined) : err(res.error);
  }

  private async insertConflictRow(
    tx: { execute(sql: string, params?: readonly SqlPrimitive[]): Promise<Result<unknown, AppError>> },
    input: {
      readonly entityType: SyncEntityType;
      readonly entityId: string;
      readonly conflictType: SyncConflictType;
      readonly triggerOpId: string;
      readonly localDeviceId: string;
      readonly remoteDeviceId: string;
      readonly localTimestamp: string;
      readonly remoteTimestamp: string;
      readonly conflictingFields: readonly string[];
      readonly localSnapshot: Record<string, unknown>;
      readonly remoteSnapshot: Record<string, unknown>;
      readonly now: string;
    }
  ): Promise<void> {
    await tx.execute(
      `INSERT INTO sync_conflicts (
         id, entity_type, entity_id, conflict_type, status, trigger_op_id,
         local_device_id, remote_device_id, local_timestamp, remote_timestamp,
         conflicting_fields_json, local_snapshot_json, remote_snapshot_json,
         resolution_choice, resolved_by_op_id, resolved_at, created_at, updated_at
       ) VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      [
        createUuidV7(),
        input.entityType,
        input.entityId,
        input.conflictType,
        input.triggerOpId,
        input.localDeviceId,
        input.remoteDeviceId,
        input.localTimestamp,
        input.remoteTimestamp,
        JSON.stringify(input.conflictingFields),
        JSON.stringify(input.localSnapshot),
        JSON.stringify(input.remoteSnapshot),
        input.now,
        input.now
      ]
    );
  }

  public async listConflicts(
    status?: 'open' | 'resolved'
  ): Promise<Result<readonly SyncConflictRecord[], AppError>> {
    const sql = status
      ? 'SELECT * FROM sync_conflicts WHERE status = ? ORDER BY created_at DESC'
      : 'SELECT * FROM sync_conflicts ORDER BY status ASC, created_at DESC';
    const res = await this.adapter.query(sql, status ? [status] : []);
    if (!res.ok) return err(res.error);
    return ok(res.value.map(mapConflictRow));
  }

  public async countOpenConflicts(): Promise<number> {
    const res = await this.adapter.query<{ readonly c: number }>(
      "SELECT COUNT(*) AS c FROM sync_conflicts WHERE status = 'open'"
    );
    return res.ok ? Number(res.value[0]?.c ?? 0) : 0;
  }

  /**
   * Resolves an open sync conflict and emits a synchronisable `resolve_conflict`
   * operation whose version_map causally dominates both conflicting branches.
   */
  public async resolveConflict(
    conflictId: string,
    choice: ConflictResolutionChoice,
    customFields?: Record<string, string | number | null>
  ): Promise<Result<SyncConflictRecord, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const cRes = await this.adapter.query('SELECT * FROM sync_conflicts WHERE id = ? LIMIT 1', [
        conflictId
      ]);
      if (!cRes.ok) return err(cRes.error);
      const cRow = cRes.value[0];
      if (!cRow) {
        return err(createAppError('NOT_FOUND', 'Conflict record not found.', 'CONFLICT_NOT_FOUND'));
      }
      const conflict = mapConflictRow(cRow);
      if (conflict.status === 'resolved') {
        return ok({ statements: [], syncOperations: [], result: conflict });
      }

      const idRes = await this.adapter.query<{ readonly platform: DevicePlatform }>(
        'SELECT platform FROM local_identity WHERE singleton_id = 1'
      );
      const localPlatform: DevicePlatform =
        idRes.ok && idRes.value[0] ? idRes.value[0].platform : 'macos';

      const spec = SYNC_ENTITY_REGISTRY[conflict.entityType];
      const entityRes = await this.adapter.query(
        `SELECT * FROM ${spec.tableName} WHERE id = ? LIMIT 1`,
        [conflict.entityId]
      );
      if (!entityRes.ok) return err(entityRes.error);
      const entityRow = entityRes.value[0] ?? null;

      // For incompatible_operation without an existing entity row, simply mark resolved
      if (conflict.conflictType === 'incompatible_operation' && !entityRow) {
        const resolvedRecord: SyncConflictRecord = {
          ...conflict,
          status: 'resolved',
          resolutionChoice: choice,
          resolvedAt: plan.timestampUtc,
          updatedAt: plan.timestampUtc
        };
        return ok({
          statements: [
            {
              sql: `UPDATE sync_conflicts
                    SET status = 'resolved', resolution_choice = ?, resolved_at = ?, updated_at = ?
                    WHERE id = ?`,
              params: [choice, plan.timestampUtc, plan.timestampUtc, conflictId]
            }
          ],
          syncOperations: [],
          result: resolvedRecord
        });
      }

      if (!entityRow) {
        return err(
          createAppError('NOT_FOUND', 'Target entity for conflict was not found.', 'CONFLICT_ENTITY_MISSING')
        );
      }

      const macSnapshot =
        localPlatform === 'macos' ? conflict.localSnapshot : conflict.remoteSnapshot;
      const androidSnapshot =
        localPlatform === 'android' ? conflict.localSnapshot : conflict.remoteSnapshot;

      const resolvedFields: Record<string, unknown> = {};
      const allowed = new Set<string>([...spec.mutableColumns, 'deleted_at']);

      if (choice === 'confirm_delete') {
        resolvedFields['deleted_at'] = plan.timestampUtc;
      } else if (choice === 'restore_edited') {
        const editedSource =
          conflict.localSnapshot['deleted_at'] === null
            ? conflict.localSnapshot
            : conflict.remoteSnapshot;
        for (const col of spec.mutableColumns) {
          if (col in editedSource && isValidSqlValue(editedSource[col])) {
            resolvedFields[col] = editedSource[col];
          }
        }
        resolvedFields['deleted_at'] = null;
      } else if (choice === 'keep_macos') {
        for (const field of conflict.conflictingFields) {
          if (allowed.has(field) && field in macSnapshot && isValidSqlValue(macSnapshot[field])) {
            resolvedFields[field] = macSnapshot[field];
          }
        }
      } else if (choice === 'keep_android') {
        for (const field of conflict.conflictingFields) {
          if (
            allowed.has(field) &&
            field in androidSnapshot &&
            isValidSqlValue(androidSnapshot[field])
          ) {
            resolvedFields[field] = androidSnapshot[field];
          }
        }
      } else if (choice === 'custom_merge') {
        if (!customFields || Object.keys(customFields).length === 0) {
          return err(
            createAppError(
              'VALIDATION_ERROR',
              'Custom merge requires at least one resolved field value.',
              'CUSTOM_MERGE_EMPTY'
            )
          );
        }
        for (const [k, v] of Object.entries(customFields)) {
          if (allowed.has(k) && isValidSqlValue(v)) {
            resolvedFields[k] = v;
          }
        }
      }

      const currentVm = parseVersionMapJson(entityRow['version_map']);
      const nextVm = plan.nextEntityVersionMap(currentVm);
      const nextVersion = Number(entityRow['version']) + 1;

      const assignments: string[] = [];
      const params: SqlPrimitive[] = [];
      for (const [col, val] of Object.entries(resolvedFields)) {
        assignments.push(`${col} = ?`);
        params.push(val as SqlPrimitive);
      }
      assignments.push(
        'updated_at = ?',
        'updated_by_device = ?',
        'version = ?',
        'version_map = ?'
      );
      params.push(
        plan.timestampUtc,
        plan.deviceId,
        nextVersion,
        JSON.stringify(nextVm),
        conflict.entityId
      );

      const resolvedRecord: SyncConflictRecord = {
        ...conflict,
        status: 'resolved',
        resolutionChoice: choice,
        resolvedAt: plan.timestampUtc,
        updatedAt: plan.timestampUtc
      };

      return ok({
        statements: [
          {
            sql: `UPDATE ${spec.tableName} SET ${assignments.join(', ')} WHERE id = ?`,
            params
          },
          {
            sql: `UPDATE sync_conflicts
                  SET status = 'resolved', resolution_choice = ?, resolved_at = ?, updated_at = ?
                  WHERE id = ?`,
            params: [choice, plan.timestampUtc, plan.timestampUtc, conflictId]
          }
        ],
        syncOperations: [
          {
            entityType: conflict.entityType,
            entityId: conflict.entityId,
            opType: 'resolve_conflict',
            baseVersionMap: currentVm,
            newVersionMap: nextVm,
            changedFields: resolvedFields
          }
        ],
        result: resolvedRecord
      });
    });
  }

  /**
   * Safe Tombstone Garbage Collector enforcing all 3 SYNC_PROTOCOL.md Section 7 gates:
   * 1. Authorised peer exists and has acknowledged the delete operation's (device_id, device_seq).
   * 2. No 'open' sync_conflicts reference the entity.
   * 3. At least `retentionDays` (default 90) have elapsed since `deleted_at`.
   */
  public async runTombstoneGarbageCollection(
    retentionDays: number = 90,
    nowUtcIsoOverride?: string
  ): Promise<Result<TombstoneGcResult, AppError>> {
    const peerRes = await this.adapter.query<{ readonly id: string }>(
      "SELECT id FROM devices WHERE is_self = 0 AND status = 'authorised'"
    );
    if (!peerRes.ok) return err(peerRes.error);
    if (peerRes.value.length === 0) {
      return ok({
        deletedRowsCount: 0,
        skippedReason: 'No paired peer device yet; tombstones retained for future initial sync.'
      });
    }

    const peerIds = peerRes.value.map((r) => String(r.id));
    const nowMs = Date.parse(nowUtcIsoOverride ?? nowUtcIso());
    const cutoffIso = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000).toISOString();

    let totalDeleted = 0;

    // Delete leaf tables before parent tables to respect FK constraints
    const gcOrder: readonly SyncEntityType[] = [
      'xp_transactions',
      'achievements',
      'growth_events',
      'exercise_entries',
      'workout_sessions',
      'running_sessions',
      'session_problems',
      'coding_problems',
      'coding_sessions',
      'academic_tasks',
      'subjects',
      'semesters',
      'tasks',
      'app_settings'
    ];

    for (const entityType of gcOrder) {
      const candidatesRes = await this.adapter.query<{ readonly id: string }>(
        `SELECT id FROM ${entityType} WHERE deleted_at IS NOT NULL AND deleted_at <= ?`,
        [cutoffIso]
      );
      if (!candidatesRes.ok) return err(candidatesRes.error);

      for (const row of candidatesRes.value) {
        const entityId = String(row.id);

        // Gate 2: Must have zero open conflicts
        const openConflictRes = await this.adapter.query<{ readonly c: number }>(
          "SELECT COUNT(*) AS c FROM sync_conflicts WHERE entity_type = ? AND entity_id = ? AND status = 'open'",
          [entityType, entityId]
        );
        if (!openConflictRes.ok || Number(openConflictRes.value[0]?.c ?? 0) > 0) {
          continue;
        }

        // Gate 1: Every authorised peer must have acked the latest delete op for this entity
        const delOpRes = await this.adapter.query<{
          readonly device_id: string;
          readonly device_seq: number;
        }>(
          `SELECT device_id, device_seq FROM sync_changes
           WHERE entity_type = ? AND entity_id = ? AND op_type = 'delete'
           ORDER BY device_seq DESC LIMIT 1`,
          [entityType, entityId]
        );
        if (!delOpRes.ok || !delOpRes.value[0]) {
          continue;
        }
        const delOrigin = String(delOpRes.value[0].device_id);
        const delSeq = Number(delOpRes.value[0].device_seq);

        let allPeersAcked = true;
        for (const peerId of peerIds) {
          if (peerId === delOrigin) continue; // Peer originated the delete itself
          const ackRes = await this.adapter.query<{ readonly acked_seq: number }>(
            'SELECT acked_seq FROM sync_acknowledgements WHERE peer_device_id = ? AND origin_device_id = ?',
            [peerId, delOrigin]
          );
          if (!ackRes.ok || Number(ackRes.value[0]?.acked_seq ?? 0) < delSeq) {
            allPeersAcked = false;
            break;
          }
        }

        if (!allPeersAcked) {
          continue;
        }

        const delExec = await this.adapter.executeBatchTransaction([
          { sql: `DELETE FROM ${entityType} WHERE id = ?`, params: [entityId] }
        ]);
        if (delExec.ok) {
          totalDeleted += 1;
        }
      }
    }

    return ok({ deletedRowsCount: totalDeleted, skippedReason: null });
  }

  public async recordSyncSessionStart(params: {
    readonly peerDeviceId: string;
    readonly direction: 'initiated' | 'accepted';
    readonly transportMode: 'mdns' | 'manual_ip';
  }): Promise<Result<string, AppError>> {
    const id = createUuidV7();
    const now = nowUtcIso();
    const res = await this.adapter.executeBatchTransaction([
      {
        sql: `INSERT INTO sync_sessions (
                id, peer_device_id, direction, transport_mode, status,
                ops_sent, ops_received, conflicts_created, started_at
              ) VALUES (?, ?, ?, ?, 'in_progress', 0, 0, 0, ?)`,
        params: [id, params.peerDeviceId, params.direction, params.transportMode, now]
      }
    ]);
    return res.ok ? ok(id) : err(res.error);
  }

  public async completeSyncSession(params: {
    readonly sessionId: string;
    readonly status: 'completed' | 'interrupted' | 'failed';
    readonly opsSent: number;
    readonly opsReceived: number;
    readonly conflictsCreated: number;
    readonly errorCode?: string | null;
    readonly errorSummary?: string | null;
  }): Promise<Result<void, AppError>> {
    const now = nowUtcIso();
    return this.adapter.executeBatchTransaction([
      {
        sql: `UPDATE sync_sessions
              SET status = ?, ops_sent = ?, ops_received = ?, conflicts_created = ?,
                  error_code = ?, error_summary = ?, completed_at = ?
              WHERE id = ?`,
        params: [
          params.status,
          params.opsSent,
          params.opsReceived,
          params.conflictsCreated,
          params.errorCode ?? null,
          params.errorSummary ?? null,
          now,
          params.sessionId
        ]
      }
    ]);
  }

  public async listRecentSyncSessions(
    limit: number = 10
  ): Promise<Result<readonly SyncSessionRecord[], AppError>> {
    const res = await this.adapter.query(
      'SELECT * FROM sync_sessions ORDER BY started_at DESC LIMIT ?',
      [limit]
    );
    if (!res.ok) return err(res.error);
    return ok(res.value.map(mapSessionRow));
  }
}
