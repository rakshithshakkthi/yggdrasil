# YGGDRASIL — SYSTEM ARCHITECTURE (`ARCHITECTURE.md`)

**Status:** Milestone M0 Baseline Specification  
**Target Platforms:** macOS (Apple Silicon MacBook Air M2 via Tauri 2) and Android (via Capacitor 8 + Kotlin Native Plugins)  
**Operating Principle:** Private by default. Offline by design. Beautiful by intention. Reliable by engineering.

---

## 1. Repository & Host Environment Audit (M0 Baseline)

### 1.1 Inspected Repository State
- **Workspace path:** `/Users/rpshakkthi/documents/rakshith/projects/yggdrasil`
- **Git remote (`origin`):** `https://github.com/rakshithshakkthi/yggdrasil` (branch `main`)
- **Initial state:** Both local workspace and remote `origin` (`git ls-remote origin`) contain **0 commits and 0 files**.
- **`design.md` audit:** No pre-existing `design.md` or application code exists in the repository. All visual and architectural requirements from the Master Directive (including the *Obsidian & Alchemy* identity in Part 7) are codified in [`design-system.md`](./design-system.md) and the M0 specification suite.

### 1.2 Audited Host Machine Capabilities
Inspected on target development machine (`arm64` MacBook Air M2, macOS 26.2 Build 25C56):

| Toolchain / Dependency | Audited Status | Required By | Action Plan |
| :--- | :--- | :--- | :--- |
| **Node.js** | Installed (`v24.11.1`) | Shared packages, Vite, Vitest, Playwright | Ready for M1 |
| **pnpm** | Installed (`v12.4.1`) | Monorepo workspace management | Ready for M1 |
| **SQLite CLI (`sqlite3`)** | Installed (`3.51.0`) | Schema inspection & backup verification | Ready for M2 |
| **Apple Command Line Tools** | Installed (`xcrun` v70, `xcodebuild`) | macOS native compilation & bundle signing | Ready for M2 |
| **Homebrew** | Installed (`/opt/homebrew/bin/brew`) | Native toolchain installation | Ready |
| **Rust (`rustup`, `rustc`, `cargo`)** | **Not found in PATH** | Tauri 2 macOS backend (`apps/desktop`) | Install via `rustup` prior to M2 native build |
| **JDK 21 (`java`)** | **Not installed** | Capacitor 8 Android Gradle build (`apps/android`) | Install OpenJDK 21 prior to M2 Android build |
| **Android SDK (`sdkmanager`, `adb`)** | **Not found in PATH** | Android APK packaging & device testing | Install Android Command-line Tools / Studio prior to M2 |

---

## 2. High-Level Layered Architecture

Yggdrasil strictly separates user interface rendering from business invariants, persistence, and native operating-system capabilities across seven clean architectural layers:

```mermaid
flowchart TD
    UI["1. UI Layer (packages/ui)\nReact 19 + TypeScript + Tailwind CSS + Recharts\nDesktop Sidebar Shell | Android Bottom-Nav Shell"]
    SVC["2. Application Services (packages/domain/services)\nTransactional Use-Cases, Validation Boundary, Error Recovery"]
    DOM["3. Domain & Growth Engine (packages/domain + packages/validation)\nPure Entities, Zod Schemas, XP Rules, Pace Math, Analytics, Quotations"]
    SYNC["4. Synchronisation Engine (packages/sync)\nAtomic Oplog Builder, HLC & Entity Version Maps, 3-Way Field Merge, Conflict Queue"]
    REPO["5. Repositories (packages/database/repositories)\nAcademics, Placement/DSA, Fitness, Running, Tasks, Growth, Settings, Sync"]
    ADAPT["6. Database & Platform Adapters (packages/database/adapters)\nDatabaseAdapter | TransactionManager | MigrationManager | SyncTransportAdapter | BackupAdapter"]
    MAC["7a. macOS Native Host (apps/desktop/src-tauri)\nRust + rusqlite (bundled) + keyring (Keychain) + mdns-sd + tokio-rustls (mTLS) + argon2/aes-gcm"]
    AND["7b. Android Native Host (apps/android/android)\nCapacitor 8 + First-Party Kotlin Plugins:\nSQLiteDatabase (WAL) + AndroidKeyStore + NsdManager + SSLSocket (mTLS) + SAF Backup"]

    UI --> SVC
    SVC --> DOM
    SVC --> SYNC
    SVC --> REPO
    SYNC --> REPO
    REPO --> ADAPT
    SYNC --> ADAPT
    ADAPT --> MAC
    ADAPT --> AND
```

