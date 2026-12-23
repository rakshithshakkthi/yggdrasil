# YGGDRASIL — LOCAL DATABASE SCHEMA (`DATABASE_SCHEMA.md`)

**Status:** Milestone M0 Baseline Specification  
**Engine:** SQLite 3 (WAL journal mode, `PRAGMA foreign_keys = ON`, `PRAGMA synchronous = NORMAL`, `PRAGMA busy_timeout = 5000`)  
**Isolation Policy:** Each device maintains its own independent SQLite database. Raw `.sqlite` files are never copied between devices for synchronisation.

---

## 1. Core Database Conventions

1. **Primary Keys:** Locally generated UUIDv7 strings (`TEXT PRIMARY KEY`, 36-char canonical lowercase UUID). UUIDv7 provides chronological B-tree locality while remaining globally collision-free offline across disconnected devices.
2. **Synchronisable Entity Metadata:** Every user-data table that participates in device-to-device synchronisation includes the canonical seven-column metadata block plus causal tracking:
   - `id TEXT PRIMARY KEY`
   - `created_at TEXT NOT NULL` (UTC ISO-8601 `YYYY-MM-DDTHH:mm:ss.sssZ`)
   - `updated_at TEXT NOT NULL` (UTC ISO-8601)
   - `created_by_device TEXT NOT NULL` (Device UUID)
   - `updated_by_device TEXT NOT NULL` (Device UUID)
   - `version INTEGER NOT NULL DEFAULT 1` (Monotonic entity revision counter)
   - `version_map TEXT NOT NULL DEFAULT '{}'` (JSON map `{ [device_uuid]: last_entity_op_seq }` for exact causal conflict detection)
   - `deleted_at TEXT NULL` (UTC ISO-8601 soft-delete tombstone; `NULL` = active)
3. **Date-Only vs Timestamp Columns:** Calendar dates (`deadline_date`, `session_date`, `run_date`, `due_date`, `next_revision_date`) use `TEXT` validated to `YYYY-MM-DD` to avoid timezone-shift off-by-one bugs.
4. **Soft Deletion & Foreign Keys:** Because synchronisable parent records (e.g., `semesters`, `subjects`, `workout_sessions`, `coding_sessions`) use `deleted_at` tombstones rather than immediate physical `DELETE` statements, application service transactions cascade soft-deletes (`deleted_at = <now>`) to dependent child records within the same transaction and emit corresponding child tombstones into `sync_changes`. Physical purge occurs only in the coordinated Tombstone Garbage Collector after mutual acknowledgement and retention expiry.

---

## 2. Migration Architecture

Managed by `MigrationManager` in `packages/database`:
- Table `schema_migrations`:
  ```sql
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum_sha256 TEXT NOT NULL,
    applied_at TEXT NOT NULL
  );
  ```
- Each migration (`001_initial_schema.sql`, `002_...`) runs inside an exclusive SQLite transaction.
- Before applying new migrations on startup (after version 1), `MigrationManager` creates a local rollback copy (`pre_migration_v<N>.sqlite`) and verifies `checksum_sha256` of already-applied migrations to detect accidental schema tampering.

---

## 3. Complete Table Specifications

### 3.1 Device, Settings & Synchronisation Tables

#### `local_identity` (Device-local, never synced directly)
Stores this device's identity metadata (private keys live in macOS Keychain / Android Keystore, never in SQLite).
```sql
CREATE TABLE local_identity (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  device_id TEXT NOT NULL,
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('macos', 'android')),
  cert_pem TEXT NOT NULL,
  cert_fingerprint_sha256 TEXT NOT NULL,
  next_local_seq INTEGER NOT NULL DEFAULT 1 CHECK (next_local_seq >= 1),
  last_hlc TEXT NOT NULL,
  created_at TEXT NOT NULL
);
```

#### `devices` (Authorised device registry — maximum 2 authorised devices: self + 1 peer)
```sql
CREATE TABLE devices (
  id TEXT PRIMARY KEY, -- device_id UUID
  device_name TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('macos', 'android')),
  is_self INTEGER NOT NULL DEFAULT 0 CHECK (is_self IN (0, 1)),
  cert_pem TEXT NOT NULL,
  cert_fingerprint_sha256 TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('authorised', 'revoked')),
  last_known_ip TEXT NULL,
  last_known_port INTEGER NULL CHECK (last_known_port IS NULL OR (last_known_port BETWEEN 1024 AND 65535)),
  paired_at TEXT NOT NULL,
  revoked_at TEXT NULL,
  last_sync_at TEXT NULL,
  updated_at TEXT NOT NULL
);
```

