import { INITIAL_WEEKLY_WORKOUT_STRUCTURE, type DayWorkoutAllocation } from '@yggdrasil/domain';
import {
  createAppError,
  createUuidV7,
  err,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import {
  calculateDerivedPaceSecondsPerKm,
  RunningSessionInputSchema,
  WeeklyWorkoutStructureSchema,
  WorkoutSessionInputSchema,
  type ExerciseEntryRecord,
  type RunCompletionStatus,
  type RunningSessionInput,
  type RunningSessionRecord,
  type WorkoutCompletionStatus,
  type WorkoutSessionInput,
  type WorkoutSessionRecord
} from '@yggdrasil/validation';
import type { TransactionManager } from '../transactionManager.js';
import type {
  DatabaseAdapter,
  KeysetPage,
  ParameterizedSql,
  PendingSyncOperationSpec
} from '../types.js';
import {
  computeFieldDelta,
  parseVersionMapJson,
  validateWithSchema
} from './helpers.js';

const WEEKLY_STRUCTURE_SETTING_ID = 'setting.fitness.weekly_structure';
const WEEKLY_STRUCTURE_SETTING_KEY = 'fitness.weekly_structure';

function normalizeExerciseName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function mapWorkoutRow(row: Record<string, unknown>): WorkoutSessionRecord {
  return {
    id: String(row['id']),
    sessionDate: String(row['session_date']),
    workoutType: String(row['workout_type']),
    durationMinutes: Number(row['duration_minutes']),
    completionStatus: String(row['completion_status']) as WorkoutCompletionStatus,
    bodyWeightKg: row['body_weight_kg'] === null ? null : Number(row['body_weight_kg']),
    notes: String(row['notes'] ?? ''),
    completedAt: row['completed_at'] === null ? null : String(row['completed_at']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    createdByDevice: String(row['created_by_device']),
    updatedByDevice: String(row['updated_by_device']),
    version: Number(row['version']),
    versionMap: parseVersionMapJson(row['version_map']),
    deletedAt: row['deleted_at'] === null ? null : String(row['deleted_at'])
  };
}

function mapExerciseRow(row: Record<string, unknown>): ExerciseEntryRecord {
  return {
    id: String(row['id']),
    workoutSessionId: String(row['workout_session_id']),
    exerciseName: String(row['exercise_name']),
    exerciseNameNormalized: String(row['exercise_name_normalized']),
    sortOrder: Number(row['sort_order'] ?? 0),
    sets: Number(row['sets']),
    reps: Number(row['reps']),
    weightKg: Number(row['weight_kg']),
    rpe: row['rpe'] === null ? null : Number(row['rpe']),
    notes: String(row['notes'] ?? ''),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    createdByDevice: String(row['created_by_device']),
    updatedByDevice: String(row['updated_by_device']),
    version: Number(row['version']),
    versionMap: parseVersionMapJson(row['version_map']),
    deletedAt: row['deleted_at'] === null ? null : String(row['deleted_at'])
  };
}

function mapRunRow(row: Record<string, unknown>): RunningSessionRecord {
  return {
    id: String(row['id']),
    runDate: String(row['run_date']),
    durationSeconds: Number(row['duration_seconds']),
    distanceKm: Number(row['distance_km']),
    paceSecondsPerKm:
      row['pace_seconds_per_km'] === null ? null : Number(row['pace_seconds_per_km']),
    completionStatus: String(row['completion_status']) as RunCompletionStatus,
    notes: String(row['notes'] ?? ''),
    completedAt: row['completed_at'] === null ? null : String(row['completed_at']),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    createdByDevice: String(row['created_by_device']),
    updatedByDevice: String(row['updated_by_device']),
    version: Number(row['version']),
    versionMap: parseVersionMapJson(row['version_map']),
    deletedAt: row['deleted_at'] === null ? null : String(row['deleted_at'])
  };
}

export interface WorkoutSessionWithExercises {
  readonly session: WorkoutSessionRecord;
  readonly exercises: readonly ExerciseEntryRecord[];
}

export interface ExerciseHistorySummary {
  readonly exerciseNameNormalized: string;
  readonly entries: readonly (ExerciseEntryRecord & { readonly sessionDate: string })[];
  readonly maxWeightKg: number | null;
  readonly maxSingleSetVolumeKg: number | null;
}

export class FitnessRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  /**
   * Atomically creates a workout session together with all dynamic exercise entries
   * and their corresponding sync_changes records inside a single SQLite transaction.
   */
  public async createWorkoutSessionWithExercises(
    rawInput: WorkoutSessionInput
  ): Promise<Result<WorkoutSessionWithExercises, AppError>> {
    const valid = validateWithSchema(WorkoutSessionInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const sessionId = createUuidV7();
      const sessionVm = plan.nextEntityVersionMap({});
      const completedAt = input.completionStatus === 'completed' ? plan.timestampUtc : null;

      const session: WorkoutSessionRecord = {
        id: sessionId,
        sessionDate: input.sessionDate,
        workoutType: input.workoutType,
        durationMinutes: input.durationMinutes,
        completionStatus: input.completionStatus,
        bodyWeightKg: input.bodyWeightKg,
        notes: input.notes,
        completedAt,
        createdAt: plan.timestampUtc,
        updatedAt: plan.timestampUtc,
        createdByDevice: plan.deviceId,
        updatedByDevice: plan.deviceId,
        version: 1,
        versionMap: sessionVm,
        deletedAt: null
      };

      const statements: ParameterizedSql[] = [
        {
          sql: `INSERT INTO workout_sessions (
                  id, session_date, workout_type, duration_minutes, completion_status,
                  body_weight_kg, notes, completed_at,
                  created_at, updated_at, created_by_device, updated_by_device,
                  version, version_map, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
          params: [
            session.id,
            session.sessionDate,
            session.workoutType,
            session.durationMinutes,
            session.completionStatus,
            session.bodyWeightKg,
            session.notes,
            session.completedAt,
            session.createdAt,
            session.updatedAt,
            session.createdByDevice,
            session.updatedByDevice,
            JSON.stringify(sessionVm)
          ]
        }
      ];

      const syncOperations: PendingSyncOperationSpec[] = [
        {
          entityType: 'workout_sessions',
          entityId: session.id,
          opType: 'create',
          baseVersionMap: {},
          newVersionMap: sessionVm,
          changedFields: {
            session_date: session.sessionDate,
            workout_type: session.workoutType,
            duration_minutes: session.durationMinutes,
            completion_status: session.completionStatus,
            body_weight_kg: session.bodyWeightKg,
            notes: session.notes,
            completed_at: session.completedAt
          }
        }
      ];

      const exerciseRecords: ExerciseEntryRecord[] = [];

      for (let idx = 0; idx < input.exercises.length; idx += 1) {
        const ex = input.exercises[idx]!;
        const exId = createUuidV7();
        const exVm = plan.nextEntityVersionMap({});
        const normalized = normalizeExerciseName(ex.exerciseName);

        const exRecord: ExerciseEntryRecord = {
          id: exId,
          workoutSessionId: session.id,
          exerciseName: ex.exerciseName,
          exerciseNameNormalized: normalized,
          sortOrder: idx,
          sets: ex.sets,
          reps: ex.reps,
          weightKg: ex.weightKg,
          rpe: ex.rpe,
          notes: ex.notes,
          createdAt: plan.timestampUtc,
          updatedAt: plan.timestampUtc,
          createdByDevice: plan.deviceId,
          updatedByDevice: plan.deviceId,
          version: 1,
          versionMap: exVm,
          deletedAt: null
        };

        exerciseRecords.push(exRecord);

        statements.push({
          sql: `INSERT INTO exercise_entries (
                  id, workout_session_id, exercise_name, exercise_name_normalized,
                  sort_order, sets, reps, weight_kg, rpe, notes,
                  created_at, updated_at, created_by_device, updated_by_device,
                  version, version_map, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
          params: [
            exRecord.id,
            exRecord.workoutSessionId,
            exRecord.exerciseName,
            exRecord.exerciseNameNormalized,
            exRecord.sortOrder,
            exRecord.sets,
            exRecord.reps,
            exRecord.weightKg,
            exRecord.rpe,
            exRecord.notes,
            exRecord.createdAt,
            exRecord.updatedAt,
            exRecord.createdByDevice,
            exRecord.updatedByDevice,
            JSON.stringify(exVm)
          ]
        });

        syncOperations.push({
          entityType: 'exercise_entries',
          entityId: exRecord.id,
          opType: 'create',
          baseVersionMap: {},
          newVersionMap: exVm,
          changedFields: {
            workout_session_id: exRecord.workoutSessionId,
            exercise_name: exRecord.exerciseName,
            exercise_name_normalized: exRecord.exerciseNameNormalized,
            sort_order: exRecord.sortOrder,
            sets: exRecord.sets,
            reps: exRecord.reps,
            weight_kg: exRecord.weightKg,
            rpe: exRecord.rpe,
            notes: exRecord.notes
          }
        });
      }

      return ok({
        statements,
        syncOperations,
        result: {
          session,
          exercises: exerciseRecords
        }
      });
    });
  }

  public async getWorkoutSessionWithExercises(
    sessionId: string
  ): Promise<Result<WorkoutSessionWithExercises, AppError>> {
    const sessionRes = await this.adapter.query(
      'SELECT * FROM workout_sessions WHERE id = ? AND deleted_at IS NULL',
      [sessionId]
    );
    if (!sessionRes.ok) {
      return err(sessionRes.error);
    }
    const sessionRow = sessionRes.value[0];
    if (!sessionRow) {
      return err(
        createAppError('NOT_FOUND', 'Workout session was not found.', 'WORKOUT_NOT_FOUND')
      );
    }

    const exRes = await this.adapter.query(
      `SELECT * FROM exercise_entries
       WHERE workout_session_id = ? AND deleted_at IS NULL
       ORDER BY sort_order ASC, created_at ASC`,
      [sessionId]
    );
    if (!exRes.ok) {
      return err(exRes.error);
    }

    return ok({
      session: mapWorkoutRow(sessionRow),
      exercises: exRes.value.map(mapExerciseRow)
    });
  }

  public async softDeleteWorkoutSession(sessionId: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const sessionRes = await this.adapter.query(
        'SELECT * FROM workout_sessions WHERE id = ? AND deleted_at IS NULL',
        [sessionId]
      );
      if (!sessionRes.ok) {
        return err(sessionRes.error);
      }
      const sessionRow = sessionRes.value[0];
      if (!sessionRow) {
        return err(
          createAppError('NOT_FOUND', 'Workout session was not found.', 'WORKOUT_NOT_FOUND')
        );
      }
      const session = mapWorkoutRow(sessionRow);

      const exRes = await this.adapter.query(
        'SELECT * FROM exercise_entries WHERE workout_session_id = ? AND deleted_at IS NULL',
        [sessionId]
      );
      if (!exRes.ok) {
        return err(exRes.error);
      }

      const statements: ParameterizedSql[] = [];
      const syncOperations: PendingSyncOperationSpec[] = [];

      for (const rawEx of exRes.value) {
        const ex = mapExerciseRow(rawEx);
        const exVm = plan.nextEntityVersionMap(ex.versionMap);
        statements.push({
          sql: `UPDATE exercise_entries
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            ex.version + 1,
            JSON.stringify(exVm),
            ex.id
          ]
        });
        syncOperations.push({
          entityType: 'exercise_entries',
          entityId: ex.id,
          opType: 'delete',
          baseVersionMap: ex.versionMap,
          newVersionMap: exVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      const sessionVm = plan.nextEntityVersionMap(session.versionMap);
      statements.push({
        sql: `UPDATE workout_sessions
              SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
              WHERE id = ?`,
        params: [
          plan.timestampUtc,
          plan.timestampUtc,
          plan.deviceId,
          session.version + 1,
          JSON.stringify(sessionVm),
          session.id
        ]
      });
      syncOperations.push({
        entityType: 'workout_sessions',
        entityId: session.id,
        opType: 'delete',
        baseVersionMap: session.versionMap,
        newVersionMap: sessionVm,
        changedFields: { deleted_at: plan.timestampUtc }
      });

      return ok({ statements, syncOperations, result: undefined });
    });
  }

  public async getExerciseHistoryAndPersonalBest(
    exerciseName: string
  ): Promise<Result<ExerciseHistorySummary, AppError>> {
    const normalized = normalizeExerciseName(exerciseName);
    if (!normalized) {
      return err(
        createAppError(
          'VALIDATION_ERROR',
          'Exercise name is required.',
          'EXERCISE_NAME_EMPTY'
        )
      );
    }

    const res = await this.adapter.query(
      `SELECT ee.*, ws.session_date
       FROM exercise_entries ee
       INNER JOIN workout_sessions ws ON ws.id = ee.workout_session_id
       WHERE ee.exercise_name_normalized = ?
         AND ee.deleted_at IS NULL
         AND ws.deleted_at IS NULL
       ORDER BY ws.session_date DESC, ee.created_at DESC`,
      [normalized]
    );
    if (!res.ok) {
      return err(res.error);
    }

    let maxWeightKg: number | null = null;
    let maxSingleSetVolumeKg: number | null = null;

    const entries = res.value.map((row) => {
      const mapped = mapExerciseRow(row);
      const sessionDate = String(row['session_date']);
      if (maxWeightKg === null || mapped.weightKg > maxWeightKg) {
        maxWeightKg = mapped.weightKg;
      }
      const singleSetVolume = mapped.weightKg * mapped.reps;
      if (maxSingleSetVolumeKg === null || singleSetVolume > maxSingleSetVolumeKg) {
        maxSingleSetVolumeKg = singleSetVolume;
      }
      return { ...mapped, sessionDate };
    });

    return ok({
      exerciseNameNormalized: normalized,
      entries,
      maxWeightKg,
      maxSingleSetVolumeKg
    });
  }

  public async getWeeklyWorkoutStructure(): Promise<
    Result<readonly DayWorkoutAllocation[], AppError>
  > {
    const res = await this.adapter.query(
      'SELECT setting_value_json FROM app_settings WHERE setting_key = ? AND deleted_at IS NULL',
      [WEEKLY_STRUCTURE_SETTING_KEY]
    );
    if (!res.ok) {
      return err(res.error);
    }
    const row = res.value[0];
    if (!row) {
      return ok(INITIAL_WEEKLY_WORKOUT_STRUCTURE);
    }
    try {
      const parsed: unknown = JSON.parse(String(row['setting_value_json']));
      const valid = WeeklyWorkoutStructureSchema.safeParse(parsed);
      return ok(valid.success ? valid.data : INITIAL_WEEKLY_WORKOUT_STRUCTURE);
    } catch {
      return ok(INITIAL_WEEKLY_WORKOUT_STRUCTURE);
    }
  }

  public async saveWeeklyWorkoutStructure(
    rawStructure: readonly DayWorkoutAllocation[]
  ): Promise<Result<readonly DayWorkoutAllocation[], AppError>> {
    const valid = validateWithSchema(WeeklyWorkoutStructureSchema, rawStructure);
    if (!valid.ok) {
      return err(valid.error);
    }
    const structure = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const existingRes = await this.adapter.query(
        'SELECT version, version_map FROM app_settings WHERE setting_key = ?',
        [WEEKLY_STRUCTURE_SETTING_KEY]
      );
      if (!existingRes.ok) {
        return err(existingRes.error);
      }
      const existing = existingRes.value[0];
      const baseVm = existing ? parseVersionMapJson(existing['version_map']) : {};
      const nextVm = plan.nextEntityVersionMap(baseVm);
      const nextVersion = existing ? Number(existing['version']) + 1 : 1;
      const valueJson = JSON.stringify(structure);

      const statement: ParameterizedSql = existing
        ? {
            sql: `UPDATE app_settings
                  SET setting_value_json = ?, deleted_at = NULL, updated_at = ?,
                      updated_by_device = ?, version = ?, version_map = ?
                  WHERE setting_key = ?`,
            params: [
              valueJson,
              plan.timestampUtc,
              plan.deviceId,
              nextVersion,
              JSON.stringify(nextVm),
              WEEKLY_STRUCTURE_SETTING_KEY
            ]
          }
        : {
            sql: `INSERT INTO app_settings (
                    id, setting_key, setting_value_json, scope,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, 'synced', ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              WEEKLY_STRUCTURE_SETTING_ID,
              WEEKLY_STRUCTURE_SETTING_KEY,
              valueJson,
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              plan.deviceId,
              JSON.stringify(nextVm)
            ]
          };

      return ok({
        statements: [statement],
        syncOperations: [
          {
            entityType: 'app_settings',
            entityId: WEEKLY_STRUCTURE_SETTING_ID,
            opType: existing ? 'update' : 'create',
            baseVersionMap: baseVm,
            newVersionMap: nextVm,
            changedFields: {
              setting_key: WEEKLY_STRUCTURE_SETTING_KEY,
              setting_value_json: valueJson
            }
          }
        ],
        result: structure
      });
    });
  }

  public async createRunningSession(
    rawInput: RunningSessionInput
  ): Promise<Result<RunningSessionRecord, AppError>> {
    const valid = validateWithSchema(RunningSessionInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const id = createUuidV7();
      const baseVm = {};
      const nextVm = plan.nextEntityVersionMap(baseVm);
      const pace = calculateDerivedPaceSecondsPerKm(input.durationSeconds, input.distanceKm);
      const completedAt = input.completionStatus === 'completed' ? plan.timestampUtc : null;

      const record: RunningSessionRecord = {
        id,
        runDate: input.runDate,
        durationSeconds: input.durationSeconds,
        distanceKm: input.distanceKm,
        paceSecondsPerKm: pace,
        completionStatus: input.completionStatus,
        notes: input.notes,
        completedAt,
        createdAt: plan.timestampUtc,
        updatedAt: plan.timestampUtc,
        createdByDevice: plan.deviceId,
        updatedByDevice: plan.deviceId,
        version: 1,
        versionMap: nextVm,
        deletedAt: null
      };

      return ok({
        statements: [
          {
            sql: `INSERT INTO running_sessions (
                    id, run_date, duration_seconds, distance_km, pace_seconds_per_km,
                    completion_status, notes, completed_at,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              record.id,
              record.runDate,
              record.durationSeconds,
              record.distanceKm,
              record.paceSecondsPerKm,
              record.completionStatus,
              record.notes,
              record.completedAt,
              record.createdAt,
              record.updatedAt,
              record.createdByDevice,
              record.updatedByDevice,
              JSON.stringify(nextVm)
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'running_sessions',
            entityId: record.id,
            opType: 'create',
            baseVersionMap: baseVm,
            newVersionMap: nextVm,
            changedFields: {
              run_date: record.runDate,
              duration_seconds: record.durationSeconds,
              distance_km: record.distanceKm,
              pace_seconds_per_km: record.paceSecondsPerKm,
              completion_status: record.completionStatus,
              notes: record.notes,
              completed_at: record.completedAt
            }
          }
        ],
        result: record
      });
    });
  }

  public async listRunningSessionsPage(options: {
    readonly cursor?: { readonly sortValue: string; readonly id: string } | null;
    readonly limit?: number;
  } = {}): Promise<Result<KeysetPage<RunningSessionRecord>, AppError>> {
    const pageSize = Math.min(100, Math.max(1, options.limit ?? 25));
    const clauses: string[] = ['deleted_at IS NULL'];
    const params: (string | number | null)[] = [];

    if (options.cursor) {
      clauses.push('(run_date < ? OR (run_date = ? AND id < ?))');
      params.push(options.cursor.sortValue, options.cursor.sortValue, options.cursor.id);
    }
    params.push(pageSize + 1);

    const res = await this.adapter.query(
      `SELECT * FROM running_sessions
       WHERE ${clauses.join(' AND ')}
       ORDER BY run_date DESC, id DESC
       LIMIT ?`,
      params
    );
    if (!res.ok) {
      return err(res.error);
    }

    const mapped = res.value.map(mapRunRow);
    const hasMore = mapped.length > pageSize;
    const items = hasMore ? mapped.slice(0, pageSize) : mapped;
    const last = items[items.length - 1];

    return ok({
      items,
      nextCursor: hasMore && last ? { sortValue: last.runDate, id: last.id } : null
    });
  }

  public async updateWorkoutSessionWithExercises(
    sessionId: string,
    rawInput: WorkoutSessionInput
  ): Promise<Result<WorkoutSessionWithExercises, AppError>> {
    const valid = validateWithSchema(WorkoutSessionInputSchema, rawInput);
    if (!valid.ok) return err(valid.error);
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const sessionRes = await this.adapter.query(
        'SELECT * FROM workout_sessions WHERE id = ? AND deleted_at IS NULL',
        [sessionId]
      );
      if (!sessionRes.ok) return err(sessionRes.error);
      const sessionRow = sessionRes.value[0];
      if (!sessionRow) {
        return err(
          createAppError('NOT_FOUND', 'Workout session was not found.', 'WORKOUT_NOT_FOUND')
        );
      }
      const prevSession = mapWorkoutRow(sessionRow);

      const prevExRes = await this.adapter.query(
        'SELECT * FROM exercise_entries WHERE workout_session_id = ? AND deleted_at IS NULL',
        [sessionId]
      );
      if (!prevExRes.ok) return err(prevExRes.error);

      const completedAt =
        input.completionStatus === 'completed'
          ? (prevSession.completedAt ?? plan.timestampUtc)
          : null;
      const nextSessionVm = plan.nextEntityVersionMap(prevSession.versionMap);

      const updatedSession: WorkoutSessionRecord = {
        ...prevSession,
        sessionDate: input.sessionDate,
        workoutType: input.workoutType,
        durationMinutes: input.durationMinutes,
        completionStatus: input.completionStatus,
        bodyWeightKg: input.bodyWeightKg,
        notes: input.notes,
        completedAt,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: prevSession.version + 1,
        versionMap: nextSessionVm
      };

      const statements: ParameterizedSql[] = [
        {
          sql: `UPDATE workout_sessions
                SET session_date = ?, workout_type = ?, duration_minutes = ?, completion_status = ?,
                    body_weight_kg = ?, notes = ?, completed_at = ?,
                    updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            updatedSession.sessionDate,
            updatedSession.workoutType,
            updatedSession.durationMinutes,
            updatedSession.completionStatus,
            updatedSession.bodyWeightKg,
            updatedSession.notes,
            updatedSession.completedAt,
            updatedSession.updatedAt,
            updatedSession.updatedByDevice,
            updatedSession.version,
            JSON.stringify(nextSessionVm),
            updatedSession.id
          ]
        }
      ];

      const syncOperations: PendingSyncOperationSpec[] = [
        {
          entityType: 'workout_sessions',
          entityId: updatedSession.id,
          opType: 'update',
          baseVersionMap: prevSession.versionMap,
          newVersionMap: nextSessionVm,
          changedFields: computeFieldDelta(
            {
              session_date: prevSession.sessionDate,
              workout_type: prevSession.workoutType,
              duration_minutes: prevSession.durationMinutes,
              completion_status: prevSession.completionStatus,
              body_weight_kg: prevSession.bodyWeightKg,
              notes: prevSession.notes,
              completed_at: prevSession.completedAt
            },
            {
              session_date: updatedSession.sessionDate,
              workout_type: updatedSession.workoutType,
              duration_minutes: updatedSession.durationMinutes,
              completion_status: updatedSession.completionStatus,
              body_weight_kg: updatedSession.bodyWeightKg,
              notes: updatedSession.notes,
              completed_at: updatedSession.completedAt
            }
          )
        }
      ];

      // Soft-delete previous exercise entries and replace atomically with updated entries
      for (const rawEx of prevExRes.value) {
        const prevEx = mapExerciseRow(rawEx);
        const exVm = plan.nextEntityVersionMap(prevEx.versionMap);
        statements.push({
          sql: `UPDATE exercise_entries
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            prevEx.version + 1,
            JSON.stringify(exVm),
            prevEx.id
          ]
        });
        syncOperations.push({
          entityType: 'exercise_entries',
          entityId: prevEx.id,
          opType: 'delete',
          baseVersionMap: prevEx.versionMap,
          newVersionMap: exVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      const newExercises: ExerciseEntryRecord[] = [];
      for (let idx = 0; idx < input.exercises.length; idx += 1) {
        const ex = input.exercises[idx]!;
        const exId = createUuidV7();
        const exVm = plan.nextEntityVersionMap({});
        const normalized = normalizeExerciseName(ex.exerciseName);

        const exRecord: ExerciseEntryRecord = {
          id: exId,
          workoutSessionId: updatedSession.id,
          exerciseName: ex.exerciseName,
          exerciseNameNormalized: normalized,
          sortOrder: idx,
          sets: ex.sets,
          reps: ex.reps,
          weightKg: ex.weightKg,
          rpe: ex.rpe,
          notes: ex.notes,
          createdAt: plan.timestampUtc,
          updatedAt: plan.timestampUtc,
          createdByDevice: plan.deviceId,
          updatedByDevice: plan.deviceId,
          version: 1,
          versionMap: exVm,
          deletedAt: null
        };
        newExercises.push(exRecord);

        statements.push({
          sql: `INSERT INTO exercise_entries (
                  id, workout_session_id, exercise_name, exercise_name_normalized,
                  sort_order, sets, reps, weight_kg, rpe, notes,
                  created_at, updated_at, created_by_device, updated_by_device,
                  version, version_map, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
          params: [
            exRecord.id,
            exRecord.workoutSessionId,
            exRecord.exerciseName,
            exRecord.exerciseNameNormalized,
            exRecord.sortOrder,
            exRecord.sets,
            exRecord.reps,
            exRecord.weightKg,
            exRecord.rpe,
            exRecord.notes,
            exRecord.createdAt,
            exRecord.updatedAt,
            exRecord.createdByDevice,
            exRecord.updatedByDevice,
            JSON.stringify(exVm)
          ]
        });

        syncOperations.push({
          entityType: 'exercise_entries',
          entityId: exRecord.id,
          opType: 'create',
          baseVersionMap: {},
          newVersionMap: exVm,
          changedFields: {
            workout_session_id: exRecord.workoutSessionId,
            exercise_name: exRecord.exerciseName,
            exercise_name_normalized: exRecord.exerciseNameNormalized,
            sort_order: exRecord.sortOrder,
            sets: exRecord.sets,
            reps: exRecord.reps,
            weight_kg: exRecord.weightKg,
            rpe: exRecord.rpe,
            notes: exRecord.notes
          }
        });
      }

      return ok({
        statements,
        syncOperations,
        result: {
          session: updatedSession,
          exercises: newExercises
        }
      });
    });
  }

  public async listWorkoutSessionsPage(options: {
    readonly searchQuery?: string;
    readonly cursor?: { readonly sortValue: string; readonly id: string } | null;
    readonly limit?: number;
  } = {}): Promise<Result<KeysetPage<WorkoutSessionWithExercises>, AppError>> {
    const pageSize = Math.min(100, Math.max(1, options.limit ?? 20));
    const clauses: string[] = ['deleted_at IS NULL'];
    const params: (string | number | null)[] = [];

    if (options.searchQuery && options.searchQuery.trim().length > 0) {
      const pattern = `%${options.searchQuery.trim()}%`;
      clauses.push(
        `(workout_type LIKE ? OR notes LIKE ? OR id IN (
            SELECT workout_session_id FROM exercise_entries
            WHERE deleted_at IS NULL AND exercise_name LIKE ?
          ))`
      );
      params.push(pattern, pattern, pattern);
    }
    if (options.cursor) {
      clauses.push('(session_date < ? OR (session_date = ? AND id < ?))');
      params.push(options.cursor.sortValue, options.cursor.sortValue, options.cursor.id);
    }
    params.push(pageSize + 1);

    const res = await this.adapter.query(
      `SELECT * FROM workout_sessions
       WHERE ${clauses.join(' AND ')}
       ORDER BY session_date DESC, id DESC
       LIMIT ?`,
      params
    );
    if (!res.ok) return err(res.error);

    const mappedSessions = res.value.map(mapWorkoutRow);
    const hasMore = mappedSessions.length > pageSize;
    const pageSessions = hasMore ? mappedSessions.slice(0, pageSize) : mappedSessions;
    const last = pageSessions[pageSessions.length - 1];

    if (pageSessions.length === 0) {
      return ok({ items: [], nextCursor: null });
    }

    const placeholders = pageSessions.map(() => '?').join(', ');
    const exRes = await this.adapter.query(
      `SELECT * FROM exercise_entries
       WHERE deleted_at IS NULL AND workout_session_id IN (${placeholders})
       ORDER BY sort_order ASC, created_at ASC`,
      pageSessions.map((s) => s.id)
    );
    if (!exRes.ok) return err(exRes.error);

    const exercisesBySession = new Map<string, ExerciseEntryRecord[]>();
    for (const rawEx of exRes.value) {
      const ex = mapExerciseRow(rawEx);
      const list = exercisesBySession.get(ex.workoutSessionId) ?? [];
      list.push(ex);
      exercisesBySession.set(ex.workoutSessionId, list);
    }

    const items: WorkoutSessionWithExercises[] = pageSessions.map((session) => ({
      session,
      exercises: exercisesBySession.get(session.id) ?? []
    }));

    return ok({
      items,
      nextCursor: hasMore && last ? { sortValue: last.sessionDate, id: last.id } : null
    });
  }

  public async listDistinctExercises(): Promise<
    Result<
      readonly {
        readonly exerciseName: string;
        readonly exerciseNameNormalized: string;
        readonly entryCount: number;
        readonly maxWeightKg: number;
      }[],
      AppError
    >
  > {
    const res = await this.adapter.query(
      `SELECT
         MAX(ee.exercise_name) AS display_name,
         ee.exercise_name_normalized,
         COUNT(*) AS entry_count,
         MAX(ee.weight_kg) AS max_weight_kg
       FROM exercise_entries ee
       INNER JOIN workout_sessions ws ON ws.id = ee.workout_session_id
       WHERE ee.deleted_at IS NULL AND ws.deleted_at IS NULL
       GROUP BY ee.exercise_name_normalized
       ORDER BY display_name ASC`
    );
    if (!res.ok) return err(res.error);

    return ok(
      res.value.map((row) => ({
        exerciseName: String(row['display_name']),
        exerciseNameNormalized: String(row['exercise_name_normalized']),
        entryCount: Number(row['entry_count']),
        maxWeightKg: Number(row['max_weight_kg'] ?? 0)
      }))
    );
  }

  public async updateRunningSession(
    id: string,
    rawInput: RunningSessionInput
  ): Promise<Result<RunningSessionRecord, AppError>> {
    const valid = validateWithSchema(RunningSessionInputSchema, rawInput);
    if (!valid.ok) return err(valid.error);
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM running_sessions WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return err(
          createAppError('NOT_FOUND', 'Running session was not found.', 'RUN_NOT_FOUND')
        );
      }
      const prev = mapRunRow(row);
      const pace = calculateDerivedPaceSecondsPerKm(input.durationSeconds, input.distanceKm);
      const completedAt =
        input.completionStatus === 'completed' ? (prev.completedAt ?? plan.timestampUtc) : null;

      const delta = computeFieldDelta(
        {
          run_date: prev.runDate,
          duration_seconds: prev.durationSeconds,
          distance_km: prev.distanceKm,
          pace_seconds_per_km: prev.paceSecondsPerKm,
          completion_status: prev.completionStatus,
          notes: prev.notes,
          completed_at: prev.completedAt
        },
        {
          run_date: input.runDate,
          duration_seconds: input.durationSeconds,
          distance_km: input.distanceKm,
          pace_seconds_per_km: pace,
          completion_status: input.completionStatus,
          notes: input.notes,
          completed_at: completedAt
        }
      );

      if (Object.keys(delta).length === 0) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      const updated: RunningSessionRecord = {
        ...prev,
        runDate: input.runDate,
        durationSeconds: input.durationSeconds,
        distanceKm: input.distanceKm,
        paceSecondsPerKm: pace,
        completionStatus: input.completionStatus,
        notes: input.notes,
        completedAt,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: prev.version + 1,
        versionMap: nextVm
      };

      return ok({
        statements: [
          {
            sql: `UPDATE running_sessions
                  SET run_date = ?, duration_seconds = ?, distance_km = ?, pace_seconds_per_km = ?,
                      completion_status = ?, notes = ?, completed_at = ?,
                      updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.runDate,
              updated.durationSeconds,
              updated.distanceKm,
              updated.paceSecondsPerKm,
              updated.completionStatus,
              updated.notes,
              updated.completedAt,
              updated.updatedAt,
              updated.updatedByDevice,
              updated.version,
              JSON.stringify(nextVm),
              updated.id
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'running_sessions',
            entityId: updated.id,
            opType: 'update',
            baseVersionMap: prev.versionMap,
            newVersionMap: nextVm,
            changedFields: delta
          }
        ],
        result: updated
      });
    });
  }

  public async softDeleteRunningSession(id: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM running_sessions WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return err(
          createAppError('NOT_FOUND', 'Running session was not found.', 'RUN_NOT_FOUND')
        );
      }
      const prev = mapRunRow(row);
      const nextVm = plan.nextEntityVersionMap(prev.versionMap);

      return ok({
        statements: [
          {
            sql: `UPDATE running_sessions
                  SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              prev.version + 1,
              JSON.stringify(nextVm),
              id
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'running_sessions',
            entityId: id,
            opType: 'delete',
            baseVersionMap: prev.versionMap,
            newVersionMap: nextVm,
            changedFields: { deleted_at: plan.timestampUtc }
          }
        ],
        result: undefined
      });
    });
  }
}
