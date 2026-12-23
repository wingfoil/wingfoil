/**
 * Zod-issue → {@link ValidationError} mapper (spec-009-validation-strategy §3).
 *
 * Every Pass-1 Zod issue is mapped to an `E_*` code. An issue's code is the first of: the caller's
 * `ErrorMap` entry for its dot-path; the `errorCode` a `custom` issue carries in its `params`; the
 * file's schema code, when the issue is not `custom` (a shape failure Zod itself raised); the generic
 * `E_VALIDATION`, so no failure is ever silently dropped for lack of a specific code.
 */
import type { ZodError } from 'zod';

import { E_VALIDATION, ValidationError, ValidationIssue } from './errors';

/** The code a `custom` issue names in its `params.errorCode`, if any. */
function paramsCode(issue: unknown): string | undefined {
  const params = (issue as { params?: { errorCode?: unknown } }).params;
  return typeof params?.errorCode === 'string' ? params.errorCode : undefined;
}

/**
 * Map a Zod parse failure to a {@link ValidationError} (spec-009 §3). `filePath` is attached to every
 * issue for operator-facing messages; `schemaCode` is the file's own code for the issues Zod raises.
 */
export function toValidationError(
  zodError: ZodError,
  filePath: string,
  errorMap: Record<string, string> = {},
  schemaCode?: string,
): ValidationError {
  const issues: ValidationIssue[] = zodError.issues.map((issue) => {
    const path = issue.path.join('.');
    const code =
      errorMap[path] ?? paramsCode(issue) ?? (issue.code !== 'custom' && schemaCode !== undefined ? schemaCode : undefined) ?? E_VALIDATION;
    return { code, path, file: filePath, message: issue.message };
  });
  return new ValidationError(issues);
}
