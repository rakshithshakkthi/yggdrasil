# YGGDRASIL — ENCRYPTED BACKUP & RESTORE SPECIFICATION (`BACKUP_AND_RESTORE.md`)

**Status:** Milestone M0 Baseline Specification  
**Archive Extension:** `.yggbak`  
**Supported Destinations:** Local app backup vault + user-selected filesystem / external USB flash drive (macOS `/Volumes/...` and Android USB-C OTG via Storage Access Framework).

---

## 1. Guiding Safety Invariants

1. **Never overwrite a working database with an unverified backup.**
2. **Never read an active WAL database via raw file copy while writers may be active.**
3. **Always preserve an automatic pre-restore recovery snapshot before replacing live data.**
4. **Encrypt all exported backups with authenticated encryption (Argon2id + AES-256-GCM).**

---

## 2. `.yggbak` Encrypted Container Format

A `.yggbak` file consists of an authenticated cleartext header followed by an AES-256-GCM ciphertext + 16-byte authentication tag:

```text
+-----------------------------------------------------------------------+
| Bytes 0..7    : Magic Header "YGGBAK01" (8 bytes ASCII)               |
| Bytes 8..11   : Header JSON Length (uint32 big-endian, max 16 KiB)    |
| Bytes 12..12+L: Header JSON (UTF-8) — BOUND AS AES-GCM AAD!           |
| Bytes 12+L..  : AES-256-GCM Ciphertext + 16-byte GCM Auth Tag         |
+-----------------------------------------------------------------------+
```

### 2.1 Outer Header JSON (Authenticated via AES-GCM AAD)
Contains only cryptographic parameters and non-sensitive version metadata needed prior to decryption:
```json
{
  "formatVersion": 1,
  "appVersion": "0.1.0",
  "schemaVersion": 1,
  "createdAtUtc": "2026-12-20T17:15:00.000Z",
  "sourcePlatform": "macos",
  "kdf": {
    "algorithm": "argon2id",
    "memoryKiB": 65536,
    "iterations": 3,
    "parallelism": 4,
    "saltBase64": "<16_bytes_csprng_base64>"
  },
  "cipher": {
    "algorithm": "aes-256-gcm",
    "nonceBase64": "<12_bytes_csprng_base64>"
  }
}
```
Because the entire byte range `Bytes 0 .. 12+L` is passed as **Additional Authenticated Data (AAD)** to AES-256-GCM, modifying a single bit of `schemaVersion`, `createdAtUtc`, or KDF parameters causes GCM decryption to fail immediately before any SQLite bytes are touched.

### 2.2 Decrypted Inner Payload Bundle
Decrypting the ciphertext yields a deterministic compressed archive containing:
1. **`manifest.json`**:
   - `backupId` (UUIDv7)
   - `sourceDeviceId`, `sourceDeviceName`, `sourcePlatform`
   - `schemaVersion`
   - `sqliteSha256` (exact SHA-256 hex digest of `database.sqlite`)
   - `sqliteByteLength`
   - `tableRowCounts` (exact row counts for every user and sync table: `semesters`, `subjects`, `academic_tasks`, `coding_sessions`, `coding_problems`, `workout_sessions`, `exercise_entries`, `running_sessions`, `tasks`, `growth_events`, `xp_transactions`, `sync_changes`, `sync_conflicts`, etc.)
2. **`database.sqlite`**:
   - Transactionally consistent single-file SQLite snapshot containing all domain records, `app_settings`, `sync_changes`, `sync_acknowledgements`, and `sync_conflicts`.
   - *(Security Note: `local_identity` private keys live in Keychain/Keystore and are never exported into `.yggbak`, preventing device-impersonation key cloning when restoring a MacBook backup onto Android or vice versa!)*

---

## 3. Atomic Backup Creation Workflow

1. **Passphrase Validation:** Require explicit user passphrase (`>= 12` characters, confirmed twice on creation).
2. **Consistent Snapshot Generation:**
   - Acquire `TransactionManager` lock so no concurrent local write or sync batch runs mid-snapshot.
   - Execute `VACUUM INTO '<temp_dir>/staging_snapshot.sqlite';` to produce a defragmented, WAL-flushed, single-file SQLite copy.
   - Release `TransactionManager` lock promptly so UI stays responsive during KDF/encryption.
3. **Pre-Encryption Verification:**
   - Open `staging_snapshot.sqlite` read-only.
   - Assert `PRAGMA integrity_check;` returns `'ok'`.
   - Assert `PRAGMA foreign_key_check;` returns `0` violation rows.
   - Compute `sqliteSha256` and `tableRowCounts` for `manifest.json`.
