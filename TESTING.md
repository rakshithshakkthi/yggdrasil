# YGGDRASIL — TESTING & QUALITY ASSURANCE STRATEGY (`TESTING.md`)

**Status:** Milestone M0 Baseline Specification  
**Core Rule:** No feature may be marked *"Tested and verified"* in `IMPLEMENTATION_STATUS.md` without automated test coverage and concrete execution evidence.

---

## 1. Five-Tier Verification Pyramid

```mermaid
flowchart TD
    T5["Tier 5: Native Target & Cross-Device Validation\nPackaged macOS .app/.dmg + Android .apk | Offline Flight-Mode | LAN mTLS Sync"]
    T4["Tier 4: Responsive Browser & UI E2E (Playwright)\n360px, 390px, 430px, 768px, 1280px, 1440px+ | Zero Horizontal Overflow | Reduced Motion"]
    T3["Tier 3: Multi-Node Integration Suite (Vitest + Dual Real SQLite)\n2 Independent SQLite DBs + mTLS Sync + Interruption + Conflict Resolution + .yggbak Restore"]
    T2["Tier 2: Database & Repository Contract Tests (Vitest + better-sqlite3 / Rust / Kotlin)\nMigrations, Foreign Keys, Atomic Batch Rollbacks, Tombstones, Keyset Pagination, 10k+ Rows"]
    T1["Tier 1: Pure Domain & Validation Unit Tests (Vitest)\nZod Schemas, XP Deduplication, Pace Math, HLC, Causal Version Maps, 3-Way Field Diff"]

    T1 --> T2 --> T3 --> T4 --> T5
```

---

## 2. Test Coverage Matrix by Milestone & Subsystem

### 2.1 Unit Tests (`packages/shared`, `packages/validation`, `packages/domain`, `packages/sync`)
- **Validation (`Zod`):** Positive durations, non-negative distances (`0..500 km`), valid weights (`0..1500 kg`), RPE (`1.0..10.0`), calendar dates (`YYYY-MM-DD` rejecting invalid leap days like `2026-02-29`), enum statuses, and non-empty trimmed names.
- **Growth & XP Engine:**
  - Zero XP awarded on task/problem/workout *creation* (`todo` / `planned` / `not_attempted`).
  - Exact XP awarded only on genuine completion transitions.
  - Idempotency: toggling a task `completed -> todo -> completed` or syncing duplicate completion events never double-awards XP (`dedupe_key` invariant).
  - Zero missed-day penalties or streak-loss deductions.
  - Gamification toggle (`disabled` hides XP/level surfaces while preserving raw activity records).
- **Fitness & Running Math:**
  - Derived pace accuracy (`duration_seconds / distance_km` -> `mm:ss /km`), division-by-zero handling when `distance_km == 0`.
  - Exercise personal best detection across sets, weights, and normalized names (`"Bench Press"` vs `" bench press "`).
- **Date & Timezone Safety:**
  - Verifies date-only academic deadlines (`2026-12-21`) never shift to `2026-12-20` across UTC-8, UTC+0, and UTC+5:30 (`Asia/Kolkata`).
- **Causal Sync Pure Logic:**
  - HLC monotonicity under backward wall-clock jumps and peer clock skew.
  - Version map dominance ($V_A \ge V_B$) vs concurrency ($V_A \parallel V_B$).
  - 3-way field diff: disjoint fields auto-merge, identical concurrent values auto-merge, conflicting same-field values emit `concurrent_field_edit`, edit vs delete emits `edit_vs_delete`.

### 2.2 Database & Adapter Tests (`packages/database`, Rust `cargo test`, Kotlin JUnit)
- **Migrations:** Clean schema bootstrap from empty DB, checksum verification, idempotent re-run on startup, rollback on malformed migration.
- **Foreign Keys:** Rejecting `academic_tasks` referencing non-existent `subject_id`, rejecting `exercise_entries` referencing non-existent `workout_session_id`.
- **Atomicity & Rollback:**
  - Simulating a failure on the 4th exercise entry of a workout session creation and asserting **zero** rows were committed to `workout_sessions`, `exercise_entries`, or `sync_changes`.
  - Asserting every repository create/update/delete commits both the entity row and `sync_changes` row in one transaction.
- **Large Dataset & Pagination Performance:**
  - Seeding `10,000` chronological `growth_events` / tasks / workouts and verifying keyset cursor pagination returns contiguous pages with **0 duplicates**, **0 skipped rows**, and query execution `< 15ms`.

