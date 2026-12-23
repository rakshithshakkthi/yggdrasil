import type {
  IncomingSyncOperation,
  SyncSeqVector,
  YggdrasilDatabaseRuntime
} from '@yggdrasil/database';
import {
  createAppError,
  err,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';

export const DEFAULT_SYNC_BATCH_LIMIT = 200;

export interface SyncHelloRequest {
  readonly deviceId: string;
  readonly hlc: string;
  readonly ackVector: SyncSeqVector;
  readonly maxLocalSeqVector: SyncSeqVector;
}

export interface SyncHelloResponse {
  readonly deviceId: string;
  readonly hlc: string;
  readonly ackVector: SyncSeqVector;
  readonly maxLocalSeqVector: SyncSeqVector;
}

export interface SyncPullRequest {
  readonly sinceVector: SyncSeqVector;
  readonly limit: number;
}

export interface SyncPullResponse {
  readonly operations: readonly IncomingSyncOperation[];
  readonly hasMore: boolean;
}

export interface SyncPushRequest {
  readonly batchId: string;
  readonly operations: readonly IncomingSyncOperation[];
}

export interface SyncPushResponse {
  readonly appliedCount: number;
  readonly duplicateCount: number;
  readonly conflictsCreated: number;
  readonly appliedThroughVector: SyncSeqVector;
}

export interface SyncAckRequest {
  readonly finalAckVector: SyncSeqVector;
}

export interface SyncAckResponse {
  readonly finalAckVector: SyncSeqVector;
}

/**
 * Authenticated encrypted RPC client abstraction implemented by
 * `NodeMtlsSyncTransport` (and native macOS Rust / Android Kotlin mTLS bridges).
 */
export interface SyncPeerRpcClient {
  hello(req: SyncHelloRequest): Promise<Result<SyncHelloResponse, AppError>>;
  pull(req: SyncPullRequest): Promise<Result<SyncPullResponse, AppError>>;
  push(req: SyncPushRequest): Promise<Result<SyncPushResponse, AppError>>;
  ack(req: SyncAckRequest): Promise<Result<SyncAckResponse, AppError>>;
}

export interface TwoWaySyncOptions {
  readonly batchLimit?: number;
  readonly maxRetriesPerRpc?: number;
  readonly retryBaseDelayMs?: number;
  readonly transportMode?: 'mdns' | 'manual_ip';
}

export interface TwoWaySyncSummary {
  readonly sessionId: string;
  readonly peerDeviceId: string;
  readonly opsPulled: number;
  readonly opsPushed: number;
  readonly duplicatesSkipped: number;
  readonly localConflictsCreated: number;
  readonly remoteConflictsCreated: number;
  readonly pullBatches: number;
  readonly pushBatches: number;
}

function mergeMaxVectors(a: SyncSeqVector, b: SyncSeqVector): SyncSeqVector {
  const out: SyncSeqVector = { ...a };
  for (const [k, v] of Object.entries(b)) {
    out[k] = Math.max(out[k] ?? 0, v);
  }
  return out;
}

async function sleep(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function withRetry<T>(
  operation: () => Promise<Result<T, AppError>>,
  maxRetries: number,
  baseDelayMs: number
): Promise<Result<T, AppError>> {
  let attempt = 0;
  while (true) {
    const res = await operation();
    if (res.ok) return res;
    // Never retry auth/revocation/validation failures
    if (
      res.error.code === 'AUTHENTICATION_FAILURE' ||
      res.error.code === 'DEVICE_REVOKED' ||
      res.error.code === 'VALIDATION_ERROR' ||
      attempt >= maxRetries
    ) {
      return res;
    }
    attempt += 1;
    await sleep(baseDelayMs * Math.pow(2, attempt - 1));
  }
}

/**
 * Executes a full resumable two-way synchronisation session following
 * SYNC_PROTOCOL.md Section 5:
 *   1. POST /sync/v1/hello  -> exchange HLC, ackVectors, maxLocalSeqVectors
 *   2. loop POST /sync/v1/pull -> bounded batches committed atomically with acks
 *   3. loop POST /sync/v1/push -> bounded batches applied atomically on peer
 *   4. POST /sync/v1/ack    -> finalize mutual acknowledgements
 */
export async function executeTwoWaySyncSession(
  runtime: YggdrasilDatabaseRuntime,
  rpc: SyncPeerRpcClient,
  options?: TwoWaySyncOptions
): Promise<Result<TwoWaySyncSummary, AppError>> {
  const batchLimit = Math.max(1, Math.min(options?.batchLimit ?? DEFAULT_SYNC_BATCH_LIMIT, 500));
  const maxRetries = options?.maxRetriesPerRpc ?? 2;
  const retryBaseDelayMs = options?.retryBaseDelayMs ?? 150;
  const transportMode = options?.transportMode ?? 'manual_ip';

  const peerRes = await runtime.devices.getActiveAuthorisedPeer();
  if (!peerRes.ok) return err(peerRes.error);
  const peer = peerRes.value;
  if (!peer) {
    return err(
      createAppError(
        'PAIRING_FAILURE',
        'No authorised paired device is configured.',
        'SYNC_NO_AUTHORISED_PEER'
      )
    );
  }

  const sessionStartRes = await runtime.sync.recordSyncSessionStart({
    peerDeviceId: peer.id,
    direction: 'initiated',
    transportMode
  });
  if (!sessionStartRes.ok) return err(sessionStartRes.error);
  const sessionId = sessionStartRes.value;

  let opsPulled = 0;
  let opsPushed = 0;
  let duplicatesSkipped = 0;
  let localConflictsCreated = 0;
  let remoteConflictsCreated = 0;
  let pullBatches = 0;
  let pushBatches = 0;

  const failSession = async (
    error: AppError,
    interrupted: boolean
  ): Promise<Result<TwoWaySyncSummary, AppError>> => {
    await runtime.sync.completeSyncSession({
      sessionId,
      status: interrupted ? 'interrupted' : 'failed',
      opsSent: opsPushed,
      opsReceived: opsPulled,
      conflictsCreated: localConflictsCreated,
      errorCode: error.diagnosticCode,
      errorSummary: error.userMessage
    });
    return err(error);
  };

  // Step 1: /sync/v1/hello
  const identityRes = await runtime.transactions.getLocalIdentity();
  if (!identityRes.ok) return failSession(identityRes.error, false);

  const localMaxVecRes = await runtime.sync.getMaxSeqVector();
  if (!localMaxVecRes.ok) return failSession(localMaxVecRes.error, false);

  const localAckVecRes = await runtime.sync.getAckVectorForPeer(peer.id);
  if (!localAckVecRes.ok) return failSession(localAckVecRes.error, false);

  const helloRes = await withRetry(
    () =>
      rpc.hello({
        deviceId: identityRes.value.deviceId,
        hlc: identityRes.value.lastHlc,
        ackVector: localAckVecRes.value,
        maxLocalSeqVector: localMaxVecRes.value
      }),
    maxRetries,
    retryBaseDelayMs
  );
  if (!helloRes.ok) {
    return failSession(helloRes.error, helloRes.error.code === 'NETWORK_TIMEOUT');
  }

  // Persist what the peer has already applied of OUR operations
  const selfId = identityRes.value.deviceId;
  const peerSeenSelfSeq = helloRes.value.maxLocalSeqVector[selfId];
  if (typeof peerSeenSelfSeq === 'number' && peerSeenSelfSeq >= 0) {
    await runtime.sync.upsertAckVector(peer.id, { [selfId]: peerSeenSelfSeq });
  }

  // Step 2: Batched Pull from peer starting after what we already hold locally
  let pullCursor: SyncSeqVector = { ...localMaxVecRes.value };
  let moreToPull = true;

  while (moreToPull) {
    const pullRes = await withRetry(
      () => rpc.pull({ sinceVector: pullCursor, limit: batchLimit }),
      maxRetries,
      retryBaseDelayMs
    );
    if (!pullRes.ok) {
      return failSession(pullRes.error, true);
    }

    const { operations, hasMore } = pullRes.value;
    if (operations.length === 0) {
      break;
    }

    const applyRes = await runtime.sync.applyIncomingOperationsBatch(peer.id, operations);
    if (!applyRes.ok) {
      return failSession(applyRes.error, true);
    }

    pullBatches += 1;
    opsPulled += applyRes.value.appliedCount;
    duplicatesSkipped += applyRes.value.duplicateCount;
    localConflictsCreated += applyRes.value.conflictsCreated;
    pullCursor = mergeMaxVectors(pullCursor, applyRes.value.appliedThroughVector);
    moreToPull = hasMore;
  }

  // Step 3: Batched Push of our operations that peer does not yet hold in its sync_changes
  let pushCursor: SyncSeqVector = { ...helloRes.value.maxLocalSeqVector };
  let moreToPush = true;

  while (moreToPush) {
    const pageRes = await runtime.sync.listOperationsSinceVector(pushCursor, batchLimit);
    if (!pageRes.ok) {
      return failSession(pageRes.error, true);
    }

    const { operations, hasMore } = pageRes.value;
    if (operations.length === 0) {
      break;
    }

    const batchId = `${sessionId}:push:${pushBatches + 1}`;
    const pushRes = await withRetry(
      () => rpc.push({ batchId, operations }),
      maxRetries,
      retryBaseDelayMs
    );
    if (!pushRes.ok) {
      return failSession(pushRes.error, true);
    }

    pushBatches += 1;
    opsPushed += pushRes.value.appliedCount;
    remoteConflictsCreated += pushRes.value.conflictsCreated;

    // Persist durable acknowledgement of the batch we just pushed
    const nextCursor = mergeMaxVectors(pushCursor, pushRes.value.appliedThroughVector);
    await runtime.sync.upsertAckVector(peer.id, nextCursor);
    pushCursor = nextCursor;
    moreToPush = hasMore;
  }

  // Step 4: Final /sync/v1/ack
  const finalMaxVecRes = await runtime.sync.getMaxSeqVector();
  const finalAckVector = finalMaxVecRes.ok ? finalMaxVecRes.value : pullCursor;
  const ackRes = await withRetry(
    () => rpc.ack({ finalAckVector }),
    maxRetries,
    retryBaseDelayMs
  );
  if (!ackRes.ok) {
    return failSession(ackRes.error, true);
  }

  await runtime.sync.upsertAckVector(peer.id, ackRes.value.finalAckVector);

  if (peer.lastKnownIp && peer.lastKnownPort) {
    await runtime.devices.recordPeerContact(peer.id, peer.lastKnownIp, peer.lastKnownPort, true);
  }

  await runtime.sync.completeSyncSession({
    sessionId,
    status: 'completed',
    opsSent: opsPushed,
    opsReceived: opsPulled,
    conflictsCreated: localConflictsCreated
  });

  return ok({
    sessionId,
    peerDeviceId: peer.id,
    opsPulled,
    opsPushed,
    duplicatesSkipped,
    localConflictsCreated,
    remoteConflictsCreated,
    pullBatches,
    pushBatches
  });
}
