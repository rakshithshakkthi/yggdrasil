import React from 'react';
import { createRoot } from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { TauriDatabaseAdapter, type DatabaseAdapter } from '@yggdrasil/database';
import '@yggdrasil/ui/styles.css';
import { YggdrasilApp } from '@yggdrasil/ui';

function isTauriNativeRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function createDesktopDatabaseAdapter(): Promise<DatabaseAdapter> {
  if (isTauriNativeRuntime()) {
    return new TauriDatabaseAdapter(invoke);
  }
  const [{ WasmSqliteDatabaseAdapter }, { default: sqlWasmUrl }] = await Promise.all([
    import('@yggdrasil/database/wasm'),
    import('../../../packages/database/assets/sql-wasm.wasm?url')
  ]);
  return WasmSqliteDatabaseAdapter.open({
    wasmUrl: sqlWasmUrl,
    storageKey: 'yggdrasil.desktop.sqlite'
  });
}

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root mount container #root was not found in index.html');
}

createRoot(container).render(
  <React.StrictMode>
    <YggdrasilApp platform="macos" createDatabaseAdapter={createDesktopDatabaseAdapter} />
  </React.StrictMode>
);