### 2.3 Synchronisation & Backup Integration Tests (`tests/integration`)
Instantiates two isolated real SQLite databases (`macbook.sqlite` and `android.sqlite`) connected over an in-process and loopback TLS 1.3 mTLS channel to test all 15 mandatory scenarios from Directive Part 4.11:
1. First-time pairing (valid token, expired token rejection, wrong fingerprint MITM rejection, 3rd-device rejection).
2. Empty database synchronisation.
3. One-way changes (MacBook -> Android).
4. Two-way changes (MacBook <-> Android across all modules).
5. Duplicate operations replay (re-sending already-applied batch produces zero duplicate rows or XP).
6. Interrupted network transfer mid-batch stream (drop socket after batch 2 of 5 -> reconnect -> verify clean resume from batch 3).
7. Simulated app termination mid-sync (rollback uncommitted interactive transaction -> restart -> verify DB integrity & clean retry).
8. Device reconnection after prolonged offline divergence (`500+` offline ops per side).
9. Concurrent disjoint-field edits on the same record (automatic lossless merge).
10. Concurrent same-field edits on the same record (`sync_conflicts` created on both devices -> user resolution -> second sync converges both devices).
11. Concurrent edit-vs-delete conflict (edited data preserved + surfaced -> resolution propagates).
12. Soft-delete tombstone propagation & 90-day ack-gated GC safety.
13. Large history exchange (`5,000+` operations paged in `200`-op chunks).
14. Peer revocation enforcement (`403 DEVICE_REVOKED` on reconnect attempt).
15. `.yggbak` encrypted backup creation, wrong-passphrase rejection, bit-flip AAD header tamper rejection, bit-flip ciphertext tamper rejection, and 8-stage verified restore + automatic rollback on simulated corrupt target.

### 2.4 UI, Accessibility & Responsive Tests (Playwright — `tests/e2e`)
Tested systematically across **six mandatory viewport profiles** on **every major screen** (Command Centre, Academics, Placement & DSA, Fitness & Running, Tasks, Growth, Analytics, Settings & Conflict Resolution):

| Profile | Viewport (`W × H`) | Layout Shell Expected |
| :--- | :--- | :--- |
| **Compact Android** | `360 × 800` | Mobile bottom navigation, single-column cards, touch targets `>= 44×44px`, zero horizontal scroll |
| **Standard Android** | `390 × 844` | Mobile bottom navigation, drawer/sheet forms, responsive chart container |
| **Large Android** | `430 × 932` | Mobile bottom navigation, comfortable thumb reach, safe-area padding |
| **Tablet** | `768 × 1024` | Adaptive navigation rail / 2-column grid |
| **MacBook Air M2 Default** | `1280 × 832` / `1470 × 956` | Dedicated Obsidian sidebar, multi-column Command Centre, keyboard shortcuts |
| **Large External Display** | `1728 × 1117` | Max-width centered content container (`1440px`), balanced editorial proportions |

**Automated Playwright Assertions on Every Screen & Viewport:**
- `document.documentElement.scrollWidth <= window.innerWidth` (strict **zero horizontal overflow** invariant).
- Zero emoji characters (`/\p{Extended_Pictographic}/u` scan across rendered DOM text).
- Zero external network requests (`page.on('request', ...)` fails the test if any request targets a non-local URL!).
- Form validation error states, loading skeletons, empty states (with quotation toggle respected), search, filters, and infinite-scroll cursor loading.
- `prefers-reduced-motion: reduce` emulation verifying animations degrade cleanly to instant/opacity transitions.

### 2.5 Native Platform Build & Offline Runtime Verification (M2, M4, M8)
- **macOS (Tauri 2):** Build release `.app` / `.dmg` (`pnpm --filter @yggdrasil/desktop tauri build`), launch with Wi-Fi disabled, verify local font/artwork rendering, create records across modules, quit & relaunch to verify SQLite persistence, and monitor `lsof -i` / network sockets to confirm zero unexpected external connections.
- **Android (Capacitor 8):** Build installable `.apk` (`./gradlew assembleDebug` / `assembleRelease`), install onto Android emulator/device via `adb install`, enable Airplane Mode, verify persistence across process death (`adb shell am force-stop`), then enable LAN Wi-Fi to verify mDNS/manual IP pairing and two-way sync with the MacBook Air M2.
