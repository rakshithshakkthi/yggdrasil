import { err, nowUtcIso, ok, type AppError, type Result } from '@yggdrasil/shared';
import type {
  SyncChangeRecord,
  SyncEntityType,
  SyncOperationType
} from '@yggdrasil/validation';
import type { TransactionManager } from '../transactionManager.js';
import type { DatabaseAdapter } from '../types.js';
import { parseVersionMapJson } from './helpers.js';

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

export class SettingsAndSyncRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  public async getSettingJson<TValue>(
    settingKey: string
  ): Promise<Result<TValue | null, AppError>> {
    const res = await this.adapter.query(
      'SELECT setting_value_json FROM app_settings WHERE setting_key = ? AND deleted_at IS NULL',
      [settingKey]
    );
    if (!res.ok) {
      return err(res.error);
    }
    const row = res.value[0];
    if (!row) {
      return ok(null);
    }
    try {
      return ok(JSON.parse(String(row['setting_value_json'])) as TValue);
    } catch {
      return ok(null);
    }
  }

  public async setSettingJson(
    settingKey: string,
    value: unknown,
    scope: 'synced' | 'device_local'
  ): Promise<Result<void, AppError>> {
    const deterministicId = `setting.${settingKey}`;
    const valueJson = JSON.stringify(value);

    if (scope === 'device_local') {
      const identityRes = await this.txManager.getLocalIdentity();
      if (!identityRes.ok) {
        return err(identityRes.error);
      }
      const now = nowUtcIso();
      const deviceId = identityRes.value.deviceId;
      return this.adapter.executeBatchTransaction([
        {
          sql: `INSERT INTO app_settings (
                  id, setting_key, setting_value_json, scope,
                  created_at, updated_at, created_by_device, updated_by_device,
                  version, version_map, deleted_at
                ) VALUES (?, ?, ?, 'device_local', ?, ?, ?, ?, 1, '{}', NULL)
                ON CONFLICT(setting_key) DO UPDATE SET
                  setting_value_json = excluded.setting_value_json,
                  scope = 'device_local',
                  updated_at = excluded.updated_at,
                  updated_by_device = excluded.updated_by_device,
                  version = app_settings.version + 1,
                  deleted_at = NULL`,
          params: [deterministicId, settingKey, valueJson, now, now, deviceId, deviceId]
        }
      ]);
    }

    return this.txManager.executeAtomicMutation(async (plan) => {
      const existingRes = await this.adapter.query(
        'SELECT version, version_map FROM app_settings WHERE setting_key = ?',
        [settingKey]
      );
      if (!existingRes.ok) {
        return err(existingRes.error);
      }
      const existing = existingRes.value[0];
      const baseVm = existing ? parseVersionMapJson(existing['version_map']) : {};
      const nextVm = plan.nextEntityVersionMap(baseVm);
      const nextVersion = existing ? Number(existing['version']) + 1 : 1;

      const sql = existing
        ? {
            sql: `UPDATE app_settings
                  SET setting_value_json = ?, scope = 'synced', deleted_at = NULL,
                      updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE setting_key = ?`,
            params: [
              valueJson,
              plan.timestampUtc,
              plan.deviceId,
              nextVersion,
              JSON.stringify(nextVm),
              settingKey
            ]
          }
        : {
            sql: `INSERT INTO app_settings (
                    id, setting_key, setting_value_json, scope,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, 'synced', ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              deterministicId,
              settingKey,
              valueJson,
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              plan.deviceId,
              JSON.stringify(nextVm)
            ]
          };

      return ok({
        statements: [sql],
        syncOperations: [
          {
            entityType: 'app_settings',
            entityId: deterministicId,
            opType: existing ? 'update' : 'create',
            baseVersionMap: baseVm,
            newVersionMap: nextVm,
            changedFields: {
              setting_key: settingKey,
              setting_value_json: valueJson
            }
          }
        ],
        result: undefined
      });
    });
  }

  public async listSyncChangesSince(
    deviceId: string,
    afterSeq: number = 0,
    limit: number = 200
  ): Promise<Result<readonly SyncChangeRecord[], AppError>> {
    const res = await this.adapter.query(
      `SELECT * FROM sync_changes
       WHERE device_id = ? AND device_seq > ?
       ORDER BY device_seq ASC
       LIMIT ?`,
      [deviceId, afterSeq, limit]
    );
    if (!res.ok) {
      return err(res.error);
    }
    return ok(res.value.map(mapSyncChangeRow));
  }
}
