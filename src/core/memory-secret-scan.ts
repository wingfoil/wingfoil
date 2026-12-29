/**
 * The secret scan of `memory submit` and `memory amend` (task-405, `dl-194`, `spec-022` §2): the document a verb is
 * about to commit is scanned with the `spec-007` patterns, before anything is written. A blocking finding refuses the
 * operation (`VALIDATION`, exit 1); a warning finding is reported on the success-warning channel and the commit is
 * made. Every message names the path, the line and the pattern, and never the matched text, which would copy the
 * credential into a terminal log or an agent transcript.
 */
import { join } from 'path';

import { DEFAULT_IGNORE_FILE, loadIgnoreGlobs, matchesIgnoreGlob, scanText, type SecretFinding } from '../validation';

import { coreErr, coreOk, type CoreResult } from './types';

/** `<path>:<line>: secret pattern <pattern_id> (spec-007)` — and `, warn` inside the parentheses for a warning. */
function describeFinding(finding: SecretFinding, warn: boolean): string {
  return `${finding.file}:${finding.line}: secret pattern ${finding.patternId} (spec-007${warn ? ', warn' : ''})`;
}

/**
 * Scan `content`, the exact text a verb will commit at the root-relative `path`. The ignore list is
 * `.wingfoil/security-ignore` under `root` (`spec-007` §3), the procedure and exclusions are `scanText`'s. Returns the
 * warning lines to report; a blocking finding is the `VALIDATION` refusal, each finding on its own line.
 */
export function scanDocumentForSecrets(root: string, path: string, content: string): CoreResult<readonly string[]> {
  const pathIgnored = matchesIgnoreGlob(path, loadIgnoreGlobs(join(root, DEFAULT_IGNORE_FILE)));
  const result = scanText(content, path, { pathIgnored });
  if (result.blocking.length > 0) {
    const lines = result.blocking.map((finding) => describeFinding(finding, false));
    return coreErr({
      code: 'VALIDATION',
      message:
        `refusing to commit ${path}: it holds what looks like a secret:\n${lines.join('\n')}\n` +
        'move it out of the document, or mark an example with <!-- example --> before its fence',
    });
  }
  return coreOk(result.warnings.map((finding) => describeFinding(finding, true)));
}
