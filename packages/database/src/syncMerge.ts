import type { SyncOperationType, VersionMap } from '@yggdrasil/validation';

/**
 * Returns true iff version map `a` causally dominates (or equals) `b`:
 * for every device d, (a[d] ?? 0) >= (b[d] ?? 0).
 */
export function dominatesVersionMap(a: VersionMap, b: VersionMap): boolean {
  for (const [deviceId, bCount] of Object.entries(b)) {
    const aCount = a[deviceId] ?? 0;
    if (aCount < bCount) {
      return false;
    }
  }
  return true;
}

export function areVersionMapsConcurrent(a: VersionMap, b: VersionMap): boolean {
  return !dominatesVersionMap(a, b) && !dominatesVersionMap(b, a);
}

export function mergeVersionMaps(a: VersionMap, b: VersionMap): VersionMap {
  const keys = new Set<string>([...Object.keys(a), ...Object.keys(b)]);
  const merged: Record<string, number> = {};
  for (const key of keys) {
    merged[key] = Math.max(a[key] ?? 0, b[key] ?? 0);
  }
  return merged;
}

export function incrementVersionMap(vm: VersionMap, deviceId: string): VersionMap {
  return {
    ...vm,
    [deviceId]: (vm[deviceId] ?? 0) + 1
  };
}

export function valuesAreEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

export interface EvaluateRemoteOpInput {
  readonly localRow: Record<string, unknown> | null;
  readonly localVersionMap: VersionMap;
  readonly localLastHlc: string;
  readonly localConcurrentChangedFields: ReadonlySet<string>;
  readonly remoteOpType: SyncOperationType;
  readonly remoteBaseVersionMap: VersionMap;
  readonly remoteNewVersionMap: VersionMap;
  readonly remoteHlc: string;
  readonly remoteChangedFields: Record<string, unknown>;
}

export type RemoteOpDecision =
  | {
      readonly kind: 'apply_create';
      readonly mergedVersionMap: VersionMap;
    }
  | {
      readonly kind: 'apply_causal_successor';
      readonly mergedVersionMap: VersionMap;
      readonly fieldsToApply: Record<string, unknown>;
      readonly autoResolveOpenConflicts: boolean;
    }
  | {
      readonly kind: 'noop_superseded';
      readonly mergedVersionMap: VersionMap;
    }
  | {
      readonly kind: 'auto_merge_disjoint';
      readonly mergedVersionMap: VersionMap;
      readonly fieldsToApply: Record<string, unknown>;
    }
  | {
      readonly kind: 'conflict_field_edit';
      readonly mergedVersionMap: VersionMap;
      readonly conflictingFields: readonly string[];
      readonly provisionalFieldsToApply: Record<string, unknown>;
    }
  | {
      readonly kind: 'conflict_edit_vs_delete';
      readonly mergedVersionMap: VersionMap;
      readonly conflictingFields: readonly string[];
      readonly provisionalFieldsToApply: Record<string, unknown>;
    };

/**
 * Deterministic 3-way causal merge & conflict evaluator implementing
 * SYNC_PROTOCOL.md Section 6 (zero silent Last-Write-Wins data loss).
 */
