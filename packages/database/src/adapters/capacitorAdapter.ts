import {
  createAppError,
  err,
  ok,
  systemLogger,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type {
  DatabaseAdapter,
  InteractiveTransactionHandle,
  ParameterizedSql,
  SqlExecuteResult,
  SqlPrimitive
} from '../types.js';

export interface CapacitorSqlitePluginBridge {
  query(options: {
    readonly sql: string;
    readonly params: readonly unknown[];
  }): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
  executeBatch(options: {
    readonly statements: readonly {
      readonly sql: string;
      readonly params: readonly unknown[];
    }[];
  }): Promise<void>;
  txBegin(): Promise<{ readonly txId: string }>;
  txQuery(options: {
    readonly txId: string;
    readonly sql: string;
    readonly params: readonly unknown[];
  }): Promise<{ readonly rows: readonly Record<string, unknown>[] }>;
  txExecute(options: {
    readonly txId: string;
    readonly sql: string;
    readonly params: readonly unknown[];
  }): Promise<{ readonly rowsAffected: number }>;
  txCommit(options: { readonly txId: string }): Promise<void>;
  txRollback(options: { readonly txId: string }): Promise<void>;
}

function serializeParam(param: SqlPrimitive): unknown {
  if (param instanceof Uint8Array) {
    return Array.from(param);
  }
  return param;
}

/**
 * Android Capacitor DatabaseAdapter delegating SQLite reads and atomic batch
 * transactions to our first-party Kotlin `YggdrasilSqlitePlugin` over
 * `android.database.sqlite.SQLiteDatabase` (WAL + Foreign Keys enforced).
 */
export class CapacitorDatabaseAdapter implements DatabaseAdapter {
  public readonly platformName = 'android-capacitor' as const;
  private readonly bridge: CapacitorSqlitePluginBridge;
  private closed = false;

  public constructor(bridge: CapacitorSqlitePluginBridge) {
    this.bridge = bridge;
  }

  public isReady(): boolean {
    return !this.closed;
  }

  public async query<TRow extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly SqlPrimitive[] = []
  ): Promise<Result<readonly TRow[], AppError>> {
    if (this.closed) {
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'The local database connection is closed.',
          'ANDROID_DB_CLOSED'
        )
      );
    }
    try {
      const response = await this.bridge.query({
        sql,
        params: params.map(serializeParam)
      });
      return ok(response.rows as readonly TRow[]);
    } catch (error) {
      systemLogger.error('database', 'android_query_failed', {
        errorType: error instanceof Error ? error.name : 'CapacitorBridgeError'
      });
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'A local database read operation failed on Android.',
          'ANDROID_QUERY_ERR',
          true
        )
      );
    }
  }

  public async executeBatchTransaction(
    statements: readonly ParameterizedSql[]
  ): Promise<Result<void, AppError>> {
    if (this.closed) {
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'The local database connection is closed.',
          'ANDROID_DB_CLOSED'
        )
      );
    }
    try {
      await this.bridge.executeBatch({
        statements: statements.map((stmt) => ({
          sql: stmt.sql,
          params: (stmt.params ?? []).map(serializeParam)
        }))
      });
      return ok(undefined);
    } catch (error) {
      systemLogger.error('database', 'android_batch_tx_rolled_back', {
        statementCount: statements.length,
        errorType: error instanceof Error ? error.name : 'CapacitorBridgeError'
      });
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'The Android SQLite transaction failed and was rolled back safely.',
          'ANDROID_BATCH_TX_ROLLBACK',
          true
        )
      );
    }
  }

  public async withInteractiveTransaction<T>(
    work: (tx: InteractiveTransactionHandle) => Promise<Result<T, AppError>>
  ): Promise<Result<T, AppError>> {
    if (this.closed) {
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'The local database connection is closed.',
          'ANDROID_DB_CLOSED'
        )
      );
    }
    let txId: string;
    try {
      const begun = await this.bridge.txBegin();
      txId = begun.txId;
    } catch {
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'Could not begin an interactive Android SQLite transaction.',
          'ANDROID_TX_BEGIN_ERR'
        )
      );
    }

    const handle: InteractiveTransactionHandle = {
      txId,
      query: async <TRow extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<readonly TRow[], AppError>> => {
        try {
          const res = await this.bridge.txQuery({
            txId,
            sql,
            params: params.map(serializeParam)
          });
          return ok(res.rows as readonly TRow[]);
        } catch {
          return err(
            createAppError(
              'TRANSACTION_ROLLBACK',
              'Transaction query failed on Android.',
              'ANDROID_TX_QUERY_ERR'
            )
          );
        }
      },
      execute: async (
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<SqlExecuteResult, AppError>> => {
        try {
          const res = await this.bridge.txExecute({
            txId,
            sql,
            params: params.map(serializeParam)
          });
          return ok({ rowsAffected: res.rowsAffected });
        } catch {
          return err(
            createAppError(
              'TRANSACTION_ROLLBACK',
              'Transaction write failed on Android.',
              'ANDROID_TX_EXEC_ERR'
            )
          );
        }
      }
    };

    try {
      const outcome = await work(handle);
      if (!outcome.ok) {
        await this.bridge.txRollback({ txId }).catch(() => undefined);
        return outcome;
      }
      await this.bridge.txCommit({ txId });
      return outcome;
    } catch {
      await this.bridge.txRollback({ txId }).catch(() => undefined);
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'Interactive Android transaction failed and was rolled back.',
          'ANDROID_TX_ABORTED'
        )
      );
    }
  }

  public async close(): Promise<void> {
    this.closed = true;
  }
}
