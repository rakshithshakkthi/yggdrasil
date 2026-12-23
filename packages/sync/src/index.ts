import type { DevicePlatform } from '@yggdrasil/validation';

export * from './pairing.js';
export * from './networkTypes.js';
export * from './syncEngine.js';

export type SyncConnectionPhase =
  | 'unpaired'
  | 'idle_offline'
  | 'discovering'
  | 'pairing'
  | 'connecting_mtls'
  | 'synchronising'
  | 'conflict_attention'
  | 'error';

export interface PairedDeviceSummary {
  readonly deviceId: string;
  readonly deviceName: string;
  readonly platform: DevicePlatform;
  readonly fingerprintShort: string;
  readonly lastSyncAtUtc: string | null;
}

export interface SyncStatusSnapshot {
  readonly phase: SyncConnectionPhase;
  readonly pairedPeer: PairedDeviceSummary | null;
  readonly openConflictCount: number;
  readonly pendingLocalOperationsCount: number;
  readonly lastErrorSummary: string | null;
}

export const INITIAL_UNPAIRED_SYNC_STATUS: SyncStatusSnapshot = {
  phase: 'unpaired',
  pairedPeer: null,
  openConflictCount: 0,
  pendingLocalOperationsCount: 0,
  lastErrorSummary: null
};
