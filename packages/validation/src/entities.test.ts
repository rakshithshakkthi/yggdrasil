import { describe, expect, it } from 'vitest';
import { createUuidV7 } from '@yggdrasil/shared';
import {
  AcademicTaskInputSchema,
  calculateDerivedPaceSecondsPerKm,
  CodingProblemInputSchema,
  CodingSessionInputSchema,
  RunningSessionInputSchema,
  SemesterInputSchema,
  SubjectInputSchema,
  TaskInputSchema,
  WorkoutSessionInputSchema
} from './index.js';

describe('@yggdrasil/validation domain schemas', () => {
  it('enforces semester date ordering, non-negative subject credits, and valid academic task enums', () => {
    expect(
      SemesterInputSchema.safeParse({
        name: 'Semester 6',
        startDate: '2026-08-01',
        endDate: '2026-07-01'
      }).success
    ).toBe(false);

    expect(
      SemesterInputSchema.safeParse({
        name: 'Semester 6',
        startDate: '2026-07-01',
        endDate: '2026-12-01'
      }).success
    ).toBe(true);

    expect(
      SubjectInputSchema.safeParse({
        semesterId: createUuidV7(),
        name: 'Operating Systems',
        credits: -2
      }).success
    ).toBe(false);

    expect(
      AcademicTaskInputSchema.safeParse({
        subjectId: createUuidV7(),
        name: 'Kernel Page Table Lab',
        taskType: 'lab',
        priority: 'high',
        deadlineDate: '2026-12-28'
      }).success
    ).toBe(true);
  });

  it('validates DSA problem mastery states, URL schemes, and positive session durations', () => {
    expect(
      CodingSessionInputSchema.safeParse({
        name: 'Graphs Revision',
        sessionDate: '2026-12-20',
        durationMinutes: 0
      }).success
    ).toBe(false);

    const problem = CodingProblemInputSchema.safeParse({
      name: 'Shortest Path in Binary Matrix',
      url: 'https://leetcode.com/problems/shortest-path-in-binary-matrix/',
      difficulty: 'medium',
      attemptStatus: 'solved_with_assistance',
      confidenceLevel: 4,
      timeComplexity: 'O(N^2)',
      spaceComplexity: 'O(N^2)'
    });
    expect(problem.success).toBe(true);

    expect(
      CodingProblemInputSchema.safeParse({
        name: 'Bad URL Problem',
        url: 'javascript:alert(1)'
      }).success
    ).toBe(false);
  });

  it('validates dynamic workout exercises, running bounds, derived pace, and central tasks', () => {
    const workout = WorkoutSessionInputSchema.safeParse({
      sessionDate: '2026-12-20',
      workoutType: 'Push',
      durationMinutes: 65,
      bodyWeightKg: 72.4,
      exercises: [
        { exerciseName: 'Incline Dumbbell Press', sets: 4, reps: 8, weightKg: 30, rpe: 8.5 }
      ]
    });
    expect(workout.success).toBe(true);

    expect(
      RunningSessionInputSchema.safeParse({
        runDate: '2026-12-20',
        durationSeconds: 3600,
        distanceKm: -1
      }).success
    ).toBe(false);

    expect(calculateDerivedPaceSecondsPerKm(1500, 5)).toBe(300);
    expect(calculateDerivedPaceSecondsPerKm(1500, 0)).toBeNull();

    expect(
      TaskInputSchema.safeParse({
        title: 'Submit placement resume',
        priority: 'critical',
        dueDate: '2026-12-22'
      }).success
    ).toBe(true);
  });
});
