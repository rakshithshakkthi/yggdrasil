import { z } from 'zod';
import { SyncEntityMetadataSchema } from './metadata.js';
import { UtcIsoTimestampSchema, UuidSchema } from './primitives.js';

export const GrowthEventTypeSchema = z.enum([
  'task_completed',
  'academic_task_completed',
  'coding_session_completed',
  'problem_solved_assisted',
  'problem_solved_independent',
  'problem_revised',
  'workout_completed',
  'run_completed',
  'personal_best_achieved'
]);
export type GrowthEventType = z.infer<typeof GrowthEventTypeSchema>;

export const GrowthDomainAreaSchema = z.enum([
  'academics',
  'placement_dsa',
  'fitness',
  'running',
  'tasks'
]);
export type GrowthDomainArea = z.infer<typeof GrowthDomainAreaSchema>;

export const GrowthEventRecordSchema = SyncEntityMetadataSchema.extend({
  dedupeKey: z.string().min(3),
  eventType: GrowthEventTypeSchema,
  sourceEntityType: z.string().min(1),
  sourceEntityId: UuidSchema,
  occurredAt: UtcIsoTimestampSchema,
  summary: z.string().min(1),
  metadataJson: z.string().min(2)
});
export type GrowthEventRecord = z.infer<typeof GrowthEventRecordSchema>;

export const XpTransactionRecordSchema = SyncEntityMetadataSchema.extend({
  growthEventId: UuidSchema,
  dedupeKey: z.string().min(3),
  xpAmount: z.number().int().positive(),
  domainArea: GrowthDomainAreaSchema,
  awardedAt: UtcIsoTimestampSchema
});
export type XpTransactionRecord = z.infer<typeof XpTransactionRecordSchema>;
