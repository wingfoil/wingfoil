import { DiagnosticsError, ValidationError } from '../validation';

import { ConfigFileUnreadableError, readConfigFile } from './loaders';
import { coreErr, coreOk, type CoreError, type CoreResult } from './types';

/**
 * The expected failure a pillar loader throws, as the {@link CoreError} a read-only query returns for
 * it, or `null` when `error` is not one (a programmer bug, which the caller re-throws). This is
 * the one mapping of a loader's failures: `loadOrError` (`./index.ts`) and every surface that calls a loader
 * directly rather than through a `CoreOperation` — the MCP server's Resource and Prompt handlers
 * (task-174, `bug-184`), `memory show`, `agent list`… — use it (task-404, `bug-575`), so a refusal carries
 * the same details (`./error-details.ts`) the CLI prints:
 *
 * - a loader that collects spec-003 diagnostics (task-136): the first error is the reason, and the whole
 *   ordered array rides `details` under spec-003's own name for it, `diagnostics`;
 * - a `ValidationError` from the shared two-pass pipeline: `details.issues`;
 * - a missing file (`ENOENT`): `NOT_FOUND`, with the system message;
 * - a configuration file that exists but cannot be read (`ConfigFileUnreadableError`, task-309,
 *   `bug-251`): `IO`, with its repository-relative message.
 */
export function coreErrorOf(error: unknown): CoreError | null {
  if (error instanceof DiagnosticsError) {
    return { code: 'VALIDATION', message: error.message, details: { diagnostics: error.diagnostics } };
  }
  if (error instanceof ValidationError) {
    return { code: 'VALIDATION', message: error.message, details: { issues: error.issues } };
  }
  if (error instanceof ConfigFileUnreadableError) {
    return { code: 'IO', message: error.message };
  }
  const errno = error as NodeJS.ErrnoException | null;
  if (errno && errno.code === 'ENOENT') {
    return { code: 'NOT_FOUND', message: errno.message };
  }
  return null;
}

/**
 * {@link readConfigFile} as a `CoreResult`, for a write command that reads the file it is about to edit
 * (`task-400`, `bug-454`): the text, or the refusal {@link coreErrorOf} gives for a failure it maps (`IO` for a
 * file that exists and cannot be read, `NOT_FOUND` for a missing one). A failure it does not map propagates.
 */
export function readConfigFileResult(root: string, relativePath: string): CoreResult<string> {
  try {
    return coreOk(readConfigFile(root, relativePath));
  } catch (error) {
    const mapped = coreErrorOf(error);
    if (mapped === null) throw error;
    return coreErr(mapped);
  }
}
