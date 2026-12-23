import { z } from 'zod';
import { SyncEntityMetadataSchema } from './metadata.js';
import {
  LocalDateOnlySchema,
  NonEmptyTrimmedStringSchema,
  UtcIsoTimestampSchema,
  UuidSchema
} from './primitives.js';

export const TaskPrioritySchema = z.enum(['low', 'medium', 'high', 'critical']);
export type TaskPriority = z.infer<typeof TaskPrioritySchema>;

export const WorkItemStatusSchema = z.enum(['todo', 'in_progress', 'completed']);
export type WorkItemStatus = z.infer<typeof WorkItemStatusSchema>;

export const AcademicTaskTypeSchema = z.enum([
  'assignment',
  'exam',
  'quiz',
  'lab',
  'project',
  'reading',
  'other'
]);
export type AcademicTaskType = z.infer<typeof AcademicTaskTypeSchema>;

export const SemesterInputSchema = z
  .object({
    name: NonEmptyTrimmedStringSchema.pipe(z.string().max(120)),
    startDate: LocalDateOnlySchema.nullable().default(null),
    endDate: LocalDateOnlySchema.nullable().default(null),
    isActive: z.boolean().default(true),
    isArchived: z.boolean().default(false),
    notes: z.string().max(10_000).default('')
  })
  .refine(
    (data) => {
      if (data.startDate && data.endDate) {
        return data.endDate >= data.startDate;
      }
      return true;
    },
    {
      message: 'Semester end date cannot be earlier than its start date.',
      path: ['endDate']
    }
  );

export type SemesterInput = z.input<typeof SemesterInputSchema>;
export type ValidatedSemesterInput = z.output<typeof SemesterInputSchema>;

export const SemesterRecordSchema = SyncEntityMetadataSchema.extend({
  name: z.string().min(1),
  startDate: LocalDateOnlySchema.nullable(),
  endDate: LocalDateOnlySchema.nullable(),
  isActive: z.boolean(),
  isArchived: z.boolean(),
  notes: z.string()
});
export type SemesterRecord = z.infer<typeof SemesterRecordSchema>;

export const SubjectInputSchema = z.object({
  semesterId: UuidSchema,
  name: NonEmptyTrimmedStringSchema.pipe(z.string().max(160)),
  courseCode: z.string().trim().max(40).default(''),
  credits: z
    .number()
    .finite()
    .min(0, 'Credits cannot be negative.')
    .max(30, 'Credits cannot exceed 30.')
    .default(0),
  notes: z.string().max(10_000).default('')
});

export type SubjectInput = z.input<typeof SubjectInputSchema>;
export type ValidatedSubjectInput = z.output<typeof SubjectInputSchema>;

export const SubjectRecordSchema = SyncEntityMetadataSchema.extend({
  semesterId: UuidSchema,
  name: z.string().min(1),
  courseCode: z.string(),
  credits: z.number().min(0).max(30),
  notes: z.string()
});
export type SubjectRecord = z.infer<typeof SubjectRecordSchema>;

export const AcademicTaskInputSchema = z.object({
  subjectId: UuidSchema,
  name: NonEmptyTrimmedStringSchema.pipe(z.string().max(240)),
  taskType: AcademicTaskTypeSchema.default('assignment'),
  status: WorkItemStatusSchema.default('todo'),
  priority: TaskPrioritySchema.default('medium'),
  deadlineDate: LocalDateOnlySchema.nullable().default(null),
  notes: z.string().max(20_000).default('')
});

export type AcademicTaskInput = z.input<typeof AcademicTaskInputSchema>;
export type ValidatedAcademicTaskInput = z.output<typeof AcademicTaskInputSchema>;

export const AcademicTaskRecordSchema = SyncEntityMetadataSchema.extend({
  subjectId: UuidSchema,
  name: z.string().min(1),
  taskType: AcademicTaskTypeSchema,
  status: WorkItemStatusSchema,
  priority: TaskPrioritySchema,
  deadlineDate: LocalDateOnlySchema.nullable(),
  completedAt: UtcIsoTimestampSchema.nullable(),
  notes: z.string()
});
export type AcademicTaskRecord = z.infer<typeof AcademicTaskRecordSchema>;
