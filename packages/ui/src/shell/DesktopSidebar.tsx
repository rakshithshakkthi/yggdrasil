import React from 'react';
import { APP_MODULES, type AppModuleId } from '@yggdrasil/domain';
import type { SyncStatusSnapshot } from '@yggdrasil/sync';
import {
  AstrolabeMark,
  ChevronLeft,
  ChevronRight,
  ModuleIcon,
  Search,
  ShieldCheck,
  WifiOff
} from '../components/Icons.js';

export interface DesktopSidebarProps {
  readonly activeModule: AppModuleId;
  readonly collapsed: boolean;
  readonly syncStatus: SyncStatusSnapshot;
  readonly onSelectModule: (moduleId: AppModuleId) => void;
  readonly onToggleCollapsed: () => void;
  readonly onOpenCommandPalette: () => void;
}

export function DesktopSidebar({
  activeModule,
  collapsed,
  syncStatus,
  onSelectModule,
  onToggleCollapsed,
  onOpenCommandPalette
}: DesktopSidebarProps): React.JSX.Element {
  return (
    <aside
      aria-label="Primary desktop navigation"
      data-testid="desktop-sidebar"
      className={`hidden lg:flex flex-col shrink-0 sticky top-0 h-[100dvh] z-20 glass-rail border-r border-[var(--border-hairline)] transition-[width] duration-300 ${
        collapsed ? 'w-[68px]' : 'w-[233px]'
      }`}
    >
      {/* Minimal Brand Header */}
      <div className="flex items-center justify-between gap-[8px] px-[21px] h-[72px]">
        <div className="flex items-center gap-[13px] min-w-0">
          <AstrolabeMark size={21} className="shrink-0 text-[var(--gold-antique)]" />
          {!collapsed && (
            <span className="font-display text-[21px] font-medium tracking-[0.10em] text-[var(--ink-ivory)] leading-none truncate">
              YGGDRASIL
            </span>
          )}
        </div>
        <button
          type="button"
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          onClick={onToggleCollapsed}
          className="w-[34px] h-[34px] inline-flex items-center justify-center rounded-[var(--radius-xs)] text-[var(--ink-pewter)] hover:text-[var(--ink-ivory)] hover:bg-[rgba(239,233,222,0.04)] transition-colors cursor-pointer shrink-0"
        >
          {collapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
        </button>
      </div>

      {/* Quiet Command Trigger */}
      <div className="px-[13px] pb-[21px]">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Open quick navigation palette"
          className={`w-full min-h-[38px] flex items-center rounded-[var(--radius-sm)] bg-[rgba(239,233,222,0.03)] border border-[var(--border-hairline)] hover:border-[var(--border-alchemical)] text-[var(--ink-pewter)] hover:text-[var(--ink-ivory)] transition-colors duration-200 cursor-pointer ${
            collapsed ? 'justify-center px-0' : 'justify-between px-[13px]'
          }`}
        >
          <span className="flex items-center gap-[8px] text-[12.5px]">
            <Search size={14} className="text-[var(--gold-muted)] shrink-0" />
            {!collapsed && <span>Search</span>}
          </span>
          {!collapsed && (
            <kbd className="font-mono-telemetry text-[10px] text-[var(--ink-pewter)] opacity-80">
              Cmd+K
            </kbd>
          )}
        </button>
      </div>

      {/* Serene Navigation Links */}
      <nav className="flex-1 overflow-y-auto px-[13px] space-y-[5px]">
        {APP_MODULES.map((mod) => {
          const isActive = mod.id === activeModule;
          return (
            <button
              key={mod.id}
              type="button"
              title={collapsed ? mod.label : undefined}
              aria-current={isActive ? 'page' : undefined}
              onClick={() => onSelectModule(mod.id)}
              className={`relative w-full min-h-[42px] flex items-center rounded-[var(--radius-sm)] transition-colors duration-200 cursor-pointer ${
                collapsed ? 'justify-center px-0' : 'px-[13px]'
              } ${
                isActive
                  ? 'bg-[rgba(184,149,88,0.09)] text-[var(--gold-champagne)]'
                  : 'text-[var(--ink-parchment)] hover:text-[var(--ink-ivory)] hover:bg-[rgba(239,233,222,0.03)]'
              }`}
            >
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-[10px] bottom-[10px] w-[2px] rounded-full bg-[var(--gold-antique)]"
                />
              )}
              <span className="flex items-center gap-[13px] min-w-0">
                <ModuleIcon
                  moduleId={mod.id}
                  size={16}
                  className={
                    isActive
                      ? 'text-[var(--gold-antique)] shrink-0'
                      : 'text-[var(--ink-pewter)] shrink-0'
                  }
                />
                {!collapsed && (
                  <span className="truncate text-[13.5px] font-medium tracking-[0.01em]">
                    {mod.label}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Quiet Local Vault Status */}
      <div className="p-[13px] border-t border-[var(--border-hairline)]">
        <button
          type="button"
          onClick={() => onSelectModule('settings')}
          title="Inspect local vault and device pairing status"
          className={`w-full rounded-[var(--radius-sm)] hover:bg-[rgba(239,233,222,0.03)] p-[10px] text-left transition-colors cursor-pointer ${
            collapsed ? 'flex justify-center' : ''
          }`}
        >
          {collapsed ? (
            syncStatus.pairedPeer ? (
              <ShieldCheck size={16} className="text-[#8FB8A7]" />
            ) : (
              <WifiOff size={16} className="text-[var(--gold-muted)]" />
            )
          ) : (
            <div className="flex items-center justify-between gap-[8px]">
              <div className="min-w-0">
                <p className="text-[11px] font-medium uppercase tracking-[0.10em] text-[var(--ink-pewter)] truncate">
                  Local Vault
                </p>
                <p className="mt-[2px] font-mono-telemetry text-[11px] text-[var(--ink-parchment)] truncate">
                  {syncStatus.openConflictCount > 0
                    ? `${syncStatus.openConflictCount} sync ${syncStatus.openConflictCount === 1 ? 'conflict' : 'conflicts'}`
                    : syncStatus.pairedPeer
                      ? `Paired: ${syncStatus.pairedPeer.deviceName}`
                      : 'No peer paired'}
                </p>
              </div>
              {syncStatus.pairedPeer ? (
                <ShieldCheck size={14} className="shrink-0 text-[#8FB8A7]" />
              ) : (
                <WifiOff size={14} className="shrink-0 text-[var(--gold-muted)]" />
              )}
            </div>
          )}
        </button>
      </div>
    </aside>
  );
}
