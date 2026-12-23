import type { AppError, Result } from '@yggdrasil/shared';
import type {
  DevicePlatform,
  SyncEntityType,
  SyncOperationType,
  VersionMap
} from '@yggdrasil/validation';

export type SqlPrimitive = string | number | null | Uint8Array;

export interface ParameterizedSql {
  readonly sql: string;
  readonly params?: readonly SqlPrimitive[];
}

export interface SqlExecuteResult {
  readonly rowsAffected: number;
}

export interface InteractiveTransactionHandle {
  readonly txId: string;
  query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlPrimitive[]
  ): Promise<Result<readonly TRow[], AppError>>;
  execute(
    sql: string,
    params?: readonly SqlPrimitive[]
  ): Promise<Result<SqlExecuteResult, AppError>>;
}

export interface DatabaseAdapter {
  readonly platformName: 'macos-tauri' | 'android-capacitor' | 'node-sqlite' | 'wasm-sqlite';
  isReady(): boolean;
  query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params?: readonly SqlPrimitive[]
  ): Promise<Result<readonly TRow[], AppError>>;
  executeBatchTransaction(
    statements: readonly ParameterizedSql[]
  ): Promise<Result<void, AppError>>;
  withInteractiveTransaction<T>(
    work: (tx: InteractiveTransactionHandle) => Promise<Result<T, AppError>>
  ): Promise<Result<T, AppError>>;
  close(): Promise<void>;
}

export interface MigrationDefinition {
  readonly version: number;
  readonly name: string;
  readonly statements: readonly string[];
}

export interface LocalDeviceIdentity {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly certFingerprintSha256: string;
  readonly nextLocalSeq: number;
  readonly lastHlc: string;
}

export interface PendingSyncOperationSpec {
  readonly entityType: SyncEntityType;
  readonly entityId: string;
  readonly opType: SyncOperationType;
  readonly baseVersionMap: VersionMap;
  readonly newVersionMap: VersionMap;
  readonly changedFields: Readonly<Record<string, unknown>>;
}

export interface KeysetPage<TItem> {
  readonly items: readonly TItem[];
  readonly nextCursor: { readonly sortValue: string; readonly id: string } | null;
}
