# YGGDRASIL — SECURITY & PRIVACY ARCHITECTURE (`SECURITY.md`)

**Status:** Milestone M0 Baseline Specification  
**Threat Model Focus:** Strictly private, two-device local-first Personal Operating System operating over untrusted local Wi-Fi networks (home, university campus, coffee shop, mobile hotspot) without cloud infrastructure.

---

## 1. Non-Negotiable Privacy Boundaries

1. **Zero Telemetry & Zero Analytics Exfiltration:** No crash reporters, analytics SDKs, feature-flag services, or usage trackers exist anywhere in the dependency tree.
2. **Zero External Runtime Network Calls:**
   - All fonts (`.woff2`), background artwork (`.png`/`.webp`), icons (SVG), and SQL migrations are bundled locally inside the Tauri and Capacitor app packages.
   - Content Security Policy (CSP) in both `tauri.conf.json` and Android `index.html` blocks outbound `fetch`/`XHR`/`WebSocket`/`img`/`font` requests to public internet origins (`connect-src 'self'`). Native Rust/Kotlin handles LAN peer-to-peer sync directly, so the WebView itself never needs arbitrary external network permissions!
   - Stored external problem URLs (e.g., LeetCode links in Placement & DSA) are rendered strictly as inert stored strings; opening them invokes the OS external browser only on explicit user click, with an offline indicator when disconnected.
3. **PII-Safe Diagnostic Logging:**
   - Application logs record structured event codes, table names, migration versions, sync operation counts, and error categories.
   - Task titles, personal notes, body weight, academic details, pairing tokens, passphrases, and SQLite row payloads are **never** written to console logs, log files, or `sync_sessions.error_summary`.

---

## 2. Cryptographic Primitives & Key Protection

Yggdrasil uses only standard, peer-reviewed cryptographic primitives—no custom ciphers or ad-hoc handshakes:

| Security Function | Primitive / Standard | macOS Implementation | Android Implementation |
| :--- | :--- | :--- | :--- |
| **Device Identity Keypair** | ECDSA P-256 (`secp256r1`) + X.509 v3 self-signed certificate | Generated via `rcgen` / `ring`; private key stored in **macOS Keychain** (`keyring` / Security.framework) | Generated & stored in hardware-backed **`AndroidKeyStore`** (`KeyProperties.KEY_ALGORITHM_EC`) |
| **LAN Sync Transport** | TLS 1.3 with Mutual Certificate Auth (mTLS) | `tokio-rustls` (`rustls` 0.23) with pinned peer cert SHA-256 verifier | `javax.net.ssl.SSLContext` (`TLSv1.3`) with custom pinned `X509TrustManager` |
| **Pairing Proof** | 256-bit CSPRNG one-time token + HMAC-SHA256 + HKDF-SHA256 SAS | `ring::hmac` / `ring::hkdf`, 300s hard expiry | `javax.crypto.Mac` (`HmacSHA256`), 300s hard expiry |
| **Backup Key Derivation** | Argon2id (`m = 65536 KiB`, `t = 3`, `p = 4`, 128-bit salt) | Rust `argon2` crate | BouncyCastle `Argon2BytesGenerator` |
| **Backup Payload Encryption** | AES-256-GCM (96-bit CSPRNG nonce, 128-bit tag, header bound via AAD) | Rust `aes-gcm` crate | `javax.crypto.Cipher` (`AES/GCM/NoPadding`) |
| **Integrity Digests** | SHA-256 | `sha2` crate | `java.security.MessageDigest` (`SHA-256`) |

### Key Hygiene Rules
- Zero hardcoded secrets, static salts, or embedded shared keys in source code or build scripts.
- Backup passphrases are held only in transient memory during key derivation and zeroized immediately after deriving the 256-bit AES-GCM key.

---

## 3. Local Network Listener Hardening

1. **Private-Subnet Only Enforcement:**
   - Every incoming and outgoing sync/pairing socket validates the peer IP address before processing data.
   - Permitted ranges: IPv4 `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` (and `127.0.0.0/8` solely in automated local test harnesses); IPv6 link-local `fe80::/10` and unique-local `fc00::/7`.
   - Any non-LAN IP connection attempt is immediately dropped at TCP accept.
2. **No Unauthenticated Endpoints:**
   - During normal operation, the pairing route is completely disabled (`listener_mode = 'paired_mtls_only'`).
   - Connections from any client that does not present a valid TLS 1.3 client certificate matching an `'authorised'` peer in `devices` fail during the TLS handshake before HTTP/RPC parsing even occurs.
3. **Pairing Abuse Mitigation:**
   - Pairing mode can only be opened manually by the user in Settings -> Device Management.
   - Strict 5-minute TTL countdown; auto-closes on expiry, modal exit, or after **3 failed token verification attempts** (forcing regeneration of a fresh 256-bit token).
4. **Payload Size & Rate Limits:**
   - Incoming sync frames are capped at `2 MiB` max request size to prevent memory-exhaustion DoS on shared campus/public Wi-Fi.

---

## 4. Device Authorization & Revocation Semantics

1. **Two-Device Ceiling:** The `devices` registry enforces at most **one** active external peer (`status = 'authorised'` and `is_self = 0`). Unknown devices are never silently accepted.
2. **Immediate Local Revocation:**
   - Revoking a peer sets `devices.status = 'revoked'` and `revoked_at = <UTC_NOW>`, purges the peer's certificate fingerprint from the active mTLS allowlist, and terminates any active sync session.
3. **Reconnection Behaviour After Revocation:**
   - If the revoked device later attempts to sync on the same LAN, the revoking device rejects all sync reads/writes with `403 DEVICE_REVOKED`, causing the reconnecting peer to mark its pairing status as revoked without exchanging user data.
4. **Honest Physical-Security Disclosure:**
   - As required by Part 5.3, the Device Management UI explicitly states:
     > *"Revoking a device immediately blocks future synchronisation with this device. Because Yggdrasil operates offline without cloud control, revocation cannot remotely erase data already stored on a disconnected or lost device."*

---

## 5. WebView & Application Hardening

- **Tauri 2 Capabilities (`src-tauri/capabilities/default.json`):** Principle of least privilege—only explicitly registered Yggdrasil Rust IPC commands are exposed to the frontend window; arbitrary shell execution is disabled.
- **SQL Injection Prevention:** 100% of dynamic query inputs use positional prepared statement parameters (`?` / `?1`). Identifier names (table/column names in repositories) are compile-time constants validated against static whitelists.
- **XSS Prevention:** React escapes rendered user notes/titles automatically; `dangerouslySetInnerHTML` is banned across `packages/ui`.
