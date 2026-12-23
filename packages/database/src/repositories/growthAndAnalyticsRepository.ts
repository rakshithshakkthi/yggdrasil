import {
  buildGrowthDedupeKey,
  computeLevelProgress,
  evaluateUnlockedAchievementCodes,
  GROWTH_XP_SCHEDULE,
  type LevelProgressSnapshot
} from '@yggdrasil/domain';
import {
  createUuidV7,
  err,
  formatLocalDateOnly,
  ok,
  type AppError,
  type Result
} from '@yggdrasil/shared';
import type {
  GrowthDomainArea,
  GrowthEventRecord,
  GrowthEventType
} from '@yggdrasil/validation';
import type { TransactionManager } from '../transactionManager.js';
import type {
  DatabaseAdapter,
  KeysetPage,
  ParameterizedSql,
  PendingSyncOperationSpec
} from '../types.js';
import { parseVersionMapJson } from './helpers.js';

export interface AchievementRecord {
  readonly id: string;
  readonly achievementCode: string;
  readonly title: string;
  readonly description: string;
  readonly domainArea: GrowthDomainArea;
  readonly unlockedAt: string;
}

export interface GrowthSummarySnapshot {
  readonly levelProgress: LevelProgressSnapshot;
  readonly activeDaysCount: number;
  readonly xpToday: number;
  readonly xpLast7Days: number;
  readonly xpByDomain: Readonly<Record<GrowthDomainArea, number>>;
  readonly unlockedAchievements: readonly AchievementRecord[];
  readonly totalCompletedActivities: number;
}

export interface CommandCentreTaskSummary {
  readonly id: string;
  readonly title: string;
  readonly source: 'task' | 'academic';
  readonly dueDate: string | null;
  readonly priority: string;
  readonly status: string;
  readonly subtitle: string;
}

export interface CommandCentreSnapshot {
  readonly todayLocalDate: string;
  readonly dailyFocusTasks: readonly CommandCentreTaskSummary[];
  readonly tasksDueToday: readonly CommandCentreTaskSummary[];
  readonly overdueItems: readonly CommandCentreTaskSummary[];
  readonly upcomingDeadlines: readonly CommandCentreTaskSummary[];
  readonly academicSummary: {
    readonly activeSemesters: number;
    readonly pendingTasks: number;
    readonly completedTasks: number;
  };
  readonly codingSummary: {
    readonly sessionsLast7Days: number;
    readonly minutesLast7Days: number;
    readonly totalProblems: number;
    readonly independentlySolved: number;
    readonly assistedSolved: number;
    readonly needsRevision: number;
  };
  readonly fitnessSummary: {
    readonly workoutsLast7Days: number;
    readonly completedWorkoutsTotal: number;
    readonly distinctExercises: number;
  };
  readonly runningSummary: {
    readonly runsLast7Days: number;
    readonly distanceKmLast7Days: number;
    readonly totalDistanceKm: number;
    readonly averagePaceSecPerKm: number | null;
  };
  readonly weeklyActivity: readonly {
    readonly date: string;
    readonly label: string;
    readonly completedCount: number;
    readonly xpEarned: number;
  }[];
  readonly growth: GrowthSummarySnapshot;
}

export interface AnalyticsSnapshot {
  readonly taskCompletionByDate: readonly { readonly date: string; readonly completed: number }[];
  readonly academicStatusDistribution: readonly {
    readonly status: string;
    readonly label: string;
    readonly count: number;
  }[];
  readonly dsaMasteryBreakdown: readonly {
    readonly status: string;
    readonly label: string;
    readonly count: number;
  }[];
  readonly codingActivityByDate: readonly {
    readonly date: string;
    readonly minutes: number;
    readonly sessions: number;
  }[];
  readonly workoutFrequencyByDate: readonly {
    readonly date: string;
    readonly workouts: number;
    readonly minutes: number;
  }[];
  readonly runningTrend: readonly {
    readonly date: string;
    readonly distanceKm: number;
    readonly paceMinPerKm: number | null;
  }[];
  readonly xpByDomain: readonly {
    readonly domain: GrowthDomainArea;
    readonly label: string;
    readonly xp: number;
  }[];
}

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Converts either a YYYY-MM-DD date-only value (preserved verbatim) or an ISO-8601
 * UTC timestamp into the device's local YYYY-MM-DD calendar date.
 */
function toLocalCalendarDate(isoOrDateOnly: string): string {
  if (DATE_ONLY_REGEX.test(isoOrDateOnly)) {
    return isoOrDateOnly;
  }
  const parsed = new Date(isoOrDateOnly);
  if (Number.isNaN(parsed.getTime())) {
    return isoOrDateOnly.slice(0, 10);
  }
  return formatLocalDateOnly(parsed);
}

/**
 * Resolves the canonical activity local date from either explicit `metadata_json.localDate`
 * (for date-based sessions like runs/workouts/coding) or local conversion of `occurred_at`.
 */
function extractEventLocalDate(occurredAt: string, metadataJson: string | null | undefined): string {
  if (metadataJson) {
    try {
      const parsed = JSON.parse(metadataJson) as Record<string, unknown>;
      if (typeof parsed['localDate'] === 'string' && DATE_ONLY_REGEX.test(parsed['localDate'])) {
        return parsed['localDate'];
      }
    } catch {
      // Fallback to timestamp conversion
    }
  }
  return toLocalCalendarDate(occurredAt);
}

function mapGrowthEventRow(row: Record<string, unknown>): GrowthEventRecord {
  return {
    id: String(row['id']),
    dedupeKey: String(row['dedupe_key']),
    eventType: String(row['event_type']) as GrowthEventType,
    sourceEntityType: String(row['source_entity_type']),
    sourceEntityId: String(row['source_entity_id']),
    occurredAt: String(row['occurred_at']),
    summary: String(row['summary']),
    metadataJson: String(row['metadata_json'] ?? '{}'),
    createdAt: String(row['created_at']),
    updatedAt: String(row['updated_at']),
    createdByDevice: String(row['created_by_device']),
    updatedByDevice: String(row['updated_by_device']),
    version: Number(row['version']),
    versionMap: parseVersionMapJson(row['version_map']),
    deletedAt: row['deleted_at'] === null ? null : String(row['deleted_at'])
  };
}

