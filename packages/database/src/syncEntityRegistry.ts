import type { SyncEntityType } from '@yggdrasil/validation';

export interface SyncEntityTableSpec {
  readonly tableName: SyncEntityType;
  readonly mutableColumns: readonly string[];
  readonly requiredCreateColumns: readonly string[];
  readonly dedupeUniqueColumn?: string;
}

export const SYNC_ENTITY_REGISTRY: Readonly<Record<SyncEntityType, SyncEntityTableSpec>> = {
  app_settings: {
    tableName: 'app_settings',
    mutableColumns: ['setting_key', 'setting_value_json', 'scope'],
    requiredCreateColumns: ['setting_key', 'setting_value_json']
  },
  semesters: {
    tableName: 'semesters',
    mutableColumns: ['name', 'start_date', 'end_date', 'is_active', 'is_archived', 'notes'],
    requiredCreateColumns: ['name']
  },
  subjects: {
    tableName: 'subjects',
    mutableColumns: ['semester_id', 'name', 'course_code', 'credits', 'notes'],
    requiredCreateColumns: ['semester_id', 'name']
  },
  academic_tasks: {
    tableName: 'academic_tasks',
    mutableColumns: [
      'subject_id',
      'name',
      'task_type',
      'status',
      'priority',
      'deadline_date',
      'completed_at',
      'notes'
    ],
    requiredCreateColumns: ['subject_id', 'name', 'task_type', 'status', 'priority']
  },
  coding_sessions: {
    tableName: 'coding_sessions',
    mutableColumns: ['name', 'session_date', 'category', 'duration_minutes', 'notes'],
    requiredCreateColumns: ['name', 'session_date', 'category', 'duration_minutes']
  },
  coding_problems: {
    tableName: 'coding_problems',
    mutableColumns: [
      'name',
      'url',
      'platform',
      'topic',
      'difficulty',
      'attempt_status',
      'attempted_date',
      'solved_date',
      'time_taken_minutes',
      'attempts_count',
      'approach',
      'time_complexity',
      'space_complexity',
      'next_revision_date',
      'confidence_level',
      'notes'
    ],
    requiredCreateColumns: ['name', 'difficulty', 'attempt_status']
  },
  session_problems: {
    tableName: 'session_problems',
    mutableColumns: ['session_id', 'problem_id', 'session_outcome', 'duration_minutes', 'notes'],
    requiredCreateColumns: ['session_id', 'problem_id']
  },
  workout_sessions: {
    tableName: 'workout_sessions',
    mutableColumns: [
      'session_date',
      'workout_type',
      'duration_minutes',
      'completion_status',
      'body_weight_kg',
      'notes',
      'completed_at'
    ],
    requiredCreateColumns: ['session_date', 'workout_type', 'duration_minutes', 'completion_status']
  },
  exercise_entries: {
    tableName: 'exercise_entries',
    mutableColumns: [
      'workout_session_id',
      'exercise_name',
      'exercise_name_normalized',
      'sort_order',
      'sets',
      'reps',
      'weight_kg',
      'rpe',
      'notes'
    ],
    requiredCreateColumns: [
      'workout_session_id',
      'exercise_name',
      'exercise_name_normalized',
      'sets',
      'reps'
    ]
  },
  running_sessions: {
    tableName: 'running_sessions',
    mutableColumns: [
      'run_date',
      'duration_seconds',
      'distance_km',
      'pace_seconds_per_km',
      'completion_status',
      'notes',
      'completed_at'
    ],
    requiredCreateColumns: ['run_date', 'duration_seconds', 'distance_km', 'completion_status']
  },
  tasks: {
    tableName: 'tasks',
    mutableColumns: [
      'title',
      'category',
      'due_date',
      'priority',
      'status',
      'is_daily_focus',
      'daily_focus_date',
      'completed_at',
      'notes'
    ],
    requiredCreateColumns: ['title', 'priority', 'status']
  },
  growth_events: {
    tableName: 'growth_events',
    mutableColumns: [
      'dedupe_key',
      'event_type',
      'source_entity_type',
      'source_entity_id',
      'occurred_at',
      'summary',
      'metadata_json'
    ],
    requiredCreateColumns: [
      'dedupe_key',
      'event_type',
      'source_entity_type',
      'source_entity_id',
      'occurred_at',
      'summary'
    ],
    dedupeUniqueColumn: 'dedupe_key'
  },
  xp_transactions: {
    tableName: 'xp_transactions',
    mutableColumns: ['growth_event_id', 'dedupe_key', 'xp_amount', 'domain_area', 'awarded_at'],
    requiredCreateColumns: [
      'growth_event_id',
      'dedupe_key',
      'xp_amount',
      'domain_area',
      'awarded_at'
    ],
    dedupeUniqueColumn: 'dedupe_key'
  },
  achievements: {
    tableName: 'achievements',
    mutableColumns: [
      'achievement_code',
      'title',
      'description',
      'domain_area',
      'unlocked_at',
      'source_growth_event_id'
    ],
    requiredCreateColumns: [
      'achievement_code',
      'title',
      'description',
      'domain_area',
      'unlocked_at'
    ],
    dedupeUniqueColumn: 'achievement_code'
  },
  user_progress: {
    tableName: 'user_progress',
    mutableColumns: ['total_xp', 'current_level', 'active_days_count', 'last_recalculated_at'],
    requiredCreateColumns: ['total_xp', 'current_level', 'active_days_count', 'last_recalculated_at']
  }
};

export function isSupportedSyncEntityType(value: string): value is SyncEntityType {
  return Object.prototype.hasOwnProperty.call(SYNC_ENTITY_REGISTRY, value);
}

export function isValidSqlValue(value: unknown): value is string | number | null {
  return (
    value === null ||
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value))
  );
}

/**
 * Normalizes `changed_fields` payloads so both flat `{ col: value }` (from create/delete/resolve)
 * and diff objects `{ col: { old, new } }` (from `computeFieldDelta` on update) unwrap cleanly
 * to their target SQLite column values.
 */
export function normalizeChangedFieldsPayload(
  raw: Record<string, unknown>
): Record<string, unknown> {
  const normalized: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(raw)) {
    if (
      typeof val === 'object' &&
      val !== null &&
      !Array.isArray(val) &&
      'new' in val &&
      'old' in val
    ) {
      normalized[key] = (val as { readonly new: unknown }).new;
    } else {
      normalized[key] = val;
    }
  }
  return normalized;
}

export function validateChangedFieldsPayload(
  entityType: SyncEntityType,
  opType: string,
  changedFields: Record<string, unknown>
): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const spec = SYNC_ENTITY_REGISTRY[entityType];
  const allowed = new Set<string>([...spec.mutableColumns, 'deleted_at']);

  for (const [key, val] of Object.entries(changedFields)) {
    if (!allowed.has(key)) {
      return { ok: false, reason: `Column "${key}" is not allowed on table "${entityType}".` };
    }
    if (!isValidSqlValue(val)) {
      return { ok: false, reason: `Column "${key}" has unsupported value type.` };
    }
  }

  if (opType === 'create') {
    for (const reqCol of spec.requiredCreateColumns) {
      if (!(reqCol in changedFields) || changedFields[reqCol] === undefined) {
        return {
          ok: false,
          reason: `Create operation on "${entityType}" is missing required column "${reqCol}".`
        };
      }
    }
  }

  return { ok: true };
}
