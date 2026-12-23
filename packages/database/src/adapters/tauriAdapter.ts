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

export type TauriInvokeFn = <TResult>(
  command: string,
  args?: Record<string, unknown>
) => Promise<TResult>;

function serializeParam(param: SqlPrimitive): unknown {
  if (param instanceof Uint8Array) {
    return Array.from(param);
  }
  return param;
}

function mapNativeFailure(code: string, fallbackMsg: string): AppError {
  return createAppError('DATABASE_UNAVAILABLE', fallbackMsg, code, true);
}

/**
 * macOS Tauri 2 DatabaseAdapter delegating SQLite queries and atomic batch
 * transactions to the bundled Rust `rusqlite` backend (`apps/desktop/src-tauri`).
 */
export class TauriDatabaseAdapter implements DatabaseAdapter {
  public readonly platformName = 'macos-tauri' as const;
  private readonly invoke: TauriInvokeFn;
  private closed = false;

  public constructor(invoke: TauriInvokeFn) {
    this.invoke = invoke;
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
        mapNativeFailure('TAURI_DB_CLOSED', 'The local database connection is closed.')
      );
    }
    try {
      const rows = await this.invoke<TRow[]>('ygg_db_query', {
        sql,
        params: params.map(serializeParam)
      });
      return ok(rows);
    } catch (error) {
      systemLogger.error('database', 'tauri_query_failed', {
        errorType: error instanceof Error ? error.name : 'NativeInvokeError'
      });
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'A local database read operation failed.',
          'TAURI_QUERY_ERR',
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
        mapNativeFailure('TAURI_DB_CLOSED', 'The local database connection is closed.')
      );
    }
    try {
      await this.invoke<void>('ygg_db_execute_batch', {
        statements: statements.map((stmt) => ({
          sql: stmt.sql,
          params: (stmt.params ?? []).map(serializeParam)
        }))
      });
      return ok(undefined);
    } catch (error) {
      systemLogger.error('database', 'tauri_batch_tx_rolled_back', {
        statementCount: statements.length,
        errorType: error instanceof Error ? error.name : 'NativeInvokeError'
      });
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'The database transaction could not be completed and was rolled back safely.',
          'TAURI_BATCH_TX_ROLLBACK',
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
        mapNativeFailure('TAURI_DB_CLOSED', 'The local database connection is closed.')
      );
    }
    let txId: string;
    try {
      txId = await this.invoke<string>('ygg_db_tx_begin');
    } catch {
      return err(
        mapNativeFailure('TAURI_TX_BEGIN_ERR', 'Could not open an interactive database transaction.')
      );
    }

    const handle: InteractiveTransactionHandle = {
      txId,
      query: async <TRow extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<readonly TRow[], AppError>> => {
        try {
          const rows = await this.invoke<TRow[]>('ygg_db_tx_query', {
            txId,
            sql,
            params: params.map(serializeParam)
          });
          return ok(rows);
        } catch {
          return err(
            createAppError(
              'TRANSACTION_ROLLBACK',
              'Transaction query failed.',
              'TAURI_TX_QUERY_ERR',
              true
            )
          );
        }
      },
      execute: async (
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<SqlExecuteResult, AppError>> => {
        try {
          const rowsAffected = await this.invoke<number>('ygg_db_tx_execute', {
            txId,
            sql,
            params: params.map(serializeParam)
          });
          return ok({ rowsAffected });
        } catch {
          return err(
            createAppError(
              'TRANSACTION_ROLLBACK',
              'Transaction write failed.',
              'TAURI_TX_EXEC_ERR',
              true
            )
          );
        }
      }
    };

    try {
      const outcome = await work(handle);
      if (!outcome.ok) {
        await this.invoke<void>('ygg_db_tx_rollback', { txId }).catch(() => undefined);
        return outcome;
      }
      await this.invoke<void>('ygg_db_tx_commit', { txId });
      return outcome;
    } catch {
      await this.invoke<void>('ygg_db_tx_rollback', { txId }).catch(() => undefined);
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'Interactive transaction failed and was rolled back.',
          'TAURI_TX_ABORTED',
          true
        )
      );
    }
  }

  public async close(): Promise<void> {
    this.closed = true;
  }
}
