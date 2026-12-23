import { err, ok, type AppError, type Result } from '@yggdrasil/shared';
import type { DevicePlatform } from '@yggdrasil/validation';
import { MigrationManager } from './migrationManager.js';
import { AcademicsRepository } from './repositories/academicsRepository.js';
import { BackupRepository } from './repositories/backupRepository.js';
import { DevicesRepository } from './repositories/devicesRepository.js';
import { FitnessRepository } from './repositories/fitnessRepository.js';
import { GrowthAndAnalyticsRepository } from './repositories/growthAndAnalyticsRepository.js';
import { PlacementDsaRepository } from './repositories/placementDsaRepository.js';
import { SettingsAndSyncRepository } from './repositories/settingsAndSyncRepository.js';
import { SyncRepository } from './repositories/syncRepository.js';
import { TasksRepository } from './repositories/tasksRepository.js';
import { TransactionManager } from './transactionManager.js';
import type { DatabaseAdapter, LocalDeviceIdentity } from './types.js';

export interface YggdrasilDatabaseRuntime {
  readonly adapter: DatabaseAdapter;
  readonly migrations: MigrationManager;
  readonly transactions: TransactionManager;
  readonly identity: LocalDeviceIdentity;
  readonly devices: DevicesRepository;
  readonly academics: AcademicsRepository;
  readonly placementDsa: PlacementDsaRepository;
  readonly fitness: FitnessRepository;
  readonly tasks: TasksRepository;
  readonly settingsAndSync: SettingsAndSyncRepository;
  readonly sync: SyncRepository;
  readonly growthAndAnalytics: GrowthAndAnalyticsRepository;
  readonly backup: BackupRepository;
}

export async function initializeDatabaseRuntime(
  adapter: DatabaseAdapter,
  platform: DevicePlatform,
  defaultDeviceName?: string
): Promise<Result<YggdrasilDatabaseRuntime, AppError>> {
  const migrations = new MigrationManager(adapter);
  const migRes = await migrations.migrateToLatest();
  if (!migRes.ok) {
    return err(migRes.error);
  }

  const transactions = new TransactionManager(adapter);
  const idRes = await transactions.ensureLocalIdentity(platform, defaultDeviceName);
  if (!idRes.ok) {
    return err(idRes.error);
  }

  return ok({
    adapter,
    migrations,
    transactions,
    identity: idRes.value,
    devices: new DevicesRepository(adapter),
    academics: new AcademicsRepository(adapter, transactions),
    placementDsa: new PlacementDsaRepository(adapter, transactions),
    fitness: new FitnessRepository(adapter, transactions),
    tasks: new TasksRepository(adapter, transactions),
    settingsAndSync: new SettingsAndSyncRepository(adapter, transactions),
    sync: new SyncRepository(adapter, transactions),
    growthAndAnalytics: new GrowthAndAnalyticsRepository(adapter, transactions),
    backup: new BackupRepository(adapter, transactions)
  });
}
