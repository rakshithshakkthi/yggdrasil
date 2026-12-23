import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { initializeDatabaseRuntime, type YggdrasilDatabaseRuntime } from '@yggdrasil/database';
import { NodeSqliteDatabaseAdapter } from '@yggdrasil/database/node';
import { createAppError, err } from '@yggdrasil/shared';
import {
  executeTwoWaySyncSession,
  type SyncPeerRpcClient
} from '@yggdrasil/sync';
import {
  generateEcdsaP256DeviceCertificate,
  NodeMtlsSyncTransport
} from '@yggdrasil/sync/node';

interface DeviceRig {
  readonly dbPath: string;
  runtime: YggdrasilDatabaseRuntime;
  transport: NodeMtlsSyncTransport;
  readonly keyMaterial: ReturnType<typeof generateEcdsaP256DeviceCertificate>;
}

const activeRigs: DeviceRig[] = [];
const tempDirs: string[] = [];

async function createDeviceRig(
  platform: 'macos' | 'android',
  name: string
): Promise<DeviceRig> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `ygg-m5-${platform}-`));
  tempDirs.push(dir);
  const dbPath = path.join(dir, 'yggdrasil.db');
  const adapter = new NodeSqliteDatabaseAdapter(dbPath);
  const rtRes = await initializeDatabaseRuntime(adapter, platform, name);
  if (!rtRes.ok) throw new Error(rtRes.error.userMessage);
  const keyMaterial = generateEcdsaP256DeviceCertificate(rtRes.value.identity.deviceId);
  const transport = new NodeMtlsSyncTransport({
    runtime: rtRes.value,
    listenHost: '127.0.0.1',
    allowLoopback: true,
    keyMaterial
  });
  const idRes = await transport.ensureCryptographicIdentity();
  if (!idRes.ok) throw new Error(idRes.error.userMessage);

  const rig: DeviceRig = {
    dbPath,
    runtime: rtRes.value,
    transport,
    keyMaterial
  };
  activeRigs.push(rig);
  return rig;
}

async function restartDeviceRig(
  rig: DeviceRig,
  platform: 'macos' | 'android',
  name: string
): Promise<void> {
  await rig.transport.close();
  await rig.runtime.adapter.close();
  const adapter = new NodeSqliteDatabaseAdapter(rig.dbPath);
  const rtRes = await initializeDatabaseRuntime(adapter, platform, name);
  if (!rtRes.ok) throw new Error(rtRes.error.userMessage);
  rig.runtime = rtRes.value;
  rig.transport = new NodeMtlsSyncTransport({
    runtime: rtRes.value,
    listenHost: '127.0.0.1',
    allowLoopback: true,
    keyMaterial: rig.keyMaterial
  });
  const idRes = await rig.transport.ensureCryptographicIdentity();
  if (!idRes.ok) throw new Error(idRes.error.userMessage);
}

async function pairTwoDevices(mac: DeviceRig, android: DeviceRig): Promise<void> {
  const offerRes = await mac.transport.openPairingWindow(300);
  if (!offerRes.ok) throw new Error(offerRes.error.userMessage);
  const joinRes = await android.transport.pairWithOffer(offerRes.value);
  if (!joinRes.ok) throw new Error(joinRes.error.userMessage);
}

