import {
  createAppError,
  createUuidV7,
  err,
  nowUtcIso,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type { SyncEntityType } from '@yggdrasil/validation';
import {
  decryptAndVerifyYggbakArchive,
  encryptYggbakArchive,
  sha256HexUtf8,
  type YggbakHeader,
  type YggbakInnerBundle,
  type YggbakManifest
} from '../backupCodec.js';
import { ALL_MIGRATIONS } from '../migrations/001_initial_schema.js';
import type { TransactionManager } from '../transactionManager.js';
import type { DatabaseAdapter, SqlPrimitive } from '../types.js';

export const LATEST_SCHEMA_VERSION = ALL_MIGRATIONS[ALL_MIGRATIONS.length - 1]?.version ?? 1;

/**
 * Exact FK-safe topological order for exporting and restoring all domain & sync tables.
 * `local_identity` is intentionally excluded so physical device private identity is never cloned.
 */
export const BACKUP_TABLES_INSERT_ORDER = [
  'devices',
  'sync_changes',
  'sync_acknowledgements',
  'sync_conflicts',
  'sync_sessions',
  'app_settings',
  'semesters',
  'subjects',
  'academic_tasks',
  'coding_sessions',
  'coding_problems',
  'session_problems',
  'workout_sessions',
  'exercise_entries',
  'running_sessions',
  'tasks',
  'growth_events',
  'xp_transactions',
  'achievements',
  'user_progress'
] as const;

const BACKUP_TABLES_DELETE_ORDER = [...BACKUP_TABLES_INSERT_ORDER].reverse();

export interface BackupHistoryEntry {
  readonly backupId: string;
  readonly filename: string;
  readonly createdAtUtc: string;
  readonly byteLength: number;
  readonly totalRecords: number;
  readonly verifiedAfterWrite: boolean;
}

export interface CreatedBackupResult {
  readonly filename: string;
  readonly archiveBytes: Uint8Array;
  readonly manifest: YggbakManifest;
  readonly verifiedAfterWrite: boolean;
}

export interface VerifiedBackupPreview {
  readonly header: YggbakHeader;
  readonly manifest: YggbakManifest;
  readonly backupTotalRecords: number;
  readonly currentTotalRecords: number;
  readonly currentRowCounts: Readonly<Record<string, number>>;
}

export interface RestoreOutcomeReport {
  readonly restoredBackupId: string;
  readonly restoredFromDeviceName: string;
  readonly restoredTotalRecords: number;
  readonly preRestoreSnapshotId: string;
  readonly integrityCheckPassed: boolean;
  readonly foreignKeyCheckPassed: boolean;
}

export interface PreRestoreRecoverySnapshot {
  readonly snapshotId: string;
  readonly capturedAtUtc: string;
  readonly totalRecords: number;
  readonly bundle: YggbakInnerBundle;
}

const BACKUP_HISTORY_KEY = 'backup.history.v1';

export class BackupRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;
  private lastPreRestoreSnapshot: PreRestoreRecoverySnapshot | null = null;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  public getLastPreRestoreSnapshot(): PreRestoreRecoverySnapshot | null {
    return this.lastPreRestoreSnapshot;
  }

  private async runIntegrityAndFkCheck(): Promise<
    Result<{ readonly integrityOk: boolean; readonly fkViolations: number }, AppError>
  > {
    const intRes = await this.adapter.query<Record<string, unknown>>('PRAGMA integrity_check');
    if (!intRes.ok) return err(intRes.error);
    const firstVal = intRes.value[0] ? String(Object.values(intRes.value[0])[0]) : '';
    const integrityOk = firstVal.toLowerCase() === 'ok';

    const fkRes = await this.adapter.query('PRAGMA foreign_key_check');
    if (!fkRes.ok) return err(fkRes.error);

    return ok({
      integrityOk,
      fkViolations: fkRes.value.length
    });
  }

  private async captureCurrentBundle(
    backupId: string
  ): Promise<Result<YggbakInnerBundle, AppError>> {
    const idRes = await this.txManager.getLocalIdentity();
    if (!idRes.ok) return err(idRes.error);

    const tables: Record<string, readonly Record<string, unknown>[]> = {};
    const tableRowCounts: Record<string, number> = {};

    for (const table of BACKUP_TABLES_INSERT_ORDER) {
      const rowsRes = await this.adapter.query(`SELECT * FROM ${table}`);
      if (!rowsRes.ok) return err(rowsRes.error);
      tables[table] = rowsRes.value;
      tableRowCounts[table] = rowsRes.value.length;
    }

    const payloadSha256 = await sha256HexUtf8(JSON.stringify(tables));
    const manifest: YggbakManifest = {
      backupId,
      sourceDeviceId: idRes.value.deviceId,
      sourceDeviceName: idRes.value.deviceName,
      sourcePlatform: idRes.value.platform,
      schemaVersion: LATEST_SCHEMA_VERSION,
      createdAtUtc: nowUtcIso(),
      payloadSha256,
      tableRowCounts
    };

    return ok({ manifest, tables });
  }

  public async listBackupHistory(): Promise<Result<readonly BackupHistoryEntry[], AppError>> {
    const res = await this.adapter.query<{ readonly setting_value_json: string }>(
      "SELECT setting_value_json FROM app_settings WHERE setting_key = ? AND deleted_at IS NULL",
      [BACKUP_HISTORY_KEY]
    );
    if (!res.ok) return err(res.error);
    if (!res.value[0]) return ok([]);
    try {
      const parsed: unknown = JSON.parse(String(res.value[0].setting_value_json));
      return ok(Array.isArray(parsed) ? (parsed as BackupHistoryEntry[]) : []);
    } catch {
      return ok([]);
    }
  }

  private async appendBackupHistory(entry: BackupHistoryEntry): Promise<void> {
    const existingRes = await this.listBackupHistory();
    const list = existingRes.ok ? [entry, ...existingRes.value].slice(0, 20) : [entry];
    const idRes = await this.txManager.getLocalIdentity();
    if (!idRes.ok) return;
    const now = nowUtcIso();
    const deviceId = idRes.value.deviceId;
    await this.adapter.executeBatchTransaction([
      {
        sql: `INSERT INTO app_settings (
                id, setting_key, setting_value_json, scope,
                created_at, updated_at, created_by_device, updated_by_device,
                version, version_map, deleted_at
              ) VALUES (?, ?, ?, 'device_local', ?, ?, ?, ?, 1, '{}', NULL)
              ON CONFLICT(setting_key) DO UPDATE SET
                setting_value_json = excluded.setting_value_json,
                updated_at = excluded.updated_at,
                updated_by_device = excluded.updated_by_device,
                version = app_settings.version + 1,
                deleted_at = NULL`,
        params: [
          `setting.${BACKUP_HISTORY_KEY}`,
          BACKUP_HISTORY_KEY,
          JSON.stringify(list),
          now,
          now,
          deviceId,
          deviceId
        ]
      }
    ]);
  }

  /**
   * Creates an encrypted `.yggbak` archive under exclusive write lock, verifies
   * SQLite integrity & FKs prior to export, encrypts with PBKDF2-SHA256 + AES-256-GCM + AAD,
   * and immediately re-verifies decryption of the produced archive before returning.
   */
  public async createEncryptedBackup(
    passphrase: string,
    options?: { readonly kdfIterations?: number }
  ): Promise<Result<CreatedBackupResult, AppError>> {
    return this.txManager.runSerializedExclusive(async () => {
      const checkRes = await this.runIntegrityAndFkCheck();
      if (!checkRes.ok) return err(checkRes.error);
      if (!checkRes.value.integrityOk || checkRes.value.fkViolations > 0) {
        return err(
          createAppError(
            'BACKUP_FAILURE',
            'Database integrity check failed before backup creation. Resolve local corruption before exporting.',
            'BACKUP_PRECHECK_FAILED'
          )
        );
      }

      const backupId = createUuidV7();
      const bundleRes = await this.captureCurrentBundle(backupId);
      if (!bundleRes.ok) return err(bundleRes.error);

      const encRes = await encryptYggbakArchive({
        bundle: bundleRes.value,
        passphrase,
        appVersion: '0.7.0',
        sourcePlatform: bundleRes.value.manifest.sourcePlatform,
        ...(options?.kdfIterations ? { kdfIterations: options.kdfIterations } : {})
      });
      if (!encRes.ok) return err(encRes.error);

      // Post-write cryptographic self-verification
      const selfVerify = await decryptAndVerifyYggbakArchive(encRes.value, passphrase);
      if (!selfVerify.ok) {
        return err(
          createAppError(
            'BACKUP_FAILURE',
            'Post-write verification of the encrypted backup archive failed.',
            'BACKUP_SELF_VERIFY_FAILED'
          )
        );
      }

      const dateSlug = bundleRes.value.manifest.createdAtUtc.slice(0, 10);
      const filename = `Yggdrasil-${dateSlug}-${backupId.slice(-6)}.yggbak`;
      const totalRecords = Object.values(bundleRes.value.manifest.tableRowCounts).reduce(
        (sum, n) => sum + n,
        0
      );

      await this.appendBackupHistory({
        backupId,
        filename,
        createdAtUtc: bundleRes.value.manifest.createdAtUtc,
        byteLength: encRes.value.byteLength,
        totalRecords,
        verifiedAfterWrite: true
      });

      return ok({
        filename,
        archiveBytes: encRes.value,
        manifest: bundleRes.value.manifest,
        verifiedAfterWrite: true
      });
    });
  }

  /**
   * Stages 1–3 of Verified Restore: validates magic, AAD header, AES-256-GCM tag,
   * SHA-256 inner digest, and schema compatibility WITHOUT modifying live data.
   */
  public async verifyEncryptedBackup(
    archiveBytes: Uint8Array,
    passphrase: string
  ): Promise<Result<VerifiedBackupPreview, AppError>> {
    const decRes = await decryptAndVerifyYggbakArchive(archiveBytes, passphrase);
    if (!decRes.ok) return err(decRes.error);

    const { header, bundle } = decRes.value;
    if (bundle.manifest.schemaVersion > LATEST_SCHEMA_VERSION) {
      return err(
        createAppError(
          'BACKUP_FAILURE',
          `This backup was created by a newer schema version (v${bundle.manifest.schemaVersion}). Upgrade Yggdrasil before restoring.`,
          'BACKUP_SCHEMA_TOO_NEW'
        )
      );
    }

    const currentRowCounts: Record<string, number> = {};
    let currentTotalRecords = 0;
    for (const table of BACKUP_TABLES_INSERT_ORDER) {
      const cntRes = await this.adapter.query<{ readonly c: number }>(
        `SELECT COUNT(*) AS c FROM ${table}`
      );
      const count = cntRes.ok ? Number(cntRes.value[0]?.c ?? 0) : 0;
      currentRowCounts[table] = count;
      currentTotalRecords += count;
    }

    const backupTotalRecords = Object.values(bundle.manifest.tableRowCounts).reduce(
      (sum, n) => sum + n,
      0
    );

    return ok({
      header,
      manifest: bundle.manifest,
      backupTotalRecords,
      currentTotalRecords,
      currentRowCounts
    });
  }

  /**
   * Executes the full 8-stage verified restore:
   *  1–3: Verify archive magic, AES-256-GCM AAD, SHA-256 digest & schema compatibility
   *  4: Preserve automatic pre-restore recovery snapshot of live database
   *  6: Transactional replacement preserving physical device `local_identity` & monotonic seq
   *  7: Post-restore PRAGMA integrity_check & foreign_key_check (auto-rollback on failure)
   *  8: Notify all modules to refresh from restored data
   */
  public async restoreVerifiedBackup(
    archiveBytes: Uint8Array,
    passphrase: string
  ): Promise<Result<RestoreOutcomeReport, AppError>> {
    // Stages 1–3 BEFORE acquiring write lock or mutating anything
    const decRes = await decryptAndVerifyYggbakArchive(archiveBytes, passphrase);
    if (!decRes.ok) return err(decRes.error);

    const { bundle } = decRes.value;
    if (bundle.manifest.schemaVersion > LATEST_SCHEMA_VERSION) {
      return err(
        createAppError(
          'BACKUP_FAILURE',
          `Backup schema v${bundle.manifest.schemaVersion} is newer than this app (v${LATEST_SCHEMA_VERSION}).`,
          'BACKUP_SCHEMA_TOO_NEW'
        )
      );
    }

    return this.txManager.runSerializedExclusive(async () => {
      // Stage 4: Automatic Pre-Restore Recovery Snapshot
      const snapshotId = createUuidV7();
      const preSnapRes = await this.captureCurrentBundle(snapshotId);
      if (!preSnapRes.ok) {
        return err(
          createAppError(
            'BACKUP_FAILURE',
            'Could not capture pre-restore recovery snapshot; restore aborted safely.',
            'PRE_RESTORE_SNAPSHOT_FAILED'
          )
        );
      }

      const preTotal = Object.values(preSnapRes.value.manifest.tableRowCounts).reduce(
        (sum, n) => sum + n,
        0
      );
      this.lastPreRestoreSnapshot = {
        snapshotId,
        capturedAtUtc: preSnapRes.value.manifest.createdAtUtc,
        totalRecords: preTotal,
        bundle: preSnapRes.value
      };

      const selfIdentityRes = await this.txManager.getLocalIdentity();
      if (!selfIdentityRes.ok) return err(selfIdentityRes.error);
      const selfId = selfIdentityRes.value.deviceId;
      const selfSeqBefore = selfIdentityRes.value.nextLocalSeq;

      // Stage 6: Atomic transactional staged replacement
      const txRes = await this.adapter.withInteractiveTransaction(async (tx) => {
        for (const table of BACKUP_TABLES_DELETE_ORDER) {
          const delRes = await tx.execute(`DELETE FROM ${table}`);
          if (!delRes.ok) return err(delRes.error);
        }

        let restoredTotalRecords = 0;

        for (const table of BACKUP_TABLES_INSERT_ORDER) {
          const rows = bundle.tables[table] ?? [];
          for (const row of rows) {
            const cols = Object.keys(row);
            if (cols.length === 0) continue;
            const placeholders = cols.map(() => '?').join(', ');
            const params = cols.map((c) => (row[c] ?? null) as SqlPrimitive);
            const insRes = await tx.execute(
              `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${placeholders})`,
              params
            );
            if (!insRes.ok) return err(insRes.error);
            restoredTotalRecords += 1;
          }
        }

        // Preserve this physical device's local_identity & bump next_local_seq above any restored seq for selfId
        const maxSelfSeqRes = await tx.query<{ readonly m: number | null }>(
          'SELECT MAX(device_seq) AS m FROM sync_changes WHERE device_id = ?',
          [selfId]
        );
        const restoredMaxForSelf = maxSelfSeqRes.ok ? Number(maxSelfSeqRes.value[0]?.m ?? 0) : 0;
        const safeNextSeq = Math.max(selfSeqBefore, restoredMaxForSelf + 1);

        const seqUpd = await tx.execute(
          'UPDATE local_identity SET next_local_seq = ? WHERE singleton_id = 1',
          [safeNextSeq]
        );
        if (!seqUpd.ok) return err(seqUpd.error);

        // Stage 7: Post-restore PRAGMA integrity_check & foreign_key_check inside transaction
        const intRes = await tx.query<Record<string, unknown>>('PRAGMA integrity_check');
        const firstInt = intRes.ok && intRes.value[0] ? String(Object.values(intRes.value[0])[0]) : '';
        if (firstInt.toLowerCase() !== 'ok') {
          return err(
            createAppError(
              'BACKUP_FAILURE',
              'Post-restore SQLite integrity check failed; database was rolled back to its pre-restore state.',
              'POST_RESTORE_INTEGRITY_FAILED'
            )
          );
        }

        const fkRes = await tx.query('PRAGMA foreign_key_check');
        if (!fkRes.ok || fkRes.value.length > 0) {
          return err(
            createAppError(
              'BACKUP_FAILURE',
              'Post-restore foreign key verification failed; database was rolled back to its pre-restore state.',
              'POST_RESTORE_FK_FAILED'
            )
          );
        }

        return ok({ restoredTotalRecords });
      });

      if (!txRes.ok) {
        return err(txRes.error);
      }

      // Stage 8: Refresh all UI views from restored database
      const allNotifyEntities: readonly SyncEntityType[] = [
        'tasks',
        'semesters',
        'subjects',
        'academic_tasks',
        'coding_sessions',
        'coding_problems',
        'workout_sessions',
        'exercise_entries',
        'running_sessions',
        'growth_events'
      ];
      this.txManager.notifyEntitiesChanged(allNotifyEntities);

      return ok({
        restoredBackupId: bundle.manifest.backupId,
        restoredFromDeviceName: bundle.manifest.sourceDeviceName,
        restoredTotalRecords: txRes.value.restoredTotalRecords,
        preRestoreSnapshotId: snapshotId,
        integrityCheckPassed: true,
        foreignKeyCheckPassed: true
      });
    });
  }
}
