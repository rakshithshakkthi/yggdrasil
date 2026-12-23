import React, { useMemo, useState } from 'react';
import { APP_MODULES, type AppModuleId } from '@yggdrasil/domain';
import { ResponsiveModal } from '../components/ResponsiveModal.js';
import { ModuleIcon, Search } from '../components/Icons.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';

export interface CommandPaletteProps {
  readonly isOpen: boolean;
  readonly activeModule: AppModuleId;
  readonly onClose: () => void;
  readonly onSelectModule: (moduleId: AppModuleId) => void;
}

export function CommandPalette({
  isOpen,
  activeModule,
  onClose,
  onSelectModule
}: CommandPaletteProps): React.JSX.Element {
  const [query, setQuery] = useState<string>('');
  const { preferences, updatePreferences } = useShellPreferences();

  const filteredModules = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) {
      return APP_MODULES;
    }
    return APP_MODULES.filter(
      (mod) =>
        mod.label.toLowerCase().includes(normalized) ||
        mod.subtitle.toLowerCase().includes(normalized)
    );
  }, [query]);

  return (
    <ResponsiveModal
      isOpen={isOpen}
      eyebrow="Observatory Index"
      title="Quick Navigation & Controls"
      onClose={() => {
        setQuery('');
        onClose();
      }}
    >
      <div className="space-y-4">
        <div className="relative flex items-center rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-elevated)] focus-within:border-[var(--gold-antique)]">
          <Search size={16} className="ml-3.5 text-[var(--ink-pewter)] shrink-0" />
          <input
            type="search"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Jump to module..."
            aria-label="Filter destinations"
            className="w-full min-h-[44px] px-3 py-2 bg-transparent text-[15px] sm:text-[14px] text-[var(--ink-ivory)] placeholder:text-[var(--ink-pewter)] focus:outline-none"
          />
        </div>

        <div className="space-y-1" role="listbox" aria-label="Application modules">
          {filteredModules.map((mod) => {
            const isCurrent = mod.id === activeModule;
            return (
              <button
                key={mod.id}
                type="button"
                role="option"
                aria-selected={isCurrent}
                onClick={() => {
                  onSelectModule(mod.id);
                  setQuery('');
                  onClose();
                }}
                className={`w-full min-h-[48px] px-3.5 py-2.5 rounded-[var(--radius-sm)] flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                  isCurrent
                    ? 'bg-[var(--surface-ash)] border border-[var(--border-alchemical)] text-[var(--gold-champagne)]'
                    : 'bg-[var(--surface-graphite)] border border-[var(--border-hairline)] hover:border-[var(--border-elevated)] text-[var(--ink-ivory)]'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <ModuleIcon moduleId={mod.id} size={17} className="text-[var(--gold-antique)] shrink-0" />
                  <span className="min-w-0">
                    <span className="block text-[14px] font-medium truncate">{mod.label}</span>
                    <span className="block text-[12px] text-[var(--ink-parchment)] truncate">
                      {mod.subtitle}
                    </span>
                  </span>
                </span>
                <span className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)] shrink-0">
                  {mod.romanIndex}
                </span>
              </button>
            );
          })}
          {filteredModules.length === 0 && (
            <p className="py-6 text-center text-[13.5px] text-[var(--ink-pewter)]">
              No destinations match &ldquo;{query}&rdquo;.
            </p>
          )}
        </div>

        <div className="pt-3 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-pewter)]">
            Quick Preference
          </span>
          <button
            type="button"
            onClick={() =>
              updatePreferences({ quotationsEnabled: !preferences.quotationsEnabled })
            }
            className="min-h-[36px] px-3 py-1 rounded-[var(--radius-sm)] bg-[var(--surface-graphite)] border border-[var(--border-hairline)] hover:border-[var(--border-alchemical)] text-[12.5px] text-[var(--ink-ivory)] cursor-pointer"
          >
            {preferences.quotationsEnabled ? 'Hide Quotations' : 'Show Quotations'}
          </button>
        </div>
      </div>
    </ResponsiveModal>
  );
}