#### `sync_changes` (Append-only local & received operation log)
Committed in the **same transaction** as every synchronisable entity mutation.
```sql
CREATE TABLE sync_changes (
  op_id TEXT PRIMARY KEY, -- UUIDv7 unique operation identifier (idempotency key)
  device_id TEXT NOT NULL, -- Authoring device UUID
  device_seq INTEGER NOT NULL CHECK (device_seq >= 1),
  hlc TEXT NOT NULL, -- Hybrid Logical Clock timestamp
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op_type TEXT NOT NULL CHECK (op_type IN ('create', 'update', 'delete', 'resolve_conflict')),
  base_version_map TEXT NOT NULL, -- JSON causal version vector prior to mutation
  new_version_map TEXT NOT NULL,  -- JSON causal version vector after mutation
  changed_fields TEXT NOT NULL,   -- JSON payload of changed fields { field: { old, new } } or entity snapshot
  created_at TEXT NOT NULL,
  applied_at TEXT NOT NULL,
  UNIQUE (device_id, device_seq)
);

CREATE INDEX idx_sync_changes_device_seq ON sync_changes (device_id, device_seq);
CREATE INDEX idx_sync_changes_entity ON sync_changes (entity_type, entity_id, hlc);
```

#### `sync_acknowledgements`
Tracks contiguous operation sequences received and applied per device so interrupted transfers resume cleanly and tombstones are never pruned prematurely.
```sql
CREATE TABLE sync_acknowledgements (
  peer_device_id TEXT NOT NULL REFERENCES devices(id),
  origin_device_id TEXT NOT NULL,
  acked_seq INTEGER NOT NULL DEFAULT 0 CHECK (acked_seq >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (peer_device_id, origin_device_id)
);
```

#### `sync_conflicts`
Stores unresolved and historical field-level or edit-vs-delete conflicts.
```sql
CREATE TABLE sync_conflicts (
  id TEXT PRIMARY KEY,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  conflict_type TEXT NOT NULL CHECK (conflict_type IN ('concurrent_field_edit', 'edit_vs_delete', 'incompatible_operation')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
  trigger_op_id TEXT NOT NULL REFERENCES sync_changes(op_id),
  local_device_id TEXT NOT NULL,
  remote_device_id TEXT NOT NULL,
  local_timestamp TEXT NOT NULL,
  remote_timestamp TEXT NOT NULL,
  conflicting_fields_json TEXT NOT NULL, -- JSON { fieldName: { macbookValue, androidValue, macbookTs, androidTs } }
  local_snapshot_json TEXT NOT NULL,
  remote_snapshot_json TEXT NOT NULL,
  resolution_choice TEXT NULL CHECK (resolution_choice IS NULL OR resolution_choice IN ('keep_macos', 'keep_android', 'custom_merge', 'confirm_delete', 'restore_edited')),
  resolved_by_op_id TEXT NULL,
  resolved_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_sync_conflicts_status ON sync_conflicts (status, created_at DESC);
CREATE INDEX idx_sync_conflicts_entity ON sync_conflicts (entity_type, entity_id);
```

#### `sync_sessions`
Audit history of synchronisation runs (no private note contents logged).
```sql
CREATE TABLE sync_sessions (
  id TEXT PRIMARY KEY,
  peer_device_id TEXT NOT NULL REFERENCES devices(id),
  direction TEXT NOT NULL CHECK (direction IN ('initiated', 'accepted')),
  transport_mode TEXT NOT NULL CHECK (transport_mode IN ('mdns', 'manual_ip')),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'interrupted', 'failed')),
  ops_sent INTEGER NOT NULL DEFAULT 0,
  ops_received INTEGER NOT NULL DEFAULT 0,
  conflicts_created INTEGER NOT NULL DEFAULT 0,
  error_code TEXT NULL,
  error_summary TEXT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT NULL
);

CREATE INDEX idx_sync_sessions_started ON sync_sessions (started_at DESC);
```

