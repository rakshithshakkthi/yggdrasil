import React, { useCallback, useEffect, useState } from 'react';
import type {
  BackupHistoryEntry,
  RestoreOutcomeReport,
  VerifiedBackupPreview
} from '@yggdrasil/database';
import { MIN_BACKUP_PASSPHRASE_LENGTH } from '@yggdrasil/database';
import type { AppError } from '@yggdrasil/shared';
import { Badge } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import { TextInput } from '../components/FormControls.js';
import { HoldToConfirmButton } from '../components/HoldToConfirmButton.js';
import { HardDrive, Lock, ShieldCheck } from '../components/Icons.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function formatTimestamp(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function triggerFileDownload(filename: string, bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function BackupAndRestorePanel(): React.JSX.Element {
  const { runtime, revision, notifyLocalChange } = useDatabaseRuntime();

  const [history, setHistory] = useState<readonly BackupHistoryEntry[]>([]);
  const [panelError, setPanelError] = useState<AppError | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  // Create Backup form state
  const [backupPassphrase, setBackupPassphrase] = useState<string>('');
  const [backupPassphraseConfirm, setBackupPassphraseConfirm] = useState<string>('');
  const [creatingBackup, setCreatingBackup] = useState<boolean>(false);
  const [backupFormError, setBackupFormError] = useState<string | null>(null);

  // Verify & Restore state
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [selectedArchiveBytes, setSelectedArchiveBytes] = useState<Uint8Array | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState<string>('');
  const [verifying, setVerifying] = useState<boolean>(false);
  const [verifiedPreview, setVerifiedPreview] = useState<VerifiedBackupPreview | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoreOutcome, setRestoreOutcome] = useState<RestoreOutcomeReport | null>(null);

  const loadHistory = useCallback(async () => {
    if (!runtime) return;
    const res = await runtime.backup.listBackupHistory();
    if (res.ok) {
      setHistory(res.value);
    }
  }, [runtime]);

  useEffect(() => {
    void loadHistory();
  }, [loadHistory, revision]);

  const handleCreateBackup = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault();
    if (!runtime) return;
    setBackupFormError(null);
    setPanelError(null);

    if (backupPassphrase.length < MIN_BACKUP_PASSPHRASE_LENGTH) {
      setBackupFormError(
        `Passphrase must be at least ${MIN_BACKUP_PASSPHRASE_LENGTH} characters long.`
      );
      return;
    }
    if (backupPassphrase !== backupPassphraseConfirm) {
      setBackupFormError('Passphrase confirmation does not match.');
      return;
    }

    setCreatingBackup(true);
    const res = await runtime.backup.createEncryptedBackup(backupPassphrase);
    setCreatingBackup(false);

    if (!res.ok) {
      setPanelError(res.error);
      return;
    }

    triggerFileDownload(res.value.filename, res.value.archiveBytes);
    setBackupPassphrase('');
    setBackupPassphraseConfirm('');
    setStatusMessage(
      `Encrypted backup "${res.value.filename}" created and self-verified (${formatBytes(res.value.archiveBytes.byteLength)}). Save it locally or onto an external USB drive.`
    );
    await loadHistory();
  };

  const handleSelectArchiveFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ): Promise<void> => {
    const file = event.target.files?.[0];
    setVerifiedPreview(null);
    setRestoreError(null);
    setRestoreOutcome(null);
    if (!file) {
      setSelectedFileName(null);
      setSelectedArchiveBytes(null);
      return;
    }
    const buf = await file.arrayBuffer();
    setSelectedFileName(file.name);
    setSelectedArchiveBytes(new Uint8Array(buf));
  };

  const handleVerifyArchive = async (): Promise<void> => {
    if (!runtime || !selectedArchiveBytes) return;
    setRestoreError(null);
    setVerifiedPreview(null);
    setRestoreOutcome(null);

    if (!restorePassphrase) {
      setRestoreError('Enter the backup passphrase to verify the encrypted archive.');
      return;
    }

    setVerifying(true);
    const res = await runtime.backup.verifyEncryptedBackup(
      selectedArchiveBytes,
      restorePassphrase
    );
    setVerifying(false);

    if (!res.ok) {
      setRestoreError(res.error.userMessage);
      return;
    }
    setVerifiedPreview(res.value);
  };

  const handleConfirmedRestore = async (): Promise<void> => {
    if (!runtime || !selectedArchiveBytes || !verifiedPreview) return;
    setRestoreError(null);
    const res = await runtime.backup.restoreVerifiedBackup(
      selectedArchiveBytes,
      restorePassphrase
    );
    if (!res.ok) {
      setRestoreError(res.error.userMessage);
      return;
    }
    setRestoreOutcome(res.value);
    setVerifiedPreview(null);
    setRestorePassphrase('');
    setStatusMessage(
      `Restore verified and complete (${res.value.restoredTotalRecords} records). Pre-restore recovery snapshot preserved (${res.value.preRestoreSnapshotId.slice(0, 13)}...).`
    );
    notifyLocalChange();
  };

  return (
    <SurfaceCard
      variant="alchemical"
      romanIndex="VI"
      eyebrow="Encrypted Local & External USB Recovery"
      title="Encrypted Backups (.yggbak) & Verified Restore"
      subtitle="PBKDF2-SHA256 + AES-256-GCM authenticated encryption with AAD headers, SHA-256 inner digest verification, and automatic pre-restore recovery snapshots."
      headerAction={
        <Badge tone="verdigris" mono>
          AES-256-GCM + AAD
        </Badge>
      }
    >
      {panelError && (
        <div className="mb-4">
          <ErrorBanner error={panelError} onRetry={() => setPanelError(null)} />
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          data-testid="backup-status-banner"
          className="mb-4 rounded-[var(--radius-sm)] border border-[#3D5C51] bg-[rgba(110,152,135,0.12)] px-3.5 py-2.5 flex items-center justify-between gap-3"
        >
          <p className="text-[13px] text-[var(--ink-ivory)]">{statusMessage}</p>
          <Button size="sm" variant="ghost" onClick={() => setStatusMessage(null)}>
            Dismiss
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Column 1: Create Encrypted Backup */}
        <form
          onSubmit={(e) => void handleCreateBackup(e)}
          className="rounded-[var(--radius-md)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-4 space-y-3.5"
        >
          <div className="flex items-center gap-2">
            <Lock size={16} className="text-[var(--gold-antique)] shrink-0" />
            <h4 className="text-[15px] font-medium text-[var(--ink-ivory)]">
              Create Encrypted Backup (.yggbak)
            </h4>
          </div>
          <p className="text-[12.5px] text-[var(--ink-parchment)] leading-relaxed">
            Exports all domain records, settings, and sync metadata into a self-verified encrypted
            archive suitable for local storage or external USB drives (macOS /Volumes &amp; Android
            USB-C OTG).
          </p>

          {backupFormError && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[#7D3A3A] bg-[rgba(176,74,74,0.12)] px-3 py-2 text-[12.5px] text-[var(--ink-ivory)]"
            >
              {backupFormError}
            </div>
          )}

          <div>
            <label
              htmlFor="backup-passphrase"
              className="block mb-1 text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-parchment)]"
            >
              Encryption Passphrase (min {MIN_BACKUP_PASSPHRASE_LENGTH} chars)
            </label>
            <TextInput
              id="backup-passphrase"
              type="password"
              value={backupPassphrase}
              onChange={(e) => setBackupPassphrase(e.target.value)}
              placeholder="Enter strong passphrase"
              autoComplete="new-password"
            />
          </div>

          <div>
            <label
              htmlFor="backup-passphrase-confirm"
              className="block mb-1 text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-parchment)]"
            >
              Confirm Passphrase
            </label>
            <TextInput
              id="backup-passphrase-confirm"
              type="password"
              value={backupPassphraseConfirm}
              onChange={(e) => setBackupPassphraseConfirm(e.target.value)}
              placeholder="Re-enter passphrase"
              autoComplete="new-password"
            />
          </div>

          <Button
            type="submit"
            variant="primary"
            disabled={creatingBackup}
            leftIcon={<HardDrive size={15} />}
          >
            {creatingBackup ? 'Encrypting & Verifying...' : 'Create & Download .yggbak'}
          </Button>
        </form>

        {/* Column 2: Verify & 8-Stage Restore */}
        <div className="rounded-[var(--radius-md)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-4 space-y-3.5">
          <div className="flex items-center gap-2">
            <ShieldCheck size={16} className="text-[#8FB8A7] shrink-0" />
            <h4 className="text-[15px] font-medium text-[var(--ink-ivory)]">
              Verify &amp; Restore Backup
            </h4>
          </div>
          <p className="text-[12.5px] text-[var(--ink-parchment)] leading-relaxed">
            Every archive is authenticated (AES-GCM + AAD), SHA-256 verified, and schema-checked
            before restore. An automatic pre-restore snapshot protects your live database.
          </p>

          {restoreError && (
            <div
              role="alert"
              className="rounded-[var(--radius-sm)] border border-[#7D3A3A] bg-[rgba(176,74,74,0.12)] px-3 py-2 text-[12.5px] text-[var(--ink-ivory)]"
            >
              {restoreError}
            </div>
          )}

          <div>
            <label
              htmlFor="restore-file-input"
              className="block mb-1 text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-parchment)]"
            >
              Select .yggbak File
            </label>
            <input
              id="restore-file-input"
              type="file"
              accept=".yggbak,application/octet-stream"
              onChange={(e) => void handleSelectArchiveFile(e)}
              className="block w-full text-[12.5px] text-[var(--ink-parchment)] file:mr-3 file:py-1.5 file:px-3 file:rounded-[var(--radius-sm)] file:border file:border-[var(--border-alchemical)] file:bg-[var(--surface-graphite)] file:text-[var(--ink-ivory)] file:cursor-pointer"
            />
            {selectedFileName && (
              <p className="mt-1 font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                Loaded: {selectedFileName} ({formatBytes(selectedArchiveBytes?.byteLength ?? 0)})
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="restore-passphrase"
              className="block mb-1 text-[11px] font-semibold uppercase tracking-[0.10em] text-[var(--ink-parchment)]"
            >
              Archive Passphrase
            </label>
            <TextInput
              id="restore-passphrase"
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="Passphrase used when creating backup"
              autoComplete="current-password"
            />
          </div>

          <Button
            variant="secondary"
            disabled={!selectedArchiveBytes || verifying}
            onClick={() => void handleVerifyArchive()}
          >
            {verifying ? 'Verifying Cryptographic Integrity...' : 'Verify Backup File'}
          </Button>

          {verifiedPreview && (
            <div
              data-testid="verified-backup-preview"
              className="rounded-[var(--radius-sm)] bg-[var(--surface-graphite)] border border-[var(--border-alchemical)] p-3 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <Badge tone="verdigris">Integrity Verified</Badge>
                <span className="font-mono-telemetry text-[11px] text-[var(--gold-champagne)]">
                  Schema v{verifiedPreview.manifest.schemaVersion}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-[12px]">
                <div>
                  <dt className="text-[var(--ink-pewter)]">Source Device</dt>
                  <dd className="text-[var(--ink-ivory)] font-medium">
                    {verifiedPreview.manifest.sourceDeviceName}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-pewter)]">Created</dt>
                  <dd className="font-mono-telemetry text-[var(--ink-ivory)]">
                    {formatTimestamp(verifiedPreview.manifest.createdAtUtc)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-pewter)]">Backup Records</dt>
                  <dd className="font-mono-telemetry text-[var(--gold-champagne)]">
                    {verifiedPreview.backupTotalRecords}
                  </dd>
                </div>
                <div>
                  <dt className="text-[var(--ink-pewter)]">Current Live Records</dt>
                  <dd className="font-mono-telemetry text-[var(--ink-parchment)]">
                    {verifiedPreview.currentTotalRecords}
                  </dd>
                </div>
              </dl>
              <HoldToConfirmButton
                label="Hold to Restore Verified Backup"
                onConfirm={() => void handleConfirmedRestore()}
              />
            </div>
          )}

          {restoreOutcome && (
            <div
              data-testid="restore-outcome-summary"
              className="rounded-[var(--radius-sm)] border border-[#3D5C51] bg-[rgba(110,152,135,0.12)] p-3 text-[12.5px] text-[var(--ink-ivory)] space-y-1"
            >
              <p className="font-medium">Verified Restore Completed</p>
              <p className="font-mono-telemetry text-[11.5px] text-[var(--ink-parchment)]">
                Records restored: {restoreOutcome.restoredTotalRecords} &middot; Integrity OK &middot;
                FK Check OK
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Backup History List */}
      {history.length > 0 && (
        <div className="mt-5 pt-4 border-t border-[var(--border-hairline)] space-y-2">
          <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--ink-pewter)]">
            Recent Encrypted Backups ({history.length})
          </p>
          <div className="space-y-1.5" data-testid="backup-history-list">
            {history.slice(0, 6).map((item) => (
              <div
                key={item.backupId}
                className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <Badge tone="verdigris">Verified</Badge>
                  <span className="font-mono-telemetry text-[var(--ink-ivory)] truncate">
                    {item.filename}
                  </span>
                </div>
                <span className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                  {item.totalRecords} rows &middot; {formatBytes(item.byteLength)} &middot;{' '}
                  {formatTimestamp(item.createdAtUtc)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </SurfaceCard>
  );
}
