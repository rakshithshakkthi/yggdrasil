export type AppErrorCode =
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT_DETECTED'
  | 'DATABASE_UNAVAILABLE'
  | 'MIGRATION_FAILURE'
  | 'TRANSACTION_ROLLBACK'
  | 'DISK_SPACE_ERROR'
  | 'BACKUP_FAILURE'
  | 'RESTORE_VERIFICATION_FAILED'
  | 'PAIRING_FAILURE'
  | 'NETWORK_TIMEOUT'
  | 'AUTHENTICATION_FAILURE'
  | 'DEVICE_REVOKED'
  | 'CORRUPTED_PAYLOAD'
  | 'CLOCK_SKEW_EXCEEDED'
  | 'INTERNAL_ERROR';

export interface AppError {
  readonly code: AppErrorCode;
  /** Safe user-facing summary free of internal paths, keys, or private record contents */
  readonly userMessage: string;
  /** Non-PII diagnostic identifier for troubleshooting */
  readonly diagnosticCode: string;
  readonly recoverable: boolean;
}

export type Result<T, E = AppError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export function ok<T>(value: T): Result<T, never> {
  return { ok: true, value };
}

export function err<E = AppError>(error: E): Result<never, E> {
  return { ok: false, error };
}

export function createAppError(
  code: AppErrorCode,
  userMessage: string,
  diagnosticCode: string,
  recoverable: boolean = true
): AppError {
  return {
    code,
    userMessage,
    diagnosticCode,
    recoverable
  };
}
