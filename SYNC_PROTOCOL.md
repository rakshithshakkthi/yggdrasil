# YGGDRASIL — LOCAL-FIRST SYNCHRONISATION PROTOCOL (`SYNC_PROTOCOL.md`)

**Status:** Milestone M0 Baseline Specification  
**Topology:** Peer-to-peer local network synchronisation between at most **two authorised devices** (1 MacBook Air M2 + 1 Android smartphone).  
**Zero Cloud Principle:** No cloud relay, no signaling server, no raw SQLite file copying, and no blind Last-Write-Wins (LWW).

---

## 1. Design Guarantees

1. **Full Autonomous Offline Operation:** Each device reads and writes exclusively to its local SQLite database. Neither device requires the peer to be powered on or reachable.
2. **Transactional Operation Log:** Every local mutation on a synchronisable table inserts its corresponding `sync_changes` record inside the **exact same SQLite `IMMEDIATE` transaction**. It is structurally impossible for a database mutation to succeed without being recorded in the operation log.
3. **Strict Idempotency:** Every operation carries a globally unique `op_id` (UUIDv7) and unique `(device_id, device_seq)` coordinate. Re-receiving an already-applied `op_id` is a safe no-op that simply re-emits its acknowledgement.
4. **Causal Field-Level Convergence without Silent Data Loss:**
   - Sequential edits apply cleanly.
   - Concurrent edits to different records merge automatically.
   - Concurrent edits to **disjoint fields** of the same record merge automatically (when domain invariants hold).
   - Concurrent edits to the **same field** (with differing values) or **concurrent edit vs. delete** never silently discard either side—they materialize deterministic `sync_conflicts` records surfaced in the Conflict Resolution UI.

---

## 2. Discovery & Pairing Protocol

### 2.1 Local Network Discovery (mDNS + Manual IP Fallback)
- **mDNS Service Type:** `_yggdrasil-sync._tcp.local.`
- **TXT Record Metadata (non-sensitive):**
  - `v=1` (Protocol version)
  - `did=<first_12_chars_of_device_id>` (Truncated hint to trigger connection only to known paired peer; full identity verified inside TLS 1.3 handshake)
  - `plat=macos|android`
- **Subnet Enforcement:** Both the mDNS advertiser and TCP listener bind/accept **only** private LAN interfaces (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `fe80::/10`). Public or WAN interfaces are rejected prior to protocol dispatch.
- **Manual IP Fallback:** On networks that block multicast/mDNS (e.g., client-isolated university or guest Wi-Fi, or local mobile hotspot), the user can enter `<peer_lan_ip>:<port>` directly in Settings -> Synchronisation.

### 2.2 Secure Two-Device Pairing Flow
1. **Authorised-Device Guard:** Before starting pairing, both devices check `SELECT COUNT(*) FROM devices WHERE status = 'authorised'`. Because `devices` contains `self` (`1`), if another `authorised` peer already exists (`count >= 2`), pairing is blocked until the user explicitly revokes the old peer.
2. **Ephemeral Pairing Window:**
   - Initiator (e.g., MacBook) activates Pairing Mode (`TTL = 300 seconds`).
   - Generates a single-use 256-bit random `pairing_token` (encoded in base64url for QR, plus a formatted short manual pairing code + 6-digit SAS verification fingerprint).
   - Renders a local offline QR code:
     ```text
     yggdrasil://pair?v=1&ip=192.168.1.42&port=49443&fp=<sha256_of_initiator_x509_der>&tok=<pairing_token>&exp=<unix_epoch_sec>
     ```
3. **Mutual Certificate Exchange & Verification:**
   - Joiner (Android) scans the QR code offline (or enters IP, port, and pairing token manually).
   - Joiner opens a TLS 1.3 connection to `ip:port`, pinning the server's X.509 certificate SHA-256 fingerprint to `fp` (for QR) or displaying the 6-word/12-hex Short Authentication String (SAS) derived via `HKDF-SHA256(initiator_cert || joiner_cert || pairing_token)` on both screens for explicit user confirmation (for manual IP entry).
   - Joiner presents its own ECDSA P-256 X.509 client certificate during the TLS 1.3 handshake and posts `POST /pair/v1/complete` containing `HMAC-SHA256(pairing_token, initiator_cert_der || joiner_cert_der)` and device metadata (`device_id`, `device_name`, `platform`).
4. **Trust Commit:**
   - Initiator verifies token validity, non-expiry, single-use flag, and user confirmation, immediately invalidates the pairing window, stores Joiner in `devices` (`status = 'authorised'`), and returns `200 OK` signed confirmation.
   - Joiner stores Initiator in `devices` (`status = 'authorised'`).

