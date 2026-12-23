import initSqlJs, { type Database as SqlJsDatabase, type SqlValue } from 'sql.js';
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
} from '../types.js';

const IDB_NAME = 'yggdrasil_local_sqlite_idb_v1';
const IDB_STORE = 'sqlite_files';

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
  });
}

async function readIdbSnapshot(storageKey: string): Promise<Uint8Array | null> {
  const idb = await openIdb();
  if (!idb) {
    return null;
  }
  return new Promise((resolve) => {
    const tx = idb.transaction(IDB_STORE, 'readonly');
    const getReq = tx.objectStore(IDB_STORE).get(storageKey);
    getReq.onsuccess = () => {
      idb.close();
      const res: unknown = getReq.result;
      resolve(res instanceof Uint8Array ? res : null);
    };
    getReq.onerror = () => {
      idb.close();
      resolve(null);
    };
  });
}

async function writeIdbSnapshot(storageKey: string, bytes: Uint8Array): Promise<void> {
  const idb = await openIdb();
  if (!idb) {
    return;
  }
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(bytes, storageKey);
    tx.oncomplete = () => {
      idb.close();
      resolve();
    };
    tx.onerror = () => {
      idb.close();
      reject(tx.error ?? new Error('IDB write failed'));
    };
  });
}

function toSqlJsParams(params: readonly SqlPrimitive[] = []): SqlValue[] {
  return params.map((p) => p as SqlValue);
}

/**
 * Local WebAssembly SQLite 3 adapter (`sql.js`) with durable IndexedDB binary
 * persistence for browser preview and Playwright E2E environments. Uses a
 * locally bundled `.wasm` asset URL so zero external network requests occur.
 */
export class WasmSqliteDatabaseAdapter implements DatabaseAdapter {
  public readonly platformName = 'wasm-sqlite' as const;
  private readonly db: SqlJsDatabase;
  private readonly storageKey: string;
  private closed = false;

  private constructor(db: SqlJsDatabase, storageKey: string) {
    this.db = db;
    this.storageKey = storageKey;
    this.db.run('PRAGMA foreign_keys = ON;');
  }

  public static async open(options: {
    readonly wasmUrl: string;
    readonly storageKey?: string;
  }): Promise<WasmSqliteDatabaseAdapter> {
    const storageKey = options.storageKey ?? 'yggdrasil.primary.sqlite';
    const SQL = await initSqlJs({
      locateFile: () => options.wasmUrl
    });
    const saved = await readIdbSnapshot(storageKey);
    const db = saved ? new SQL.Database(saved) : new SQL.Database();
    return new WasmSqliteDatabaseAdapter(db, storageKey);
  }

  private async persistSnapshot(): Promise<void> {
    const exported = this.db.export();
    await writeIdbSnapshot(this.storageKey, exported);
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
          'Local WASM SQLite database is closed.',
          'WASM_DB_CLOSED'
        )
      );
    }
    try {
      const stmt = this.db.prepare(sql);
      try {
        stmt.bind(toSqlJsParams(params));
        const rows: TRow[] = [];
        while (stmt.step()) {
          rows.push(stmt.getAsObject() as TRow);
        }
        return ok(rows);
      } finally {
        stmt.free();
      }
    } catch (error) {
      systemLogger.error('database', 'wasm_sqlite_query_failed', {
        errorType: error instanceof Error ? error.name : 'WasmSqliteError'
      });
      return err(
        createAppError(
          'DATABASE_UNAVAILABLE',
          'Local database query failed.',
          'WASM_SQLITE_QUERY_ERR'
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
          'Local WASM SQLite database is closed.',
          'WASM_DB_CLOSED'
        )
      );
    }
    if (statements.length === 0) {
      return ok(undefined);
    }

    this.db.run('BEGIN IMMEDIATE TRANSACTION;');
    try {
      for (const item of statements) {
        this.db.run(item.sql, toSqlJsParams(item.params));
      }
      this.db.run('COMMIT;');
      await this.persistSnapshot();
      return ok(undefined);
    } catch (error) {
      try {
        this.db.run('ROLLBACK;');
      } catch {
        // Ignore if auto-rolled back
      }
      systemLogger.error('database', 'wasm_sqlite_batch_rolled_back', {
        statementCount: statements.length,
        errorType: error instanceof Error ? error.name : 'WasmSqliteError'
      });
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'Local SQLite transaction failed and was rolled back.',
          'WASM_SQLITE_TX_ROLLBACK'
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
          'Local WASM SQLite database is closed.',
          'WASM_DB_CLOSED'
        )
      );
    }

    const txId = createUuidV7();
    this.db.run('BEGIN IMMEDIATE TRANSACTION;');

    const handle: InteractiveTransactionHandle = {
      txId,
      query: async <TRow extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<readonly TRow[], AppError>> => this.query<TRow>(sql, params),
      execute: async (
        sql: string,
        params: readonly SqlPrimitive[] = []
      ): Promise<Result<SqlExecuteResult, AppError>> => {
        try {
          this.db.run(sql, toSqlJsParams(params));
          return ok({ rowsAffected: this.db.getRowsModified() });
        } catch {
          return err(
            createAppError(
              'TRANSACTION_ROLLBACK',
              'Interactive transaction write failed.',
              'WASM_ITX_EXEC_ERR'
            )
          );
        }
      }
    };

    try {
      const outcome = await work(handle);
      if (!outcome.ok) {
        this.db.run('ROLLBACK;');
        return outcome;
      }
      this.db.run('COMMIT;');
      await this.persistSnapshot();
      return outcome;
    } catch {
      try {
        this.db.run('ROLLBACK;');
      } catch {
        // Already rolled back
      }
      return err(
        createAppError(
          'TRANSACTION_ROLLBACK',
          'Interactive transaction aborted and rolled back.',
          'WASM_ITX_ABORTED'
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
