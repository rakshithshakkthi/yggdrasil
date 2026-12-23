import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createUuidV7, err, createAppError } from '@yggdrasil/shared';
import {
  initializeDatabaseRuntime,
  MigrationManager,
  MIGRATION_001_INITIAL_SCHEMA
} from './index.js';
import { NodeSqliteDatabaseAdapter } from './node.js';

const tempDirs: string[] = [];

function createTempSqlitePath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'yggdrasil-m2-test-'));
  tempDirs.push(dir);
  return path.join(dir, 'vault.sqlite');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('@yggdrasil/database — SQLite migrations, transactions, FKs, and repositories', () => {
  it('applies migrations idempotently and detects tampered schema checksums', async () => {
    const adapter = new NodeSqliteDatabaseAdapter(':memory:');
    const manager = new MigrationManager(adapter);

    const firstRun = await manager.migrateToLatest();
    expect(firstRun.ok).toBe(true);
    if (firstRun.ok) {
      expect(firstRun.value.appliedVersions).toEqual([1]);
    }

    const secondRun = await manager.migrateToLatest();
    expect(secondRun.ok).toBe(true);
    if (secondRun.ok) {
      expect(secondRun.value.appliedVersions).toEqual([]);
    }

    // Simulate tampered migration definition with same version 1
    const tamperedManager = new MigrationManager(adapter, [
      {
        ...MIGRATION_001_INITIAL_SCHEMA,
        statements: [...MIGRATION_001_INITIAL_SCHEMA.statements, 'SELECT 1']
      }
    ]);
    const tamperedResult = await tamperedManager.migrateToLatest();
    expect(tamperedResult.ok).toBe(false);
    if (!tamperedResult.ok) {
      expect(tamperedResult.error.code).toBe('MIGRATION_FAILURE');
    }

    await adapter.close();
  });

  it('enforces foreign keys and rolls back entire multi-statement batch transactions on failure', async () => {
    const adapter = new NodeSqliteDatabaseAdapter(':memory:');
    const runtimeRes = await initializeDatabaseRuntime(adapter, 'macos', 'Test MacBook');
    expect(runtimeRes.ok).toBe(true);
    if (!runtimeRes.ok) {
      return;
    }
    const rt = runtimeRes.value;

    // Attempt raw batch insert where statement 1 inserts a valid semester and statement 2 violates FK on subjects
    const badSemesterId = createUuidV7();
    const missingParentId = createUuidV7();
    const now = '2026-12-20T17:00:00.000Z';

    const batchRes = await adapter.executeBatchTransaction([
      {
        sql: `INSERT INTO semesters (
                id, name, start_date, end_date, is_active, is_archived, notes,
                created_at, updated_at, created_by_device, updated_by_device, version, version_map, deleted_at
              ) VALUES (?, 'Atomicity Test Sem', NULL, NULL, 1, 0, '', ?, ?, ?, ?, 1, '{}', NULL)`,
        params: [badSemesterId, now, now, rt.identity.deviceId, rt.identity.deviceId]
      },
      {
        sql: `INSERT INTO subjects (
                id, semester_id, name, course_code, credits, notes,
                created_at, updated_at, created_by_device, updated_by_device, version, version_map, deleted_at
              ) VALUES (?, ?, 'Orphan Subject', 'CS999', 4, '', ?, ?, ?, ?, 1, '{}', NULL)`,
        params: [createUuidV7(), missingParentId, now, now, rt.identity.deviceId, rt.identity.deviceId]
      }
    ]);

    expect(batchRes.ok).toBe(false);
    if (!batchRes.ok) {
      expect(batchRes.error.code).toBe('TRANSACTION_ROLLBACK');
    }

    // Verify statement 1 was completely rolled back!
    const semesters = await rt.academics.listSemesters();
    expect(semesters.ok).toBe(true);
    if (semesters.ok) {
      expect(semesters.value).toHaveLength(0);
    }

    // Interactive transaction rollback check
    const itxRes = await adapter.withInteractiveTransaction(async (tx) => {
      await tx.execute(
        `INSERT INTO tasks (
           id, title, category, due_date, priority, status, is_daily_focus, daily_focus_date,
           completed_at, notes, created_at, updated_at, created_by_device, updated_by_device,
           version, version_map, deleted_at
         ) VALUES (?, 'Temp Task', 'general', NULL, 'medium', 'todo', 0, NULL, NULL, '', ?, ?, ?, ?, 1, '{}', NULL)`,
        [createUuidV7(), now, now, rt.identity.deviceId, rt.identity.deviceId]
      );
      return err(createAppError('CONFLICT_DETECTED', 'Simulated abort', 'TEST_ABORT'));
    });
    expect(itxRes.ok).toBe(false);

    const tasks = await rt.tasks.listTasksPage();
    expect(tasks.ok && tasks.value.items.length).toBe(0);

    await adapter.close();
  });

  it('persists CRUD across Academics, DSA, Fitness, Running, Tasks, and Settings with atomic sync_changes across DB restart', async () => {
    const dbPath = createTempSqlitePath();

    // Session 1: Create, update, link, and soft-delete real domain records
    const adapter1 = new NodeSqliteDatabaseAdapter(dbPath);
    const rt1Res = await initializeDatabaseRuntime(adapter1, 'macos', 'MacBook Air M2');
    expect(rt1Res.ok).toBe(true);
    if (!rt1Res.ok) return;
    const rt1 = rt1Res.value;

    // 1. Academics hierarchy + cascade soft-delete check
    const semRes = await rt1.academics.createSemester({
      name: 'Semester 6',
      startDate: '2026-07-15',
      endDate: '2026-12-10'
    });
    expect(semRes.ok).toBe(true);
    if (!semRes.ok) return;

    const subjRes = await rt1.academics.createSubject({
      semesterId: semRes.value.id,
      name: 'Distributed Systems',
      courseCode: 'CS601',
      credits: 4
    });
    expect(subjRes.ok).toBe(true);
    if (!subjRes.ok) return;

    const acadTaskRes = await rt1.academics.createAcademicTask({
      subjectId: subjRes.value.id,
      name: 'Raft Consensus Implementation',
      taskType: 'project',
      priority: 'critical',
      deadlineDate: '2026-12-28'
    });
    expect(acadTaskRes.ok).toBe(true);
    if (!acadTaskRes.ok) return;

    const doneAcad = await rt1.academics.updateAcademicTaskStatus(
      acadTaskRes.value.id,
      'completed'
    );
    expect(doneAcad.ok && doneAcad.value.completedAt !== null).toBe(true);

    // 2. Placement & DSA session + problem + M:N link
    const sessionRes = await rt1.placementDsa.createCodingSession({
      name: 'Morning Graphs Practice',
      sessionDate: '2026-12-20',
      category: 'dsa',
      durationMinutes: 90
    });
    const problemRes = await rt1.placementDsa.createCodingProblem({
      name: 'Course Schedule II',
      url: 'https://leetcode.com/problems/course-schedule-ii/',
      platform: 'LeetCode',
      topic: 'Topological Sort',
      difficulty: 'medium',
      attemptStatus: 'independently_solved',
      timeComplexity: 'O(V + E)',
      spaceComplexity: 'O(V + E)',
      confidenceLevel: 5
    });
    expect(sessionRes.ok && problemRes.ok).toBe(true);
    if (!sessionRes.ok || !problemRes.ok) return;

    const linkRes = await rt1.placementDsa.linkProblemToSession({
      sessionId: sessionRes.value.id,
      problemId: problemRes.value.id,
      sessionOutcome: 'independently_solved',
      durationMinutes: 25
    });
    expect(linkRes.ok).toBe(true);

    // 3. Fitness atomic workout + dynamic exercises + PB lookup + Running derived pace
    const workoutRes = await rt1.fitness.createWorkoutSessionWithExercises({
      sessionDate: '2026-12-20',
      workoutType: 'Push',
      durationMinutes: 60,
      bodyWeightKg: 71.8,
      exercises: [
        { exerciseName: 'Barbell Bench Press', sets: 4, reps: 6, weightKg: 82.5, rpe: 8.5 },
        { exerciseName: 'Overhead Press', sets: 3, reps: 8, weightKg: 50, rpe: 8 }
      ]
    });
    expect(workoutRes.ok).toBe(true);

    const pbRes = await rt1.fitness.getExerciseHistoryAndPersonalBest('  barbell bench press ');
    expect(pbRes.ok).toBe(true);
    if (pbRes.ok) {
      expect(pbRes.value.maxWeightKg).toBe(82.5);
      expect(pbRes.value.maxSingleSetVolumeKg).toBe(495);
    }

    const runRes = await rt1.fitness.createRunningSession({
      runDate: '2026-12-20',
      durationSeconds: 3600,
      distanceKm: 12,
      completionStatus: 'completed'
    });
    expect(runRes.ok && runRes.value.paceSecondsPerKm).toBe(300);

    // 4. Tasks views (today, overdue, upcoming, completed)
    await rt1.tasks.createTask({
      title: 'Due Today Task',
      dueDate: '2026-12-20',
      priority: 'high'
    });
    const toDeleteTask = await rt1.tasks.createTask({
      title: 'Overdue Task',
      dueDate: '2026-12-18',
      priority: 'critical'
    });
    expect(toDeleteTask.ok).toBe(true);
    if (toDeleteTask.ok) {
      await rt1.tasks.softDeleteTask(toDeleteTask.value.id);
    }

    await adapter1.close();

    // Session 2: Re-open from disk and verify full survival & contiguous sync_changes sequence!
    const adapter2 = new NodeSqliteDatabaseAdapter(dbPath);
    const rt2Res = await initializeDatabaseRuntime(adapter2, 'macos');
    expect(rt2Res.ok).toBe(true);
    if (!rt2Res.ok) return;
    const rt2 = rt2Res.value;

    expect(rt2.identity.deviceId).toBe(rt1.identity.deviceId);

    const todayTasks = await rt2.tasks.listTasksPage({
      view: 'today',
      referenceLocalDate: '2026-12-20'
    });
    expect(todayTasks.ok && todayTasks.value.items.map((t) => t.title)).toEqual([
      'Due Today Task'
    ]);

    const overdueTasks = await rt2.tasks.listTasksPage({
      view: 'overdue',
      referenceLocalDate: '2026-12-20'
    });
    expect(overdueTasks.ok && overdueTasks.value.items).toHaveLength(0);

    const linkedSessions = await rt2.placementDsa.listSessionsForProblem(problemRes.value.id);
    expect(linkedSessions.ok && linkedSessions.value).toHaveLength(1);

    const oplogRes = await rt2.settingsAndSync.listSyncChangesSince(rt2.identity.deviceId, 0, 500);
    expect(oplogRes.ok).toBe(true);
    if (oplogRes.ok) {
      // Every mutation generated contiguous 1..14 device_seq operations (including 2 child exercise_entries)!
      expect(oplogRes.value.length).toBe(14);
      oplogRes.value.forEach((op, idx) => {
        expect(op.deviceSeq).toBe(idx + 1);
      });
    }

    await adapter2.close();
  });

  it('handles large datasets (2,000+ rows) via keyset cursor pagination with zero duplicates or skipped records', async () => {
    const adapter = new NodeSqliteDatabaseAdapter(':memory:');
    const rtRes = await initializeDatabaseRuntime(adapter, 'android', 'Pixel 9');
    expect(rtRes.ok).toBe(true);
    if (!rtRes.ok) return;
    const rt = rtRes.value;

    // Seed 2,000 running sessions rapidly in one batch transaction for realistic large-history pagination testing
    const statements = Array.from({ length: 2000 }, (_, i) => {
      const day = (i % 28) + 1;
      const month = ((Math.floor(i / 28) % 12) + 1).toString().padStart(2, '0');
      const runDate = `2026-${month}-${day.toString().padStart(2, '0')}`;
      return {
        sql: `INSERT INTO running_sessions (
                id, run_date, duration_seconds, distance_km, pace_seconds_per_km,
                completion_status, notes, completed_at,
                created_at, updated_at, created_by_device, updated_by_device,
                version, version_map, deleted_at
              ) VALUES (?, ?, 1800, 6.0, 300.0, 'completed', '', '2026-12-20T10:00:00.000Z',
                        '2026-12-20T10:00:00.000Z', '2026-12-20T10:00:00.000Z', ?, ?, 1, '{}', NULL)`,
        params: [createUuidV7(1_700_000_000_000 + i), runDate, rt.identity.deviceId, rt.identity.deviceId]
      };
    });
    const seedRes = await adapter.executeBatchTransaction(statements);
    expect(seedRes.ok).toBe(true);

    const seenIds = new Set<string>();
    let cursor: { readonly sortValue: string; readonly id: string } | null = null;
    let pagesFetched = 0;

    do {
      const pageRes = await rt.fitness.listRunningSessionsPage({ cursor, limit: 100 });
      expect(pageRes.ok).toBe(true);
      if (!pageRes.ok) break;
      for (const item of pageRes.value.items) {
        expect(seenIds.has(item.id)).toBe(false);
        seenIds.add(item.id);
      }
      cursor = pageRes.value.nextCursor;
      pagesFetched += 1;
    } while (cursor !== null);

    expect(seenIds.size).toBe(2000);
    expect(pagesFetched).toBe(20);

    await adapter.close();
  });

  it('supports full M3 update, cascade soft-delete, M:N unlink, workout exercise replacement, and running pace updates', async () => {
    const adapter = new NodeSqliteDatabaseAdapter(':memory:');
    const rtRes = await initializeDatabaseRuntime(adapter, 'macos', 'M3 MacBook');
    expect(rtRes.ok).toBe(true);
    if (!rtRes.ok) return;
    const rt = rtRes.value;

    // Academics update & cascade soft-delete on subject
    const sem = await rt.academics.createSemester({ name: 'Sem 7' });
    expect(sem.ok).toBe(true);
    if (!sem.ok) return;

    const subj = await rt.academics.createSubject({
      semesterId: sem.value.id,
      name: 'Compilers',
      courseCode: 'CS401',
      credits: 4
    });
    expect(subj.ok).toBe(true);
    if (!subj.ok) return;

    const updatedSubj = await rt.academics.updateSubject(subj.value.id, {
      semesterId: sem.value.id,
      name: 'Advanced Compilers',
      courseCode: 'CS401A',
      credits: 5
    });
    expect(updatedSubj.ok && updatedSubj.value.courseCode).toBe('CS401A');

    const at = await rt.academics.createAcademicTask({
      subjectId: subj.value.id,
      name: 'SSA Pass',
      taskType: 'project',
      priority: 'high'
    });
    expect(at.ok).toBe(true);
    if (!at.ok) return;

    await rt.academics.softDeleteSubject(subj.value.id);
    const remainingTasks = await rt.academics.listAcademicTasks();
    expect(remainingTasks.ok && remainingTasks.value).toHaveLength(0);

    // DSA M:N link -> unlink & revision queue filter
    const cs = await rt.placementDsa.createCodingSession({
      name: 'DP Block',
      sessionDate: '2026-12-21',
      durationMinutes: 60
    });
    const cp = await rt.placementDsa.createCodingProblem({
      name: 'Edit Distance',
      attemptStatus: 'needs_revision',
      difficulty: 'medium',
      nextRevisionDate: '2026-12-21'
    });
    expect(cs.ok && cp.ok).toBe(true);
    if (!cs.ok || !cp.ok) return;

    await rt.placementDsa.linkProblemToSession({
      sessionId: cs.value.id,
      problemId: cp.value.id,
      sessionOutcome: 'attempted'
    });
    const revPage = await rt.placementDsa.listCodingProblemsPage({
      revisionDueByDate: '2026-12-21'
    });
    expect(revPage.ok && revPage.value.items).toHaveLength(1);

    await rt.placementDsa.unlinkProblemFromSession(cs.value.id, cp.value.id);
    const afterUnlink = await rt.placementDsa.listSessionsForProblem(cp.value.id);
    expect(afterUnlink.ok && afterUnlink.value).toHaveLength(0);

    // Fitness workout update + distinct exercises + running pace update
    const wo = await rt.fitness.createWorkoutSessionWithExercises({
      sessionDate: '2026-12-21',
      workoutType: 'Pull',
      durationMinutes: 55,
      exercises: [{ exerciseName: 'Weighted Pull-Up', sets: 4, reps: 6, weightKg: 20 }]
    });
    expect(wo.ok).toBe(true);
    if (!wo.ok) return;

    const updatedWo = await rt.fitness.updateWorkoutSessionWithExercises(wo.value.session.id, {
      sessionDate: '2026-12-21',
      workoutType: 'Pull Heavy',
      durationMinutes: 65,
      exercises: [
        { exerciseName: 'Weighted Pull-Up', sets: 5, reps: 5, weightKg: 25 },
        { exerciseName: 'Barbell Row', sets: 4, reps: 8, weightKg: 75 }
      ]
    });
    expect(updatedWo.ok && updatedWo.value.exercises).toHaveLength(2);

    const distinctEx = await rt.fitness.listDistinctExercises();
    expect(distinctEx.ok && distinctEx.value).toHaveLength(2);

    const run = await rt.fitness.createRunningSession({
      runDate: '2026-12-21',
      durationSeconds: 1800,
      distanceKm: 6
    });
    expect(run.ok).toBe(true);
    if (!run.ok) return;

    const updatedRun = await rt.fitness.updateRunningSession(run.value.id, {
      runDate: '2026-12-21',
      durationSeconds: 1500,
      distanceKm: 6
    });
    expect(updatedRun.ok && updatedRun.value.paceSecondsPerKm).toBe(250);

    await adapter.close();
  });
});
