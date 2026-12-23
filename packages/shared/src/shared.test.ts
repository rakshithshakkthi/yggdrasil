import { describe, expect, it } from 'vitest';
import {
  advanceLocalHlc,
  compareHlc,
  createInitialHlc,
  createUuidV7,
  diffCalendarDays,
  formatLocalDateOnly,
  isValidLocalDateOnly,
  isValidUtcIso,
  isValidUuid,
  MAX_HLC_DRIFT_MS,
  receiveRemoteHlc,
  SafeLogger
} from './index.js';

describe('@yggdrasil/shared primitives', () => {
  it('generates valid, strictly monotonic UUIDv7 identifiers within the same millisecond', () => {
    const fixedMs = 1_797_786_000_000;
    const ids = Array.from({ length: 64 }, () => createUuidV7(fixedMs));
    for (let i = 0; i < ids.length; i += 1) {
      const current = ids[i]!;
      expect(isValidUuid(current)).toBe(true);
      if (i > 0) {
        expect(current > ids[i - 1]!).toBe(true);
      }
    }
  });

  it('validates calendar date-only strings accurately including leap years and avoids off-by-one shifts', () => {
    expect(isValidLocalDateOnly('2026-12-20')).toBe(true);
    expect(isValidLocalDateOnly('2026-02-29')).toBe(false);
    expect(isValidLocalDateOnly('2028-02-29')).toBe(true);
    expect(isValidLocalDateOnly('2026-04-31')).toBe(false);
    expect(isValidUtcIso('2026-12-20T17:00:00.000Z')).toBe(true);
    expect(isValidUtcIso('2026-12-20')).toBe(false);

    const localEvening = new Date(2026, 11, 20, 23, 55, 0);
    expect(formatLocalDateOnly(localEvening)).toBe('2026-12-20');
    expect(diffCalendarDays('2026-12-20', '2026-12-25')).toBe(5);
    expect(diffCalendarDays('2026-12-25', '2026-12-20')).toBe(-5);
  });

  it('maintains monotonic Hybrid Logical Clocks and rejects >24h future clock skew', () => {
    const h0 = createInitialHlc('macbook1', 1_000_000);
    const h1 = advanceLocalHlc(h0, 'macbook1', 1_000_000);
    const h2 = advanceLocalHlc(h1, 'macbook1', 999_500); // backward local clock jitter
    expect(compareHlc(h0, h1)).toBe(-1);
    expect(compareHlc(h1, h2)).toBe(-1);

    const remoteAhead = createInitialHlc('android1', 1_005_000);
    const merged = receiveRemoteHlc(h2, remoteAhead, 'macbook1', 1_001_000);
    expect(merged.ok).toBe(true);
    if (merged.ok) {
      expect(compareHlc(remoteAhead, merged.value)).toBe(-1);
    }

    const excessiveSkew = createInitialHlc('android1', 1_001_000 + MAX_HLC_DRIFT_MS + 5_000);
    const rejected = receiveRemoteHlc(h2, excessiveSkew, 'macbook1', 1_001_000);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.error.code).toBe('CLOCK_SKEW_EXCEEDED');
    }
  });

  it('redacts PII and secret fields from diagnostic logs', () => {
    const logger = new SafeLogger();
    const entry = logger.record('info', 'sync', 'batch_applied', {
      batchSize: 42,
      notes: 'Private journal entry',
      pairingToken: 'top-secret-token',
      taskTitle: 'Confidential exam prep',
      bodyWeightKg: 73.4
    });

    expect(entry.context['batchSize']).toBe(42);
    expect(entry.context['notes']).toBe('[REDACTED]');
    expect(entry.context['pairingToken']).toBe('[REDACTED]');
    expect(entry.context['taskTitle']).toBe('[REDACTED]');
    expect(entry.context['bodyWeightKg']).toBe('[REDACTED]');
  });
});