### Layer Boundary Rules
1. **Zero SQL inside React components:** UI components call typed Application Services or read reactive query hooks backed by Application Services.
2. **Validated boundaries:** Every external input (user form submission, imported `.yggbak` archive manifest, incoming peer sync payload, stored settings JSON) passes through strict `packages/validation` Zod schemas before touching domain logic or SQLite.
3. **Atomic mutation + operation-log invariant:** Every user-data write executes inside a single SQLite `IMMEDIATE` transaction that commits the domain table mutation, any derived `growth_events` / `xp_transactions` records, and the `sync_changes` operation-log entry together—or rolls back completely.

---

## 3. Monorepo Package Structure

Managed with `pnpm` workspaces and strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true`):

```text
yggdrasil/
├── apps/
│   ├── desktop/                    # Tauri 2 macOS shell & Rust native core
│   │   ├── src/                    # Desktop entrypoint wiring Tauri adapters into @yggdrasil/ui
│   │   └── src-tauri/              # Rust crate: SQLite, mDNS, mTLS sync server/client, Keychain, Backup
│   └── android/                    # Capacitor 8 Android shell & first-party Kotlin plugins
│       ├── src/                    # Android entrypoint wiring Capacitor adapters into @yggdrasil/ui
│       └── android/                # Gradle project + Kotlin plugins (SQLite, Keystore, NSD, mTLS, SAF)
├── packages/
│   ├── shared/                     # UUIDv7/v4, UTC/local date helpers, HLC clock, Result<T,E>, safe logger
│   ├── validation/                 # Zod schemas for entities, forms, sync envelopes, backup headers
│   ├── domain/                     # Pure models, XP & level curves, workout schedule, pace & analytics math
│   ├── database/                   # SQL migrations, DatabaseAdapter contract, TransactionManager, Repositories
│   ├── sync/                       # Operation log, causal version maps, field-level merge & conflict engine
│   └── ui/                         # Obsidian & Alchemy design system, responsive shells, all 8 app modules
├── assets/
│   ├── backgrounds/                # Locally bundled celestial observatory PNG/WebP variants (desktop + mobile)
│   ├── fonts/                      # Locally bundled SIL OFL WOFF2 font files (zero external requests)
│   └── icons/                      # App icons & local SVG icon primitives
└── tests/
    ├── integration/                # Two-device real SQLite sync, interruption, conflict & backup test suite
    └── e2e/                        # Playwright UI & responsive tests across mobile, tablet, and desktop widths