#### `app_settings`
Stores user preferences (some device-local like `auto_sync_on_lan`, some synchronisable like `weekly_workout_structure` or `gamification_enabled`).
```sql
CREATE TABLE app_settings (
  id TEXT PRIMARY KEY, -- deterministic key slug e.g. 'pref.quotations_enabled', 'fitness.weekly_structure'
  setting_key TEXT NOT NULL UNIQUE,
  setting_value_json TEXT NOT NULL,
  scope TEXT NOT NULL CHECK (scope IN ('synced', 'device_local')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);
```

---

### 3.2 Academics Module Tables

#### `semesters`
```sql
CREATE TABLE semesters (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  start_date TEXT NULL, -- YYYY-MM-DD
  end_date TEXT NULL,   -- YYYY-MM-DD
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_semesters_active ON semesters (deleted_at, is_archived, is_active);
```

#### `subjects`
```sql
CREATE TABLE subjects (
  id TEXT PRIMARY KEY,
  semester_id TEXT NOT NULL REFERENCES semesters(id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  course_code TEXT NOT NULL DEFAULT '',
  credits REAL NOT NULL DEFAULT 0 CHECK (credits >= 0 AND credits <= 30),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_subjects_semester ON subjects (semester_id, deleted_at);
```

#### `academic_tasks`
```sql
CREATE TABLE academic_tasks (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  task_type TEXT NOT NULL CHECK (task_type IN ('assignment', 'exam', 'quiz', 'lab', 'project', 'reading', 'other')),
  status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'completed')),
  priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  deadline_date TEXT NULL, -- YYYY-MM-DD
  completed_at TEXT NULL,  -- UTC ISO-8601 when status = 'completed'
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_academic_tasks_subject ON academic_tasks (subject_id, deleted_at, status);
CREATE INDEX idx_academic_tasks_deadline ON academic_tasks (deleted_at, status, deadline_date);
```

---

### 3.3 Placement & DSA Module Tables

#### `coding_sessions`
```sql
CREATE TABLE coding_sessions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  session_date TEXT NOT NULL, -- YYYY-MM-DD
  category TEXT NOT NULL CHECK (category IN ('dsa', 'mock_interview', 'contest', 'system_design', 'cs_fundamentals', 'project', 'other')),
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 1440),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_coding_sessions_date ON coding_sessions (deleted_at, session_date DESC, id DESC);
```

#### `coding_problems`
Explicitly distinguishes `not_attempted`, `attempted`, `solved_with_assistance`, `independently_solved`, and `needs_revision` (never conflating completion with independent mastery).
```sql
CREATE TABLE coding_problems (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  url TEXT NOT NULL DEFAULT '',
  platform TEXT NOT NULL DEFAULT '', -- e.g. LeetCode, Codeforces, AtCoder, CSES, Custom
  topic TEXT NOT NULL DEFAULT '',
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard', 'unrated')),
  attempt_status TEXT NOT NULL CHECK (attempt_status IN (
    'not_attempted',
    'attempted',
    'solved_with_assistance',
    'independently_solved',
    'needs_revision'
  )),
  attempted_date TEXT NULL,     -- YYYY-MM-DD
  solved_date TEXT NULL,        -- YYYY-MM-DD
  time_taken_minutes INTEGER NULL CHECK (time_taken_minutes IS NULL OR (time_taken_minutes >= 0 AND time_taken_minutes <= 1440)),
  attempts_count INTEGER NOT NULL DEFAULT 0 CHECK (attempts_count >= 0),
  approach TEXT NOT NULL DEFAULT '',
  time_complexity TEXT NOT NULL DEFAULT '',
  space_complexity TEXT NOT NULL DEFAULT '',
  next_revision_date TEXT NULL, -- YYYY-MM-DD
  confidence_level INTEGER NULL CHECK (confidence_level IS NULL OR (confidence_level BETWEEN 1 AND 5)),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_coding_problems_status ON coding_problems (deleted_at, attempt_status, next_revision_date);
CREATE INDEX idx_coding_problems_topic ON coding_problems (deleted_at, topic, difficulty);
CREATE INDEX idx_coding_problems_updated ON coding_problems (deleted_at, updated_at DESC, id DESC);
```

