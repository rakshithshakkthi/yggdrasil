import { z } from 'zod';
import { SyncEntityMetadataSchema } from './metadata.js';
import {
  LocalDateOnlySchema,
  NonEmptyTrimmedStringSchema,
  UtcIsoTimestampSchema,
  UuidSchema
} from './primitives.js';

export const WorkoutCompletionStatusSchema = z.enum([
  'planned',
  'in_progress',
  'completed',
  'partial'
]);
export type WorkoutCompletionStatus = z.infer<typeof WorkoutCompletionStatusSchema>;

export const RunCompletionStatusSchema = z.enum(['planned', 'completed', 'partial']);
export type RunCompletionStatus = z.infer<typeof RunCompletionStatusSchema>;

export const ExerciseEntryInputSchema = z.object({
  exerciseName: NonEmptyTrimmedStringSchema.pipe(z.string().max(140)),
  sortOrder: z.number().int().min(0).default(0),
  sets: z
    .number()
    .int()
    .min(1, 'Sets must be at least 1.')
    .max(100, 'Sets cannot exceed 100.'),
  reps: z
    .number()
    .int()
    .min(0, 'Repetitions cannot be negative.')
    .max(1000, 'Repetitions cannot exceed 1000.'),
  weightKg: z
    .number()
    .finite()
    .min(0, 'Exercise weight cannot be negative.')
    .max(1500, 'Exercise weight cannot exceed 1500 kg.')
    .default(0),
  rpe: z
    .number()
    .finite()
    .min(1, 'RPE must be between 1.0 and 10.0.')
    .max(10, 'RPE must be between 1.0 and 10.0.')
    .nullable()
    .default(null),
  notes: z.string().max(5_000).default('')
});

export type ExerciseEntryInput = z.input<typeof ExerciseEntryInputSchema>;
export type ValidatedExerciseEntryInput = z.output<typeof ExerciseEntryInputSchema>;

export const ExerciseEntryRecordSchema = SyncEntityMetadataSchema.extend({
  workoutSessionId: UuidSchema,
  exerciseName: z.string().min(1),
  exerciseNameNormalized: z.string().min(1),
  sortOrder: z.number().int().min(0),
  sets: z.number().int().min(1).max(100),
  reps: z.number().int().min(0).max(1000),
  weightKg: z.number().min(0).max(1500),
  rpe: z.number().min(1).max(10).nullable(),
  notes: z.string()
});
export type ExerciseEntryRecord = z.infer<typeof ExerciseEntryRecordSchema>;

export const WorkoutSessionInputSchema = z.object({
  sessionDate: LocalDateOnlySchema,
  workoutType: NonEmptyTrimmedStringSchema.pipe(z.string().max(120)),
  durationMinutes: z
    .number()
    .int()
    .min(1, 'Workout duration must be at least 1 minute.')
    .max(1440, 'Workout duration cannot exceed 1440 minutes.'),
  completionStatus: WorkoutCompletionStatusSchema.default('completed'),
  bodyWeightKg: z
    .number()
    .finite()
    .gt(0, 'Body weight must be greater than 0 kg.')
    .max(500, 'Body weight cannot exceed 500 kg.')
    .nullable()
    .default(null),
  notes: z.string().max(20_000).default(''),
  exercises: z.array(ExerciseEntryInputSchema).default([])
});

export type WorkoutSessionInput = z.input<typeof WorkoutSessionInputSchema>;
export type ValidatedWorkoutSessionInput = z.output<typeof WorkoutSessionInputSchema>;

export const WorkoutSessionRecordSchema = SyncEntityMetadataSchema.extend({
  sessionDate: LocalDateOnlySchema,
  workoutType: z.string().min(1),
  durationMinutes: z.number().int().min(1).max(1440),
  completionStatus: WorkoutCompletionStatusSchema,
  bodyWeightKg: z.number().gt(0).max(500).nullable(),
  notes: z.string(),
  completedAt: UtcIsoTimestampSchema.nullable()
});
export type WorkoutSessionRecord = z.infer<typeof WorkoutSessionRecordSchema>;

export const DayOfWeekSchema = z.enum([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday'
]);

export const WeeklyDayStructureItemSchema = z.object({
  dayOfWeek: DayOfWeekSchema,
  label: NonEmptyTrimmedStringSchema.pipe(z.string().max(32)),
  focus: NonEmptyTrimmedStringSchema.pipe(z.string().max(120)),
  isRunFocus: z.boolean()
});

export const WeeklyWorkoutStructureSchema = z.array(WeeklyDayStructureItemSchema).length(7);

export const RunningSessionInputSchema = z.object({
  runDate: LocalDateOnlySchema,
  durationSeconds: z
    .number()
    .int()
    .min(1, 'Run duration must be at least 1 second.')
    .max(86_400, 'Run duration cannot exceed 24 hours.'),
  distanceKm: z
    .number()
    .finite()
    .min(0, 'Distance cannot be negative.')
    .max(500, 'Distance cannot exceed 500 km.'),
  completionStatus: RunCompletionStatusSchema.default('completed'),
  notes: z.string().max(10_000).default('')
});

export type RunningSessionInput = z.input<typeof RunningSessionInputSchema>;
export type ValidatedRunningSessionInput = z.output<typeof RunningSessionInputSchema>;

export const RunningSessionRecordSchema = SyncEntityMetadataSchema.extend({
  runDate: LocalDateOnlySchema,
  durationSeconds: z.number().int().min(1).max(86_400),
  distanceKm: z.number().min(0).max(500),
  paceSecondsPerKm: z.number().positive().nullable(),
  completionStatus: RunCompletionStatusSchema,
  notes: z.string(),
  completedAt: UtcIsoTimestampSchema.nullable()
});
export type RunningSessionRecord = z.infer<typeof RunningSessionRecordSchema>;

export function calculateDerivedPaceSecondsPerKm(
  durationSeconds: number,
  distanceKm: number
): number | null {
  if (!Number.isFinite(durationSeconds) || !Number.isFinite(distanceKm)) {
    return null;
  }
  if (durationSeconds <= 0 || distanceKm <= 0) {
    return null;
  }
  return Math.round((durationSeconds / distanceKm) * 100) / 100;
}
