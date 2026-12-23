import {
  createAppError,
  err,
  nowUtcIso,
  ok,
  systemLogger,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import { ALL_MIGRATIONS } from './migrations/001_initial_schema.js';
import type { DatabaseAdapter, MigrationDefinition, ParameterizedSql } from './types.js';

interface AppliedMigrationRow extends Record<string, unknown> {
  readonly version: number;
  readonly name: string;
  readonly checksum_sha256: string;
  readonly applied_at: string;
}

export async function computeMigrationChecksumSha256(
  migration: MigrationDefinition
): Promise<string> {
  const canonical = `${migration.version}:${migration.name}\n${migration.statements.join(';\n')}`;
  const encoded = new TextEncoder().encode(canonical);
  const digestBuffer = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digestBuffer), (b) => b.toString(16).padStart(2, '0')).join(
    ''
  );
}

export class MigrationManager {
  private readonly adapter: DatabaseAdapter;
  private readonly migrations: readonly MigrationDefinition[];

  public constructor(
    adapter: DatabaseAdapter,
    migrations: readonly MigrationDefinition[] = ALL_MIGRATIONS
  ) {
    this.adapter = adapter;
    this.migrations = [...migrations].sort((a, b) => a.version - b.version);
  }

  public async migrateToLatest(): Promise<Result<{ readonly appliedVersions: readonly number[] }, AppError>> {
    const bootstrapResult = await this.adapter.executeBatchTransaction([
      {
        sql: `CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          checksum_sha256 TEXT NOT NULL,
          applied_at TEXT NOT NULL
        )`
      }
    ]);
    if (!bootstrapResult.ok) {
      return err(bootstrapResult.error);
    }

    const existingQuery = await this.adapter.query<AppliedMigrationRow>(
      'SELECT version, name, checksum_sha256, applied_at FROM schema_migrations ORDER BY version ASC'
    );
    if (!existingQuery.ok) {
      return err(existingQuery.error);
    }

    const appliedMap = new Map<number, AppliedMigrationRow>();
    for (const row of existingQuery.value) {
      appliedMap.set(Number(row.version), row);
    }

    const newlyApplied: number[] = [];

    for (const migration of this.migrations) {
      const checksum = await computeMigrationChecksumSha256(migration);
      const alreadyApplied = appliedMap.get(migration.version);

      if (alreadyApplied) {
        if (alreadyApplied.checksum_sha256 !== checksum) {
          systemLogger.error('database', 'migration_checksum_mismatch', {
            version: migration.version
          });
          return err(
            createAppError(
              'MIGRATION_FAILURE',
              `Local database schema version ${migration.version} failed integrity verification.`,
              `MIGRATION_CHECKSUM_V${migration.version}`,
              false
            )
          );
        }
        continue;
      }

      const appliedAt = nowUtcIso();
      const batch: ParameterizedSql[] = [
        ...migration.statements.map((sql) => ({ sql })),
        {
          sql: `INSERT INTO schema_migrations (version, name, checksum_sha256, applied_at)
                VALUES (?, ?, ?, ?)`,
          params: [migration.version, migration.name, checksum, appliedAt]
        }
      ];

      const execResult = await this.adapter.executeBatchTransaction(batch);
      if (!execResult.ok) {
        systemLogger.error('database', 'migration_execution_failed', {
          version: migration.version,
          diagnosticCode: execResult.error.diagnosticCode
        });
        return err(
          createAppError(
            'MIGRATION_FAILURE',
            `Failed to apply database migration v${migration.version}. Previous state was rolled back safely.`,
            `MIGRATION_EXEC_V${migration.version}`,
            false
          )
        );
      }

      newlyApplied.push(migration.version);
      systemLogger.info('database', 'migration_applied', {
        version: migration.version
      });
    }

    return ok({ appliedVersions: newlyApplied });
  }
}
