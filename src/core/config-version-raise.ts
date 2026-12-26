/**
 * The tool writes' side of the `version:` raise (`spec-006` §6 item 7, `spec-008` §6, `task-400`, `bug-425`): the
 * pure {@link raiseConfigVersion} refuses a spelling it cannot raise in place by throwing; a write command returns
 * that refusal as a `CoreResult` before anything is written.
 */
import { raiseConfigVersion, ValidationError } from '../validation';

import { coreErr, coreOk, type CoreResult } from './types';

/**
 * `text` with its `version:` raised, or the `VALIDATION` refusal (exit 1) `<file>: the version cannot be raised as it
 * is written ('<line>'): …`. `file` is repository-relative (`.wingfoil/roles.yaml`), never the host path.
 */
export function raiseVersionOrRefuse(text: string, file: string): CoreResult<string> {
  try {
    return coreOk(raiseConfigVersion(text, file));
  } catch (error) {
    if (error instanceof ValidationError && error.issues[0]?.path === 'version') {
      return coreErr({ code: 'VALIDATION', message: `${file}: ${error.issues[0].message}` });
    }
    throw error;
  }
}
