import { describe, expect, it } from 'vitest';
import {
  areVersionMapsConcurrent,
  dominatesVersionMap,
  evaluateRemoteOperation,
  mergeVersionMaps
} from '@yggdrasil/database';

describe('Causal version_map math & deterministic 3-way merge engine', () => {
  it('computes causal dominance, concurrency, and element-wise max merge accurately', () => {
    const macOnly = { mac: 2 };
    const both = { mac: 2, android: 1 };
    const androidBranch = { mac: 1, android: 2 };

    expect(dominatesVersionMap(both, macOnly)).toBe(true);
    expect(dominatesVersionMap(macOnly, both)).toBe(false);
    expect(areVersionMapsConcurrent(macOnly, androidBranch)).toBe(true);
    expect(mergeVersionMaps(macOnly, androidBranch)).toEqual({ mac: 2, android: 2 });
  });

  it('auto-merges concurrent edits to disjoint fields without raising a conflict', () => {
    const decision = evaluateRemoteOperation({
      localRow: {
        id: 't1',
        title: 'Mac updated title',
        priority: 'medium',
        deleted_at: null
      },
      localVersionMap: { mac: 2 },
      localLastHlc: '000001700000001-0001-mac00001',
      localConcurrentChangedFields: new Set(['title']),
      remoteOpType: 'update',
      remoteBaseVersionMap: { mac: 1 },
      remoteNewVersionMap: { mac: 1, android: 1 },
      remoteHlc: '000001700000002-0001-and00001',
      remoteChangedFields: { priority: 'critical' }
    });

    expect(decision.kind).toBe('auto_merge_disjoint');
    if (decision.kind === 'auto_merge_disjoint') {
      expect(decision.fieldsToApply).toEqual({ priority: 'critical' });
      expect(decision.mergedVersionMap).toEqual({ mac: 2, android: 1 });
    }
  });

  it('auto-merges concurrent edits to the same field when both devices wrote the identical value', () => {
    const decision = evaluateRemoteOperation({
      localRow: { id: 't1', status: 'completed', deleted_at: null },
      localVersionMap: { mac: 2 },
      localLastHlc: '000001700000001-0001-mac00001',
      localConcurrentChangedFields: new Set(['status']),
      remoteOpType: 'update',
      remoteBaseVersionMap: { mac: 1 },
      remoteNewVersionMap: { mac: 1, android: 1 },
      remoteHlc: '000001700000002-0001-and00001',
      remoteChangedFields: { status: 'completed' }
    });

    expect(decision.kind).toBe('auto_merge_disjoint');
  });

  it('surfaces concurrent_field_edit when both devices change the same field differently', () => {
    const decision = evaluateRemoteOperation({
      localRow: { id: 't1', title: 'Mac Title', deleted_at: null },
      localVersionMap: { mac: 2 },
      localLastHlc: '000001700000001-0001-mac00001',
      localConcurrentChangedFields: new Set(['title']),
      remoteOpType: 'update',
      remoteBaseVersionMap: { mac: 1 },
      remoteNewVersionMap: { mac: 1, android: 1 },
      remoteHlc: '000001700000009-0001-and00001',
      remoteChangedFields: { title: 'Android Title' }
    });

    expect(decision.kind).toBe('conflict_field_edit');
    if (decision.kind === 'conflict_field_edit') {
      expect(decision.conflictingFields).toEqual(['title']);
      expect(decision.provisionalFieldsToApply).toEqual({ title: 'Android Title' });
    }
  });

  it('surfaces edit_vs_delete and preserves the edited record provisionally', () => {
    const decision = evaluateRemoteOperation({
      localRow: { id: 't1', title: 'Edited on Mac', deleted_at: null },
      localVersionMap: { mac: 2 },
      localLastHlc: '000001700000002-0001-mac00001',
      localConcurrentChangedFields: new Set(['title']),
      remoteOpType: 'delete',
      remoteBaseVersionMap: { mac: 1 },
      remoteNewVersionMap: { mac: 1, android: 1 },
      remoteHlc: '000001700000005-0001-and00001',
      remoteChangedFields: { deleted_at: '2026-12-21T10:00:00.000Z' }
    });

    expect(decision.kind).toBe('conflict_edit_vs_delete');
    if (decision.kind === 'conflict_edit_vs_delete') {
      expect(decision.provisionalFieldsToApply['deleted_at']).toBeNull();
    }
  });
});
