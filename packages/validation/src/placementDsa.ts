import { z } from 'zod';
import { SyncEntityMetadataSchema } from './metadata.js';
import {
  LocalDateOnlySchema,
  NonEmptyTrimmedStringSchema,
  UuidSchema
} from './primitives.js';

export const CodingSessionCategorySchema = z.enum([
  'dsa',
  'mock_interview',
  'contest',
  'system_design',
  'cs_fundamentals',
  'project',
  'other'
]);
export type CodingSessionCategory = z.infer<typeof CodingSessionCategorySchema>;

export const ProblemDifficultySchema = z.enum(['easy', 'medium', 'hard', 'unrated']);
export type ProblemDifficulty = z.infer<typeof ProblemDifficultySchema>;

export const ProblemAttemptStatusSchema = z.enum([
  'not_attempted',
  'attempted',
  'solved_with_assistance',
  'independently_solved',
  'needs_revision'
]);
export type ProblemAttemptStatus = z.infer<typeof ProblemAttemptStatusSchema>;

export const SessionProblemOutcomeSchema = z.enum([
  'attempted',
  'solved_with_assistance',
  'independently_solved',
  'revised'
]);
export type SessionProblemOutcome = z.infer<typeof SessionProblemOutcomeSchema>;

export const OptionalExternalUrlSchema = z
  .string()
  .trim()
  .max(2048)
  .default('')
  .refine(
    (val) => {
      if (val === '') {
        return true;
      }
      try {
        const parsed = new URL(val);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
      } catch {
        return false;
      }
    },
    { message: 'URL must be empty or a valid http:// or https:// address.' }
  );

export const CodingSessionInputSchema = z.object({
  name: NonEmptyTrimmedStringSchema.pipe(z.string().max(180)),
  sessionDate: LocalDateOnlySchema,
  category: CodingSessionCategorySchema.default('dsa'),
  durationMinutes: z
    .number()
    .int('Duration must be a whole number of minutes.')
    .min(1, 'Duration must be at least 1 minute.')
    .max(1440, 'Duration cannot exceed 24 hours (1440 minutes).'),
  notes: z.string().max(20_000).default('')
});

export type CodingSessionInput = z.input<typeof CodingSessionInputSchema>;
export type ValidatedCodingSessionInput = z.output<typeof CodingSessionInputSchema>;

export const CodingSessionRecordSchema = SyncEntityMetadataSchema.extend({
  name: z.string().min(1),
  sessionDate: LocalDateOnlySchema,
  category: CodingSessionCategorySchema,
  durationMinutes: z.number().int().min(1).max(1440),
  notes: z.string()
});
export type CodingSessionRecord = z.infer<typeof CodingSessionRecordSchema>;

export const CodingProblemInputSchema = z.object({
  name: NonEmptyTrimmedStringSchema.pipe(z.string().max(220)),
  url: OptionalExternalUrlSchema,
  platform: z.string().trim().max(80).default(''),
  topic: z.string().trim().max(120).default(''),
  difficulty: ProblemDifficultySchema.default('medium'),
  attemptStatus: ProblemAttemptStatusSchema.default('not_attempted'),
  attemptedDate: LocalDateOnlySchema.nullable().default(null),
  solvedDate: LocalDateOnlySchema.nullable().default(null),
  timeTakenMinutes: z
    .number()
    .int()
    .min(0, 'Time taken cannot be negative.')
    .max(1440, 'Time taken cannot exceed 1440 minutes.')
    .nullable()
    .default(null),
  attemptsCount: z.number().int().min(0, 'Attempts count cannot be negative.').default(0),
  approach: z.string().max(20_000).default(''),
  timeComplexity: z.string().trim().max(80).default(''),
  spaceComplexity: z.string().trim().max(80).default(''),
  nextRevisionDate: LocalDateOnlySchema.nullable().default(null),
  confidenceLevel: z
    .number()
    .int()
    .min(1, 'Confidence level must be between 1 and 5.')
    .max(5, 'Confidence level must be between 1 and 5.')
    .nullable()
    .default(null),
  notes: z.string().max(20_000).default('')
});

export type CodingProblemInput = z.input<typeof CodingProblemInputSchema>;
export type ValidatedCodingProblemInput = z.output<typeof CodingProblemInputSchema>;

export const CodingProblemRecordSchema = SyncEntityMetadataSchema.extend({
  name: z.string().min(1),
  url: z.string(),
  platform: z.string(),
  topic: z.string(),
  difficulty: ProblemDifficultySchema,
  attemptStatus: ProblemAttemptStatusSchema,
  attemptedDate: LocalDateOnlySchema.nullable(),
  solvedDate: LocalDateOnlySchema.nullable(),
  timeTakenMinutes: z.number().int().min(0).max(1440).nullable(),
  attemptsCount: z.number().int().min(0),
  approach: z.string(),
  timeComplexity: z.string(),
  spaceComplexity: z.string(),
  nextRevisionDate: LocalDateOnlySchema.nullable(),
  confidenceLevel: z.number().int().min(1).max(5).nullable(),
  notes: z.string()
});
export type CodingProblemRecord = z.infer<typeof CodingProblemRecordSchema>;

export const SessionProblemLinkInputSchema = z.object({
  sessionId: UuidSchema,
  problemId: UuidSchema,
  sessionOutcome: SessionProblemOutcomeSchema.nullable().default(null),
  durationMinutes: z.number().int().min(0).max(1440).nullable().default(null),
  notes: z.string().max(5_000).default('')
});

export type SessionProblemLinkInput = z.input<typeof SessionProblemLinkInputSchema>;
export type ValidatedSessionProblemLinkInput = z.output<typeof SessionProblemLinkInputSchema>;

export const SessionProblemLinkRecordSchema = SyncEntityMetadataSchema.extend({
  sessionId: UuidSchema,
  problemId: UuidSchema,
  sessionOutcome: SessionProblemOutcomeSchema.nullable(),
  durationMinutes: z.number().int().min(0).max(1440).nullable(),
  notes: z.string()
});
export type SessionProblemLinkRecord = z.infer<typeof SessionProblemLinkRecordSchema>;
