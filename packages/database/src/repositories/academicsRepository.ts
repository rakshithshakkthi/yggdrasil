import {
  createAppError,
  createUuidV7,
  err,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import {
  AcademicTaskInputSchema,
  SemesterInputSchema,
  SubjectInputSchema,
  type AcademicTaskInput,
  type AcademicTaskRecord,
  type AcademicTaskType,
  type SemesterInput,
  type SemesterRecord,
  type SubjectInput,
  type SubjectRecord,
  type TaskPriority,
  type WorkItemStatus
} from '@yggdrasil/validation';
import type { TransactionManager } from '../transactionManager.js';
import type {
  DatabaseAdapter,
  ParameterizedSql,
  PendingSyncOperationSpec
} from '../types.js';
import { computeFieldDelta, parseVersionMapJson, validateWithSchema } from './helpers.js';

function mapSemesterRow(row: Record<string, unknown>): SemesterRecord {
  return {
    id: String(row['id']),
    name: String(row['name']),
    startDate: row['start_date'] === null ? null : String(row['start_date']),
    endDate: row['end_date'] === null ? null : String(row['end_date']),
    isActive: Number(row['is_active']) === 1,
    isArchived: Number(row['is_archived']) === 1,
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

function mapSubjectRow(row: Record<string, unknown>): SubjectRecord {
  return {
    id: String(row['id']),
    semesterId: String(row['semester_id']),
    name: String(row['name']),
    courseCode: String(row['course_code'] ?? ''),
    credits: Number(row['credits'] ?? 0),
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

function mapAcademicTaskRow(row: Record<string, unknown>): AcademicTaskRecord {
  return {
    id: String(row['id']),
    subjectId: String(row['subject_id']),
    name: String(row['name']),
    taskType: String(row['task_type']) as AcademicTaskType,
    status: String(row['status']) as WorkItemStatus,
    priority: String(row['priority']) as TaskPriority,
    deadlineDate: row['deadline_date'] === null ? null : String(row['deadline_date']),
    completedAt: row['completed_at'] === null ? null : String(row['completed_at']),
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

export interface ListAcademicTasksFilter {
  readonly semesterId?: string;
  readonly subjectId?: string;
  readonly status?: WorkItemStatus;
  readonly taskType?: AcademicTaskType;
  readonly searchQuery?: string;
}

export class AcademicsRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  public async createSemester(rawInput: SemesterInput): Promise<Result<SemesterRecord, AppError>> {
    const valid = validateWithSchema(SemesterInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const id = createUuidV7();
      const baseVersionMap = {};
      const newVersionMap = plan.nextEntityVersionMap(baseVersionMap);

      const record: SemesterRecord = {
        id,
        name: input.name,
        startDate: input.startDate,
        endDate: input.endDate,
        isActive: input.isActive,
        isArchived: input.isArchived,
        notes: input.notes,
        createdAt: plan.timestampUtc,
        updatedAt: plan.timestampUtc,
        createdByDevice: plan.deviceId,
        updatedByDevice: plan.deviceId,
        version: 1,
        versionMap: newVersionMap,
        deletedAt: null
      };

      const statement: ParameterizedSql = {
        sql: `INSERT INTO semesters (
                id, name, start_date, end_date, is_active, is_archived, notes,
                created_at, updated_at, created_by_device, updated_by_device,
                version, version_map, deleted_at
              ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
        params: [
          record.id,
          record.name,
          record.startDate,
          record.endDate,
          record.isActive ? 1 : 0,
          record.isArchived ? 1 : 0,
          record.notes,
          record.createdAt,
          record.updatedAt,
          record.createdByDevice,
          record.updatedByDevice,
          JSON.stringify(newVersionMap)
        ]
      };

      const syncOp: PendingSyncOperationSpec = {
        entityType: 'semesters',
        entityId: record.id,
        opType: 'create',
        baseVersionMap,
        newVersionMap,
        changedFields: {
          name: record.name,
          start_date: record.startDate,
          end_date: record.endDate,
          is_active: record.isActive ? 1 : 0,
          is_archived: record.isArchived ? 1 : 0,
          notes: record.notes
        }
      };

      return ok({
        statements: [statement],
        syncOperations: [syncOp],
        result: record
      });
    });
  }

  public async updateSemester(
    id: string,
    rawInput: SemesterInput
  ): Promise<Result<SemesterRecord, AppError>> {
    const valid = validateWithSchema(SemesterInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const existingRes = await this.adapter.query(
        'SELECT * FROM semesters WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!existingRes.ok) {
        return err(existingRes.error);
      }
      const existingRow = existingRes.value[0];
      if (!existingRow) {
        return err(
          createAppError('NOT_FOUND', 'Semester record was not found.', 'SEMESTER_NOT_FOUND')
        );
      }

      const prev = mapSemesterRow(existingRow);
      const nextVersion = prev.version + 1;
      const newVersionMap = plan.nextEntityVersionMap(prev.versionMap);

      const delta = computeFieldDelta(
        {
          name: prev.name,
          start_date: prev.startDate,
          end_date: prev.endDate,
          is_active: prev.isActive ? 1 : 0,
          is_archived: prev.isArchived ? 1 : 0,
          notes: prev.notes
        },
        {
          name: input.name,
          start_date: input.startDate,
          end_date: input.endDate,
          is_active: input.isActive ? 1 : 0,
          is_archived: input.isArchived ? 1 : 0,
          notes: input.notes
        }
      );

      if (Object.keys(delta).length === 0) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const updated: SemesterRecord = {
        ...prev,
        name: input.name,
        startDate: input.startDate,
        endDate: input.endDate,
        isActive: input.isActive,
        isArchived: input.isArchived,
        notes: input.notes,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: nextVersion,
        versionMap: newVersionMap
      };

      return ok({
        statements: [
          {
            sql: `UPDATE semesters
                  SET name = ?, start_date = ?, end_date = ?, is_active = ?, is_archived = ?,
                      notes = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.name,
              updated.startDate,
              updated.endDate,
              updated.isActive ? 1 : 0,
              updated.isArchived ? 1 : 0,
              updated.notes,
              updated.updatedAt,
              updated.updatedByDevice,
              updated.version,
              JSON.stringify(newVersionMap),
              updated.id
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'semesters',
            entityId: updated.id,
            opType: 'update',
            baseVersionMap: prev.versionMap,
            newVersionMap,
            changedFields: delta
          }
        ],
        result: updated
      });
    });
  }

  public async softDeleteSemester(id: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const semRes = await this.adapter.query(
        'SELECT * FROM semesters WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!semRes.ok) {
        return err(semRes.error);
      }
      const semRow = semRes.value[0];
      if (!semRow) {
        return err(
          createAppError('NOT_FOUND', 'Semester record was not found.', 'SEMESTER_NOT_FOUND')
        );
      }
      const sem = mapSemesterRow(semRow);

      const subjRes = await this.adapter.query(
        'SELECT * FROM subjects WHERE semester_id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!subjRes.ok) {
        return err(subjRes.error);
      }
      const subjects = subjRes.value.map(mapSubjectRow);

      const statements: ParameterizedSql[] = [];
      const syncOperations: PendingSyncOperationSpec[] = [];

      // Cascade soft-deletes to child academic_tasks and subjects first
      for (const subj of subjects) {
        const tasksRes = await this.adapter.query(
          'SELECT * FROM academic_tasks WHERE subject_id = ? AND deleted_at IS NULL',
          [subj.id]
        );
        if (!tasksRes.ok) {
          return err(tasksRes.error);
        }
        for (const rawTask of tasksRes.value) {
          const task = mapAcademicTaskRow(rawTask);
          const taskVm = plan.nextEntityVersionMap(task.versionMap);
          statements.push({
            sql: `UPDATE academic_tasks
                  SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              task.version + 1,
              JSON.stringify(taskVm),
              task.id
            ]
          });
          syncOperations.push({
            entityType: 'academic_tasks',
            entityId: task.id,
            opType: 'delete',
            baseVersionMap: task.versionMap,
            newVersionMap: taskVm,
            changedFields: { deleted_at: plan.timestampUtc }
          });
        }

        const subjVm = plan.nextEntityVersionMap(subj.versionMap);
        statements.push({
          sql: `UPDATE subjects
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            subj.version + 1,
            JSON.stringify(subjVm),
            subj.id
          ]
        });
        syncOperations.push({
          entityType: 'subjects',
          entityId: subj.id,
          opType: 'delete',
          baseVersionMap: subj.versionMap,
          newVersionMap: subjVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      const semVm = plan.nextEntityVersionMap(sem.versionMap);
      statements.push({
        sql: `UPDATE semesters
              SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
              WHERE id = ?`,
        params: [
          plan.timestampUtc,
          plan.timestampUtc,
          plan.deviceId,
          sem.version + 1,
          JSON.stringify(semVm),
          sem.id
        ]
      });
      syncOperations.push({
        entityType: 'semesters',
        entityId: sem.id,
        opType: 'delete',
        baseVersionMap: sem.versionMap,
        newVersionMap: semVm,
        changedFields: { deleted_at: plan.timestampUtc }
      });

      return ok({ statements, syncOperations, result: undefined });
    });
  }

  public async listSemesters(options?: {
    readonly includeArchived?: boolean;
  }): Promise<Result<readonly SemesterRecord[], AppError>> {
    const includeArchived = options?.includeArchived ?? true;
    const sql = includeArchived
      ? `SELECT * FROM semesters WHERE deleted_at IS NULL ORDER BY is_archived ASC, is_active DESC, created_at DESC`
      : `SELECT * FROM semesters WHERE deleted_at IS NULL AND is_archived = 0 ORDER BY is_active DESC, created_at DESC`;
    const res = await this.adapter.query(sql);
    if (!res.ok) {
      return err(res.error);
    }
    return ok(res.value.map(mapSemesterRow));
  }

  public async createSubject(rawInput: SubjectInput): Promise<Result<SubjectRecord, AppError>> {
    const valid = validateWithSchema(SubjectInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const parentCheck = await this.adapter.query(
        'SELECT id FROM semesters WHERE id = ? AND deleted_at IS NULL',
        [input.semesterId]
      );
      if (!parentCheck.ok) {
        return err(parentCheck.error);
      }
      if (!parentCheck.value[0]) {
        return err(
          createAppError(
            'VALIDATION_ERROR',
            'Cannot create subject under a non-existent or deleted semester.',
            'SUBJECT_PARENT_SEMESTER_MISSING'
          )
        );
      }

      const id = createUuidV7();
      const baseVersionMap = {};
      const newVersionMap = plan.nextEntityVersionMap(baseVersionMap);

      const record: SubjectRecord = {
        id,
        semesterId: input.semesterId,
        name: input.name,
        courseCode: input.courseCode,
        credits: input.credits,
        notes: input.notes,
        createdAt: plan.timestampUtc,
        updatedAt: plan.timestampUtc,
        createdByDevice: plan.deviceId,
        updatedByDevice: plan.deviceId,
        version: 1,
        versionMap: newVersionMap,
        deletedAt: null
      };

      return ok({
        statements: [
          {
            sql: `INSERT INTO subjects (
                    id, semester_id, name, course_code, credits, notes,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              record.id,
              record.semesterId,
              record.name,
              record.courseCode,
              record.credits,
              record.notes,
              record.createdAt,
              record.updatedAt,
              record.createdByDevice,
              record.updatedByDevice,
              JSON.stringify(newVersionMap)
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'subjects',
            entityId: record.id,
            opType: 'create',
            baseVersionMap,
            newVersionMap,
            changedFields: {
              semester_id: record.semesterId,
              name: record.name,
              course_code: record.courseCode,
              credits: record.credits,
              notes: record.notes
            }
          }
        ],
        result: record
      });
    });
  }

  public async listSubjects(semesterId?: string): Promise<Result<readonly SubjectRecord[], AppError>> {
    const res = semesterId
      ? await this.adapter.query(
          'SELECT * FROM subjects WHERE deleted_at IS NULL AND semester_id = ? ORDER BY name ASC',
          [semesterId]
        )
      : await this.adapter.query(
          'SELECT * FROM subjects WHERE deleted_at IS NULL ORDER BY name ASC'
        );
    if (!res.ok) {
      return err(res.error);
    }
    return ok(res.value.map(mapSubjectRow));
  }

  public async updateSubject(
    id: string,
    rawInput: SubjectInput
  ): Promise<Result<SubjectRecord, AppError>> {
    const valid = validateWithSchema(SubjectInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const [existingRes, semRes] = await Promise.all([
        this.adapter.query('SELECT * FROM subjects WHERE id = ? AND deleted_at IS NULL', [id]),
        this.adapter.query('SELECT id FROM semesters WHERE id = ? AND deleted_at IS NULL', [
          input.semesterId
        ])
      ]);
      if (!existingRes.ok) return err(existingRes.error);
      if (!semRes.ok) return err(semRes.error);

      const existingRow = existingRes.value[0];
      if (!existingRow) {
        return err(createAppError('NOT_FOUND', 'Subject was not found.', 'SUBJECT_NOT_FOUND'));
      }
      if (!semRes.value[0]) {
        return err(
          createAppError(
            'VALIDATION_ERROR',
            'Target semester does not exist.',
            'SUBJECT_SEMESTER_MISSING'
          )
        );
      }

      const prev = mapSubjectRow(existingRow);
      const delta = computeFieldDelta(
        {
          semester_id: prev.semesterId,
          name: prev.name,
          course_code: prev.courseCode,
          credits: prev.credits,
          notes: prev.notes
        },
        {
          semester_id: input.semesterId,
          name: input.name,
          course_code: input.courseCode,
          credits: input.credits,
          notes: input.notes
        }
      );

      if (Object.keys(delta).length === 0) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      const updated: SubjectRecord = {
        ...prev,
        ...input,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: prev.version + 1,
        versionMap: nextVm
      };

      return ok({
        statements: [
          {
            sql: `UPDATE subjects
                  SET semester_id = ?, name = ?, course_code = ?, credits = ?, notes = ?,
                      updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.semesterId,
              updated.name,
              updated.courseCode,
              updated.credits,
              updated.notes,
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
            entityType: 'subjects',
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

  public async softDeleteSubject(id: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const subjRes = await this.adapter.query(
        'SELECT * FROM subjects WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!subjRes.ok) return err(subjRes.error);
      const subjRow = subjRes.value[0];
      if (!subjRow) {
        return err(createAppError('NOT_FOUND', 'Subject was not found.', 'SUBJECT_NOT_FOUND'));
      }
      const subj = mapSubjectRow(subjRow);

      const tasksRes = await this.adapter.query(
        'SELECT * FROM academic_tasks WHERE subject_id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!tasksRes.ok) return err(tasksRes.error);

      const statements: ParameterizedSql[] = [];
      const syncOperations: PendingSyncOperationSpec[] = [];

      for (const rawTask of tasksRes.value) {
        const task = mapAcademicTaskRow(rawTask);
        const taskVm = plan.nextEntityVersionMap(task.versionMap);
        statements.push({
          sql: `UPDATE academic_tasks
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            task.version + 1,
            JSON.stringify(taskVm),
            task.id
          ]
        });
        syncOperations.push({
          entityType: 'academic_tasks',
          entityId: task.id,
          opType: 'delete',
          baseVersionMap: task.versionMap,
          newVersionMap: taskVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      const subjVm = plan.nextEntityVersionMap(subj.versionMap);
      statements.push({
        sql: `UPDATE subjects
              SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
              WHERE id = ?`,
        params: [
          plan.timestampUtc,
          plan.timestampUtc,
          plan.deviceId,
          subj.version + 1,
          JSON.stringify(subjVm),
          subj.id
        ]
      });
      syncOperations.push({
        entityType: 'subjects',
        entityId: subj.id,
        opType: 'delete',
        baseVersionMap: subj.versionMap,
        newVersionMap: subjVm,
        changedFields: { deleted_at: plan.timestampUtc }
      });

      return ok({ statements, syncOperations, result: undefined });
    });
  }

  public async createAcademicTask(
    rawInput: AcademicTaskInput
  ): Promise<Result<AcademicTaskRecord, AppError>> {
    const valid = validateWithSchema(AcademicTaskInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const parentCheck = await this.adapter.query(
        'SELECT id FROM subjects WHERE id = ? AND deleted_at IS NULL',
        [input.subjectId]
      );
      if (!parentCheck.ok) {
        return err(parentCheck.error);
      }
      if (!parentCheck.value[0]) {
        return err(
          createAppError(
            'VALIDATION_ERROR',
            'Cannot create academic task for a non-existent or deleted subject.',
            'ACADEMIC_TASK_SUBJECT_MISSING'
          )
        );
      }

      const id = createUuidV7();
      const baseVersionMap = {};
      const newVersionMap = plan.nextEntityVersionMap(baseVersionMap);
      const completedAt = input.status === 'completed' ? plan.timestampUtc : null;

      const record: AcademicTaskRecord = {
        id,
        subjectId: input.subjectId,
        name: input.name,
        taskType: input.taskType,
        status: input.status,
        priority: input.priority,
        deadlineDate: input.deadlineDate,
        completedAt,
        notes: input.notes,
        createdAt: plan.timestampUtc,
        updatedAt: plan.timestampUtc,
        createdByDevice: plan.deviceId,
        updatedByDevice: plan.deviceId,
        version: 1,
        versionMap: newVersionMap,
        deletedAt: null
      };

      return ok({
        statements: [
          {
            sql: `INSERT INTO academic_tasks (
                    id, subject_id, name, task_type, status, priority,
                    deadline_date, completed_at, notes,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              record.id,
              record.subjectId,
              record.name,
              record.taskType,
              record.status,
              record.priority,
              record.deadlineDate,
              record.completedAt,
              record.notes,
              record.createdAt,
              record.updatedAt,
              record.createdByDevice,
              record.updatedByDevice,
              JSON.stringify(newVersionMap)
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'academic_tasks',
            entityId: record.id,
            opType: 'create',
            baseVersionMap,
            newVersionMap,
            changedFields: {
              subject_id: record.subjectId,
              name: record.name,
              task_type: record.taskType,
              status: record.status,
              priority: record.priority,
              deadline_date: record.deadlineDate,
              completed_at: record.completedAt,
              notes: record.notes
            }
          }
        ],
        result: record
      });
    });
  }

  public async updateAcademicTaskStatus(
    id: string,
    status: WorkItemStatus
  ): Promise<Result<AcademicTaskRecord, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM academic_tasks WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) {
        return err(res.error);
      }
      const row = res.value[0];
      if (!row) {
        return err(
          createAppError('NOT_FOUND', 'Academic task was not found.', 'ACADEMIC_TASK_NOT_FOUND')
        );
      }
      const prev = mapAcademicTaskRow(row);
      const completedAt =
        status === 'completed' ? (prev.completedAt ?? plan.timestampUtc) : null;

      if (prev.status === status && prev.completedAt === completedAt) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const newVersionMap = plan.nextEntityVersionMap(prev.versionMap);
      const updated: AcademicTaskRecord = {
        ...prev,
        status,
        completedAt,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: prev.version + 1,
        versionMap: newVersionMap
      };

      return ok({
        statements: [
          {
            sql: `UPDATE academic_tasks
                  SET status = ?, completed_at = ?, updated_at = ?, updated_by_device = ?,
                      version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.status,
              updated.completedAt,
              updated.updatedAt,
              updated.updatedByDevice,
              updated.version,
              JSON.stringify(newVersionMap),
              updated.id
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'academic_tasks',
            entityId: updated.id,
            opType: 'update',
            baseVersionMap: prev.versionMap,
            newVersionMap,
            changedFields: computeFieldDelta(
              { status: prev.status, completed_at: prev.completedAt },
              { status: updated.status, completed_at: updated.completedAt }
            )
          }
        ],
        result: updated
      });
    });
  }

  public async updateAcademicTask(
    id: string,
    rawInput: AcademicTaskInput
  ): Promise<Result<AcademicTaskRecord, AppError>> {
    const valid = validateWithSchema(AcademicTaskInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const [existingRes, subjRes] = await Promise.all([
        this.adapter.query('SELECT * FROM academic_tasks WHERE id = ? AND deleted_at IS NULL', [
          id
        ]),
        this.adapter.query('SELECT id FROM subjects WHERE id = ? AND deleted_at IS NULL', [
          input.subjectId
        ])
      ]);
      if (!existingRes.ok) return err(existingRes.error);
      if (!subjRes.ok) return err(subjRes.error);

      const existingRow = existingRes.value[0];
      if (!existingRow) {
        return err(
          createAppError('NOT_FOUND', 'Academic task was not found.', 'ACADEMIC_TASK_NOT_FOUND')
        );
      }
      if (!subjRes.value[0]) {
        return err(
          createAppError(
            'VALIDATION_ERROR',
            'Target subject does not exist.',
            'ACADEMIC_TASK_SUBJECT_MISSING'
          )
        );
      }

      const prev = mapAcademicTaskRow(existingRow);
      const completedAt =
        input.status === 'completed' ? (prev.completedAt ?? plan.timestampUtc) : null;

      const delta = computeFieldDelta(
        {
          subject_id: prev.subjectId,
          name: prev.name,
          task_type: prev.taskType,
          status: prev.status,
          priority: prev.priority,
          deadline_date: prev.deadlineDate,
          completed_at: prev.completedAt,
          notes: prev.notes
        },
        {
          subject_id: input.subjectId,
          name: input.name,
          task_type: input.taskType,
          status: input.status,
          priority: input.priority,
          deadline_date: input.deadlineDate,
          completed_at: completedAt,
          notes: input.notes
        }
      );

      if (Object.keys(delta).length === 0) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      const updated: AcademicTaskRecord = {
        ...prev,
        ...input,
        completedAt,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: prev.version + 1,
        versionMap: nextVm
      };

      return ok({
        statements: [
          {
            sql: `UPDATE academic_tasks
                  SET subject_id = ?, name = ?, task_type = ?, status = ?, priority = ?,
                      deadline_date = ?, completed_at = ?, notes = ?,
                      updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.subjectId,
              updated.name,
              updated.taskType,
              updated.status,
              updated.priority,
              updated.deadlineDate,
              updated.completedAt,
              updated.notes,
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
            entityType: 'academic_tasks',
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

  public async softDeleteAcademicTask(id: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM academic_tasks WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return err(
          createAppError('NOT_FOUND', 'Academic task was not found.', 'ACADEMIC_TASK_NOT_FOUND')
        );
      }
      const prev = mapAcademicTaskRow(row);
      const nextVm = plan.nextEntityVersionMap(prev.versionMap);

      return ok({
        statements: [
          {
            sql: `UPDATE academic_tasks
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
            entityType: 'academic_tasks',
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

  public async listAcademicTasks(
    filter: ListAcademicTasksFilter = {}
  ): Promise<Result<readonly AcademicTaskRecord[], AppError>> {
    const clauses: string[] = ['at.deleted_at IS NULL'];
    const params: (string | number | null)[] = [];

    if (filter.semesterId) {
      clauses.push('s.semester_id = ? AND s.deleted_at IS NULL');
      params.push(filter.semesterId);
    }
    if (filter.subjectId) {
      clauses.push('at.subject_id = ?');
      params.push(filter.subjectId);
    }
    if (filter.status) {
      clauses.push('at.status = ?');
      params.push(filter.status);
    }
    if (filter.taskType) {
      clauses.push('at.task_type = ?');
      params.push(filter.taskType);
    }
    if (filter.searchQuery && filter.searchQuery.trim().length > 0) {
      const pattern = `%${filter.searchQuery.trim()}%`;
      clauses.push('(at.name LIKE ? OR at.notes LIKE ?)');
      params.push(pattern, pattern);
    }

    const sql = `
      SELECT at.*
      FROM academic_tasks at
      INNER JOIN subjects s ON s.id = at.subject_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY
        CASE WHEN at.deadline_date IS NULL THEN 1 ELSE 0 END ASC,
        at.deadline_date ASC,
        at.created_at DESC
    `;
    const res = await this.adapter.query(sql, params);
    if (!res.ok) {
      return err(res.error);
    }
    return ok(res.value.map(mapAcademicTaskRow));
  }
}
