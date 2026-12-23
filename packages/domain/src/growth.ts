import type { GrowthDomainArea, GrowthEventType } from '@yggdrasil/validation';

export interface GrowthEventRule {
  readonly eventType: GrowthEventType;
  readonly xpAmount: number;
  readonly domainArea: GrowthDomainArea;
  readonly label: string;
}

/**
 * Deterministic XP schedule: awarded strictly for genuine completed activities.
 * Creating a task, planning a workout, or adding an unsolved problem awards 0 XP.
 */
export const GROWTH_XP_SCHEDULE: Readonly<Record<GrowthEventType, GrowthEventRule>> = {
  task_completed: {
    eventType: 'task_completed',
    xpAmount: 15,
    domainArea: 'tasks',
    label: 'Task Completed'
  },
  academic_task_completed: {
    eventType: 'academic_task_completed',
    xpAmount: 25,
    domainArea: 'academics',
    label: 'Academic Deliverable Completed'
  },
  coding_session_completed: {
    eventType: 'coding_session_completed',
    xpAmount: 30,
    domainArea: 'placement_dsa',
    label: 'Coding Session Logged'
  },
  problem_solved_assisted: {
    eventType: 'problem_solved_assisted',
    xpAmount: 15,
    domainArea: 'placement_dsa',
    label: 'Problem Solved (Assisted)'
  },
  problem_solved_independent: {
    eventType: 'problem_solved_independent',
    xpAmount: 35,
    domainArea: 'placement_dsa',
    label: 'Problem Independently Solved'
  },
  problem_revised: {
    eventType: 'problem_revised',
    xpAmount: 10,
    domainArea: 'placement_dsa',
    label: 'Problem Revised'
  },
  workout_completed: {
    eventType: 'workout_completed',
    xpAmount: 40,
    domainArea: 'fitness',
    label: 'Workout Completed'
  },
  run_completed: {
    eventType: 'run_completed',
    xpAmount: 45,
    domainArea: 'running',
    label: 'Run Completed'
  },
  personal_best_achieved: {
    eventType: 'personal_best_achieved',
    xpAmount: 25,
    domainArea: 'fitness',
    label: 'Personal Best Achieved'
  }
};

export interface LevelProgressSnapshot {
  readonly totalXp: number;
  readonly currentLevel: number;
  readonly tierTitle: string;
  readonly currentLevelFloorXp: number;
  readonly nextLevelThresholdXp: number;
  readonly xpIntoCurrentLevel: number;
  readonly xpRequiredForNextLevel: number;
  readonly progressPercent: number;
}

/**
 * Cumulative XP required to reach `level` (1-indexed).
 * L1 = 0, L2 = 100, L3 = 300, L4 = 600, L5 = 1000, ...
 */
export function cumulativeXpForLevel(level: number): number {
  const safe = Math.max(1, Math.floor(level));
  return 50 * (safe - 1) * safe;
}

export function getTierTitleForLevel(level: number): string {
  if (level >= 15) return 'Archivist';
  if (level >= 10) return 'Observator';
  if (level >= 6) return 'Artificer';
  if (level >= 3) return 'Apprentice';
  return 'Initiate';
}

export function computeLevelProgress(totalXp: number): LevelProgressSnapshot {
  const safeXp = Math.max(0, Math.floor(totalXp));
  let level = 1;
  while (cumulativeXpForLevel(level + 1) <= safeXp) {
    level += 1;
  }

  const floorXp = cumulativeXpForLevel(level);
  const nextXp = cumulativeXpForLevel(level + 1);
  const span = Math.max(1, nextXp - floorXp);
  const into = safeXp - floorXp;
  const pct = Math.min(100, Math.max(0, Math.round((into / span) * 100)));

  return {
    totalXp: safeXp,
    currentLevel: level,
    tierTitle: getTierTitleForLevel(level),
    currentLevelFloorXp: floorXp,
    nextLevelThresholdXp: nextXp,
    xpIntoCurrentLevel: into,
    xpRequiredForNextLevel: span,
    progressPercent: pct
  };
}

export interface AchievementSpec {
  readonly code: string;
  readonly title: string;
  readonly description: string;
  readonly domainArea: GrowthDomainArea;
  readonly isUnlocked: (counts: AchievementEvalCounts) => boolean;
}

export interface AchievementEvalCounts {
  readonly completedTasks: number;
  readonly completedAcademicTasks: number;
  readonly independentProblems: number;
  readonly completedWorkouts: number;
  readonly completedRuns: number;
  readonly activeDaysCount: number;
}

export const ACHIEVEMENT_CATALOG: readonly AchievementSpec[] = [
  {
    code: 'first_task_completed',
    title: 'First Order Completed',
    description: 'Complete your first recorded task.',
    domainArea: 'tasks',
    isUnlocked: (c) => c.completedTasks >= 1
  },
  {
    code: 'ten_tasks_completed',
    title: 'Steady Execution',
    description: 'Complete 10 recorded tasks.',
    domainArea: 'tasks',
    isUnlocked: (c) => c.completedTasks >= 10
  },
  {
    code: 'first_academic_completed',
    title: 'Academic Foundation',
    description: 'Complete your first academic assignment or examination.',
    domainArea: 'academics',
    isUnlocked: (c) => c.completedAcademicTasks >= 1
  },
  {
    code: 'first_independent_dsa',
    title: 'Unassisted Proof',
    description: 'Independently solve your first Data Structures & Algorithms problem.',
    domainArea: 'placement_dsa',
    isUnlocked: (c) => c.independentProblems >= 1
  },
  {
    code: 'ten_independent_dsa',
    title: 'Algorithmic Discipline',
    description: 'Independently solve 10 Data Structures & Algorithms problems.',
    domainArea: 'placement_dsa',
    isUnlocked: (c) => c.independentProblems >= 10
  },
  {
    code: 'first_workout_completed',
    title: 'Iron Ledger Opened',
    description: 'Complete your first logged strength workout.',
    domainArea: 'fitness',
    isUnlocked: (c) => c.completedWorkouts >= 1
  },
  {
    code: 'first_run_completed',
    title: 'First Distance Logged',
    description: 'Complete your first logged running session.',
    domainArea: 'running',
    isUnlocked: (c) => c.completedRuns >= 1
  },
  {
    code: 'seven_active_days',
    title: 'Seven Days of Practice',
    description: 'Record genuine completed activity across 7 distinct calendar days.',
    domainArea: 'tasks',
    isUnlocked: (c) => c.activeDaysCount >= 7
  }
];

export function evaluateUnlockedAchievementCodes(
  counts: AchievementEvalCounts
): readonly AchievementSpec[] {
  return ACHIEVEMENT_CATALOG.filter((spec) => spec.isUnlocked(counts));
}

export function buildGrowthDedupeKey(
  eventType: GrowthEventType,
  sourceEntityId: string
): string {
  return `${eventType}:${sourceEntityId}`;
}
