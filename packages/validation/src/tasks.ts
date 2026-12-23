import { z } from 'zod';
import { TaskPrioritySchema, WorkItemStatusSchema } from './academics.js';
import { SyncEntityMetadataSchema } from './metadata.js';
import {
  LocalDateOnlySchema,
  NonEmptyTrimmedStringSchema,
  UtcIsoTimestampSchema
} from './primitives.js';

export const TaskInputSchema = z.object({
  title: NonEmptyTrimmedStringSchema.pipe(z.string().max(240)),
  category: NonEmptyTrimmedStringSchema.pipe(z.string().max(64)).default('general'),
  dueDate: LocalDateOnlySchema.nullable().default(null),
  priority: TaskPrioritySchema.default('medium'),
  status: WorkItemStatusSchema.default('todo'),
  isDailyFocus: z.boolean().default(false),
  dailyFocusDate: LocalDateOnlySchema.nullable().default(null),
  notes: z.string().max(20_000).default('')
});

export type TaskInput = z.input<typeof TaskInputSchema>;
export type ValidatedTaskInput = z.output<typeof TaskInputSchema>;

export const TaskRecordSchema = SyncEntityMetadataSchema.extend({
  title: z.string().min(1),
  category: z.string().min(1),
  dueDate: LocalDateOnlySchema.nullable(),
  priority: TaskPrioritySchema,
  status: WorkItemStatusSchema,
  isDailyFocus: z.boolean(),
  dailyFocusDate: LocalDateOnlySchema.nullable(),
  completedAt: UtcIsoTimestampSchema.nullable(),
  notes: z.string()
});

export type TaskRecord = z.infer<typeof TaskRecordSchema>;