4. **Encryption & Atomic Commit:**
   - Derive 256-bit key with Argon2id + fresh 16-byte CSPRNG salt.
   - Encrypt inner bundle with AES-256-GCM + fresh 12-byte CSPRNG nonce + AAD header.
   - Write to `<target>.yggbak.part`, flush (`fsync`), **re-verify decryption & GCM tag of the written `.part` file**, and atomically rename to `<target>.yggbak`.
5. **Interrupted Backup Cleanup:**
   - On application startup, any orphaned `.yggbak.part` or `staging_snapshot.sqlite` files in the staging directory are safely swept and logged as interrupted operations without affecting the live database.

---

## 4. Eight-Stage Verified Restore Workflow

Per Directive Part 5.5, every restore executes these exact stages in strict sequence:

1. **Header & Format Validation:** Verify `YGGBAK01` magic bytes, header byte bounds, and JSON structure via Zod.
2. **Authenticated Decryption & Digest Verification:** Derive key via Argon2id, authenticate & decrypt AES-256-GCM payload into an isolated staging directory (`restore_stage_<uuid>/`), parse `manifest.json`, and verify `SHA-256(database.sqlite) === manifest.sqliteSha256`.
3. **SQLite Integrity & Schema Compatibility Check:**
   - Open staged `database.sqlite`.
   - Run `PRAGMA integrity_check;` (`=== 'ok'`) and `PRAGMA foreign_key_check;` (`0` violations).
   - Compare `manifest.schemaVersion` with current app `LATEST_SCHEMA_VERSION`:
     - If `manifest.schemaVersion > LATEST_SCHEMA_VERSION`: abort safely with *"This backup was created by a newer version of Yggdrasil. Upgrade the application before restoring."*
     - If `manifest.schemaVersion < LATEST_SCHEMA_VERSION`: apply forward `MigrationManager` migrations directly to the **staged copy** and re-verify `PRAGMA integrity_check;`.
4. **Pre-Restore Safety Snapshot:**
   - Acquire exclusive `TransactionManager` & `SyncCoordinator` pause lock.
   - Create a local recoverable snapshot of the current live database (`recovery_snapshots/pre_restore_<timestamp>.sqlite`) via `VACUUM INTO` and verify its SHA-256 checksum.
5. **Explicit User Confirmation Gate:**
   - Present verified backup summary (creation date, source device, record counts vs. current database record counts, unresolved conflicts count) and require **Hold-to-Confirm** (or explicit confirmation phrase) before stage 6 proceeds.
6. **Device Identity Re-Binding & Staged Replacement:**
   - Inside the staged SQLite database, preserve this physical machine's `local_identity` (`device_id`, X.509 cert, and `max(local.next_local_seq, staged_max_seq_for_this_device + 1)`) so restoring a MacBook backup onto MacBook—or migrating onto a replacement device—never creates sequence collisions in `sync_changes`!
   - Close live SQLite connection cleanly, remove live `-wal` and `-shm` sidecars, and atomically move the verified staged `database.sqlite` into the live database path.
7. **Post-Restore Verification:**
   - Re-open live SQLite connection with `PRAGMA foreign_keys = ON;`.
   - Run `PRAGMA integrity_check;` and verify table counts match expected post-migration counts.
   - If **any** post-restore assertion fails, **automatically restore `pre_restore_<timestamp>.sqlite`** from Stage 4 before releasing the lock!
8. **Outcome Report:**
   - Emit domain refresh event so all modules reload immediately from restored data, and present a complete verification summary (including location/retention of the pre-restore safety snapshot).

---

## 5. External USB Backup Workflow

- **macOS (MacBook Air M2):** Settings -> Backup & Restore -> *"Export Encrypted Backup to Drive..."* opens the native macOS save dialog where the user selects any mounted external USB/SSD volume under `/Volumes/<DriveName>/Yggdrasil-<YYYY-MM-DD>.yggbak`. *"Verify Backup File..."* and *"Restore from Drive..."* read directly from the external volume via native file picker.
- **Android (USB-C OTG Drive):** Uses Android's native Storage Access Framework (`ACTION_CREATE_DOCUMENT` with MIME `application/octet-stream` and `.yggbak` filename / `ACTION_OPEN_DOCUMENT`), streaming the verified staged `.yggbak` file directly to or from a plugged-in USB-C flash drive without cloud intermediaries or invasive storage permissions.