export function evaluateRemoteOperation(input: EvaluateRemoteOpInput): RemoteOpDecision {
  const {
    localRow,
    localVersionMap,
    localLastHlc,
    localConcurrentChangedFields,
    remoteOpType,
    remoteBaseVersionMap,
    remoteNewVersionMap,
    remoteHlc,
    remoteChangedFields
  } = input;

  // Rule 2: Entity does not exist locally yet
  if (!localRow) {
    return {
      kind: 'apply_create',
      mergedVersionMap: remoteNewVersionMap
    };
  }

  const mergedVm = mergeVersionMaps(localVersionMap, remoteNewVersionMap);

  // Rule 4: Local state already causally dominates or equals the incoming operation
  if (dominatesVersionMap(localVersionMap, remoteNewVersionMap)) {
    return {
      kind: 'noop_superseded',
      mergedVersionMap: localVersionMap
    };
  }

  // Rule 3: Incoming operation is a strict causal successor (saw all local edits)
  if (dominatesVersionMap(remoteBaseVersionMap, localVersionMap)) {
    return {
      kind: 'apply_causal_successor',
      mergedVersionMap: mergedVm,
      fieldsToApply: remoteChangedFields,
      autoResolveOpenConflicts: remoteOpType === 'resolve_conflict'
    };
  }

  // Rule 5: Concurrent mutation (remoteBaseVersionMap || localVersionMap)
  const localIsDeleted = localRow['deleted_at'] !== null && localRow['deleted_at'] !== undefined;
  const remoteIsDelete =
    remoteOpType === 'delete' ||
    (remoteChangedFields['deleted_at'] !== null && remoteChangedFields['deleted_at'] !== undefined);

  // Rule 5D: Concurrent Edit vs Delete -> NEVER silently drop the edited version
  if (localIsDeleted !== remoteIsDelete) {
    if (remoteIsDelete) {
      // Local has edits, remote deleted: keep local edited record alive provisionally (`deleted_at = NULL`)
      return {
        kind: 'conflict_edit_vs_delete',
        mergedVersionMap: mergedVm,
        conflictingFields: ['deleted_at', ...Array.from(localConcurrentChangedFields)],
        provisionalFieldsToApply: { deleted_at: null }
      };
    } else {
      // Local deleted, remote edited: restore remote edited fields provisionally (`deleted_at = NULL`)
      const editedFields = Object.keys(remoteChangedFields).filter((k) => k !== 'deleted_at');
      return {
        kind: 'conflict_edit_vs_delete',
        mergedVersionMap: mergedVm,
        conflictingFields: ['deleted_at', ...editedFields],
        provisionalFieldsToApply: { ...remoteChangedFields, deleted_at: null }
      };
    }
  }

  // Both sides deleted concurrently -> convergent delete
  if (localIsDeleted && remoteIsDelete) {
    return {
      kind: 'auto_merge_disjoint',
      mergedVersionMap: mergedVm,
      fieldsToApply: {}
    };
  }

  // Concurrent updates on an active record: inspect overlapping fields
  const remoteKeys = Object.keys(remoteChangedFields).filter((k) => k !== 'deleted_at');
  const conflictingFields: string[] = [];
  const disjointRemoteFields: Record<string, unknown> = {};

  for (const key of remoteKeys) {
    const remoteVal = remoteChangedFields[key];
    const localVal = localRow[key];

    if (localConcurrentChangedFields.has(key)) {
      // Rule 5B: Convergent identical value on both devices -> no conflict!
      if (!valuesAreEqual(localVal, remoteVal)) {
        conflictingFields.push(key);
      }
    } else {
      // Disjoint field changed only on remote -> safe to apply!
      disjointRemoteFields[key] = remoteVal;
    }
  }

  // Rule 5A & 5B: Zero conflicting fields -> automatic lossless 3-way merge
  if (conflictingFields.length === 0) {
    return {
      kind: 'auto_merge_disjoint',
      mergedVersionMap: mergedVm,
      fieldsToApply: disjointRemoteFields
    };
  }

  // Rule 5C: Same field edited differently on both devices -> surface conflict!
  // Compute deterministic provisional state ordered strictly by HLC so both devices
  // display the exact same provisional row prior to user resolution.
  const remoteWinsProvisional = remoteHlc > localLastHlc;
  const provisionalFieldsToApply: Record<string, unknown> = { ...disjointRemoteFields };
  if (remoteWinsProvisional) {
    for (const field of conflictingFields) {
      provisionalFieldsToApply[field] = remoteChangedFields[field];
    }
  }

  return {
    kind: 'conflict_field_edit',
    mergedVersionMap: mergedVm,
    conflictingFields,
    provisionalFieldsToApply
  };
}
