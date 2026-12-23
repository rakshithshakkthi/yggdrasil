import { createAppError, err, ok, type AppError, type Result } from '@yggdrasil/shared';
import { VersionMapSchema, type VersionMap } from '@yggdrasil/validation';

export interface SafeParseIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

export type SafeParseOutcome<TOutput> =
  | { readonly success: true; readonly data: TOutput }
  | {
      readonly success: false;
      readonly error: { readonly issues: readonly SafeParseIssue[] };
    };

export interface SafeParseSchema<TOutput> {
  safeParse(input: unknown): SafeParseOutcome<TOutput>;
}

export function validateWithSchema<TOutput>(
  schema: SafeParseSchema<TOutput>,
  input: unknown
): Result<TOutput, AppError> {
  const parsed = schema.safeParse(input);
  if (parsed.success) {
    return ok(parsed.data);
  }
  const firstIssue = parsed.error.issues[0];
  const pathPrefix =
    firstIssue && firstIssue.path.length > 0 ? `${firstIssue.path.join('.')}: ` : '';
  const message = firstIssue
    ? `${pathPrefix}${firstIssue.message}`
    : 'Invalid input provided.';
  return err(createAppError('VALIDATION_ERROR', message, 'ZOD_VALIDATION_FAILED', true));
}

export function parseVersionMapJson(raw: unknown): VersionMap {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return {};
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    const validated = VersionMapSchema.safeParse(parsed);
    return validated.success ? validated.data : {};
  } catch {
    return {};
  }
}

export function computeFieldDelta(
  previousFields: Readonly<Record<string, unknown>>,
  nextFields: Readonly<Record<string, unknown>>
): Record<string, { readonly old: unknown; readonly new: unknown }> {
  const delta: Record<string, { readonly old: unknown; readonly new: unknown }> = {};
  for (const [key, nextVal] of Object.entries(nextFields)) {
    const prevVal = previousFields[key];
    if (prevVal !== nextVal) {
      delta[key] = { old: prevVal ?? null, new: nextVal ?? null };
    }
  }
  return delta;
}
