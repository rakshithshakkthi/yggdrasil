import React, { useState } from 'react';
import type { ReducedMotionPreference } from '@yggdrasil/validation';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';
import { useShellPreferences } from '../context/ShellPreferencesContext.js';
import { Badge } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { SegmentedControl, ToggleSwitch } from '../components/FormControls.js';
import { HoldToConfirmButton } from '../components/HoldToConfirmButton.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { BackupAndRestorePanel } from './BackupAndRestorePanel.js';
import { ConflictResolutionPanel } from './ConflictResolutionPanel.js';
import { DevicePairingAndSyncPanel } from './DevicePairingAndSyncPanel.js';

type SettingsTab = 'general' | 'sync' | 'backups';

export function SettingsShellView(): React.JSX.Element {
  const { platform, preferences, effectiveReducedMotion, updatePreferences, resetPreferences } =
    useShellPreferences();
  const dbState = useDatabaseRuntime();
  const [tab, setTab] = useState<SettingsTab>('general');
  const [resetConfirmedBanner, setResetConfirmedBanner] = useState<boolean>(false);

  return (
    <div className="space-y-[21px]">
      {resetConfirmedBanner && (
        <div
          role="status"
          className="rounded-[var(--radius-md)] border border-[#3D5C51] bg-[rgba(110,152,135,0.12)] px-4 py-3 flex items-center justify-between gap-3"
        >
          <p className="text-[13.5px] text-[var(--ink-ivory)]">
            Interface preferences were restored to their default configuration.
          </p>
          <Button size="sm" variant="ghost" onClick={() => setResetConfirmedBanner(false)}>
            Dismiss
          </Button>
        </div>
      )}

      {/* Clean 3-Tab Settings Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-[13px]">
        <SegmentedControl<SettingsTab>
          ariaLabel="Settings sections"
          value={tab}
          options={[
            { value: 'general', label: 'General' },
            { value: 'sync', label: 'Sync & Devices' },
            { value: 'backups', label: 'Backups' }
          ]}
          onChange={setTab}
        />

        <div className="flex items-center gap-[8px]">
          <Badge tone="neutral" mono>
            {platform === 'macos' ? 'macOS' : 'Android'} &middot; v1.0.0
          </Badge>
          {dbState.phase === 'ready' && (
            <Badge tone="gold" mono>
              Local SQLite
            </Badge>
          )}
        </div>
      </div>

      {tab === 'general' && (
        <SurfaceCard
          variant="alchemical"
          eyebrow="Preferences"
          title="Interface & Atmosphere"
          subtitle="Stored locally on this device."
        >
          <div className="divide-y divide-[var(--border-hairline)]">
            <ToggleSwitch
              label="Philosophical Quotations"
              description="Show daily reflections on the Dashboard and module headers."
              checked={preferences.quotationsEnabled}
              onChange={(checked) => updatePreferences({ quotationsEnabled: checked })}
            />
            <ToggleSwitch
              label="Growth & Progression Indicators"
              description="Show XP, levels, and milestones derived from completed work."
              checked={preferences.gamificationEnabled}
              onChange={(checked) => updatePreferences({ gamificationEnabled: checked })}
            />
            <ToggleSwitch
              label="Background Artwork"
              description="Display the locally bundled obsidian topographic artwork."
              checked={preferences.atmosphericBackdropsEnabled}
              onChange={(checked) => updatePreferences({ atmosphericBackdropsEnabled: checked })}
            />

            <div className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-[14px] font-medium text-[var(--ink-ivory)]">
                  Motion &amp; Transitions
                </p>
                <p className="mt-0.5 text-[12.5px] text-[var(--ink-parchment)]">
                  Active profile:{' '}
                  <span className="font-mono-telemetry text-[var(--gold-champagne)]">
                    {effectiveReducedMotion ? 'reduced' : 'standard'}
                  </span>
                </p>
              </div>
              <SegmentedControl<ReducedMotionPreference>
                ariaLabel="Motion preference"
                value={preferences.reducedMotion}
                options={[
                  { value: 'system', label: 'System' },
                  { value: 'reduce', label: 'Reduced' },
                  { value: 'full', label: 'Full' }
                ]}
                onChange={(next) => updatePreferences({ reducedMotion: next })}
              />
            </div>
          </div>

          <div className="mt-5 pt-4 border-t border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-3">
            <p className="text-[12.5px] text-[var(--ink-pewter)]">
              Hold continuously to restore default preferences.
            </p>
            <HoldToConfirmButton
              label="Hold to Reset Preferences"
              onConfirm={() => {
                resetPreferences();
                setResetConfirmedBanner(true);
              }}
            />
          </div>
        </SurfaceCard>
      )}

      {tab === 'sync' && (
        <div className="space-y-[21px]">
          <DevicePairingAndSyncPanel />
          <ConflictResolutionPanel />
        </div>
      )}

      {tab === 'backups' && <BackupAndRestorePanel />}
    </div>
  );
}
