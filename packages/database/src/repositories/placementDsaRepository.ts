import {
  createAppError,
  createUuidV7,
  err,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import {
  CodingProblemInputSchema,
  CodingSessionInputSchema,
  SessionProblemLinkInputSchema,
  type CodingProblemInput,
  type CodingProblemRecord,
  type CodingSessionCategory,
  type CodingSessionInput,
  type CodingSessionRecord,
  type ProblemAttemptStatus,
  type ProblemDifficulty,
  type SessionProblemLinkInput,
  type SessionProblemLinkRecord,
  type SessionProblemOutcome
} from '@yggdrasil/validation';
import type { TransactionManager } from '../transactionManager.js';
import type {
  DatabaseAdapter,
  KeysetPage,
  ParameterizedSql,
  PendingSyncOperationSpec
} from '../types.js';
import { computeFieldDelta, parseVersionMapJson, validateWithSchema } from './helpers.js';

function mapSessionRow(row: Record<string, unknown>): CodingSessionRecord {
  return {
    id: String(row['id']),
    name: String(row['name']),
    sessionDate: String(row['session_date']),
    category: String(row['category']) as CodingSessionCategory,
    durationMinutes: Number(row['duration_minutes']),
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

function mapProblemRow(row: Record<string, unknown>): CodingProblemRecord {
  return {
    id: String(row['id']),
    name: String(row['name']),
    url: String(row['url'] ?? ''),
    platform: String(row['platform'] ?? ''),
    topic: String(row['topic'] ?? ''),
    difficulty: String(row['difficulty']) as ProblemDifficulty,
    attemptStatus: String(row['attempt_status']) as ProblemAttemptStatus,
    attemptedDate: row['attempted_date'] === null ? null : String(row['attempted_date']),
    solvedDate: row['solved_date'] === null ? null : String(row['solved_date']),
    timeTakenMinutes:
      row['time_taken_minutes'] === null ? null : Number(row['time_taken_minutes']),
    attemptsCount: Number(row['attempts_count'] ?? 0),
    approach: String(row['approach'] ?? ''),
    timeComplexity: String(row['time_complexity'] ?? ''),
    spaceComplexity: String(row['space_complexity'] ?? ''),
    nextRevisionDate:
      row['next_revision_date'] === null ? null : String(row['next_revision_date']),
    confidenceLevel: row['confidence_level'] === null ? null : Number(row['confidence_level']),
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

function mapLinkRow(row: Record<string, unknown>): SessionProblemLinkRecord {
  return {
    id: String(row['id']),
    sessionId: String(row['session_id']),
    problemId: String(row['problem_id']),
    sessionOutcome:
      row['session_outcome'] === null ? null : (String(row['session_outcome']) as SessionProblemOutcome),
    durationMinutes:
      row['duration_minutes'] === null ? null : Number(row['duration_minutes']),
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

export class PlacementDsaRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  public async createCodingSession(
    rawInput: CodingSessionInput
  ): Promise<Result<CodingSessionRecord, AppError>> {
    const valid = validateWithSchema(CodingSessionInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const id = createUuidV7();
      const baseVersionMap = {};
      const newVersionMap = plan.nextEntityVersionMap(baseVersionMap);

      const record: CodingSessionRecord = {
        id,
        name: input.name,
        sessionDate: input.sessionDate,
        category: input.category,
        durationMinutes: input.durationMinutes,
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
            sql: `INSERT INTO coding_sessions (
                    id, name, session_date, category, duration_minutes, notes,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              record.id,
              record.name,
              record.sessionDate,
              record.category,
              record.durationMinutes,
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
            entityType: 'coding_sessions',
            entityId: record.id,
            opType: 'create',
            baseVersionMap,
            newVersionMap,
            changedFields: {
              name: record.name,
              session_date: record.sessionDate,
              category: record.category,
              duration_minutes: record.durationMinutes,
              notes: record.notes
            }
          }
        ],
        result: record
      });
    });
  }

  public async createCodingProblem(
    rawInput: CodingProblemInput
  ): Promise<Result<CodingProblemRecord, AppError>> {
    const valid = validateWithSchema(CodingProblemInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const id = createUuidV7();
      const baseVersionMap = {};
      const newVersionMap = plan.nextEntityVersionMap(baseVersionMap);

      const record: CodingProblemRecord = {
        id,
        name: input.name,
        url: input.url,
        platform: input.platform,
        topic: input.topic,
        difficulty: input.difficulty,
        attemptStatus: input.attemptStatus,
        attemptedDate: input.attemptedDate,
        solvedDate: input.solvedDate,
        timeTakenMinutes: input.timeTakenMinutes,
        attemptsCount: input.attemptsCount,
        approach: input.approach,
        timeComplexity: input.timeComplexity,
        spaceComplexity: input.spaceComplexity,
        nextRevisionDate: input.nextRevisionDate,
        confidenceLevel: input.confidenceLevel,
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
            sql: `INSERT INTO coding_problems (
                    id, name, url, platform, topic, difficulty, attempt_status,
                    attempted_date, solved_date, time_taken_minutes, attempts_count,
                    approach, time_complexity, space_complexity, next_revision_date,
                    confidence_level, notes,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              record.id,
              record.name,
              record.url,
              record.platform,
              record.topic,
              record.difficulty,
              record.attemptStatus,
              record.attemptedDate,
              record.solvedDate,
              record.timeTakenMinutes,
              record.attemptsCount,
              record.approach,
              record.timeComplexity,
              record.spaceComplexity,
              record.nextRevisionDate,
              record.confidenceLevel,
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
            entityType: 'coding_problems',
            entityId: record.id,
            opType: 'create',
            baseVersionMap,
            newVersionMap,
            changedFields: {
              name: record.name,
              url: record.url,
              platform: record.platform,
              topic: record.topic,
              difficulty: record.difficulty,
              attempt_status: record.attemptStatus,
              attempted_date: record.attemptedDate,
              solved_date: record.solvedDate,
              time_taken_minutes: record.timeTakenMinutes,
              attempts_count: record.attemptsCount,
              approach: record.approach,
              time_complexity: record.timeComplexity,
              space_complexity: record.spaceComplexity,
              next_revision_date: record.nextRevisionDate,
              confidence_level: record.confidenceLevel,
              notes: record.notes
            }
          }
        ],
        result: record
      });
    });
  }

  public async updateCodingProblem(
    id: string,
    rawInput: CodingProblemInput
  ): Promise<Result<CodingProblemRecord, AppError>> {
    const valid = validateWithSchema(CodingProblemInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const existingRes = await this.adapter.query(
        'SELECT * FROM coding_problems WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!existingRes.ok) {
        return err(existingRes.error);
      }
      const existingRow = existingRes.value[0];
      if (!existingRow) {
        return err(
          createAppError('NOT_FOUND', 'Coding problem was not found.', 'CODING_PROBLEM_NOT_FOUND')
        );
      }
      const prev = mapProblemRow(existingRow);

      const delta = computeFieldDelta(
        {
          name: prev.name,
          url: prev.url,
          platform: prev.platform,
          topic: prev.topic,
          difficulty: prev.difficulty,
          attempt_status: prev.attemptStatus,
          attempted_date: prev.attemptedDate,
          solved_date: prev.solvedDate,
          time_taken_minutes: prev.timeTakenMinutes,
          attempts_count: prev.attemptsCount,
          approach: prev.approach,
          time_complexity: prev.timeComplexity,
          space_complexity: prev.spaceComplexity,
          next_revision_date: prev.nextRevisionDate,
          confidence_level: prev.confidenceLevel,
          notes: prev.notes
        },
        {
          name: input.name,
          url: input.url,
          platform: input.platform,
          topic: input.topic,
          difficulty: input.difficulty,
          attempt_status: input.attemptStatus,
          attempted_date: input.attemptedDate,
          solved_date: input.solvedDate,
          time_taken_minutes: input.timeTakenMinutes,
          attempts_count: input.attemptsCount,
          approach: input.approach,
          time_complexity: input.timeComplexity,
          space_complexity: input.spaceComplexity,
          next_revision_date: input.nextRevisionDate,
          confidence_level: input.confidenceLevel,
          notes: input.notes
        }
      );

      if (Object.keys(delta).length === 0) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const newVersionMap = plan.nextEntityVersionMap(prev.versionMap);
      const updated: CodingProblemRecord = {
        ...prev,
        ...input,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: prev.version + 1,
        versionMap: newVersionMap
      };

      return ok({
        statements: [
          {
            sql: `UPDATE coding_problems
                  SET name = ?, url = ?, platform = ?, topic = ?, difficulty = ?, attempt_status = ?,
                      attempted_date = ?, solved_date = ?, time_taken_minutes = ?, attempts_count = ?,
                      approach = ?, time_complexity = ?, space_complexity = ?, next_revision_date = ?,
                      confidence_level = ?, notes = ?, updated_at = ?, updated_by_device = ?,
                      version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.name,
              updated.url,
              updated.platform,
              updated.topic,
              updated.difficulty,
              updated.attemptStatus,
              updated.attemptedDate,
              updated.solvedDate,
              updated.timeTakenMinutes,
              updated.attemptsCount,
              updated.approach,
              updated.timeComplexity,
              updated.spaceComplexity,
              updated.nextRevisionDate,
              updated.confidenceLevel,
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
            entityType: 'coding_problems',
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

  public async linkProblemToSession(
    rawInput: SessionProblemLinkInput
  ): Promise<Result<SessionProblemLinkRecord, AppError>> {
    const valid = validateWithSchema(SessionProblemLinkInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const [sessionCheck, problemCheck] = await Promise.all([
        this.adapter.query(
          'SELECT id FROM coding_sessions WHERE id = ? AND deleted_at IS NULL',
          [input.sessionId]
        ),
        this.adapter.query(
          'SELECT id FROM coding_problems WHERE id = ? AND deleted_at IS NULL',
          [input.problemId]
        )
      ]);
      if (!sessionCheck.ok) {
        return err(sessionCheck.error);
      }
      if (!problemCheck.ok) {
        return err(problemCheck.error);
      }
      if (!sessionCheck.value[0] || !problemCheck.value[0]) {
        return err(
          createAppError(
            'VALIDATION_ERROR',
            'Both coding session and problem must exist before linking.',
            'SESSION_PROBLEM_LINK_TARGET_MISSING'
          )
        );
      }

      const existingRes = await this.adapter.query(
        'SELECT * FROM session_problems WHERE session_id = ? AND problem_id = ?',
        [input.sessionId, input.problemId]
      );
      if (!existingRes.ok) {
        return err(existingRes.error);
      }
      const existingRow = existingRes.value[0];

      if (existingRow) {
        const prev = mapLinkRow(existingRow);
        const newVersionMap = plan.nextEntityVersionMap(prev.versionMap);
        const updated: SessionProblemLinkRecord = {
          ...prev,
          sessionOutcome: input.sessionOutcome,
          durationMinutes: input.durationMinutes,
          notes: input.notes,
          updatedAt: plan.timestampUtc,
          updatedByDevice: plan.deviceId,
          version: prev.version + 1,
          versionMap: newVersionMap,
          deletedAt: null
        };
        return ok({
          statements: [
            {
              sql: `UPDATE session_problems
                    SET session_outcome = ?, duration_minutes = ?, notes = ?, deleted_at = NULL,
                        updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                    WHERE id = ?`,
              params: [
                updated.sessionOutcome,
                updated.durationMinutes,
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
              entityType: 'session_problems',
              entityId: updated.id,
              opType: 'update',
              baseVersionMap: prev.versionMap,
              newVersionMap,
              changedFields: computeFieldDelta(
                {
                  session_outcome: prev.sessionOutcome,
                  duration_minutes: prev.durationMinutes,
                  notes: prev.notes,
                  deleted_at: prev.deletedAt
                },
                {
                  session_outcome: updated.sessionOutcome,
                  duration_minutes: updated.durationMinutes,
                  notes: updated.notes,
                  deleted_at: null
                }
              )
            }
          ],
          result: updated
        });
      }

      const id = createUuidV7();
      const baseVersionMap = {};
      const newVersionMap = plan.nextEntityVersionMap(baseVersionMap);
      const record: SessionProblemLinkRecord = {
        id,
        sessionId: input.sessionId,
        problemId: input.problemId,
        sessionOutcome: input.sessionOutcome,
        durationMinutes: input.durationMinutes,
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
            sql: `INSERT INTO session_problems (
                    id, session_id, problem_id, session_outcome, duration_minutes, notes,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              record.id,
              record.sessionId,
              record.problemId,
              record.sessionOutcome,
              record.durationMinutes,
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
            entityType: 'session_problems',
            entityId: record.id,
            opType: 'create',
            baseVersionMap,
            newVersionMap,
            changedFields: {
              session_id: record.sessionId,
              problem_id: record.problemId,
              session_outcome: record.sessionOutcome,
              duration_minutes: record.durationMinutes,
              notes: record.notes
            }
          }
        ],
        result: record
      });
    });
  }

  public async listCodingProblemsPage(options: {
    readonly attemptStatus?: ProblemAttemptStatus;
    readonly difficulty?: ProblemDifficulty;
    readonly revisionDueByDate?: string;
    readonly searchQuery?: string;
    readonly cursor?: { readonly sortValue: string; readonly id: string } | null;
    readonly limit?: number;
  } = {}): Promise<Result<KeysetPage<CodingProblemRecord>, AppError>> {
    const pageSize = Math.min(100, Math.max(1, options.limit ?? 25));
    const clauses: string[] = ['deleted_at IS NULL'];
    const params: (string | number | null)[] = [];

    if (options.attemptStatus) {
      clauses.push('attempt_status = ?');
      params.push(options.attemptStatus);
    }
    if (options.difficulty) {
      clauses.push('difficulty = ?');
      params.push(options.difficulty);
    }
    if (options.revisionDueByDate) {
      clauses.push(
        "(attempt_status = 'needs_revision' OR (next_revision_date IS NOT NULL AND next_revision_date <= ?))"
      );
      params.push(options.revisionDueByDate);
    }
    if (options.searchQuery && options.searchQuery.trim().length > 0) {
      const pattern = `%${options.searchQuery.trim()}%`;
      clauses.push('(name LIKE ? OR topic LIKE ? OR platform LIKE ? OR notes LIKE ?)');
      params.push(pattern, pattern, pattern, pattern);
    }
    if (options.cursor) {
      clauses.push('(updated_at < ? OR (updated_at = ? AND id < ?))');
      params.push(options.cursor.sortValue, options.cursor.sortValue, options.cursor.id);
    }

    params.push(pageSize + 1);

    const res = await this.adapter.query(
      `SELECT * FROM coding_problems
       WHERE ${clauses.join(' AND ')}
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
      params
    );
    if (!res.ok) {
      return err(res.error);
    }

    const mapped = res.value.map(mapProblemRow);
    const hasMore = mapped.length > pageSize;
    const items = hasMore ? mapped.slice(0, pageSize) : mapped;
    const last = items[items.length - 1];

    return ok({
      items,
      nextCursor: hasMore && last ? { sortValue: last.updatedAt, id: last.id } : null
    });
  }

  public async updateCodingSession(
    id: string,
    rawInput: CodingSessionInput
  ): Promise<Result<CodingSessionRecord, AppError>> {
    const valid = validateWithSchema(CodingSessionInputSchema, rawInput);
    if (!valid.ok) return err(valid.error);
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM coding_sessions WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return err(
          createAppError('NOT_FOUND', 'Coding session was not found.', 'CODING_SESSION_NOT_FOUND')
        );
      }
      const prev = mapSessionRow(row);
      const delta = computeFieldDelta(
        {
          name: prev.name,
          session_date: prev.sessionDate,
          category: prev.category,
          duration_minutes: prev.durationMinutes,
          notes: prev.notes
        },
        {
          name: input.name,
          session_date: input.sessionDate,
          category: input.category,
          duration_minutes: input.durationMinutes,
          notes: input.notes
        }
      );

      if (Object.keys(delta).length === 0) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      const updated: CodingSessionRecord = {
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
            sql: `UPDATE coding_sessions
                  SET name = ?, session_date = ?, category = ?, duration_minutes = ?, notes = ?,
                      updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.name,
              updated.sessionDate,
              updated.category,
              updated.durationMinutes,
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
            entityType: 'coding_sessions',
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

  public async softDeleteCodingSession(id: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM coding_sessions WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return err(
          createAppError('NOT_FOUND', 'Coding session was not found.', 'CODING_SESSION_NOT_FOUND')
        );
      }
      const prev = mapSessionRow(row);
      const linksRes = await this.adapter.query(
        'SELECT * FROM session_problems WHERE session_id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!linksRes.ok) return err(linksRes.error);

      const statements: ParameterizedSql[] = [];
      const syncOperations: PendingSyncOperationSpec[] = [];

      for (const rawLink of linksRes.value) {
        const link = mapLinkRow(rawLink);
        const linkVm = plan.nextEntityVersionMap(link.versionMap);
        statements.push({
          sql: `UPDATE session_problems
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            link.version + 1,
            JSON.stringify(linkVm),
            link.id
          ]
        });
        syncOperations.push({
          entityType: 'session_problems',
          entityId: link.id,
          opType: 'delete',
          baseVersionMap: link.versionMap,
          newVersionMap: linkVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      statements.push({
        sql: `UPDATE coding_sessions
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
      });
      syncOperations.push({
        entityType: 'coding_sessions',
        entityId: id,
        opType: 'delete',
        baseVersionMap: prev.versionMap,
        newVersionMap: nextVm,
        changedFields: { deleted_at: plan.timestampUtc }
      });

      return ok({ statements, syncOperations, result: undefined });
    });
  }

  public async softDeleteCodingProblem(id: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM coding_problems WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return err(
          createAppError('NOT_FOUND', 'Coding problem was not found.', 'CODING_PROBLEM_NOT_FOUND')
        );
      }
      const prev = mapProblemRow(row);
      const linksRes = await this.adapter.query(
        'SELECT * FROM session_problems WHERE problem_id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!linksRes.ok) return err(linksRes.error);

      const statements: ParameterizedSql[] = [];
      const syncOperations: PendingSyncOperationSpec[] = [];

      for (const rawLink of linksRes.value) {
        const link = mapLinkRow(rawLink);
        const linkVm = plan.nextEntityVersionMap(link.versionMap);
        statements.push({
          sql: `UPDATE session_problems
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            link.version + 1,
            JSON.stringify(linkVm),
            link.id
          ]
        });
        syncOperations.push({
          entityType: 'session_problems',
          entityId: link.id,
          opType: 'delete',
          baseVersionMap: link.versionMap,
          newVersionMap: linkVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      statements.push({
        sql: `UPDATE coding_problems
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
      });
      syncOperations.push({
        entityType: 'coding_problems',
        entityId: id,
        opType: 'delete',
        baseVersionMap: prev.versionMap,
        newVersionMap: nextVm,
        changedFields: { deleted_at: plan.timestampUtc }
      });

      return ok({ statements, syncOperations, result: undefined });
    });
  }

  public async unlinkProblemFromSession(
    sessionId: string,
    problemId: string
  ): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM session_problems WHERE session_id = ? AND problem_id = ? AND deleted_at IS NULL',
        [sessionId, problemId]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return ok({ statements: [], syncOperations: [], result: undefined });
      }
      const prev = mapLinkRow(row);
      const nextVm = plan.nextEntityVersionMap(prev.versionMap);

      return ok({
        statements: [
          {
            sql: `UPDATE session_problems
                  SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              prev.version + 1,
              JSON.stringify(nextVm),
              prev.id
            ]
          }
        ],
        syncOperations: [
          {
            entityType: 'session_problems',
            entityId: prev.id,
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

  public async listCodingSessionsPage(options: {
    readonly category?: CodingSessionCategory;
    readonly searchQuery?: string;
    readonly cursor?: { readonly sortValue: string; readonly id: string } | null;
    readonly limit?: number;
  } = {}): Promise<Result<KeysetPage<CodingSessionRecord>, AppError>> {
    const pageSize = Math.min(100, Math.max(1, options.limit ?? 25));
    const clauses: string[] = ['deleted_at IS NULL'];
    const params: (string | number | null)[] = [];

    if (options.category) {
      clauses.push('category = ?');
      params.push(options.category);
    }
    if (options.searchQuery && options.searchQuery.trim().length > 0) {
      const pattern = `%${options.searchQuery.trim()}%`;
      clauses.push('(name LIKE ? OR notes LIKE ?)');
      params.push(pattern, pattern);
    }
    if (options.cursor) {
      clauses.push('(session_date < ? OR (session_date = ? AND id < ?))');
      params.push(options.cursor.sortValue, options.cursor.sortValue, options.cursor.id);
    }

    params.push(pageSize + 1);

    const res = await this.adapter.query(
      `SELECT * FROM coding_sessions
       WHERE ${clauses.join(' AND ')}
       ORDER BY session_date DESC, id DESC
       LIMIT ?`,
      params
    );
    if (!res.ok) return err(res.error);

    const mapped = res.value.map(mapSessionRow);
    const hasMore = mapped.length > pageSize;
    const items = hasMore ? mapped.slice(0, pageSize) : mapped;
    const last = items[items.length - 1];

    return ok({
      items,
      nextCursor: hasMore && last ? { sortValue: last.sessionDate, id: last.id } : null
    });
  }

  public async listProblemsForSession(
    sessionId: string
  ): Promise<Result<readonly CodingProblemRecord[], AppError>> {
    const res = await this.adapter.query(
      `SELECT cp.*
       FROM coding_problems cp
       INNER JOIN session_problems sp ON sp.problem_id = cp.id
       WHERE sp.session_id = ? AND sp.deleted_at IS NULL AND cp.deleted_at IS NULL
       ORDER BY cp.name ASC`,
      [sessionId]
    );
    if (!res.ok) return err(res.error);
    return ok(res.value.map(mapProblemRow));
  }

  public async listSessionsForProblem(
    problemId: string
  ): Promise<Result<readonly CodingSessionRecord[], AppError>> {
    const res = await this.adapter.query(
      `SELECT cs.*
       FROM coding_sessions cs
       INNER JOIN session_problems sp ON sp.session_id = cs.id
       WHERE sp.problem_id = ? AND sp.deleted_at IS NULL AND cs.deleted_at IS NULL
       ORDER BY cs.session_date DESC, cs.id DESC`,
      [problemId]
    );
    if (!res.ok) {
      return err(res.error);
    }
    return ok(res.value.map(mapSessionRow));
  }
}
