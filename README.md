# Yggdrasil

**Private by default. Offline by design. Beautiful by intention. Reliable by engineering.**

Yggdrasil is a private, local-first Personal Operating System built specifically for two authorised personal devices:
1. **MacBook Air M2** (macOS native application via **Tauri 2 + Rust + bundled SQLite**)
2. **Android Smartphone** (Android native application via **Capacitor 8 + Kotlin + device SQLite**)

Each device operates completely offline with its own independent SQLite database, zero cloud dependencies, zero mandatory accounts, zero telemetry, and zero external runtime requests. When both devices are open on the same local network, they discover each other via mDNS (with manual IP fallback) and synchronise directly over **Mutual TLS (TLS 1.3 mTLS)** using an idempotent, transactional operation log with causal field-level merging and explicit conflict resolution.

---

## Application Modules

- **Command Centre:** Real-time daily overview, tasks due today, upcoming & overdue deadlines, academic/DSA/fitness/running summaries, quick-entry actions, and configurable philosophical epigraphs.
- **Academics:** Multi-semester & archived semester management, subjects (course code, credits, notes), and academic tasks (assignments, exams, labs, deadlines, priorities).
- **Placement & DSA:** Coding sessions, problem vault with many-to-many session mapping, explicit mastery tracking (*Not Attempted*, *Attempted*, *Solved with Assistance*, *Independently Solved*, *Needs Revision*), Big-O complexity, confidence ratings, and revision scheduling.
- **Fitness & Running:** Editable weekly structure (initialised to Mon Push, Tue Pull, Wed Legs + Abs, Thu Recovery, Fri Push, Sat Pull, Sun Mandatory 1-hour Run), unconstrained dynamic exercise entries (sets, reps, kg, RPE), personal bests, historical comparisons, and running sessions with accurate derived pace.
- **Tasks:** Central task manager with Today, Upcoming, Overdue, Completed, and All views, categories, search, filters, and keyset-paginated infinite history.
- **Growth:** Understated, user-configurable personal progression (XP, levels, milestones, consistency, evolving progress visualisation) derived strictly from completed activities—zero duplicate XP, zero missed-day punishments, zero manipulative streak traps.
- **Analytics:** Honest Recharts visualisations over local SQLite records across academics, DSA, workouts, running pace/distance, and weekly consistency.
- **Settings, Sync & Encrypted Backups:** Pairing via offline QR / one-time token, device allowlist & revocation, conflict resolution console, and Argon2id + AES-256-GCM encrypted `.yggbak` local & external USB backups with 8-stage verified restore.

---

## Architecture & Design Specifications

- [`design-system.md`](./design-system.md) — **Obsidian & Alchemy** design system, 3-direction typography evaluation, OKLCH/Hex colour tokens, background artwork guidelines, responsive shells, and motion principles.
- [`ARCHITECTURE.md`](./ARCHITECTURE.md) — Monorepo structure, 7-layer separation, native Tauri/Rust and Capacitor/Kotlin adapter architecture, and audited host toolchain status.
- [`DATABASE_SCHEMA.md`](./DATABASE_SCHEMA.md) — Complete SQLite relational schema, constraints, indexes, soft-delete tombstones, and keyset pagination cursors.
- [`SYNC_PROTOCOL.md`](./SYNC_PROTOCOL.md) — mDNS/manual discovery, QR + one-time token pairing, TLS 1.3 mTLS pinning, HLC + causal `version_map` 3-way field merge, and conflict resolution state machine.
- [`SECURITY.md`](./SECURITY.md) — Threat model, private-LAN listener restrictions, Keychain/Keystore protection, CSP hardening, and PII-redacting logging.
- [`BACKUP_AND_RESTORE.md`](./BACKUP_AND_RESTORE.md) — `.yggbak` Argon2id + AES-256-GCM container format, external USB/OTG workflow, and 8-stage atomic verified restore.
- [`TESTING.md`](./TESTING.md) — Five-tier verification strategy across Vitest, dual-SQLite sync integration, Playwright multi-viewport E2E, and native macOS/Android builds.
- [`IMPLEMENTATION_STATUS.md`](./IMPLEMENTATION_STATUS.md) — Live milestone & feature verification ledger.

---

## Build, Test & Installation Commands

### Shared Workspace Verification
```bash
pnpm install
pnpm typecheck          # Strict TypeScript across all 8 workspace projects
pnpm test               # 13 Vitest suites (35 tests: domain, SQLite, mTLS pairing, 15-scenario sync, .yggbak backup)
pnpm build              # Production Vite bundles for desktop & Android
pnpm test:e2e           # 16 Playwright E2E specs (360px–1728px, zero emojis, zero external requests)
```

### macOS Desktop Application (MacBook Air M2 — Tauri 2 + Rust + Bundled SQLite)
```bash
# Run native Rust SQLite & TLS 1.3 mTLS tests
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml

# Build installable macOS .app bundle
pnpm --filter @yggdrasil/desktop exec tauri build --bundles app
# Output: apps/desktop/src-tauri/target/release/bundle/macos/Yggdrasil.app
```

### Android Application (Capacitor + Kotlin + Device SQLite)
```bash
# Sync production web bundle into Android assets
pnpm --filter @yggdrasil/android exec cap copy android

# Run Android Kotlin unit tests (SqliteVaultTest + DeviceIdentityAndMtlsTest) and build installable APK
./apps/android/android/gradlew -p apps/android/android testDebugUnitTest assembleDebug
# Output: apps/android/android/app/build/outputs/apk/debug/app-debug.apk
```

---

## Current Status

**Release Status:** `v1.0.0` — All Milestones (`M0` through `M8`) implemented and verified.  
See [`IMPLEMENTATION_STATUS.md`](./IMPLEMENTATION_STATUS.md) for the complete milestone reports, test evidence, and disclosed limitations.
