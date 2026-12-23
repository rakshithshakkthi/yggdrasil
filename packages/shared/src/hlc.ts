import { createAppError, err, ok, type AppError, type Result } from './result.js';

const HLC_REGEX = /^(\d{15})-([0-9a-f]{4})-([0-9a-z]{8})$/;
const MAX_COUNTER = 0xffff;
/** Reject peer logical clocks more than 24 hours ahead of local wall clock */
export const MAX_HLC_DRIFT_MS = 24 * 60 * 60 * 1000;

export interface ParsedHlc {
  readonly wallMs: number;
  readonly counter: number;
  readonly nodePrefix: string;
}

function normalizeNodePrefix(nodeId: string): string {
  const cleaned = nodeId.toLowerCase().replace(/[^0-9a-z]/g, '');
  return cleaned.padEnd(8, '0').slice(0, 8);
}

export function formatHlc(wallMs: number, counter: number, nodeId: string): string {
  const clampedMs = Math.max(0, Math.floor(wallMs));
  const clampedCounter = Math.min(MAX_COUNTER, Math.max(0, Math.floor(counter)));
  return `${clampedMs.toString().padStart(15, '0')}-${clampedCounter
    .toString(16)
    .padStart(4, '0')}-${normalizeNodePrefix(nodeId)}`;
}

export function parseHlc(hlc: string): ParsedHlc | null {
  const match = HLC_REGEX.exec(hlc);
  if (!match) {
    return null;
  }
  return {
    wallMs: Number(match[1]),
    counter: parseInt(match[2] ?? '0', 16),
    nodePrefix: match[3] ?? '00000000'
  };
}

export function createInitialHlc(nodeId: string, nowMs: number = Date.now()): string {
  return formatHlc(nowMs, 0, nodeId);
}

export function advanceLocalHlc(
  lastHlc: string,
  nodeId: string,
  nowMs: number = Date.now()
): string {
  const parsed = parseHlc(lastHlc);
  if (!parsed) {
    return createInitialHlc(nodeId, nowMs);
  }
  const physicalMs = Math.floor(nowMs);
  if (physicalMs > parsed.wallMs) {
    return formatHlc(physicalMs, 0, nodeId);
  }
  if (parsed.counter < MAX_COUNTER) {
    return formatHlc(parsed.wallMs, parsed.counter + 1, nodeId);
  }
  return formatHlc(parsed.wallMs + 1, 0, nodeId);
}

export function receiveRemoteHlc(
  localHlc: string,
  remoteHlc: string,
  localNodeId: string,
  nowMs: number = Date.now()
): Result<string, AppError> {
  const local = parseHlc(localHlc);
  const remote = parseHlc(remoteHlc);
  if (!local || !remote) {
    return err(
      createAppError(
        'CORRUPTED_PAYLOAD',
        'Synchronisation encountered an invalid logical timestamp.',
        'HLC_PARSE_INVALID',
        false
      )
    );
  }

  const physicalMs = Math.floor(nowMs);
  if (remote.wallMs - physicalMs > MAX_HLC_DRIFT_MS) {
    return err(
      createAppError(
        'CLOCK_SKEW_EXCEEDED',
        'The paired device clock is more than 24 hours ahead of this device. Verify date and time settings on both devices before synchronising.',
        'HLC_DRIFT_EXCEEDED',
        true
      )
    );
  }

  const maxWall = Math.max(physicalMs, local.wallMs, remote.wallMs);
  let nextCounter = 0;
  if (maxWall === local.wallMs && maxWall === remote.wallMs) {
    nextCounter = Math.max(local.counter, remote.counter) + 1;
  } else if (maxWall === local.wallMs) {
    nextCounter = local.counter + 1;
  } else if (maxWall === remote.wallMs) {
    nextCounter = remote.counter + 1;
  }

  if (nextCounter > MAX_COUNTER) {
    return ok(formatHlc(maxWall + 1, 0, localNodeId));
  }
  return ok(formatHlc(maxWall, nextCounter, localNodeId));
}

export function compareHlc(a: string, b: string): number {
  if (a === b) {
    return 0;
  }
  return a < b ? -1 : 1;
}
