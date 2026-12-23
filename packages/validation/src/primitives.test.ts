import { describe, expect, it } from 'vitest';
import { createUuidV7 } from '@yggdrasil/shared';
import {
  LocalDateOnlySchema,
  NonEmptyTrimmedStringSchema,
  ShellPreferencesSchema,
  UtcIsoTimestampSchema,
  UuidSchema
} from './index.js';

describe('@yggdrasil/validation primitives', () => {
  it('accepts valid UUIDs, UTC timestamps, and date-only calendar values', () => {
    expect(UuidSchema.safeParse(createUuidV7()).success).toBe(true);
    expect(UuidSchema.safeParse('not-a-uuid').success).toBe(false);
    expect(UtcIsoTimestampSchema.safeParse('2026-12-20T17:15:00.000Z').success).toBe(true);
    expect(LocalDateOnlySchema.safeParse('2026-12-20').success).toBe(true);
    expect(LocalDateOnlySchema.safeParse('2026-02-30').success).toBe(false);
  });

  it('trims required strings and validates shell preferences with safe defaults', () => {
    const parsedName = NonEmptyTrimmedStringSchema.safeParse('  Algorithms  ');
    expect(parsedName.success).toBe(true);
    if (parsedName.success) {
      expect(parsedName.data).toBe('Algorithms');
    }
    expect(NonEmptyTrimmedStringSchema.safeParse('   ').success).toBe(false);

    const prefs = ShellPreferencesSchema.parse({});
    expect(prefs.quotationsEnabled).toBe(true);
    expect(prefs.gamificationEnabled).toBe(true);
    expect(prefs.reducedMotion).toBe('system');
  });
});