#### `session_problems` (Many-to-Many join table, independently synchronisable with UUID PK)
```sql
CREATE TABLE session_problems (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES coding_sessions(id),
  problem_id TEXT NOT NULL REFERENCES coding_problems(id),
  session_outcome TEXT NULL CHECK (session_outcome IS NULL OR session_outcome IN (
    'attempted',
    'solved_with_assistance',
    'independently_solved',
    'revised'
  )),
  duration_minutes INTEGER NULL CHECK (duration_minutes IS NULL OR duration_minutes >= 0),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL,
  UNIQUE (session_id, problem_id)
);

CREATE INDEX idx_session_problems_session ON session_problems (session_id, deleted_at);
CREATE INDEX idx_session_problems_problem ON session_problems (problem_id, deleted_at);
```

---

### 3.4 Fitness & Running Module Tables

*(Note: Editable weekly workout structure defaults to Mon: Push, Tue: Pull, Wed: Legs + Abs, Thu: Recovery, Fri: Push, Sat: Pull, Sun: Mandatory one-hour run, persisted as a structured JSON document under `app_settings.setting_key = 'fitness.weekly_structure'` so edits synchronise across devices.)*

#### `workout_sessions`
```sql
CREATE TABLE workout_sessions (
  id TEXT PRIMARY KEY,
  session_date TEXT NOT NULL, -- YYYY-MM-DD
  workout_type TEXT NOT NULL CHECK (length(trim(workout_type)) > 0), -- Freeform e.g. Push, Pull, Legs + Abs, Upper, Mobility
  duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0 AND duration_minutes <= 1440),
  completion_status TEXT NOT NULL CHECK (completion_status IN ('planned', 'in_progress', 'completed', 'partial')),
  body_weight_kg REAL NULL CHECK (body_weight_kg IS NULL OR (body_weight_kg > 0 AND body_weight_kg <= 500)),
  notes TEXT NOT NULL DEFAULT '',
  completed_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_workout_sessions_date ON workout_sessions (deleted_at, session_date DESC, id DESC);
```

#### `exercise_entries`
Unconstrained dynamic exercises (no fixed catalogue); normalized exercise lookup for personal bests and historical comparisons uses `lower(trim(exercise_name))`.
```sql
CREATE TABLE exercise_entries (
  id TEXT PRIMARY KEY,
  workout_session_id TEXT NOT NULL REFERENCES workout_sessions(id),
  exercise_name TEXT NOT NULL CHECK (length(trim(exercise_name)) > 0),
  exercise_name_normalized TEXT NOT NULL CHECK (length(trim(exercise_name_normalized)) > 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  sets INTEGER NOT NULL CHECK (sets > 0 AND sets <= 100),
  reps INTEGER NOT NULL CHECK (reps >= 0 AND reps <= 1000),
  weight_kg REAL NOT NULL DEFAULT 0 CHECK (weight_kg >= 0 AND weight_kg <= 1500),
  rpe REAL NULL CHECK (rpe IS NULL OR (rpe >= 1.0 AND rpe <= 10.0)),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_exercise_entries_session ON exercise_entries (workout_session_id, deleted_at, sort_order);
CREATE INDEX idx_exercise_entries_history ON exercise_entries (exercise_name_normalized, deleted_at, weight_kg DESC);
```

#### `running_sessions`
Pace (`pace_seconds_per_km`) is deterministically computed from `duration_seconds / distance_km` when `distance_km > 0`.
```sql
CREATE TABLE running_sessions (
  id TEXT PRIMARY KEY,
  run_date TEXT NOT NULL, -- YYYY-MM-DD
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds > 0 AND duration_seconds <= 86400),
  distance_km REAL NOT NULL CHECK (distance_km >= 0 AND distance_km <= 500),
  pace_seconds_per_km REAL NULL CHECK (pace_seconds_per_km IS NULL OR pace_seconds_per_km > 0),
  completion_status TEXT NOT NULL CHECK (completion_status IN ('planned', 'completed', 'partial')),
  notes TEXT NOT NULL DEFAULT '',
  completed_at TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_running_sessions_date ON running_sessions (deleted_at, run_date DESC, id DESC);
```

---

### 3.5 Central Tasks & Daily Focus Tables

#### `tasks`
```sql
CREATE TABLE tasks (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  category TEXT NOT NULL DEFAULT 'general',
  due_date TEXT NULL, -- YYYY-MM-DD
  priority TEXT NOT NULL CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  status TEXT NOT NULL CHECK (status IN ('todo', 'in_progress', 'completed')),
  is_daily_focus INTEGER NOT NULL DEFAULT 0 CHECK (is_daily_focus IN (0, 1)),
  daily_focus_date TEXT NULL, -- YYYY-MM-DD when pinned to Command Centre Daily Focus
  completed_at TEXT NULL,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_tasks_views ON tasks (deleted_at, status, due_date, priority);
CREATE INDEX idx_tasks_completed ON tasks (deleted_at, status, completed_at DESC, id DESC);
CREATE INDEX idx_tasks_focus ON tasks (deleted_at, is_daily_focus, daily_focus_date);
```