afterEach(async () => {
  while (activeRigs.length > 0) {
    const rig = activeRigs.pop()!;
    await rig.transport.close();
    await rig.runtime.adapter.close();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Milestone M5 — Full Two-Way Local-First Synchronisation Engine', () => {
  it('syncs empty databases, one-way & two-way changes, duplicate batches, and tombstones with 90-day ack-gated GC', async () => {
    const mac = await createDeviceRig('macos', 'MacBook Air M2');
    const android = await createDeviceRig('android', 'Android Phone');
    await pairTwoDevices(mac, android);

    // 1. Empty database sync succeeds cleanly with 0 ops
    const emptySync = await android.transport.syncWithAuthorisedPeer();
    expect(emptySync.ok).toBe(true);
    if (emptySync.ok) {
      expect(emptySync.value.opsPulled).toBe(0);
      expect(emptySync.value.opsPushed).toBe(0);
    }

    // 2. One-way change (MacBook creates task) -> syncs to Android
    const macTask = await mac.runtime.tasks.createTask({
      title: 'Prepare Distributed Systems notes',
      category: 'academics',
      dueDate: '2026-12-25',
      priority: 'high',
      status: 'todo',
      isDailyFocus: true,
      dailyFocusDate: '2026-12-21',
      notes: 'Focus on Raft & HLC'
    });
    expect(macTask.ok).toBe(true);
    if (!macTask.ok) return;

    // 3. Two-way change (Android independently creates a running session while offline)
    const androidRun = await android.runtime.fitness.createRunningSession({
      runDate: '2026-12-21',
      durationSeconds: 3600,
      distanceKm: 12,
      completionStatus: 'completed',
      notes: 'Sunday mandatory run'
    });
    expect(androidRun.ok).toBe(true);
    if (!androidRun.ok) return;

    const twoWay = await android.transport.syncWithAuthorisedPeer();
    expect(twoWay.ok).toBe(true);
    if (twoWay.ok) {
      expect(twoWay.value.opsPulled).toBe(1);
      expect(twoWay.value.opsPushed).toBe(1);
      expect(twoWay.value.localConflictsCreated).toBe(0);
      expect(twoWay.value.remoteConflictsCreated).toBe(0);
    }

    // Both devices now hold both records
    const androidTasks = await android.runtime.tasks.listTasksPage({ view: 'all' });
    expect(androidTasks.ok && androidTasks.value.items.some((t) => t.id === macTask.value.id)).toBe(
      true
    );
    const macRuns = await mac.runtime.fitness.listRunningSessionsPage();
    expect(macRuns.ok && macRuns.value.items.some((r) => r.id === androidRun.value.id)).toBe(true);

    // 4. Duplicate operations -> strict idempotency (re-applying exact same ops creates 0 duplicates)
    const allMacOps = await mac.runtime.sync.listOperationsSinceVector({}, 100);
    expect(allMacOps.ok).toBe(true);
    if (allMacOps.ok) {
      const dupApply = await android.runtime.sync.applyIncomingOperationsBatch(
        mac.runtime.identity.deviceId,
        allMacOps.value.operations
      );
      expect(dupApply.ok).toBe(true);
      if (dupApply.ok) {
        expect(dupApply.value.appliedCount).toBe(0);
        expect(dupApply.value.duplicateCount).toBe(allMacOps.value.operations.length);
      }
    }

    // 5. Soft-delete tombstone propagation & 90-day ack-gated GC
    const delRes = await mac.runtime.tasks.softDeleteTask(macTask.value.id);
    expect(delRes.ok).toBe(true);

    const delSync = await android.transport.syncWithAuthorisedPeer();
    expect(delSync.ok).toBe(true);

    // Android no longer displays deleted task in standard list
    const androidTasksAfterDel = await android.runtime.tasks.listTasksPage({ view: 'all' });
    expect(androidTasksAfterDel.ok && androidTasksAfterDel.value.items.length).toBe(0);

    // Tombstone GC before 90 days must retain the tombstone
    const gcEarly = await mac.runtime.sync.runTombstoneGarbageCollection(90);
    expect(gcEarly.ok && gcEarly.value.deletedRowsCount).toBe(0);

    // Tombstone GC at +91 days after peer ack must purge the physical row safely
    const future91Days = new Date(Date.now() + 91 * 24 * 60 * 60 * 1000).toISOString();
    const gcAfter90 = await mac.runtime.sync.runTombstoneGarbageCollection(90, future91Days);
    expect(gcAfter90.ok && gcAfter90.value.deletedRowsCount).toBe(1);
  });

  it('auto-merges concurrent disjoint field edits, surfaces same-field and edit-vs-delete conflicts, and propagates conflict resolution', async () => {
    const mac = await createDeviceRig('macos', 'MacBook Air M2');
    const android = await createDeviceRig('android', 'Android Phone');
    await pairTwoDevices(mac, android);

    const created = await mac.runtime.tasks.createTask({
      title: 'Graph Algorithms Practice',
      category: 'dsa',
      dueDate: '2026-12-22',
      priority: 'medium',
      status: 'todo',
      isDailyFocus: false,
      dailyFocusDate: null,
      notes: 'Initial note'
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const taskId = created.value.id;

    // Initial sync so both devices start from identical version_map { mac: 1 }
    expect((await android.transport.syncWithAuthorisedPeer()).ok).toBe(true);

    // A. Concurrent DISJOINT edits: MacBook edits `title`, Android edits `priority`
    await mac.runtime.tasks.updateTask(taskId, {
      title: 'Graph Algorithms — Dijkstra & Bellman-Ford',
      category: 'dsa',
      dueDate: '2026-12-22',
      priority: 'medium',
      status: 'todo',
      isDailyFocus: false,
      dailyFocusDate: null,
      notes: 'Initial note'
    });
    await android.runtime.tasks.updateTask(taskId, {
      title: 'Graph Algorithms Practice',
      category: 'dsa',
      dueDate: '2026-12-22',
      priority: 'critical',
      status: 'todo',
      isDailyFocus: false,
      dailyFocusDate: null,
      notes: 'Initial note'
    });

    const disjointSync = await android.transport.syncWithAuthorisedPeer();
    expect(disjointSync.ok).toBe(true);
    if (disjointSync.ok) {
      expect(disjointSync.value.localConflictsCreated).toBe(0);
      expect(disjointSync.value.remoteConflictsCreated).toBe(0);
    }

    // Both devices converged automatically to BOTH changes!
    const macAfterDisjoint = await mac.runtime.tasks.listTasksPage({ view: 'all' });
    const androidAfterDisjoint = await android.runtime.tasks.listTasksPage({ view: 'all' });
    expect(macAfterDisjoint.ok && macAfterDisjoint.value.items[0]?.title).toBe(
      'Graph Algorithms — Dijkstra & Bellman-Ford'
    );
    expect(macAfterDisjoint.ok && macAfterDisjoint.value.items[0]?.priority).toBe('critical');
    expect(androidAfterDisjoint.ok && androidAfterDisjoint.value.items[0]?.title).toBe(
      'Graph Algorithms — Dijkstra & Bellman-Ford'
    );
    expect(androidAfterDisjoint.ok && androidAfterDisjoint.value.items[0]?.priority).toBe(
      'critical'
    );

    // B. Concurrent SAME-FIELD edit: MacBook edits `notes` to A, Android edits `notes` to B
    await mac.runtime.tasks.updateTask(taskId, {
      title: 'Graph Algorithms — Dijkstra & Bellman-Ford',
      category: 'dsa',
      dueDate: '2026-12-22',
      priority: 'critical',
      status: 'todo',
      isDailyFocus: false,
      dailyFocusDate: null,
      notes: 'MacBook note revision'
    });
    await android.runtime.tasks.updateTask(taskId, {
      title: 'Graph Algorithms — Dijkstra & Bellman-Ford',
      category: 'dsa',
      dueDate: '2026-12-22',
      priority: 'critical',
      status: 'todo',
      isDailyFocus: false,
      dailyFocusDate: null,
      notes: 'Android note revision'
    });

    const conflictSync = await android.transport.syncWithAuthorisedPeer();
    expect(conflictSync.ok).toBe(true);
    if (conflictSync.ok) {
      expect(conflictSync.value.localConflictsCreated).toBe(1);
    }

    const androidConflicts = await android.runtime.sync.listConflicts('open');
    expect(androidConflicts.ok && androidConflicts.value.length).toBe(1);
    const conflict = androidConflicts.ok ? androidConflicts.value[0]! : null;
    expect(conflict?.conflictType).toBe('concurrent_field_edit');
    expect(conflict?.conflictingFields).toContain('notes');

    // User resolves conflict on Android using Custom Merge -> becomes synchronisable resolve_conflict op
    const resolvedRes = await android.runtime.sync.resolveConflict(conflict!.id, 'custom_merge', {
      notes: 'Merged MacBook + Android notes'
    });
    expect(resolvedRes.ok).toBe(true);

    // Next sync propagates resolution to MacBook and converges both DBs cleanly
    expect((await android.transport.syncWithAuthorisedPeer()).ok).toBe(true);
    const macFinal = await mac.runtime.tasks.listTasksPage({ view: 'all' });
    expect(macFinal.ok && macFinal.value.items[0]?.notes).toBe('Merged MacBook + Android notes');
    expect(await mac.runtime.sync.countOpenConflicts()).toBe(0);

    // C. Concurrent EDIT vs DELETE: MacBook edits title while Android soft-deletes
    await mac.runtime.tasks.updateTask(taskId, {
      title: 'Edited concurrently while peer deleted',
      category: 'dsa',
      dueDate: '2026-12-22',
      priority: 'critical',
      status: 'todo',
      isDailyFocus: false,
      dailyFocusDate: null,
      notes: 'Merged MacBook + Android notes'
    });
    await android.runtime.tasks.softDeleteTask(taskId);

    const editDelSync = await android.transport.syncWithAuthorisedPeer();
    expect(editDelSync.ok).toBe(true);

    const editDelConflicts = await android.runtime.sync.listConflicts('open');
    expect(editDelConflicts.ok && editDelConflicts.value.length).toBe(1);
    expect(editDelConflicts.ok && editDelConflicts.value[0]?.conflictType).toBe('edit_vs_delete');

    // Edited record is NEVER silently destroyed: provisionally restored (`deleted_at IS NULL`)
    const androidVisible = await android.runtime.tasks.listTasksPage({ view: 'all' });
    expect(androidVisible.ok && androidVisible.value.items.length).toBe(1);
    expect(androidVisible.ok && androidVisible.value.items[0]?.title).toBe(
      'Edited concurrently while peer deleted'
    );
  });

  it('recovers from interrupted transfers, app restarts, transient retries, large paginated histories, and isolates corrupted operations', async () => {
    const mac = await createDeviceRig('macos', 'MacBook Air M2');
    const android = await createDeviceRig('android', 'Android Phone');
    await pairTwoDevices(mac, android);

    // 1. Large history: create 120 tasks on MacBook -> sync in batches of 35 (4 batches)
    for (let i = 1; i <= 120; i += 1) {
      const r = await mac.runtime.tasks.createTask({
        title: `Historical Task #${i}`,
        category: 'general',
        dueDate: null,
        priority: 'medium',
        status: 'todo',
        isDailyFocus: false,
        dailyFocusDate: null,
        notes: ''
      });
      expect(r.ok).toBe(true);
    }

    const macEndpoint = mac.transport.getBoundEndpoint()!;
    const realRpc = android.transport.createSyncRpcClientForPeer({
      host: macEndpoint.host,
      port: macEndpoint.port,
      expectedPeerFingerprintSha256: mac.keyMaterial.certFingerprintSha256
    });

    // 2. Simulate an interrupted network drop after batch 1 of 4 (plus 1 transient retry before batch 1)
    let pullCalls = 0;
    const flakyInterruptedRpc: SyncPeerRpcClient = {
      hello: (req) => realRpc.hello(req),
      pull: async (req) => {
        pullCalls += 1;
        if (pullCalls === 1) {
          // Transient timeout -> retried automatically!
          return err(createAppError('NETWORK_TIMEOUT', 'Transient drop', 'SIM_TRANSIENT'));
        }
        if (pullCalls === 3) {
          // Hard disconnect on batch 2 (exceeds maxRetries=1) -> interrupts session cleanly
          return err(createAppError('NETWORK_TIMEOUT', 'Wi-Fi dropped mid-sync', 'SIM_DROP'));
        }
        if (pullCalls >= 4) {
          return err(createAppError('NETWORK_TIMEOUT', 'Still disconnected', 'SIM_DROP'));
        }
        return realRpc.pull(req);
      },
      push: (req) => realRpc.push(req),
      ack: (req) => realRpc.ack(req)
    };

    const interruptedRes = await executeTwoWaySyncSession(android.runtime, flakyInterruptedRpc, {
      batchLimit: 35,
      maxRetriesPerRpc: 1,
      retryBaseDelayMs: 5
    });
    expect(interruptedRes.ok).toBe(false);

    // Batch 1 (35 tasks) is ALREADY durably committed on Android!
    const countAfterInterrupt = await android.runtime.adapter.query<{ readonly c: number }>(
      'SELECT COUNT(*) AS c FROM tasks WHERE deleted_at IS NULL'
    );
    expect(countAfterInterrupt.ok && Number(countAfterInterrupt.value[0]?.c)).toBe(35);

    // 3. Simulate full app closure / restart on Android before resuming!
    await restartDeviceRig(android, 'android', 'Android Phone');

    // Resume over real mTLS transport -> picks up at op 36 and delivers remaining 85 tasks cleanly
    const resumedRes = await android.transport.syncWithAuthorisedPeer({ batchLimit: 35 });
    expect(resumedRes.ok).toBe(true);
    if (resumedRes.ok) {
      expect(resumedRes.value.opsPulled).toBe(85);
      expect(resumedRes.value.pullBatches).toBe(3);
    }

    const countAfterResume = await android.runtime.adapter.query<{ readonly c: number }>(
      'SELECT COUNT(*) AS c FROM tasks WHERE deleted_at IS NULL'
    );
    expect(countAfterResume.ok && Number(countAfterResume.value[0]?.c)).toBe(120);

    // 4. Corrupted / incompatible operation is isolated safely into `incompatible_operation` without crashing valid sibling ops
    const mixedBatch = await android.runtime.sync.applyIncomingOperationsBatch(
      mac.runtime.identity.deviceId,
      [
        {
          opId: '01950000-0000-7000-8000-00000000bad1',
          deviceId: mac.runtime.identity.deviceId,
          deviceSeq: 999991,
          hlc: '000001900000000-0001-bad00001',
          entityType: 'tasks',
          entityId: '01950000-0000-7000-8000-00000000bad2',
          opType: 'create',
          baseVersionMap: {},
          newVersionMap: { [mac.runtime.identity.deviceId]: 1 },
          changedFields: { injected_unknown_column: 'evil' },
          createdAt: new Date().toISOString()
        },
        {
          opId: '01950000-0000-7000-8000-00000000good1',
          deviceId: mac.runtime.identity.deviceId,
          deviceSeq: 999992,
          hlc: '000001900000001-0001-good0001',
          entityType: 'tasks',
          entityId: '01950000-0000-7000-8000-00000000good2',
          opType: 'create',
          baseVersionMap: {},
          newVersionMap: { [mac.runtime.identity.deviceId]: 1 },
          changedFields: {
            title: 'Valid sibling task after corrupted op',
            category: 'general',
            due_date: null,
            priority: 'high',
            status: 'todo',
            is_daily_focus: 0,
            daily_focus_date: null,
            completed_at: null,
            notes: ''
          },
          createdAt: new Date().toISOString()
        }
      ]
    );
    expect(mixedBatch.ok).toBe(true);
    if (mixedBatch.ok) {
      expect(mixedBatch.value.conflictsCreated).toBe(1);
      expect(mixedBatch.value.appliedCount).toBe(1);
    }

    const openConflicts = await android.runtime.sync.listConflicts('open');
    expect(openConflicts.ok && openConflicts.value[0]?.conflictType).toBe(
      'incompatible_operation'
    );
  });
});
