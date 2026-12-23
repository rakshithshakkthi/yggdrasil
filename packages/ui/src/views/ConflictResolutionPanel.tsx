import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  ConflictResolutionChoice,
  SyncConflictRecord,
  SyncSessionRecord
} from '@yggdrasil/database';
import type { AppError } from '@yggdrasil/shared';
import { Badge } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { ErrorBanner } from '../components/ErrorBoundary.js';
import { TextInput } from '../components/FormControls.js';
import { AlertTriangle, Check, RefreshCw, ShieldCheck } from '../components/Icons.js';
import { SurfaceCard } from '../components/SurfaceCard.js';
import { useDatabaseRuntime } from '../context/DatabaseContext.js';

function formatEntityTypeLabel(entityType: string): string {
  return entityType
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

function formatConflictTypeLabel(conflictType: SyncConflictRecord['conflictType']): string {
  switch (conflictType) {
    case 'concurrent_field_edit':
      return 'Concurrent Field Edit';
    case 'edit_vs_delete':
      return 'Edit vs. Delete';
    case 'incompatible_operation':
      return 'Incompatible Operation';
  }
}

function formatIsoTimestamp(iso: string | null): string {
  if (!iso) return 'Unknown';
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

function formatFieldValue(val: unknown): string {
  if (val === null || val === undefined) return '(empty)';
  if (typeof val === 'string') return val.length === 0 ? '(empty string)' : val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return JSON.stringify(val);
}

export function ConflictResolutionPanel(): React.JSX.Element {
  const { runtime, revision, notifyLocalChange } = useDatabaseRuntime();

  const [conflicts, setConflicts] = useState<readonly SyncConflictRecord[]>([]);
  const [sessions, setSessions] = useState<readonly SyncSessionRecord[]>([]);
  const [pendingOpsCount, setPendingOpsCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [panelError, setPanelError] = useState<AppError | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);

  // Custom merge inline state keyed by conflictId -> field -> draft string
  const [customOpenId, setCustomOpenId] = useState<string | null>(null);
  const [customDrafts, setCustomDrafts] = useState<Record<string, string>>({});

  const loadSyncState = useCallback(async () => {
    if (!runtime) return;
    setLoading(true);
    const [confRes, sessRes, peerRes] = await Promise.all([
      runtime.sync.listConflicts(),
      runtime.sync.listRecentSyncSessions(6),
      runtime.devices.getActiveAuthorisedPeer()
    ]);

    if (!confRes.ok) {
      setPanelError(confRes.error);
      setLoading(false);
      return;
    }

    const peerId = peerRes.ok ? (peerRes.value?.id ?? null) : null;
    const pending = await runtime.sync.countPendingLocalOperations(peerId);

    setConflicts(confRes.value);
    setSessions(sessRes.ok ? sessRes.value : []);
    setPendingOpsCount(pending);
    setPanelError(null);
    setLoading(false);
  }, [runtime]);

  useEffect(() => {
    void loadSyncState();
  }, [loadSyncState, revision]);

  const openConflicts = useMemo(
    () => conflicts.filter((c) => c.status === 'open'),
    [conflicts]
  );
  const resolvedConflicts = useMemo(
    () => conflicts.filter((c) => c.status === 'resolved'),
    [conflicts]
  );

  const localPlatform = runtime?.identity.platform ?? 'macos';

  const handleResolve = async (
    conflict: SyncConflictRecord,
    choice: ConflictResolutionChoice,
    customFields?: Record<string, string | number | null>
  ): Promise<void> => {
    if (!runtime) return;
    setBusyConflictId(conflict.id);
    setPanelError(null);

    const res = await runtime.sync.resolveConflict(conflict.id, choice, customFields);
    setBusyConflictId(null);

    if (!res.ok) {
      setPanelError(res.error);
      return;
    }

    setCustomOpenId(null);
    setCustomDrafts({});
    setStatusMessage(
      `Resolved ${formatEntityTypeLabel(conflict.entityType)} conflict (${choice.replace(/_/g, ' ')}). Resolution recorded as a synchronisable operation.`
    );
    notifyLocalChange();
  };

  const handleRunTombstoneGc = async (): Promise<void> => {
    if (!runtime) return;
    setPanelError(null);
    const res = await runtime.sync.runTombstoneGarbageCollection(90);
    if (!res.ok) {
      setPanelError(res.error);
      return;
    }
    if (res.value.skippedReason) {
      setStatusMessage(res.value.skippedReason);
    } else {
      setStatusMessage(
        `Tombstone retention check complete: ${res.value.deletedRowsCount} acknowledged records older than 90 days purged.`
      );
    }
    notifyLocalChange();
  };

  return (
    <SurfaceCard
      variant="graphite"
      romanIndex="V"
      eyebrow="Causal Operation Log & Conflict Ledger"
      title="Synchronisation Engine & Conflict Resolution"
      subtitle="Zero silent last-write-wins overwrites. Concurrent edits on the same field or edit-vs-delete collisions require deliberate user resolution."
      headerAction={
        <div className="flex items-center gap-2">
          <Badge tone={openConflicts.length > 0 ? 'cinnabar' : 'verdigris'} mono>
            {openConflicts.length} Open {openConflicts.length === 1 ? 'Conflict' : 'Conflicts'}
          </Badge>
          <Badge tone="gold" mono>
            {pendingOpsCount} Pending Ops
          </Badge>
        </div>
      }
    >
      {panelError && (
        <div className="mb-4">
          <ErrorBanner error={panelError} onRetry={() => void loadSyncState()} />
        </div>
      )}

      {statusMessage && (
        <div
          role="status"
          className="mb-4 rounded-[var(--radius-sm)] border border-[#3D5C51] bg-[rgba(110,152,135,0.12)] px-3.5 py-2.5 flex items-center justify-between gap-3"
        >
          <p className="text-[13px] text-[var(--ink-ivory)]">{statusMessage}</p>
          <Button size="sm" variant="ghost" onClick={() => setStatusMessage(null)}>
            Dismiss
          </Button>
        </div>
      )}

      {loading ? (
        <p className="text-[13.5px] text-[var(--ink-pewter)]">Inspecting operation log and conflict ledger...</p>
      ) : (
        <div className="space-y-5">
          {/* Open Conflicts Section */}
          {openConflicts.length === 0 ? (
            <div className="rounded-[var(--radius-md)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <ShieldCheck size={18} className="mt-0.5 shrink-0 text-[#8FB8A7]" />
                <div>
                  <h4 className="text-[14px] font-medium text-[var(--ink-ivory)]">
                    No Unresolved Synchronisation Conflicts
                  </h4>
                  <p className="mt-0.5 text-[12.5px] text-[var(--ink-parchment)]">
                    All local and synchronised records are causally consistent.
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void handleRunTombstoneGc()}
                leftIcon={<RefreshCw size={14} />}
              >
                Run 90-Day Tombstone Check
              </Button>
            </div>
          ) : (
            <div className="space-y-4" data-testid="open-conflicts-list">
              {openConflicts.map((conflict) => {
                const macSnapshot =
                  localPlatform === 'macos' ? conflict.localSnapshot : conflict.remoteSnapshot;
                const androidSnapshot =
                  localPlatform === 'android' ? conflict.localSnapshot : conflict.remoteSnapshot;
                const macTs =
                  localPlatform === 'macos' ? conflict.localTimestamp : conflict.remoteTimestamp;
                const androidTs =
                  localPlatform === 'android' ? conflict.localTimestamp : conflict.remoteTimestamp;
                const macId =
                  localPlatform === 'macos' ? conflict.localDeviceId : conflict.remoteDeviceId;
                const androidId =
                  localPlatform === 'android' ? conflict.localDeviceId : conflict.remoteDeviceId;
                const isCustomOpen = customOpenId === conflict.id;
                const isBusy = busyConflictId === conflict.id;

                return (
                  <div
                    key={conflict.id}
                    data-testid={`conflict-card-${conflict.id}`}
                    className="rounded-[var(--radius-md)] bg-[var(--surface-void)] border border-[#7D3A3A] p-4 space-y-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <AlertTriangle size={15} className="text-[#E3928B] shrink-0" />
                          <Badge tone="cinnabar">
                            {formatConflictTypeLabel(conflict.conflictType)}
                          </Badge>
                          <Badge tone="gold" mono>
                            {formatEntityTypeLabel(conflict.entityType)}
                          </Badge>
                        </div>
                        <p className="font-mono-telemetry text-[11.5px] text-[var(--ink-pewter)] break-all">
                          Record ID: {conflict.entityId}
                        </p>
                      </div>
                      <span className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                        Detected {formatIsoTimestamp(conflict.createdAt)}
                      </span>
                    </div>

                    {/* Field-by-field MacBook vs Android Comparison */}
                    <div className="space-y-2.5">
                      {conflict.conflictingFields.map((field) => (
                        <div
                          key={field}
                          className="rounded-[var(--radius-sm)] bg-[var(--surface-graphite)] border border-[var(--border-hairline)] p-3 space-y-2"
                        >
                          <p className="font-mono-telemetry text-[11.5px] uppercase tracking-[0.08em] text-[var(--gold-champagne)]">
                            Field: {field}
                          </p>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
                            <div className="rounded-[var(--radius-xs)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-2.5">
                              <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-pewter)]">
                                MacBook Value &middot; {formatIsoTimestamp(macTs)}
                              </p>
                              <p className="mt-1 text-[var(--ink-ivory)] break-words">
                                {formatFieldValue(macSnapshot[field])}
                              </p>
                              <p className="mt-1 font-mono-telemetry text-[10.5px] text-[var(--ink-pewter)] truncate">
                                Device: {macId.slice(0, 13)}...
                              </p>
                            </div>
                            <div className="rounded-[var(--radius-xs)] bg-[var(--surface-void)] border border-[var(--border-hairline)] p-2.5">
                              <p className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-pewter)]">
                                Android Value &middot; {formatIsoTimestamp(androidTs)}
                              </p>
                              <p className="mt-1 text-[var(--ink-ivory)] break-words">
                                {formatFieldValue(androidSnapshot[field])}
                              </p>
                              <p className="mt-1 font-mono-telemetry text-[10.5px] text-[var(--ink-pewter)] truncate">
                                Device: {androidId.slice(0, 13)}...
                              </p>
                            </div>
                          </div>

                          {isCustomOpen && conflict.conflictType === 'concurrent_field_edit' && (
                            <div className="pt-2">
                              <label
                                htmlFor={`custom-${conflict.id}-${field}`}
                                className="block mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--gold-antique)]"
                              >
                                Custom Merged Value for {field}
                              </label>
                              <TextInput
                                id={`custom-${conflict.id}-${field}`}
                                value={customDrafts[field] ?? ''}
                                onChange={(e) =>
                                  setCustomDrafts((prev) => ({
                                    ...prev,
                                    [field]: e.target.value
                                  }))
                                }
                              />
                            </div>
                          )}
                        </div>
                      ))}
                    </div>

                    {/* Deliberate Resolution Actions */}
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      {conflict.conflictType === 'concurrent_field_edit' && (
                        <>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={isBusy}
                            onClick={() => void handleResolve(conflict, 'keep_macos')}
                          >
                            Keep MacBook Value
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isBusy}
                            onClick={() => void handleResolve(conflict, 'keep_android')}
                          >
                            Keep Android Value
                          </Button>
                          {!isCustomOpen ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={isBusy}
                              onClick={() => {
                                const initial: Record<string, string> = {};
                                for (const f of conflict.conflictingFields) {
                                  initial[f] = String(macSnapshot[f] ?? '');
                                }
                                setCustomDrafts(initial);
                                setCustomOpenId(conflict.id);
                              }}
                            >
                              Custom Merge
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="sm"
                                variant="primary"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleResolve(conflict, 'custom_merge', customDrafts)
                                }
                                leftIcon={<Check size={14} />}
                              >
                                Apply Custom Merge
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => setCustomOpenId(null)}
                              >
                                Cancel
                              </Button>
                            </>
                          )}
                        </>
                      )}

                      {conflict.conflictType === 'edit_vs_delete' && (
                        <>
                          <Button
                            size="sm"
                            variant="primary"
                            disabled={isBusy}
                            onClick={() => void handleResolve(conflict, 'restore_edited')}
                          >
                            Keep Edited Record
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={isBusy}
                            onClick={() => void handleResolve(conflict, 'confirm_delete')}
                          >
                            Confirm Deletion
                          </Button>
                        </>
                      )}

                      {conflict.conflictType === 'incompatible_operation' && (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={isBusy}
                          onClick={() =>
                            void handleResolve(
                              conflict,
                              localPlatform === 'macos' ? 'keep_macos' : 'keep_android'
                            )
                          }
                        >
                          Acknowledge Diagnostic Error
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Resolved Conflicts History */}
          {resolvedConflicts.length > 0 && (
            <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--ink-pewter)]">
                Resolved Conflicts ({resolvedConflicts.length})
              </p>
              <div className="space-y-1.5">
                {resolvedConflicts.slice(0, 5).map((rc) => (
                  <div
                    key={rc.id}
                    className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  >
                    <div className="flex items-center gap-2">
                      <Badge tone="verdigris">Resolved</Badge>
                      <span className="text-[var(--ink-ivory)]">
                        {formatEntityTypeLabel(rc.entityType)}
                      </span>
                      <span className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                        ({rc.resolutionChoice ?? 'peer_resolved'})
                      </span>
                    </div>
                    <span className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                      {formatIsoTimestamp(rc.resolvedAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recent Sync Sessions */}
          {sessions.length > 0 && (
            <div className="pt-2 border-t border-[var(--border-hairline)] space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[var(--ink-pewter)]">
                Recent Synchronisation Sessions
              </p>
              <div className="space-y-1.5">
                {sessions.map((s) => (
                  <div
                    key={s.id}
                    className="rounded-[var(--radius-sm)] bg-[var(--surface-void)] border border-[var(--border-hairline)] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[12px]"
                  >
                    <div className="flex items-center gap-2">
                      <Badge
                        tone={
                          s.status === 'completed'
                            ? 'verdigris'
                            : s.status === 'interrupted'
                              ? 'amber'
                              : 'cinnabar'
                        }
                      >
                        {s.status}
                      </Badge>
                      <span className="font-mono-telemetry text-[var(--ink-parchment)]">
                        Sent {s.opsSent} &middot; Received {s.opsReceived}
                      </span>
                    </div>
                    <span className="font-mono-telemetry text-[11px] text-[var(--ink-pewter)]">
                      {formatIsoTimestamp(s.startedAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </SurfaceCard>
  );
}