---

### 3.6 Growth Module Tables

Designed so **duplicate XP awards are structurally impossible**, even if two devices mark the same task or session completed concurrently offline!

#### `growth_events` & `xp_transactions`
By enforcing a deterministic idempotency key `dedupe_key` (e.g., `task_completed:<task_id>`, `academic_task_completed:<id>`, `problem_independently_solved:<id>`, `workout_completed:<id>`, `run_completed:<id>`), completing an item twice or syncing concurrent completions across two devices never double-awards XP.

```sql
CREATE TABLE growth_events (
  id TEXT PRIMARY KEY,
  dedupe_key TEXT NOT NULL UNIQUE, -- Deterministic key per real completed activity
  event_type TEXT NOT NULL CHECK (event_type IN (
    'task_completed',
    'academic_task_completed',
    'coding_session_completed',
    'problem_solved_assisted',
    'problem_solved_independent',
    'problem_revised',
    'workout_completed',
    'run_completed',
    'personal_best_achieved'
  )),
  source_entity_type TEXT NOT NULL,
  source_entity_id TEXT NOT NULL,
  occurred_at TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_growth_events_chronological ON growth_events (deleted_at, occurred_at DESC, id DESC);

CREATE TABLE xp_transactions (
  id TEXT PRIMARY KEY,
  growth_event_id TEXT NOT NULL UNIQUE REFERENCES growth_events(id),
  dedupe_key TEXT NOT NULL UNIQUE,
  xp_amount INTEGER NOT NULL CHECK (xp_amount > 0), -- Zero penalties: no negative missed-day punishments
  domain_area TEXT NOT NULL CHECK (domain_area IN ('academics', 'placement_dsa', 'fitness', 'running', 'tasks')),
  awarded_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE INDEX idx_xp_transactions_awarded ON xp_transactions (deleted_at, awarded_at DESC);

CREATE TABLE achievements (
  id TEXT PRIMARY KEY,
  achievement_code TEXT NOT NULL UNIQUE, -- Deterministic milestone code e.g. 'dsa.independent_10', 'run.hour_completed'
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  domain_area TEXT NOT NULL,
  unlocked_at TEXT NOT NULL,
  source_growth_event_id TEXT NULL REFERENCES growth_events(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);

CREATE TABLE user_progress (
  id TEXT PRIMARY KEY CHECK (id = 'singleton_user_progress'),
  total_xp INTEGER NOT NULL DEFAULT 0 CHECK (total_xp >= 0),
  current_level INTEGER NOT NULL DEFAULT 1 CHECK (current_level >= 1),
  active_days_count INTEGER NOT NULL DEFAULT 0 CHECK (active_days_count >= 0),
  last_recalculated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  created_by_device TEXT NOT NULL,
  updated_by_device TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  version_map TEXT NOT NULL DEFAULT '{}',
  deleted_at TEXT NULL
);
```
*(Note: `user_progress` is always deterministically recomputable as `SELECT COALESCE(SUM(xp_amount), 0) FROM xp_transactions WHERE deleted_at IS NULL`, eliminating any drift during multi-device sync merges!)*

---

## 4. Cursor-Based Pagination Indexes for Infinite Scrolling

Every chronological feed required by Part 9.1 (`growth_events`, completed `tasks`, `coding_sessions` / `coding_problems`, `workout_sessions`, `running_sessions`, `achievements`) uses **keyset cursor pagination** rather than `OFFSET`:

```sql
-- Example keyset query for workout history (zero duplicates even when new items are inserted):
SELECT *
FROM workout_sessions
WHERE deleted_at IS NULL
  AND (session_date < :cursor_date OR (session_date = :cursor_date AND id < :cursor_id))
ORDER BY session_date DESC, id DESC
LIMIT :page_size;
```
Composite `(deleted_at, <date_or_timestamp> DESC, id DESC)` indexes guarantee $O(\log N)$ seek speed and stable ordering across thousands of historical records.
