import {
  createAppError,
  createUuidV7,
  err,
  formatLocalDateOnly,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import {
  TaskInputSchema,
  type TaskInput,
  type TaskPriority,
  type TaskRecord,
  type WorkItemStatus
} from '@yggdrasil/validation';
import type { TransactionManager } from '../transactionManager.js';
import type { DatabaseAdapter, KeysetPage } from '../types.js';
import { computeFieldDelta, parseVersionMapJson, validateWithSchema } from './helpers.js';

function mapTaskRow(row: Record<string, unknown>): TaskRecord {
  return {
    id: String(row['id']),
    title: String(row['title']),
    category: String(row['category']),
    dueDate: row['due_date'] === null ? null : String(row['due_date']),
    priority: String(row['priority']) as TaskPriority,
    status: String(row['status']) as WorkItemStatus,
    isDailyFocus: Number(row['is_daily_focus']) === 1,
    dailyFocusDate:
      row['daily_focus_date'] === null ? null : String(row['daily_focus_date']),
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

export type TaskViewBucket = 'today' | 'upcoming' | 'overdue' | 'completed' | 'all';

export interface ListTasksOptions {
  readonly view?: TaskViewBucket;
  readonly referenceLocalDate?: string;
  readonly category?: string;
  readonly priority?: TaskPriority;
  readonly searchQuery?: string;
  readonly cursor?: { readonly sortValue: string; readonly id: string } | null;
  readonly limit?: number;
}

export class TasksRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  public async createTask(rawInput: TaskInput): Promise<Result<TaskRecord, AppError>> {
    const valid = validateWithSchema(TaskInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const id = createUuidV7();
      const baseVm = {};
      const nextVm = plan.nextEntityVersionMap(baseVm);
      const completedAt = input.status === 'completed' ? plan.timestampUtc : null;

      const record: TaskRecord = {
        id,
        title: input.title,
        category: input.category,
        dueDate: input.dueDate,
        priority: input.priority,
        status: input.status,
        isDailyFocus: input.isDailyFocus,
        dailyFocusDate: input.dailyFocusDate,
        completedAt,
        notes: input.notes,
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
            sql: `INSERT INTO tasks (
                    id, title, category, due_date, priority, status,
                    is_daily_focus, daily_focus_date, completed_at, notes,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              record.id,
              record.title,
              record.category,
              record.dueDate,
              record.priority,
              record.status,
              record.isDailyFocus ? 1 : 0,
              record.dailyFocusDate,
              record.completedAt,
              record.notes,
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
            entityType: 'tasks',
            entityId: record.id,
            opType: 'create',
            baseVersionMap: baseVm,
            newVersionMap: nextVm,
            changedFields: {
              title: record.title,
              category: record.category,
              due_date: record.dueDate,
              priority: record.priority,
              status: record.status,
              is_daily_focus: record.isDailyFocus ? 1 : 0,
              daily_focus_date: record.dailyFocusDate,
              completed_at: record.completedAt,
              notes: record.notes
            }
          }
        ],
        result: record
      });
    });
  }

  public async updateTask(id: string, rawInput: TaskInput): Promise<Result<TaskRecord, AppError>> {
    const valid = validateWithSchema(TaskInputSchema, rawInput);
    if (!valid.ok) {
      return err(valid.error);
    }
    const input = valid.value;

    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) {
        return err(res.error);
      }
      const row = res.value[0];
      if (!row) {
        return err(createAppError('NOT_FOUND', 'Task was not found.', 'TASK_NOT_FOUND'));
      }

      const prev = mapTaskRow(row);
      const completedAt =
        input.status === 'completed' ? (prev.completedAt ?? plan.timestampUtc) : null;

      const delta = computeFieldDelta(
        {
          title: prev.title,
          category: prev.category,
          due_date: prev.dueDate,
          priority: prev.priority,
          status: prev.status,
          is_daily_focus: prev.isDailyFocus ? 1 : 0,
          daily_focus_date: prev.dailyFocusDate,
          completed_at: prev.completedAt,
          notes: prev.notes
        },
        {
          title: input.title,
          category: input.category,
          due_date: input.dueDate,
          priority: input.priority,
          status: input.status,
          is_daily_focus: input.isDailyFocus ? 1 : 0,
          daily_focus_date: input.dailyFocusDate,
          completed_at: completedAt,
          notes: input.notes
        }
      );

      if (Object.keys(delta).length === 0) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      const updated: TaskRecord = {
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
            sql: `UPDATE tasks
                  SET title = ?, category = ?, due_date = ?, priority = ?, status = ?,
                      is_daily_focus = ?, daily_focus_date = ?, completed_at = ?, notes = ?,
                      updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.title,
              updated.category,
              updated.dueDate,
              updated.priority,
              updated.status,
              updated.isDailyFocus ? 1 : 0,
              updated.dailyFocusDate,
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
            entityType: 'tasks',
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

  public async softDeleteTask(id: string): Promise<Result<void, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) {
        return err(res.error);
      }
      const row = res.value[0];
      if (!row) {
        return err(createAppError('NOT_FOUND', 'Task was not found.', 'TASK_NOT_FOUND'));
      }
      const prev = mapTaskRow(row);
      const nextVm = plan.nextEntityVersionMap(prev.versionMap);

      return ok({
        statements: [
          {
            sql: `UPDATE tasks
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
            entityType: 'tasks',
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

  public async listTasksPage(
    options: ListTasksOptions = {}
  ): Promise<Result<KeysetPage<TaskRecord>, AppError>> {
    const view = options.view ?? 'all';
    const today = options.referenceLocalDate ?? formatLocalDateOnly();
    const pageSize = Math.min(100, Math.max(1, options.limit ?? 30));

    const clauses: string[] = ['deleted_at IS NULL'];
    const params: (string | number | null)[] = [];

    switch (view) {
      case 'today':
        clauses.push("status != 'completed'");
        clauses.push('(due_date = ? OR (is_daily_focus = 1 AND daily_focus_date = ?))');
        params.push(today, today);
        break;
      case 'upcoming':
        clauses.push("status != 'completed'");
        clauses.push('due_date IS NOT NULL AND due_date > ?');
        params.push(today);
        break;
      case 'overdue':
        clauses.push("status != 'completed'");
        clauses.push('due_date IS NOT NULL AND due_date < ?');
        params.push(today);
        break;
      case 'completed':
        clauses.push("status = 'completed'");
        break;
      case 'all':
        break;
    }

    if (options.category) {
      clauses.push('category = ?');
      params.push(options.category);
    }
    if (options.priority) {
      clauses.push('priority = ?');
      params.push(options.priority);
    }
    if (options.searchQuery && options.searchQuery.trim().length > 0) {
      const pattern = `%${options.searchQuery.trim()}%`;
      clauses.push('(title LIKE ? OR notes LIKE ? OR category LIKE ?)');
      params.push(pattern, pattern, pattern);
    }

    const sortCol = view === 'completed' ? 'COALESCE(completed_at, updated_at)' : 'created_at';
    if (options.cursor) {
      clauses.push(`(${sortCol} < ? OR (${sortCol} = ? AND id < ?))`);
      params.push(options.cursor.sortValue, options.cursor.sortValue, options.cursor.id);
    }

    params.push(pageSize + 1);

    const res = await this.adapter.query(
      `SELECT * FROM tasks
       WHERE ${clauses.join(' AND ')}
       ORDER BY ${sortCol} DESC, id DESC
       LIMIT ?`,
      params
    );
    if (!res.ok) {
      return err(res.error);
    }

    const mapped = res.value.map(mapTaskRow);
    const hasMore = mapped.length > pageSize;
    const items = hasMore ? mapped.slice(0, pageSize) : mapped;
    const last = items[items.length - 1];

    return ok({
      items,
      nextCursor:
        hasMore && last
          ? {
              sortValue:
                view === 'completed' ? (last.completedAt ?? last.updatedAt) : last.createdAt,
              id: last.id
            }
          : null
    });
  }

  public async setTaskStatus(
    id: string,
    status: WorkItemStatus
  ): Promise<Result<TaskRecord, AppError>> {
    return this.txManager.executeAtomicMutation(async (plan) => {
      const res = await this.adapter.query(
        'SELECT * FROM tasks WHERE id = ? AND deleted_at IS NULL',
        [id]
      );
      if (!res.ok) return err(res.error);
      const row = res.value[0];
      if (!row) {
        return err(createAppError('NOT_FOUND', 'Task was not found.', 'TASK_NOT_FOUND'));
      }
      const prev = mapTaskRow(row);
      const completedAt =
        status === 'completed' ? (prev.completedAt ?? plan.timestampUtc) : null;

      if (prev.status === status && prev.completedAt === completedAt) {
        return ok({ statements: [], syncOperations: [], result: prev });
      }

      const nextVm = plan.nextEntityVersionMap(prev.versionMap);
      const updated: TaskRecord = {
        ...prev,
        status,
        completedAt,
        updatedAt: plan.timestampUtc,
        updatedByDevice: plan.deviceId,
        version: prev.version + 1,
        versionMap: nextVm
      };

      return ok({
        statements: [
          {
            sql: `UPDATE tasks
                  SET status = ?, completed_at = ?, updated_at = ?, updated_by_device = ?,
                      version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              updated.status,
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
            entityType: 'tasks',
            entityId: updated.id,
            opType: 'update',
            baseVersionMap: prev.versionMap,
            newVersionMap: nextVm,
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

  public async listTaskCategories(): Promise<Result<readonly string[], AppError>> {
    const res = await this.adapter.query(
      'SELECT DISTINCT category FROM tasks WHERE deleted_at IS NULL ORDER BY category ASC'
    );
    if (!res.ok) return err(res.error);
    return ok(res.value.map((r) => String(r['category'])).filter((c) => c.length > 0));
  }
}
