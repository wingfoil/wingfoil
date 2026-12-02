/**
 * The checks `memory submit` runs on a located document, written once (task-372, W1-R5, `dl-200` (a); `spec-006`
 * §3's Memory table; design AC 3's rows 6–7): `memory submit` and `memory validate` both call
 * {@link checkMemorySubmit}, so a change to these checks reaches both commands and no second copy can drift.
 *
 * Row 5 — locating the document at `HEAD` and resolving the `submit` edge, the WIP limit included — is
 * `prepareMemoryTransition` (`./memory-transition.ts`), which both commands reach too: `memory submit` through
 * `beginMemoryTransition`, `memory validate` directly. Row 8, the write and the commit, is `memory submit`'s alone.
 */
import { REJECTION_REASON_FIELD, renderSubmitDocument } from '../memory';

import { checkMemoryTransition, type PreparedMemoryTransition } from './memory-transition';
import { requireRequiredFields } from './required-fields';
import { coreOk, type CoreResult } from './types';

/** What {@link checkMemorySubmit} returns on a document `memory submit` would commit. */
export interface MemorySubmitCheck {
  /** The document `memory submit` would write: the working tree's content, `status` set to the target, `rejection_reason` removed. */
  readonly rendered: string;
}

/**
 * Run `memory submit`'s document checks on `prepared`, writing nothing, in this order — the first refusal returned:
 *
 * 1. **Required fields** (`spec-010`, `dl-124`, the type's `exempt` list): `title` and every
 *    `template.frontmatter.required` field filled, a not-applicable value only where the type allows one
 *    (`requireRequiredFields`), `VALIDATION`;
 * 2. **The rendering** (`renderSubmitDocument`) and its pre-write checks (`checkMemoryTransition` under
 *    `carries-content`): the document is the project's to write (REQ-SEC-06), no staged copy diverges from the
 *    working tree, and the rendering changed only `status` and `rejection_reason`.
 *
 * `commitMemoryTransition` runs the second check again before its write, as its contract says, so `memory submit`
 * stays safe whatever ran before it.
 */
export function checkMemorySubmit(root: string, prepared: PreparedMemoryTransition): CoreResult<MemorySubmitCheck> {
  const fieldsFilled = requireRequiredFields(prepared.memoryYaml, prepared.type, prepared.frontmatter, 'submit');
  if (!fieldsFilled.ok) return fieldsFilled;
  const rendered = renderSubmitDocument(prepared.content, prepared.to);
  const checked = checkMemoryTransition(root, prepared, rendered, { [REJECTION_REASON_FIELD]: undefined }, 'carries-content');
  if (!checked.ok) return checked;
  return coreOk({ rendered });
}
