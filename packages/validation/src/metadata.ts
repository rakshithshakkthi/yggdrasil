import { z } from 'zod';
import { UtcIsoTimestampSchema, UuidSchema } from './primitives.js';

export const VersionMapSchema = z.record(z.string(), z.number().int().nonnegative());
export type VersionMap = z.infer<typeof VersionMapSchema>;

export const SyncEntityMetadataSchema = z.object({
  id: UuidSchema,
  createdAt: UtcIsoTimestampSchema,
  updatedAt: UtcIsoTimestampSchema,
  createdByDevice: UuidSchema,
  updatedByDevice: UuidSchema,
  version: z.number().int().min(1),
  versionMap: VersionMapSchema,
  deletedAt: UtcIsoTimestampSchema.nullable()
});

export type SyncEntityMetadata = z.infer<typeof SyncEntityMetadataSchema>;

export const SyncEntityTypeSchema = z.enum([
  'app_settings',
  'semesters',
  'subjects',
  'academic_tasks',
  'coding_sessions',
  'coding_problems',
  'session_problems',
  'workout_sessions',
  'exercise_entries',
  'running_sessions',
  'tasks',
  'growth_events',
  'xp_transactions',
  'achievements',
  'user_progress'
]);

export type SyncEntityType = z.infer<typeof SyncEntityTypeSchema>;

export const SyncOperationTypeSchema = z.enum([
  'create',
  'update',
  'delete',
  'resolve_conflict'
]);

export type SyncOperationType = z.infer<typeof SyncOperationTypeSchema>;

export const SyncChangeRecordSchema = z.object({
  opId: UuidSchema,
  deviceId: UuidSchema,
  deviceSeq: z.number().int().min(1),
  hlc: z.string().min(20),
  entityType: SyncEntityTypeSchema,
  entityId: z.string().min(1),
  opType: SyncOperationTypeSchema,
  baseVersionMap: VersionMapSchema,
  newVersionMap: VersionMapSchema,
  changedFieldsJson: z.string().min(2),
  createdAt: UtcIsoTimestampSchema,
  appliedAt: UtcIsoTimestampSchema
});

export type SyncChangeRecord = z.infer<typeof SyncChangeRecordSchema>;
