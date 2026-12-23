import React from 'react';
import { createRoot } from 'react-dom/client';
import { Capacitor, registerPlugin } from '@capacitor/core';
import {
  CapacitorDatabaseAdapter,
  type CapacitorSqlitePluginBridge,
  type DatabaseAdapter
} from '@yggdrasil/database';
import '@yggdrasil/ui/styles.css';
import { YggdrasilApp } from '@yggdrasil/ui';

const YggdrasilSqlite = registerPlugin<CapacitorSqlitePluginBridge>('YggdrasilSqlite');

async function createAndroidDatabaseAdapter(): Promise<DatabaseAdapter> {
  if (Capacitor.isNativePlatform()) {
    return new CapacitorDatabaseAdapter(YggdrasilSqlite);
  }
  const [{ WasmSqliteDatabaseAdapter }, { default: sqlWasmUrl }] = await Promise.all([
    import('@yggdrasil/database/wasm'),
    import('../../../packages/database/assets/sql-wasm.wasm?url')
  ]);
  return WasmSqliteDatabaseAdapter.open({
    wasmUrl: sqlWasmUrl,
    storageKey: 'yggdrasil.android.sqlite'
  });
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root mount container #root was not found in index.html');
}

createRoot(container).render(
  <React.StrictMode>
    <YggdrasilApp platform="android" createDatabaseAdapter={createAndroidDatabaseAdapter} />
  </React.StrictMode>
);
