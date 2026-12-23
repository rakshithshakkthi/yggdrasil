const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let lastTimestampMs = 0;
let monotonicSeq = 0;

function byteToHex(byte: number): string {
  return byte.toString(16).padStart(2, '0');
}

/**
 * Generates an RFC 9562 UUIDv7 string using Web Crypto CSPRNG with
 * sub-millisecond monotonic sequence progression so IDs created in
 * rapid local batches remain strictly ordered.
 */
export function createUuidV7(nowMs: number = Date.now()): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);

  let timestamp = Math.max(0, Math.floor(nowMs));
  if (timestamp === lastTimestampMs) {
    monotonicSeq = (monotonicSeq + 1) & 0x0fff;
    if (monotonicSeq === 0) {
      timestamp += 1;
      lastTimestampMs = timestamp;
    }
  } else if (timestamp > lastTimestampMs) {
    lastTimestampMs = timestamp;
    monotonicSeq = ((bytes[6] ?? 0) << 8 | (bytes[7] ?? 0)) & 0x03ff;
  } else {
    // Guard against minor backward wall-clock jitter within a running session
    timestamp = lastTimestampMs;
    monotonicSeq = (monotonicSeq + 1) & 0x0fff;
    if (monotonicSeq === 0) {
      timestamp += 1;
      lastTimestampMs = timestamp;
    }
  }

  // 48-bit big-endian Unix timestamp in milliseconds
  const high16 = Math.floor(timestamp / 0x1_0000_0000);
  const low32 = timestamp >>> 0;
  bytes[0] = (high16 >>> 8) & 0xff;
  bytes[1] = high16 & 0xff;
  bytes[2] = (low32 >>> 24) & 0xff;
  bytes[3] = (low32 >>> 16) & 0xff;
  bytes[4] = (low32 >>> 8) & 0xff;
  bytes[5] = low32 & 0xff;

  // Version 7 (0111) + 12-bit monotonic counter
  bytes[6] = 0x70 | ((monotonicSeq >>> 8) & 0x0f);
  bytes[7] = monotonicSeq & 0xff;

  // RFC 9562 variant (10xx)
  bytes[8] = 0x80 | ((bytes[8] ?? 0) & 0x3f);

  const hex = Array.from(bytes, byteToHex).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}
