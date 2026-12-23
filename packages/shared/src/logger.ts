const SENSITIVE_FIELD_PATTERNS = [
  'note',
  'notes',
  'title',
  'name',
  'passphrase',
  'password',
  'secret',
  'token',
  'pairingtoken',
  'privatekey',
  'certpem',
  'bodyweight',
  'url',
  'approach',
  'snapshot',
  'changedfields',
  'payload'
];

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface SafeLogEntry {
  readonly timestampUtc: string;
  readonly level: LogLevel;
  readonly subsystem: string;
  readonly event: string;
  readonly context: Readonly<Record<string, string | number | boolean | null>>;
}

function isSensitiveKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[_-]/g, '');
  return SENSITIVE_FIELD_PATTERNS.some((pattern) => normalized.includes(pattern));
}

export function sanitizeLogContext(
  rawContext?: Readonly<Record<string, unknown>>
): Readonly<Record<string, string | number | boolean | null>> {
  if (!rawContext) {
    return {};
  }
  const clean: Record<string, string | number | boolean | null> = {};
  for (const [key, value] of Object.entries(rawContext)) {
    if (isSensitiveKey(key)) {
      clean[key] = '[REDACTED]';
    } else if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null
    ) {
      clean[key] = value;
    } else if (value === undefined) {
      clean[key] = null;
    } else {
      clean[key] = '[COMPLEX_VALUE_OMITTED]';
    }
  }
  return clean;
}

export class SafeLogger {
  private readonly buffer: SafeLogEntry[] = [];
  private readonly maxEntries: number;

  public constructor(maxEntries: number = 250) {
    this.maxEntries = maxEntries;
  }

  public record(
    level: LogLevel,
    subsystem: string,
    event: string,
    context?: Readonly<Record<string, unknown>>
  ): SafeLogEntry {
    const entry: SafeLogEntry = {
      timestampUtc: new Date().toISOString(),
      level,
      subsystem,
      event,
      context: sanitizeLogContext(context)
    };
    this.buffer.push(entry);
    if (this.buffer.length > this.maxEntries) {
      this.buffer.shift();
    }
    return entry;
  }

  public info(subsystem: string, event: string, context?: Readonly<Record<string, unknown>>): void {
    this.record('info', subsystem, event, context);
  }

  public warn(subsystem: string, event: string, context?: Readonly<Record<string, unknown>>): void {
    this.record('warn', subsystem, event, context);
  }

  public error(
    subsystem: string,
    event: string,
    context?: Readonly<Record<string, unknown>>
  ): void {
    this.record('error', subsystem, event, context);
  }

  public getRecentEntries(): readonly SafeLogEntry[] {
    return [...this.buffer];
  }
}

export const systemLogger = new SafeLogger();