```

---

## 4. Platform-Specific Native Architecture & Dependency Decisions

Per Directive Rule 2.5, native dependencies were audited for maintenance status, platform compatibility, offline behaviour, permissions, and licensing before selection.

### 4.1 Why First-Party Native Plugins Over Fragile Third-Party Wrappers on Android
During M0 dependency auditing, `@capacitor-community/sqlite` exhibited two material engineering risks for Yggdrasil:
1. **Multi-statement transaction isolation hazard:** Its JS bridge separates `execute()` (raw SQL strings without bound parameters for `BEGIN`/`COMMIT`) from `run()` (parameterized DML), creating interleaving hazards when asynchronous React calls overlap across the WebView bridge, and bundling SQLCipher (introducing extra binary weight and cryptographic export surface).
2. **Third-party mDNS / mTLS plugin scarcity:** Existing community Capacitor plugins for mDNS and custom pinned mutual-TLS sockets are either unmaintained for Capacitor 8 (API 24+ / JDK 21) or lack certificate fingerprint pinning.

**Architectural Decision:**  
Use **Tauri 2 Rust commands** on macOS and **first-party Kotlin Capacitor plugins** inside `apps/android/android/app/src/main/java/com/yggdrasil/app/plugins/` using Android's standard OS SDK (`android.database.sqlite.SQLiteDatabase`, `android.security.KeyStore`, `android.net.nsd.NsdManager`, `javax.net.ssl.SSLContext`, and `Storage Access Framework`). Both native layers implement the exact same TypeScript adapter contracts (`DatabaseAdapter`, `SecureIdentityAdapter`, `LanSyncTransportAdapter`, `BackupArchiveAdapter`).

### 4.2 Verified Native & Shared Dependency Matrix

| Capability | Shared / Web Test | macOS Desktop (Tauri 2 / Rust) | Android (Capacitor 8 / Kotlin) | License |
| :--- | :--- | :--- | :--- | :--- |
| **UI & Styling** | React 19, Tailwind CSS v4 | Bundled static WebView assets | Bundled static WebView assets | MIT |
| **Validation** | `zod` | Shared TS | Shared TS | MIT |
| **Charts** | `recharts` | Shared TS | Shared TS | MIT |
| **Icons** | `lucide-react` (tree-shaken) | Bundled SVG components | Bundled SVG components | ISC |
| **SQLite Engine** | `better-sqlite3` (Vitest) / `sql.js` (Playwright) | `rusqlite` (`bundled`, SQLite 3.46+, WAL + FK) | `android.database.sqlite.SQLiteDatabase` (WAL + FK) | MIT / Apache-2.0 |
| **Device Key Storage** | Ephemeral memory (tests) | `keyring` crate (macOS Keychain / Security.framework) | `AndroidKeyStore` (`EC` P-256 hardware-backed) | MIT / Apache-2.0 |
| **LAN Discovery** | Loopback mock transport | `mdns-sd` (`_yggdrasil-sync._tcp.local.`) | `android.net.nsd.NsdManager` | MIT / Apache-2.0 |
| **Encrypted Transport** | Node `node:tls` (mTLS test) | `tokio-rustls` + `rustls` + `rcgen` (TLS 1.3 mTLS) | `javax.net.ssl.SSLContext` + custom pinned `X509TrustManager` | Apache-2.0 / ISC |
| **Backup Crypto** | Node WebCrypto / Argon2 | `argon2` + `aes-gcm` crates | `org.bouncycastle:bcprov-jdk18on` (Argon2id + AES-256-GCM) | MIT / Apache-2.0 |
| **QR Generation & Scan** | `qrcode` + `jsqr` (local) | Local canvas QR render + manual/camera scan | Local canvas QR render + WebView `getUserMedia` / `jsqr` (zero Play Services) | MIT / Apache-2.0 |

### 4.3 Database Adapter & Transaction Serialization Contract
To guarantee zero partial writes across async IPC bridges (Tauri `invoke` and Capacitor `Capacitor.Plugins`), `DatabaseAdapter` provides two complementary primitives guarded by a single-writer async mutex in `TransactionManager`:
1. **`executeBatchTransaction(statements: ParameterizedSql[])`**: Sends an ordered array of parameterized SQL statements (`{ sql, params }`) across the native bridge in **one IPC call**. Native Rust/Kotlin opens `BEGIN IMMEDIATE TRANSACTION`, executes every prepared statement with bound parameters, and executes `COMMIT` (or `ROLLBACK` on the first error). Used for 95% of writes (e.g., creating a workout session + dynamic exercise entries + operation log + XP event).
2. **`withInteractiveTransaction(fn: (tx: TxHandle) => Promise<T>)`**: Acquires the JS writer lock, opens a native transaction token (`tx_id`) with a 10-second native watchdog auto-rollback timer, allows read-then-write SQL calls bound to `tx_id`, and commits atomically. Used for incoming sync batch application and conflict resolution.

---

## 5. State Management & Data Flow

Yggdrasil avoids heavyweight global state stores (no Redux boilerplate, no redundant client-side caches of database rows):

1. **Persisted Domain State:** SQLite is the single source of truth. Lightweight custom React query hooks (`useLiveQuery(key, fetcher, deps)`) subscribe to a tiny local `DomainEventBus` emitted by `TransactionManager` only *after* a SQLite transaction successfully commits.
2. **Temporary UI State:** Kept local to React components or URL/route state (modal open state, unsaved form drafts with `sessionStorage` crash-recovery drafts where helpful, active filter pills, scroll cursors).
3. **Synchronisation State:** Managed by a dedicated `SyncCoordinator` state machine (`idle | discovering | pairing | connecting | exchanging | conflict_attention | error`) subscribed via `useSyncExternalStore`.
4. **Derived Analytics & Growth State:** Computed via indexed SQL aggregation queries (`GROUP BY`, window summaries) and pure `packages/domain` calculators—never stored as stale duplicate totals unless anchored to immutable ledger rows (`xp_transactions`).

---

## 6. Date, Time, and Time-Zone Semantics

To prevent off-by-one-day bugs when travelling or crossing midnight:
1. **Point-in-time timestamps (`created_at`, `updated_at`, `completed_at`, `deleted_at`):** Stored in UTC ISO-8601 format with millisecond precision (`2026-12-20T17:00:49.123Z`). Converted to local device timezone only at display formatting boundaries.
2. **Calendar-day / Date-only fields (`deadline_date`, `session_date`, `attempted_date`, `next_revision_date`):** Stored explicitly as `YYYY-MM-DD` local calendar strings (`2026-12-21`)—**never** converted to UTC midnight timestamps (`T00:00:00Z`), which would shift backward by a day in negative UTC offsets or misalign across timezone shifts.
3. **Causal ordering:** Managed by Hybrid Logical Clocks (`hlc`) + per-entity causal `version_map` (see [`SYNC_PROTOCOL.md`](./SYNC_PROTOCOL.md)), never raw wall-clock comparisons.

---

## 7. Android Lifecycle & Platform Constraints

1. **Foreground-honest synchronisation:** Android 12–16 aggressively throttles background network sockets and multicast locks. Yggdrasil acquires `WifiManager.MulticastLock` only while the user has the app active (or pairing/sync open) and releases it immediately on `onPause`/`onStop`. Sync UI explicitly informs the user to keep both apps open during pairing and sync.
2. **Safe-area & IME keyboard handling:** Capacitor configures edge-to-edge system bars (`#08080A` navigation/status bar) with CSS `env(safe-area-inset-top)` / `env(safe-area-inset-bottom)` padding and dynamic viewport (`100dvh`) form scrolling so inputs are never obscured by the soft keyboard.
3. **Permissions:**
   - `INTERNET` and `ACCESS_NETWORK_STATE` / `ACCESS_WIFI_STATE` / `CHANGE_WIFI_MULTICAST_STATE` (strictly for LAN mDNS discovery and LAN mTLS sync—enforced at socket level to private LAN subnets only).
   - `CAMERA` (optional, requested just-in-time only when scanning a pairing QR code; manual pairing code + IP fallback works even if camera permission is denied).
   - External USB backups use Android Storage Access Framework (`ACTION_CREATE_DOCUMENT` / `ACTION_OPEN_DOCUMENT`), requiring **zero** broad `MANAGE_EXTERNAL_STORAGE` permissions.
