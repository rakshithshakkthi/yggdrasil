import React from 'react';
import {
  getMobileGroupForModule,
  getModuleDefinition,
  MOBILE_NAV_GROUPS,
  type AppModuleId
} from '@yggdrasil/domain';
import { AstrolabeMark, MobileGroupIcon, Search, WifiOff } from '../components/Icons.js';

export interface MobileNavigationProps {
  readonly activeModule: AppModuleId;
  readonly onSelectModule: (moduleId: AppModuleId) => void;
  readonly onOpenCommandPalette: () => void;
}

export function MobileTopBar({
  activeModule,
  onSelectModule,
  onOpenCommandPalette
}: MobileNavigationProps): React.JSX.Element {
  const activeDef = getModuleDefinition(activeModule);
  const activeGroup = getMobileGroupForModule(activeModule);

  return (
    <header
      data-testid="mobile-top-bar"
      className="lg:hidden sticky top-0 z-20 glass-rail border-b border-[var(--border-hairline)] pt-[env(safe-area-inset-top)]"
    >
      <div className="flex items-center justify-between gap-2 px-3.5 h-[54px]">
        <div className="flex items-center gap-2 min-w-0">
          <AstrolabeMark size={20} className="shrink-0 text-[var(--gold-antique)]" />
          <div className="min-w-0">
            <span className="block font-display text-[19px] font-semibold text-[var(--ink-ivory)] leading-tight truncate">
              {activeDef.label}
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => onSelectModule('settings')}
            aria-label="Local offline status and settings"
            className="min-w-[40px] min-h-[40px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-[var(--radius-sm)] bg-[var(--surface-graphite)] border border-[var(--border-hairline)] text-[var(--ink-parchment)] cursor-pointer"
          >
            <WifiOff size={14} className="text-[var(--gold-muted)]" />
            <span className="font-mono-telemetry text-[10.5px] hidden min-[385px]:inline">
              Local
            </span>
          </button>
          <button
            type="button"
            onClick={onOpenCommandPalette}
            aria-label="Open quick navigation"
            className="min-w-[40px] min-h-[40px] inline-flex items-center justify-center rounded-[var(--radius-sm)] bg-[var(--surface-graphite)] border border-[var(--border-hairline)] text-[var(--ink-ivory)] cursor-pointer"
          >
            <Search size={16} />
          </button>
        </div>
      </div>

      {/* Sub-module switcher when active mobile thumb group spans multiple modules */}
      {activeGroup.modules.length > 1 && (
        <div
          role="tablist"
          aria-label={`${activeGroup.label} sections`}
          className="flex items-center gap-1.5 px-3.5 pb-2.5 overflow-x-auto"
        >
          {activeGroup.modules.map((modId) => {
            const mod = getModuleDefinition(modId);
            const selected = mod.id === activeModule;
            return (
              <button
                key={mod.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onSelectModule(mod.id)}
                className={`min-h-[36px] px-3 py-1 rounded-[var(--radius-sm)] text-[12.5px] font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[var(--surface-charcoal)] text-[var(--gold-champagne)] border border-[var(--border-alchemical)]'
                    : 'bg-transparent text-[var(--ink-parchment)] border border-[var(--border-hairline)]'
                }`}
              >
                {mod.shortLabel}
              </button>
            );
          })}
        </div>
      )}
    </header>
  );
}

export function MobileBottomNav({
  activeModule,
  onSelectModule
}: Pick<MobileNavigationProps, 'activeModule' | 'onSelectModule'>): React.JSX.Element {
  const activeGroup = getMobileGroupForModule(activeModule);

  return (
    <nav
      aria-label="Primary mobile navigation"
      data-testid="mobile-bottom-nav"
      className="lg:hidden fixed bottom-0 inset-x-0 z-30 glass-rail border-t border-[var(--border-hairline)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="grid grid-cols-5 items-stretch">
        {MOBILE_NAV_GROUPS.map((group) => {
          const isGroupActive = group.id === activeGroup.id;
          return (
            <button
              key={group.id}
              type="button"
              aria-current={isGroupActive ? 'page' : undefined}
              onClick={() => {
                if (!group.modules.includes(activeModule)) {
                  onSelectModule(group.defaultModule);
                }
              }}
              className={`relative min-h-[58px] px-1 py-1.5 flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer ${
                isGroupActive
                  ? 'text-[var(--gold-champagne)]'
                  : 'text-[var(--ink-pewter)] hover:text-[var(--ink-parchment)]'
              }`}
            >
              {isGroupActive && (
                <span
                  aria-hidden="true"
                  className="absolute top-0 left-3 right-3 h-[2px] rounded-b bg-[var(--gold-antique)]"
                />
              )}
              <MobileGroupIcon
                groupId={group.id}
                size={19}
                className={isGroupActive ? 'text-[var(--gold-antique)]' : ''}
              />
              <span className="text-[11px] font-medium leading-none tracking-[0.01em] truncate max-w-full">
                {group.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
