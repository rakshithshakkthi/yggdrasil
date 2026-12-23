import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  createAppError,
  createUuidV7,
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
} from './types.js';

function toNodeSqlParams(params: readonly SqlPrimitive[] = []): SQLInputValue[] {
  return params.map((p) => {
    if (p instanceof Uint8Array) {
      return p;
    }
    return p;
  });
}

/**
 * Real SQLite 3 DatabaseAdapter backed by Node 24's built-in `node:sqlite` C binding.
 * Enforces WAL journal mode (for on-disk databases) and `PRAGMA foreign_keys = ON`.
 */
export class NodeSqliteDatabaseAdapter implements DatabaseAdapter {
  public readonly platformName = 'node-sqlite' as const;
  private readonly db: DatabaseSync;
  private closed = false;

  public constructor(filePath: string = ':memory:') {
    this.db = new DatabaseSync(filePath);
    if (filePath !== ':memory:') {
      this.db.exec('PRAGMA journal_mode = WAL;');
    }
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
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
          'Database connection is closed.',
          'NODE_SQLITE_CLOSED'
        )
      );
    }
    try {
      const stmt = this.db.prepare(sql);
      const rows = stmt.all(...toNodeSqlParams(params)) as unknown as TRow[];
      return ok(rows);
    } catch (error) {
      systemLogger.error('database', 'node_sqlite_query_error', {
        errorType: error instanceof Error ? error.name : 'SqliteError'
      });
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'Database query execution failed.',
          'NODE_SQLITE_QUERY_ERR'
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
          'Database connection is closed.',
          'NODE_SQLITE_CLOSED'
        )
      );
    }
    if (statements.length === 0) {
      return ok(undefined);
    }

    this.db.exec('BEGIN IMMEDIATE TRANSACTION;');
    try {
      for (const item of statements) {
        const stmt = this.db.prepare(item.sql);
        stmt.run(...toNodeSqlParams(item.params));
      }
      this.db.exec('COMMIT;');
      return ok(undefined);
    } catch (error) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore secondary rollback error if SQLite auto-rolled back
      }
      systemLogger.error('database', 'node_sqlite_batch_rolled_back', {
        statementCount: statements.length,
        errorType: error instanceof Error ? error.name : 'SqliteError'
      });
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'Database transaction failed a constraint or execution check and was rolled back.',
          'NODE_SQLITE_TX_ROLLBACK'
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
          'Database connection is closed.',
          'NODE_SQLITE_CLOSED'
        )
      );
    }

    const txId = createUuidV7();
    this.db.exec('BEGIN IMMEDIATE TRANSACTION;');

    const handle: InteractiveTransactionHandle = {
      txId,
      query: async <TRow extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<readonly TRow[], AppError>> => {
        try {
          const stmt = this.db.prepare(sql);
          const rows = stmt.all(...toNodeSqlParams(params)) as unknown as TRow[];
          return ok(rows);
        } catch {
          return err(
            createAppError(
              'TRANSACTION_ROLLBACK',
              'Interactive transaction query failed.',
              'NODE_SQLITE_ITX_QUERY_ERR'
            )
          );
        }
      },
      execute: async (
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<SqlExecuteResult, AppError>> => {
        try {
          const stmt = this.db.prepare(sql);
          const info = stmt.run(...toNodeSqlParams(params));
          return ok({ rowsAffected: Number(info.changes ?? 0) });
        } catch {
          return err(
            createAppError(
              'TRANSACTION_ROLLBACK',
              'Interactive transaction write failed.',
              'NODE_SQLITE_ITX_EXEC_ERR'
            )
          );
        }
      }
    };

    try {
      const outcome = await work(handle);
      if (!outcome.ok) {
        this.db.exec('ROLLBACK;');
        return outcome;
      }
      this.db.exec('COMMIT;');
      return outcome;
    } catch {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Already rolled back
      }
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'Interactive transaction threw an error and was rolled back.',
          'NODE_SQLITE_ITX_ABORTED'
        )
      );
    }
  }

  public async close(): Promise<void> {
    if (!this.closed) {
      this.closed = true;
      this.db.close();
    }
  }
}
