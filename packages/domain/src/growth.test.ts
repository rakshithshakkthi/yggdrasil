import { describe, expect, it } from 'vitest';
import {
  buildGrowthDedupeKey,
  computeLevelProgress,
  cumulativeXpForLevel,
  evaluateUnlockedAchievementCodes,
  GROWTH_XP_SCHEDULE
} from './growth.js';

describe('Growth XP, Level Curve & Achievement Engine', () => {
  it('computes deterministic escalating level progress without negative or NaN values', () => {
    expect(cumulativeXpForLevel(1)).toBe(0);
    expect(cumulativeXpForLevel(2)).toBe(100);
    expect(cumulativeXpForLevel(3)).toBe(300);

    const zero = computeLevelProgress(0);
    expect(zero.currentLevel).toBe(1);
    expect(zero.tierTitle).toBe('Initiate');
    expect(zero.progressPercent).toBe(0);

    const mid = computeLevelProgress(150);
    expect(mid.currentLevel).toBe(2);
    expect(mid.xpIntoCurrentLevel).toBe(50);
    expect(mid.xpRequiredForNextLevel).toBe(200);
    expect(mid.progressPercent).toBe(25);

    const high = computeLevelProgress(320);
    expect(high.currentLevel).toBe(3);
    expect(high.tierTitle).toBe('Apprentice');
  });

  it('awards strictly higher XP for independent DSA solutions than assisted solutions', () => {
    expect(GROWTH_XP_SCHEDULE.problem_solved_independent.xpAmount).toBeGreaterThan(
      GROWTH_XP_SCHEDULE.problem_solved_assisted.xpAmount
    );
    expect(buildGrowthDedupeKey('task_completed', 'abc')).toBe('task_completed:abc');
  });

  it('evaluates achievements strictly from genuine completed activity counts', () => {
    const empty = evaluateUnlockedAchievementCodes({
      completedTasks: 0,
      completedAcademicTasks: 0,
      independentProblems: 0,
      completedWorkouts: 0,
      completedRuns: 0,
      activeDaysCount: 0
    });
    expect(empty).toHaveLength(0);

    const unlocked = evaluateUnlockedAchievementCodes({
      completedTasks: 1,
      completedAcademicTasks: 1,
      independentProblems: 1,
      completedWorkouts: 1,
      completedRuns: 1,
      activeDaysCount: 7
    });
    const codes = unlocked.map((a) => a.code);
    expect(codes).toContain('first_task_completed');
    expect(codes).toContain('first_academic_completed');
    expect(codes).toContain('first_independent_dsa');
    expect(codes).toContain('first_workout_completed');
    expect(codes).toContain('first_run_completed');
    expect(codes).toContain('seven_active_days');
    expect(codes).not.toContain('ten_tasks_completed');
  });
});
