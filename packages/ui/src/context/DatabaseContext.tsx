import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState
} from 'react';
import {
  initializeDatabaseRuntime,
  type DatabaseAdapter,
  type YggdrasilDatabaseRuntime
} from '@yggdrasil/database';
import type { AppError } from '@yggdrasil/shared';
import type { DevicePlatform } from '@yggdrasil/validation';

export type DatabaseLifecyclePhase = 'unconfigured' | 'initializing' | 'ready' | 'error';

export interface DatabaseContextValue {
  readonly phase: DatabaseLifecyclePhase;
  readonly runtime: YggdrasilDatabaseRuntime | null;
  readonly error: AppError | null;
  readonly revision: number;
  retryInitialization(): void;
  notifyLocalChange(): void;
}

const DEFAULT_DB_CONTEXT: DatabaseContextValue = {
  phase: 'unconfigured',
  runtime: null,
  error: null,
  revision: 0,
  retryInitialization: () => undefined,
  notifyLocalChange: () => undefined
};

const DatabaseContext = createContext<DatabaseContextValue>(DEFAULT_DB_CONTEXT);

export interface DatabaseProviderProps {
  readonly platform: DevicePlatform;
  readonly createAdapter?: () => Promise<DatabaseAdapter>;
  readonly children: React.ReactNode;
}

export function DatabaseProvider({
  platform,
  createAdapter,
  children
}: DatabaseProviderProps): React.JSX.Element {
  const [phase, setPhase] = useState<DatabaseLifecyclePhase>(
    createAdapter ? 'initializing' : 'unconfigured'
  );
  const [runtime, setRuntime] = useState<YggdrasilDatabaseRuntime | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [revision, setRevision] = useState<number>(0);
  const [attempt, setAttempt] = useState<number>(0);

  useEffect(() => {
    if (!createAdapter) {
      setPhase('unconfigured');
      setRuntime(null);
      setError(null);
      return undefined;
    }

    let cancelled = false;
    let unsubscribeChanges: (() => void) | null = null;
    let activeAdapter: DatabaseAdapter | null = null;

    setPhase('initializing');
    setError(null);

    void (async () => {
      try {
        const adapter = await createAdapter();
        if (cancelled) {
          await adapter.close();
          return;
        }
        activeAdapter = adapter;
        const initRes = await initializeDatabaseRuntime(adapter, platform);
        if (cancelled) {
          await adapter.close();
          return;
        }
        if (!initRes.ok) {
          setError(initRes.error);
          setRuntime(null);
          setPhase('error');
          return;
        }
        unsubscribeChanges = initRes.value.transactions.subscribe(() => {
          setRevision((r) => r + 1);
        });
        setRuntime(initRes.value);
        setPhase('ready');
      } catch {
        if (!cancelled) {
          setError({
            code: 'DATABASE_UNAVAILABLE',
            userMessage: 'Local SQLite vault could not be opened on this device.',
            diagnosticCode: 'DB_ADAPTER_INIT_THROW',
            recoverable: true
          });
          setRuntime(null);
          setPhase('error');
        }
      }
    })();

    return () => {
      cancelled = true;
      unsubscribeChanges?.();
      if (activeAdapter) {
        void activeAdapter.close();
      }
    };
  }, [createAdapter, platform, attempt]);

  const retryInitialization = useCallback(() => {
    setAttempt((n) => n + 1);
  }, []);

  const notifyLocalChange = useCallback(() => {
    setRevision((r) => r + 1);
  }, []);

  const value = useMemo<DatabaseContextValue>(
    () => ({
      phase,
      runtime,
      error,
      revision,
      retryInitialization,
      notifyLocalChange
    }),
    [phase, runtime, error, revision, retryInitialization, notifyLocalChange]
  );

  return <DatabaseContext.Provider value={value}>{children}</DatabaseContext.Provider>;
}

export function useDatabaseRuntime(): DatabaseContextValue {
  return useContext(DatabaseContext);
}
