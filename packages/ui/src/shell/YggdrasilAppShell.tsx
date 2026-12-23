import React, { useCallback, useEffect, useState } from 'react';
import type { DatabaseAdapter } from '@yggdrasil/database';
import {
  APP_MODULES,
  getModuleDefinition,
  selectSurfaceQuotation,
  type AppModuleId
} from '@yggdrasil/domain';
import {
  INITIAL_UNPAIRED_SYNC_STATUS,
  type SyncStatusSnapshot
} from '@yggdrasil/sync';
import type { DevicePlatform } from '@yggdrasil/validation';
import { CelestialBackdrop } from '../components/CelestialBackdrop.js';
import { ErrorBanner, ErrorBoundary } from '../components/ErrorBoundary.js';
import { QuotationEpigraph } from '../components/QuotationEpigraph.js';
import { ScrollProgressBar } from '../components/ScrollProgressBar.js';
import { DatabaseProvider, useDatabaseRuntime } from '../context/DatabaseContext.js';
import {
  ShellPreferencesProvider,
  useShellPreferences
} from '../context/ShellPreferencesContext.js';
import { ActiveModuleView } from '../views/ModuleShellViews.js';
import { CommandPalette } from './CommandPalette.js';
import { DesktopSidebar } from './DesktopSidebar.js';
import { MobileBottomNav, MobileTopBar } from './MobileNavigation.js';

export interface YggdrasilAppProps {
  readonly platform: DevicePlatform;
  readonly initialModule?: AppModuleId;
  readonly createDatabaseAdapter?: () => Promise<DatabaseAdapter>;
}

function AppShellInner({
  initialModule = 'command-centre'
}: {
  readonly initialModule?: AppModuleId;
}): React.JSX.Element {
  const [activeModule, setActiveModule] = useState<AppModuleId>(initialModule);
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const { preferences, updatePreferences } = useShellPreferences();
  const dbState = useDatabaseRuntime();
  const [syncStatus, setSyncStatus] = useState<SyncStatusSnapshot>(INITIAL_UNPAIRED_SYNC_STATUS);

  useEffect(() => {
    const rt = dbState.runtime;
    if (!rt) {
      setSyncStatus(INITIAL_UNPAIRED_SYNC_STATUS);
      return;
    }
    let cancelled = false;
    void Promise.all([
      rt.devices.getActiveAuthorisedPeer(),
      rt.sync.countOpenConflicts()
    ]).then(async ([peerRes, openConflictCount]) => {
      if (cancelled || !peerRes.ok) return;
      const peer = peerRes.value;
      const pendingLocalOperationsCount = await rt.sync.countPendingLocalOperations(
        peer?.id ?? null
      );
      if (cancelled) return;
      if (!peer) {
        setSyncStatus({
          phase: openConflictCount > 0 ? 'conflict_attention' : 'unpaired',
          pairedPeer: null,
          openConflictCount,
          pendingLocalOperationsCount,
          lastErrorSummary: null
        });
      } else {
        setSyncStatus({
          phase: openConflictCount > 0 ? 'conflict_attention' : 'idle_offline',
          pairedPeer: {
            deviceId: peer.id,
            deviceName: peer.deviceName,
            platform: peer.platform,
            fingerprintShort: peer.certFingerprintSha256.slice(0, 12).toUpperCase(),
            lastSyncAtUtc: peer.lastSyncAt
          },
          openConflictCount,
          pendingLocalOperationsCount,
          lastErrorSummary: null
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [dbState.runtime, dbState.revision]);

  const currentModuleDef = getModuleDefinition(activeModule);
  const pageQuote = selectSurfaceQuotation(
    'dashboard',
    activeModule,
    preferences.quotationsEnabled
  );

  const handleSelectModule = useCallback((nextModule: AppModuleId) => {
    setActiveModule(nextModule);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
        return;
      }

      const target = event.target as HTMLElement | null;
      const isEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if (!isEditable && event.altKey && !event.metaKey && !event.ctrlKey) {
        const numeric = Number(event.key);
        if (numeric >= 1 && numeric <= APP_MODULES.length) {
          const mod = APP_MODULES[numeric - 1];
          if (mod) {
            event.preventDefault();
            handleSelectModule(mod.id);
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [handleSelectModule]);

  return (
    <div className="relative min-h-[100dvh] w-full max-w-full flex flex-col lg:flex-row bg-[var(--surface-obsidian)] text-[var(--ink-ivory)]">
      <ScrollProgressBar />
      <CelestialBackdrop active={preferences.atmosphericBackdropsEnabled} />

      <DesktopSidebar
        activeModule={activeModule}
        collapsed={preferences.desktopSidebarCollapsed}
        syncStatus={syncStatus}
        onSelectModule={handleSelectModule}
        onToggleCollapsed={() =>
          updatePreferences({
            desktopSidebarCollapsed: !preferences.desktopSidebarCollapsed
          })
        }
        onOpenCommandPalette={() => setPaletteOpen(true)}
      />

      <div className="relative z-10 flex-1 min-w-0 flex flex-col">
        <MobileTopBar
          activeModule={activeModule}
          onSelectModule={handleSelectModule}
          onOpenCommandPalette={() => setPaletteOpen(true)}
        />

        <main
          id="main-workspace"
          className="flex-1 w-full max-w-[1180px] mx-auto px-[21px] sm:px-[34px] lg:px-[55px] pt-[21px] lg:pt-[55px] pb-[89px]"
        >
          {/* Monumental Quote Hero Opening on Every Page (replacing generic page titles) */}
          {activeModule !== 'command-centre' && (
            <header className="pb-[34px] mb-[34px] border-b border-[var(--border-hairline)] space-y-[21px]">
              <p className="text-[11px] font-medium uppercase tracking-[0.16em] text-[var(--gold-muted)]">
                {currentModuleDef.label}
              </p>
              {pageQuote ? (
                <QuotationEpigraph quotation={pageQuote} />
              ) : (
                <h1 className="font-display text-[36px] sm:text-[48px] font-medium text-[var(--ink-ivory)] leading-[1.12]">
                  {currentModuleDef.label}
                </h1>
              )}
            </header>
          )}

          {dbState.phase === 'error' && dbState.error && (
            <div className="mb-5">
              <ErrorBanner error={dbState.error} onRetry={dbState.retryInitialization} />
            </div>
          )}

          <ActiveModuleView activeModule={activeModule} onNavigate={handleSelectModule} />
        </main>

        <MobileBottomNav activeModule={activeModule} onSelectModule={handleSelectModule} />
      </div>

      <CommandPalette
        isOpen={paletteOpen}
        activeModule={activeModule}
        onClose={() => setPaletteOpen(false)}
        onSelectModule={handleSelectModule}
      />
    </div>
  );
}

export function YggdrasilApp({
  platform,
  initialModule = 'command-centre',
  createDatabaseAdapter
}: YggdrasilAppProps): React.JSX.Element {
  return (
    <ErrorBoundary>
      <ShellPreferencesProvider platform={platform}>
        <DatabaseProvider
          platform={platform}
          {...(createDatabaseAdapter ? { createAdapter: createDatabaseAdapter } : {})}
        >
          <AppShellInner initialModule={initialModule} />
        </DatabaseProvider>
      </ShellPreferencesProvider>
    </ErrorBoundary>
  );
}
