import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { NodeSqliteDatabaseAdapter } from './node.js';
import { initializeDatabaseRuntime } from './runtime.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('GrowthAndAnalyticsRepository — Real-Data XP, Idempotency & Analytics', () => {
  it('awards 0 XP on task creation, awards deduplicated XP on genuine completion, unlocks milestones, and aggregates real analytics', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ygg-m6-growth-'));
    tempDirs.push(dir);
    const adapter = new NodeSqliteDatabaseAdapter(path.join(dir, 'ygg.db'));
    const rtRes = await initializeDatabaseRuntime(adapter, 'macos', 'MacBook Air M2');
    expect(rtRes.ok).toBe(true);
    if (!rtRes.ok) return;
    const rt = rtRes.value;

    try {
      // 1. Empty analytics return honest empty arrays
      const emptyAnalytics = await rt.growthAndAnalytics.getAnalyticsSnapshot();
      expect(emptyAnalytics.ok).toBe(true);
      if (emptyAnalytics.ok) {
        expect(emptyAnalytics.value.taskCompletionByDate).toEqual([]);
        expect(emptyAnalytics.value.dsaMasteryBreakdown).toEqual([]);
        expect(emptyAnalytics.value.runningTrend).toEqual([]);
      }

      // 2. Creating an incomplete task must award 0 XP
      const created = await rt.tasks.createTask({
        title: 'Write OS Scheduler Lab',
        category: 'academics',
        dueDate: '2026-12-21',
        priority: 'high',
        status: 'todo',
        isDailyFocus: true,
        dailyFocusDate: '2026-12-21',
        notes: ''
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;

      const beforeComplete = await rt.growthAndAnalytics.getGrowthSummary('2026-12-21');
      expect(beforeComplete.ok && beforeComplete.value.levelProgress.totalXp).toBe(0);

      // 3. Completing the task awards 15 XP and unlocks `first_task_completed`
      await rt.tasks.setTaskStatus(created.value.id, 'completed');
      const afterComplete = await rt.growthAndAnalytics.getGrowthSummary('2026-12-21');
      expect(afterComplete.ok && afterComplete.value.levelProgress.totalXp).toBe(15);
      expect(
        afterComplete.ok &&
          afterComplete.value.unlockedAchievements.some(
            (a) => a.achievementCode === 'first_task_completed'
          )
      ).toBe(true);

      // 4. Uncompleting a task removes its XP and achievement; re-completing restores cleanly without duplicates
      await rt.tasks.setTaskStatus(created.value.id, 'todo');
      const afterUncomplete = await rt.growthAndAnalytics.getGrowthSummary('2026-12-21');
      expect(afterUncomplete.ok && afterUncomplete.value.levelProgress.totalXp).toBe(0);
      expect(afterUncomplete.ok && afterUncomplete.value.unlockedAchievements.length).toBe(0);

      await rt.tasks.setTaskStatus(created.value.id, 'completed');
      const afterReToggle = await rt.growthAndAnalytics.getGrowthSummary('2026-12-21');
      expect(afterReToggle.ok && afterReToggle.value.levelProgress.totalXp).toBe(15);
      expect(afterReToggle.ok && afterReToggle.value.unlockedAchievements.length).toBe(1);

      // 5. DSA problem upgraded from assisted (+20 XP) -> independent (+35 XP) must NEVER double-count XP
      const dsaCreated = await rt.placementDsa.createCodingProblem({
        name: 'Dijkstra Shortest Path',
        url: 'https://leetcode.com/problems/network-delay-time/',
        platform: 'LeetCode',
        topic: 'Graphs',
        difficulty: 'medium',
        attemptStatus: 'solved_with_assistance',
        attemptedDate: '2026-12-21',
        solvedDate: '2026-12-21',
        timeTakenMinutes: 25,
        attemptsCount: 1,
        approach: 'Min-heap priority queue',
        timeComplexity: 'O(E log V)',
        spaceComplexity: 'O(V + E)',
        nextRevisionDate: null,
        confidenceLevel: 4,
        notes: ''
      });
      expect(dsaCreated.ok).toBe(true);
      if (!dsaCreated.ok) return;

      const afterAssisted = await rt.growthAndAnalytics.getGrowthSummary('2026-12-21');
      expect(afterAssisted.ok && afterAssisted.value.levelProgress.totalXp).toBe(30); // 15 + 15

      await rt.placementDsa.updateCodingProblem(dsaCreated.value.id, {
        name: 'Dijkstra Shortest Path',
        url: 'https://leetcode.com/problems/network-delay-time/',
        platform: 'LeetCode',
        topic: 'Graphs',
        difficulty: 'medium',
        attemptStatus: 'independently_solved',
        attemptedDate: '2026-12-21',
        solvedDate: '2026-12-21',
        timeTakenMinutes: 25,
        attemptsCount: 2,
        approach: 'Min-heap priority queue',
        timeComplexity: 'O(E log V)',
        spaceComplexity: 'O(V + E)',
        nextRevisionDate: null,
        confidenceLevel: 5,
        notes: ''
      });

      // Planned run must NOT count toward completed runs or XP; completed run awards +45 XP
      await rt.fitness.createRunningSession({
        runDate: '2026-12-21',
        durationSeconds: 1800,
        distanceKm: 5,
        completionStatus: 'planned',
        notes: 'Planned tempo'
      });
      const completedRun = await rt.fitness.createRunningSession({
        runDate: '2026-12-21',
        durationSeconds: 3600,
        distanceKm: 12,
        completionStatus: 'completed',
        notes: 'Sunday run'
      });
      expect(completedRun.ok).toBe(true);

      const finalGrowth = await rt.growthAndAnalytics.getGrowthSummary('2026-12-21');
      expect(finalGrowth.ok && finalGrowth.value.levelProgress.totalXp).toBe(95); // 15 + 35 + 45 (never 115!)
      expect(finalGrowth.ok && finalGrowth.value.unlockedAchievements.length).toBe(3);

      // 6. Keyset cursor pagination returns distinct chronological events with zero duplicates
      const page1 = await rt.growthAndAnalytics.listGrowthEventsPage({ limit: 2 });
      expect(page1.ok && page1.value.items.length).toBe(2);
      expect(page1.ok && page1.value.nextCursor).not.toBeNull();
      if (page1.ok && page1.value.nextCursor) {
        const page2 = await rt.growthAndAnalytics.listGrowthEventsPage({
          cursor: page1.value.nextCursor,
          limit: 2
        });
        expect(page2.ok && page2.value.items.length).toBe(1);
        expect(page2.ok && page2.value.nextCursor).toBeNull();
      }

      // 7. Analytics & Command Centre snapshots reflect ONLY completed records (planned 5km run excluded)
      const snap = await rt.growthAndAnalytics.getCommandCentreSnapshot('2026-12-21');
      expect(snap.ok && snap.value.runningSummary.distanceKmLast7Days).toBe(12);

      const analytics = await rt.growthAndAnalytics.getAnalyticsSnapshot();
      expect(analytics.ok && analytics.value.taskCompletionByDate.length).toBe(1);
      expect(analytics.ok && analytics.value.dsaMasteryBreakdown.length).toBe(1);
      expect(analytics.ok && analytics.value.runningTrend.length).toBe(1);
      expect(analytics.ok && analytics.value.runningTrend[0]?.distanceKm).toBe(12);

      // 8. Soft-deleting the completed run immediately removes its XP, achievement, and analytics trend
      if (completedRun.ok) {
        await rt.fitness.softDeleteRunningSession(completedRun.value.id);
      }
      const afterDeleteRun = await rt.growthAndAnalytics.getGrowthSummary('2026-12-21');
      expect(afterDeleteRun.ok && afterDeleteRun.value.levelProgress.totalXp).toBe(50); // 15 + 35
      expect(afterDeleteRun.ok && afterDeleteRun.value.unlockedAchievements.length).toBe(2);
      const analyticsAfterDelete = await rt.growthAndAnalytics.getAnalyticsSnapshot();
      expect(analyticsAfterDelete.ok && analyticsAfterDelete.value.runningTrend.length).toBe(0);
    } finally {
      await adapter.close();
    }
  });
});