---

## 3. Authenticated Encrypted Transport (mTLS)

Once paired, all synchronisation runs over **TLS 1.3 with mandatory Mutual TLS (mTLS)**:
- **Server Auth:** Client verifies the server's X.509 DER SHA-256 fingerprint exists in local `devices` with `status = 'authorised'`.
- **Client Auth:** Server requires a TLS client certificate (`RequireAnyClientCert` with custom verifier) and verifies the client's X.509 DER SHA-256 fingerprint exists in local `devices` with `status = 'authorised'`.
- **Revocation Enforcement:** If a peer exists in `devices` with `status = 'revoked'`, the mTLS handshake or `/sync/v1/hello` returns a signed `403 DEVICE_REVOKED` frame and closes the connection immediately without exposing or accepting any `sync_changes`.
- **Timeouts:** Connect timeout `5s`, TLS handshake timeout `5s`, per-batch RPC timeout `15s` with exponential backoff (`1s`, `2s`, `4s`, max 3 retries).

---

## 4. Causal Metadata & Operation Log Model

### 4.1 Hybrid Logical Clock (HLC)
Format: `<15_digit_zero_padded_utc_epoch_ms>-<4_hex_logical_counter>-<8_char_device_prefix>`  
- Lexicographically sortable, monotonic per node, bounded against extreme clock drift (rejecting peer HLC drift `> 24 hours` with an actionable clock-skew error rather than corrupting timelines).

### 4.2 Entity Causal Version Map (`version_map`)
Every synchronisable row stores `version_map` as canonical JSON mapping `device_id -> integer_entity_edit_counter`:
```json
{
  "7d4a11e0-1111-4000-8000-aaaaaaaaaaaa": 3,
  "9b2c88f0-2222-4000-8000-bbbbbbbbbbbb": 1
}
```
Given two version maps $V_A$ and $V_B$:
- $V_A \ge V_B$ ($V_A$ **causally dominates** $V_B$) iff $\forall d: V_A[d] \ge V_B[d]$.
- $V_A \parallel V_B$ ($V_A$ and $V_B$ are **concurrent**) iff $\neg(V_A \ge V_B) \land \neg(V_B \ge V_A)$.

---

## 5. Two-Way Exchange & Resume State Machine

```mermaid
sequenceDiagram
    participant M as MacBook (Initiator)
    participant A as Android (Listener)

    M->>A: POST /sync/v1/hello { deviceId, hlc, ackVector, maxLocalSeqVector }
    A-->>M: 200 OK { deviceId, hlc, ackVector, maxLocalSeqVector }
    Note over M,A: Both sides persist incoming ackVector in sync_acknowledgements

    loop Batch Pull (Page size = 200 ops, resumable by cursor)
        M->>A: POST /sync/v1/pull { sinceVector, limit: 200 }
        A-->>M: 200 OK { operations: [...], hasMore }
        Note over M: Apply batch in interactive SQLite transaction:\nIdempotency check -> 3-way merge / conflict record -> update acks
    end

    loop Batch Push (Page size = 200 ops, resumable by cursor)
        M->>A: POST /sync/v1/push { operations: [...], batchId }
        Note over A: Apply batch in interactive SQLite transaction:\nIdempotency check -> 3-way merge / conflict record -> update acks
        A-->>M: 200 OK { appliedThroughVector, conflictsCreated }
    end

    M->>A: POST /sync/v1/ack { finalAckVector }
    A-->>M: 200 OK { finalAckVector }
```

### Interruption & Crash Safety
- Operations are pulled and pushed in bounded pages (`200` operations per batch, max `1 MiB` payload).
- Each batch is committed atomically in SQLite alongside updated `sync_acknowledgements`.
- If Wi-Fi drops or either app closes mid-session after batch 3 of 7, batches 1–3 are already durably committed and acknowledged; reconnecting resumes immediately from batch 4 with zero duplicate effects.

---

## 6. Deterministic Conflict Detection & Resolution Rules

When device $L$ (with local row state $S_L$ and local entity version map $V_L$) receives remote operation $O_R$ (with `base_version_map` $B_R$, `new_version_map` $N_R$, `op_type`, and `changed_fields` $\Delta_R$):

1. **Idempotency Check:** If `O_R.op_id` already exists in `sync_changes`, skip mutation and advance acknowledgement.
2. **New Record (`op_type = 'create'`):**
   - Validate payload with Zod schema + foreign-key existence check.
   - Insert entity row + record `O_R` in `sync_changes`.
   - *(Special Case — Deterministic Growth Deduplication)*: For `growth_events`, `xp_transactions`, or `achievements`, if a row with the same `dedupe_key` / `achievement_code` already exists locally (because both devices independently triggered the same milestone), keep the earliest `occurred_at` row deterministically and absorb `version_map = max(V_L, N_R)` without creating a spurious conflict or duplicate XP!