function shiftDateDays(yyyyMmDd: string, deltaDays: number): string {
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, (d ?? 1) + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export class GrowthAndAnalyticsRepository {
  private readonly adapter: DatabaseAdapter;
  private readonly txManager: TransactionManager;

  public constructor(adapter: DatabaseAdapter, txManager: TransactionManager) {
    this.adapter = adapter;
    this.txManager = txManager;
  }

  /**
   * True two-way idempotent reconciliation between all 5 source modules and the
   * derived `growth_events`, `xp_transactions`, `achievements`, and `user_progress` tables.
   * - Awards XP exclusively for genuine live completed activities.
   * - Soft-deletes stale XP, growth events, and achievements when a source record is
   *   uncompleted, downgraded (e.g. DSA independent -> attempted), or deleted.
   * - Restores existing deduplicated rows if re-completed, preventing duplicate XP forever.
   * - Uses consistent local calendar dates for session-based activities and timestamps.
   */
  public async reconcileGrowthLedger(): Promise<
    Result<{ readonly newEventsCount: number; readonly removedEventsCount: number }, AppError>
  > {
    interface CandidateEvent {
      readonly dedupeKey: string;
      readonly eventType: GrowthEventType;
      readonly sourceEntityType: string;
      readonly sourceEntityId: string;
      readonly occurredAt: string;
      readonly localDate: string;
      readonly summary: string;
      readonly metadataJson: string;
    }

    const candidates: CandidateEvent[] = [];

    const tasksRes = await this.adapter.query<{
      readonly id: string;
      readonly title: string;
      readonly completed_at: string | null;
      readonly updated_at: string;
    }>("SELECT id, title, completed_at, updated_at FROM tasks WHERE deleted_at IS NULL AND status = 'completed'");
    if (!tasksRes.ok) return err(tasksRes.error);
    for (const r of tasksRes.value) {
      const occurredAt = String(r.completed_at ?? r.updated_at);
      const localDate = toLocalCalendarDate(occurredAt);
      const eventType: GrowthEventType = 'task_completed';
      candidates.push({
        dedupeKey: buildGrowthDedupeKey(eventType, String(r.id)),
        eventType,
        sourceEntityType: 'tasks',
        sourceEntityId: String(r.id),
        occurredAt,
        localDate,
        summary: `Completed task: ${String(r.title)}`,
        metadataJson: JSON.stringify({ localDate })
      });
    }

    // Only count academic tasks belonging to active (non-deleted) subjects & semesters
    const acadRes = await this.adapter.query<{
      readonly id: string;
      readonly name: string;
      readonly completed_at: string | null;
      readonly updated_at: string;
    }>(
      `SELECT at.id, at.name, at.completed_at, at.updated_at
       FROM academic_tasks at
       JOIN subjects s ON s.id = at.subject_id AND s.deleted_at IS NULL
       JOIN semesters sem ON sem.id = s.semester_id AND sem.deleted_at IS NULL
       WHERE at.deleted_at IS NULL AND at.status = 'completed'`
    );
    if (!acadRes.ok) return err(acadRes.error);
    for (const r of acadRes.value) {
      const occurredAt = String(r.completed_at ?? r.updated_at);
      const localDate = toLocalCalendarDate(occurredAt);
      const eventType: GrowthEventType = 'academic_task_completed';
      candidates.push({
        dedupeKey: buildGrowthDedupeKey(eventType, String(r.id)),
        eventType,
        sourceEntityType: 'academic_tasks',
        sourceEntityId: String(r.id),
        occurredAt,
        localDate,
        summary: `Completed academic deliverable: ${String(r.name)}`,
        metadataJson: JSON.stringify({ localDate })
      });
    }

    const codingSessRes = await this.adapter.query<{
      readonly id: string;
      readonly name: string;
      readonly session_date: string;
      readonly duration_minutes: number;
      readonly created_at: string;
    }>('SELECT id, name, session_date, duration_minutes, created_at FROM coding_sessions WHERE deleted_at IS NULL');
    if (!codingSessRes.ok) return err(codingSessRes.error);
    for (const r of codingSessRes.value) {
      const localDate = toLocalCalendarDate(String(r.session_date));
      const createdLocal = toLocalCalendarDate(String(r.created_at));
      const occurredAt = createdLocal === localDate ? String(r.created_at) : `${localDate}T12:00:00.000Z`;
      const eventType: GrowthEventType = 'coding_session_completed';
      candidates.push({
        dedupeKey: buildGrowthDedupeKey(eventType, String(r.id)),
        eventType,
        sourceEntityType: 'coding_sessions',
        sourceEntityId: String(r.id),
        occurredAt,
        localDate,
        summary: `Logged coding session (${Number(r.duration_minutes)}m): ${String(r.name)}`,
        metadataJson: JSON.stringify({ localDate })
      });
    }

    const dsaRes = await this.adapter.query<{
      readonly id: string;
      readonly name: string;
      readonly attempt_status: string;
      readonly solved_date: string | null;
      readonly updated_at: string;
    }>(
      "SELECT id, name, attempt_status, solved_date, updated_at FROM coding_problems WHERE deleted_at IS NULL AND attempt_status IN ('independently_solved', 'solved_with_assistance')"
    );
    if (!dsaRes.ok) return err(dsaRes.error);
    for (const r of dsaRes.value) {
      const eventType: GrowthEventType =
        r.attempt_status === 'independently_solved'
          ? 'problem_solved_independent'
          : 'problem_solved_assisted';
      const updatedLocal = toLocalCalendarDate(String(r.updated_at));
      const localDate = r.solved_date ? toLocalCalendarDate(String(r.solved_date)) : updatedLocal;
      const occurredAt = updatedLocal === localDate ? String(r.updated_at) : `${localDate}T12:00:00.000Z`;
      candidates.push({
        dedupeKey: buildGrowthDedupeKey(eventType, String(r.id)),
        eventType,
        sourceEntityType: 'coding_problems',
        sourceEntityId: String(r.id),
        occurredAt,
        localDate,
        summary:
          eventType === 'problem_solved_independent'
            ? `Independently solved: ${String(r.name)}`
            : `Solved with assistance: ${String(r.name)}`,
        metadataJson: JSON.stringify({ localDate })
      });
    }

    const workoutRes = await this.adapter.query<{
      readonly id: string;
      readonly workout_type: string;
      readonly session_date: string;
      readonly duration_minutes: number;
      readonly completed_at: string | null;
      readonly updated_at: string;
    }>(
      "SELECT id, workout_type, session_date, duration_minutes, completed_at, updated_at FROM workout_sessions WHERE deleted_at IS NULL AND completion_status = 'completed'"
    );
    if (!workoutRes.ok) return err(workoutRes.error);
    for (const r of workoutRes.value) {
      const localDate = toLocalCalendarDate(String(r.session_date));
      const ts = String(r.completed_at ?? r.updated_at);
      const occurredAt = toLocalCalendarDate(ts) === localDate ? ts : `${localDate}T12:00:00.000Z`;
      const eventType: GrowthEventType = 'workout_completed';
      candidates.push({
        dedupeKey: buildGrowthDedupeKey(eventType, String(r.id)),
        eventType,
        sourceEntityType: 'workout_sessions',
        sourceEntityId: String(r.id),
        occurredAt,
        localDate,
        summary: `Completed ${String(r.workout_type)} workout (${Number(r.duration_minutes)}m)`,
        metadataJson: JSON.stringify({ localDate })
      });
    }

    const runRes = await this.adapter.query<{
      readonly id: string;
      readonly run_date: string;
      readonly distance_km: number;
      readonly completed_at: string | null;
      readonly updated_at: string;
    }>(
      "SELECT id, run_date, distance_km, completed_at, updated_at FROM running_sessions WHERE deleted_at IS NULL AND completion_status = 'completed'"
    );
    if (!runRes.ok) return err(runRes.error);
    for (const r of runRes.value) {
      const localDate = toLocalCalendarDate(String(r.run_date));
      const ts = String(r.completed_at ?? r.updated_at);
      const occurredAt = toLocalCalendarDate(ts) === localDate ? ts : `${localDate}T12:00:00.000Z`;
      const eventType: GrowthEventType = 'run_completed';
      candidates.push({
        dedupeKey: buildGrowthDedupeKey(eventType, String(r.id)),
        eventType,
        sourceEntityType: 'running_sessions',
        sourceEntityId: String(r.id),
        occurredAt,
        localDate,
        summary: `Completed ${Number(r.distance_km).toFixed(2)} km run`,
        metadataJson: JSON.stringify({ localDate })
      });
    }

    const candidateByKey = new Map(candidates.map((c) => [c.dedupeKey, c]));

    // Inspect ALL existing growth_events, xp_transactions, and achievements (including tombstones)
    const [existingEventsRes, existingXpRes, existingAchRes] = await Promise.all([
      this.adapter.query<{
        readonly id: string;
        readonly dedupe_key: string;
        readonly occurred_at: string;
        readonly summary: string;
        readonly metadata_json: string;
        readonly version: number;
        readonly version_map: string;
        readonly deleted_at: string | null;
      }>('SELECT id, dedupe_key, occurred_at, summary, metadata_json, version, version_map, deleted_at FROM growth_events'),
      this.adapter.query<{
        readonly id: string;
        readonly dedupe_key: string;
        readonly awarded_at: string;
        readonly xp_amount: number;
        readonly version: number;
        readonly version_map: string;
        readonly deleted_at: string | null;
      }>('SELECT id, dedupe_key, awarded_at, xp_amount, version, version_map, deleted_at FROM xp_transactions'),
      this.adapter.query<{
        readonly id: string;
        readonly achievement_code: string;
        readonly version: number;
        readonly version_map: string;
        readonly deleted_at: string | null;
      }>('SELECT id, achievement_code, version, version_map, deleted_at FROM achievements')
    ]);

    if (!existingEventsRes.ok) return err(existingEventsRes.error);
    if (!existingXpRes.ok) return err(existingXpRes.error);
    if (!existingAchRes.ok) return err(existingAchRes.error);

    const existingEventByKey = new Map(
      existingEventsRes.value.map((r) => [String(r.dedupe_key), r])
    );
    const existingXpByKey = new Map(existingXpRes.value.map((r) => [String(r.dedupe_key), r]));
    const existingAchByCode = new Map(
      existingAchRes.value.map((r) => [String(r.achievement_code), r])
    );

    const toInsert: CandidateEvent[] = [];
    const toRestoreOrUpdate: {
      readonly candidate: CandidateEvent;
      readonly existingEvent: (typeof existingEventsRes.value)[number];
      readonly existingXp: (typeof existingXpRes.value)[number] | undefined;
    }[] = [];

    for (const c of candidates) {
      const ev = existingEventByKey.get(c.dedupeKey);
      const xpRow = existingXpByKey.get(c.dedupeKey);
      if (!ev) {
        toInsert.push(c);
      } else if (
        ev.deleted_at !== null ||
        !xpRow ||
        xpRow.deleted_at !== null ||
        String(ev.summary) !== c.summary ||
        String(ev.metadata_json) !== c.metadataJson
      ) {
        toRestoreOrUpdate.push({ candidate: c, existingEvent: ev, existingXp: xpRow });
      }
    }

    const staleEvents = existingEventsRes.value.filter(
      (ev) => ev.deleted_at === null && !candidateByKey.has(String(ev.dedupe_key))
    );
    const staleXpRows = existingXpRes.value.filter(
      (xp) => xp.deleted_at === null && !candidateByKey.has(String(xp.dedupe_key))
    );

    // Exact live active days & achievements derived strictly from current valid candidates
    const activeDaySet = new Set<string>(candidates.map((c) => c.localDate));
    const unlockedSpecs = evaluateUnlockedAchievementCodes({
      completedTasks: tasksRes.value.length,
      completedAcademicTasks: acadRes.value.length,
      independentProblems: dsaRes.value.filter((d) => d.attempt_status === 'independently_solved')
        .length,
      completedWorkouts: workoutRes.value.length,
      completedRuns: runRes.value.length,
      activeDaysCount: activeDaySet.size
    });
    const desiredAchCodes = new Set(unlockedSpecs.map((a) => a.code));

    const achievementsToInsert = unlockedSpecs.filter((a) => !existingAchByCode.has(a.code));
    const achievementsToRestore = unlockedSpecs
      .map((spec) => ({ spec, row: existingAchByCode.get(spec.code) }))
      .filter(
        (entry): entry is {
          readonly spec: (typeof unlockedSpecs)[number];
          readonly row: (typeof existingAchRes.value)[number];
        } => Boolean(entry.row && entry.row.deleted_at !== null)
      );
    const staleAchievements = existingAchRes.value.filter(
      (row) => row.deleted_at === null && !desiredAchCodes.has(String(row.achievement_code))
    );

    const hasDiff =
      toInsert.length > 0 ||
      toRestoreOrUpdate.length > 0 ||
      staleEvents.length > 0 ||
      staleXpRows.length > 0 ||
      achievementsToInsert.length > 0 ||
      achievementsToRestore.length > 0 ||
      staleAchievements.length > 0;

    if (!hasDiff) {
      return ok({ newEventsCount: 0, removedEventsCount: 0 });
    }

    const exactTotalXp = candidates.reduce(
      (sum, c) => sum + GROWTH_XP_SCHEDULE[c.eventType].xpAmount,
      0
    );

    return this.txManager.executeAtomicMutation(async (plan) => {
      const statements: ParameterizedSql[] = [];
      const syncOperations: PendingSyncOperationSpec[] = [];

      // 1. Insert brand-new growth events & XP transactions
      for (const item of toInsert) {
        const rule = GROWTH_XP_SCHEDULE[item.eventType];
        const eventId = createUuidV7();
        const xpId = createUuidV7();
        const vm = plan.nextEntityVersionMap({});

        statements.push(
          {
            sql: `INSERT OR IGNORE INTO growth_events (
                    id, dedupe_key, event_type, source_entity_type, source_entity_id,
                    occurred_at, summary, metadata_json,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              eventId,
              item.dedupeKey,
              item.eventType,
              item.sourceEntityType,
              item.sourceEntityId,
              item.occurredAt,
              item.summary,
              item.metadataJson,
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              plan.deviceId,
              JSON.stringify(vm)
            ]
          },
          {
            sql: `INSERT OR IGNORE INTO xp_transactions (
                    id, growth_event_id, dedupe_key, xp_amount, domain_area, awarded_at,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              xpId,
              eventId,
              item.dedupeKey,
              rule.xpAmount,
              rule.domainArea,
              item.occurredAt,
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              plan.deviceId,
              JSON.stringify(vm)
            ]
          }
        );

        syncOperations.push(
          {
            entityType: 'growth_events',
            entityId: eventId,
            opType: 'create',
            baseVersionMap: {},
            newVersionMap: vm,
            changedFields: {
              dedupe_key: item.dedupeKey,
              event_type: item.eventType,
              source_entity_type: item.sourceEntityType,
              source_entity_id: item.sourceEntityId,
              occurred_at: item.occurredAt,
              summary: item.summary,
              metadata_json: item.metadataJson
            }
          },
          {
            entityType: 'xp_transactions',
            entityId: xpId,
            opType: 'create',
            baseVersionMap: {},
            newVersionMap: vm,
            changedFields: {
              growth_event_id: eventId,
              dedupe_key: item.dedupeKey,
              xp_amount: rule.xpAmount,
              domain_area: rule.domainArea,
              awarded_at: item.occurredAt
            }
          }
        );
      }

      // 2. Restore / update previously tombstoned or edited growth events & XP rows
      for (const { candidate, existingEvent, existingXp } of toRestoreOrUpdate) {
        const rule = GROWTH_XP_SCHEDULE[candidate.eventType];
        const prevVm = parseVersionMapJson(existingEvent.version_map);
        const nextVm = plan.nextEntityVersionMap(prevVm);

        statements.push({
          sql: `UPDATE growth_events
                SET occurred_at = ?, summary = ?, metadata_json = ?, deleted_at = NULL,
                    updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            candidate.occurredAt,
            candidate.summary,
            candidate.metadataJson,
            plan.timestampUtc,
            plan.deviceId,
            Number(existingEvent.version) + 1,
            JSON.stringify(nextVm),
            String(existingEvent.id)
          ]
        });
        syncOperations.push({
          entityType: 'growth_events',
          entityId: String(existingEvent.id),
          opType: 'update',
          baseVersionMap: prevVm,
          newVersionMap: nextVm,
          changedFields: {
            occurred_at: candidate.occurredAt,
            summary: candidate.summary,
            metadata_json: candidate.metadataJson,
            deleted_at: null
          }
        });

        if (existingXp) {
          const prevXpVm = parseVersionMapJson(existingXp.version_map);
          const nextXpVm = plan.nextEntityVersionMap(prevXpVm);
          statements.push({
            sql: `UPDATE xp_transactions
                  SET awarded_at = ?, xp_amount = ?, deleted_at = NULL,
                      updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                  WHERE id = ?`,
            params: [
              candidate.occurredAt,
              rule.xpAmount,
              plan.timestampUtc,
              plan.deviceId,
              Number(existingXp.version) + 1,
              JSON.stringify(nextXpVm),
              String(existingXp.id)
            ]
          });
          syncOperations.push({
            entityType: 'xp_transactions',
            entityId: String(existingXp.id),
            opType: 'update',
            baseVersionMap: prevXpVm,
            newVersionMap: nextXpVm,
            changedFields: {
              awarded_at: candidate.occurredAt,
              xp_amount: rule.xpAmount,
              deleted_at: null
            }
          });
        } else {
          const xpId = createUuidV7();
          const xpVm = plan.nextEntityVersionMap({});
          statements.push({
            sql: `INSERT OR IGNORE INTO xp_transactions (
                    id, growth_event_id, dedupe_key, xp_amount, domain_area, awarded_at,
                    created_at, updated_at, created_by_device, updated_by_device,
                    version, version_map, deleted_at
                  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)`,
            params: [
              xpId,
              String(existingEvent.id),
              candidate.dedupeKey,
              rule.xpAmount,
              rule.domainArea,
              candidate.occurredAt,
              plan.timestampUtc,
              plan.timestampUtc,
              plan.deviceId,
              plan.deviceId,
              JSON.stringify(xpVm)
            ]
          });
        }
      }

      // 3. Soft-delete stale growth events & XP rows whose source activity was deleted/uncompleted
      for (const stale of staleEvents) {
        const prevVm = parseVersionMapJson(stale.version_map);
        const nextVm = plan.nextEntityVersionMap(prevVm);
        statements.push({
          sql: `UPDATE growth_events
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            Number(stale.version) + 1,
            JSON.stringify(nextVm),
            String(stale.id)
          ]
        });
        syncOperations.push({
          entityType: 'growth_events',
          entityId: String(stale.id),
          opType: 'delete',
          baseVersionMap: prevVm,
          newVersionMap: nextVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      for (const staleXp of staleXpRows) {
        const prevVm = parseVersionMapJson(staleXp.version_map);
        const nextVm = plan.nextEntityVersionMap(prevVm);
        statements.push({
          sql: `UPDATE xp_transactions
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            Number(staleXp.version) + 1,
            JSON.stringify(nextVm),
            String(staleXp.id)
          ]
        });
        syncOperations.push({
          entityType: 'xp_transactions',
          entityId: String(staleXp.id),
          opType: 'delete',
          baseVersionMap: prevVm,
          newVersionMap: nextVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      // 4. Reconcile achievements (insert new, restore re-earned, soft-delete invalidated)
      for (const ach of achievementsToInsert) {
        const achId = createUuidV7();
        const vm = plan.nextEntityVersionMap({});
        statements.push({
          sql: `INSERT OR IGNORE INTO achievements (
                  id, achievement_code, title, description, domain_area, unlocked_at,
                  source_growth_event_id, created_at, updated_at, created_by_device,
                  updated_by_device, version, version_map, deleted_at
                ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 1, ?, NULL)`,
          params: [
            achId,
            ach.code,
            ach.title,
            ach.description,
            ach.domainArea,
            plan.timestampUtc,
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            plan.deviceId,
            JSON.stringify(vm)
          ]
        });
        syncOperations.push({
          entityType: 'achievements',
          entityId: achId,
          opType: 'create',
          baseVersionMap: {},
          newVersionMap: vm,
          changedFields: {
            achievement_code: ach.code,
            title: ach.title,
            description: ach.description,
            domain_area: ach.domainArea,
            unlocked_at: plan.timestampUtc,
            source_growth_event_id: null
          }
        });
      }

      for (const { row } of achievementsToRestore) {
        const prevVm = parseVersionMapJson(row.version_map);
        const nextVm = plan.nextEntityVersionMap(prevVm);
        statements.push({
          sql: `UPDATE achievements
                SET deleted_at = NULL, unlocked_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            Number(row.version) + 1,
            JSON.stringify(nextVm),
            String(row.id)
          ]
        });
        syncOperations.push({
          entityType: 'achievements',
          entityId: String(row.id),
          opType: 'update',
          baseVersionMap: prevVm,
          newVersionMap: nextVm,
          changedFields: { deleted_at: null, unlocked_at: plan.timestampUtc }
        });
      }

      for (const staleAch of staleAchievements) {
        const prevVm = parseVersionMapJson(staleAch.version_map);
        const nextVm = plan.nextEntityVersionMap(prevVm);
        statements.push({
          sql: `UPDATE achievements
                SET deleted_at = ?, updated_at = ?, updated_by_device = ?, version = ?, version_map = ?
                WHERE id = ?`,
          params: [
            plan.timestampUtc,
            plan.timestampUtc,
            plan.deviceId,
            Number(staleAch.version) + 1,
            JSON.stringify(nextVm),
            String(staleAch.id)
          ]
        });
        syncOperations.push({
          entityType: 'achievements',
          entityId: String(staleAch.id),
          opType: 'delete',
          baseVersionMap: prevVm,
          newVersionMap: nextVm,
          changedFields: { deleted_at: plan.timestampUtc }
        });
      }

      // 5. Persist exact live `user_progress`
      const levelSnapshot = computeLevelProgress(exactTotalXp);
      const progVm = plan.nextEntityVersionMap({});
      statements.push({
        sql: `INSERT INTO user_progress (
                id, total_xp, current_level, active_days_count, last_recalculated_at,
                created_at, updated_at, created_by_device, updated_by_device,
                version, version_map, deleted_at
              ) VALUES ('singleton_user_progress', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, NULL)
              ON CONFLICT(id) DO UPDATE SET
                total_xp = excluded.total_xp,
                current_level = excluded.current_level,
                active_days_count = excluded.active_days_count,
                last_recalculated_at = excluded.last_recalculated_at,
                updated_at = excluded.updated_at,
                updated_by_device = excluded.updated_by_device,
                version = user_progress.version + 1,
                version_map = excluded.version_map`,
        params: [
          levelSnapshot.totalXp,
          levelSnapshot.currentLevel,
          activeDaySet.size,
          plan.timestampUtc,
          plan.timestampUtc,
          plan.timestampUtc,
          plan.deviceId,
          plan.deviceId,
          JSON.stringify(progVm)
        ]
      });

      return ok({
        statements,
        syncOperations,
        result: {
          newEventsCount: toInsert.length + toRestoreOrUpdate.length,
          removedEventsCount: staleEvents.length
        }
      });
    });
  }

  public async getGrowthSummary(
    todayLocalDate: string = formatLocalDateOnly(),
    options?: { readonly skipReconcile?: boolean }
  ): Promise<Result<GrowthSummarySnapshot, AppError>> {
    if (!options?.skipReconcile) {
      await this.reconcileGrowthLedger();
    }

    const sevenDaysAgo = shiftDateDays(todayLocalDate, -6);

    const [xpRowsRes, eventsRes, achRes] = await Promise.all([
      this.adapter.query<{
        readonly domain_area: GrowthDomainArea;
        readonly xp_amount: number;
        readonly awarded_at: string;
        readonly metadata_json: string | null;
      }>(
        `SELECT xt.domain_area, xt.xp_amount, xt.awarded_at, ge.metadata_json
         FROM xp_transactions xt
         LEFT JOIN growth_events ge ON ge.id = xt.growth_event_id
         WHERE xt.deleted_at IS NULL`
      ),
      this.adapter.query<{ readonly occurred_at: string; readonly metadata_json: string | null }>(
        'SELECT occurred_at, metadata_json FROM growth_events WHERE deleted_at IS NULL'
      ),
      this.adapter.query(
        'SELECT * FROM achievements WHERE deleted_at IS NULL ORDER BY unlocked_at DESC'
      )
    ]);

    if (!xpRowsRes.ok) return err(xpRowsRes.error);

    const xpByDomain: Record<GrowthDomainArea, number> = {
      tasks: 0,
      academics: 0,
      placement_dsa: 0,
      fitness: 0,
      running: 0
    };
    let totalXp = 0;
    let xpToday = 0;
    let xpLast7Days = 0;

    for (const row of xpRowsRes.value) {
      const area = row.domain_area;
      const amt = Number(row.xp_amount);
      xpByDomain[area] += amt;
      totalXp += amt;
      const localDay = extractEventLocalDate(String(row.awarded_at), row.metadata_json);
      if (localDay >= sevenDaysAgo && localDay <= todayLocalDate) {
        xpLast7Days += amt;
      }
      if (localDay === todayLocalDate) {
        xpToday += amt;
      }
    }

    const activeDaySet = new Set<string>();
    const totalCompletedActivities = eventsRes.ok ? eventsRes.value.length : 0;
    if (eventsRes.ok) {
      for (const ev of eventsRes.value) {
        activeDaySet.add(extractEventLocalDate(String(ev.occurred_at), ev.metadata_json));
      }
    }

    const unlockedAchievements: AchievementRecord[] = achRes.ok
      ? achRes.value.map((row) => ({
          id: String(row['id']),
          achievementCode: String(row['achievement_code']),
          title: String(row['title']),
          description: String(row['description']),
          domainArea: String(row['domain_area']) as GrowthDomainArea,
          unlockedAt: String(row['unlocked_at'])
        }))
      : [];

    return ok({
      levelProgress: computeLevelProgress(totalXp),
      activeDaysCount: activeDaySet.size,
      xpToday,
      xpLast7Days,
      xpByDomain,
      unlockedAchievements,
      totalCompletedActivities
    });
  }

  public async listGrowthEventsPage(options?: {
    readonly cursor?: { readonly sortValue: string; readonly id: string } | null;
    readonly limit?: number;
  }): Promise<Result<KeysetPage<GrowthEventRecord>, AppError>> {
    const limit = Math.max(1, Math.min(options?.limit ?? 20, 100));
    const params: (string | number)[] = [];
    let where = 'deleted_at IS NULL';

    if (options?.cursor) {
      where += ' AND (occurred_at < ? OR (occurred_at = ? AND id < ?))';
      params.push(options.cursor.sortValue, options.cursor.sortValue, options.cursor.id);
    }
    params.push(limit + 1);

    const res = await this.adapter.query(
      `SELECT * FROM growth_events
       WHERE ${where}
       ORDER BY occurred_at DESC, id DESC
       LIMIT ?`,
      params
    );
    if (!res.ok) return err(res.error);

    const hasMore = res.value.length > limit;
    const rows = hasMore ? res.value.slice(0, limit) : res.value;
    const items = rows.map(mapGrowthEventRow);
    const last = items[items.length - 1];

    return ok({
      items,
      nextCursor: hasMore && last ? { sortValue: last.occurredAt, id: last.id } : null
    });
  }

  public async getCommandCentreSnapshot(
    todayLocalDate: string = formatLocalDateOnly(),
    options?: { readonly skipReconcile?: boolean }
  ): Promise<Result<CommandCentreSnapshot, AppError>> {
    const growthRes = await this.getGrowthSummary(todayLocalDate, options);
    if (!growthRes.ok) return err(growthRes.error);

    const sevenDaysAgo = shiftDateDays(todayLocalDate, -6);

    const [
      openTasksRes,
      openAcadRes,
      acadStatsRes,
      codingSessRes,
      dsaRes,
      fitnessRes,
      runningRes,
      weeklyEventsRes
    ] = await Promise.all([
      this.adapter.query(
        "SELECT id, title, category, due_date, priority, status, is_daily_focus, daily_focus_date FROM tasks WHERE deleted_at IS NULL AND status != 'completed' ORDER BY due_date ASC NULLS LAST, created_at DESC"
      ),
      this.adapter.query(
        `SELECT at.id, at.name, at.task_type, at.deadline_date, at.priority, at.status, s.name AS subject_name
         FROM academic_tasks at
         JOIN subjects s ON s.id = at.subject_id AND s.deleted_at IS NULL
         JOIN semesters sem ON sem.id = s.semester_id AND sem.deleted_at IS NULL
         WHERE at.deleted_at IS NULL AND at.status != 'completed'
         ORDER BY at.deadline_date ASC NULLS LAST`
      ),
      this.adapter.query<{
        readonly active_semesters: number;
        readonly pending_tasks: number;
        readonly completed_tasks: number;
      }>(`
        SELECT
          (SELECT COUNT(*) FROM semesters WHERE deleted_at IS NULL AND is_archived = 0) AS active_semesters,
          (SELECT COUNT(*) FROM academic_tasks at
             JOIN subjects s ON s.id = at.subject_id AND s.deleted_at IS NULL
             JOIN semesters sem ON sem.id = s.semester_id AND sem.deleted_at IS NULL
             WHERE at.deleted_at IS NULL AND at.status != 'completed') AS pending_tasks,
          (SELECT COUNT(*) FROM academic_tasks at
             JOIN subjects s ON s.id = at.subject_id AND s.deleted_at IS NULL
             JOIN semesters sem ON sem.id = s.semester_id AND sem.deleted_at IS NULL
             WHERE at.deleted_at IS NULL AND at.status = 'completed') AS completed_tasks
      `),
      this.adapter.query<{ readonly sessions: number; readonly minutes: number | null }>(
        'SELECT COUNT(*) AS sessions, SUM(duration_minutes) AS minutes FROM coding_sessions WHERE deleted_at IS NULL AND session_date >= ?',
        [sevenDaysAgo]
      ),
      this.adapter.query<{ readonly attempt_status: string; readonly c: number }>(
        'SELECT attempt_status, COUNT(*) AS c FROM coding_problems WHERE deleted_at IS NULL GROUP BY attempt_status'
      ),
      this.adapter.query<{
        readonly workouts_7d: number;
        readonly workouts_total: number;
        readonly distinct_ex: number;
      }>(
        `SELECT
          (SELECT COUNT(*) FROM workout_sessions WHERE deleted_at IS NULL AND completion_status = 'completed' AND session_date >= ?) AS workouts_7d,
          (SELECT COUNT(*) FROM workout_sessions WHERE deleted_at IS NULL AND completion_status = 'completed') AS workouts_total,
          (SELECT COUNT(DISTINCT ee.exercise_name_normalized)
             FROM exercise_entries ee
             JOIN workout_sessions ws ON ws.id = ee.workout_session_id AND ws.deleted_at IS NULL
             WHERE ee.deleted_at IS NULL) AS distinct_ex`,
        [sevenDaysAgo]
      ),
      this.adapter.query<{
        readonly run_date: string;
        readonly distance_km: number;
        readonly duration_seconds: number;
      }>(
        "SELECT run_date, distance_km, duration_seconds FROM running_sessions WHERE deleted_at IS NULL AND completion_status = 'completed'"
      ),
      this.adapter.query<{
        readonly occurred_at: string;
        readonly metadata_json: string | null;
        readonly xp: number | null;
      }>(
        `SELECT ge.occurred_at, ge.metadata_json, xt.xp_amount AS xp
         FROM growth_events ge
         LEFT JOIN xp_transactions xt ON xt.growth_event_id = ge.id AND xt.deleted_at IS NULL
         WHERE ge.deleted_at IS NULL`
      )
    ]);

    const dailyFocusTasks: CommandCentreTaskSummary[] = [];
    const tasksDueToday: CommandCentreTaskSummary[] = [];
    const overdueItems: CommandCentreTaskSummary[] = [];
    const upcomingDeadlines: CommandCentreTaskSummary[] = [];

    if (openTasksRes.ok) {
      for (const r of openTasksRes.value) {
        const due = r['due_date'] === null ? null : String(r['due_date']);
        const item: CommandCentreTaskSummary = {
          id: String(r['id']),
          title: String(r['title']),
          source: 'task',
          dueDate: due,
          priority: String(r['priority']),
          status: String(r['status']),
          subtitle: String(r['category'])
        };
        if (Number(r['is_daily_focus']) === 1) {
          dailyFocusTasks.push(item);
        }
        if (due === todayLocalDate) {
          tasksDueToday.push(item);
        } else if (due && due < todayLocalDate) {
          overdueItems.push(item);
        } else if (due && due > todayLocalDate) {
          upcomingDeadlines.push(item);
        }
      }
    }

    if (openAcadRes.ok) {
      for (const r of openAcadRes.value) {
        const due = r['deadline_date'] === null ? null : String(r['deadline_date']);
        const item: CommandCentreTaskSummary = {
          id: String(r['id']),
          title: String(r['name']),
          source: 'academic',
          dueDate: due,
          priority: String(r['priority']),
          status: String(r['status']),
          subtitle: `${String(r['subject_name'])} · ${String(r['task_type'])}`
        };
        if (due === todayLocalDate) {
          tasksDueToday.push(item);
        } else if (due && due < todayLocalDate) {
          overdueItems.push(item);
        } else if (due && due > todayLocalDate) {
          upcomingDeadlines.push(item);
        }
      }
    }

    upcomingDeadlines.sort((a, b) => (a.dueDate ?? '').localeCompare(b.dueDate ?? ''));

    let totalProblems = 0;
    let independentlySolved = 0;
    let assistedSolved = 0;
    let needsRevision = 0;
    if (dsaRes.ok) {
      for (const r of dsaRes.value) {
        const cnt = Number(r.c);
        totalProblems += cnt;
        if (r.attempt_status === 'independently_solved') independentlySolved = cnt;
        if (r.attempt_status === 'solved_with_assistance') assistedSolved = cnt;
        if (r.attempt_status === 'needs_revision') needsRevision = cnt;
      }
    }

    let runsLast7Days = 0;
    let distanceKmLast7Days = 0;
    let totalDistanceKm = 0;
    let totalRunSeconds = 0;
    if (runningRes.ok) {
      for (const r of runningRes.value) {
        const dist = Number(r.distance_km);
        const dur = Number(r.duration_seconds);
        totalDistanceKm += dist;
        totalRunSeconds += dur;
        if (String(r.run_date) >= sevenDaysAgo) {
          runsLast7Days += 1;
          distanceKmLast7Days += dist;
        }
      }
    }

    // Aggregate weekly activity strictly by local calendar date
    const weeklyMap = new Map<string, { c: number; xp: number }>();
    if (weeklyEventsRes.ok) {
      for (const r of weeklyEventsRes.value) {
        const localDay = extractEventLocalDate(String(r.occurred_at), r.metadata_json);
        if (localDay >= sevenDaysAgo && localDay <= todayLocalDate) {
          const prev = weeklyMap.get(localDay) ?? { c: 0, xp: 0 };
          prev.c += 1;
          prev.xp += Number(r.xp ?? 0);
          weeklyMap.set(localDay, prev);
        }
      }
    }

    const weeklyActivity = Array.from({ length: 7 }, (_, i) => {
      const date = shiftDateDays(todayLocalDate, i - 6);
      const entry = weeklyMap.get(date);
      return {
        date,
        label: date.slice(5),
        completedCount: entry?.c ?? 0,
        xpEarned: entry?.xp ?? 0
      };
    });

    const acadRow = acadStatsRes.ok ? acadStatsRes.value[0] : undefined;
    const fitRow = fitnessRes.ok ? fitnessRes.value[0] : undefined;
    const codingRow = codingSessRes.ok ? codingSessRes.value[0] : undefined;

    return ok({
      todayLocalDate,
      dailyFocusTasks,
      tasksDueToday,
      overdueItems,
      upcomingDeadlines: upcomingDeadlines.slice(0, 8),
      academicSummary: {
        activeSemesters: Number(acadRow?.active_semesters ?? 0),
        pendingTasks: Number(acadRow?.pending_tasks ?? 0),
        completedTasks: Number(acadRow?.completed_tasks ?? 0)
      },
      codingSummary: {
        sessionsLast7Days: Number(codingRow?.sessions ?? 0),
        minutesLast7Days: Number(codingRow?.minutes ?? 0),
        totalProblems,
        independentlySolved,
        assistedSolved,
        needsRevision
      },
      fitnessSummary: {
        workoutsLast7Days: Number(fitRow?.workouts_7d ?? 0),
        completedWorkoutsTotal: Number(fitRow?.workouts_total ?? 0),
        distinctExercises: Number(fitRow?.distinct_ex ?? 0)
      },
      runningSummary: {
        runsLast7Days,
        distanceKmLast7Days: Math.round(distanceKmLast7Days * 100) / 100,
        totalDistanceKm: Math.round(totalDistanceKm * 100) / 100,
        averagePaceSecPerKm:
          totalDistanceKm > 0 ? Math.round(totalRunSeconds / totalDistanceKm) : null
      },
      weeklyActivity,
      growth: growthRes.value
    });
  }

  public async getAnalyticsSnapshot(options?: {
    readonly skipReconcile?: boolean;
  }): Promise<Result<AnalyticsSnapshot, AppError>> {
    const growthRes = await this.getGrowthSummary(formatLocalDateOnly(), options);
    if (!growthRes.ok) return err(growthRes.error);

    const [tasksCompletedRes, acadDistRes, dsaDistRes, codingRes, workoutRes, runsRes] =
      await Promise.all([
        this.adapter.query<{ readonly completed_at: string | null; readonly updated_at: string }>(
          "SELECT completed_at, updated_at FROM tasks WHERE deleted_at IS NULL AND status = 'completed'"
        ),
        this.adapter.query<{ readonly status: string; readonly c: number }>(
          `SELECT at.status, COUNT(*) AS c
           FROM academic_tasks at
           JOIN subjects s ON s.id = at.subject_id AND s.deleted_at IS NULL
           JOIN semesters sem ON sem.id = s.semester_id AND sem.deleted_at IS NULL
           WHERE at.deleted_at IS NULL
           GROUP BY at.status`
        ),
        this.adapter.query<{ readonly attempt_status: string; readonly c: number }>(
          'SELECT attempt_status, COUNT(*) AS c FROM coding_problems WHERE deleted_at IS NULL GROUP BY attempt_status'
        ),
        this.adapter.query<{
          readonly session_date: string;
          readonly minutes: number;
          readonly sessions: number;
        }>(
          `SELECT session_date, SUM(duration_minutes) AS minutes, COUNT(*) AS sessions
           FROM coding_sessions
           WHERE deleted_at IS NULL
           GROUP BY session_date
           ORDER BY session_date ASC
           LIMIT 30`
        ),
        this.adapter.query<{
          readonly session_date: string;
          readonly workouts: number;
          readonly minutes: number;
        }>(
          `SELECT session_date, COUNT(*) AS workouts, SUM(duration_minutes) AS minutes
           FROM workout_sessions
           WHERE deleted_at IS NULL AND completion_status = 'completed'
           GROUP BY session_date
           ORDER BY session_date ASC
           LIMIT 30`
        ),
        this.adapter.query<{
          readonly run_date: string;
          readonly distance_km: number;
          readonly pace_seconds_per_km: number | null;
        }>(
          `SELECT run_date, distance_km, pace_seconds_per_km
           FROM running_sessions
           WHERE deleted_at IS NULL AND completion_status = 'completed'
           ORDER BY run_date ASC
           LIMIT 30`
        )
      ]);

    const acadLabels: Record<string, string> = {
      todo: 'To Do',
      in_progress: 'In Progress',
      completed: 'Completed'
    };
    const dsaLabels: Record<string, string> = {
      not_attempted: 'Not Attempted',
      attempted: 'Attempted',
      solved_with_assistance: 'Assisted',
      independently_solved: 'Independent',
      needs_revision: 'Needs Revision'
    };
    const domainLabels: Record<GrowthDomainArea, string> = {
      tasks: 'Tasks',
      academics: 'Academics',
      placement_dsa: 'DSA & Coding',
      fitness: 'Fitness',
      running: 'Running'
    };

    // Group completed tasks by local calendar date
    const tasksByLocalDay = new Map<string, number>();
    if (tasksCompletedRes.ok) {
      for (const r of tasksCompletedRes.value) {
        const day = toLocalCalendarDate(String(r.completed_at ?? r.updated_at));
        tasksByLocalDay.set(day, (tasksByLocalDay.get(day) ?? 0) + 1);
      }
    }
    const taskCompletionByDate = [...tasksByLocalDay.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(-30)
      .map(([date, completed]) => ({ date, completed }));

    return ok({
      taskCompletionByDate,
      academicStatusDistribution: acadDistRes.ok
        ? acadDistRes.value.map((r) => ({
            status: String(r.status),
            label: acadLabels[String(r.status)] ?? String(r.status),
            count: Number(r.c)
          }))
        : [],
      dsaMasteryBreakdown: dsaDistRes.ok
        ? dsaDistRes.value.map((r) => ({
            status: String(r.attempt_status),
            label: dsaLabels[String(r.attempt_status)] ?? String(r.attempt_status),
            count: Number(r.c)
          }))
        : [],
      codingActivityByDate: codingRes.ok
        ? codingRes.value.map((r) => ({
            date: String(r.session_date),
            minutes: Number(r.minutes),
            sessions: Number(r.sessions)
          }))
        : [],
      workoutFrequencyByDate: workoutRes.ok
        ? workoutRes.value.map((r) => ({
            date: String(r.session_date),
            workouts: Number(r.workouts),
            minutes: Number(r.minutes)
          }))
        : [],
      runningTrend: runsRes.ok
        ? runsRes.value.map((r) => ({
            date: String(r.run_date),
            distanceKm: Number(r.distance_km),
            paceMinPerKm:
              r.pace_seconds_per_km !== null
                ? Math.round((Number(r.pace_seconds_per_km) / 60) * 100) / 100
                : null
          }))
        : [],
      xpByDomain: (Object.keys(domainLabels) as GrowthDomainArea[]).map((domain) => ({
        domain,
        label: domainLabels[domain],
        xp: growthRes.value.xpByDomain[domain]
      }))
    });
  }
}