3. **Causal Successor ($B_R \ge V_L$):**
   - Remote operation saw all local edits to this record.
   - Apply $\Delta_R$ directly, set `version_map = max(V_L, N_R)`, record `O_R` in `sync_changes`.
4. **Already Superseded ($V_L \ge N_R$):**
   - Local state already incorporates $O_R$ (e.g., via prior conflict resolution). Record `O_R` in `sync_changes` without regressing entity fields.
5. **Concurrent Mutation ($B_R \parallel V_L$):**
   Let $\Delta_L$ be the union of fields modified locally since the common causal ancestor (reconstructed from local `sync_changes` on `(entity_type, entity_id)` not covered by $B_R$).
   - **Rule 5A — Disjoint Field Changes (`update` vs `update`, $\text{keys}(\Delta_L) \cap \text{keys}(\Delta_R) = \emptyset$, and local row `deleted_at IS NULL`):**
     - Merge $\Delta_R$ onto $S_L$, validate merged entity against Zod + domain invariants (e.g., pace consistency, valid status/completed_at pairing).
     - If valid: commit merged row with `version_map = max(V_L, N_R)`. **Automatic lossless merge.**
     - If combined fields violate a cross-field invariant: escalate to Rule 5C (`concurrent_field_edit`).
   - **Rule 5B — Convergent Identical Field Changes:**
     - If overlapping fields in $\text{keys}(\Delta_L) \cap \text{keys}(\Delta_R)$ were set to the **exact same value** on both devices, merge automatically without raising a false conflict.
   - **Rule 5C — Conflicting Same-Field Edit (`concurrent_field_edit`):**
     - Overlapping field(s) have different values on MacBook and Android.
     - Compute a **deterministic provisional row state** (ordered strictly by `hlc` tie-breaker so both MacBook and Android display the exact same provisional state prior to user resolution) AND insert an `'open'` row in `sync_conflicts` storing:
       - Exact conflicting field names
       - MacBook value + MacBook timestamp
       - Android value + Android timestamp
       - Complete JSON snapshots of both versions
   - **Rule 5D — Edit vs. Delete (`edit_vs_delete`):**
     - One device edited the record while the peer soft-deleted it (`deleted_at IS NOT NULL`) concurrently.
     - **Never hide or destroy the edited version silently:** Keep the edited fields intact with `deleted_at = NULL` provisionally and open a `sync_conflicts` entry (`conflict_type = 'edit_vs_delete'`) allowing the user to choose **"Keep Edited Record"** or **"Confirm Deletion"**.
   - **Rule 5E — Invalid or Incompatible Operation:**
     - If `O_R` fails schema validation or references a missing unrecoverable parent entity, reject the entity mutation safely, log the raw operation inside `sync_conflicts` (`conflict_type = 'incompatible_operation'`), and surface an actionable diagnostic banner without crashing or blocking unrelated records.

### User Conflict Resolution
When the user resolves an open conflict in the UI (selecting **MacBook Value**, **Android Value**, or **Custom Merged Value**):
1. Within one transaction:
   - Apply the chosen field values to the entity row.
   - Increment this device's slot in `version_map` above `max(V_L, N_R)`.
   - Mark `sync_conflicts.status = 'resolved'`.
   - Emit `op_type = 'resolve_conflict'` into `sync_changes`.
2. On the next sync, because `resolve_conflict.base_version_map` dominates both conflicting branches, the peer device applies the resolution cleanly and automatically marks its corresponding `sync_conflicts` entry `'resolved'`.

---

## 7. Soft-Delete Tombstones & Retention Policy

1. Deleting any synchronisable record sets `deleted_at = <UTC_ISO8601>` and emits `op_type = 'delete'` into `sync_changes`.
2. All standard UI and analytics queries filter `WHERE deleted_at IS NULL`.
3. **Safe Tombstone Garbage Collection:**
   - A tombstoned row and compacted historical `sync_changes` entries are eligible for physical cleanup **only when ALL three conditions hold**:
     1. Every non-revoked authorised peer in `devices` has acknowledged (`acked_seq >= op.device_seq`) the `delete` operation in `sync_acknowledgements`.
     2. No `'open'` row in `sync_conflicts` references `entity_id`.
     3. At least **90 days** have elapsed since `deleted_at` (preserving recovery margin for older backups).
   - If only one device exists (no peer paired yet), tombstones are retained so that initial pairing with the second device still propagates full causal history cleanly.
